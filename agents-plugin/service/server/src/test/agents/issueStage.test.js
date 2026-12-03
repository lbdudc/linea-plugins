import { describe, expect, it } from 'vitest';
import { issueStage } from '../../agents/issues/issueStage.js';

const issue = (labels, state = 'opened') => ({ labels, state });

describe('where an issue stands in the agents\' flow', () => {
  it('a harvest waits for a person, and once accepted goes to the SPL evolver', () => {
    expect(issueStage(issue(['agent::harvester', 'harvest::proposed']), 'line')).toEqual({ openedBy: 'harvester', handler: 'harvester', stage: 'waiting' });
    expect(issueStage(issue(['agent::harvester', 'harvest::accepted']), 'line')).toEqual({ openedBy: 'harvester', handler: 'spl-evolver', stage: 'queued' });
    expect(issueStage(issue(['agent::harvester', 'harvest::accepted', 'agent::spl-evolver', 'plan::proposed']), 'line'))
      .toEqual({ openedBy: 'harvester', handler: 'spl-evolver', stage: 'waiting' });
  });

  it('an evolver: asked, plan waiting, approved and being written, merge request open', () => {
    expect(issueStage(issue(['agent::evolve']), 'product')).toMatchObject({ openedBy: null, handler: 'product-evolver', stage: 'queued' });
    expect(issueStage(issue(['agent::evolve', 'plan::proposed']), 'line')).toMatchObject({ handler: 'spl-evolver', stage: 'waiting' });
    expect(issueStage(issue(['plan::approved']), 'line')).toMatchObject({ handler: 'spl-evolver', stage: 'working' });
    expect(issueStage(issue(['plan::in-review']), 'product')).toMatchObject({ handler: 'product-evolver', stage: 'review' });
  });

  it('a broken product: being fixed, fix waiting, fixed', () => {
    expect(issueStage(issue(['agent::product-updater', 'update::broken']), 'product')).toEqual({ openedBy: 'product-updater', handler: 'product-updater', stage: 'working' });
    expect(issueStage(issue(['agent::product-updater', 'update::fix-proposed']), 'product')).toMatchObject({ stage: 'waiting' });
    expect(issueStage(issue(['agent::product-updater', 'update::fixed']), 'product')).toMatchObject({ stage: 'done' });
    // the agent could not resolve it: a person has to, on the merge request
    expect(issueStage(issue(['agent::product-updater', 'update::resolve-by-hand']), 'product')).toMatchObject({ stage: 'waiting' });
  });

  it('an evolver\'s suggestion waits on a person, until handed to the evolver', () => {
    expect(issueStage(issue(['agent::spl-evolver', 'evolver::suggestion']), 'line')).toEqual({ openedBy: null, handler: 'spl-evolver', stage: 'waiting' });
    expect(issueStage(issue(['agent::spl-evolver', 'evolver::suggestion', 'agent::evolve']), 'line')).toMatchObject({ stage: 'queued' });
    expect(issueStage(issue(['agent::product-evolver', 'evolver::suggestion', 'plan::proposed']), 'product')).toMatchObject({ stage: 'waiting' });
  });

  it('a person\'s issue no agent has, and a closed one', () => {
    expect(issueStage(issue(['bug']), 'line')).toEqual({ openedBy: null, handler: null, stage: 'none' });
    expect(issueStage(issue(['plan::in-review'], 'closed'), 'line')).toMatchObject({ handler: 'spl-evolver', stage: 'closed' });
  });
});
