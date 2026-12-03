import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import mongoose from 'mongoose';
import { setup, clear, teardown } from '../setup.js';
import AgentRun from '../../agents/models/AgentRun.js';
import { labelChanges, runsForIssue } from '../../agents/issues/agentIssues.js';

beforeAll(setup);
afterEach(clear);
afterAll(teardown);

const id = () => new mongoose.Types.ObjectId();

test('the runs on an issue of the line: the harvest that opened it and the SPL evolver\'s, not other issues\'', async () => {
  const lineId = id();
  const productId = id();
  await AgentRun.create([
    { agentType: 'harvester', scope: { lineId, productId }, input: { mrNumber: 7 }, result: { issue: { number: 12 } } },
    { agentType: 'spl-evolver', scope: { lineId }, input: { issueNumber: 12, mode: 'plan' } },
    { agentType: 'spl-evolver', scope: { lineId }, input: { issueNumber: 13, mode: 'plan' } },
    { agentType: 'product-evolver', scope: { lineId, productId }, input: { issueNumber: 12, mode: 'plan' } },
  ]);

  const runs = await runsForIssue({ kind: 'line', id: String(lineId), number: 12 });
  expect(runs.map((r) => r.agentType)).toEqual(['harvester', 'spl-evolver']);
});

test('the runs on an issue of a product: the update that broke it, the fix, and the Product evolver\'s', async () => {
  const lineId = id();
  const productId = id();
  const other = id();
  await AgentRun.create([
    { agentType: 'product-updater', scope: { lineId }, input: { mrNumber: 9 }, result: { broken: [{ productId: String(productId), issue: { number: 3 } }, { productId: String(other), issue: { number: 3 } }] } },
    { agentType: 'sync', scope: { lineId, productId }, input: { issue: { kind: 'product', productId: String(productId), number: 3 } } },
    { agentType: 'product-evolver', scope: { lineId, productId }, input: { issueNumber: 3, mode: 'plan' } },
    { agentType: 'sync', scope: { lineId, productId: other }, input: { issue: { kind: 'product', productId: String(other), number: 3 } } },
  ]);

  const runs = await runsForIssue({ kind: 'product', id: String(productId), number: 3 });
  expect(runs.map((r) => r.agentType)).toEqual(['product-updater', 'sync', 'product-evolver']);
});

test('the labels changed on the host: one row per person and minute, without what was done from the pages', () => {
  const at = (s) => `2026-11-17T10:00:${String(s).padStart(2, '0')}Z`;
  const events = [
    { label: 'agent::evolve', action: 'added', author: 'ana', createdAt: at(0) },
    { label: 'bug', action: 'removed', author: 'ana', createdAt: at(5) },
    { label: 'plan::approved', action: 'added', author: 'dgarcia', createdAt: at(30) },
    { label: 'plan::proposed', action: 'removed', author: 'dgarcia', createdAt: at(30) },
  ];
  // dgarcia approved the plan from the pages
  const actions = [{ action: 'approve', at: at(31), labelsAdded: ['plan::approved'], labelsRemoved: ['plan::proposed'] }];
  expect(labelChanges(events, actions)).toEqual([{ by: 'ana', at: at(0), added: ['agent::evolve'], removed: ['bug'] }]);
  expect(labelChanges(events)).toHaveLength(2);
  expect(labelChanges(undefined)).toEqual([]);
});

test('the merge requests the evolvers opened, by issue: the newest one of each, not a review\'s or another place\'s', async () => {
  const { agentMergeRequests } = await import('../../agents/issues/agentIssues.js');
  const lineId = id();
  const productId = id();
  const mr = (number) => ({ number, title: `MR ${number}`, webUrl: `https://host/mr/${number}` });
  await AgentRun.create([
    { agentType: 'spl-evolver', scope: { lineId }, input: { issueNumber: 4, mode: 'implement' }, result: { mergeRequest: mr(5) } },
    { agentType: 'spl-evolver', scope: { lineId }, input: { issueNumber: 4, mode: 'implement' }, result: { mergeRequest: mr(6) } },
    { agentType: 'spl-evolver', scope: { lineId }, input: { issueNumber: 7, mode: 'plan' } },
    { agentType: 'product-evolver', scope: { lineId, productId }, input: { issueNumber: 1, mode: 'implement' }, result: { mergeRequest: mr(2) } },
    { agentType: 'spl-evolver', scope: { lineId: id() }, input: { issueNumber: 4, mode: 'implement' }, result: { mergeRequest: mr(9) } },
  ]);

  const found = await agentMergeRequests([{ kind: 'line', id: String(lineId) }, { kind: 'product', id: String(productId) }]);
  expect(Object.fromEntries(found)).toEqual({
    [`line:${lineId}#4`]: mr(6),
    [`product:${productId}#1`]: mr(2),
  });
});
