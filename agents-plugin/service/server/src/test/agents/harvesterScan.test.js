import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What starts the Harvester: each merge request people merged into a product's main, once.
 */

const enqueued = [];
let alreadyRun = new Set();

vi.mock('typedi', () => {
  const store = new Map();
  return { Container: { get: (k) => store.get(k), set: (k, v) => store.set(k, v) } };
});
vi.mock('../../model/repositories/LineRepository.js', () => {
  class LineRepository {
    async findById(id) { return { _id: id, name: 'Shops' }; }
    async getAll() { return [{ _id: 'L1', name: 'Shops' }]; }
  }
  return { default: LineRepository };
});
vi.mock('../../model/repositories/ProductRepository.js', () => {
  class ProductRepository {
    async findByLineId() { return [{ _id: 'p1', spec: { basicData: { name: 'Shop A' } } }, { _id: 'p2', spec: { basicData: { name: 'Shop B' } } }]; }
  }
  return { default: ProductRepository };
});
vi.mock('../../agents/core/AgentRunner.js', () => {
  class AgentRunner {
    async enqueueNew(args) { enqueued.push(args); return { _id: `run-${enqueued.length}` }; }
  }
  return { default: AgentRunner };
});
vi.mock('../../agents/models/AgentRun.js', () => ({
  default: { exists: async (q) => alreadyRun.has(`${q['scope.productId']}!${q['input.mrNumber']}`) },
}));
vi.mock('../../agents/tools/git.js', () => ({ branches: { default: 'main' } }));
vi.mock('../../agents/triggers/actors.js', () => ({ botUserId: async () => 'bot' }));

const recent = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString();
const old = new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString();
vi.mock('../../linea/issues.js', () => ({
  listMergeRequests: async ({ id }) => {
    if (id === 'p2') throw new Error('LINEA GET → 403');
    return [
      { number: 1, title: 'New report', state: 'merged', targetBranch: 'main', mergedAt: recent },
      { number: 2, title: 'Into a branch', state: 'merged', targetBranch: 'develop', mergedAt: recent },
      { number: 3, title: 'Long ago', state: 'merged', targetBranch: 'main', mergedAt: old },
    ];
  },
}));

const { Container } = await import('typedi');
const { default: LineRepository } = await import('../../model/repositories/LineRepository.js');
const { default: ProductRepository } = await import('../../model/repositories/ProductRepository.js');
const { default: AgentRunner } = await import('../../agents/core/AgentRunner.js');
Container.set(LineRepository, new LineRepository());
Container.set(ProductRepository, new ProductRepository());
Container.set(AgentRunner, new AgentRunner());
const { harvestable, scanForHarvests } = await import('../../agents/triggers/harvesterScan.js');

describe('harvester scan', () => {
  beforeEach(() => {
    enqueued.length = 0;
    alreadyRun = new Set();
  });

  it('starts one run per recent merge request into main, and skips the products it cannot read', async () => {
    const { started, skipped } = await scanForHarvests({ userId: 'u1' });
    expect(enqueued).toEqual([expect.objectContaining({
      agentType: 'harvester',
      scope: { lineId: 'L1', productId: 'p1' },
      input: { mrNumber: 1, mrTitle: 'New report' },
      userId: 'u1',
    })]);
    expect(started).toEqual([expect.objectContaining({ product: 'Shop A', mergeRequest: 1 })]);
    expect(skipped).toEqual([expect.objectContaining({ product: 'Shop B' })]);
  });

  it('does not look at the same merge request twice', async () => {
    alreadyRun.add('p1!1');
    const { started } = await scanForHarvests({ userId: 'u1', lineId: 'L1' });
    expect(started).toEqual([]);
  });

  it('keeps only merged requests into the branch, after the date', () => {
    const since = new Date('2026-11-01');
    expect(harvestable([
      { number: 1, state: 'merged', targetBranch: 'main', mergedAt: '2026-11-02' },
      { number: 2, state: 'closed', targetBranch: 'main', mergedAt: null },
      { number: 3, state: 'merged', targetBranch: 'main', mergedAt: '2026-10-01' },
    ], { since, branch: 'main' }).map((m) => m.number)).toEqual([1]);
  });
});
