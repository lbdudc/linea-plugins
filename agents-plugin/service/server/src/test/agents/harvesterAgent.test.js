import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Harvester, step by step, with LINEA and the model faked: a merge request merged into a product becomes an issue on the line when
 * it is a feature, nothing when it is not, and the same merge request never opens a second issue.
 */

const calls = { created: [], commented: [] };
let issues = [];
let assessment = null;

vi.mock('../../linea/issues.js', () => ({
  listMergeRequests: async () => [{ number: 7, title: 'Add CSV export', description: 'Export the orders', author: 'ana', webUrl: 'https://git/p/-/merge_requests/7', state: 'merged', targetBranch: 'main', mergedAt: '2026-11-03T10:00:00Z' }],
  getMergeRequestDiff: async () => [{ oldPath: 'src/export.js', newPath: 'src/export.js', status: 'added', additions: 30, deletions: 0, patch: '+export const toCsv = () => {}' }],
  listIssues: async () => issues,
  createIssue: async (args) => { calls.created.push(args); return { number: 12, title: args.title, webUrl: 'https://git/line/-/issues/12' }; },
  addMergeRequestComment: async (args) => { calls.commented.push(args); },
}));
vi.mock('../../agents/tools/git.js', () => ({
  productAccess: async () => ({ product: { _id: 'p1', spec: { basicData: { name: 'Shop A' } } }, line: { _id: 'L1', name: 'Shops', repoId: 99 } }),
  branches: { default: 'main' },
}));
vi.mock('../../agents/tools/lineModel.js', () => ({ readLineModel: async () => ({ type: 'UVL', content: 'features\n  Shop\n    optional\n      Orders' }) }));
vi.mock('../../agents/tools/splContext.js', () => ({ normalizeFeatureSelection: () => ['Shop', 'Orders'] }));
vi.mock('../../agents/core/llm.js', () => ({ complete: async () => ({ toolUses: [{ name: 'harvest_assessment', input: assessment }] }) }));
vi.mock('../../agents/core/AgentRegistry.js', () => ({ registerAgent: () => {} }));

const { default: harvester, diffForPrompt, trimFiles } = await import('../../agents/definitions/harvesterAgent.js');
const { harvesterIssue, harvesterMarker, HARVESTER_LABELS } = await import('../../agents/definitions/harvesterIssue.js');

// runs every step like the runner does: each one reads what the ones before it gave
async function run(input = { mrNumber: 7 }) {
  const outputs = {};
  let result;
  for (const step of harvester.steps) {
    const outcome = await step.run({ productId: 'p1', userId: 'u1', input, memories: [], instructions: '', getStepOutput: (name) => outputs[name] });
    outputs[step.name] = outcome.output;
    if (outcome.result !== undefined) result = outcome.result;
  }
  return { outputs, result };
}

const feature = { verdict: 'feature', title: 'Offer CSV export of orders', summary: 'Exports orders as CSV.', rationale: 'Any shop with Orders could use it.', featureName: 'CsvExport', parentFeature: 'Orders', files: ['src/export.js'], confidence: 0.8 };

describe('Harvester', () => {
  beforeEach(() => {
    calls.created = [];
    calls.commented = [];
    issues = [];
  });

  it('opens an issue on the line for a feature, and tells the merge request', async () => {
    assessment = feature;
    const { result } = await run();

    expect(calls.created).toHaveLength(1);
    const created = calls.created[0];
    expect(created).toMatchObject({ kind: 'line', id: 'L1', userId: 'u1', title: 'Offer CSV export of orders' });
    expect(created.labels).toEqual([HARVESTER_LABELS.agent, HARVESTER_LABELS.proposed, 'harvest::feature']);
    expect(created.description).toContain(harvesterMarker({ productId: 'p1', mrNumber: 7 }));
    expect(created.description).toContain('[Add CSV export (!7)](https://git/p/-/merge_requests/7)');
    expect(created.description).toContain('`CsvExport` under `Orders`');
    expect(calls.commented).toEqual([expect.objectContaining({ kind: 'product', id: 'p1', number: 7 })]);
    expect(calls.commented[0].body).toContain('#12');
    expect(result).toMatchObject({ verdict: 'feature', issue: { number: 12 } });
  });

  it('opens nothing for a change that only fits this product', async () => {
    assessment = { ...feature, verdict: 'product-specific' };
    const { result } = await run();
    expect(calls.created).toEqual([]);
    expect(calls.commented).toEqual([]);
    expect(result).toMatchObject({ verdict: 'product-specific', issue: null });
  });

  it('finds the issue it opened before instead of opening another', async () => {
    assessment = feature;
    issues = [{ number: 5, title: 'Earlier', webUrl: 'u', description: `${harvesterMarker({ productId: 'p1', mrNumber: 7 })}\nbody` }];
    const { result } = await run();
    expect(calls.created).toEqual([]);
    expect(calls.commented).toEqual([]);
    expect(result.issue.number).toBe(5);
  });

  it('needs the merge request to look at', async () => {
    await expect(run({})).rejects.toThrow(/mrNumber/);
  });
});

describe('the diff in the prompt', () => {
  it('cuts long patches and says how many files were left out', () => {
    const files = trimFiles(Array.from({ length: 30 }, (_, i) => ({ newPath: `f${i}.js`, status: 'modified', patch: 'x'.repeat(3000) })));
    expect(files).toHaveLength(25);
    expect(files[0].patch).toMatch(/… \(500 more characters\)$/);
    const text = diffForPrompt(files, 30);
    expect(text).toMatch(/… and \d+ more files$/);
    expect(text.length).toBeLessThan(45_000);
  });
});

describe('the issue', () => {
  it('says how to answer it', () => {
    const issue = harvesterIssue({
      read: { product: { name: 'Shop A' }, mergeRequest: { number: 7, title: 'T', webUrl: 'w', author: 'ana' } },
      assessment: { ...feature, verdict: 'improvement', featureName: undefined },
      marker: '<!-- m -->',
    });
    expect(issue.description).toContain(`\`${HARVESTER_LABELS.accepted}\``);
    expect(issue.description).toContain('improvement every product');
    expect(issue.description).not.toContain('Proposed feature');
  });
});
