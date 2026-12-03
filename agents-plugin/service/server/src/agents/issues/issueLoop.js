import { addIssueComment, getIssue, listIssueComments, updateIssue } from '../../linea/issues.js';

/**
 * The conversation on an issue between the agents and people. The agents act on the git host as a person (the one who signed in to
 * LINEA), so their comments carry the person's name: what tells them apart is a line nobody reads at the top of each of them. What a
 * person says is what comes after the last of those; what they decide is a label.
 */

const MARK = /<!-- linea:([a-z-]+)(?: ([^>]*?))? -->/;

/** The line that marks a comment as an agent's: `<!-- linea:<agent> key=value ... -->`. */
export const agentMarker = (agent, data = {}) => {
  const pairs = Object.entries(data).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `${k}=${v}`);
  return `<!-- linea:${agent}${pairs.length ? ` ${pairs.join(' ')}` : ''} -->`;
};

/** `{ agent, data }` of an agent's comment (or issue description), or null for a person's. */
export const readMarker = (text) => {
  const m = MARK.exec(String(text ?? ''));
  if (!m) return null;
  const data = Object.fromEntries((m[2] ?? '').split(/\s+/).filter(Boolean).map((pair) => pair.split('=')));
  return { agent: m[1], data };
};

const byDate = (a, b) => new Date(a.createdAt ?? 0) - new Date(b.createdAt ?? 0);

/** The last comment an agent left (of that agent, when given), or null. */
export const lastAgentComment = (comments, agent) =>
  [...(comments ?? [])].sort(byDate).reverse().find((c) => {
    const mark = readMarker(c.body);
    return mark && (!agent || mark.agent === agent);
  }) ?? null;

/** What people wrote after the last comment of that agent (all of it when the agent has not spoken yet). */
export const feedbackSince = (comments, agent) => {
  const sorted = [...(comments ?? [])].sort(byDate);
  const last = lastAgentComment(sorted, agent);
  const from = last ? sorted.indexOf(last) + 1 : 0;
  return sorted.slice(from).filter((c) => !readMarker(c.body) && String(c.body ?? '').trim());
};

export const hasLabel = (issue, label) => (issue?.labels ?? []).includes(label);

/** The labels after adding `add` and taking out `remove` (a label can be a prefix ending in `::`, which takes out the whole scope). */
export const nextLabels = (labels, { add = [], remove = [] } = {}) => {
  const out = (labels ?? []).filter((l) => !remove.some((r) => (r.endsWith('::') ? l.startsWith(r) : l === r)));
  for (const label of add) if (!out.includes(label)) out.push(label);
  return out;
};

/** Reads an issue and its comments together. */
export const readIssue = async (target) => {
  const [issue, comments] = await Promise.all([getIssue(target), listIssueComments(target)]);
  return { issue, comments };
};

export const relabel = (target, issue, change) => updateIssue({ ...target, changes: { labels: nextLabels(issue.labels, change) } });

/** Leaves an agent's comment: its marker on top, then the text. */
export const comment = (target, { agent, data, body }) => addIssueComment({ ...target, body: `${agentMarker(agent, data)}\n${body}` });

/** The issue and its comments as text for a prompt: who said what, the agents' comments named as theirs. */
export const conversationForPrompt = ({ issue, comments }, { maxChars = 20_000 } = {}) => {
  const parts = [`# #${issue.number} ${issue.title}\nLabels: ${(issue.labels ?? []).join(', ') || '(none)'}\n\n${String(issue.description ?? '').replace(MARK, '').trim()}`];
  for (const c of [...(comments ?? [])].sort(byDate)) {
    const mark = readMarker(c.body);
    parts.push(`## ${mark ? `Agent (${mark.agent})` : `Person (${c.author ?? 'someone'})`}, ${c.createdAt ?? ''}\n${String(c.body ?? '').replace(MARK, '').trim()}`);
  }
  const text = parts.join('\n\n');
  return text.length > maxChars ? `${text.slice(0, 2000)}\n\n… (earlier conversation cut) …\n\n${text.slice(-(maxChars - 2000))}` : text;
};
