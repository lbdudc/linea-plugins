import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Memory capture — the substance Workstream 2 adds. `captureDecision` /
 * `captureRunOutcome` must name the files / change type / resolution shape (not just a
 * title), and `captureDisposition` must turn an operator's triage into a line-scoped
 * lesson. Exercised with a fake repository (embeddings disabled), so no DB, embedding
 * service or Anthropic API is required.
 */

const added = [];

vi.mock('typedi', () => {
  const store = new Map();
  return { Container: { get: (k) => store.get(k), set: (k, v) => store.set(k, v) } };
});

vi.mock('../../agents/memory/EmbeddingService.js', () => {
  class EmbeddingService { enabled = false; model = 'test'; async embed() { return null; } }
  return { default: EmbeddingService, cosineSimilarity: () => 0 };
});

vi.mock('../../agents/models/AgentMemoryRepository.js', () => {
  class AgentMemoryRepository {
    async add(doc) { const saved = { ...doc, _id: `m${added.length + 1}` }; added.push(saved); return saved; }
  }
  return { default: AgentMemoryRepository };
});

vi.mock('../../agents/core/llm.js', () => ({ complete: async () => ({ text: 'YES' }) }));

const { Container } = await import('typedi');
const EmbeddingService = (await import('../../agents/memory/EmbeddingService.js')).default;
const AgentMemoryRepository = (await import('../../agents/models/AgentMemoryRepository.js')).default;
Container.set(EmbeddingService, new EmbeddingService());
Container.set(AgentMemoryRepository, new AgentMemoryRepository());

const MemoryService = (await import('../../agents/memory/MemoryService.js')).default;
const memory = Container.get(MemoryService);

beforeEach(() => { added.length = 0; });

describe('captureDecision', () => {
  it('names the conflicting files and resolution shape for a sync merge_resolution', async () => {
    await memory.captureDecision({
      run: { agentType: 'sync', scope: { lineId: 'L', productId: 'P' }, _id: 'r1' },
      proposal: {
        kind: 'merge_resolution',
        body: {
          title: 'Resolve bigbang → main (update)',
          fileEdits: [
            { path: 'src/App.js', confidence: 'manual' },
            { path: 'src/routes.js', confidence: 'ai' },
          ],
        },
      },
      decision: 'approved',
      writeMode: 'run',
    });

    expect(added).toHaveLength(1);
    const { content, scope, kind } = added[0];
    expect(kind).toBe('decision');
    expect(scope).toEqual({ lineId: 'L', productId: 'P' });
    expect(content).toContain('App.js');
    expect(content).toContain('routes.js');
    expect(content).toContain('verbatim'); // the 'manual' edit was taken from one side
    expect(content).toContain('accepted');
  });
});

describe('captureRunOutcome', () => {
  it('names the committed files and stage for a sync resolution', async () => {
    await memory.captureRunOutcome({
      run: {
        agentType: 'sync',
        scope: { lineId: 'L', productId: 'P' },
        _id: 'r3',
        result: { resolutionCommitted: true, filesCommitted: ['src/App.js', 'src/api.js'], branch: 'bigbang', stage: 'update' },
      },
      writeMode: 'run',
    });

    const { content, kind } = added[0];
    expect(kind).toBe('fact');
    expect(content).toContain('App.js');
    expect(content).toContain('api.js');
    expect(content).toContain('update');
  });

  it('says what each of the four agents did', async () => {
    const outcome = async (run) => {
      added.length = 0;
      await memory.captureRunOutcome({ run: { scope: { lineId: 'L', productId: 'P' }, _id: 'r', ...run }, writeMode: 'run' });
      return added[0].content;
    };
    expect(await outcome({ agentType: 'harvester', input: { mrNumber: 7, mrTitle: 'CSV export' }, result: { verdict: 'feature', issue: { number: 12, title: 'Offer CSV export' } } }))
      .toBe('Harvester judged !7 "CSV export" a feature for the line and opened issue #12 "Offer CSV export".');
    expect(await outcome({ agentType: 'product-updater', result: { mergeRequest: 9, clean: ['A'], broken: [{ product: 'B', outcome: 'conflicts' }] } }))
      .toBe('Product updater took line change !9 to the products: 1 updated cleanly, broke: B (conflicts).');
    expect(await outcome({ agentType: 'spl-evolver', result: { issue: { number: 4, title: 'Dark mode' }, mergeRequest: { number: 21 } } }))
      .toBe('SPL evolver opened !21 for #4 "Dark mode".');
  });
});

