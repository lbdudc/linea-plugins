import mongoose from 'mongoose';
import AgentProfile from './AgentProfile.js';
import { AGENT_IDS, effectiveSettings } from './LineSettings.js';
import { defaultModelId, isListed } from '../core/models.js';

/**
 * The profiles lines follow (models/AgentProfile.js): the default one (made on first use), the one a line follows, and an admin's
 * changes to them. Also what a profile's rules mean for a model: `allowedModel`.
 */

const bad = () => Object.assign(new Error('errors.bad_request'), { status: 400 });
export const MAX_INSTRUCTIONS = 4000;

/** The default profile, made the first time it is asked for. */
export const defaultProfile = async () => {
  const found = await AgentProfile.findOne({ isDefault: true }).lean();
  if (found) return found;
  try {
    return (await AgentProfile.create({ name: 'Default', isDefault: true })).toObject();
  } catch {
    // made meanwhile by another request
    return AgentProfile.findOne({ isDefault: true }).lean();
  }
};

/** The profile a line follows: `profileId`'s, or the default one (also when that profile no longer exists). */
export const profileOf = async (profileId) => {
  if (profileId && mongoose.isValidObjectId(profileId)) {
    const found = await AgentProfile.findById(profileId).lean();
    if (found) return found;
  }
  return defaultProfile();
};

/** What a line's settings say of its profile. */
export const publicProfile = (p) =>
  p ? { id: String(p._id), name: p.name, isDefault: Boolean(p.isDefault), model: p.settings?.model ?? null, rules: { allowedModels: p.rules?.allowedModels ?? [], maxMonthlyTokens: p.rules?.maxMonthlyTokens ?? 0 } } : null;

/** A profile in full, for its page. */
export const shownProfile = (p) => ({
  id: String(p._id),
  name: p.name,
  description: p.description ?? '',
  isDefault: Boolean(p.isDefault),
  settings: p.settings ?? {},
  // what its lines get from it: its settings over the defaults (what the boxes show)
  effective: (({ changedBy, changedAt, looks, reviews, ...rest }) => rest)(effectiveSettings(null, p)),
  instructions: p.instructions ?? {},
  rules: { allowedModels: p.rules?.allowedModels ?? [], maxMonthlyTokens: p.rules?.maxMonthlyTokens ?? 0 },
  changedBy: p.changedBy ?? null,
  changedAt: p.changedAt ?? null,
});

/** Every profile, the default first, each with how many lines follow it (`lines`; the default one: those with none). */
export const listProfiles = async () => {
  await defaultProfile();
  const [all, counts] = await Promise.all([
    AgentProfile.find().sort({ isDefault: -1, name: 1 }).lean(),
    mongoose.model('LineSettings').aggregate([{ $group: { _id: '$profileId', n: { $sum: 1 } } }]),
  ]);
  const count = new Map(counts.map((c) => [String(c._id), c.n]));
  // (a line that never chose one follows the default one)
  return all.map((p) => ({ ...shownProfile(p), lines: (count.get(String(p._id)) ?? 0) + (p.isDefault ? count.get('null') ?? 0 : 0) }));
};

/** What can be saved of a change to a profile; throws `bad_request` for something wrong (a model not listed, no name). */
const cleanProfile = async (changes, { cleanSettings }) => {
  const $set = {};
  if (changes.name !== undefined) {
    const name = String(changes.name ?? '').trim().slice(0, 80);
    if (!name) throw bad();
    $set.name = name;
  }
  if (typeof changes.description === 'string') $set.description = changes.description.slice(0, 300);
  if (changes.settings && typeof changes.settings === 'object') {
    if (changes.settings.model && !isListed(changes.settings.model)) throw bad();
    Object.assign($set, cleanSettings(changes.settings, 'settings.'));
  }
  if (changes.instructions && typeof changes.instructions === 'object') {
    for (const key of ['all', ...AGENT_IDS]) {
      if (typeof changes.instructions[key] === 'string') $set[`instructions.${key}`] = changes.instructions[key].slice(0, MAX_INSTRUCTIONS);
    }
  }
  if (changes.rules && typeof changes.rules === 'object') {
    if (Array.isArray(changes.rules.allowedModels)) {
      if (changes.rules.allowedModels.some((id) => !isListed(id))) throw bad();
      $set['rules.allowedModels'] = [...new Set(changes.rules.allowedModels)];
    }
    if (changes.rules.maxMonthlyTokens !== undefined) {
      const n = Number(changes.rules.maxMonthlyTokens);
      $set['rules.maxMonthlyTokens'] = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
    }
  }
  return $set;
};

// (imported late: the repository imports this module)
const repo = async () => import('./LineSettingsRepository.js');

/** A new profile (an admin's), with what it sets. */
export const createProfile = async (data, by = null) => {
  const $set = await cleanProfile({ name: data?.name ?? '', ...data }, await repo());
  const created = await AgentProfile.create({ name: $set.name });
  await AgentProfile.updateOne({ _id: created._id }, { $set: { ...$set, changedBy: by, changedAt: new Date() } });
  return shownProfile(await AgentProfile.findById(created._id).lean());
};

/** Changes a profile (an admin's): what is given, within bounds. Throws `not_found` for one that does not exist. */
export const updateProfile = async (id, changes, by = null) => {
  if (!mongoose.isValidObjectId(id) || !(await AgentProfile.exists({ _id: id }))) throw Object.assign(new Error('errors.not_found'), { status: 404 });
  const $set = await cleanProfile(changes ?? {}, await repo());
  if (Object.keys($set).length) await AgentProfile.updateOne({ _id: id }, { $set: { ...$set, changedBy: by, changedAt: new Date() } });
  return shownProfile(await AgentProfile.findById(id).lean());
};

/** Deletes a profile (not the default one): its lines follow the default one again. */
export const deleteProfile = async (id) => {
  const found = mongoose.isValidObjectId(id) ? await AgentProfile.findById(id).lean() : null;
  if (!found) throw Object.assign(new Error('errors.not_found'), { status: 404 });
  if (found.isDefault) throw bad();
  await mongoose.model('LineSettings').updateMany({ profileId: found._id }, { $set: { profileId: null } });
  await AgentProfile.deleteOne({ _id: found._id });
};

/**
 * The model a line's work may use, under its profile's rules: `id` (null: the service's default) when the profile allows it; else
 * the profile's own model, when it allows it; else the first it allows. With no rule on models, `id` as it is.
 */
export const allowedModel = (id, profile) => {
  const allowed = profile?.rules?.allowedModels ?? [];
  if (!allowed.length) return id;
  if (allowed.includes(id || defaultModelId())) return id;
  const own = profile?.settings?.model;
  return own && allowed.includes(own) ? own : allowed[0];
};

/** What a profile tells an agent: what it tells every agent, then what it tells that one. */
export const profileInstructions = (profile, agent) =>
  [profile?.instructions?.all, profile?.instructions?.[agent]].map((x) => x?.trim()).filter(Boolean).join('\n\n');
