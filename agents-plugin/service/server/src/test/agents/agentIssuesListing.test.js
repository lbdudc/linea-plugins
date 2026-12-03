import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { setup, clear, teardown } from '../setup.js';

// LINEA, as the listing asks it: two lines (one with a product), their issues and their open merge requests
const calls = { issues: 0, products: [] };
let slow = null;
vi.mock('../../model/repositories/LineRepository.js', () => ({
  default: class { getAll = async () => [{ _id: 'L1', name: 'Shops' }, { _id: 'L2', name: 'Calc' }]; findById = async (id) => ({ _id: id, name: 'Shops' }); },
}));
vi.mock('../../model/repositories/ProductRepository.js', () => ({
  default: class { findByLineId = async (lineId) => { calls.products.push(lineId); return lineId === 'L1' ? [{ _id: 'P1', name: 'Shop A' }] : []; }; },
}));
vi.mock('../../linea/issues.js', () => ({
  listIssues: async ({ kind, id }) => {
    calls.issues += 1;
    if (slow) await slow;
    return kind === 'line' && id === 'L1'
      ? [{ number: 4, title: 'Round sums', state: 'opened', labels: [] }, { number: 5, title: 'Dark mode', state: 'opened', labels: [] }]
      : [];
  },
  listMergeRequests: async ({ kind, id, state }) => (kind === 'line' && id === 'L1' && state === 'opened'
    ? [{ number: 9, title: 'Round the sums', description: 'Closes #4', sourceBranch: 'round', webUrl: 'https://git/mr/9', createdAt: '2026-11-01' }]
    : []),
  listIssueLabelEvents: async () => [],
}));

const { forgetIssues, issuesOfMergeRequest, listAllIssues } = await import('../../agents/issues/agentIssues.js');
const { Container } = await import('typedi');
const { default: LineRepository } = await import('../../model/repositories/LineRepository.js');
const { default: ProductRepository } = await import('../../model/repositories/ProductRepository.js');
Container.set(LineRepository, new LineRepository());
Container.set(ProductRepository, new ProductRepository());

beforeAll(setup);
afterEach(clear);
afterAll(teardown);
beforeEach(() => { forgetIssues(); calls.issues = 0; calls.products = []; slow = null; });

test('the issues a merge request is for: #N in its title or description, or a branch named after one; not another project\'s, an MR or an epic', () => {
  expect([...issuesOfMergeRequest({ title: 'Round sums (#4)', description: 'Closes #7, see !3 and &2 and other/project#8' })]).toEqual([4, 7]);
  expect([...issuesOfMergeRequest({ title: 'Round sums', description: '', sourceBranch: '12-round-sums' })]).toEqual([12]);
  expect([...issuesOfMergeRequest({ title: 'Nothing', description: 'colour #fff and https://host/x#section', sourceBranch: 'main' })]).toEqual([]);
});

test('an issue with an open merge request a person made links to it', async () => {
  const { issues } = await listAllIssues({ userId: 'u1' });
  const byNumber = Object.fromEntries(issues.map((i) => [i.number, i]));
  expect(byNumber[4].mergeRequest).toEqual({ number: 9, title: 'Round the sums', webUrl: 'https://git/mr/9' });
  expect(byNumber[5].mergeRequest).toBeNull();
  // the products of every line, asked once each
  expect(calls.products.sort()).toEqual(['L1', 'L2']);
});

test('two asking at once share one reading', async () => {
  await Promise.all([listAllIssues({ userId: 'u1' }), listAllIssues({ userId: 'u1' })]);
  // three places (two lines and a product), read once
  expect(calls.issues).toBe(3);
});

test('an older listing comes at once, marked stale, while it is read again; fresh waits for the new one', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    await listAllIssues({ userId: 'u1' });
    expect(calls.issues).toBe(3);
    vi.setSystemTime(Date.now() + 60_000);
    let release;
    slow = new Promise((resolve) => { release = resolve; });
    const old = await listAllIssues({ userId: 'u1' });
    expect(old.stale).toBe(true);
    expect(old.issues).toHaveLength(2);
    // the new reading is under way: fresh joins it
    const again = listAllIssues({ userId: 'u1', fresh: true });
    release();
    const fresh = await again;
    expect(fresh.stale).toBeUndefined();
    expect(calls.issues).toBe(6);
    // and is kept: the next one is not stale
    expect((await listAllIssues({ userId: 'u1' })).stale).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
