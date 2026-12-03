import mongoose from 'mongoose';
import { Container } from 'typedi';
import { isListed } from '../core/models.js';
import AgentConfigRepository from './AgentConfigRepository.js';
import { AGENT_IDS } from './LineSettings.js';
import LineSettingsRepository from './LineSettingsRepository.js';

/**
 * How each agent is set up on a line, and on each of its products: the model it works with and what a person tells it (the
 * instructions added to what it is told, in every call to the model), and what it remembers. Stored as AgentConfig rows (one per
 * agent on the line, one per agent on a product that differs); what a product leaves unset, it takes from the line.
 */

const MEMORY_READ = ['none', 'product', 'product_line'];
const MEMORY_WRITE = ['off', 'auto', 'run', 'product', 'line'];
export const MAX_INSTRUCTIONS = 4000;

const shown = (row) =>
  row
    ? {
        model: row.model ?? null,
        instructions: row.instructions ?? '',
        memoryRead: row.memoryRead ?? null,
        memoryWrite: row.memoryWrite ?? null,
        changedBy: row.changedBy ?? null,
        changedAt: row.changedAt ?? null,
      }
    : null;

/** Each agent's set-up on the line, and on the product when one is given: `{ agents: { [id]: { line, product } } }`. */
export const setupOf = async (lineId, productId = null) => {
  const repo = Container.get(AgentConfigRepository);
  const [lineRows, productRows] = await Promise.all([
    repo.findByScope({ lineId }),
    productId ? repo.findByScope({ lineId, productId }) : [],
  ]);
  const agents = {};
  for (const id of AGENT_IDS) {
    agents[id] = {
      line: shown(lineRows.find((r) => r.agentType === id)),
      ...(productId ? { product: shown(productRows.find((r) => r.agentType === id)) } : {}),
    };
  }
  return { agents };
};

/** What can be saved of `changes`, within bounds; `null` when there is something wrong in it (an unknown model, a bad mode). */
export const cleanSetup = (changes = {}) => {
  const $set = {};
  if ('model' in changes) {
    if (changes.model === null || changes.model === '') $set.model = null;
    else if (typeof changes.model === 'string' && isListed(changes.model)) $set.model = changes.model;
    else return null;
  }
  if ('instructions' in changes) {
    if (typeof changes.instructions !== 'string') return null;
    $set.instructions = changes.instructions.slice(0, MAX_INSTRUCTIONS);
  }
  if ('memoryRead' in changes) {
    // null: as the line (on a product), or as the defaults
    if (changes.memoryRead !== null && !MEMORY_READ.includes(changes.memoryRead)) return null;
    $set.memoryRead = changes.memoryRead;
  }
  if ('memoryWrite' in changes) {
    // null: as the line (on a product), or as the defaults
    if (changes.memoryWrite !== null && !MEMORY_WRITE.includes(changes.memoryWrite)) return null;
    $set.memoryWrite = changes.memoryWrite;
  }
  return $set;
};

/**
 * Saves an agent's set-up on the line (no product) or on a product. `reset` on a product drops what it had of its own: it takes
 * the line's again. `by`: who did it (their username), kept with when. Throws `bad_request` for an unknown agent or something wrong
 * in the changes.
 */
export const saveSetup = async ({ lineId, productId = null, agentType, reset = false, by = null, ...changes }) => {
  const bad = () => Object.assign(new Error('errors.bad_request'), { status: 400 });
  if (!AGENT_IDS.includes(agentType) || !mongoose.isValidObjectId(lineId) || (productId && !mongoose.isValidObjectId(productId))) throw bad();
  const repo = Container.get(AgentConfigRepository);
  if (reset) {
    await repo.deleteByScope({ lineId, productId, agentType });
  } else {
    const $set = cleanSetup(changes);
    if (!$set) throw bad();
    // a model the line's profile does not allow is refused
    const allowed = (await Container.get(LineSettingsRepository).profileFor(lineId))?.rules?.allowedModels ?? [];
    if ($set.model && allowed.length && !allowed.includes($set.model)) throw bad();
    // on a product, what is not given stays unset (it is taken from the line), so a product row starts empty
    if (Object.keys($set).length) await repo.upsertByScope({ lineId, productId, agentType }, { ...$set, changedBy: by, changedAt: new Date() });
  }
  return setupOf(lineId, productId);
};
