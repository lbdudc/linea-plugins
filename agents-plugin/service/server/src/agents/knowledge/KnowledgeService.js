import { Container } from 'typedi';
import { runToolLoop, withModel } from '../core/llm.js';
import { modelForScope } from '../core/modelChoice.js';
import { forLine, forRun } from '../core/usage.js';
import { scanProducts, loadFeatureModel } from '../tools/splContext.js';
import AgentThreadRepository from '../models/AgentThreadRepository.js';
import AgentRunRepository from '../models/AgentRunRepository.js';
import { runDigest } from './runDigest.js';

/**
 * Knowledge agent — conversational Q&A over one SPL, with persistent memory.
 *
 * Unlike the run-step agents, this is a multi-turn chat: each call loads the
 * thread history, runs Claude's tool loop over read-only deterministic getters,
 * and persists both sides so the conversation continues across requests.
 *
 * The tools are the deterministic core: Claude answers only from what they
 * return (product list/validity, the feature model), never from guesswork.
 */
const SYSTEM_PROMPT = `You are an assistant answering questions about a specific Software Product Line (SPL).
Use the provided tools to fetch facts before answering — never invent product or feature names; only use what the tools return.
Be concise and use markdown.`;

// asked from the panel of one run: a thread of its own, and that run is what the questions are about
const RUN_PROMPT = `The person is looking at one agent run (a harvest, a sync or another) and asks about it.
Call get_run first: it gives the run's steps, what it proposed file by file (before and after) and what was decided.
Explain what happened and why in plain words. You cannot change the run or its proposal from here; if they want changes, say so and suggest asking for them while the proposal awaits review, or launching a new run.`;

const RUN_TOOL = {
  name: 'get_run',
  description: 'Return the run being discussed: its steps, its proposals with the files before and after, and the decisions taken.',
  input_schema: { type: 'object', properties: {} },
};

const TOOLS = [
  {
    name: 'list_products',
    description: 'List the products in this SPL with their feature selection and validity status.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'get_feature_model',
    description: 'Return this SPL\'s feature model as text (UVL or XML).',
    input_schema: { type: 'object', properties: {} },
  },
];

export default class KnowledgeService {
  threadRepo = Container.get(AgentThreadRepository);
  runRepo = Container.get(AgentRunRepository);

  #executeTool = async (name, _input, { lineId, userId, run }) => {
    if (name === 'get_run' && run) return runDigest(run);
    if (name === 'list_products') {
      const scan = await scanProducts({ lineId, userId });
      return {
        summary: scan.summary,
        products: scan.verdicts.map((v) => ({
          name: v.name,
          version: v.version,
          status: v.status,
          features: v.features,
        })),
      };
    }
    if (name === 'get_feature_model') {
      const { modelStr, type } = await loadFeatureModel({ lineId, userId });
      return { type, model: modelStr };
    }
    return `Unknown tool: ${name}`;
  };

  ask = async ({ lineId, userId, threadId, content, runId }) => {
    const run = runId ? await this.runRepo.findById(runId) : null;
    if (runId && !run) return null;
    if (run?.scope?.lineId) lineId = String(run.scope.lineId);

    let thread = threadId ? await this.threadRepo.findThreadById(threadId) : null;
    if (!thread && run) thread = await this.threadRepo.findRunThread({ runId, userId });
    if (!thread) {
      thread = await this.threadRepo.createThread({
        agentType: 'knowledge',
        scope: { lineId, ...(run && { runId: run._id }) },
        userId,
        title: content.slice(0, 60),
      });
    }

    // Rebuild conversation memory from stored messages, then add the new question.
    const prior = await this.threadRepo.listMessages(thread._id);
    const history = prior.map((m) => ({
      role: m.role,
      content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
    }));
    history.push({ role: 'user', content });

    await this.threadRepo.addMessage({ threadId: thread._id, role: 'user', content });

    // (what it spends counts for the run it is about, else for the line: core/usage.js)
    const counted = (fn) => (run ? forRun(run._id, fn) : forLine(lineId, 'chat', fn));
    // with the model of the agent the run is of, or the line's (core/modelChoice.js)
    const model = await modelForScope(run?.agentType, run?.scope ?? { lineId });
    const { text } = await counted(() => withModel(model, () => runToolLoop({
      system: run ? `${SYSTEM_PROMPT}\n\n${RUN_PROMPT}` : SYSTEM_PROMPT,
      messages: history,
      tools: run ? [...TOOLS, RUN_TOOL] : TOOLS,
      executeTool: (n, i) => this.#executeTool(n, i, { lineId, userId, run }),
    })));

    await this.threadRepo.addMessage({ threadId: thread._id, role: 'assistant', content: text });
    await this.threadRepo.touchThread(thread._id);

    return { threadId: String(thread._id), reply: text };
  };

  listThreads = async ({ lineId, userId, runId }) =>
    this.threadRepo.listThreads({ agentType: 'knowledge', lineId, userId, runId });

  getMessages = async ({ threadId }) => this.threadRepo.listMessages(threadId);
}

Container.set(KnowledgeService, new KnowledgeService());
