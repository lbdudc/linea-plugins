import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { mountGlobalPlugins } from '../support/mount.js';

import agentApi from '../../../../client/agents/api/agentApi.js';
import AgentPage from '../../../../client/agents/pages/AgentPage.vue';
import AgentsHomePage from '../../../../client/agents/pages/AgentsHomePage.vue';

const LINE = { id: 'L1', name: 'Shops' };

// an issue as the service lists it: where it is, and where it stands in the agents' flow
const issue = (over = {}) => ({
  where: { kind: 'line', id: 'L1', name: 'Shops', line: LINE },
  number: 12,
  title: 'Offer CSV export of orders',
  state: 'opened',
  labels: ['agent::harvester', 'harvest::proposed'],
  openedBy: 'harvester',
  handler: 'harvester',
  stage: 'waiting',
  webUrl: 'https://git/line/-/issues/12',
  commentCount: 1,
  createdAt: '2026-11-03T09:00:00Z',
  updatedAt: '2026-11-03T10:00:00Z',
  ...over,
});

const ISSUES = [
  issue(),
  issue({ number: 3, title: 'Accepted one', labels: ['agent::harvester', 'harvest::accepted'], handler: 'spl-evolver', stage: 'queued' }),
  issue({ number: 5, title: 'Dark mode', labels: ['agent::evolve', 'plan::in-review'], openedBy: null, handler: 'spl-evolver', stage: 'review', mergeRequest: { number: 21, title: 'Dark mode', webUrl: 'https://git/l/-/merge_requests/21' } }),
  issue({ number: 8, title: 'A bug nobody asked about', labels: ['bug'], openedBy: null, handler: null, stage: 'none' }),
  issue({ number: 9, title: 'Old one', state: 'closed', labels: ['bug'], openedBy: null, handler: null, stage: 'closed' }),
  issue({
    where: { kind: 'product', id: 'p1', name: 'Shop A', line: LINE },
    number: 2,
    title: 'Update broke Shop A',
    labels: ['agent::product-updater', 'update::fix-proposed'],
    openedBy: 'product-updater',
    handler: 'product-updater',
    stage: 'waiting',
  }),
];

const harvesterRun = {
  _id: 'r1',
  agentType: 'harvester',
  status: 'done',
  createdAt: '2026-11-03T10:00:00Z',
  scope: { lineId: 'L1', productId: 'p1' },
  input: { mrNumber: 7, mrTitle: 'Add CSV export' },
  steps: [
    { _id: 's0', name: 'read-merge-request', status: 'done', outputSummary: { mergeRequest: { number: 7, title: 'Add CSV export', webUrl: 'https://git/p/-/merge_requests/7' }, files: [{ newPath: 'src/export.js', status: 'added', additions: 1, deletions: 0, patch: '@@ -0,0 +1 @@\n+export const toCsv = () => {}' }], totalFiles: 1, product: { name: 'Shop A' } } },
    { _id: 's1', name: 'assess', status: 'done', outputSummary: { verdict: 'feature', title: 'Offer CSV export of orders', summary: 'Exports orders.', rationale: 'Any shop could use it.', featureName: 'CsvExport', confidence: 0.8 } },
  ],
  result: { verdict: 'feature', issue: { number: 12, title: 'Offer CSV export of orders', webUrl: 'https://git/line/-/issues/12' } },
};

const evolverRun = {
  _id: 'e1',
  agentType: 'spl-evolver',
  status: 'done',
  createdAt: '2026-11-03T11:00:00Z',
  scope: { lineId: 'L1' },
  input: { issueNumber: 5, issueTitle: 'Dark mode', mode: 'implement' },
  steps: [
    { _id: 'a', name: 'read-issue', status: 'done', outputSummary: { issue: { number: 5, title: 'Dark mode', webUrl: 'https://git/l/-/issues/5' } } },
    { _id: 'b', name: 'think', status: 'done', outputSummary: { mode: 'implement', summary: 'Adds a theme switch.', edits: [{ path: 'src/theme.js', action: 'update', oldContent: 'light\n', newContent: 'dark\n' }] } },
  ],
  result: { mergeRequest: { number: 21, title: 'Dark mode', webUrl: 'https://git/l/-/merge_requests/21' } },
};

async function montar(component, path) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/agents', name: 'agentes', component: { template: '<i/>' } },
      { path: '/agents/:agent', name: 'agente', component: { template: '<i/>' } },
    ],
  });
  await router.push(path);
  const errors = [];
  const w = mount(component, {
    global: {
      plugins: [...mountGlobalPlugins(), router],
      config: { errorHandler: (e) => errors.push(e.message), warnHandler: (m) => errors.push(m) },
    },
  });
  await flushPromises();
  return { w, errors };
}

const panel = (cls) => document.body.querySelector(`.${cls}`);
const filas = (w) => w.findAll('.ist__tabla tbody tr');

describe('Agents pages (montaje)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(agentApi, 'listIssues').mockResolvedValue({ issues: ISSUES, unreadable: [] });
    vi.spyOn(agentApi, 'getIssue').mockResolvedValue({
      issue: { ...ISSUES[0], description: 'The **Harvester** found a change.', actions: ['approve', 'reject', 'comment', 'close'] },
      comments: [
        { id: 1, author: 'dgarcia', agent: null, body: 'Looks useful.', createdAt: '2026-11-03T09:30:00Z' },
      ],
      runs: [harvesterRun],
      actions: [{ action: 'evolve', by: 'ana', at: '2026-11-03T09:45:00Z', labelsAdded: ['agent::evolve'], labelsRemoved: [], closed: false }],
      labelChanges: [{ by: 'luis', at: '2026-11-03T09:50:00Z', added: ['priority::high'], removed: [] }],
    });
    vi.spyOn(agentApi, 'listRuns').mockResolvedValue([harvesterRun, evolverRun, { ...harvesterRun, _id: 'r2', agentType: 'line-health' }]);
    vi.spyOn(agentApi, 'listEnrolledProducts').mockResolvedValue([{ _id: 'p1', name: 'Shop A' }]);
    vi.spyOn(agentApi, 'listLines').mockResolvedValue([LINE]);
    vi.spyOn(agentApi, 'knowledgeThreads').mockResolvedValue([]);
    document.body.innerHTML = '';
  });

  it('home: what waits for a person, the four agents with their numbers, the issues and the work', async () => {
    const { w, errors } = await montar(AgentsHomePage, '/agents');
    // what waits: the harvest and the fix, not the rest
    expect(w.findAll('.espera__fila').map((f) => f.text())).toEqual([
      expect.stringContaining('Offer CSV export of orders'),
      expect.stringContaining('Update broke Shop A'),
    ]);
    expect(w.findAll('.tarjeta')).toHaveLength(4);
    // the loop says how many wait on each arrow, and pointing at a card lights up its arrow
    expect(w.findAll('.flecha__espera').map((e) => e.text())).toEqual([expect.stringContaining('1'), expect.stringContaining('1')]);
    await w.findAll('.tarjeta')[0].trigger('mouseenter');
    expect(w.findAll('.flecha--viva')).toHaveLength(1);
    expect(w.find('.tarjeta--viva').exists()).toBe(true);
    // each card at a glance: what waits for you (the Harvester's harvest), and how much it did; the rest is on its page
    const harvester = w.findAll('.tarjeta')[0];
    expect(harvester.find('.resumen__espera--si').text()).toBe('1 te esperan');
    expect(harvester.find('.resumen__linea').text()).toBe('1 revisados');
    expect(w.findAll('.tarjeta')[3].find('.resumen__espera').text()).toBe('Nada te espera');
    // the issues, without the closed one by default
    expect(filas(w)).toHaveLength(5);
    // the runs of the four agents (not the old one's)
    expect(w.findAll('.awt__tabla tbody tr')).toHaveLength(2);
    expect(errors).toEqual([]);
  });

  it('a row opens its issue wherever it is clicked; the git host is an icon of its own', async () => {
    const { w } = await montar(AgentsHomePage, '/agents');
    const fila = filas(w)[0];
    expect(fila.find('a.titulo').exists()).toBe(false);
    expect(fila.find('a.ir').attributes('href')).toBe('https://git/line/-/issues/12');
    await fila.find('.titulo').trigger('click');
    await flushPromises();
    expect(agentApi.getIssue).toHaveBeenCalledWith({ kind: 'line', id: 'L1', number: 12 });
  });

  it('an issue with a merge request open links to it in LINEA, without opening the panel', async () => {
    const { w } = await montar(AgentsHomePage, '/agents');
    const fila = filas(w).find((f) => f.text().includes('Dark mode'));
    const mr = fila.find('a.mr');
    expect(mr.text()).toContain('!21');
    expect(mr.attributes('href')).toBe('/lines/L1?tab=mrs&mr=21');
    expect(filas(w).filter((f) => f.find('a.mr').exists())).toHaveLength(1);
  });

  it('the issues filter by "waiting for you", and can show the closed ones', async () => {
    const { w } = await montar(AgentsHomePage, '/agents');
    const toggles = w.findAll('.ist__filtros input[type="checkbox"]');
    await toggles[0].setValue(true);
    expect(filas(w).map((f) => f.text())).toEqual([expect.stringContaining('Offer CSV export'), expect.stringContaining('Update broke Shop A')]);
    await toggles[0].setValue(false);
    await toggles[1].setValue(true);
    expect(filas(w)).toHaveLength(6);
  });

  it('an issue opens in its panel: what to do, the conversation, and the agents\' work, which opens the run on top', async () => {
    const { w, errors } = await montar(AgentsHomePage, '/agents');
    await filas(w)[0].trigger('click');
    await flushPromises();

    expect(agentApi.getIssue).toHaveBeenCalledWith({ kind: 'line', id: 'L1', number: 12 });
    // what to do, with the buttons to do it
    const botones = [...panel('isd').querySelectorAll('.isd__botones .accion')].map((b) => b.textContent.trim());
    expect(botones).toEqual(['Incorporarlo a la línea', 'No es para la línea', 'Cerrar la issue']);
    expect(panel('isd').textContent).toContain('Looks useful.');
    // the agents' work and what people did from LINEA, among the comments
    expect(panel('isd').querySelectorAll('.suceso--run')).toHaveLength(1);
    const sucesos = [...panel('isd').querySelectorAll('.suceso:not(.suceso--run)')].map((e) => e.textContent);
    expect(sucesos).toEqual([expect.stringContaining('+agent::evolve'), expect.stringContaining('+priority::high')]);
    expect(sucesos[1]).toContain('luis');

    // the changes proposed on it, read here: the merge request the Harvester read, file by file
    panel('isd').querySelectorAll('.pestana')[2].click();
    await flushPromises();
    // the file's name first, its folder after it, and the whole path on hover
    const fichero = panel('isd').querySelector('.propuestos .fichero');
    expect(fichero.querySelector('.fichero__nombre').textContent).toBe('export.js');
    expect(fichero.querySelector('.fichero__dir').textContent).toBe('src');
    expect(fichero.getAttribute('title')).toBe('src/export.js');
    expect(panel('isd').querySelector('.propuestos .cambios__diff').textContent).toContain('toCsv');

    panel('isd').querySelectorAll('.pestana')[1].click();
    await flushPromises();
    const piezas = panel('isd').querySelectorAll('.pieza');
    expect(piezas).toHaveLength(1);
    piezas[0].click();
    await flushPromises();
    expect(panel('agd').textContent).toContain('Any shop could use it.');
    expect(errors).toEqual([]);
  });

  it('an issue named in the address opens in its panel (the links of the home of LINEA)', async () => {
    const { errors } = await montar(AgentsHomePage, `/agents?issue=${encodeURIComponent('line:L1#12')}`);
    await flushPromises();
    expect(agentApi.getIssue).toHaveBeenCalledWith({ kind: 'line', id: 'L1', number: 12 });
    expect(panel('isd')).not.toBeNull();
    expect(errors).toEqual([]);
  });

  it('a person acts on the issue from its panel: through the service, and the list is read again', async () => {
    vi.spyOn(agentApi, 'actOnIssue').mockResolvedValue({ issue: {}, woke: 'spl-evolver' });
    const { w, errors } = await montar(AgentsHomePage, '/agents');
    await filas(w)[0].trigger('click');
    await flushPromises();

    panel('isd').querySelector('.accion--approve').click();
    await flushPromises();
    expect(agentApi.actOnIssue).toHaveBeenCalledWith({ kind: 'line', id: 'L1', number: 12, lineId: 'L1', action: 'approve', body: undefined });
    expect(agentApi.listIssues).toHaveBeenLastCalledWith({ lineId: null, fresh: true });
    expect(panel('isd').querySelector('.isd__aviso').textContent).toContain('SPL evolver');

    // closing asks twice, and takes what was written with it
    const texto = panel('isd').querySelector('.responder__texto');
    texto.value = 'Not now';
    texto.dispatchEvent(new Event('input'));
    panel('isd').querySelector('.accion--close').click();
    await flushPromises();
    expect(agentApi.actOnIssue).toHaveBeenCalledTimes(1);
    panel('isd').querySelector('.accion--close').click();
    await flushPromises();
    expect(agentApi.actOnIssue).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'close', body: 'Not now' }));
    expect(errors).toEqual([]);
  });

  it('an agent\'s page: only its issues and its work, and its work opens the change it wrote file by file', async () => {
    const { w, errors } = await montar(AgentPage, '/agents/spl-evolver');
    // the harvest it was handed and the one it opened the merge request for
    expect(filas(w).map((f) => f.text())).toEqual([expect.stringContaining('Accepted one'), expect.stringContaining('Dark mode')]);
    expect(w.findAll('.awt__tabla tbody tr')).toHaveLength(1);
    expect(w.find('.awt__tabla').text()).toContain('!21');

    await w.find('.awt__tabla tbody tr').trigger('click');
    await flushPromises();
    expect(panel('agd').textContent).toContain('!21 Dark mode');
    panel('agd').querySelectorAll('.pestana')[1].click();
    await flushPromises();
    expect(panel('agd').querySelector('.fila--del').textContent).toContain('light');
    expect(panel('agd').querySelector('.fila--add').textContent).toContain('dark');
    expect(errors).toEqual([]);
  });

  it('looks now at what it works on when asked', async () => {
    const scan = vi.spyOn(agentApi, 'scan').mockResolvedValue({ started: [{ runId: 'r9' }], skipped: [], fixes: [] });
    const { w } = await montar(AgentPage, '/agents/product-updater');
    await w.find('.agente__acciones button').trigger('click');
    await flushPromises();
    expect(scan).toHaveBeenCalledWith({ agent: 'product-updater', lineId: null });
  });

  it('an unknown agent', async () => {
    const { w } = await montar(AgentPage, '/agents/nope');
    expect(w.find('.agente__error').exists()).toBe(true);
    expect(w.find('.ficha').exists()).toBe(false);
  });
});
