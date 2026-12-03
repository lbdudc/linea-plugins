import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * An evolver, step by step, with LINEA and the model faked: it plans an issue and posts the plan in it; once approved, it writes the
 * change on a branch and opens the merge request that closes the issue.
 */

const calls = { comments: [], labels: [], commits: [], mrs: [], branches: [], issues: [] };
let answer = null;
// where the line keeps its model (an older line keeps it as UVL under src/platform)
let modelPath;

vi.mock('../../agents/core/AgentRegistry.js', () => ({ registerAgent: () => {} }));
vi.mock('../../agents/tools/git.js', () => ({
  lineAccess: async () => ({ lineProjectId: 99 }),
  productAccess: async () => ({ product: { _id: 'p1', repo: { id: 55 }, spec: { basicData: { name: 'Shop A' } } } }),
  branches: { default: 'main' },
}));
vi.mock('../../agents/tools/lineModel.js', () => ({ readLineModel: async () => ({ type: 'UVL', content: 'features\n  Shop', ...(modelPath && { path: modelPath }) }) }));
vi.mock('../../agents/tools/splContext.js', () => ({ normalizeFeatureSelection: () => ['Shop'] }));
vi.mock('../../linea/featureModelFormat.js', () => ({ FEATURE_MODEL_PATH: 'model.json', toLineaFeatureModel: async ({ uvl }) => `converted(${uvl})` }));
vi.mock('../../linea/featureModel.js', () => ({ normalizeUvl: ({ uvl }) => uvl }));
vi.mock('../../linea/repo.js', () => ({
  listFiles: async () => ['src/a.js', 'src/b.js'],
  readFile: async ({ path }) => (path === 'src/a.js' ? 'old a' : null),
  createBranch: async (args) => { calls.branches.push(args.branch); },
  isBranchAlreadyExistsError: () => false,
  commit: async (args) => { calls.commits.push(args); },
}));
vi.mock('../../linea/issues.js', () => ({
  getIssue: async () => ({ number: 4, title: 'Dark mode', description: 'Add a dark mode', labels: ['agent::evolve'], webUrl: 'https://git/l/-/issues/4' }),
  listIssueComments: async () => [{ body: '<!-- linea:spl-evolver kind=plan run=r0 -->\n### Plan\nAdd a toggle', createdAt: '2026-11-03T10:00:00Z' }],
  addIssueComment: async (args) => { calls.comments.push(args); },
  updateIssue: async (args) => { calls.labels.push(args.changes.labels); },
  createMergeRequest: async (args) => { calls.mrs.push(args); return { number: 21, title: args.title, webUrl: 'https://git/l/-/merge_requests/21' }; },
  listIssues: async () => [{ number: 2, title: 'Use a logger' }],
  createIssue: async (args) => { calls.issues.push(args); return { number: 30 + calls.issues.length, title: args.title, webUrl: 'w' }; },
}));

const { splEvolver, productEvolver } = await import('../../agents/definitions/evolverAgents.js');

// runs the steps like the runner does; the model's loop answers with `answer` through the final tool
async function run(definition, { mode, scope = { lineId: 'L1' }, input = {} }) {
  const outputs = {};
  const steps = [];
  let result;
  const ctx = {
    ...scope,
    userId: 'u1',
    input: { ...(mode === 'review' ? {} : { issueNumber: 4 }), mode, ...input },
    run: { _id: 'run1', steps },
    getStepOutput: (name) => outputs[name],
    runToolLoop: async ({ tools, executeTool }) => {
      await executeTool('read_file', { path: 'src/a.js' });
      const final = tools.at(-1).name;
      await executeTool(final, answer);
      return { text: '' };
    },
  };
  for (const step of definition.steps) {
    steps.push({ name: step.name });
    const outcome = await step.run(ctx);
    outputs[step.name] = outcome.output;
    if (outcome.result !== undefined) result = outcome.result;
  }
  return { outputs, result };
}

describe('the evolvers', () => {
  beforeEach(() => {
    modelPath = undefined;
    for (const k of Object.keys(calls)) calls[k] = [];
  });

  it('plans the issue and posts the plan there, marked as theirs', async () => {
    answer = { summary: 'A theme switch.', steps: ['Add DarkMode to the model', 'Style it in src/a.js'], questions: ['Default to dark?'] };
    await run(splEvolver, { mode: 'plan' });
    expect(calls.comments).toHaveLength(1);
    expect(calls.comments[0]).toMatchObject({ kind: 'line', id: 'L1', number: 4 });
    expect(calls.comments[0].body).toMatch(/^<!-- linea:spl-evolver kind=plan run=run1 -->/);
    expect(calls.comments[0].body).toContain('1. Add DarkMode to the model');
    expect(calls.comments[0].body).toContain('Default to dark?');
    expect(calls.labels[0]).toEqual(['agent::evolve', 'agent::spl-evolver', 'plan::proposed']);
    expect(calls.mrs).toEqual([]);
  });

  it('does the approved plan: one commit on its own branch, a merge request that closes the issue', async () => {
    answer = { summary: 'Adds dark mode.', edits: [{ path: 'src/a.js', action: 'update', content: 'new a' }, { path: 'src/c.js', action: 'create', content: 'c' }], newModelUvl: 'features\n  Shop\n    DarkMode' };
    const { outputs, result } = await run(splEvolver, { mode: 'implement' });

    expect(outputs['read-issue'].approvedPlan).toContain('Add a toggle');
    expect(outputs.think.edits).toEqual([
      { path: 'src/a.js', action: 'update', oldContent: 'old a', newContent: 'new a' },
      { path: 'src/c.js', action: 'create', oldContent: '', newContent: 'c' },
    ]);
    expect(calls.branches[0]).toMatch(/^agents\/issue-4-/);
    expect(calls.commits[0].actions).toEqual([
      { action: 'update', path: 'src/a.js', content: 'new a' },
      { action: 'create', path: 'src/c.js', content: 'c' },
      { action: 'update', path: 'model.json', content: 'converted(features\n  Shop\n    DarkMode)' },
    ]);
    expect(calls.mrs[0]).toMatchObject({ kind: 'line', id: 'L1', title: 'Dark mode', targetBranch: 'main' });
    expect(calls.mrs[0].description).toMatch(/^Closes #4/);
    expect(calls.comments[0].body).toContain('!21');
    expect(calls.labels.at(-1)).toContain('plan::in-review');
    expect(result.mergeRequest.number).toBe(21);
  });

  it('an older line: the model goes back to its own UVL file, as UVL', async () => {
    modelPath = 'src/platform/model.uvl';
    const uvl = 'features\n  Shop\n    Percentage';
    answer = { summary: 'x', edits: [{ path: 'src/a.js', action: 'update', content: 'new a' }], newModelUvl: uvl };
    await run(splEvolver, { mode: 'implement' });
    expect(calls.commits[0].actions.at(-1)).toEqual({ action: 'update', path: 'src/platform/model.uvl', content: uvl });
  });

  it('reviews the line and opens its suggestions as issues waiting on a person, not the ones already open', async () => {
    answer = { suggestions: [
      { title: 'Validate the operands', description: 'Check for NaN in CalculatorService.', why: 'NaN reaches the page.', effort: 'small' },
      { title: 'use a logger', description: 'x', why: 'y' },
      { title: 'Add tests for divide', description: 'x', why: 'y' },
      { title: 'One too many', description: 'x', why: 'y' },
    ] };
    const { outputs, result } = await run(splEvolver, { mode: 'review', input: { maxSuggestions: 3, focus: 'robustness' } });

    expect(outputs['read-issue'].openIssues).toEqual(['Use a logger']);
    // at most three, and not the one an open issue already has
    expect(calls.issues.map((i) => i.title)).toEqual(['Validate the operands', 'Add tests for divide']);
    expect(calls.issues[0]).toMatchObject({ kind: 'line', id: 'L1', labels: ['agent::spl-evolver', 'evolver::suggestion'] });
    expect(calls.issues[0].description).toMatch(/^<!-- linea:spl-evolver kind=suggestion run=run1 -->/);
    expect(calls.issues[0].description).toContain('`agent::evolve`');
    expect(result.suggestions.map((s) => s.number)).toEqual([31, 32]);
    expect(calls.comments).toEqual([]);
  });

  it('the Product evolver works on the product, and never touches the line\'s model', async () => {
    answer = { summary: 'x', edits: [{ path: 'src/a.js', action: 'update', content: 'new a' }], newModelUvl: 'ignored' };
    await run(productEvolver, { mode: 'implement', scope: { lineId: 'L1', productId: 'p1' } });
    expect(calls.commits[0]).toMatchObject({ id: 55 });
    expect(calls.commits[0].actions).toHaveLength(1);
    expect(calls.mrs[0]).toMatchObject({ kind: 'product', id: 'p1' });
  });
});
