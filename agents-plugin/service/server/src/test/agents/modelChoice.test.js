import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import mongoose from 'mongoose';
import { setup, clear, teardown } from '../setup.js';
import { catalogue, defaultModelId, publicCatalogue, resolveModel } from '../../agents/core/models.js';
import { fromChatCompletion, toChatMessages, toChatTools } from '../../agents/core/openaiChat.js';
import { complete, runOneToolTurn, withModel } from '../../agents/core/llm.js';
import { forRun, lineUsage } from '../../agents/core/usage.js';
import { tryModel } from '../../agents/core/tryModel.js';
import AgentRun from '../../agents/models/AgentRun.js';
import LineSettingsRepository from '../../agents/models/LineSettingsRepository.js';
import { saveSetup, setupOf } from '../../agents/models/agentSetup.js';
import { modelForScope } from '../../agents/core/modelChoice.js';

/**
 * The models a line chooses for its agents: the catalogue the server lists, the way an OpenAI-compatible model is spoken to, and
 * which model each piece of work ends up with (the agent's on the product, on the line, the line's, the server's).
 */

const LOCAL = { id: 'local-coder', label: 'Local coder', provider: 'openai', model: 'qwen-coder', baseUrl: 'http://localhost:11434/v1/' };
const KEYED = { id: 'hosted', label: 'Hosted', provider: 'openai', baseUrl: 'https://example.test/v1', apiKeyEnv: 'HOSTED_KEY_FOR_TEST' };

beforeAll(setup);
afterEach(clear);
afterAll(teardown);

const env = { ...process.env };
beforeEach(() => {
  process.env.AI_MODELS = JSON.stringify([{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'anthropic' }, LOCAL, KEYED]);
  process.env.ANTHROPIC_API_KEY = 'test-key';
  delete process.env.HOSTED_KEY_FOR_TEST;
});
afterEach(() => {
  process.env = { ...env };
  vi.unstubAllGlobals();
});

describe('the catalogue', () => {
  test('lists what the server gives, with the default always there, and which can be used now', () => {
    const ids = catalogue().map((m) => m.id);
    expect(ids).toEqual([defaultModelId(), 'claude-sonnet-5-5', 'local-coder', 'hosted']);
    const by = Object.fromEntries(catalogue().map((m) => [m.id, m]));
    expect(by['local-coder']).toMatchObject({ available: true, model: 'qwen-coder', baseUrl: 'http://localhost:11434/v1' });
    expect(by.hosted.available).toBe(false); // its key is not set
    process.env.HOSTED_KEY_FOR_TEST = 'k';
    expect(catalogue().find((m) => m.id === 'hosted').available).toBe(true);
  });

  test('the browser sees every model, and what the server lacks for one it cannot use; never a key nor an address', () => {
    process.env.SOME_OTHER_KEY = 'not-for-the-browser';
    const seen = publicCatalogue();
    expect(JSON.stringify(seen)).not.toContain('localhost');
    expect(JSON.stringify(seen)).not.toContain('test-key');
    expect(seen.models.find((m) => m.id === 'hosted')).toEqual({ id: 'hosted', label: 'Hosted', provider: 'openai', available: false, needs: ['HOSTED_KEY_FOR_TEST'], price: null });
    expect(seen.models.find((m) => m.id === 'local-coder').needs).toEqual([]);
  });

  test('with none listed, the Claude models and others, which work once the server has their key or address', () => {
    delete process.env.AI_MODELS;
    delete process.env.OPENAI_API_KEY;
    delete process.env.OLLAMA_URL;
    const by = () => Object.fromEntries(catalogue().map((m) => [m.id, m]));
    expect(Object.keys(by())).toEqual(expect.arrayContaining(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'gpt-6.2-sol', 'gpt-6-luna', 'mistral-large-4', 'local-qwen3-coder']));
    expect(by()['claude-haiku-5-5'].available).toBe(true);
    expect(by()['gpt-6.2-sol']).toMatchObject({ available: false, needs: ['OPENAI_API_KEY'], tokensField: 'max_completion_tokens', price: { input: 2, output: 10 } });
    expect(by()['local-qwen3-coder']).toMatchObject({ available: false, needs: ['OLLAMA_URL'] });
    process.env.OLLAMA_URL = 'http://ollama:11434/v1/';
    expect(by()['local-qwen3-coder']).toMatchObject({ available: true, needs: [], baseUrl: 'http://ollama:11434/v1' });
    // one not usable is worked with as the default
    expect(resolveModel('gpt-6.2-sol').id).toBe(defaultModelId());
  });

  test('a model not listed, or without its key, is worked with as the default', () => {
    expect(resolveModel('local-coder').id).toBe('local-coder');
    expect(resolveModel('hosted').id).toBe(defaultModelId());
    expect(resolveModel('nope').id).toBe(defaultModelId());
    expect(resolveModel(null).id).toBe(defaultModelId());
  });
});

describe('an OpenAI-compatible model', () => {
  test('gets the conversation, the tools and the tool results as chat completions want them', () => {
    const messages = toChatMessages('be brief', [
      { role: 'user', content: 'look at it' },
      { role: 'assistant', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'reading' }, { type: 'tool_use', id: 't1', name: 'read', input: { path: 'a.js' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'code' }] }, { type: 'text', text: 'and?' }] },
    ]);
    expect(messages).toEqual([
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'look at it' },
      { role: 'assistant', content: 'reading', tool_calls: [{ id: 't1', type: 'function', function: { name: 'read', arguments: '{"path":"a.js"}' } }] },
      { role: 'tool', tool_call_id: 't1', content: 'code' },
      { role: 'user', content: 'and?' },
    ]);
    expect(toChatTools([{ name: 'read', description: 'reads', input_schema: { type: 'object' } }])).toEqual([
      { type: 'function', function: { name: 'read', description: 'reads', parameters: { type: 'object' } } },
    ]);
    expect(toChatTools([])).toBeUndefined();
  });

  test('its answer comes back as text and tool_use blocks, with the tokens', () => {
    const res = fromChatCompletion({
      choices: [{ finish_reason: 'tool_calls', message: { content: 'ok', tool_calls: [{ id: 'c1', function: { name: 'read', arguments: '{"path":"b"}' } }, { id: 'c2', function: { name: 'x', arguments: '{bad' } }] } }],
      usage: { prompt_tokens: 120, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 20 } },
    });
    expect(res.stop_reason).toBe('tool_use');
    expect(res.content).toEqual([
      { type: 'text', text: 'ok' },
      { type: 'tool_use', id: 'c1', name: 'read', input: { path: 'b' } },
      { type: 'tool_use', id: 'c2', name: 'x', input: { _unreadableArguments: '{bad' } },
    ]);
    expect(res.usage).toEqual({ input_tokens: 100, output_tokens: 30, cache_read_input_tokens: 20, cache_creation_input_tokens: 0 });
  });
});

describe('the calls go to the model chosen', () => {
  test('inside withModel, to it; the run records which model answered', async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'hello' } }], usage: { prompt_tokens: 10, completion_tokens: 2 } }),
    }));
    vi.stubGlobal('fetch', fetchFn);
    const run = await AgentRun.create({ agentType: 'spl-evolver', scope: { lineId: new mongoose.Types.ObjectId() } });
    const { text } = await forRun(run._id, () => withModel('local-coder', () => complete({ system: 's', messages: [{ role: 'user', content: 'hi' }] })));
    expect(text).toBe('hello');
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('http://localhost:11434/v1/chat/completions');
    expect(init.headers.Authorization).toBeUndefined();
    expect(JSON.parse(init.body)).toMatchObject({ model: 'qwen-coder', messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'hi' }] });
    const saved = await AgentRun.findById(run._id).lean();
    expect(saved.models).toEqual(['local-coder']);
    expect(saved.usage).toMatchObject({ inputTokens: 10, outputTokens: 2, calls: 1 });
  });

  test('a tool turn runs the tools the model asked for', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [{ id: 'c1', function: { name: 'read', arguments: '{"p":1}' } }] } }] }),
    })));
    const executeTool = vi.fn(async () => 'contents');
    const step = await withModel('local-coder', () =>
      runOneToolTurn({ convo: [{ role: 'user', content: 'go' }], tools: [{ name: 'read', input_schema: { type: 'object' } }], executeTool }));
    expect(step.done).toBe(false);
    expect(executeTool).toHaveBeenCalledWith('read', { p: 1 });
    expect(step.toolResultsBlock.content[0]).toMatchObject({ tool_use_id: 'c1', content: 'contents' });
  });

  test('an endpoint that fails says which model and why, without the key', async () => {
    process.env.HOSTED_KEY_FOR_TEST = 'secret-value';
    const fetchFn = vi.fn(async () => ({ ok: false, status: 401, text: async () => 'unauthorized' }));
    vi.stubGlobal('fetch', fetchFn);
    await expect(withModel('hosted', () => complete({ messages: [{ role: 'user', content: 'x' }] }))).rejects.toThrow('The model "Hosted" answered 401: unauthorized');
    expect(fetchFn.mock.calls[0][1].headers.Authorization).toBe('Bearer secret-value');
  });
});

describe('what the calls cost, and trying a model', () => {
  test('a call to a model with a price adds its cost to the run and to the line\'s month', async () => {
    process.env.AI_MODELS = JSON.stringify([{ id: 'priced', provider: 'openai', baseUrl: 'http://x/v1', price: { input: 2, output: 10 } }, LOCAL]);
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }], usage: { prompt_tokens: 1_000_000, completion_tokens: 100_000, prompt_tokens_details: { cached_tokens: 500_000 } } }),
    })));
    const lineId = new mongoose.Types.ObjectId();
    const run = await AgentRun.create({ agentType: 'spl-evolver', scope: { lineId } });
    await forRun(run._id, () => withModel('priced', () => complete({ messages: [{ role: 'user', content: 'x' }] })));
    // 500k read at 2, 500k from the cache at a tenth (0.2), 100k written at 10
    const cost = (500_000 * 2 + 500_000 * 0.2 + 100_000 * 10) / 1e6;
    expect((await AgentRun.findById(run._id).lean()).usage.cost).toBeCloseTo(cost, 6);
    expect((await lineUsage(String(lineId))).cost).toBeCloseTo(cost, 6);
    // a model with no price: tokens only
    const other = await AgentRun.create({ agentType: 'spl-evolver', scope: { lineId } });
    await forRun(other._id, () => withModel('local-coder', () => complete({ messages: [{ role: 'user', content: 'x' }] })));
    expect((await AgentRun.findById(other._id).lean()).usage.cost).toBeUndefined();
  });

  test('trying a model: it answers, or what is missing, or what the provider said', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'OK' } }] }) })));
    expect(await tryModel('local-coder')).toMatchObject({ ok: true, reply: 'OK' });
    expect(await tryModel('hosted')).toEqual({ ok: false, error: 'needs', needs: ['HOSTED_KEY_FOR_TEST'] });
    expect(await tryModel('nope')).toEqual({ ok: false, error: 'unknown' });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, text: async () => 'model not found' })));
    expect(await tryModel('local-coder')).toMatchObject({ ok: false, error: expect.stringContaining('404: model not found') });
  });
});

describe('each agent\'s set-up on a line and its products', () => {
  const lineId = () => String(new mongoose.Types.ObjectId());

  test('the model: the agent\'s on the product, else on the line, else the line\'s, else none (the server\'s)', async () => {
    const line = lineId();
    const product = String(new mongoose.Types.ObjectId());
    expect(await modelForScope('spl-evolver', { lineId: line })).toBeNull();
    await new LineSettingsRepository().save(line, { model: 'claude-sonnet-5-5' });
    expect(await modelForScope('spl-evolver', { lineId: line })).toBe('claude-sonnet-5-5');
    await saveSetup({ lineId: line, agentType: 'product-updater', model: 'local-coder' });
    // the conflict resolver ('sync') follows the Product updater
    expect(await modelForScope('sync', { lineId: line, productId: product })).toBe('local-coder');
    await saveSetup({ lineId: line, productId: product, agentType: 'product-updater', model: 'claude-sonnet-5-5' });
    expect(await modelForScope('sync', { lineId: line, productId: product })).toBe('claude-sonnet-5-5');
    await saveSetup({ lineId: line, productId: product, agentType: 'product-updater', reset: true });
    expect(await modelForScope('sync', { lineId: line, productId: product })).toBe('local-coder');
  });

  test('a product row keeps only what it changes; the rest is the line\'s', async () => {
    const line = lineId();
    const product = String(new mongoose.Types.ObjectId());
    await saveSetup({ lineId: line, agentType: 'harvester', instructions: 'Ignore docs-only changes.', memoryRead: 'none' });
    const s = await saveSetup({ lineId: line, productId: product, agentType: 'harvester', instructions: 'This product is for hospitals.', by: 'dgarcia' });
    expect(s.agents.harvester.line).toMatchObject({ instructions: 'Ignore docs-only changes.', memoryRead: 'none' });
    expect(s.agents.harvester.product).toMatchObject({ model: null, instructions: 'This product is for hospitals.', memoryRead: null, memoryWrite: null, changedBy: 'dgarcia' });
    // who changed it, and when
    expect(Date.now() - new Date(s.agents.harvester.product.changedAt).getTime()).toBeLessThan(5000);
    expect(s.agents['spl-evolver']).toEqual({ line: null, product: null });
    expect((await setupOf(line)).agents.harvester.product).toBeUndefined();
  });

  test('an unknown agent, model or memory mode is refused; a line keeps none of it', async () => {
    const line = lineId();
    await expect(saveSetup({ lineId: line, agentType: 'nobody', model: null })).rejects.toThrow('errors.bad_request');
    await expect(saveSetup({ lineId: line, agentType: 'harvester', model: 'gpt-unlisted' })).rejects.toThrow('errors.bad_request');
    await expect(saveSetup({ lineId: line, agentType: 'harvester', memoryWrite: 'everywhere' })).rejects.toThrow('errors.bad_request');
    const saved = await new LineSettingsRepository().save(line, { model: 'gpt-unlisted' });
    expect(saved.model).toBeNull();
  });
});
