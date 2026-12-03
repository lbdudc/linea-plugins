import { Container } from 'typedi';
import AgentRunner from '../core/AgentRunner.js';
import { listAgents } from '../core/AgentRegistry.js';
import AgentRunRepository from '../models/AgentRunRepository.js';
import KnowledgeService from '../knowledge/KnowledgeService.js';
import { forgetIssues, issueDetail, listAllIssues } from '../issues/agentIssues.js';
import { ACTIONS, actOnIssue } from '../issues/issueActions.js';
import { lookNow, reviewNow } from '../triggers/scheduler.js';
import { lineUsage, lineUsageByAgent } from '../core/usage.js';
import LineSettingsRepository from '../models/LineSettingsRepository.js';
import { AGENT_IDS, EFFORTS, REVIEW_AREAS, nextLookAt } from '../models/LineSettings.js';
import { asyncHandler } from '../../rest/common/asyncHandler.js';
import { publicCatalogue } from '../core/models.js';
import { tryModel } from '../core/tryModel.js';
import { saveSetup, setupOf } from '../models/agentSetup.js';
import { createProfile, deleteProfile, listProfiles, updateProfile } from '../models/profiles.js';

/**
 * REST surface of the agents: the four agents (Harvester, Product updater, SPL evolver, Product evolver), what they did, the issues
 * they work on, and the chat about a piece of their work. People steer the agents in the issues: what they do here on an issue (approve,
 * reject, comment...) is written on the issue itself, through LINEA, as they would have done it there.
 */

// the agents a person can start; the conflict resolver ('sync') is the Product updater's, started by it
export const AGENT_TYPES = ['harvester', 'product-updater', 'spl-evolver', 'product-evolver'];
const RUN_TYPES = [...AGENT_TYPES, 'sync'];

export default class AgentController {
  runner = Container.get(AgentRunner);
  agentRunRepository = Container.get(AgentRunRepository);
  knowledgeService = Container.get(KnowledgeService);

  listAgents = asyncHandler(async (req, res) => {
    res.status(200).send(listAgents().filter((a) => AGENT_TYPES.includes(a.type)));
  });

  // Body: { agentType, scope, input }: one piece of work of one agent, by hand
  createRun = asyncHandler(async (req, res) => {
    const { agentType, scope, input } = req.body;
    if (!AGENT_TYPES.includes(agentType)) {
      res.status(400).send({ error: 'errors.bad_request' });
      return;
    }
    const run = await this.runner.enqueueNew({ agentType, scope: scope ?? {}, input: input ?? {}, trigger: { kind: 'manual' }, userId: req.userId });
    res.status(201).send(run);
  });

  // Body: { agent, lineId? }: the agent looks now at what it works on (merged merge requests, issues, fixes) and starts what is due
  scan = asyncHandler(async (req, res) => {
    const { agent, lineId } = req.body ?? {};
    if (!AGENT_IDS.includes(agent)) {
      res.status(400).send({ error: 'errors.bad_request' });
      return;
    }
    res.status(200).send(await lookNow(agent, { userId: req.userId, lineId: lineId ? String(lineId) : undefined, trigger: 'manual' }));
  });

  // Body: { agent, lineId, productId? }: an evolver reviews the line (or its products, or one) now and suggests improvements as issues
  review = asyncHandler(async (req, res) => {
    const { agent, lineId, productId } = req.body ?? {};
    if (!['spl-evolver', 'product-evolver'].includes(agent) || !lineId) {
      res.status(400).send({ error: 'errors.bad_request' });
      return;
    }
    res.status(200).send(await reviewNow(agent, { userId: req.userId, lineId: String(lineId), productId: productId ? String(productId) : undefined }));
  });

  // ?lineId=: how the line's agents work, and when each looked last and looks next
  getSettings = asyncHandler(async (req, res) => {
    const lineId = String(req.query.lineId);
    res.status(200).send(await this.#withLooks(lineId, await Container.get(LineSettingsRepository).get(lineId)));
  });

  // Body: { lineId, auto?, minutes?, evolverIssues?, review?, language?, model?, budget?, profileId?, reset?: [group] }
  putSettings = asyncHandler(async (req, res) => {
    const { lineId, ...changes } = req.body ?? {};
    try {
      res.status(200).send(await this.#withLooks(String(lineId), await Container.get(LineSettingsRepository).save(String(lineId), changes, req.username)));
    } catch (error) {
      if (error.status !== 400) throw error;
      res.status(400).send({ error: 'errors.bad_request' });
    }
  });

  // the profiles lines follow, and whether the person may change them: { profiles: [...], canManage }
  getProfiles = asyncHandler(async (req, res) => {
    res.status(200).send({ profiles: await listProfiles(), canManage: Boolean(req.isAdmin), reviewOptions: { areas: Object.keys(REVIEW_AREAS), efforts: EFFORTS } });
  });

  // an admin's: a new profile, a change to one, or its removal (its lines follow the default one again)
  postProfile = asyncHandler(async (req, res) => this.#profileAnswer(res, () => createProfile(req.body ?? {}, req.username), 201));
  putProfile = asyncHandler(async (req, res) => this.#profileAnswer(res, () => updateProfile(String(req.params.id), req.body ?? {}, req.username)));
  deleteProfile = asyncHandler(async (req, res) => this.#profileAnswer(res, async () => { await deleteProfile(String(req.params.id)); return { deleted: true }; }));

  #profileAnswer = async (res, fn, status = 200) => {
    try {
      res.status(status).send(await fn());
    } catch (error) {
      if (![400, 404].includes(error.status)) throw error;
      res.status(error.status).send({ error: error.message });
    }
  };

  // the models a line can choose for its agents (no keys, no addresses): { default, models: [{ id, label, provider, available }] }
  getModels = asyncHandler(async (req, res) => {
    res.status(200).send(publicCatalogue());
  });

  // Body: { model, lineId? }: one short call to the model, to see that the service can use it: { ok, ms, reply? , error? }
  testModel = asyncHandler(async (req, res) => {
    res.status(200).send(await tryModel(String(req.body?.model ?? ''), req.body?.lineId ? String(req.body.lineId) : null));
  });

  // ?lineId&productId?: each agent's model, instructions and memory, on the line and on the product
  getSetup = asyncHandler(async (req, res) => {
    const productId = req.query.productId ? String(req.query.productId) : null;
    res.status(200).send(await setupOf(String(req.query.lineId), productId));
  });

  // Body: { lineId, productId?, agentType, model?, instructions?, memoryRead?, memoryWrite?, reset? }
  putSetup = asyncHandler(async (req, res) => {
    try {
      res.status(200).send(await saveSetup({ ...req.body, lineId: String(req.body.lineId), productId: req.body.productId ? String(req.body.productId) : null, by: req.username }));
    } catch (error) {
      if (error.status !== 400) throw error;
      res.status(400).send({ error: 'errors.bad_request' });
    }
  });

  // (and what the line's agents spent this month, against its limit)
  #withLooks = async (lineId, settings) => ({
    usage: await (async () => {
      const [month, byAgent] = await Promise.all([lineUsage(lineId), lineUsageByAgent(lineId)]);
      const limit = Number(settings.budget?.monthlyTokens) || 0;
      return { month, byAgent, limit, over: limit > 0 && month.counted >= limit };
    })(),
    ...settings,
    schedulerOn: Boolean(process.env.BOT_USER) && (process.env.AGENTS_SCHEDULER ?? '').trim().toLowerCase() !== 'off',
    agents: Object.fromEntries(AGENT_IDS.map((a) => [a, { lastLookAt: settings.looks[a] ?? null, nextLookAt: nextLookAt(a, settings) }])),
    // what the review can look at, and the sizes of change (for the settings' form)
    reviewOptions: { areas: Object.keys(REVIEW_AREAS), efforts: EFFORTS },
  });

  // ?lineId=: the issues of the lines and products the person sees, each with where it stands in the agents' flow
  listIssues = asyncHandler(async (req, res) => {
    const { lineId, fresh } = req.query;
    res.status(200).send(await listAllIssues({ lineId: lineId ? String(lineId) : null, userId: req.userId, fresh: fresh === '1' || fresh === 'true' }));
  });

  // how many issues wait for the person, on every line they see (the count beside the Agents tab)
  waitingCount = asyncHandler(async (req, res) => {
    const { issues } = await listAllIssues({ lineId: null, userId: req.userId });
    res.status(200).send({ count: issues.filter((i) => i.stage === 'waiting').length });
  });

  // /issues/:kind/:id/:number: one issue, its conversation and what the agents did on it
  getIssue = asyncHandler(async (req, res) => {
    const { kind, id, number } = req.params;
    if (!['line', 'product'].includes(kind) || !Number(number)) {
      res.status(400).send({ error: 'errors.bad_request' });
      return;
    }
    res.status(200).send(await issueDetail({ kind, id, number: Number(number), userId: req.userId }));
  });

  // /issues/:kind/:id/:number/act. Body: { lineId, action, body? }: a person acts on an issue (see issues/issueActions.js), and the
  // agent that has it looks at once
  actOnIssue = asyncHandler(async (req, res) => {
    const { kind, id, number } = req.params;
    const { lineId, action, body } = req.body ?? {};
    if (!['line', 'product'].includes(kind) || !Number(number) || !ACTIONS.includes(action)) {
      res.status(400).send({ error: 'errors.bad_request' });
      return;
    }
    try {
      const { issue, agent } = await actOnIssue({ kind, id, number: Number(number), action, body, userId: req.userId, username: req.username });
      forgetIssues(req.userId);
      // the look is not awaited: the person sees their change at once, the agent's answer as it comes
      if (agent) lookNow(agent, { userId: req.userId, lineId: String(lineId), trigger: 'issue-action' }).catch(() => {});
      res.status(200).send({ issue, woke: agent });
    } catch (err) {
      if (!err?.status) throw err;
      res.status(err.status).send({ error: err.message });
    }
  });

  // ?lineId=&productId=: the agents' runs of a line or product, else the person's own
  listRuns = asyncHandler(async (req, res) => {
    const { lineId, productId } = req.query;
    const runs = lineId || productId
      ? await this.agentRunRepository.findByScope({ lineId, productId })
      : await this.agentRunRepository.findByCreatedBy(req.userId);
    res.status(200).send(runs.filter((r) => RUN_TYPES.includes(r.agentType)));
  });

  getRun = asyncHandler(async (req, res) => {
    const run = await this.agentRunRepository.findById(req.params.id);
    if (!run) {
      res.status(404).send({ error: 'errors.not_found' });
      return;
    }
    res.status(200).send(run);
  });

  cancel = asyncHandler(async (req, res) => {
    res.status(200).send(await this.runner.cancel(req.params.id));
  });

  deleteRun = asyncHandler(async (req, res) => {
    try {
      const result = await this.runner.deleteRun(req.params.id);
      if (!result.deleted) {
        res.status(404).send({ error: 'errors.not_found' });
        return;
      }
      res.status(200).send(result);
    } catch (err) {
      res.status(409).send({ error: err?.message ?? 'errors.bad_request' });
    }
  });

  // Knowledge chat. Body: { lineId, threadId?, content, runId? } — with runId, a chat about that run
  knowledgeMessage = asyncHandler(async (req, res) => {
    const { lineId, threadId, content, runId } = req.body;
    const result = await this.knowledgeService.ask({ lineId, userId: req.userId, threadId, content, runId });
    if (!result) {
      res.status(404).send({ error: 'errors.not_found' });
      return;
    }
    res.status(200).send(result);
  });

  knowledgeThreads = asyncHandler(async (req, res) => {
    res.status(200).send(await this.knowledgeService.listThreads({ lineId: req.query.lineId, userId: req.userId, runId: req.query.runId }));
  });

  knowledgeMessages = asyncHandler(async (req, res) => {
    res.status(200).send(await this.knowledgeService.getMessages({ threadId: req.params.id }));
  });
}

Container.set(AgentController, new AgentController());
