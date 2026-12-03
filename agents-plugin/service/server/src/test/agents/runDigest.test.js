import { describe, it, expect } from 'vitest';
import { runDigest } from '../../agents/knowledge/runDigest.js';

describe('runDigest', () => {
  it('gives the steps, the proposed files before and after, and the decision', () => {
    const digest = runDigest({
      _id: 'r1',
      agentType: 'sync',
      status: 'done',
      steps: [{ name: 'diagnose', kind: 'deterministic', status: 'done', inputSummary: 'p1', outputSummary: { changed: 2 } }],
      proposals: [{
        kind: 'merge_resolution',
        decision: 'approved',
        body: {
          title: 'Keep the product payments',
          fileEdits: [{ path: 'src/pay.js', action: 'update', oldContent: 'old()', newContent: 'pay()' }, { path: 'src/new.js', action: 'create', newContent: 'n' }],
          versions: [{ label: 'v1', at: '2026-11-01', body: {} }],
        },
      }],
    });

    expect(digest.steps[0]).toMatchObject({ name: 'diagnose', output: '{"changed":2}' });
    expect(digest.proposals[0]).toMatchObject({ title: 'Keep the product payments', decision: 'approved', versions: [{ label: 'v1' }] });
    expect(digest.proposals[0].files).toEqual([
      { path: 'src/pay.js', action: 'update', before: 'old()', after: 'pay()' },
      { path: 'src/new.js', action: 'create', before: '', after: 'n' },
    ]);
  });

  it('marks a proposal without a decision as pending and cuts long texts', () => {
    const long = 'x'.repeat(7000);
    const digest = runDigest({ _id: 'r2', proposals: [{ kind: 'merge_resolution', body: { fileEdits: [{ path: 'a', oldContent: long, newContent: 'y' }] } }] });

    expect(digest.proposals[0].decision).toBe('pending');
    expect(digest.proposals[0].files[0].before).toMatch(/… \[1000 more characters]$/);
  });
});
