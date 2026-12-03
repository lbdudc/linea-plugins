/**
 * The four agents, as the pages show them. Two carry changes between the line (the SPL) and its products; two look after one of them
 * on its own. Each works on issues through LINEA, and a person decides in each issue. Their words are in the i18n files, under
 * `labels.agent_<key>_*`.
 */
export const AGENTS = [
  { id: 'harvester', key: 'harvester', icon: 'pi pi-arrow-left', from: 'product', to: 'spl' },
  { id: 'product-updater', key: 'product_updater', icon: 'pi pi-arrow-right', from: 'spl', to: 'product' },
  { id: 'spl-evolver', key: 'spl_evolver', icon: 'pi pi-replay', from: 'spl', to: 'spl' },
  { id: 'product-evolver', key: 'product_evolver', icon: 'pi pi-sync', from: 'product', to: 'product' },
];

export const agentById = (id) => AGENTS.find((a) => a.id === id) ?? null;

// the run type each agent's runs have in the service
export const RUN_TYPE = { harvester: 'harvester', 'product-updater': 'product-updater', 'spl-evolver': 'spl-evolver', 'product-evolver': 'product-evolver' };
