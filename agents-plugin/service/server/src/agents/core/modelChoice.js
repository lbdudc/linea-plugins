import { Container } from 'typedi';
import AgentConfigRepository from '../models/AgentConfigRepository.js';
import { configAgentOf } from '../models/AgentConfig.js';
import LineSettingsRepository from '../models/LineSettingsRepository.js';
import { allowedModel } from '../models/profiles.js';

/**
 * The model chosen for an agent's work in a scope (an id of core/models.js, or null: the server's default): the agent's on the
 * product, else the agent's on the line, else the line's. Outside a run (the chat about a line) pass no agent: the line's.
 * The runner chooses the same way for its runs (core/AgentRunner.js); this is for what is done for a run outside it (the chat
 * about it, a new plan asked for it), so that a line that keeps its code to a local model is never sent elsewhere.
 */
export const modelForScope = async (agentType, scope = {}) => {
  const lineId = scope.lineId ? String(scope.lineId) : null;
  if (!lineId) return null;
  try {
    const settings = Container.get(LineSettingsRepository);
    let chosen = null;
    if (agentType) {
      const config = await Container.get(AgentConfigRepository).resolveEffective({
        lineId,
        productId: scope.productId ? String(scope.productId) : null,
        agentType: configAgentOf(agentType),
      });
      chosen = config.model || null;
    }
    // only a model the line's profile allows (models/profiles.js)
    return allowedModel(chosen || (await settings.modelOf(lineId)) || null, await settings.profileFor(lineId)) || null;
  } catch {
    return null;
  }
};
