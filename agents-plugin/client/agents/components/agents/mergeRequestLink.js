/**
 * Where LINEA shows a merge request an agent opened for an issue: the merge requests tab of the issue's line or product, with that one
 * open. `null` when the issue has none.
 */
export const mergeRequestRoute = (issue) => {
  const number = issue?.mergeRequest?.number;
  const where = issue?.where;
  if (!number || !where?.id) return null;
  return { path: `/${where.kind === 'line' ? 'lines' : 'products'}/${encodeURIComponent(where.id)}`, query: { tab: 'mrs', mr: String(number) } };
};
