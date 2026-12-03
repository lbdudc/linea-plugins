import { wordsFor } from './words.js';

/**
 * What the evolvers write on an issue, and the labels the person and the agents speak with:
 *
 * - `agent::evolve` (a person adds it): plan this issue. Issues the line takes from a product (`harvest::accepted`) are planned too.
 * - `plan::proposed`: the evolver posted a plan. Answer with a comment to change it, or with `plan::approved` to have it done.
 * - `plan::in-review`: the evolver opened the merge request that does it; it closes the issue when merged.
 * - `evolver::suggestion`: an improvement the evolver suggests in its review, waiting on a person (`agent::evolve` to plan it).
 *
 * The words are in the line's language (`lang`, words.js); the labels are the same in every language.
 */

export const PLAN_LABELS = {
  request: 'agent::evolve',
  agent: (type) => `agent::${type}`,
  proposed: 'plan::proposed',
  approved: 'plan::approved',
  inReview: 'plan::in-review',
};

const list = (items) => items.map((item, i) => `${i + 1}. ${item}`).join('\n');

export function planComment({ plan, on, lang }) {
  const w = wordsFor(lang);
  const parts = [`### ${w.plan}\n${plan.summary}`];
  if (plan.steps?.length) parts.push(`### ${w.steps}\n${list(plan.steps)}`);
  if (plan.featureModel) parts.push(`### ${w.featureModel}\n${plan.featureModel}`);
  if (plan.products) parts.push(`### ${w.products}\n${plan.products}`);
  if (on === 'product' && plan.servesLine) parts.push(w.forTheLine);
  if (plan.risks) parts.push(`### ${w.risks}\n${plan.risks}`);
  if (plan.questions?.length) parts.push(`### ${w.questions}\n${plan.questions.map((q) => `- ${q}`).join('\n')}`);
  parts.push(`---\n${w.planWhatToDo(PLAN_LABELS.approved)}`);
  return parts.join('\n\n');
}

export const mrComment = ({ mr, on, lang }) => {
  const w = wordsFor(lang);
  return `${w.mrReady(`[${mr.title} (!${mr.number})](${mr.webUrl})`)}${on === 'line' ? w.mrReadyLine : ''}`;
};

export const mergeRequestDescription = ({ issue, summary, agent, lang }) => {
  const w = wordsFor(lang);
  return `Closes #${issue.number}\n\n${summary}\n\n<sub>${w.mrWrittenBy(w.agentName[agent] ?? agent, issue.number)}</sub>`;
};

/** An improvement an evolver suggests in its review: an issue waiting on a person. */
export const SUGGESTION_LABEL = 'evolver::suggestion';

export const suggestionIssue = ({ suggestion, agent, runId, on, lang }) => {
  const w = wordsFor(lang);
  return {
    title: suggestion.title,
    description: `<!-- linea:${agent} kind=suggestion run=${runId} -->
${w.suggests(w.agentName[agent] ?? agent, on === 'line')}

${suggestion.description}

### ${w.why}
${suggestion.why}${suggestion.effort ? `\n\n**${w.effort}:** ${w.efforts[suggestion.effort] ?? suggestion.effort}` : ''}

---
${w.suggestionWhatToDo(PLAN_LABELS.request)}`,
    labels: [PLAN_LABELS.agent(agent), SUGGESTION_LABEL],
  };
};
