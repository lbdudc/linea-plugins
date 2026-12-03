import { linea } from './LineaClient.js';

/**
 * Tells the person an agent works for, in LINEA's bell, that something waits for them on an issue: a harvest to accept, a plan or a fix
 * to approve, a suggestion to take or drop. What the agents write on the host carries that person's own name, so the host's events
 * never tell them. LINEA makes it for that person only, and not twice while it is unread.
 *
 * Never fails the agent's work: a LINEA without it (or down for a moment) just tells nothing.
 */

const AGENT_NAMES = {
  harvester: 'Harvester',
  'product-updater': 'Product updater',
  'spl-evolver': 'SPL evolver',
  'product-evolver': 'Product evolver',
};

export const notifyWaiting = async ({ userId, kind, id, name, number, title, agent, excerpt }) => {
  if (!userId || !number) return null;
  return linea.post('/api/notifications', {
    subject: 'issue',
    target: { kind, id: String(id), ...(name && { name }) },
    number: Number(number),
    ...(title && { title: String(title).slice(0, 300) }),
    actor: AGENT_NAMES[agent] ?? agent,
    ...(excerpt && { excerpt: String(excerpt).slice(0, 2000) }),
  }, { userId }).catch(() => null);
};
