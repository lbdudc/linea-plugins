import { HARVESTER_LABELS } from '../definitions/harvesterIssue.js';
import { PLAN_LABELS, SUGGESTION_LABEL } from '../definitions/evolverIssue.js';
import { UPDATER_LABELS } from '../definitions/productUpdaterIssue.js';
import { addIssueComment, getIssue, updateIssue } from '../../linea/issues.js';
import IssueAction from '../models/IssueAction.js';
import { nextLabels } from './issueLoop.js';
import { issueStage } from './issueStage.js';

/**
 * What a person can do on an issue from the Agents pages, as they would on the issue itself: the same labels and comments, written
 * through LINEA as that person (so the agents read them exactly as if they had been added on the git host), after which the agent that
 * has the issue looks at once instead of at its next turn.
 *
 * - `approve`: a harvest (`harvest::accepted`), a plan (`plan::approved`) or a fix (`update::approved`)
 * - `reject`: a fix (`update::rejected`); a harvest, a plan or a suggestion is closed
 * - `evolve`: hand an issue to the evolver (`agent::evolve`)
 * - `comment`: say something; on a plan or a fix that is a request to change it
 * - `close`
 */

export const ACTIONS = ['approve', 'reject', 'evolve', 'comment', 'close'];

const has = (issue, label) => (issue.labels ?? []).includes(label);

/** The actions that make sense on an issue now (`kind`: 'line' | 'product'). */
export function actionsFor(issue, kind) {
  if (issue.state === 'closed') return [];
  const { handler, stage } = issueStage(issue, kind);
  const out = [];
  if (stage === 'waiting') {
    if (handler === 'harvester') out.push('approve', 'reject');
    else if (has(issue, PLAN_LABELS.proposed)) out.push('approve', 'reject');
    else if (has(issue, SUGGESTION_LABEL)) out.push('evolve', 'reject');
    else if (has(issue, UPDATER_LABELS.fixProposed)) out.push('approve', 'reject');
  }
  if (stage === 'none') out.push('evolve');
  out.push('comment', 'close');
  return out;
}

/** The change an action makes: `{ labels?, close?, comment? }`, or throws when it does not apply to the issue. */
export function changeFor(issue, kind, action, body) {
  if (!actionsFor(issue, kind).includes(action)) throw Object.assign(new Error('errors.action_not_allowed'), { status: 409 });
  const relabel = (change) => ({ labels: nextLabels(issue.labels, change) });
  const { handler } = issueStage(issue, kind);
  switch (action) {
    case 'approve':
      if (handler === 'harvester') return relabel({ add: [HARVESTER_LABELS.accepted], remove: [HARVESTER_LABELS.proposed] });
      if (has(issue, PLAN_LABELS.proposed)) return relabel({ add: [PLAN_LABELS.approved], remove: [PLAN_LABELS.proposed] });
      return relabel({ add: [UPDATER_LABELS.approved], remove: [UPDATER_LABELS.fixProposed] });
    case 'reject':
      if (has(issue, UPDATER_LABELS.fixProposed)) return relabel({ add: [UPDATER_LABELS.rejected], remove: [UPDATER_LABELS.fixProposed] });
      return { close: true, ...(body?.trim() && { comment: body.trim() }) };
    case 'evolve':
      return relabel({ add: [PLAN_LABELS.request] });
    case 'comment':
      if (!body?.trim()) throw Object.assign(new Error('errors.content_validation'), { status: 400 });
      return { comment: body.trim() };
    case 'close':
      return { close: true, ...(body?.trim() && { comment: body.trim() }) };
    default:
      throw Object.assign(new Error('errors.bad_request'), { status: 400 });
  }
}

/** The agent that should look after the action, or null. */
export const agentToWake = (issue, kind) => {
  const { handler } = issueStage(issue, kind);
  return handler === 'harvester' ? (kind === 'line' ? 'spl-evolver' : null) : handler;
};

/**
 * Does an action on an issue, through LINEA, as the person: `{ issue, agent }` with the issue as it is now and the agent to wake (the
 * caller has it look).
 */
export async function actOnIssue({ kind, id, number, action, body, userId, username }) {
  const target = { kind, id, number, userId };
  const issue = await getIssue(target);
  const change = changeFor(issue, kind, action, body);
  if (change.comment) await addIssueComment({ ...target, body: change.comment });
  const changes = { ...(change.labels && { labels: change.labels }), ...(change.close && { state: 'closed' }) };
  const updated = Object.keys(changes).length ? await updateIssue({ ...target, changes }) : issue;
  const now = { ...issue, ...(updated && typeof updated === 'object' ? updated : {}), ...changes };
  // a comment is on the issue already; the rest is told in the issue's panel from here
  if (action !== 'comment') {
    const before = issue.labels ?? [];
    const after = change.labels ?? before;
    await IssueAction.create({
      kind, placeId: String(id), number, action, by: userId, byName: username,
      labelsAdded: after.filter((l) => !before.includes(l)),
      labelsRemoved: before.filter((l) => !after.includes(l)),
      closed: Boolean(change.close),
    }).catch(() => {});
  }
  return { issue: now, agent: change.close ? null : agentToWake(now, kind) };
}
