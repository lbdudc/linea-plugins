import { wordsFor } from './words.js';

/**
 * What the Product updater writes: the issue on a product that broke when the line changed, the fix it proposes there, and the note on
 * the line's merge request. People decide on the fix in the product's issue:
 *
 * - `update::broken`: the product broke with the line's change.
 * - `update::fix-proposed`: the agent posted a fix. Answer with a comment to change it, `update::approved` to apply it, or
 *   `update::rejected` (or close the issue) to drop it.
 * - `update::fixed`: the fix was applied.
 * - `update::resolve-by-hand`: the agent could not resolve the conflicts on its own; its plan for a person is on the merge request.
 *
 * The words are in the line's language (`lang`, words.js); the labels are the same in every language.
 */

export const UPDATER_LABELS = {
  agent: 'agent::product-updater',
  broken: 'update::broken',
  fixProposed: 'update::fix-proposed',
  approved: 'update::approved',
  rejected: 'update::rejected',
  fixed: 'update::fixed',
  byHand: 'update::resolve-by-hand',
};

/** The line of the issue nobody reads that says which change of the line broke which product, so one change opens one issue. */
export const updaterMarker = ({ lineId, mrNumber, productId }) => `<!-- linea:product-updater line=${lineId} mr=${mrNumber} product=${productId} -->`;

export function brokenIssue({ product, line, mergeRequest, outcome, marker, lang }) {
  const w = wordsFor(lang);
  const what = outcome.kind === 'conflicts'
    ? w.conflictsWith(w.stage[outcome.stage] ?? w.clashFallback)
    : w.failedWith(outcome.error ?? w.seeLog);
  return {
    title: w.brokenTitle(mergeRequest.title, product.name),
    description: `${marker}
${w.brokenIntro(line.name)}

**${w.lineChange}:** [${mergeRequest.title} (!${mergeRequest.number})](${mergeRequest.webUrl})

${what}

${outcome.kind === 'conflicts' ? w.workingOnFix : w.fixByHand}

<sub>${w.updaterOpened}</sub>`,
    labels: [UPDATER_LABELS.agent, UPDATER_LABELS.broken],
  };
}

export function fixComment({ proposal, lang }) {
  const w = wordsFor(lang);
  const body = proposal?.body ?? {};
  const files = (body.fileEdits ?? []).map((e) => `- \`${e.path}\`${e.action && e.action !== 'update' ? ` (${e.action})` : ''}`).join('\n');
  return `### ${w.proposedFix}
${body.markdown ?? body.title ?? w.aResolution}
${files ? `\n#### ${w.filesItChanges}\n${files}\n` : ''}
---
${w.fixWhatToDo(UPDATER_LABELS.approved, UPDATER_LABELS.rejected)}`;
}

/** When the resolver could not resolve the conflicts on its own: its plan for a person to do it. */
export function adviceComment({ proposal, lang }) {
  const w = wordsFor(lang);
  const body = proposal?.body ?? {};
  return `### ${w.needsPerson}
${w.couldNot}

${body.markdown ?? ''}
${body.mrUrl ? `\n**${w.mrWithConflicts}:** ${body.mrUrl}\n` : ''}
---
${w.adviceWhatToDo(UPDATER_LABELS.approved, UPDATER_LABELS.rejected)}`;
}

export const advicePostedComment = ({ lang } = {}) => wordsFor(lang).advicePosted;

export const fixedComment = ({ lang } = {}) => wordsFor(lang).fixed;

export const lineMergeRequestComment = ({ clean, broken, lang }) => {
  const w = wordsFor(lang);
  const lines = [w.lineMr(clean.length, broken.length)];
  for (const b of broken) lines.push(`- **${b.product}**: ${b.outcome === 'conflicts' ? w.conflicts : w.failed}${b.issue ? ` → [#${b.issue.number}](${b.issue.webUrl})` : ''}`);
  return lines.join('\n');
};
