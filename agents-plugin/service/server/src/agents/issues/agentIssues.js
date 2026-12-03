import { Container } from 'typedi';
import LineRepository from '../../model/repositories/LineRepository.js';
import ProductRepository from '../../model/repositories/ProductRepository.js';
import AgentRun from '../models/AgentRun.js';
import IssueAction from '../models/IssueAction.js';
import { listIssueLabelEvents, listIssues, listMergeRequests } from '../../linea/issues.js';
import { productName } from '../tools/productName.js';
import { readIssue, readMarker } from './issueLoop.js';
import { issueStage } from './issueStage.js';
import { actionsFor } from './issueActions.js';

/**
 * The issues of the lines and products a person can see, for the Agents pages, each with where it stands in the agents' flow (see
 * issueStage.js), and one issue in full: its conversation and what the agents did on it. The git host keeps them; LINEA reads them as
 * the person.
 */

const PER_PLACE = 100;
const MARK = /<!-- linea:[^>]*-->\n?/;

const shape = (issue, place, mergeRequest = null) => ({
  where: place,
  number: issue.number,
  title: issue.title,
  state: issue.state,
  labels: issue.labels ?? [],
  webUrl: issue.webUrl,
  author: issue.author,
  commentCount: issue.commentCount ?? 0,
  createdAt: issue.createdAt,
  updatedAt: issue.updatedAt,
  ...issueStage(issue, place.kind),
  actions: actionsFor(issue, place.kind),
  mergeRequest,
});

const EVOLVER = { line: 'spl-evolver', product: 'product-evolver' };
const placeOfRun = (run) => (run.agentType === EVOLVER.line ? `line:${run.scope?.lineId}` : `product:${run.scope?.productId}`);
const mrOf = (run) => {
  const mr = run?.result?.mergeRequest;
  return mr?.number ? { number: mr.number, title: mr.title ?? '', webUrl: mr.webUrl ?? null } : null;
};

/**
 * The merge requests the evolvers opened for issues, by `kind:id#number`: the newest one of each issue (a plan approved again opens
 * another). Only the agents' own: they say on the run which issue a merge request is for.
 */
export const agentMergeRequests = async (places) => {
  const lineIds = places.filter((p) => p.kind === 'line').map((p) => p.id);
  const productIds = places.filter((p) => p.kind === 'product').map((p) => p.id);
  if (!lineIds.length && !productIds.length) return new Map();
  const runs = await AgentRun.find({
    'result.mergeRequest.number': { $exists: true },
    $or: [
      { agentType: EVOLVER.line, 'scope.lineId': { $in: lineIds } },
      { agentType: EVOLVER.product, 'scope.productId': { $in: productIds } },
    ],
  }).sort({ createdAt: 1, _id: 1 }).lean();
  const found = new Map();
  for (const run of runs) {
    const mr = mrOf(run);
    if (mr && run.input?.issueNumber != null) found.set(`${placeOfRun(run)}#${run.input.issueNumber}`, mr);
  }
  return found;
};

/**
 * The issues an open merge request says it is for, the way the git hosts link them: `#N` in its title or description ("Closes #4",
 * "for #4"; not `other/project#4`, `!4` or `&4`), or a branch named after the issue (`4-round-sums`, what GitLab names the branch it
 * makes from an issue).
 */
export const issuesOfMergeRequest = (mr) => {
  const numbers = new Set();
  for (const m of `${mr?.title ?? ''}\n${mr?.description ?? ''}`.matchAll(/(?<![\w/!&#-])#(\d+)\b/g)) numbers.add(Number(m[1]));
  const branch = /^(\d+)-/.exec(mr?.sourceBranch ?? '');
  if (branch) numbers.add(Number(branch[1]));
  return numbers;
};

const shortMr = (mr) => ({ number: mr.number, title: mr.title ?? '', webUrl: mr.webUrl ?? null });

/** The open merge requests of a place, by the issue each is for (the newest of each). */
export const openMergeRequestsByIssue = (mrs) => {
  const byIssue = new Map();
  for (const mr of [...(mrs ?? [])].sort((a, b) => new Date(a.createdAt ?? 0) - new Date(b.createdAt ?? 0))) {
    for (const n of issuesOfMergeRequest(mr)) byIssue.set(n, shortMr(mr));
  }
  return byIssue;
};

const openMergeRequestsOf = ({ kind, id, userId }) =>
  listMergeRequests({ kind, id, userId, state: 'opened', perPage: 100 }).then(openMergeRequestsByIssue).catch(() => new Map());

// the line, and each of its products: where issues live (the products of all the lines asked at once)
const placesOf = async ({ lineId, userId }) => {
  const lines = lineId
    ? [await Container.get(LineRepository).findById(lineId, { userId })].filter(Boolean)
    : await Container.get(LineRepository).getAll({ userId });
  const productsOf = await Promise.all(lines.map((line) => Container.get(ProductRepository).findByLineId(String(line._id), { userId }).catch(() => [])));
  const places = [];
  lines.forEach((line, i) => {
    const lineRef = { id: String(line._id), name: line.name };
    places.push({ kind: 'line', id: lineRef.id, name: line.name, line: lineRef });
    for (const p of productsOf[i] ?? []) places.push({ kind: 'product', id: String(p._id), name: productName(p), line: lineRef });
  });
  return places;
};

// The listing asks LINEA (and LINEA the git host) twice per line and product, which takes seconds; the pages ask for it often (each
// page, each filter, the count beside the nav item). So it is kept per person and line: for FRESH_MS it is answered as it is; after
// that, and up to STALE_MS, it is still answered at once while it is read again behind (the next answer has it). Two asking at once
// share one reading. It is forgotten when a person acts on an issue from the pages; `fresh` waits for a new reading.
const FRESH_MS = 30_000;
const STALE_MS = 10 * 60_000;
const cache = new Map();
const reading = new Map();
const cacheKey = ({ lineId, userId }) => `${userId ?? ''}|${lineId ?? '*'}`;

/** Forgets the listings kept for a person (all of them when no one is given). */
export const forgetIssues = (userId) => {
  if (userId === undefined) { cache.clear(); reading.clear(); return; }
  for (const map of [cache, reading]) for (const key of map.keys()) if (key.startsWith(`${userId ?? ''}|`)) map.delete(key);
};

const readAgain = (key, args) => {
  if (!reading.has(key)) {
    const promise = readAllIssues(args)
      .then((value) => { if (reading.get(key) === promise) cache.set(key, { at: Date.now(), value }); return value; })
      .finally(() => { if (reading.get(key) === promise) reading.delete(key); });
    reading.set(key, promise);
  }
  return reading.get(key);
};

/** `{ issues, unreadable, at }`: every issue of every place, newest activity first; `fresh` asks LINEA again. */
export const listAllIssues = async ({ lineId, userId, fresh = false }) => {
  const key = cacheKey({ lineId, userId });
  const kept = cache.get(key);
  const age = kept ? Date.now() - kept.at : Infinity;
  if (!fresh && age < FRESH_MS) return kept.value;
  if (!fresh && age < STALE_MS) {
    readAgain(key, { lineId, userId }).catch(() => {});
    return { ...kept.value, stale: true };
  }
  return readAgain(key, { lineId, userId });
};

const readAllIssues = async ({ lineId, userId }) => {
  const issues = [];
  const unreadable = [];
  const places = await placesOf({ lineId, userId });
  const mrs = await agentMergeRequests(places).catch(() => new Map());
  await Promise.all(places.map(async (place) => {
    try {
      const target = { kind: place.kind, id: place.id, userId };
      const [found, open] = await Promise.all([listIssues({ ...target, state: 'all', perPage: PER_PLACE }), openMergeRequestsOf(target)]);
      // the agents' own merge request first, else an open one that says it is for the issue
      for (const issue of found) issues.push(shape(issue, place, mrs.get(`${place.kind}:${place.id}#${issue.number}`) ?? open.get(issue.number) ?? null));
    } catch (error) {
      unreadable.push({ where: place, reason: error?.message ?? String(error) });
    }
  }));
  issues.sort((a, b) => new Date(b.updatedAt ?? 0) - new Date(a.updatedAt ?? 0));
  return { issues, unreadable, at: new Date().toISOString() };
};

/** The runs of the agents on one issue, oldest first: the plans and changes of an evolver, the harvest that opened it, the fix of a broken product. */
export const runsForIssue = ({ kind, id, number }) => {
  const or = kind === 'line'
    ? [
      { agentType: 'spl-evolver', 'scope.lineId': id, 'input.issueNumber': number },
      { agentType: 'harvester', 'scope.lineId': id, 'result.issue.number': number },
      // the review that suggested it
      { agentType: 'spl-evolver', 'scope.lineId': id, 'input.mode': 'review', 'result.suggestions.number': number },
    ]
    : [
      { agentType: 'product-evolver', 'scope.productId': id, 'input.issueNumber': number },
      { agentType: 'sync', 'scope.productId': id, 'input.issue.number': number },
      { agentType: 'product-updater', 'result.broken': { $elemMatch: { productId: id, 'issue.number': number } } },
      { agentType: 'product-evolver', 'scope.productId': id, 'input.mode': 'review', 'result.suggestions.number': number },
    ];
  return AgentRun.find({ $or: or }).sort({ createdAt: 1, _id: 1 });
};

/** What people did on an issue from the Agents pages, oldest first. */
export const actionsOnIssue = ({ kind, id, number }) => IssueAction.find({ kind, placeId: String(id), number }).sort({ createdAt: 1 }).lean();

const MINUTE = 60_000;

/**
 * The labels changed on the git host, for the conversation: what one person changed within a minute is one change (`added`,
 * `removed`), and what was done from the Agents pages is left out (the pages' action already says it).
 */
export function labelChanges(events, actions = []) {
  const fromPages = (e) => actions.some((a) => Math.abs(new Date(a.at) - new Date(e.createdAt)) < 2 * MINUTE
    && (e.action === 'added' ? a.labelsAdded : a.labelsRemoved)?.includes(e.label));
  const changes = [];
  for (const e of events ?? []) {
    if (!e?.label || fromPages(e)) continue;
    const last = changes.at(-1);
    if (last && last.by === (e.author ?? null) && new Date(e.createdAt) - new Date(last.at) < MINUTE) {
      last[e.action === 'removed' ? 'removed' : 'added'].push(e.label);
      continue;
    }
    changes.push({ by: e.author ?? null, at: e.createdAt, added: e.action === 'removed' ? [] : [e.label], removed: e.action === 'removed' ? [e.label] : [] });
  }
  return changes;
}

/**
 * One issue in full: the issue, its comments (each an agent's or a person's), the agents' runs on it, what people did on it from the
 * pages, and the labels changed on the host (when the host keeps them).
 */
export const issueDetail = async ({ kind, id, number, userId }) => {
  // all read at once: each asks LINEA, and LINEA the git host
  const [{ issue, comments }, kept, runs, events, open] = await Promise.all([
    readIssue({ kind, id, number, userId }),
    actionsOnIssue({ kind, id, number }).catch(() => []),
    runsForIssue({ kind, id, number }),
    listIssueLabelEvents({ kind, id, number, userId }).catch(() => []),
    openMergeRequestsOf({ kind, id, userId }),
  ]);
  const actions = kept.map((a) => ({
    action: a.action, by: a.byName ?? null, at: a.createdAt, labelsAdded: a.labelsAdded, labelsRemoved: a.labelsRemoved, closed: a.closed,
  }));
  // the newest merge request an evolver opened for it, else an open one that says it is for it
  const mergeRequest = [...runs].reverse().filter((r) => r.agentType === EVOLVER[kind]).map(mrOf).find(Boolean) ?? open.get(Number(number)) ?? null;
  return {
    issue: { ...issue, description: String(issue.description ?? '').replace(MARK, ''), ...issueStage(issue, kind), actions: actionsFor(issue, kind), mergeRequest },
    comments: [...(comments ?? [])]
      .sort((a, b) => new Date(a.createdAt ?? 0) - new Date(b.createdAt ?? 0))
      .map((c) => ({ id: c.id, author: c.author, createdAt: c.createdAt, agent: readMarker(c.body)?.agent ?? null, body: String(c.body ?? '').replace(MARK, '') })),
    runs,
    actions,
    labelChanges: labelChanges(events, actions),
  };
};
