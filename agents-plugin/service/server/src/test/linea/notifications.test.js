import { beforeEach, describe, expect, it, vi } from 'vitest';

const posted = [];
let fail = false;
vi.mock('../../linea/LineaClient.js', () => ({
  linea: { post: async (path, body, options) => { if (fail) throw new Error('down'); posted.push({ path, body, options }); return { id: 'n1' }; } },
}));

const { notifyWaiting } = await import('../../linea/notifications.js');

describe('telling the person that something waits for them', () => {
  beforeEach(() => { posted.length = 0; fail = false; });

  it('asks LINEA, as that person, with the agent\'s name', async () => {
    await notifyWaiting({ userId: 'u1', kind: 'line', id: 'L1', name: 'CalcAgents', number: 4, title: 'Dark mode', agent: 'spl-evolver', excerpt: 'A plan to approve' });
    expect(posted).toEqual([{
      path: '/api/notifications',
      body: { subject: 'issue', target: { kind: 'line', id: 'L1', name: 'CalcAgents' }, number: 4, title: 'Dark mode', actor: 'SPL evolver', excerpt: 'A plan to approve' },
      options: { userId: 'u1' },
    }]);
  });

  it('tells nothing without a person or an issue, and never fails the agent\'s work', async () => {
    await notifyWaiting({ kind: 'line', id: 'L1', number: 4, agent: 'harvester' });
    await notifyWaiting({ userId: 'u1', kind: 'line', id: 'L1', agent: 'harvester' });
    expect(posted).toEqual([]);
    fail = true;
    await expect(notifyWaiting({ userId: 'u1', kind: 'line', id: 'L1', number: 4, agent: 'harvester' })).resolves.toBeNull();
  });
});
