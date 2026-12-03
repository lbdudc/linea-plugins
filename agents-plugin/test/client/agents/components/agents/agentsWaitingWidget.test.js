import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import { mountGlobalPlugins } from '../../support/mount.js';

import agentApi from '../../../../../client/agents/api/agentApi.js';
import AgentsWaitingWidget from '../../../../../client/agents/components/agents/AgentsWaitingWidget.vue';

const LINE = { id: 'L1', name: 'CalcAgents' };
const issue = (number, stage, over = {}) => ({
  where: { kind: 'line', id: 'L1', name: 'CalcAgents', line: LINE }, number, title: `Issue ${number}`, stage, handler: 'spl-evolver', updatedAt: '2026-11-17T09:00:00Z', ...over,
});

const montar = async (issues) => {
  vi.spyOn(agentApi, 'listIssues').mockResolvedValue({ issues });
  const w = mount(AgentsWaitingWidget, { global: { plugins: mountGlobalPlugins(), stubs: { RouterLink: RouterLinkStub } } });
  await flushPromises();
  return w;
};

describe('the agents on LINEA\'s home', () => {
  it('lists what waits for the person, each opening its issue on the Agents pages', async () => {
    const w = await montar([issue(4, 'waiting'), issue(5, 'working'), issue(6, 'waiting', { handler: 'harvester' })]);
    expect(w.find('.aww__cuenta').text()).toBe('2');
    const filas = w.findAll('.aww__fila');
    expect(filas.map((f) => f.text())).toEqual([expect.stringContaining('Issue 4'), expect.stringContaining('Issue 6')]);
    expect(w.findAllComponents(RouterLinkStub).map((l) => l.props('to'))).toContainEqual({ name: 'agentes', query: { issue: 'line:L1#4' } });
  });

  it('shows nothing while nothing waits, or when the agents cannot be reached', async () => {
    expect((await montar([issue(5, 'working')])).find('.aww').exists()).toBe(false);
    vi.spyOn(agentApi, 'listIssues').mockRejectedValue(new Error('down'));
    const w = mount(AgentsWaitingWidget, { global: { plugins: mountGlobalPlugins(), stubs: { RouterLink: RouterLinkStub } } });
    await flushPromises();
    expect(w.find('.aww').exists()).toBe(false);
  });
});
