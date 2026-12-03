import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import { mountGlobalPlugins } from '../../support/mount.js';

import LineSettingsSections from '../../../../../client/agents/components/agents/LineSettingsSections.vue';

const SETTINGS = {
  auto: { harvester: true, 'product-updater': true, 'spl-evolver': true, 'product-evolver': true },
  minutes: { merges: 60, issues: 30 },
  evolverIssues: 'labelled',
  review: { enabled: true, everyDays: 7, maxSuggestions: 3, areas: [], efforts: ['small', 'medium', 'large'], focus: '' },
  reviewOptions: { areas: ['bugs', 'tests', 'model'], efforts: ['small', 'medium', 'large'] },
  budget: { monthlyTokens: 50000 },
  language: 'es',
  usage: { month: { counted: 4000, runs: 2, cost: 0.4321 }, byAgent: [{ agent: 'spl-evolver', runs: 2, counted: 3900, cost: 0.4321 }, { agent: 'other', runs: 0, counted: 100, cost: 0 }], limit: 50000, over: false },
};

describe("a line's settings, as sections of the Configuration page", () => {
  it('the review looks at the areas picked and suggests the sizes picked (never none); what changed is kept until saved', async () => {
    const wrapper = mount(LineSettingsSections, {
      props: { settings: SETTINGS, section: 'general' },
      slots: { agents: '<p class="agentes">agents</p>' },
      global: { plugins: mountGlobalPlugins() },
    });
    await flushPromises();
    // the four parts, each with its id for the page's index, and the agents in theirs
    expect(wrapper.findAll('section').map((s) => s.attributes('id'))).toEqual(['cfg-general', 'cfg-agents', 'cfg-review']);
    expect(wrapper.find('#cfg-agents .agentes').exists()).toBe(true);
    expect(wrapper.vm.dirty).toBe(false);

    const chips = () => wrapper.findAll('.chip');
    // three areas, then three sizes
    expect(chips()).toHaveLength(6);
    await chips()[1].trigger('click'); // tests
    await chips()[3].trigger('click'); // small out
    await chips()[4].trigger('click'); // medium out
    await chips()[5].trigger('click'); // large: the last one stays
    expect(chips().filter((c) => c.classes('chip--si')).map((c) => c.text())).toEqual(['Tests', 'Grande']);
    expect(wrapper.vm.dirty).toBe(true);
    expect(wrapper.vm.form.review).toMatchObject({ areas: ['tests'], efforts: ['large'] });
    // what each agent spent this month, and the total against the line's limit
    const filas = wrapper.findAll('.gasto tbody tr').map((r) => r.findAll('td').map((c) => c.text()));
    expect(filas.map((f) => f.slice(0, 4))).toEqual([['SPL evolver', '2', '3.9k', '$0.43'], ['Chat y pruebas de modelos', '—', '100', '—']]);
    // each one's share of the month, as a bar
    expect(wrapper.findAll('.gasto__barra span').map((b) => b.attributes('style'))).toEqual(['width: 97.5%;', 'width: 2.5%;']);
    expect(wrapper.find('.limite__texto').text()).toBe('4.0k / 50k · 8%');
    // dropped: as the line has it
    wrapper.vm.reset();
    await flushPromises();
    expect(wrapper.vm.dirty).toBe(false);
    expect(wrapper.vm.form.review.efforts).toEqual(['small', 'medium', 'large']);
  });

  it("says which boxes are the line's own and which its profile's, goes back to the profile's, and saves only what changed", async () => {
    const settings = { ...SETTINGS, profile: { id: 'P', name: 'Sanitarios' }, own: { language: true, model: false, budget: false, auto: false, minutes: false, evolverIssues: false, review: false } };
    const profiles = [{ id: 'D', name: 'Default', isDefault: true, rules: {} }, { id: 'P', name: 'Sanitarios', rules: { allowedModels: ['local'], maxMonthlyTokens: 1000000 } }];
    const wrapper = mount(LineSettingsSections, { props: { settings, section: 'general', profiles }, global: { plugins: mountGlobalPlugins(), stubs: { RouterLink: true } } });
    await flushPromises();
    const tags = wrapper.findAll('.origen').map((x) => x.text());
    expect(tags[0]).toContain('Propio de la línea');
    expect(tags[1]).toContain('De Sanitarios');
    // the profile's rules are shown with it
    expect(wrapper.findAll('.regla').map((x) => x.text())).toEqual([expect.stringContaining('Solo 1 modelo'), expect.stringContaining('1.0M')]);

    // the language back to the profile's, and the minutes changed: only those go
    await wrapper.findAll('.origen__accion')[0].trigger('click');
    wrapper.vm.form.minutes.issues = 45;
    await flushPromises();
    expect(wrapper.findAll('.origen')[0].text()).toContain('El de Sanitarios al guardar');
    expect(wrapper.vm.changes()).toEqual({ minutes: { merges: 60, issues: 45 }, reset: ['language'] });
    expect(wrapper.vm.dirty).toBe(true);
  });
});
