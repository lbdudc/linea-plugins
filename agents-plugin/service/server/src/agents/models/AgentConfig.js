import mongoose from 'mongoose';

/**
 * Per-agent customization for a scope (line default or product override).
 *
 * - `productId` omitted  → the line-level default for this agent type.
 * - `productId` present  → an override for that product.
 *
 * One row configures one agent type within one scope. Resolution at run time is
 * product over line over built-in defaults (see mergeConfig). Agent *definitions* stay code-based; this document
 * only toggles/tunes them: whether the agent is attached, extra operator
 * instructions injected into its LLM steps, preset default inputs, and which
 * automatic triggers may launch it.
 */
const agentConfigSchema = new mongoose.Schema(
  {
    scope: {
      lineId: { type: mongoose.Schema.Types.ObjectId, ref: 'Line', required: true },
      productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
    },
    agentType: { type: String, required: true },
    // (no defaults in the rows: what a product's row leaves unset is the line's, and what the line's leaves unset, CONFIG_DEFAULTS)
    enabled: { type: Boolean },
    instructions: { type: String },
    // the model this agent works with here (an id of core/models.js); null: the line's (LineSettings.model), or the server's
    model: { type: String },
    // who changed it last (their LINEA username) and when, from the Configuration page
    changedBy: { type: String },
    changedAt: { type: Date },
    // RAG read scope — which memories this agent recalls into its prompt:
    //   'product_line' → product + line memories (default; the SPL-aware agent)
    //   'product'      → only this product's memories (isolated)
    //   'none'         → no recall at all (stateless reads)
    // For a line-level run (no productId), 'product' degrades to line memories,
    // since there is no product scope to read from.
    memoryRead: {
      type: String,
      enum: ['none', 'product', 'product_line'],
    },
    // RAG write mode — whether/where this agent records new memories:
    //   'run'     → record at the run's own scope (default; current behaviour)
    //   'product' → force product scope (skipped on line-level runs)
    //   'line'    → force line scope
    //   'auto'    → let the LLM decide whether the outcome is worth remembering
    //   'off'     → never record
    memoryWrite: {
      type: String,
      enum: ['off', 'auto', 'run', 'product', 'line'],
    },
    // Preset launch inputs (featureName, mode, …) — merged under user-supplied input.
    defaultInput: { type: mongoose.Schema.Types.Mixed, default: {} },
    triggers: {
      webhook: { type: Boolean },
      schedule: { type: String, default: null }, // cron string, or null for none
    },
  },
  { timestamps: true }
);

// One config per (scope, agentType). A missing productId counts as null → the
// line default for that agent type.
agentConfigSchema.index(
  { 'scope.lineId': 1, 'scope.productId': 1, agentType: 1 },
  { unique: true }
);

export const CONFIG_DEFAULTS = {
  enabled: true,
  instructions: '',
  model: null,
  defaultInput: {},
  memoryRead: 'product_line',
  memoryWrite: 'run',
  triggers: { webhook: true, schedule: null },
};

/**
 * Pure resolution of the effective config: product over line over defaults, but for the instructions, which add up: the line's say
 * how to work on any of its products, a product's what is particular to it.
 * Exported separately so it can be unit-tested without a database.
 */
export const mergeConfig = (product, line) => {
  const pick = (key) => product?.[key] ?? line?.[key] ?? CONFIG_DEFAULTS[key];
  return {
    enabled: product?.enabled ?? line?.enabled ?? CONFIG_DEFAULTS.enabled,
    instructions: [line?.instructions, product?.instructions].map((x) => x?.trim()).filter(Boolean).join('\n\n'),
    model: product?.model || line?.model || CONFIG_DEFAULTS.model,
    defaultInput: { ...(line?.defaultInput ?? {}), ...(product?.defaultInput ?? {}) },
    memoryRead: pick('memoryRead'),
    memoryWrite: pick('memoryWrite'),
    triggers: {
      webhook: product?.triggers?.webhook ?? line?.triggers?.webhook ?? CONFIG_DEFAULTS.triggers.webhook,
      schedule: product?.triggers?.schedule ?? line?.triggers?.schedule ?? CONFIG_DEFAULTS.triggers.schedule,
    },
  };
};

/** Which agent's set-up a run of `agentType` follows: the conflict resolver ('sync') is the Product updater's. */
export const configAgentOf = (agentType) => (agentType === 'sync' ? 'product-updater' : agentType);

const AgentConfig = mongoose.model('AgentConfig', agentConfigSchema);

export default AgentConfig;
