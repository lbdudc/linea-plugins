import { HARVESTER_LABELS } from '../definitions/harvesterIssue.js';
import { PLAN_LABELS, SUGGESTION_LABEL } from '../definitions/evolverIssue.js';
import { UPDATER_LABELS } from '../definitions/productUpdaterIssue.js';

/**
 * Where an issue stands in the agents' flow, read from its labels: which agent opened it (`openedBy`, null when a person did), which
 * one has it now (`handler`, null when none), and its `stage`:
 *
 * - `waiting`: on a person (a harvest to accept, a plan or a fix to approve, an evolver's suggestion to take or drop)
 * - `queued`: an evolver was asked and has not planned it yet
 * - `working`: an agent is on it (writing an approved plan, working out a fix)
 * - `review`: its merge request is open
 * - `done`: the agent finished (a fix applied or dropped, a harvest accepted and handed on)
 * - `closed`
 * - `none`: no agent has anything to do with it
 *
 * One issue can pass from one agent to another: a harvest the line accepts goes to the SPL evolver.
 */
export const STAGES = ['waiting', 'queued', 'working', 'review', 'done', 'closed', 'none'];

const evolverOf = (kind) => (kind === 'line' ? 'spl-evolver' : 'product-evolver');

export function issueStage(issue, kind) {
  const has = (label) => (issue.labels ?? []).includes(label);
  const openedBy = has(HARVESTER_LABELS.agent) ? 'harvester' : has(UPDATER_LABELS.agent) ? 'product-updater' : null;
  const evolver = evolverOf(kind);
  const asked = has(PLAN_LABELS.request) || (kind === 'line' && has(HARVESTER_LABELS.accepted)) || has(PLAN_LABELS.agent(evolver));

  let handler = null;
  let stage = 'none';
  if (has(PLAN_LABELS.inReview)) [handler, stage] = [evolver, 'review'];
  else if (has(PLAN_LABELS.approved)) [handler, stage] = [evolver, 'working'];
  else if (has(PLAN_LABELS.proposed)) [handler, stage] = [evolver, 'waiting'];
  // an evolver's suggestion waits on a person until they hand it to the evolver
  else if (has(SUGGESTION_LABEL) && !has(PLAN_LABELS.request)) [handler, stage] = [evolver, 'waiting'];
  else if (asked) [handler, stage] = [evolver, 'queued'];
  else if (openedBy === 'harvester') [handler, stage] = ['harvester', has(HARVESTER_LABELS.accepted) ? 'done' : 'waiting'];
  else if (openedBy === 'product-updater') {
    handler = 'product-updater';
    if (has(UPDATER_LABELS.fixed) || has(UPDATER_LABELS.rejected)) stage = 'done';
    else if (has(UPDATER_LABELS.fixProposed) || has(UPDATER_LABELS.byHand)) stage = 'waiting';
    else stage = 'working'; // broken (the fix is being worked out) or approved (being applied)
  }
  if (issue.state === 'closed') stage = 'closed';
  return { openedBy, handler, stage };
}
