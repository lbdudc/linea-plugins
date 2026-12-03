import mongoose from 'mongoose';

/**
 * How the four agents work on one line, set from the Agents pages, and when they last looked. What the line does not set comes from
 * its profile (`profileId`, models/AgentProfile.js; none: the default profile), and what the profile does not set, from the defaults
 * here (DEFAULT_SETTINGS). Only what a person changed for the line is stored, so a profile's later changes reach every line that
 * left that setting to it.
 *
 * - `auto`: whether each agent looks on its own (a person can always ask it to look now).
 * - `minutes`: how often: `merges` for the Harvester and the Product updater (what was merged), `issues` for the evolvers and the
 *   fixes in the products' issues.
 * - `evolverIssues`: the issues the evolvers take: `labelled` (agent::evolve, or a harvest the line accepted) or `all`.
 * - `review`: the evolvers' review of the line and of each product, which suggests improvements as issues: every `everyDays`, at most
 *   `maxSuggestions` each time, looking at `areas` (of REVIEW_AREAS; none: anything) and at what `focus` adds (free text), and only
 *   suggesting changes of the sizes in `efforts`.
 * - `model`: the model the line's agents work with (an id of core/models.js; null: the server's default). Each agent, and each agent
 *   on a product, can have its own (models/AgentConfig.js).
 * - `language`: what the agents write on the git host is in it (en, es, gl; the labels stay as they are): definitions/words.js.
 * - `budget.monthlyTokens`: the model tokens the line's agents may spend in a month on their own (0: no limit; see core/usage.js for
 *   what counts). Past it, nothing starts by itself (timed looks, reviews, pushes) until the next month; a person can still ask.
 * - `looks`: when each agent last looked at the line; `reviews`: when the line (`line`) and each product (by id) were last reviewed.
 */
const lineSettingsSchema = new mongoose.Schema(
  {
    lineId: { type: mongoose.Schema.Types.ObjectId, ref: 'Line', required: true, unique: true },
    profileId: { type: mongoose.Schema.Types.ObjectId, ref: 'AgentProfile', default: null },
    auto: { type: mongoose.Schema.Types.Mixed, default: {} },
    minutes: { type: mongoose.Schema.Types.Mixed, default: {} },
    evolverIssues: { type: String, enum: ['labelled', 'all'] },
    review: { type: mongoose.Schema.Types.Mixed, default: {} },
    budget: { type: mongoose.Schema.Types.Mixed, default: {} },
    language: { type: String },
    model: { type: String, default: null },
    // who changed the settings last (their LINEA username) and when (not when an agent looked: that is `looks`)
    changedBy: { type: String },
    changedAt: { type: Date },
    looks: { type: mongoose.Schema.Types.Mixed, default: {} },
    reviews: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, minimize: false }
);

const LineSettings = mongoose.model('LineSettings', lineSettingsSchema);

export const AGENT_IDS = ['harvester', 'product-updater', 'spl-evolver', 'product-evolver'];

/**
 * What the evolvers' review can look at, each told to the agent in a few words. A line picks some (none: anything worth improving),
 * and can add its own words (`focus`).
 */
export const REVIEW_AREAS = {
  bugs: 'Likely bugs and missing checks or error handling.',
  tests: 'Missing or weak tests.',
  duplication: 'Code repeated across features or products that could be shared.',
  model: 'The feature model: features, constraints, and code that does not follow them.',
  capabilities: 'Capabilities the products would want and the line could offer.',
  performance: 'Slow or wasteful code.',
  security: 'Security problems: secrets, injections, unchecked input.',
  docs: 'Missing or outdated documentation.',
};
export const EFFORTS = ['small', 'medium', 'large'];

export const DEFAULT_SETTINGS = {
  auto: { harvester: true, 'product-updater': true, 'spl-evolver': true, 'product-evolver': true },
  minutes: { merges: 60, issues: 30 },
  evolverIssues: 'labelled',
  review: { enabled: false, everyDays: 7, maxSuggestions: 3, areas: [], efforts: [...EFFORTS], focus: '' },
  budget: { monthlyTokens: 0 },
  language: 'en',
  model: null,
};

/** The groups of settings a line can leave to its profile, and set again to the profile's (`reset` in the repository's save). */
export const SETTING_GROUPS = ['language', 'model', 'budget', 'auto', 'minutes', 'evolverIssues', 'review'];

const filled = (o) => Boolean(o && Object.keys(o).length);
/** Which groups the line sets itself (the rest it takes from its profile). */
export const ownGroups = (doc) => ({
  language: doc?.language != null,
  model: doc?.model != null,
  budget: doc?.budget?.monthlyTokens != null,
  auto: filled(doc?.auto),
  minutes: filled(doc?.minutes),
  evolverIssues: doc?.evolverIssues != null,
  review: filled(doc?.review),
});

/**
 * What a line's settings come to: what the line set, over what its profile set (`profile.settings`), over the defaults. The profile's
 * ceiling on the budget (`rules.maxMonthlyTokens`) caps the line's: no limit, or a higher one, becomes the ceiling.
 */
export const effectiveSettings = (doc, profile = null) => {
  const p = profile?.settings ?? {};
  const ceiling = Number(profile?.rules?.maxMonthlyTokens) || 0;
  const wanted = doc?.budget?.monthlyTokens ?? p.budget?.monthlyTokens ?? DEFAULT_SETTINGS.budget.monthlyTokens;
  const monthlyTokens = ceiling > 0 ? (wanted > 0 ? Math.min(wanted, ceiling) : ceiling) : wanted;
  return {
    auto: { ...DEFAULT_SETTINGS.auto, ...(p.auto ?? {}), ...(doc?.auto ?? {}) },
    minutes: { ...DEFAULT_SETTINGS.minutes, ...(p.minutes ?? {}), ...(doc?.minutes ?? {}) },
    evolverIssues: doc?.evolverIssues ?? p.evolverIssues ?? DEFAULT_SETTINGS.evolverIssues,
    review: { ...DEFAULT_SETTINGS.review, ...(p.review ?? {}), ...(doc?.review ?? {}) },
    budget: { ...DEFAULT_SETTINGS.budget, ...(p.budget ?? {}), ...(doc?.budget ?? {}), monthlyTokens },
    language: doc?.language ?? p.language ?? DEFAULT_SETTINGS.language,
    model: doc?.model ?? p.model ?? DEFAULT_SETTINGS.model,
    changedBy: doc?.changedBy ?? null,
    changedAt: doc?.changedAt ?? null,
    looks: doc?.looks ?? {},
    reviews: doc?.reviews ?? {},
  };
};

/** Which interval an agent follows. */
export const intervalOf = (agent, settings) => (['harvester', 'product-updater'].includes(agent) ? settings.minutes.merges : settings.minutes.issues);

/** When an agent looks next on its own: null when it does not. */
export const nextLookAt = (agent, settings, now = new Date()) => {
  if (!settings.auto[agent]) return null;
  const last = settings.looks[agent] ? new Date(settings.looks[agent]) : null;
  if (!last) return now;
  return new Date(last.getTime() + intervalOf(agent, settings) * 60_000);
};

export default LineSettings;
