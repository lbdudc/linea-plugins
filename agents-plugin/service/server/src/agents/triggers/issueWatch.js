import { Container } from 'typedi';
import { notifyWaiting } from '../../linea/notifications.js';
import LineRepository from '../../model/repositories/LineRepository.js';
import ProductRepository from '../../model/repositories/ProductRepository.js';
import AgentRunner from '../core/AgentRunner.js';
import AgentRun from '../models/AgentRun.js';
import SyncResolveService from '../sync/SyncResolveService.js';
import { branches } from '../tools/git.js';
import { productName } from '../tools/productName.js';
import { listIssues, listMergeRequests } from '../../linea/issues.js';
import { comment, feedbackSince, hasLabel, readIssue, readMarker, relabel } from '../issues/issueLoop.js';
import { PLAN_LABELS, SUGGESTION_LABEL } from '../definitions/evolverIssue.js';
import LineSettingsRepository from '../models/LineSettingsRepository.js';
import { wordsFor } from '../definitions/words.js';
import { UPDATER_LABELS, adviceComment, advicePostedComment, fixComment, fixedComment } from '../definitions/productUpdaterIssue.js';
import { HARVESTER_LABELS } from '../definitions/harvesterIssue.js';
import { harvestable } from './harvesterScan.js';

/**
 * What moves the Product updater and the evolvers, all of it read from LINEA (so it works whatever the host can reach):
 *
 * - the merge requests people merged into a line, each one taken to the products once (Product updater);
 * - the issues the evolvers are asked to work on: planned when asked, planned again when a person answers the plan, done once the plan
 *   is approved (SPL evolver on the line's issues, Product evolver on the products');
 * - the fixes the resolver works out for a broken product, taken to the product's issue, and applied or dropped as the person says
 *   there.
 *
 * The scheduler has it look as each line's settings say (see scheduler.js), and a person can have it look now from its page.
 */

const ACTIVE = ['queued', 'running', 'awaiting_approval', 'awaiting_child', 'awaiting_external'];
// a run that failed this many times for the same thing is not started again on its own: a person looks at it
const MAX_FAILURES = 2;

// The failed runs that count: those since a person last wrote on the issue. After two failures an agent stops trying, until a
// person says something there (once what made it fail is fixed, a comment such as "try again" is enough).
const failuresSincePerson = (runs, comments) => {
  const spoke = (comments ?? []).filter((c) => !readMarker(c.body) && String(c.body ?? '').trim()).map((c) => new Date(c.createdAt).getTime());
  const since = spoke.length ? Math.max(...spoke) : 0;
  return runs.filter((r) => r.status === 'failed' && new Date(r.createdAt).getTime() > since).length;
};

const linesOf = async ({ userId, lineId }) => (lineId
  ? [await Container.get(LineRepository).findById(lineId, { userId })].filter(Boolean)
  : await Container.get(LineRepository).getAll({ userId }));

// ── Product updater: the line's merged changes ────────────────────────────────────────────────────────────────────────────────────

export const scanProductUpdates = async ({ userId, lineId, sinceDays = 14, trigger = 'scheduled' }) => {
  const since = new Date(Date.now() - sinceDays * 24 * 3600 * 1000);
  const started = [];
  const skipped = [];
  for (const line of await linesOf({ userId, lineId })) {
    const id = String(line._id);
    let merged;
    try {
      merged = await listMergeRequests({ kind: 'line', id, userId, state: 'merged', origin: 'manual', perPage: 50 });
    } catch (error) {
      skipped.push({ line: line.name, reason: error?.message ?? String(error) });
      continue;
    }
    for (const mr of harvestable(merged, { since, branch: branches.default })) {
      if (await AgentRun.exists({ agentType: 'product-updater', 'scope.lineId': id, 'input.mrNumber': mr.number })) continue;
      const run = await Container.get(AgentRunner).enqueueNew({
        agentType: 'product-updater',
        scope: { lineId: id },
        input: { mrNumber: mr.number, mrTitle: mr.title },
        trigger: { kind: trigger, payload: { mergeRequest: mr.number, mergedAt: mr.mergedAt } },
        userId,
      });
      started.push({ runId: String(run._id), line: line.name, mergeRequest: mr.number, title: mr.title });
    }
  }
  return { started, skipped };
};

// ── the evolvers: the issues they are asked to work on ────────────────────────────────────────────────────────────────────────────

/**
 * Whether an evolver is asked to work on an issue: a person asked (`agent::evolve`), or the line took a harvest; or, when the line's
 * settings say so, every issue but the evolvers' own suggestions, which wait on a person until handed over.
 */
export const isAsked = (issue, { all = false } = {}) =>
  hasLabel(issue, PLAN_LABELS.request) || hasLabel(issue, HARVESTER_LABELS.accepted) || (all && !hasLabel(issue, SUGGESTION_LABEL));

/**
 * What an evolver does next with an issue, from its labels, what people said and the runs it already had: 'plan', 'implement' or
 * nothing (null).
 */
export function nextEvolverStep({ issue, comments, runs, type }) {
  const mine = (mode) => runs.filter((r) => r.input?.mode === mode);
  const busy = runs.some((r) => ACTIVE.includes(r.status));
  if (busy || hasLabel(issue, PLAN_LABELS.inReview)) return null;

  if (hasLabel(issue, PLAN_LABELS.approved)) {
    const done = mine('implement');
    if (done.some((r) => r.status === 'done') || failuresSincePerson(done, comments) >= MAX_FAILURES) return null;
    return 'implement';
  }

  const plans = mine('plan');
  if (hasLabel(issue, PLAN_LABELS.proposed)) {
    // a person answered the plan after it was made: plan again with what they said
    const feedback = feedbackSince(comments, type);
    const lastPlan = plans.map((r) => new Date(r.createdAt)).sort((a, b) => b - a)[0];
    return feedback.length && (!lastPlan || feedback.some((c) => new Date(c.createdAt) > lastPlan)) ? 'plan' : null;
  }

  if (failuresSincePerson(plans, comments) >= MAX_FAILURES || plans.some((r) => r.status === 'done')) return null;
  return 'plan';
}

export const watchEvolverIssues = async ({ userId, lineId, only, trigger = 'scheduled' }) => {
  const started = [];
  const skipped = [];

  const visit = async ({ type, target, scope, name, all }) => {
    let issues;
    try {
      issues = await listIssues({ ...target, state: 'opened', perPage: 100 });
    } catch (error) {
      skipped.push({ where: name, reason: error?.message ?? String(error) });
      return;
    }
    for (const issue of issues.filter((i) => isAsked(i, { all }))) {
      const runs = await AgentRun.find({ agentType: type, [`scope.${target.kind === 'line' ? 'lineId' : 'productId'}`]: target.id, 'input.issueNumber': issue.number })
        .select('status input createdAt').lean();
      // the comments only matter once there is a plan to answer, or once it failed enough to wait for a person to say "again"
      const stuck = runs.filter((r) => r.status === 'failed').length >= MAX_FAILURES;
      const comments = hasLabel(issue, PLAN_LABELS.proposed) || stuck ? (await readIssue({ ...target, number: issue.number })).comments : [];
      const mode = nextEvolverStep({ issue, comments, runs, type });
      if (!mode) continue;
      const run = await Container.get(AgentRunner).enqueueNew({
        agentType: type,
        scope,
        input: { issueNumber: issue.number, issueTitle: issue.title, mode },
        trigger: { kind: trigger, payload: { issue: issue.number } },
        userId,
      });
      started.push({ runId: String(run._id), where: name, issue: issue.number, mode });
    }
  };

  for (const line of await linesOf({ userId, lineId })) {
    const id = String(line._id);
    // which issues the evolvers take is the line's choice (its settings)
    const all = (await Container.get(LineSettingsRepository).get(id)).evolverIssues === 'all';
    if (!only || only === 'spl-evolver') {
      await visit({ type: 'spl-evolver', target: { kind: 'line', id, userId }, scope: { lineId: id }, name: line.name, all });
    }
    if (!only || only === 'product-evolver') {
      const products = (await Container.get(ProductRepository).findByLineId(id, { userId })) ?? [];
      for (const p of products) {
        await visit({ type: 'product-evolver', target: { kind: 'product', id: String(p._id), userId }, scope: { lineId: id, productId: String(p._id) }, name: productName(p), all });
      }
    }
  }
  return { started, skipped };
};

// ── Product updater: the resolver's fixes, in the product's issue ─────────────────────────────────────────────────────────────────

// what the resolver proposes: a fix (file edits it applies), or, when it cannot resolve the conflicts on its own, a plan for a person
const FIX_KINDS = ['merge_resolution', 'git_comment'];
const pendingResolution = (run) => (run.proposals ?? []).find((p) => FIX_KINDS.includes(p.kind) && !p.decision) ?? null;
const approvedResolution = (run) => (run.proposals ?? []).find((p) => FIX_KINDS.includes(p.kind) && p.decision === 'approved') ?? null;
// a fix is posted again when it changes (each refine leaves one more version)
const fixVersion = (proposal) => String(proposal?.body?.versions?.length ?? 0);

/**
 * One fix run of the Product updater (a resolver run linked to a product's issue): what to do now. Pure, so it can be tested:
 * 'post' the fix, 'approve' or 'reject' it as the issue says, 'refine' it with what the person wrote, 'close' the issue out once applied.
 */
export function nextFixStep({ run, issue, comments }) {
  const link = run.input?.issue ?? {};
  if (run.status === 'done' && !link.closedOut && approvedResolution(run)) return 'close';
  if (run.status !== 'awaiting_approval') return null;
  const proposal = pendingResolution(run);
  if (!proposal) return null;
  if (issue.state === 'closed' || hasLabel(issue, UPDATER_LABELS.rejected)) return 'reject';
  if (link.postedVersion !== fixVersion(proposal)) return 'post';
  if (hasLabel(issue, UPDATER_LABELS.approved)) return 'approve';
  if (feedbackSince(comments, 'product-updater').length) return 'refine';
  return null;
}

export const bridgeUpdaterFixes = async ({ lineId } = {}) => {
  const query = { agentType: 'sync', 'input.origin': 'product-updater', status: { $in: ['awaiting_approval', 'done'] }, 'input.issue.closedOut': { $ne: true } };
  if (lineId) query['scope.lineId'] = lineId;
  const done = [];
  for (const run of await AgentRun.find(query)) {
    const userId = run.createdBy ? String(run.createdBy) : null;
    const link = run.input.issue;
    const target = { kind: 'product', id: link.productId, userId, number: link.number };
    try {
      const { issue, comments } = await readIssue(target);
      const step = nextFixStep({ run, issue, comments });
      if (!step) continue;
      const runner = Container.get(AgentRunner);
      // what it writes is in the line's language (its settings)
      const lang = await Container.get(LineSettingsRepository).languageOf(String(run.scope?.lineId ?? ''));
      const words = wordsFor(lang);
      if (step === 'post') {
        const proposal = pendingResolution(run);
        await comment(target, { agent: 'product-updater', data: { kind: 'fix', run: String(run._id), version: fixVersion(proposal) }, body: proposal.kind === 'git_comment' ? adviceComment({ proposal, lang }) : fixComment({ proposal, lang }) });
        await relabel(target, issue, { add: [UPDATER_LABELS.fixProposed], remove: [UPDATER_LABELS.broken, UPDATER_LABELS.approved] });
        await AgentRun.updateOne({ _id: run._id }, { $set: { 'input.issue.postedVersion': fixVersion(proposal) } });
        await notifyWaiting({ userId, kind: 'product', id: link.productId, number: link.number, title: issue.title, agent: 'product-updater', excerpt: proposal.kind === 'git_comment' ? words.waiting.advice : words.waiting.fix });
      } else if (step === 'approve' || step === 'reject') {
        await runner.decideProposal({ runId: String(run._id), proposalId: pendingResolution(run)._id, decision: step === 'approve' ? 'approved' : 'rejected', userId });
        if (step === 'reject') await AgentRun.updateOne({ _id: run._id }, { $set: { 'input.issue.closedOut': true } });
      } else if (step === 'refine') {
        const message = feedbackSince(comments, 'product-updater').map((c) => c.body).join('\n\n');
        await Container.get(SyncResolveService).refine({ runId: String(run._id), userId, message });
      } else if (step === 'close') {
        // a fix applied, or a plan posted for a person to resolve the conflicts by hand
        const byHand = approvedResolution(run).kind === 'git_comment';
        await comment(target, { agent: 'product-updater', data: { kind: byHand ? 'advice-posted' : 'fixed', run: String(run._id) }, body: byHand ? advicePostedComment({ lang }) : fixedComment({ lang }) });
        await relabel(target, issue, { add: [byHand ? UPDATER_LABELS.byHand : UPDATER_LABELS.fixed], remove: ['update::'] });
        if (byHand) await notifyWaiting({ userId, kind: 'product', id: link.productId, number: link.number, title: issue.title, agent: 'product-updater', excerpt: words.waiting.byHand });
        await AgentRun.updateOne({ _id: run._id }, { $set: { 'input.issue.closedOut': true } });
      }
      done.push({ runId: String(run._id), issue: link.number, step });
    } catch (error) {
      console.warn(`[agents] issue watch: fix run ${run._id}:`, error?.message ?? error);
    }
  }
  return done;
};

// ── all of it ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What each agent looks at when asked from its page (or by the timer): `{ started, skipped, fixes }`. */
export const scanFor = async (agent, { userId, lineId, trigger = 'manual' }) => {
  if (agent === 'product-updater') {
    const updates = await scanProductUpdates({ userId, lineId, trigger });
    return { ...updates, fixes: await bridgeUpdaterFixes({ lineId }) };
  }
  if (agent === 'spl-evolver' || agent === 'product-evolver') return { ...(await watchEvolverIssues({ userId, lineId, only: agent, trigger })), fixes: [] };
  throw new Error(`Nothing to look for for "${agent}"`);
};
