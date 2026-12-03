import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import mongoose from 'mongoose';
import { setup, clear, teardown } from '../setup.js';
import LineSettingsRepository from '../../agents/models/LineSettingsRepository.js';
import { allowedModel, createProfile, defaultProfile, deleteProfile, listProfiles, profileInstructions, updateProfile } from '../../agents/models/profiles.js';
import { saveSetup } from '../../agents/models/agentSetup.js';
import { modelForScope } from '../../agents/core/modelChoice.js';
import { defaultModelId } from '../../agents/core/models.js';

/**
 * Profiles: how the agents of a group of lines work, and what those lines may not do. A line follows its profile in everything it
 * does not set itself; the profile's rules (the models allowed, a ceiling on the budget) hold whatever the line sets.
 */

beforeAll(setup);
afterEach(clear);
afterAll(teardown);

const env = { ...process.env };
beforeEach(() => {
  process.env.AI_MODELS = JSON.stringify([
    { id: 'claude-sonnet-5-5', provider: 'anthropic' },
    { id: 'local-coder', provider: 'openai', baseUrl: 'http://localhost:11434/v1' },
  ]);
  process.env.ANTHROPIC_API_KEY = 'test-key';
});
afterEach(() => { process.env = { ...env }; });

const repo = new LineSettingsRepository();
const lineId = () => String(new mongoose.Types.ObjectId());

describe('profiles', () => {
  test('a line follows its profile in what it leaves unset, and its own settings in the rest; reset gives them back', async () => {
    const health = await createProfile({ name: 'Clientes sanitarios', settings: { language: 'es', model: 'local-coder', minutes: { issues: 120 } } }, 'admin');
    const line = lineId();
    await repo.save(line, { profileId: health.id, language: 'gl' }, 'dgarcia');
    let s = await repo.get(line);
    expect(s.profile.name).toBe('Clientes sanitarios');
    expect(s).toMatchObject({ language: 'gl', model: 'local-coder', minutes: { merges: 60, issues: 120 } });
    expect(s.own).toMatchObject({ language: true, model: false, minutes: false });

    // the profile changes: the line follows it where it left the setting to it
    await updateProfile(health.id, { settings: { minutes: { issues: 45 } } }, 'admin');
    expect((await repo.get(line)).minutes.issues).toBe(45);

    // the line's own language goes back to the profile's
    s = await repo.save(line, { reset: ['language'] }, 'dgarcia');
    expect(s.language).toBe('es');
    expect(s.own.language).toBe(false);
  });

  test('a ceiling on the budget caps the line\'s, and no limit becomes the ceiling', async () => {
    const capped = await createProfile({ name: 'Prototipos', rules: { maxMonthlyTokens: 500_000 } });
    const line = lineId();
    expect((await repo.save(line, { profileId: capped.id })).budget.monthlyTokens).toBe(500_000);
    expect((await repo.save(line, { budget: { monthlyTokens: 2_000_000 } })).budget.monthlyTokens).toBe(500_000);
    expect((await repo.save(line, { budget: { monthlyTokens: 100_000 } })).budget.monthlyTokens).toBe(100_000);
  });

  test('only the models a profile allows: a line or an agent cannot choose another, and the work uses an allowed one', async () => {
    const local = await createProfile({ name: 'Solo local', settings: { model: 'local-coder' }, rules: { allowedModels: ['local-coder'] } });
    const line = lineId();
    await repo.save(line, { profileId: local.id });
    await expect(repo.save(line, { model: 'claude-sonnet-5-5' })).rejects.toThrow('errors.bad_request');
    await expect(saveSetup({ lineId: line, agentType: 'harvester', model: 'claude-sonnet-5-5' })).rejects.toThrow('errors.bad_request');
    expect(await modelForScope('harvester', { lineId: line })).toBe('local-coder');

    // a line that chose a model before its profile forbade it still works with an allowed one
    const other = lineId();
    await repo.save(other, { model: 'claude-sonnet-5-5' });
    await saveSetup({ lineId: other, agentType: 'spl-evolver', model: 'claude-sonnet-5-5' });
    await repo.save(other, { profileId: local.id });
    expect(await modelForScope('spl-evolver', { lineId: other })).toBe('local-coder');

    expect(allowedModel(null, { rules: { allowedModels: [defaultModelId()] } })).toBeNull();
    expect(allowedModel('x', { rules: { allowedModels: [] } })).toBe('x');
  });

  test('what a profile tells the agents: to every one, then to each', () => {
    const p = { instructions: { all: 'Write in plain words.', harvester: 'Payment adapters are product-specific. ' } };
    expect(profileInstructions(p, 'harvester')).toBe('Write in plain words.\n\nPayment adapters are product-specific.');
    expect(profileInstructions(p, 'spl-evolver')).toBe('Write in plain words.');
    expect(profileInstructions(null, 'harvester')).toBe('');
  });

  test('the list says how many lines follow each; a deleted profile\'s lines follow the default one; the default one stays', async () => {
    const p = await createProfile({ name: 'B' });
    const line = lineId();
    await repo.save(line, { profileId: p.id });
    const listed = await listProfiles();
    expect(listed[0].isDefault).toBe(true);
    expect(listed.find((x) => x.id === p.id).lines).toBe(1);
    // a line that never chose one counts for the default one
    await repo.save(lineId(), { language: 'es' });
    expect((await listProfiles())[0].lines).toBe(1);

    await deleteProfile(p.id);
    expect((await repo.get(line)).profile.isDefault).toBe(true);
    const def = await defaultProfile();
    await expect(deleteProfile(String(def._id))).rejects.toThrow('errors.bad_request');
    await expect(createProfile({ name: '  ' })).rejects.toThrow('errors.bad_request');
    await expect(updateProfile(p.id, { name: 'x' })).rejects.toThrow('errors.not_found');
  });
});
