import { defineAsyncComponent } from 'vue'
import messages from './agents/i18n/index.js'
import { setClient } from './agents/api/http.js'
import { setRouter } from './agents/router/index.js'
import { startNavBadge } from './agents/navBadge.js'

// The agents' pages, as pages of LINEA: under the Agents tab, in LINEA's layout, with LINEA's session. Their names are the ones the pages
// navigate by.
const PAGES = [
  { path: '', name: 'agentes', component: () => import('./agents/pages/AgentsHomePage.vue') },
  // (before ':agent', which would take it)
  { path: 'configuration', name: 'agentes-config', component: () => import('./agents/pages/AgentsConfigPage.vue') },
  { path: ':agent', name: 'agente', component: () => import('./agents/pages/AgentPage.vue') },
]

export default {
  register(ui) {
    setClient(ui.api)
    setRouter(ui.router)
    // their words join LINEA's; where both say something, LINEA's stays
    ui.addI18n(messages, { keepExisting: true })
    ui.addNav({ id: 'agents', icon: 'pi-sparkles', label: { en: 'Agents', es: 'Agentes', gl: 'Axentes' }, to: '/agents', activeFor: ['/agents'] })
    // how many issues wait for the person, beside the tab
    startNavBadge(ui, 'agents')
    // on LINEA's home: what waits for the person (a LINEA without the slot shows nothing of it)
    ui.addSlot('dashboard.widgets', defineAsyncComponent(() => import('./agents/components/agents/AgentsWaitingWidget.vue')), { id: 'agents:waiting', order: 10 })
    // the frame is loaded when a page opens (it needs the router, which is given just above)
    ui.addPages({ path: '/agents', shell: () => import('./agents/layouts/AgentsShell.vue'), children: PAGES })
  },
}
