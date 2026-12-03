import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import mongoose from 'mongoose';
import { setup, clear, teardown } from '../setup.js';
import AgentRun from '../../agents/models/AgentRun.js';
import { countedTokens, forLine, forRun, lineUsage, lineUsageByAgent, monthStart, record } from '../../agents/core/usage.js';
import AiUsage from '../../agents/models/AiUsage.js';
import { budgetOf } from '../../agents/triggers/scheduler.js';

beforeAll(setup);
afterEach(clear);
afterAll(teardown);

const id = () => new mongoose.Types.ObjectId();
const response = (input, output, cacheRead = 0, cacheWrite = 0) => ({
  usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite },
});

describe('what the agents spend on the model', () => {
  test('every call made for a run adds to it, however deep; one made for none adds to nothing', async () => {
    const run = await AgentRun.create({ agentType: 'spl-evolver', scope: { lineId: id() } });
    await forRun(run._id, async () => {
      await record(response(1000, 200, 5000, 300));
      await (async () => { await record(response(500, 100)); })();
    });
    await record(response(9999, 9999));
    const saved = await AgentRun.findById(run._id).lean();
    expect(saved.usage).toEqual({ inputTokens: 1500, outputTokens: 300, cacheReadTokens: 5000, cacheWriteTokens: 300, calls: 2 });
  });

  test('a line\'s month is the sum of its runs this month, and the limit counts all but the cache reads', async () => {
    const lineId = id();
    const lastMonth = new Date(monthStart().getTime() - 24 * 3600 * 1000);
    await AgentRun.create([
      { agentType: 'harvester', scope: { lineId }, usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 9000, cacheWriteTokens: 0, calls: 1 } },
      { agentType: 'sync', scope: { lineId, productId: id() }, usage: { inputTokens: 2000, outputTokens: 400, cacheReadTokens: 0, cacheWriteTokens: 500, calls: 2 } },
      { agentType: 'spl-evolver', scope: { lineId: id() }, usage: { inputTokens: 7777, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, calls: 1 } },
    ]);
    const old = await AgentRun.create({ agentType: 'harvester', scope: { lineId }, usage: { inputTokens: 5000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, calls: 1 } });
    await AgentRun.collection.updateOne({ _id: old._id }, { $set: { createdAt: lastMonth } });

    const month = await lineUsage(String(lineId));
    expect(month).toMatchObject({ inputTokens: 3000, outputTokens: 500, cacheReadTokens: 9000, cacheWriteTokens: 500, calls: 3, runs: 2, counted: 4000 });
    expect(countedTokens(month)).toBe(4000);

    expect(await budgetOf(String(lineId), { budget: { monthlyTokens: 0 } })).toMatchObject({ over: false, used: 4000 });
    expect(await budgetOf(String(lineId), { budget: { monthlyTokens: 5000 } })).toMatchObject({ over: false });
    expect(await budgetOf(String(lineId), { budget: { monthlyTokens: 4000 } })).toMatchObject({ over: true, limit: 4000 });
  });

  test('the chat about a line, outside any run, counts for the line and adds to its month', async () => {
    const lineId = id();
    await AgentRun.create({ agentType: 'harvester', scope: { lineId }, usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0, calls: 1 } });
    await forLine(String(lineId), 'chat', () => record(response(300, 50, 2000)));
    expect(await AiUsage.countDocuments({ lineId, source: 'chat' })).toBe(1);
    expect(await lineUsage(String(lineId))).toMatchObject({ inputTokens: 1300, outputTokens: 150, cacheReadTokens: 2000, calls: 2, runs: 1, counted: 1450 });
  });
});

describe('what each agent of a line spent', () => {
  test('by agent, the resolver with the Product updater, and what was spent outside the runs apart', async () => {
    const lineId = id();
    await AgentRun.create([
      { agentType: 'harvester', scope: { lineId }, usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 9000, cacheWriteTokens: 0, calls: 1, cost: 0.5 } },
      { agentType: 'product-updater', scope: { lineId }, usage: { inputTokens: 200, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, calls: 1 } },
      { agentType: 'sync', scope: { lineId, productId: id() }, usage: { inputTokens: 3000, outputTokens: 400, cacheReadTokens: 0, cacheWriteTokens: 600, calls: 2, cost: 1 } },
      { agentType: 'spl-evolver', scope: { lineId: id() }, usage: { inputTokens: 7777, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, calls: 1 } },
    ]);
    await forLine(String(lineId), 'chat', () => record({ usage: { input_tokens: 50, output_tokens: 5 } }));
    expect(await lineUsageByAgent(String(lineId))).toEqual([
      { agent: 'product-updater', runs: 2, counted: 4200, cost: 1 },
      { agent: 'harvester', runs: 1, counted: 1100, cost: 0.5 },
      { agent: 'other', runs: 0, counted: 55, cost: 0 },
    ]);
  });
});
