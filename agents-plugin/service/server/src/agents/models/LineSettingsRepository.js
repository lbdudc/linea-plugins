import { Container } from 'typedi';
import mongoose from 'mongoose';
import LineSettings, { AGENT_IDS, EFFORTS, REVIEW_AREAS, SETTING_GROUPS, effectiveSettings, ownGroups } from './LineSettings.js';
import { profileOf, publicProfile } from './profiles.js';
import { LANGUAGES } from '../definitions/words.js';
import { isListed } from '../core/models.js';

const clamp = (n, min, max, fallback) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
};

/**
 * What can be saved of a change to the settings, within bounds, as a MongoDB `$set` under `prefix` (a line's: none; a profile's:
 * `settings.`). Shared by a line's settings and a profile's.
 */
export const cleanSettings = (changes = {}, prefix = '') => {
  const raw = {};
  {
    const $set = raw;
    for (const agent of AGENT_IDS) if (typeof changes.auto?.[agent] === 'boolean') $set[`auto.${agent}`] = changes.auto[agent];
    if (changes.minutes?.merges !== undefined) $set['minutes.merges'] = clamp(changes.minutes.merges, 1, 24 * 60, 60);
    if (changes.minutes?.issues !== undefined) $set['minutes.issues'] = clamp(changes.minutes.issues, 1, 24 * 60, 30);
    if (['labelled', 'all'].includes(changes.evolverIssues)) $set.evolverIssues = changes.evolverIssues;
    const r = changes.review ?? {};
    if (typeof r.enabled === 'boolean') $set['review.enabled'] = r.enabled;
    if (r.everyDays !== undefined) $set['review.everyDays'] = clamp(r.everyDays, 1, 365, 7);
    if (r.maxSuggestions !== undefined) $set['review.maxSuggestions'] = clamp(r.maxSuggestions, 1, 10, 3);
    if (Array.isArray(r.areas)) $set['review.areas'] = [...new Set(r.areas.filter((a) => a in REVIEW_AREAS))];
    // at least one size: none would suggest nothing
    if (Array.isArray(r.efforts)) {
      const efforts = EFFORTS.filter((e) => r.efforts.includes(e));
      $set['review.efforts'] = efforts.length ? efforts : [...EFFORTS];
    }
    if (typeof r.focus === 'string') $set['review.focus'] = r.focus.slice(0, 2000);
    if (LANGUAGES.includes(changes.language)) $set.language = changes.language;
    // a model of the catalogue, or none (the server's default)
    if (changes.model === null || changes.model === '') $set.model = null;
    else if (typeof changes.model === 'string' && isListed(changes.model)) $set.model = changes.model;
    if (changes.budget?.monthlyTokens !== undefined) $set['budget.monthlyTokens'] = clamp(changes.budget.monthlyTokens, 0, 10_000_000_000, 0);
  }
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [prefix + k, v]));
};

/** The settings of each line's agents, its profile, and when they looked. */
export default class LineSettingsRepository {
  /**
   * The line's settings as they come to (what it set over its profile's), with its profile (`profile`: id, name, rules) and which
   * groups of settings it sets itself (`own`; the rest are its profile's).
   */
  get = async (lineId) => {
    const doc = await LineSettings.findOne({ lineId }).lean();
    const profile = await profileOf(doc?.profileId);
    return { ...effectiveSettings(doc, profile), profile: publicProfile(profile), own: ownGroups(doc) };
  };

  /**
   * Saves what a person changed: only what can be set, within bounds. `profileId` moves the line to another profile (null: the
   * default one); `reset` lists groups of settings (SETTING_GROUPS) that the line leaves to its profile again. A model the line's
   * profile does not allow is refused (`bad_request`).
   */
  save = async (lineId, changes = {}, by = null) => {
    const $set = cleanSettings(changes);
    const $unset = {};
    if (changes.profileId !== undefined) {
      if (changes.profileId && !mongoose.isValidObjectId(changes.profileId)) throw Object.assign(new Error('errors.bad_request'), { status: 400 });
      $set.profileId = changes.profileId || null;
    }
    const profile = await profileOf($set.profileId !== undefined ? $set.profileId : (await LineSettings.findOne({ lineId }).select('profileId').lean())?.profileId);
    const allowed = profile?.rules?.allowedModels ?? [];
    if ($set.model && allowed.length && !allowed.includes($set.model)) throw Object.assign(new Error('errors.bad_request'), { status: 400 });
    for (const group of Array.isArray(changes.reset) ? changes.reset : []) {
      if (!SETTING_GROUPS.includes(group)) continue;
      for (const key of Object.keys($set)) if (key === group || key.startsWith(`${group}.`)) delete $set[key];
      $unset[group] = '';
    }
    if (Object.keys($set).length || Object.keys($unset).length) {
      await LineSettings.updateOne(
        { lineId },
        { $set: { ...$set, changedBy: by, changedAt: new Date() }, ...(Object.keys($unset).length ? { $unset } : {}) },
        { upsert: true }
      );
    }
    return this.get(lineId);
  };

  /** The profile a line follows, in full (the default one when it follows none, or it cannot be read). */
  profileFor = async (lineId) => {
    try {
      return await profileOf((await LineSettings.findOne({ lineId }).select('profileId').lean())?.profileId);
    } catch {
      return null;
    }
  };

  /** The language the line's agents write in (English when the line has none, or when it cannot be read). */
  languageOf = async (lineId) => {
    try {
      return (await this.get(lineId)).language;
    } catch {
      return 'en';
    }
  };

  /** The model the line's agents work with when an agent has none of its own (null: the server's default). */
  modelOf = async (lineId) => {
    try {
      return (await this.get(lineId)).model;
    } catch {
      return null;
    }
  };

  /** An agent looked at the line now. */
  looked = (lineId, agent, at = new Date()) => LineSettings.updateOne({ lineId }, { $set: { [`looks.${agent}`]: at } }, { upsert: true });

  /** The line (`line`) or a product (its id) was reviewed now. */
  reviewed = (lineId, key, at = new Date()) => LineSettings.updateOne({ lineId }, { $set: { [`reviews.${key}`]: at } }, { upsert: true });
}

Container.set(LineSettingsRepository, new LineSettingsRepository());
