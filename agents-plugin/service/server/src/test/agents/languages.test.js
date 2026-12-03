import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import mongoose from 'mongoose';
import { setup, clear, teardown } from '../setup.js';
import LineSettingsRepository from '../../agents/models/LineSettingsRepository.js';
import { planComment, suggestionIssue, PLAN_LABELS } from '../../agents/definitions/evolverIssue.js';
import { fixComment, lineMergeRequestComment, UPDATER_LABELS } from '../../agents/definitions/productUpdaterIssue.js';
import { harvesterIssue, HARVESTER_LABELS } from '../../agents/definitions/harvesterIssue.js';
import { LANGUAGES, wordsFor, writeIn } from '../../agents/definitions/words.js';

beforeAll(setup);
afterEach(clear);
afterAll(teardown);

const plan = { summary: 'Round the sums.', steps: ['Change `add`'], risks: 'None.' };

describe('what the agents write, in the line\'s language', () => {
  test('English stays as it was, and Spanish and Galician say the same, with the labels untouched', () => {
    const en = planComment({ plan, on: 'line' });
    expect(en).toContain('### Steps');
    expect(en).toContain('**What to do:** add the label `plan::approved`');
    const es = planComment({ plan, on: 'line', lang: 'es' });
    expect(es).toContain('### Pasos');
    expect(es).toContain('**Qué hacer:** añade la etiqueta `plan::approved`');
    const gl = fixComment({ proposal: { body: { markdown: 'Keep both.' } }, lang: 'gl' });
    expect(gl).toContain('### Arranxo proposto');
    expect(gl).toContain(`\`${UPDATER_LABELS.approved}\``);

    const suggestion = suggestionIssue({ suggestion: { title: 'Tests', description: 'Add them.', why: 'None.', effort: 'small' }, agent: 'spl-evolver', runId: 'r1', on: 'line', lang: 'es' });
    expect(suggestion.description).toContain('El **SPL evolver** sugiere esto tras revisar la línea.');
    expect(suggestion.description).toContain('**Esfuerzo:** pequeño');
    expect(suggestion.labels).toEqual([PLAN_LABELS.agent('spl-evolver'), 'evolver::suggestion']);

    const harvest = harvesterIssue({
      read: { product: { name: 'SimpleCalc' }, mergeRequest: { title: 'Round', number: 3, webUrl: 'u' } },
      assessment: { verdict: 'improvement', title: 'Round', summary: 's', rationale: 'r', confidence: 0.7 },
      marker: '<!-- m -->',
      lang: 'gl',
    });
    expect(harvest.description).toContain('O **Harvester** atopou un cambio no produto **SimpleCalc**');
    expect(harvest.labels).toEqual([HARVESTER_LABELS.agent, HARVESTER_LABELS.proposed, 'harvest::improvement']);

    expect(lineMergeRequestComment({ clean: [1], broken: [{ product: 'A', outcome: 'conflicts' }], lang: 'es' })).toContain('**A**: conflictos');
  });

  test('every language has every word English has', () => {
    const keys = (o, prefix = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`])).sort();
    for (const lang of LANGUAGES) expect(keys(wordsFor(lang)), lang).toEqual(keys(wordsFor('en')));
  });

  test('the model is told to write in the line\'s language, and nothing for English', () => {
    expect(writeIn('en')).toBe('');
    expect(writeIn(undefined)).toBe('');
    expect(writeIn('es')).toContain('in Spanish');
    expect(writeIn('gl')).toContain('in Galician');
  });

  test('a line keeps the language it picks, English by default, and nothing else', async () => {
    const repo = new LineSettingsRepository();
    const lineId = String(new mongoose.Types.ObjectId());
    expect(await repo.languageOf(lineId)).toBe('en');
    await repo.save(lineId, { language: 'es' });
    expect(await repo.languageOf(lineId)).toBe('es');
    await repo.save(lineId, { language: 'klingon' });
    expect(await repo.languageOf(lineId)).toBe('es');
    expect(await repo.languageOf('not an id')).toBe('en');
  });
});
