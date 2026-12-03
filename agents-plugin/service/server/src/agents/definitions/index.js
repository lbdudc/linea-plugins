/**
 * Importing this module registers every agent with the AgentRegistry (each definition calls `registerAgent` on import): the four
 * agents, and the conflict resolver the Product updater hands broken products to.
 */
import './harvesterAgent.js';
import './productUpdaterAgent.js';
import './evolverAgents.js';
import './syncAgent.js';
