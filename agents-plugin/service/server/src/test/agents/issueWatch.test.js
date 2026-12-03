import { describe, expect, it, vi } from 'vitest';

/**
 * The conversation on an issue (whose comments are the agents', what people said since) and what the watch does next with an issue
 * of an evolver and with a fix of the Product updater.
 */

vi.mock('typedi', () => ({ Container: { get: () => ({}), set: () => {} } }));
vi.mock('../../model/repositories/LineRepository.js', () => ({ default: class {} }));
vi.mock('../../model/repositories/ProductRepository.js', () => ({ default: class {} }));
vi.mock('../../agents/core/AgentRunner.js', () => ({ default: class {} }));
vi.mock('../../agents/models/AgentRun.js', () => ({ default: {} }));
vi.mock('../../agents/sync/SyncResolveService.js', () => ({ default: class {} }));
vi.mock('../../agents/tools/git.js', () => ({ branches: { default: 'main' } }));
vi.mock('../../agents/triggers/actors.js', () => ({ botUserId: async () => null }));
vi.mock('../../linea/issues.js', () => ({}));

const { agentMarker, feedbackSince, nextLabels, readMarker, conversationForPrompt } = await import('../../agents/issues/issueLoop.js');
const { isAsked, nextEvolverStep, nextFixStep } = await import('../../agents/triggers/issueWatch.js');

const at = (minutes) => new Date(Date.UTC(2026, 10, 3, 10, minutes)).toISOString();
const agentSays = (minutes, agent = 'spl-evolver') => ({ body: `${agentMarker(agent, { kind: 'plan', run: 'r1' })}\nThe plan`, createdAt: at(minutes) });
const personSays = (minutes, body = 'Use a flag instead') => ({ body, author: 'ana', createdAt: at(minutes) });

describe('the conversation on an issue', () => {
  it('tells the agents\' comments by their marker', () => {
    expect(readMarker(agentMarker('product-updater', { kind: 'fix', run: 'r9', version: 2 }))).toEqual({ agent: 'product-updater', data: { kind: 'fix', run: 'r9', version: '2' } });
    expect(readMarker('Plain comment')).toBeNull();
  });

  it('keeps what people said after the agent last spoke', () => {
    const comments = [personSays(1, 'before'), agentSays(2), personSays(3, 'after'), { body: '  ', createdAt: at(4) }];
    expect(feedbackSince(comments, 'spl-evolver').map((c) => c.body)).toEqual(['after']);
    expect(feedbackSince([personSays(1)], 'spl-evolver')).toHaveLength(1);
  });

  it('changes labels, a whole scope at once', () => {
    expect(nextLabels(['bug', 'plan::proposed', 'agent::spl-evolver'], { add: ['plan::in-review'], remove: ['plan::'] })).toEqual(['bug', 'agent::spl-evolver', 'plan::in-review']);
  });

  it('writes the issue for a prompt without the markers, saying who said what', () => {
    const text = conversationForPrompt({ issue: { number: 4, title: 'Dark mode', description: 'Please', labels: [] }, comments: [agentSays(1), personSays(2)] });
    expect(text).toContain('Agent (spl-evolver)');
    expect(text).toContain('Person (ana)');
    expect(text).not.toContain('<!--');
  });
});

describe('what an evolver does next with an issue', () => {
  const issue = (labels) => ({ number: 4, labels });
  const run = (mode, status, minutes = 0) => ({ input: { mode }, status, createdAt: at(minutes) });

  it('is asked by a person, or by an accepted harvest', () => {
    expect(isAsked(issue(['agent::evolve']))).toBe(true);
    expect(isAsked(issue(['harvest::accepted']))).toBe(true);
    expect(isAsked(issue(['bug']))).toBe(false);
    expect(isAsked(issue(['bug']), { all: true })).toBe(true);
    // an evolver's own suggestion waits on a person, even when the line has the evolvers take every issue
    expect(isAsked(issue(['agent::spl-evolver', 'evolver::suggestion']), { all: true })).toBe(false);
    expect(isAsked(issue(['evolver::suggestion', 'agent::evolve']))).toBe(true);
  });

  it('plans a new issue once', () => {
    expect(nextEvolverStep({ issue: issue(['agent::evolve']), comments: [], runs: [], type: 'spl-evolver' })).toBe('plan');
    expect(nextEvolverStep({ issue: issue(['agent::evolve']), comments: [], runs: [run('plan', 'running')], type: 'spl-evolver' })).toBeNull();
    expect(nextEvolverStep({ issue: issue(['agent::evolve']), comments: [], runs: [run('plan', 'failed'), run('plan', 'failed')], type: 'spl-evolver' })).toBeNull();
    // a person writing on the issue after the failures has it try again
    expect(nextEvolverStep({ issue: issue(['agent::evolve']), comments: [personSays(5, 'Try again')], runs: [run('plan', 'failed', 1), run('plan', 'failed', 2)], type: 'spl-evolver' })).toBe('plan');
    expect(nextEvolverStep({ issue: issue(['agent::evolve']), comments: [personSays(0, 'Old')], runs: [run('plan', 'failed', 1), run('plan', 'failed', 2)], type: 'spl-evolver' })).toBeNull();
  });

  it('plans again when a person answers the plan, not before', () => {
    const proposed = issue(['agent::evolve', 'plan::proposed']);
    expect(nextEvolverStep({ issue: proposed, comments: [agentSays(1)], runs: [run('plan', 'done', 0)], type: 'spl-evolver' })).toBeNull();
    expect(nextEvolverStep({ issue: proposed, comments: [agentSays(1), personSays(5)], runs: [run('plan', 'done', 0)], type: 'spl-evolver' })).toBe('plan');
    // the answer was already planned again
    expect(nextEvolverStep({ issue: proposed, comments: [agentSays(1), personSays(5)], runs: [run('plan', 'done', 0), run('plan', 'done', 6)], type: 'spl-evolver' })).toBeNull();
  });

  it('does it once approved, and stops once the merge request is open', () => {
    expect(nextEvolverStep({ issue: issue(['plan::approved']), comments: [], runs: [run('plan', 'done')], type: 'spl-evolver' })).toBe('implement');
    expect(nextEvolverStep({ issue: issue(['plan::approved']), comments: [], runs: [run('implement', 'done')], type: 'spl-evolver' })).toBeNull();
    expect(nextEvolverStep({ issue: issue(['plan::in-review']), comments: [], runs: [], type: 'spl-evolver' })).toBeNull();
  });
});

describe('what the Product updater does next with a fix', () => {
  const proposal = (over = {}) => ({ _id: 'p1', kind: 'merge_resolution', body: { versions: [] }, ...over });
  const fixRun = (over = {}) => ({ status: 'awaiting_approval', input: { issue: { number: 3, productId: 'p1' } }, proposals: [proposal()], ...over });
  const open = (labels = []) => ({ state: 'opened', labels });
  const posted = (over = {}) => fixRun({ input: { issue: { number: 3, productId: 'p1', postedVersion: '0' } }, ...over });

  it('posts the fix, and again when it changes', () => {
    expect(nextFixStep({ run: fixRun(), issue: open(), comments: [] })).toBe('post');
    expect(nextFixStep({ run: posted(), issue: open(), comments: [] })).toBeNull();
    expect(nextFixStep({ run: posted({ proposals: [proposal({ body: { versions: [{}] } })] }), issue: open(), comments: [] })).toBe('post');
  });

  it('applies it, changes it or drops it as the issue says', () => {
    expect(nextFixStep({ run: posted(), issue: open(['update::approved']), comments: [] })).toBe('approve');
    expect(nextFixStep({ run: posted(), issue: open(), comments: [agentSays(1, 'product-updater'), personSays(2)] })).toBe('refine');
    expect(nextFixStep({ run: posted(), issue: open(['update::rejected']), comments: [] })).toBe('reject');
    expect(nextFixStep({ run: posted(), issue: { state: 'closed', labels: [] }, comments: [] })).toBe('reject');
  });

  it('closes the issue out once applied, once', () => {
    const applied = { status: 'done', input: { issue: { number: 3 } }, proposals: [proposal({ decision: 'approved' })] };
    expect(nextFixStep({ run: applied, issue: open(), comments: [] })).toBe('close');
    expect(nextFixStep({ run: { ...applied, input: { issue: { number: 3, closedOut: true } } }, issue: open(), comments: [] })).toBeNull();
  });

  it('takes the plan for a person (when the resolver could not fix it alone) the same way', () => {
    const advice = proposal({ kind: 'git_comment', body: { markdown: 'Keep both lines', mrUrl: 'u' } });
    expect(nextFixStep({ run: fixRun({ proposals: [advice] }), issue: open(), comments: [] })).toBe('post');
    expect(nextFixStep({ run: posted({ proposals: [advice] }), issue: open(['update::approved']), comments: [] })).toBe('approve');
    const postedOnMr = { status: 'done', input: { issue: { number: 3 } }, proposals: [{ ...advice, decision: 'approved' }] };
    expect(nextFixStep({ run: postedOnMr, issue: open(), comments: [] })).toBe('close');
  });
});
