import { api } from './http.js';

/**
 * The agents' API (the service's `/api/agents`), through LINEA as the person: the four agents, what they did, the issues they work on,
 * each line's settings, and the chat about a piece of their work. People steer the agents in the issues; what they do on one from here
 * (approve, comment...) is written on the issue, through LINEA.
 */
export default {
  async listAgents() {
    return (await api.get('/agents')).data;
  },

  async listLines() {
    return (await api.get('/agents/lines')).data;
  },

  async listEnrolledProducts() {
    return (await api.get('/agents/products/enrolled')).data;
  },

  // an agent looks now at what it works on (of one line, or all) and starts what is due: `{ started, skipped, fixes }`
  async scan({ agent, lineId } = {}) {
    return (await api.post('/agents/scan', { agent, ...(lineId && { lineId }) })).data;
  },

  // the issues of the lines and products, each with where it stands in the agents' flow:
  // `{ issues: [{ where: { kind, id, name, line }, number, title, stage, openedBy, handler, webUrl, ... }], unreadable }`
  // (kept a while by the service: an older listing comes marked `stale` while it is read again; `fresh` waits for the new one)
  async listIssues({ lineId, fresh } = {}) {
    return (await api.get('/agents/issues', { params: { ...(lineId && { lineId }), ...(fresh && { fresh: 1 }) } })).data;
  },

  // a person acts on an issue: `action` approve | reject | evolve | comment | close; `{ issue, woke }` (the agent that looks now)
  async actOnIssue({ kind, id, number, lineId, action, body }) {
    return (await api.post(`/agents/issues/${kind}/${id}/${number}/act`, { lineId, action, ...(body && { body }) })).data;
  },

  // an evolver reviews now and suggests improvements as issues (the line, its products, or one): `{ started }`
  async review({ agent, lineId, productId }) {
    return (await api.post('/agents/review', { agent, lineId, ...(productId && { productId }) })).data;
  },

  // how a line's agents work, and when each looked last and looks next:
  // `{ auto, minutes, evolverIssues, review, schedulerOn, agents: { [agent]: { lastLookAt, nextLookAt } } }`
  async getSettings(lineId) {
    return (await api.get('/agents/settings', { params: { lineId } })).data;
  },

  async saveSettings(lineId, changes) {
    return (await api.put('/agents/settings', { lineId, ...changes })).data;
  },

  // the profiles lines follow, and whether the person may change them: `{ profiles: [{ id, name, ..., lines }], canManage }`
  async listProfiles() {
    return (await api.get('/agents/profiles')).data;
  },

  // an admin's: a new profile, a change to one, its removal (its lines follow the default one again)
  async createProfile(data) {
    return (await api.post('/agents/profiles', data)).data;
  },

  async updateProfile(id, changes) {
    return (await api.put(`/agents/profiles/${id}`, changes)).data;
  },

  async deleteProfile(id) {
    return (await api.delete(`/agents/profiles/${id}`)).data;
  },

  // the models a line can choose for its agents: `{ default, models: [{ id, label, provider, available }] }`
  async getModels() {
    return (await api.get('/agents/models')).data;
  },

  // one short call to a model, to see that the service can use it: `{ ok, ms, reply }` or `{ ok: false, error, needs? }`
  async testModel(model, lineId) {
    return (await api.post('/agents/models/test', { model, ...(lineId && { lineId }) })).data;
  },

  // each agent's model, instructions and memory on the line, and on a product when given:
  // `{ agents: { [agent]: { line: { model, instructions, memoryRead, memoryWrite } | null, product?: ... | null } } }`
  async getSetup(lineId, productId) {
    return (await api.get('/agents/setup', { params: { lineId, ...(productId && { productId }) } })).data;
  },

  // saves an agent's set-up on the line or a product (`reset`: the product takes the line's again)
  async saveSetup({ lineId, productId, agentType, ...changes }) {
    return (await api.put('/agents/setup', { lineId, agentType, ...(productId && { productId }), ...changes })).data;
  },

  // one issue in full: `{ issue, comments: [{ author, agent, body, createdAt }], runs }`
  async getIssue({ kind, id, number }) {
    return (await api.get(`/agents/issues/${kind}/${id}/${number}`)).data;
  },

  async listRuns({ lineId, productId } = {}) {
    const params = {};
    if (lineId) params.lineId = lineId;
    if (productId) params.productId = productId;
    return (await api.get('/agents/runs', { params })).data;
  },

  async getRun(id) {
    return (await api.get(`/agents/runs/${id}`)).data;
  },

  async cancel(id) {
    return (await api.post(`/agents/runs/${id}/cancel`)).data;
  },

  // with `runId`, a chat about that run: its own thread, and the agent can read the run
  async knowledgeAsk({ lineId, threadId, content, runId }) {
    return (await api.post('/agents/knowledge/message', { lineId, threadId, content, ...(runId && { runId }) })).data;
  },

  async knowledgeThreads({ lineId, runId }) {
    return (await api.get('/agents/knowledge/threads', { params: { lineId, ...(runId && { runId }) } })).data;
  },

  async knowledgeMessages(threadId) {
    return (await api.get(`/agents/knowledge/threads/${threadId}/messages`)).data;
  },
};
