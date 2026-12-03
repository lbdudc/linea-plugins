import { linea } from './LineaClient.js';

/**
 * Issues and merge requests of a line (the SPL) or a product, through LINEA. The agents work on issues: they open them, read them,
 * comment on them and change their labels; people answer there. LINEA talks to whichever git host is behind, as the person the agent
 * acts for.
 *
 * A target is `{ kind: 'line' | 'product', id }`, with LINEA's own id of the line or the product.
 */

const base = ({ kind, id }) => {
  if (kind !== 'line' && kind !== 'product') throw new Error(`An issue belongs to a line or a product, not to "${kind}"`);
  return `/api/${kind === 'line' ? 'lines' : 'products'}/${encodeURIComponent(id)}`;
};
const opts = ({ userId }, query) => ({ ...(userId === undefined ? {} : { userId }), ...(query && { query }) });
const items = (page) => (Array.isArray(page) ? page : page?.items ?? []);

/** The issues (`state`: opened, closed, all), newest first: `[{ number, title, description, state, labels, webUrl, ... }]`. */
export const listIssues = async ({ state = 'opened', labels, search, perPage = 100, ...target }) =>
  items(await linea.get(`${base(target)}/issues`, opts(target, { state, perPage, ...(labels?.length && { labels: labels.join(',') }), ...(search && { search }) })));

export const getIssue = ({ number, ...target }) => linea.get(`${base(target)}/issues/${number}`, opts(target));

export const createIssue = ({ title, description, labels, ...target }) =>
  linea.post(`${base(target)}/issues`, { title, description, ...(labels?.length && { labels }) }, opts(target));

/** Changes `title`, `description`, `labels` or `state` ('opened', 'closed'). */
export const updateIssue = ({ number, changes, ...target }) => linea.patch(`${base(target)}/issues/${number}`, changes, opts(target));

export const listIssueComments = async ({ number, ...target }) => items(await linea.get(`${base(target)}/issues/${number}/comments`, opts(target)));

/** The labels put on the issue and taken off it, oldest first: `[{ label, action: 'added' | 'removed', author, createdAt }]`. */
export const listIssueLabelEvents = async ({ number, ...target }) => items(await linea.get(`${base(target)}/issues/${number}/label-events`, opts(target)));

export const addIssueComment = ({ number, body, ...target }) => linea.post(`${base(target)}/issues/${number}/comments`, { body }, opts(target));

/**
 * The merge requests, newest first. `origin` keeps the ones people made ('manual') apart from those LINEA opens itself when it syncs or
 * generates ('sync', 'generation').
 */
export const listMergeRequests = async ({ state = 'merged', origin = 'all', perPage = 50, ...target }) =>
  items(await linea.get(`${base(target)}/mrs`, opts(target, { state, origin, perPage })));

/** The files a merge request changed: `[{ oldPath, newPath, status, additions, deletions, patch }]`. */
export const getMergeRequestDiff = ({ number, ...target }) => linea.get(`${base(target)}/mrs/${number}/diff`, opts(target));

export const addMergeRequestComment = ({ number, body, ...target }) => linea.post(`${base(target)}/mrs/${number}/threads`, { body }, opts(target));

export const createMergeRequest = ({ title, description, sourceBranch, targetBranch, ...target }) =>
  linea.post(`${base(target)}/mrs`, { title, description, sourceBranch, targetBranch }, opts(target));
