import { Container } from 'typedi';
import domainEvents, { DOMAIN_EVENTS } from '../../model/events/domainEvents.js';
import LineRepository from '../../model/repositories/LineRepository.js';
import ProductRepository from '../../model/repositories/ProductRepository.js';
import { runAs } from '../../linea/actingUser.js';
import { branches } from '../tools/git.js';
import { scanForHarvests } from './harvesterScan.js';
import { scanProductUpdates } from './issueWatch.js';
import { botUserId, userIdByUsername } from './actors.js';
import LineSettingsRepository from '../models/LineSettingsRepository.js';
import { budgetOf } from './scheduler.js';

/**
 * A merge request merged into the main branch of a product or of the line is a push there, and LINEA tells it (`git:pushed`). Then the
 * agent for it looks at once instead of at its next turn: the Harvester for a product, the Product updater for the line. Both look at
 * what LINEA says was merged, so a push that was not a merge, or that arrives twice, starts nothing.
 *
 * The host takes a moment to show the merge request as merged after the push: the look waits that long. A line that spent its month
 * (its settings' `budget`) starts nothing by itself: a person can still have the agent look from its page.
 */
const SETTLE_MS = Number(process.env.AGENTS_PUSH_SETTLE_MS ?? 15_000);

export const onPushed = async ({ repositoryId, host, branch, username }) => {
  if (branch && branch !== branches.default) return null;
  const userId = (await userIdByUsername(username)) ?? (await botUserId());
  if (!userId) return null;

  const spent = async (lineId) => {
    try {
      return (await budgetOf(lineId, await Container.get(LineSettingsRepository).get(lineId))).over;
    } catch {
      return false; // (a check that fails stops nothing)
    }
  };
  return runAs(userId, async () => {
    const product = await Container.get(ProductRepository).findByRepoId(repositoryId, { userId, host });
    if (product) {
      const lineId = String(product.lineId);
      if (await spent(lineId)) return { agent: 'harvester', skipped: 'budget', started: [] };
      return { agent: 'harvester', ...(await scanForHarvests({ userId, lineId, trigger: 'git_push' })) };
    }
    const line = (await Container.get(LineRepository).getAll({ userId })).find((l) => String(l.repoId) === String(repositoryId));
    if (line) {
      if (await spent(String(line._id))) return { agent: 'product-updater', skipped: 'budget', started: [] };
      return { agent: 'product-updater', ...(await scanProductUpdates({ userId, lineId: String(line._id), trigger: 'git_push' })) };
    }
    return null;
  });
};

export const wirePushTrigger = () => {
  domainEvents.on(DOMAIN_EVENTS.GIT_PUSHED, (payload) => {
    setTimeout(() => {
      onPushed(payload ?? {})
        .then((r) => r?.started?.length && console.log(`[agents] push: ${r.agent} started ${r.started.length} run(s)`))
        .catch((error) => console.warn('[agents] push trigger:', error?.message ?? error));
    }, SETTLE_MS).unref?.();
  });
};
