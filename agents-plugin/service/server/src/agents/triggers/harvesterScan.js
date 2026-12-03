import { Container } from 'typedi';
import LineRepository from '../../model/repositories/LineRepository.js';
import ProductRepository from '../../model/repositories/ProductRepository.js';
import AgentRunner from '../core/AgentRunner.js';
import AgentRun from '../models/AgentRun.js';
import { branches } from '../tools/git.js';
import { productName } from '../tools/productName.js';
import { listMergeRequests } from '../../linea/issues.js';

/**
 * What starts the Harvester: the merge requests people merged into a product's main branch (not the ones LINEA opens when it generates
 * or syncs). It asks LINEA for them, so it works whatever the git host and wherever the host can or cannot reach LINEA with a webhook;
 * each merge request is looked at once.
 *
 * The scheduler has it look as each line's settings say (see scheduler.js), and a person can have it look now from its page.
 */

const DEFAULT_SINCE_DAYS = 14;

/** The merged merge requests of a product worth harvesting: people's, into main, merged after `since`. */
export const harvestable = (mergeRequests, { since, branch = branches.default }) =>
  (mergeRequests ?? []).filter((mr) => mr.state === 'merged' && mr.targetBranch === branch && mr.mergedAt && new Date(mr.mergedAt) >= since);

export const scanForHarvests = async ({ userId, lineId, sinceDays = DEFAULT_SINCE_DAYS, trigger = 'scheduled' }) => {
  const since = new Date(Date.now() - sinceDays * 24 * 3600 * 1000);
  const lines = lineId
    ? [await Container.get(LineRepository).findById(lineId, { userId })].filter(Boolean)
    : await Container.get(LineRepository).getAll({ userId });

  const started = [];
  const skipped = [];
  for (const line of lines) {
    const products = await Container.get(ProductRepository).findByLineId(String(line._id), { userId });
    for (const product of products ?? []) {
      const productId = String(product._id);
      let merged;
      try {
        merged = await listMergeRequests({ kind: 'product', id: productId, userId, state: 'merged', origin: 'manual', perPage: 50 });
      } catch (error) {
        skipped.push({ productId, product: productName(product), reason: error?.message ?? String(error) });
        continue;
      }
      for (const mr of harvestable(merged, { since })) {
        if (await AgentRun.exists({ agentType: 'harvester', 'scope.productId': productId, 'input.mrNumber': mr.number })) continue;
        const run = await Container.get(AgentRunner).enqueueNew({
          agentType: 'harvester',
          scope: { lineId: String(line._id), productId },
          input: { mrNumber: mr.number, mrTitle: mr.title },
          trigger: { kind: trigger, payload: { mergeRequest: mr.number, mergedAt: mr.mergedAt } },
          userId,
        });
        started.push({ runId: String(run._id), product: productName(product), mergeRequest: mr.number, title: mr.title });
      }
    }
  }
  return { lines: lines.length, started, skipped };
};
