import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Product updater, step by step, with LINEA faked: every product is generated again; one that breaks gets an issue, and one with
 * conflicts is handed to the resolver, linked to that issue.
 */

const calls = { issues: [], enqueued: [], mrComments: [] };
let existingIssues = [];

vi.mock('typedi', () => {
  const store = new Map();
  return { Container: { get: (k) => store.get(k), set: (k, v) => store.set(k, v) } };
});
vi.mock('../../agents/core/AgentRegistry.js', () => ({ registerAgent: () => {} }));
vi.mock('../../model/repositories/LineRepository.js', () => ({ default: class { async findById(id) { return { _id: id, name: 'Shops' }; } } }));
vi.mock('../../model/repositories/ProductRepository.js', () => ({
  default: class { async findByLineId() { return ['A', 'B', 'C'].map((x, i) => ({ _id: `p${i + 1}`, spec: { basicData: { name: `Shop ${x}` } } })); } },
}));
vi.mock('../../model/services/ProductService.js', () => ({
  default: class {
    async generateProduct({ id }) {
      if (id === 'p2') return { conflicts: true, stage: 'update', version: '1.2.0' };
      if (id === 'p3') throw new Error('engine crashed');
      return { conflicts: false };
    }
  },
}));
vi.mock('../../agents/core/AgentRunner.js', () => ({ default: class { async enqueueNew(args) { calls.enqueued.push(args); return { _id: 'sync1' }; } } }));
vi.mock('../../agents/models/AgentRun.js', () => ({ default: { findOne: () => ({ select: async () => null }) } }));
vi.mock('../../linea/issues.js', () => ({
  listMergeRequests: async () => [{ number: 9, title: 'Add payments', state: 'merged', webUrl: 'https://git/l/-/merge_requests/9' }],
  getMergeRequestDiff: async () => [{ newPath: 'model.uvl', status: 'modified', additions: 3, deletions: 0, patch: '+x' }],
  listIssues: async () => existingIssues,
  createIssue: async (args) => { calls.issues.push(args); return { number: 30 + calls.issues.length, title: args.title, webUrl: `https://git/p/-/issues/${30 + calls.issues.length}` }; },
  addMergeRequestComment: async (args) => { calls.mrComments.push(args); },
}));

const { Container } = await import('typedi');
for (const path of ['../../model/repositories/LineRepository.js', '../../model/repositories/ProductRepository.js', '../../model/services/ProductService.js', '../../agents/core/AgentRunner.js']) {
  const { default: Cls } = await import(path);
  Container.set(Cls, new Cls());
}
const { default: updater } = await import('../../agents/definitions/productUpdaterAgent.js');
const { updaterMarker } = await import('../../agents/definitions/productUpdaterIssue.js');

async function run() {
  const outputs = {};
  let result;
  for (const step of updater.steps) {
    const outcome = await step.run({ lineId: 'L1', userId: 'u1', input: { mrNumber: 9 }, run: { _id: 'up1' }, getStepOutput: (n) => outputs[n] });
    outputs[step.name] = outcome.output;
    if (outcome.result !== undefined) result = outcome.result;
  }
  return result;
}

describe('Product updater', () => {
  beforeEach(() => {
    for (const k of Object.keys(calls)) calls[k] = [];
    existingIssues = [];
  });

  it('updates every product, opens an issue on each one that broke, and hands conflicts to the resolver', async () => {
    const result = await run();
    expect(result.clean).toEqual(['Shop A']);
    expect(result.broken.map((b) => [b.product, b.outcome])).toEqual([['Shop B', 'conflicts'], ['Shop C', 'failed']]);

    expect(calls.issues.map((i) => [i.kind, i.id])).toEqual([['product', 'p2'], ['product', 'p3']]);
    expect(calls.issues[0].labels).toEqual(['agent::product-updater', 'update::broken']);
    // the product's name, which LINEA gives only in its spec
    expect(calls.issues[0].title).toBe(`Update to the line's "Add payments" broke Shop B`);
    expect(calls.issues[0].description).toContain(updaterMarker({ lineId: 'L1', mrNumber: 9, productId: 'p2' }));
    expect(calls.issues[0].description).toContain('conflicts');
    expect(calls.issues[1].description).toContain('engine crashed');

    // only the conflicts go to the resolver, linked to their issue
    expect(calls.enqueued).toEqual([expect.objectContaining({
      agentType: 'sync',
      scope: { lineId: 'L1', productId: 'p2' },
      input: expect.objectContaining({ version: '1.2.0', origin: 'product-updater', issue: { kind: 'product', productId: 'p2', number: 31 } }),
    })]);
    expect(calls.mrComments[0].body).toContain('1 updated cleanly, 2 broke');
  });

  it('finds the issue it opened before for the same change', async () => {
    existingIssues = [{ number: 7, title: 'old', webUrl: 'w', description: `${updaterMarker({ lineId: 'L1', mrNumber: 9, productId: 'p2' })}\n…` }];
    const result = await run();
    expect(result.broken[0].issue.number).toBe(7);
    expect(calls.issues.map((i) => i.id)).toEqual(['p3']);
  });
});
