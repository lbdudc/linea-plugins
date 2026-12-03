import { properties } from '../../model/connectors/properties.js';

/**
 * The models the agents can work with: the catalogue the lines choose from. The server's admin lists them (`ai.models` in
 * properties.yml, or the `AI_MODELS` env as JSON, which wins); with none listed, the current Claude models. Each one:
 *
 * - `id`: how a line names it (and what the runs record); `label`: how people see it.
 * - `provider`: `anthropic` (Claude, through the Anthropic API) or `openai` (any endpoint speaking the OpenAI chat completions API:
 *   OpenAI, Mistral, OpenRouter, or a local server such as Ollama or vLLM).
 * - `model`: the provider's name for it (default: `id`). `baseUrl`: for `openai`, where the endpoint is; or `baseUrlEnv`, the env
 *   variable that says where (for a server of the organization's own, whose address only the deployment knows).
 * - `tokensField`: how an `openai` endpoint is told the room to answer (`max_tokens`, or `max_completion_tokens` for OpenAI's).
 * - `apiKeyEnv`: the env variable holding its key (default for `anthropic`: ANTHROPIC_API_KEY; none for `openai`: a local server
 *   needs no key). Keys are only ever read from the env: never stored with a line, never sent to the browser.
 * - `maxTokens`: the least room it gets to answer (models that always think need more than the agents ask for).
 * - `effort`: for Claude models that take it, how hard it thinks (low, medium, high...).
 * - `price`: US dollars per million tokens: `{ input, output, cacheRead?, cacheWrite? }` (cache reads at a tenth of the input, and
 *   cache writes at 1.25 times, when not given). With none, what its calls cost is not known (only their tokens).
 *
 * A model is `available` when what it needs is set (its key; its address, for `baseUrlEnv`): the lines see every model listed, and
 * for one that is not available, what the server is missing (`needs`), so that a person knows why and whom to ask. A line or agent
 * whose model is no longer listed or available works with the default.
 */

// with none listed: the Claude models, and some of other providers and a local one, which work once the server has their key.
// The ids and prices are the providers' as of the date given; check them now and then (a provider retires models).
const KNOWN = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', provider: 'anthropic', maxTokens: 16000, price: { input: 4, output: 20, cacheRead: 0.2 } },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'anthropic', maxTokens: 16000, price: { input: 2, output: 10, cacheRead: 0.1 } },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'anthropic', maxTokens: 16000, price: { input: 0.1, output: 0.5 } },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', provider: 'anthropic', price: { input: 3, output: 15 } },
  // OpenAI's flagship, the one it gives for everyday coding and agents, and its most efficient (developers.openai.com, 2026-12-02)
  { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra (OpenAI)', provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKeyEnv: 'OPENAI_API_KEY', tokensField: 'max_completion_tokens', maxTokens: 16000, price: { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 8 } },
  { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol (OpenAI)', provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKeyEnv: 'OPENAI_API_KEY', tokensField: 'max_completion_tokens', maxTokens: 16000, price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2 } },
  { id: 'gpt-6-luna', label: 'GPT-6 Luna (OpenAI)', provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKeyEnv: 'OPENAI_API_KEY', tokensField: 'max_completion_tokens', maxTokens: 16000, price: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.1 } },
  // Mistral's largest (docs.mistral.ai, 2026-12-02)
  { id: 'mistral-large-4', label: 'Mistral Large 4', provider: 'openai', model: 'mistral-large-4-0', baseUrl: 'https://api.mistral.ai/v1', apiKeyEnv: 'MISTRAL_API_KEY', price: { input: 0.7, output: 2.1, cacheRead: 0.07, cacheWrite: 0.7 } },
  { id: 'local-qwen3-coder', label: 'Qwen3 Coder (local, Ollama)', provider: 'openai', model: 'qwen3-coder', baseUrlEnv: 'OLLAMA_URL' },
];

const PROVIDERS = ['anthropic', 'openai'];

const listed = () => {
  if (process.env.AI_MODELS) {
    try {
      return JSON.parse(process.env.AI_MODELS);
    } catch (error) {
      console.warn('[agents] AI_MODELS is not valid JSON; using ai.models:', error.message);
    }
  }
  return properties?.ai?.models;
};

const priceOf = (p) => {
  const input = Number(p?.input);
  const output = Number(p?.output);
  if (!Number.isFinite(input) || !Number.isFinite(output)) return null;
  const or = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
  return { input, output, cacheRead: or(p.cacheRead, input / 10), cacheWrite: or(p.cacheWrite, input * 1.25) };
};

/** What a model's call cost in dollars, from its `usage` (the Messages shape), or null when the model has no price. */
export const costOf = (id, usage) => {
  const price = catalogue().find((m) => m.id === id)?.price;
  if (!price || !usage) return null;
  return (
    (usage.input_tokens ?? 0) * price.input
    + (usage.output_tokens ?? 0) * price.output
    + (usage.cache_read_input_tokens ?? 0) * price.cacheRead
    + (usage.cache_creation_input_tokens ?? 0) * price.cacheWrite
  ) / 1e6;
};

const clean = (m) => ({
  id: String(m.id),
  label: String(m.label ?? m.id),
  provider: m.provider,
  model: String(m.model ?? m.id),
  baseUrl: m.baseUrl ? String(m.baseUrl).replace(/\/+$/, '') : null,
  baseUrlEnv: m.baseUrlEnv ?? null,
  apiKeyEnv: m.apiKeyEnv ?? (m.provider === 'anthropic' ? 'ANTHROPIC_API_KEY' : null),
  tokensField: m.tokensField === 'max_completion_tokens' ? 'max_completion_tokens' : 'max_tokens',
  maxTokens: Number(m.maxTokens) || null,
  effort: m.effort ?? null,
  price: priceOf(m.price),
});

/** The server's default model id (`ai.model`). */
export const defaultModelId = () => properties?.ai?.model ?? 'claude-sonnet-4-6';

/**
 * Every model listed, each with whether it can be used now, what it lacks otherwise (`needs`: the env variables to set), and its
 * address (`baseUrl`, from `baseUrlEnv` when it is there). Read each time: the env can change in tests.
 */
export const catalogue = () => {
  const given = listed();
  const models = (Array.isArray(given) && given.length ? given : KNOWN)
    .filter((m) => m?.id && PROVIDERS.includes(m.provider) && (m.provider !== 'openai' || m.baseUrl || m.baseUrlEnv))
    .map(clean);
  // the default is always there, even when the list leaves it out
  if (!models.some((m) => m.id === defaultModelId())) models.unshift(clean({ id: defaultModelId(), provider: 'anthropic' }));
  return models.map((m) => {
    const baseUrl = m.baseUrlEnv && process.env[m.baseUrlEnv] ? String(process.env[m.baseUrlEnv]).replace(/\/+$/, '') : m.baseUrl;
    const needs = [
      ...(m.apiKeyEnv && !process.env[m.apiKeyEnv] ? [m.apiKeyEnv] : []),
      ...(m.provider === 'openai' && !baseUrl && m.baseUrlEnv ? [m.baseUrlEnv] : []),
    ];
    return { ...m, baseUrl, needs, available: needs.length === 0 };
  });
};

/**
 * What the browser may see of the catalogue: each model, whether it can be used, and for one that cannot, the names of the env
 * variables the agents' service lacks (names only: never a value, nor an address).
 */
export const publicCatalogue = () => ({
  default: defaultModelId(),
  models: catalogue().map(({ id, label, provider, available, needs, price }) => ({ id, label, provider, available, needs, price })),
});

/** Whether a line may choose `id`. */
export const isListed = (id) => catalogue().some((m) => m.id === id);

/** The model to work with for `id`: it, when listed and available; the default otherwise. */
export const resolveModel = (id) => {
  const all = catalogue();
  const chosen = id ? all.find((m) => m.id === id && m.available) : null;
  if (id && !chosen) console.warn(`[agents] model "${id}" is not listed or has no key; using the default`);
  return chosen ?? all.find((m) => m.id === defaultModelId());
};
