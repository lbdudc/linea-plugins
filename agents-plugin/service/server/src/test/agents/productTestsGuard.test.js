import { test, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { ProductSpecUnavailableError } from '../../model/services/ProductSpecService.js';
import { testFileEdits } from '../../agents/sync/productTests.js';
import { setup, clear, teardown } from '../setup.js';
import { runAs } from '../../linea/actingUser.js';
import { createUser, createLine, createProduct, noFeatureSpec, setupFakeLinea, resetFakeLinea, teardownFakeLinea, fakeLinea } from '../support/world.js';

beforeAll(setup);
beforeAll(setupFakeLinea);
afterEach(clear);
afterEach(resetFakeLinea);
afterAll(teardown);
afterAll(teardownFakeLinea);

test('testFileEdits: when the git host cannot be read, it stops before giving a test verdict — never a silent noTestCommand or pass', async () => {
  const user = await createUser('product-test-cut');
  const line = createLine({ user, name: 'ProductTestCutLine' });
  const product = createProduct({ line, spec: noFeatureSpec('ProductTestCutProduct') });

  fakeLinea().state.infra = true;
  await expect(runAs(user._id, () =>
    testFileEdits({ userId: user._id, productId: String(product._id), branch: 'main', fileEdits: [] })
  )).rejects.toBeInstanceOf(ProductSpecUnavailableError);
});
