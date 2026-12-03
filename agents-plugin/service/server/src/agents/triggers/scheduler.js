import { Container } from 'typedi';
import LineRepository from '../../model/repositories/LineRepository.js';
import ProductRepository from '../../model/repositories/ProductRepository.js';
import AgentRunner from '../core/AgentRunner.js';
import AgentRun from '../models/AgentRun.js';
import LineSettingsRepository from '../models/LineSettingsRepository.js';
import { AGENT_IDS, nextLookAt } from '../models/LineSettings.js';
import { scanForHarvests } from './harvesterScan.js';
import { scanFor } from './issueWatch.js';
import { botUserId } from './actors.js';
import { lineUsage } from '../core/usage.js';

/**
 * When the agents look, line by line, as each line's settings say (see models/LineSettings.js): every few minutes at what was merged
 * and at the issues, and every few days, when the line asks for it, the evolvers' review. It ticks every minute as BOT_USER; a person
 * can always have an agent look, or review, now, from its page. AGENTS_SCHEDULER=off stops it.
 */

const TICK_MS = 60_000;
const ACTIVE = ['queued', 'running', 'awaiting_approval', 'awaiting_child', 'awaiting_external'];
const DAY_MS = 24 * 3600 * 1000;

const settingsRepo = () => Container.get(LineSettingsRepository);

const lineIdsOf = async ({ userId, lineId }) => (lineId
  ? [String(lineId)]
  : (await Container.get(LineRepository).getAll({ userId })).map((l) => String(l._id)));

/** An agent looks now, at one line or at every line the person sees: `{ started, skipped, fixes }`. */
export const lookNow = async (agent, { userId, lineId, trigger = 'manual' }) => {
  const out = { started: [], skipped: [], fixes: [] };
  for (const id of await lineIdsOf({ userId, lineId })) {
    const r = agent === 'harvester' ? await scanForHarvests({ userId, lineId: id, trigger }) : await scanFor(agent, { userId, lineId: id, trigger });
    out.started.push(...(r.started ?? []));
    out.skipped.push(...(r.skipped ?? []));
    out.fixes.push(...(r.fixes ?? []));
    await settingsRepo().looked(id, agent);
  }
  return out;
};

/**
 * An evolver reviews now: the SPL evolver the line, the Product evolver each product of it (or one). Each review is a run that opens
 * its suggestions as issues; one already under way is not started again.
 */
export const reviewNow = async (agent, { userId, lineId, productId, trigger = 'manual' }) => {
  if (!['spl-evolver', 'product-evolver'].includes(agent)) throw new Error(`Only the evolvers review, not "${agent}"`);
  const { review } = await settingsRepo().get(lineId);
  const input = { mode: 'review', maxSuggestions: review.maxSuggestions, areas: review.areas, efforts: review.efforts, focus: review.focus };
  const scopes = agent === 'spl-evolver'
    ? [{ key: 'line', scope: { lineId } }]
    : (productId ? [productId] : ((await Container.get(ProductRepository).findByLineId(lineId, { userId })) ?? []).map((p) => String(p._id)))
      .map((id) => ({ key: id, scope: { lineId, productId: id } }));

  const started = [];
  for (const { key, scope } of scopes) {
    const busy = await AgentRun.exists({ agentType: agent, 'input.mode': 'review', status: { $in: ACTIVE }, ...(scope.productId ? { 'scope.productId': scope.productId } : { 'scope.lineId': lineId, 'scope.productId': null }) });
    if (busy) continue;
    const run = await Container.get(AgentRunner).enqueueNew({ agentType: agent, scope, input, trigger: { kind: trigger }, userId });
    await settingsRepo().reviewed(lineId, key);
    started.push({ runId: String(run._id), ...scope });
  }
  return { started };
};

/** Whether the line's agents spent their month (`budget.monthlyTokens`; 0: no limit): `{ over, used, limit }`. */
export const budgetOf = async (lineId, settings) => {
  const limit = Number(settings?.budget?.monthlyTokens) || 0;
  const used = (await lineUsage(lineId)).counted;
  return { over: limit > 0 && used >= limit, used, limit };
};

/** Whether a review of the line (`key` = 'line') or of a product (its id) is due. */
export const reviewDue = (settings, key, now = new Date()) => {
  if (!settings.review.enabled) return false;
  const last = settings.reviews[key] ? new Date(settings.reviews[key]) : null;
  return !last || now - last >= settings.review.everyDays * DAY_MS;
};

let ticking = false;

/** One minute's turn: what is due on each line. */
export const tick = async ({ now = new Date() } = {}) => {
  if (ticking) return { skipped: 'busy' };
  ticking = true;
  try {
    const userId = await botUserId();
    if (!userId) return { skipped: 'no BOT_USER' };
    const done = [];
    for (const lineId of await lineIdsOf({ userId })) {
      const settings = await settingsRepo().get(lineId);
      // a line that spent its month starts nothing by itself (a person can still ask)
      if ((await budgetOf(lineId, settings)).over) {
        done.push({ lineId, skipped: 'budget' });
        continue;
      }
      for (const agent of AGENT_IDS) {
        const next = nextLookAt(agent, settings, now);
        if (!next || next > now) continue;
        try {
          const r = await lookNow(agent, { userId, lineId, trigger: 'scheduled' });
          done.push({ lineId, agent, started: r.started.length, fixes: r.fixes.length });
        } catch (error) {
          console.warn(`[agents] scheduler: ${agent} on line ${lineId}:`, error?.message ?? error);
        }
      }
      if (reviewDue(settings, 'line', now)) await reviewNow('spl-evolver', { userId, lineId, trigger: 'scheduled' }).catch((e) => console.warn('[agents] review:', e?.message ?? e));
      if (settings.review.enabled) {
        const products = (await Container.get(ProductRepository).findByLineId(lineId, { userId }).catch(() => [])) ?? [];
        for (const p of products) {
          if (reviewDue(settings, String(p._id), now)) await reviewNow('product-evolver', { userId, lineId, productId: String(p._id), trigger: 'scheduled' }).catch((e) => console.warn('[agents] review:', e?.message ?? e));
        }
      }
    }
    const busy = done.filter((d) => d.started || d.fixes);
    if (busy.length) console.log(`[agents] scheduler: ${busy.map((d) => `${d.agent} ${d.started} run(s)`).join(', ')}`);
    return { done };
  } finally {
    ticking = false;
  }
};

let timer = null;

export const startScheduler = () => {
  if ((process.env.AGENTS_SCHEDULER ?? '').trim().toLowerCase() === 'off') {
    console.log('[agents] scheduler off (AGENTS_SCHEDULER=off): the agents look only when asked');
    return;
  }
  if (!process.env.BOT_USER) {
    console.log('[agents] scheduler off: BOT_USER is not set (it is who the agents act as when nobody asked them)');
    return;
  }
  if (timer) clearInterval(timer);
  timer = setInterval(() => { tick().catch((e) => console.error('[agents] scheduler:', e?.message ?? e)); }, TICK_MS);
  timer.unref?.();
  console.log(`[agents] scheduler on: each line's agents look as its settings say (BOT_USER=${process.env.BOT_USER})`);
};
