import { runAs } from '../../linea/actingUser.js';
import LineSettingsRepository from '../models/LineSettingsRepository.js';
import { writeIn } from '../definitions/words.js';
import { Container } from 'typedi';
import AgentRun from '../models/AgentRun.js';
import AgentRunRepository from '../models/AgentRunRepository.js';
import ApprovalGate from './ApprovalGate.js';
import { getAgent } from './AgentRegistry.js';
import { emitRun, emitStep, emitProposal } from './events.js';
import MemoryService from '../memory/MemoryService.js';
import AgentConfigRepository from '../models/AgentConfigRepository.js';
import { properties } from '../../model/connectors/properties.js';
import { runDurableToolLoop } from './toolLoop.js';
import { createRunQueue } from './runQueue.js';
import { withTimeout } from './timeout.js';
import { forRun } from './usage.js';
import { withModel } from './llm.js';
import { configAgentOf } from '../models/AgentConfig.js';
import { allowedModel, profileInstructions } from '../models/profiles.js';

const STEP_TIMEOUTS = () => {
  const t = properties.ai?.stepTimeouts ?? {};
  return {
    llm: t.llm ?? 120000,
    git: t.git ?? 30000,
    deterministic: t.deterministic ?? 10000,
    // A product regeneration runs the full generate pipeline (download line +
    // product, run the engine, open + merge merge requests) — minutes, not seconds.
    regen: t.regen ?? 600000,
    // Per-turn budget for durable tool-loop steps. A multi-turn investigation is timed
    // turn by turn (not under the single `llm` budget), so a long but healthy loop is
    // not killed for taking many cheap turns.
    llmTurn: t.llmTurn ?? 90000,
    approval: 0, // approval steps are human-gated, never timed out
  };
};

const TERMINAL = ['done', 'failed', 'cancelled'];

/**
 * The orchestrator. An in-process queue advances each run step by step, persists
 * after every step (our hand-rolled checkpoint), streams the timeline over
 * Socket.IO, and pauses at approval gates. Resume re-enters at the saved cursor —
 * so a run survives a server restart (see `recover`).
 *
 * Runs are processed one at a time, which keeps writes to a single AgentRun doc
 * race-free. If throughput ever demands it, swap the in-memory queue for BullMQ
 * behind this same interface.
 */
export default class AgentRunner {
  agentRunRepository = Container.get(AgentRunRepository);
  approvalGate = Container.get(ApprovalGate);
  memoryService = Container.get(MemoryService);
  agentConfigRepository = Container.get(AgentConfigRepository);

  // Bounded-concurrency run queue (see core/runQueue.js). Distinct runs are independent
  // Mongo docs, so advancing several at once is safe; the queue guarantees the *same*
  // run is never advanced twice concurrently and that parent wakes are never lost. Set
  // ai.maxConcurrentRuns to 1 to reproduce the old strictly-serial behaviour.
  #runQueue = createRunQueue({
    advance: (runId) => this.#advance(runId),
    maxConcurrency: () => properties.ai?.maxConcurrentRuns ?? 3,
  });

  // Serializes the sync dedup check-then-create below per productId. A plain
  // read-then-write there is a TOCTOU race: two triggers (e.g. a webhook and a
  // manual retry click) landing within the same DB round-trip can both see no
  // active run and both create one — the exact "two independent sync runs for
  // one conflict" bug that check was added to prevent. Single-process only
  // (matches the queue's own single-Node-instance assumption above).
  #syncEnqueueChains = new Map();

  // ---- public API -------------------------------------------------------

  enqueueNew = async ({ agentType, scope = {}, input = {}, trigger, userId, parentRunId }) => {
    const def = getAgent(agentType);
    if (!def) throw new Error(`Unknown agent type: ${agentType}`);

    // Per-scope customization: refuse disabled agents (manual callers get the
    // error; auto-triggers catch and skip) and fill blank inputs from presets.
    const config = await this.#resolveConfig(agentType, scope);
    if (config.enabled === false) {
      throw new Error(`Agent "${agentType}" is disabled for this scope`);
    }
    const mergedInput = { ...(config.defaultInput ?? {}), ...input };

    const createRun = async () => {
      const run = new AgentRun({
        agentType,
        scope,
        input: mergedInput,
        trigger: trigger ?? { kind: 'manual' },
        createdBy: userId,
        parentRunId,
        status: 'queued',
      });
      await run.save();
      emitRun(run);

      this.#enqueue(String(run._id));
      return run;
    };

    // Every sync-launching path — the auto-enqueue off a conflicted regen, the
    // manual "Diagnose sync"/"Retry resolver" buttons, the dashboard's "needs
    // attention" list — ends up here, and none of them reliably know about each
    // other (client-side guards only check a locally-cached, eventually-consistent
    // run list). Reuse the already-active run for the same product instead of
    // piling up a second one that has nothing to reconcile the first with — this
    // was producing two independent sync runs for one conflict, only one of which
    // any given view would show, silently burying the other's pending decision.
    if (agentType === 'sync' && scope.productId) {
      const key = String(scope.productId);
      // Chain onto any check-then-create already in flight for this product so
      // concurrent callers serialize instead of racing the same read-then-write.
      const prior = this.#syncEnqueueChains.get(key) ?? Promise.resolve();
      const chained = prior.catch(() => {}).then(async () => {
        const existing = await this.agentRunRepository.findActiveRun({
          agentType: 'sync', scopeField: 'productId', scopeValue: scope.productId,
        });
        return existing ?? createRun();
      });
      this.#syncEnqueueChains.set(key, chained);
      try {
        return await chained;
      } finally {
        if (this.#syncEnqueueChains.get(key) === chained) this.#syncEnqueueChains.delete(key);
      }
    }

    return createRun();
  };

  // Resume a run that was paused at an approval gate (proposal already decided).
  resume = async (runId) => {
    const run = await this.agentRunRepository.findById(runId);
    if (!run || run.status !== 'awaiting_approval') return run;
    run.status = 'queued';
    await run.save();
    emitRun(run);
    this.#enqueue(String(run._id));
    return run;
  };

  cancel = async (runId) => {
    const run = await this.agentRunRepository.findById(runId);
    if (!run || TERMINAL.includes(run.status)) return run;
    run.status = 'cancelled';
    await run.save();
    emitRun(run);
    this.#notifyParent(run);
    return run;
  };

  /**
   * Hard-delete a run and its children. Only terminal runs (done / failed /
   * cancelled) may be deleted — refuse while something is still executing.
   */
  deleteRun = async (runId) => {
    const run = await this.agentRunRepository.findById(runId);
    if (!run) return { deleted: false, reason: 'not_found' };
    if (!TERMINAL.includes(run.status)) {
      throw new Error(`Cannot delete a ${run.status} run — cancel it first.`);
    }
    const children = await this.agentRunRepository.findByParentRunId(run._id);
    for (const child of children) {
      if (child) await this.agentRunRepository.deleteById(child._id);
    }
    await this.agentRunRepository.deleteById(run._id);
    return { deleted: true, id: String(run._id) };
  };

  // Record a person's decision on a pending proposal (made in the issue), then resume (approve) or cancel (reject) the run. The
  // single place proposal decisions are written. `meta`, when given, is kept on the proposal as `body.decisionMeta`.
  decideProposal = async ({ runId, proposalId, decision, meta, userId }) => {
    if (!['approved', 'rejected'].includes(decision)) {
      throw new Error(`Invalid decision: ${decision}`);
    }
    const run = await this.agentRunRepository.findById(runId);
    if (!run) throw new Error('Run not found');
    if (run.status !== 'awaiting_approval') {
      throw new Error('Run is not awaiting approval');
    }

    const proposal = proposalId
      ? run.proposals.id(proposalId)
      : run.proposals.find((p) => !p.decision);
    if (!proposal) throw new Error('Proposal not found');

    proposal.decision = decision;
    proposal.decidedBy = userId;
    proposal.decidedAt = new Date();
    if (meta && typeof meta === 'object') {
      proposal.body = { ...(proposal.body ?? {}), decisionMeta: meta };
    }
    run.markModified('proposals');
    await run.save();

    const config = await this.#resolveConfig(run.agentType, run.scope ?? {});
    void withModel(config.model, () => this.memoryService.captureDecision({ run, proposal, decision, writeMode: config.memoryWrite }));

    return decision === 'approved' ? await this.resume(runId) : await this.cancel(runId);
  };

  // Boot recovery: re-enqueue anything left mid-flight by a crash/restart.
  recover = async () => {
    const stuck = await this.agentRunRepository.findResumable();
    for (const run of stuck) {
      run.status = 'queued';
      await run.save();
      this.#enqueue(String(run._id));
    }
    if (stuck.length) console.log(`[agents] recovered ${stuck.length} run(s)`);
  };

  // ---- queue worker -----------------------------------------------------

  #enqueue(runId) {
    this.#runQueue.enqueue(runId);
  }

  // When a child run reaches a terminal state, wake its parent batch so it can
  // process the next item. (No-op for ordinary runs.)
  #notifyParent(run) {
    if (run.parentRunId) this.#enqueue(String(run.parentRunId));
  }

  // Effective per-scope config for an agent. Best-effort: on any failure return
  // permissive defaults so a config lookup never blocks a run.
  async #resolveConfig(agentType, scope = {}) {
    let config;
    try {
      config = await this.agentConfigRepository.resolveEffective({
        lineId: scope.lineId ? String(scope.lineId) : null,
        productId: scope.productId ? String(scope.productId) : null,
        // the conflict resolver ('sync') is the Product updater's, and is set up as it
        agentType: configAgentOf(agentType),
      });
    } catch {
      config = { enabled: true, instructions: '', model: null, defaultInput: {}, memoryRead: 'product_line', memoryWrite: 'run', triggers: {} };
    }
    const settings = Container.get(LineSettingsRepository);
    const lineId = scope.lineId ? String(scope.lineId) : null;
    // what the model writes for people is in the line's language (its settings), as the rest of what the agents write
    const lang = lineId ? await settings.languageOf(lineId) : 'en';
    // the line's profile (models/AgentProfile.js): what it tells the agents, and the models it allows
    const profile = lineId ? await settings.profileFor(lineId) : null;
    // the model: the agent's here (product, then line), else the line's (or its profile's), else the server's (core/models.js); and
    // only one the profile allows
    const model = allowedModel(config.model || (lineId ? await settings.modelOf(lineId) : null) || null, profile) || null;
    // what it is told: the profile's (to every agent, then to this one), then the line's and the product's (AgentConfig), then the language
    const told = [profileInstructions(profile, configAgentOf(agentType)), config.instructions].map((x) => x?.trim()).filter(Boolean).join('\n\n');
    return { ...config, model, instructions: `${told}${writeIn(lang)}`.trim() };
  }

  // A natural-language description of the run, embedded as the query vector for
  // semantic memory recall. Combines the agent's purpose (title + description) with
  // every string input on the run, so the query carries both domain context and the
  // run's specifics — richer text yields a more discriminating query embedding than
  // a bare list of input values.
  #memoryQuery(run) {
    const def = getAgent(run.agentType);
    const inputText = Object.values(run.input ?? {})
      .filter((v) => typeof v === 'string' && v.trim())
      .join(' ');
    return [def?.title, def?.description, inputText]
      .filter(Boolean)
      .join(' ')
      .slice(0, 600);
  }

  // Everything a run does to LINEA it does as the person who created it (see linea/actingUser.js).
  async #advance(runId) {
    const run = await this.agentRunRepository.findById(runId);
    return runAs(run?.createdBy, () => this.#advanceRun(runId));
  }

  async #advanceRun(runId) {
    let run = await this.agentRunRepository.findById(runId);
    if (!run || TERMINAL.includes(run.status)) return;

    const def = getAgent(run.agentType);
    if (!def) {
      run.status = 'failed';
      run.error = `Unknown agent type: ${run.agentType}`;
      await run.save();
      emitRun(run);
      return;
    }

    run.status = 'running';
    await run.save();
    emitRun(run);

    const lineId = run.scope?.lineId ? String(run.scope.lineId) : null;
    const productId = run.scope?.productId ? String(run.scope.productId) : null;

    // Resolve per-scope customization once per advancement (instructions injected
    // into every LLM step via ctx.config).
    const config = await this.#resolveConfig(run.agentType, run.scope ?? {});

    // Pre-load memories once per advancement so all LLM steps in this run share
    // them. Semantic recall ranks by relevance to this run; falls back to recency
    // when no embeddings provider is configured.
    let runMemories = [];
    try {
      runMemories = await this.memoryService.retrieveRelevant({
        lineId,
        productId,
        agentType: run.agentType,
        queryText: this.#memoryQuery(run),
        readScope: config.memoryRead,
      });
    } catch { /* best-effort — never block a run for memory load failures */ }

    for (let i = run.cursor; i < def.steps.length; i++) {
      const stepDef = def.steps[i];

      // A concurrent cancel() saves its own fresh copy of the run mid-loop; this
      // in-memory `run` doesn't see it. Without this check, the next `run.save()`
      // below would blindly overwrite the DB's 'cancelled' status back to
      // 'running'/'done', letting a cancelled run keep executing steps — including
      // irreversible ones like merge-branch.
      if (await this.agentRunRepository.isCancelled(run._id)) return;

      // Resume-friendly: if a crash/restart left an in-flight entry for this step that
      // carries a durable tool-loop checkpoint, reuse it so the loop continues from its
      // saved conversation instead of starting over (and the timeline shows no duplicate).
      const last = run.steps[run.steps.length - 1];
      let stepDoc;
      if (last && last.name === stepDef.name && last.status === 'running' && last.loop) {
        stepDoc = last;
      } else {
        run.steps.push({
          name: stepDef.name,
          kind: stepDef.kind ?? 'deterministic',
          status: 'running',
          startedAt: new Date(),
        });
        stepDoc = run.steps[run.steps.length - 1];
      }
      await run.save();
      emitStep(run, stepDoc);

      let outcome;
      try {
        const timeouts = STEP_TIMEOUTS();
        // Tool-loop steps (`toolLoop: true`) drive a durable multi-turn loop that times
        // each turn itself via STEP_TIMEOUTS().llmTurn — so the whole-step timeout is
        // disabled for them; otherwise a long-but-healthy investigation would be killed.
        // Per-step override wins over kind default: use it for steps whose duration
        // is a function of scope size (deploy loops over N products, for example).
        const timeoutMs = stepDef.toolLoop
          ? 0
          : (stepDef.timeoutMs ?? timeouts[stepDef.kind ?? 'deterministic'] ?? 0);
        outcome = (await withTimeout(
          // (what the step spends on the model counts for this run: core/usage.js)
          forRun(run._id, () => withModel(config.model, () => stepDef.run(this.#buildContext(run, runMemories, config, stepDoc)))),
          timeoutMs,
          stepDef.name
        )) ?? {};
      } catch (err) {
        stepDoc.status = 'failed';
        stepDoc.endedAt = new Date();
        stepDoc.durationMs = stepDoc.startedAt ? stepDoc.endedAt - stepDoc.startedAt : null;
        stepDoc.error = err?.message ?? String(err);
        run.status = 'failed';
        run.error = err?.message ?? String(err);
        run.markModified('steps');
        await run.save();
        emitStep(run, stepDoc);
        emitRun(run);
        this.#notifyParent(run);
        return;
      }

      // Re-check after the (possibly long) step call: a cancel() that landed while
      // the step was in flight must not be clobbered by the writes below.
      if (await this.agentRunRepository.isCancelled(run._id)) return;

      stepDoc.status = 'done';
      stepDoc.endedAt = new Date();
      stepDoc.durationMs = stepDoc.startedAt ? stepDoc.endedAt - stepDoc.startedAt : null;
      stepDoc.outputSummary = outcome.output ?? null;

      // A step can spawn a child run and wait for it: pause as 'awaiting_child'
      // WITHOUT advancing the cursor, so this same step re-runs when the child
      // reaches a terminal state (the runner re-enqueues this parent then).
      if (outcome.awaitChild) {
        run.status = 'awaiting_child';
        run.markModified('steps');
        await run.save();
        emitStep(run, stepDoc);
        emitRun(run);
        return;
      }

      // A step can pause waiting for an external async process (e.g. a CI pipeline)
      // WITHOUT advancing the cursor. A poller re-enqueues this run when the process finishes,
      // at which point this same step re-runs and checks the external state.
      if (outcome.awaitExternal) {
        run.status = 'awaiting_external';
        run.markModified('steps');
        await run.save();
        emitStep(run, stepDoc);
        emitRun(run);
        return;
      }

      run.cursor = i + 1;

      // A step may set the run's final result.
      if (outcome.result !== undefined) {
        run.result = outcome.result;
        run.markModified('result');
      }

      // A step that proposes a write goes through the approval gate.
      if (outcome.proposal) {
        const { outcome: gate, reason } = await this.approvalGate.decide({ run, proposal: outcome.proposal });
        run.proposals.push({
          ...outcome.proposal,
          stepName: stepDef.name,
          decision: gate === 'auto' ? 'auto' : undefined,
          // Record why a human is being asked, so the Inbox can explain the pause.
          pauseReason: gate === 'require' ? reason : undefined,
        });
        const proposalDoc = run.proposals[run.proposals.length - 1];

        if (gate === 'require') {
          run.status = 'awaiting_approval';
          run.markModified('steps');
          run.markModified('proposals');
          await run.save();
          emitStep(run, stepDoc);
          emitProposal(run, proposalDoc);
          emitRun(run);
          return; // pause here until a human decides
        }

        if (gate === 'auto') {
          void withModel(config.model, () => this.memoryService.captureDecision({ run, proposal: proposalDoc, decision: 'auto', writeMode: config.memoryWrite }));
        }
        run.markModified('proposals');
        await run.save();
        emitStep(run, stepDoc);
        emitProposal(run, proposalDoc);
        continue;
      }

      run.markModified('steps');
      await run.save();
      emitStep(run, stepDoc);
    }

    run.status = 'done';
    await run.save();
    emitRun(run);
    void withModel(config.model, () => this.memoryService.captureRunOutcome({ run, writeMode: config.memoryWrite }));
    this.#notifyParent(run);
  }

  // Durable multi-turn tool loop. Delegates to the injectable `runDurableToolLoop`
  // helper, wiring the checkpoint to `run.save()` and the stream to `emitStep`. The
  // loop's conversation, turn cursor and transcript live on `stepDoc.loop`, persisted
  // after every turn — so it survives a restart and each turn is timed independently.
  async #runDurableToolLoop({ run, stepDoc, system, messages, tools, executeTool, maxTurns, maxTokens, memories, instructions }) {
    if (!stepDoc) throw new Error('runToolLoop is only available inside an agent step');
    return runDurableToolLoop({
      stepDoc,
      checkpoint: () => {
        run.markModified('steps');
        return run.save();
      },
      emit: () => emitStep(run, stepDoc),
      turnTimeout: STEP_TIMEOUTS().llmTurn,
      system,
      messages,
      tools,
      executeTool,
      maxTurns,
      maxTokens,
      memories,
      instructions,
    });
  }

  // The execution context handed to each step. State that must survive a pause
  // lives in the persisted run (read prior outputs via getStepOutput), never in
  // closure memory — a resumed run may run in a fresh process.
  #buildContext(run, memories = [], config = {}, stepDoc = null) {
    return {
      run,
      lineId: run.scope?.lineId ? String(run.scope.lineId) : null,
      productId: run.scope?.productId ? String(run.scope.productId) : null,
      userId: run.createdBy ? String(run.createdBy) : null,
      input: run.input ?? {},
      memories,
      // Recall memories against a step-specific query. Run-level `memories` are
      // pre-loaded once from the run input — too coarse for a step whose key signal
      // (e.g. the conflicting files) only emerges mid-run. This lets a step ask
      // "how were *these files* handled before", respecting the same memoryRead
      // config. Best-effort: returns [] on any failure, never blocks a step.
      recall: async (queryText, { k } = {}) => {
        try {
          if (!queryText?.trim()) return [];
          return await this.memoryService.retrieveRelevant({
            lineId: run.scope?.lineId ? String(run.scope.lineId) : null,
            productId: run.scope?.productId ? String(run.scope.productId) : null,
            agentType: run.agentType,
            queryText,
            ...(k ? { k } : {}),
            readScope: config.memoryRead,
          });
        } catch {
          return [];
        }
      },
      // Durable multi-turn tool loop. Checkpoints the conversation into the current
      // step after every turn, times each turn via STEP_TIMEOUTS().llmTurn, streams a
      // transcript to the timeline, and resumes from the saved convo after a restart.
      // Steps that call this MUST declare `toolLoop: true` so the runner disables the
      // whole-step timeout. Memories/instructions default to the run's resolved values.
      runToolLoop: ({ system, messages, tools, executeTool, maxTurns = 8, maxTokens }) =>
        this.#runDurableToolLoop({
          run,
          stepDoc,
          system,
          messages,
          tools,
          executeTool,
          maxTurns,
          maxTokens,
          memories,
          instructions: config.instructions ?? '',
        }),
      // Per-scope customization for this agent (see AgentConfig). `instructions`
      // is surfaced directly for convenience at LLM call sites.
      config,
      instructions: config.instructions ?? '',
      getStepOutput: (name) => {
        for (let i = run.steps.length - 1; i >= 0; i--) {
          const s = run.steps[i];
          if (s.name === name && s.status === 'done') return s.outputSummary;
        }
        return null;
      },
      getProposals: () => run.proposals,
      // Spawn a child run linked back to this run, for agents that fan out work into awaited sub-runs.
      spawnChild: ({ agentType, scope, input }) =>
        this.enqueueNew({
          agentType,
          scope,
          input,
          userId: run.createdBy ? String(run.createdBy) : null,
          trigger: { kind: 'parent_run', payload: { parentRunId: String(run._id) } },
          parentRunId: run._id,
        }),
      // Re-enqueue this run after an awaiting_external pause (poller callback).
      // Sets status back to queued so #advance continues from the same step.
      resumeFromExternal: async () => {
        const fresh = await this.agentRunRepository.findById(String(run._id));
        if (!fresh || fresh.status !== 'awaiting_external') return;
        fresh.status = 'queued';
        await fresh.save();
        emitRun(fresh);
        this.#enqueue(String(fresh._id));
      },
    };
  }
}

Container.set(AgentRunner, new AgentRunner());
