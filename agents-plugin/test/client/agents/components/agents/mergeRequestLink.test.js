import { expect, test } from 'vitest';
import { mergeRequestRoute } from '../../../../../client/agents/components/agents/mergeRequestLink.js';

test('an issue\'s merge request opens in LINEA, on its line\'s or product\'s merge requests tab', () => {
  expect(mergeRequestRoute({ where: { kind: 'line', id: 'L1' }, mergeRequest: { number: 5 } })).toEqual({ path: '/lines/L1', query: { tab: 'mrs', mr: '5' } });
  expect(mergeRequestRoute({ where: { kind: 'product', id: 'P1' }, mergeRequest: { number: 2 } })).toEqual({ path: '/products/P1', query: { tab: 'mrs', mr: '2' } });
});

test('no link without a merge request', () => {
  expect(mergeRequestRoute({ where: { kind: 'line', id: 'L1' }, mergeRequest: null })).toBeNull();
  expect(mergeRequestRoute(null)).toBeNull();
});
