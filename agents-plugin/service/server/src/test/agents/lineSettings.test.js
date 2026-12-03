import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import mongoose from 'mongoose';
import { setup, clear, teardown } from '../setup.js';
import LineSettingsRepository from '../../agents/models/LineSettingsRepository.js';
import { DEFAULT_SETTINGS, effectiveSettings, nextLookAt } from '../../agents/models/LineSettings.js';
import { reviewDue } from '../../agents/triggers/scheduler.js';

beforeAll(setup);
afterEach(clear);
afterAll(teardown);

const repo = new LineSettingsRepository();
const lineId = () => String(new mongoose.Types.ObjectId());

describe('a line\'s settings', () => {
  test('a line nobody set up has the defaults', async () => {
    const got = await repo.get(lineId());
    expect(got).toMatchObject({ ...DEFAULT_SETTINGS, changedBy: null, changedAt: null, looks: {}, reviews: {} });
    // it follows the default profile, and sets nothing itself
    expect(got.profile).toMatchObject({ isDefault: true, rules: { allowedModels: [], maxMonthlyTokens: 0 } });
    expect(Object.values(got.own).some(Boolean)).toBe(false);
  });

  test('what a person saves is kept, within bounds, and the rest stays default', async () => {
    const id = lineId();
    const saved = await repo.save(id, {
      auto: { harvester: false, nonsense: true },
      minutes: { merges: 0, issues: 30 },
      evolverIssues: 'all',
      review: { enabled: true, everyDays: 1000, maxSuggestions: 50, focus: 'performance' },
    });
    expect(saved.auto).toEqual({ ...DEFAULT_SETTINGS.auto, harvester: false });
    expect(saved.minutes).toEqual({ merges: 1, issues: 30 });
    expect(saved.evolverIssues).toBe('all');
    expect(saved.review).toEqual({ enabled: true, everyDays: 365, maxSuggestions: 10, areas: [], efforts: ['small', 'medium', 'large'], focus: 'performance' });
  });

  test('it remembers when each agent looked and when the line was reviewed', async () => {
    const id = lineId();
    const at = new Date('2026-11-10T10:00:00Z');
    await repo.looked(id, 'harvester', at);
    await repo.reviewed(id, 'line', at);
    const s = await repo.get(id);
    expect(new Date(s.looks.harvester)).toEqual(at);
    expect(new Date(s.reviews.line)).toEqual(at);
  });
});

describe('when the agents look next', () => {
  const now = new Date('2026-11-10T10:00:00Z');
  const settings = (over = {}) => effectiveSettings({ looks: { harvester: '2026-11-10T09:55:00Z', 'spl-evolver': '2026-11-10T09:58:00Z' }, ...over });

  test('after their interval since they last looked, at once when they never did, never when not on their own', () => {
    expect(nextLookAt('harvester', settings(), now)).toEqual(new Date('2026-11-10T10:55:00Z')); // every 60 minutes
    expect(nextLookAt('spl-evolver', settings(), now)).toEqual(new Date('2026-11-10T10:28:00Z')); // every 30
    expect(nextLookAt('product-updater', settings(), now)).toEqual(now);
    expect(nextLookAt('harvester', settings({ auto: { harvester: false } }), now)).toBeNull();
  });

  test('a review is due every so many days, and only when the line asks for reviews', () => {
    const on = (reviews) => effectiveSettings({ review: { enabled: true, everyDays: 7 }, reviews });
    expect(reviewDue(on({}), 'line', now)).toBe(true);
    expect(reviewDue(on({ line: '2026-11-05T10:00:00Z' }), 'line', now)).toBe(false);
    expect(reviewDue(on({ line: '2026-11-02T10:00:00Z' }), 'line', now)).toBe(true);
    expect(reviewDue(effectiveSettings({}), 'line', now)).toBe(false);
  });
});

describe('what the evolvers\' review looks for', () => {
  test('the areas a line picks, its own words, and the sizes of change it wants', async () => {
    const { reviewBrief } = await import('../../agents/definitions/evolverAgents.js');
    expect(reviewBrief({}).text).toContain('anything worth improving');
    const brief = reviewBrief({ areas: ['tests', 'nonsense'], focus: 'the login', efforts: ['small'], maxSuggestions: 2 });
    expect(brief.text).toContain('Missing or weak tests.');
    expect(brief.text).toContain('the login');
    expect(brief.text).toContain('Only suggest changes of effort small.');
    expect(brief.text).toContain('Suggest at most 2.');
    expect(brief.efforts).toEqual(['small']);
  });

  test('a line saves only areas that exist, and always at least one size', async () => {
    const saved = await repo.save(lineId(), { review: { areas: ['tests', 'tests', 'made-up'], efforts: [] } });
    expect(saved.review.areas).toEqual(['tests']);
    expect(saved.review.efforts).toEqual(['small', 'medium', 'large']);
  });
});
