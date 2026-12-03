import { flushPromises, mount } from '@vue/test-utils';
import Select from 'primevue/select';
import Textarea from 'primevue/textarea';
import { reactive } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { mountGlobalPlugins } from '../support/mount.js';

import agentApi from '../../../../client/agents/api/agentApi.js';

// the line of the top bar
vi.mock('../../../../client/agents/stores/scope.js', () => ({ scope: reactive({ lineId: 'L1', productId: null }) }));
const { default: AgentsConfigPage } = await import('../../../../client/agents/pages/AgentsConfigPage.vue');

const SETTINGS = {
  auto: {},
  minutes: { merges: 60, issues: 30 },
  review: { enabled: false, areas: [], efforts: ['small'] },
  reviewOptions: { areas: [], efforts: ['small'] },
  budget: { monthlyTokens: 0 },
  language: 'es',
  model: null,
};
const MODELS = {
  default: 'claude-sonnet-4-6',
  models: [
    { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', provider: 'anthropic', available: true },
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', provider: 'anthropic', available: true },
    { id: 'local-coder', label: 'Local coder', provider: 'openai', available: true },
    { id: 'hosted', label: 'Hosted', provider: 'openai', available: false, needs: ['HOSTED_API_KEY'] },
  ],
};
const NOTHING = { harvester: { line: null }, 'product-updater': { line: null }, 'spl-evolver': { line: null }, 'product-evolver': { line: null } };
const HARVESTER_ON_LINE = { model: 'claude-opus-5-5', instructions: 'Docs-only changes are not features.' };

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(agentApi, 'getSettings').mockResolvedValue(SETTINGS);
  vi.spyOn(agentApi, 'listLines').mockResolvedValue([{ id: 'L1', name: 'CalcAgents' }]);
  vi.spyOn(agentApi, 'getModels').mockResolvedValue(MODELS);
  vi.spyOn(agentApi, 'listProfiles').mockResolvedValue({ profiles: [{ id: 'D', name: 'Default', isDefault: true, rules: { allowedModels: [], maxMonthlyTokens: 0 }, lines: 1 }], canManage: false });
  vi.spyOn(agentApi, 'listEnrolledProducts').mockResolvedValue([{ _id: 'P1', name: 'Shop A', lineId: 'L1' }, { _id: 'P9', name: 'Other line', lineId: 'L9' }]);
  vi.spyOn(agentApi, 'getSetup').mockImplementation(async (lineId, productId) => ({
    agents: { ...NOTHING, harvester: productId ? { line: HARVESTER_ON_LINE, product: null } : { line: HARVESTER_ON_LINE } },
  }));
});

async function montar() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/agents/configuration', name: 'agentes-config', component: { template: '<i/>' } }],
  });
  await router.push('/agents/configuration?agent=harvester');
  const errors = [];
  const wrapper = mount(AgentsConfigPage, {
    attachTo: document.body,
    global: { plugins: [...mountGlobalPlugins(), router], config: { errorHandler: (e) => errors.push(e.message) } },
  });
  await flushPromises();
  return { wrapper, errors };
}

describe('the configuration of the agents', () => {
  it("the line's model, and each agent's on the line or on a product, saved agent by agent", async () => {
    const save = vi.spyOn(agentApi, 'saveSettings').mockResolvedValue({ ...SETTINGS, model: 'local-coder' });
    const saveSetup = vi.spyOn(agentApi, 'saveSetup').mockResolvedValue({ agents: NOTHING });
    const { wrapper, errors } = await montar();
    expect(wrapper.find('.config__linea').text()).toBe('CalcAgents');
    // the agents' part is on show, as an agent's link asks
    expect(wrapper.find('.config__pestana--activa').text()).toContain('Modelos e instrucciones');
    // the agent asked for is the one in view
    expect(wrapper.find('#ags-harvester').classes()).toContain('ags__agente--foco');

    const selects = () => wrapper.find('#cfg-agents').findAllComponents(Select);
    const [lineModel, appliesTo] = selects();
    // a model without its key on the server is there too, saying what the service lacks; the line's products only
    expect(lineModel.props('options').find((o) => o.value === 'hosted')).toMatchObject({ label: 'Hosted', needs: ['HOSTED_API_KEY'] });
    expect(wrapper.find('.ags__aviso').exists()).toBe(false);
    // chosen, it says it will not work yet, why, and what the agents use meanwhile
    lineModel.vm.$emit('update:modelValue', 'hosted');
    await flushPromises();
    expect(wrapper.findAll('.ags__aviso')).toHaveLength(1);
    expect(wrapper.find('.ags__aviso').text()).toContain('HOSTED_API_KEY');
    expect(wrapper.find('.ags__aviso').text()).toContain('Claude Sonnet 4.6');
    lineModel.vm.$emit('update:modelValue', 'inherit');
    await flushPromises();
    expect(wrapper.find('.ags__aviso').exists()).toBe(false);
    expect(appliesTo.props('options').map((o) => o.label)).toEqual(['Toda la línea', 'Shop A']);
    // the Harvester has its own model on the line
    expect(selects()[2].props('modelValue')).toBe('claude-opus-5-5');
    // nothing changed: nothing to save
    expect(wrapper.find('.config__barra').exists()).toBe(false);

    lineModel.vm.$emit('update:modelValue', 'local-coder');
    appliesTo.vm.$emit('update:modelValue', 'P1');
    await flushPromises();
    expect(agentApi.getSetup).toHaveBeenCalledWith('L1', 'P1');
    // on the product, what the line tells the Harvester is shown; the product adds its own
    expect(wrapper.find('.ags__heredado').text()).toContain('Docs-only changes are not features.');
    expect(selects()[2].props('options')[0].label).toContain('Claude Opus 5.5');
    wrapper.findAllComponents(Textarea)[0].vm.$emit('update:modelValue', 'This shop sells to hospitals.');
    await flushPromises();

    await wrapper.findAll('.config__barra button').at(-1).trigger('click');
    await flushPromises();
    // only what changed: the rest stays the profile's
    expect(save).toHaveBeenCalledWith('L1', { model: 'local-coder' });
    expect(saveSetup).toHaveBeenCalledTimes(1);
    expect(saveSetup).toHaveBeenCalledWith({ lineId: 'L1', productId: 'P1', agentType: 'harvester', model: null, instructions: 'This shop sells to hospitals.', memoryRead: null, memoryWrite: null });
    // saved: read again, and nothing left to save
    expect(wrapper.find('.config__barra').exists()).toBe(false);
    expect(errors).toEqual([]);
    wrapper.unmount();
  });
});
