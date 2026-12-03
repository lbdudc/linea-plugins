import { describe, expect, it } from 'vitest';

import { agentStats, evolverDetail, groupRuns, unresolvedFailures, workKey, filesOfRun, harvesterDetail, harvesterStats, issuesOfRun, outcomesFor, proposedChanges, parsePatch, runHistory, updaterDetail, workOutcome } from '../../../../../client/agents/components/agents/runDetail.js';

const harvest = (over = {}) => ({
  _id: 'r1',
  agentType: 'harvester',
  status: 'done',
  createdAt: '2026-11-03T10:00:00Z',
  updatedAt: '2026-11-03T10:02:00Z',
  input: { mrNumber: 7, mrTitle: 'Add CSV export' },
  steps: [
    { name: 'read-merge-request', status: 'done', startedAt: '2026-11-03T10:00:01Z', outputSummary: { summary: '!7: 1 files', mergeRequest: { number: 7, title: 'Add CSV export', webUrl: 'w' }, files: [{ newPath: 'a.js', patch: '+x' }], totalFiles: 1, product: { name: 'Shop A' } } },
    { name: 'assess', status: 'done', startedAt: '2026-11-03T10:00:05Z', outputSummary: { verdict: 'feature', title: 'CSV export', summaryLine: 'feature: CSV export' } },
    { name: 'open-spl-issue', status: 'done', startedAt: '2026-11-03T10:01:00Z', outputSummary: { summary: 'Opened #12', issue: { number: 12 } } },
  ],
  result: { verdict: 'feature', issue: { number: 12, title: 'CSV export', webUrl: 'u' } },
  ...over,
});

describe('harvesterDetail', () => {
  it('reads the merge request, its files, the verdict and the issue from the steps', () => {
    const d = harvesterDetail(harvest());
    expect(d.mergeRequest.title).toBe('Add CSV export');
    expect(d.files).toHaveLength(1);
    expect(d.verdict).toBe('feature');
    expect(d.issue.number).toBe(12);
  });

  it('falls back on the input for a run that failed before reading anything', () => {
    const d = harvesterDetail(harvest({ status: 'failed', steps: [], result: undefined }));
    expect(d.mergeRequest).toEqual({ number: 7, title: 'Add CSV export' });
    expect(d.files).toEqual([]);
    expect(d.issue).toBeNull();
  });
});

describe('workOutcome and harvesterStats', () => {
  it('says where each piece of work stands, and counts them', () => {
    const runs = [
      harvest(),
      harvest({ _id: 'r2', result: { verdict: 'product-specific', issue: null }, steps: [] }),
      harvest({ _id: 'r3', status: 'running', result: undefined, steps: [] }),
      harvest({ _id: 'r4', status: 'failed', result: undefined, steps: [] }),
      { _id: 'x', agentType: 'sync', status: 'failed' },
    ];
    expect(runs.slice(0, 4).map(workOutcome)).toEqual(['proposed', 'not-for-line', 'working', 'failed']);
    const issues = [
      { openedBy: 'harvester', handler: 'harvester', stage: 'waiting', labels: ['agent::harvester', 'harvest::proposed'] },
      { openedBy: 'harvester', handler: 'spl-evolver', stage: 'queued', labels: ['agent::harvester', 'harvest::accepted'] },
      { openedBy: 'harvester', handler: 'spl-evolver', stage: 'review', labels: ['agent::harvester', 'harvest::accepted', 'plan::in-review'] },
      { openedBy: 'harvester', handler: 'harvester', stage: 'closed', labels: ['agent::harvester'] },
      { openedBy: null, handler: null, stage: 'none', labels: [] },
    ];
    expect(harvesterStats(runs, issues)).toEqual({ looked: 4, working: 1, notForLine: 1, failed: 1, waiting: 1, accepted: 2, closed: 1 });
  });
});

describe('the other agents', () => {
  const updater = (over = {}) => ({
    _id: 'u1',
    agentType: 'product-updater',
    status: 'done',
    scope: { lineId: 'L1' },
    input: { mrNumber: 9, mrTitle: 'Add payments' },
    steps: [{ name: 'read-line-change', outputSummary: { line: { id: 'L1', name: 'Shops' }, mergeRequest: { number: 9, title: 'Add payments' }, products: [{ id: 'p1' }, { id: 'p2' }] } }],
    result: { clean: ['Shop A'], broken: [{ product: 'Shop B', productId: 'p2', outcome: 'conflicts', issue: { number: 31 } }] },
    ...over,
  });
  const evolver = (mode, over = {}) => ({
    _id: `e-${mode}`,
    agentType: 'spl-evolver',
    status: 'done',
    scope: { lineId: 'L1' },
    input: { issueNumber: 4, mode },
    steps: [],
    result: mode === 'implement' ? { mergeRequest: { number: 21 } } : { plan: {} },
    ...over,
  });

  it('reads a Product updater run: the line change and the products that broke', () => {
    const d = updaterDetail(updater());
    expect(d.mergeRequest.title).toBe('Add payments');
    expect(d.broken[0].issue.number).toBe(31);
    expect(workOutcome(updater())).toBe('broke');
    expect(workOutcome(updater({ result: { clean: ['A', 'B'], broken: [] } }))).toBe('updated');
  });

  it('reads an evolver run: planned, or the merge request it opened', () => {
    expect(workOutcome(evolver('plan'))).toBe('planned');
    expect(workOutcome(evolver('implement'))).toBe('mr-opened');
    expect(evolverDetail(evolver('implement')).mergeRequest.number).toBe(21);
    expect(evolverDetail(evolver('plan')).issue).toEqual({ number: 4, title: '' });
  });

  it('gives each agent its own numbers, flagging what to look at', () => {
    const issues = [
      { openedBy: 'product-updater', handler: 'product-updater', stage: 'waiting', labels: ['update::fix-proposed'] },
      { openedBy: 'product-updater', handler: 'product-updater', stage: 'done', labels: ['update::fixed'] },
      { openedBy: null, handler: 'spl-evolver', stage: 'waiting', labels: ['plan::proposed'] },
      { openedBy: null, handler: 'spl-evolver', stage: 'working', labels: ['plan::approved'] },
    ];
    const numbers = (agent, runs) => Object.fromEntries(agentStats(agent, runs, issues).map((s) => [s.key, s.n]));
    expect(numbers('product-updater', [updater(), updater({ _id: 'u2', result: { clean: ['A', 'B'], broken: [] } })])).toEqual({
      changes_taken: 2, products_updated: 3, products_broke: 1, fixes_waiting: 1, fixed: 1, failed: 0,
    });
    expect(numbers('spl-evolver', [evolver('plan'), evolver('implement'), evolver('plan', { _id: 'x', input: { issueNumber: 5, mode: 'plan' } })])).toEqual({
      issues_worked: 2, plans_waiting: 1, approved: 1, mrs_opened: 1, failed: 0,
    });
    expect(agentStats('spl-evolver', [], issues).find((s) => s.key === 'plans_waiting').attention).toBe(true);
  });

  it('offers each agent the outcomes it can have', () => {
    expect(outcomesFor('product-updater')).toContain('broke');
    expect(outcomesFor('harvester')).not.toContain('broke');
  });
});

describe('runHistory', () => {
  it('tells the run in order, with what each step found', () => {
    const items = runHistory(harvest({ trigger: { kind: 'scheduled' } }));
    expect(items.map((i) => i.kind)).toEqual(['created', 'step', 'step', 'step', 'ended']);
    expect(items[0].trigger).toBe('scheduled');
    expect(items[2]).toMatchObject({ title: 'Assess', text: 'feature: CSV export' });
  });
});

describe('parsePatch', () => {
  it('numbers the lines of each side', () => {
    const rows = parsePatch('@@ -3,3 +3,4 @@ fn\n keep\n-old\n+new\n+more\n keep2\n');
    expect(rows.map((r) => [r.type, r.old ?? null, r.new ?? null, r.text])).toEqual([
      ['hunk', null, null, '@@ -3,3 +3,4 @@ fn'],
      ['ctx', 3, 3, 'keep'],
      ['del', 4, null, 'old'],
      ['add', null, 4, 'new'],
      ['add', null, 5, 'more'],
      ['ctx', 5, 6, 'keep2'],
    ]);
  });

  it('keeps the note of a patch cut short', () => {
    const rows = parsePatch('@@ -1 +1 @@\n+a\n… (500 more characters)');
    expect(rows.at(-1)).toEqual({ type: 'note', text: '… (500 more characters)' });
  });
});

describe('issuesOfRun: the issues a run worked on, to open them in their panel', () => {
  const scope = { lineId: 'L1', productId: 'p1' };
  it('the harvest, the plan, the fix and the broken products', () => {
    expect(issuesOfRun({ agentType: 'harvester', scope: { lineId: 'L1' }, result: { issue: { number: 4, title: 'CSV', webUrl: 'u' } } }))
      .toEqual([{ kind: 'line', id: 'L1', lineId: 'L1', number: 4, title: 'CSV', webUrl: 'u' }]);
    expect(issuesOfRun({ agentType: 'product-evolver', scope, input: { mode: 'plan', issueNumber: 2, issueTitle: 'Dark' } }))
      .toEqual([expect.objectContaining({ kind: 'product', id: 'p1', number: 2 })]);
    expect(issuesOfRun({ agentType: 'sync', scope, input: { issue: { number: 1 } } })).toEqual([expect.objectContaining({ kind: 'product', id: 'p1', number: 1 })]);
    expect(issuesOfRun({ agentType: 'product-updater', scope: { lineId: 'L1' }, result: { broken: [{ productId: 'p1', issue: { number: 3 } }, { productId: 'p2' }] } }))
      .toEqual([expect.objectContaining({ kind: 'product', id: 'p1', number: 3, lineId: 'L1' })]);
    expect(issuesOfRun({ agentType: 'harvester', scope: { lineId: 'L1' } })).toEqual([]);
  });

  it('a review: the suggestions it opened, and its outcome', () => {
    const review = { agentType: 'spl-evolver', status: 'done', scope: { lineId: 'L1' }, input: { mode: 'review' }, result: { suggestions: [{ number: 7, title: 'Tests' }, { number: 8, title: 'Docs' }] } };
    expect(issuesOfRun(review).map((i) => [i.kind, i.number])).toEqual([['line', 7], ['line', 8]]);
    expect(workOutcome(review)).toBe('suggested');
    expect(outcomesFor('spl-evolver')).toContain('suggested');
  });
});

describe('the file changes of a run, and those proposed on an issue', () => {
  const evolverImplement = {
    _id: 'e2', agentType: 'spl-evolver', status: 'done', createdAt: '2026-11-03T12:00:00Z', input: { mode: 'implement' },
    steps: [{ name: 'think', status: 'done', outputSummary: { mode: 'implement', edits: [{ path: 'src/a.js', action: 'update', oldContent: 'a\n', newContent: 'b\n' }], newModelUvl: 'features\n  B', oldModelUvl: 'features\n  A' } }],
  };
  const fix = {
    _id: 'f1', agentType: 'sync', status: 'awaiting_approval', createdAt: '2026-11-03T11:00:00Z',
    proposals: [{ kind: 'merge_resolution', body: { fileEdits: [{ path: 'src/b.js', action: 'create', oldContent: '', newContent: 'x\n' }] } }],
  };
  const updater = { _id: 'u1', agentType: 'product-updater', status: 'done', createdAt: '2026-11-03T13:00:00Z', steps: [{ name: 'read-line-change', status: 'done', outputSummary: { files: [{ newPath: 'src/c.js', status: 'modified' }] } }] };

  it('an evolver\'s change: the feature model first, then each file with its diff', () => {
    const { files, total } = filesOfRun(evolverImplement, { modelLabel: 'Feature model' });
    expect(files.map((f) => [f.name, f.status, f.additions, f.deletions])).toEqual([['Feature model', 'model', 1, 1], ['src/a.js', 'modified', 1, 1]]);
    expect(total).toBe(2);
    expect(filesOfRun(fix).files.map((f) => [f.name, f.status])).toEqual([['src/b.js', 'added']]);
    expect(filesOfRun({ ...evolverImplement, input: { mode: 'plan' }, steps: [] }).files).toEqual([]);
  });

  it('on an issue: the latest work that touches files, the line\'s change only when nothing else has a diff', () => {
    expect(proposedChanges([fix, evolverImplement, updater]).run._id).toBe('e2');
    expect(proposedChanges([updater]).run._id).toBe('u1');
    expect(proposedChanges([])).toBeNull();
  });
});

describe('parsePatch: the git header', () => {
  it('leaves out the lines before the first hunk (the view shows the path), and keeps a "---" removed inside a hunk', () => {
    const rows = parsePatch('diff --git a/x.js b/x.js\nindex 1..2 100644\n--- a/x.js\n+++ b/x.js\n@@ -1,2 +1,2 @@\n a\n---- old\n+b\n');
    expect(rows.map((r) => r.type)).toEqual(['hunk', 'ctx', 'del', 'add']);
    expect(rows[2].text).toBe('--- old');
  });
});

describe('the runs of one piece of work go together', () => {
  const evo = (id, status, at, over = {}) => ({ _id: id, agentType: 'spl-evolver', status, createdAt: at, scope: { lineId: 'L1' }, input: { issueNumber: 4, mode: 'plan' }, steps: [], ...over });

  it('the last run is what the work came to; the ones before fold under it', () => {
    const runs = [
      evo('a', 'failed', '2026-11-01T10:00:00Z'),
      evo('b', 'failed', '2026-11-02T10:00:00Z'),
      evo('c', 'done', '2026-11-03T10:00:00Z'),
      evo('d', 'done', '2026-11-04T10:00:00Z', { input: { issueNumber: 5, mode: 'plan' } }),
      evo('e', 'done', '2026-11-05T10:00:00Z', { input: { mode: 'review' } }),
      evo('f', 'done', '2026-11-06T10:00:00Z', { input: { mode: 'review' } }),
    ];
    const groups = groupRuns(runs);
    // each review is a piece of work of its own
    expect(groups.map((g) => g.latest._id)).toEqual(['f', 'e', 'd', 'c']);
    expect(groups.find((g) => g.latest._id === 'c').earlier.map((r) => r._id)).toEqual(['b', 'a']);
    expect(workKey(runs[0])).toBe(workKey(runs[2]));
    expect(workKey(harvest())).toBe('harvester||!7');
  });

  it('a failure counts until a later run on the same work gets past it', () => {
    const tried = [evo('a', 'failed', '2026-11-01T10:00:00Z'), evo('b', 'failed', '2026-11-02T10:00:00Z')];
    expect(unresolvedFailures(tried)).toBe(1);
    expect(unresolvedFailures([...tried, evo('c', 'done', '2026-11-03T10:00:00Z')])).toBe(0);
    expect(agentStats('spl-evolver', [...tried, evo('c', 'done', '2026-11-03T10:00:00Z')], []).find((s) => s.key === 'failed')).toMatchObject({ n: 0, bad: false });
  });
});
