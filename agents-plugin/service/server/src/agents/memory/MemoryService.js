import { Container } from 'typedi';
import AgentMemoryRepository from '../models/AgentMemoryRepository.js';
import EmbeddingService, { cosineSimilarity } from './EmbeddingService.js';
import { complete } from '../core/llm.js';
import { forRun } from '../core/usage.js';

// How many memories are injected into a run's system prompt. Kept small to stay
// within the token budget — RAG picks the *most relevant* ones, not just recent.
const MEMORY_LIMIT = 10;
// Top-K relevant memories retrieved per run when embeddings are available.
// Kept small so we don't stuff N kB of past decisions into every prompt.
const RAG_K = 4;
// Recency-ordered candidate pool that cosine ranking scores against. A few
// hundred comfortably covers a scope's history while keeping in-Node scoring cheap.
const CANDIDATE_POOL = 300;
// Minimum cosine similarity for a memory to be injected into a run's prompt.
// Below this, a memory is more noise than signal — better to inject fewer, highly
// relevant memories than to pad the prompt with loosely related ones. The UI recall
// preview is NOT thresholded (it shows weak matches with their score so operators
// can see what the store holds).
const MIN_SCORE = 0.5;

const KIND_LABEL = { decision: 'Decision', fact: 'Outcome', lesson: 'Lesson' };

const format = (m) => {
  const date = m.createdAt.toISOString().slice(0, 10);
  const label = KIND_LABEL[m.kind] ?? m.kind;
  return `[${date}] ${label}: ${m.content}`;
};

export default class MemoryService {
  repo = Container.get(AgentMemoryRepository);
  embeddings = Container.get(EmbeddingService);

  // Embed a memory's content best-effort. Returns embedding fields to spread into
  // a write, or {} when embeddings are unavailable.
  #embedFields = async (content) => {
    if (!this.embeddings.enabled) return {};
    const embedding = await this.embeddings.embed(content, 'document');
    return embedding ? { embedding, embeddingModel: this.embeddings.model } : {};
  };

  // Resolve where (and whether) a run's memory should be written, given the
  // configured write mode (see AgentConfig.memoryWrite). Returns the scope to
  // persist at, or null to skip the write entirely.
  #resolveWriteTarget = (run, writeMode) => {
    const lineId = run.scope?.lineId;
    if (!lineId) return null;
    const productId = run.scope?.productId ?? null;
    switch (writeMode) {
      case 'off':
        return null;
      case 'line':
        return { lineId, productId: null };
      case 'product':
        // No product on a line-level run → nowhere to write a product memory.
        return productId ? { lineId, productId } : null;
      case 'run':
      case 'auto':
      default:
        return { lineId, productId };
    }
  };

  // 'auto' write gate: a cheap LLM yes/no on whether an outcome is worth keeping.
  // Best-effort — on any failure we default to saving (never lose a memory to a
  // flaky gate, and never fail a run because of it).
  #shouldRecord = async (content) => {
    try {
      const { text } = await complete({
        system:
          'You decide whether a one-line agent outcome is worth remembering for ' +
          'future runs. Reply with only YES or NO. Answer NO for routine, no-op or ' +
          'trivial outcomes; YES for outcomes carrying a lesson, a notable decision, ' +
          'or a non-trivial result.',
        messages: [{ role: 'user', content }],
        maxTokens: 5,
      });
      return !/\bno\b/i.test(text);
    } catch {
      return true;
    }
  };

  // Base filenames from a list of file edits, capped. A recalled memory wants the
  // files that mattered, not full paths — `App.js, routes.js +2 more` reads better
  // and embeds more discriminatingly than a wall of `src/...` paths.
  #fileBasenames = (edits, max = 4) => {
    const names = (edits ?? []).map((e) => (e?.path ?? '').split('/').pop()).filter(Boolean);
    const shown = names.slice(0, max).join(', ');
    return names.length > max ? `${shown} +${names.length - max} more` : shown;
  };

  // A substantive one-liner describing what a proposal actually does — names the
  // files, change type and resolution shape so a recalled memory carries real
  // signal, not just the proposal title.
  #describeProposal = (proposal) => {
    const body = proposal.body ?? {};
    if (proposal.kind === 'merge_resolution') {
      const edits = body.fileEdits ?? [];
      const files = this.#fileBasenames(edits);
      // 'manual'/'exact' edits take a whole branch side verbatim; 'ai' edits are reconciled.
      const verbatim = edits.filter((e) => e.confidence === 'manual' || e.confidence === 'exact').length;
      const shape = edits.length
        ? ` (${edits.length} file(s)${verbatim ? `, ${verbatim} taken verbatim from one side` : ''})`
        : '';
      return `Sync resolution "${body.title ?? 'merge conflict'}"${files ? ` touching ${files}` : ''}${shape}`;
    }
    if (proposal.kind === 'git_comment') {
      return `Sync advisory "${body.title ?? 'resolution plan'}"`;
    }
    return `Proposal "${body.title ?? proposal.kind}" (${proposal.kind})`;
  };

  // Called after a human (or auto) decision on a proposal. Fire-and-forget safe.
  captureDecision = async ({ run, proposal, decision, writeMode = 'run' }) => {
    try {
      const target = this.#resolveWriteTarget(run, writeMode);
      if (!target) return;

      const decisionLabel = decision === 'approved' ? 'accepted' : decision === 'auto' ? 'auto-accepted' : 'rejected';
      const content = `${this.#describeProposal(proposal)} — ${decisionLabel}.`;

      if (writeMode === 'auto' && !(await forRun(run._id, () => this.#shouldRecord(content)))) return;

      await this.repo.add({
        scope: target,
        agentType: run.agentType,
        kind: 'decision',
        content,
        sourceRunId: run._id,
        ...(await this.#embedFields(content)),
      });
    } catch {
      // Memory capture is best-effort — never fail a run because of it.
    }
  };

  // Called when a run reaches 'done'. Captures a lightweight outcome fact.
  captureRunOutcome = async ({ run, writeMode = 'run' }) => {
    try {
      const target = this.#resolveWriteTarget(run, writeMode);
      if (!target || !run.result) return;

      const result = run.result;
      let content;

      if (run.agentType === 'sync') {
        if (result.resolutionCommitted) {
          const files = this.#fileBasenames((result.filesCommitted ?? []).map((p) => ({ path: p })));
          const stage = result.stage ? ` (${result.stage} stage)` : '';
          content =
            `Sync resolution${stage} committed ${result.filesCommitted?.length ?? 0} file(s) to branch ${result.branch ?? 'source'}` +
            `${files ? `: ${files}` : ''}.`;
        } else if (result.commentPosted) {
          content = `Sync advisory comment posted on MR. Diagnosis: ${result.diagnosis?.title ?? 'conflict'}.`;
        } else {
          content = `Sync run completed with status: ${result.status ?? 'done'}.`;
        }
      } else if (run.agentType === 'harvester') {
        const mr = run.input?.mrNumber ? `!${run.input.mrNumber} "${run.input.mrTitle ?? ''}"` : 'a merge request';
        content = result.issue
          ? `Harvester judged ${mr} a ${result.verdict} for the line and opened issue #${result.issue.number} "${result.issue.title ?? ''}".`
          : `Harvester judged ${mr} ${result.verdict ?? 'not for the line'}: no issue opened.`;
      } else if (run.agentType === 'product-updater') {
        const broken = (result.broken ?? []).map((b) => `${b.product} (${b.outcome})`);
        content = `Product updater took line change !${result.mergeRequest ?? run.input?.mrNumber} to the products: ${result.clean?.length ?? 0} updated cleanly`
          + `${broken.length ? `, broke: ${broken.join(', ')}` : ''}.`;
      } else if (run.agentType === 'spl-evolver' || run.agentType === 'product-evolver') {
        const issue = result.issue ? `#${result.issue.number} "${result.issue.title ?? ''}"` : 'an issue';
        content = result.mergeRequest
          ? `${run.agentType === 'spl-evolver' ? 'SPL' : 'Product'} evolver opened !${result.mergeRequest.number} for ${issue}.`
          : `${run.agentType === 'spl-evolver' ? 'SPL' : 'Product'} evolver planned ${issue}: ${result.plan?.steps?.length ?? 0} step(s). ${result.plan?.summary ?? ''}`.trim();
      } else {
        return; // Other agents don't produce meaningful outcome facts yet.
      }

      if (writeMode === 'auto' && !(await forRun(run._id, () => this.#shouldRecord(content)))) return;

      await this.repo.add({
        scope: target,
        agentType: run.agentType,
        kind: 'fact',
        content,
        sourceRunId: run._id,
        ...(await this.#embedFields(content)),
      });
    } catch {
      // Best-effort.
    }
  };

  // Load memories formatted as strings ready for LLM system-prompt injection.
  // Recency-only — the fallback when no query/embeddings are available.
  loadForScope = async ({ lineId, productId, agentType, readScope = 'product_line' }) => {
    if (!lineId) return [];
    const memories = await this.repo.findForRun({ lineId, productId, agentType, limit: MEMORY_LIMIT, readScope });
    return memories.map(format);
  };

  // Semantic retrieval: the top-K memories most relevant to `queryText`,
  // formatted for prompt injection. Falls back to recency when embeddings are
  // unavailable or the query can't be embedded — zero regression vs. loadForScope.
  // `readScope === 'none'` makes the agent stateless (no recall at all).
  retrieveRelevant = async ({ lineId, productId, agentType, queryText, k = RAG_K, readScope = 'product_line' }) => {
    if (!lineId || readScope === 'none') return [];
    if (!this.embeddings.enabled || !queryText?.trim()) {
      return this.loadForScope({ lineId, productId, agentType, readScope });
    }
    const queryVec = await this.embeddings.embed(queryText, 'query');
    if (!queryVec) return this.loadForScope({ lineId, productId, agentType, readScope });

    const ranked = await this.#rank({ lineId, productId, agentType, queryVec, k, minScore: MIN_SCORE, readScope });
    if (!ranked.length) return this.loadForScope({ lineId, productId, agentType, readScope });
    return ranked.map(({ memory }) => format(memory));
  };

  // Score the candidate pool against a query vector and return the top-K.
  // `minScore` drops low-relevance matches.
  #rank = async ({ lineId, productId, agentType, queryVec, k, minScore = 0, readScope = 'product_line' }) => {
    const candidates = await this.repo.findCandidates({
      lineId,
      productId,
      agentType,
      limit: CANDIDATE_POOL,
      readScope,
    });
    return candidates
      .filter((m) => m.embedding?.length)
      .map((memory) => ({ memory, score: cosineSimilarity(queryVec, memory.embedding) }))
      .filter(({ score }) => score >= minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  };
}

Container.set(MemoryService, new MemoryService());
