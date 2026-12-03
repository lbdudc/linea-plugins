import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = [];
const logged = [];
let current;
vi.mock('../../agents/models/IssueAction.js', () => ({ default: { create: async (doc) => { logged.push(doc); return doc; } } }));
vi.mock('../../linea/issues.js', () => ({
  getIssue: async () => current,
  updateIssue: async ({ changes }) => { calls.push(['update', changes]); return { ...current, ...changes }; },
  addIssueComment: async ({ body }) => { calls.push(['comment', body]); return {}; },
  listIssueComments: async () => [],
}));

const { actionsFor, changeFor, actOnIssue } = await import('../../agents/issues/issueActions.js');

const issue = (labels, state = 'opened') => ({ number: 7, labels, state });

describe('what a person can do on an issue from the Agents pages', () => {
  it('offers what fits where the issue stands', () => {
    expect(actionsFor(issue(['agent::harvester', 'harvest::proposed']), 'line')).toEqual(['approve', 'reject', 'comment', 'close']);
    expect(actionsFor(issue(['agent::evolve', 'plan::proposed']), 'line')).toEqual(['approve', 'reject', 'comment', 'close']);
    expect(actionsFor(issue(['agent::spl-evolver', 'evolver::suggestion']), 'line')).toEqual(['evolve', 'reject', 'comment', 'close']);
    expect(actionsFor(issue(['agent::product-updater', 'update::fix-proposed']), 'product')).toEqual(['approve', 'reject', 'comment', 'close']);
    expect(actionsFor(issue(['bug']), 'line')).toEqual(['evolve', 'comment', 'close']);
    expect(actionsFor(issue(['plan::approved']), 'line')).toEqual(['comment', 'close']);
    expect(actionsFor(issue(['bug'], 'closed'), 'line')).toEqual([]);
  });

  it('says it with the same labels a person would add on the issue', () => {
    expect(changeFor(issue(['agent::harvester', 'harvest::proposed', 'harvest::feature']), 'line', 'approve').labels)
      .toEqual(['agent::harvester', 'harvest::feature', 'harvest::accepted']);
    expect(changeFor(issue(['agent::evolve', 'plan::proposed']), 'line', 'approve').labels).toEqual(['agent::evolve', 'plan::approved']);
    expect(changeFor(issue(['agent::product-updater', 'update::fix-proposed']), 'product', 'approve').labels).toEqual(['agent::product-updater', 'update::approved']);
    expect(changeFor(issue(['agent::product-updater', 'update::fix-proposed']), 'product', 'reject').labels).toEqual(['agent::product-updater', 'update::rejected']);
    expect(changeFor(issue(['agent::spl-evolver', 'evolver::suggestion']), 'line', 'evolve').labels).toEqual(['agent::spl-evolver', 'evolver::suggestion', 'agent::evolve']);
    expect(changeFor(issue(['agent::harvester', 'harvest::proposed']), 'line', 'reject', 'Not for the line')).toEqual({ close: true, comment: 'Not for the line' });
  });

  it('refuses what does not fit, and an empty comment', () => {
    expect(() => changeFor(issue(['plan::approved']), 'line', 'approve')).toThrow('errors.action_not_allowed');
    expect(() => changeFor(issue(['bug']), 'line', 'comment', '  ')).toThrow('errors.content_validation');
  });
});

describe('acting on an issue', () => {
  beforeEach(() => { calls.length = 0; logged.length = 0; });

  it('writes the change through LINEA and wakes the agent that has the issue now', async () => {
    current = issue(['agent::harvester', 'harvest::proposed']);
    const r = await actOnIssue({ kind: 'line', id: 'l1', number: 7, action: 'approve', userId: 'u' });
    expect(calls).toEqual([['update', { labels: ['agent::harvester', 'harvest::accepted'] }]]);
    expect(r.agent).toBe('spl-evolver'); // an accepted harvest goes to the SPL evolver
    // told in the issue's panel: who, and the labels it changed
    expect(logged).toEqual([expect.objectContaining({ action: 'approve', labelsAdded: ['harvest::accepted'], labelsRemoved: ['harvest::proposed'], closed: false })]);

    current = issue(['agent::evolve', 'plan::proposed']);
    calls.length = 0;
    const c = await actOnIssue({ kind: 'product', id: 'p1', number: 7, action: 'comment', body: 'Use a flag', userId: 'u' });
    expect(calls).toEqual([['comment', 'Use a flag']]);
    expect(c.agent).toBe('product-evolver');
    expect(logged).toHaveLength(1); // a comment is on the issue itself
  });

  it('wakes nobody once closed', async () => {
    current = issue(['agent::spl-evolver', 'evolver::suggestion']);
    const r = await actOnIssue({ kind: 'line', id: 'l1', number: 7, action: 'reject', userId: 'u' });
    expect(calls).toEqual([['update', { state: 'closed' }]]);
    expect(r.agent).toBeNull();
  });
});
