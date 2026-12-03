import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A push to main (a merge) starts the agent for it at once: the Harvester for a product, the Product updater for the line.
 */

const scans = [];

vi.mock('typedi', () => {
  const store = new Map();
  return { Container: { get: (k) => store.get(k), set: (k, v) => store.set(k, v) } };
});
vi.mock('../../model/repositories/ProductRepository.js', () => ({
  default: class { async findByRepoId(id) { return id === 55 ? { _id: 'p1', lineId: 'L1' } : null; } },
}));
vi.mock('../../model/repositories/LineRepository.js', () => ({
  default: class { async getAll() { return [{ _id: 'L1', repoId: 99 }]; } },
}));
vi.mock('../../agents/tools/git.js', () => ({ branches: { default: 'main' } }));
vi.mock('../../agents/triggers/harvesterScan.js', () => ({ scanForHarvests: async (args) => { scans.push(['harvester', args]); return { started: [{}] }; } }));
vi.mock('../../agents/triggers/issueWatch.js', () => ({ scanProductUpdates: async (args) => { scans.push(['product-updater', args]); return { started: [] }; } }));
vi.mock('../../agents/triggers/actors.js', () => ({
  userIdByUsername: async (u) => (u === 'ana' ? 'u-ana' : null),
  botUserId: async () => 'u-bot',
}));

const { Container } = await import('typedi');
for (const path of ['../../model/repositories/ProductRepository.js', '../../model/repositories/LineRepository.js']) {
  const { default: Cls } = await import(path);
  Container.set(Cls, new Cls());
}
const { onPushed } = await import('../../agents/triggers/pushTrigger.js');

describe('a push to main', () => {
  beforeEach(() => { scans.length = 0; });

  it('of a product: the Harvester looks at that line, as the person who pushed', async () => {
    const r = await onPushed({ repositoryId: 55, branch: 'main', username: 'ana' });
    expect(r.agent).toBe('harvester');
    expect(scans).toEqual([['harvester', { userId: 'u-ana', lineId: 'L1', trigger: 'git_push' }]]);
  });

  it('of the line: the Product updater looks, as the bot when the pusher is unknown', async () => {
    const r = await onPushed({ repositoryId: 99, branch: 'main', username: 'someone' });
    expect(r.agent).toBe('product-updater');
    expect(scans).toEqual([['product-updater', { userId: 'u-bot', lineId: 'L1', trigger: 'git_push' }]]);
  });

  it('to another branch, or of a repository that is neither: nothing', async () => {
    expect(await onPushed({ repositoryId: 55, branch: 'feature/x', username: 'ana' })).toBeNull();
    expect(await onPushed({ repositoryId: 7, branch: 'main', username: 'ana' })).toBeNull();
    expect(scans).toEqual([]);
  });
});
