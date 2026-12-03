import { AsyncLocalStorage } from 'node:async_hooks';
import mongoose from 'mongoose';
import AiUsage from '../models/AiUsage.js';
import { costOf } from './models.js';

/**
 * What the agents spend on the model, run by run. The runner runs each step "for a run" (`forRun`), and every call to the model
 * made meanwhile, however deep, adds its tokens to that run (`record`, from core/llm.js): `usage` on the run, in place, so a step
 * that fails half-way still counts what it spent. The memory of a run's outcome counts for the run too, and the chat about a run
 * for that run; the chat about a line, with no run, counts for the line (`forLine`, models/AiUsage.js). A line's month is the sum
 * of both (`lineUsage`).
 *
 * Tokens are the model's own count (`response.usage`): what was read (input), written to the prompt cache (cacheWrite), read from
 * it (cacheRead, much cheaper), and written out (output). A line's limit counts all but the cache reads.
 */

const scope = new AsyncLocalStorage();

const ZERO = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, calls: 0 };

/** Runs `fn` so that the model calls it makes count for the run `runId`. */
export const forRun = (runId, fn) => (runId ? scope.run({ runId: String(runId) }, fn) : fn());

/** Runs `fn` so that the model calls it makes count for the line `lineId`, outside any run (`source`: what for, e.g. 'chat'). */
export const forLine = (lineId, source, fn) => (mongoose.isValidObjectId(lineId) ? scope.run({ lineId: String(lineId), source }, fn) : fn());

const agentRun = () => mongoose.model('AgentRun');

/** Adds one response's usage to the run the call is made for (none: nothing to add), and which model (`model`, an id of
 * core/models.js) answered. Never fails the call. */
export const record = async (response, model) => {
  const where = scope.getStore();
  const u = response?.usage;
  if (!where || !u) return;
  // in dollars, when the model has a price
  const cost = model ? costOf(model, u) : null;
  try {
    if (!where.runId) {
      await AiUsage.create({
        lineId: where.lineId, source: where.source, ...(model ? { model } : {}), ...(cost != null ? { cost } : {}),
        inputTokens: u.input_tokens ?? 0, outputTokens: u.output_tokens ?? 0,
        cacheReadTokens: u.cache_read_input_tokens ?? 0, cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      });
      return;
    }
    await agentRun().updateOne({ _id: where.runId }, {
      $inc: {
        'usage.inputTokens': u.input_tokens ?? 0,
        'usage.outputTokens': u.output_tokens ?? 0,
        'usage.cacheReadTokens': u.cache_read_input_tokens ?? 0,
        'usage.cacheWriteTokens': u.cache_creation_input_tokens ?? 0,
        'usage.calls': 1,
        ...(cost != null ? { 'usage.cost': cost } : {}),
      },
      ...(model ? { $addToSet: { models: model } } : {}),
    });
  } catch (error) {
    console.warn('[agents] usage:', error?.message ?? error);
  }
};

/** The tokens a limit counts: all but the cache reads. */
export const countedTokens = (usage) => (usage?.inputTokens ?? 0) + (usage?.cacheWriteTokens ?? 0) + (usage?.outputTokens ?? 0);

/** The first moment of the month `now` is in (UTC). */
export const monthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/**
 * What each agent of a line spent since `since` (default: this month), the conflict resolver's ('sync') with the Product updater's,
 * and what was spent outside the runs (the chat about the line, trying a model) as `other`: `[{ agent, runs, counted, cost }]`,
 * most first. `counted` is what a line's limit counts (all but the cache reads); `cost` in dollars, of the calls with a price.
 */
export const lineUsageByAgent = async (lineId, { since = monthStart() } = {}) => {
  if (!mongoose.isValidObjectId(lineId)) return [];
  const line = new mongoose.Types.ObjectId(String(lineId));
  const counted = { $add: [{ $ifNull: ['$usage.inputTokens', 0] }, { $ifNull: ['$usage.cacheWriteTokens', 0] }, { $ifNull: ['$usage.outputTokens', 0] }] };
  const [runs, outside] = await Promise.all([
    agentRun().aggregate([
      { $match: { 'scope.lineId': line, createdAt: { $gte: since } } },
      { $group: { _id: '$agentType', runs: { $sum: 1 }, counted: { $sum: counted }, cost: { $sum: { $ifNull: ['$usage.cost', 0] } } } },
    ]),
    AiUsage.aggregate([
      { $match: { lineId: line, createdAt: { $gte: since } } },
      {
        $group: {
          _id: null,
          counted: { $sum: { $add: [{ $ifNull: ['$inputTokens', 0] }, { $ifNull: ['$cacheWriteTokens', 0] }, { $ifNull: ['$outputTokens', 0] }] } },
          cost: { $sum: { $ifNull: ['$cost', 0] } },
        },
      },
    ]),
  ]);
  const by = new Map();
  const add = (agent, r) => {
    const was = by.get(agent) ?? { agent, runs: 0, counted: 0, cost: 0 };
    by.set(agent, { agent, runs: was.runs + (r.runs ?? 0), counted: was.counted + (r.counted ?? 0), cost: was.cost + (r.cost ?? 0) });
  };
  for (const r of runs) add(r._id === 'sync' ? 'product-updater' : r._id, r);
  if (outside[0]?.counted) add('other', outside[0]);
  return [...by.values()].filter((r) => r.counted > 0 || r.runs > 0).sort((a, b) => b.counted - a.counted);
};

/** What a line's runs spent since `since` (default: this month): `{ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, calls, runs, counted, cost }` (cost: in dollars, of the calls to models with a price). */
export const lineUsage = async (lineId, { since = monthStart() } = {}) => {
  if (!mongoose.isValidObjectId(lineId)) return { ...ZERO, runs: 0, counted: 0 };
  const line = new mongoose.Types.ObjectId(String(lineId));
  // what was spent outside the runs (the chat about the line), added in below
  const [outside] = await AiUsage.aggregate([
    { $match: { lineId: line, createdAt: { $gte: since } } },
    {
      $group: {
        _id: null,
        inputTokens: { $sum: '$inputTokens' },
        outputTokens: { $sum: '$outputTokens' },
        cacheReadTokens: { $sum: '$cacheReadTokens' },
        cacheWriteTokens: { $sum: '$cacheWriteTokens' },
        cost: { $sum: { $ifNull: ['$cost', 0] } },
        calls: { $sum: 1 },
      },
    },
  ]);
  const [sum] = await agentRun().aggregate([
    { $match: { 'scope.lineId': line, createdAt: { $gte: since } } },
    {
      $group: {
        _id: null,
        inputTokens: { $sum: { $ifNull: ['$usage.inputTokens', 0] } },
        outputTokens: { $sum: { $ifNull: ['$usage.outputTokens', 0] } },
        cacheReadTokens: { $sum: { $ifNull: ['$usage.cacheReadTokens', 0] } },
        cacheWriteTokens: { $sum: { $ifNull: ['$usage.cacheWriteTokens', 0] } },
        calls: { $sum: { $ifNull: ['$usage.calls', 0] } },
        cost: { $sum: { $ifNull: ['$usage.cost', 0] } },
        runs: { $sum: 1 },
      },
    },
  ]);
  const usage = { ...ZERO, runs: 0, cost: 0, ...(sum ?? {}) };
  delete usage._id;
  for (const key of [...Object.keys(ZERO), 'cost']) usage[key] += outside?.[key] ?? 0;
  return { ...usage, counted: countedTokens(usage) };
};
