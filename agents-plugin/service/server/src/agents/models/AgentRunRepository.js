import { Container } from 'typedi';
import MongooseRepository from '../../model/repositories/MongooseRepository.js';
import AgentRun from './AgentRun.js';
import { buildScopeQuery } from './scopeQuery.js';

export default class AgentRunRepository extends MongooseRepository {
  constructor() {
    super(AgentRun);
  }

  async findByScope({ lineId, productId }, options) {
    const query = buildScopeQuery({ lineId, productId });
    return await this.model.find(query, null, options).sort({ createdAt: 'desc' });
  }

  async findByCreatedBy(userId, options) {
    return await this.model
      .find({ createdBy: userId }, null, options)
      .sort({ createdAt: 'desc' });
  }

  // Runs left mid-flight by a crash/restart — re-enqueued by the boot recovery
  // sweep. Includes batch parents waiting on a child, and runs awaiting an external
  // async process (CI pipeline) that may have finished while the server was down.
  async findResumable(options) {
    return await this.model.find(
      { status: { $in: ['running', 'awaiting_child', 'awaiting_external'] } },
      null,
      options
    );
  }

  // Child runs spawned by a parent run, oldest first: the parent's awaitChild loop polls them.
  async findByParentRunId(parentRunId, options) {
    return await this.model.find({ parentRunId }, null, options).sort({ createdAt: 1 });
  }

  // The non-terminal run (if any) for a given agentType + scope field, newest first.
  // Used to prevent duplicate runs of the same kind piling up for the same scope —
  // e.g. a manual "Diagnose sync" click racing the auto-enqueue from a conflicted
  // regen, which previously produced two independent sync runs for one conflict
  // with nothing to reconcile them.
  async findActiveRun({ agentType, scopeField, scopeValue }, options) {
    const query = {
      agentType,
      [`scope.${scopeField}`]: scopeValue,
      status: { $nin: ['done', 'failed', 'cancelled'] },
    };
    return await this.model.findOne(query, null, { sort: { createdAt: -1 }, ...options });
  }

  // Lightweight check for AgentRunner's step loop to notice a concurrent cancel()
  // between/after steps without paying for a full document fetch each time.
  async isCancelled(runId) {
    return !!(await this.model.exists({ _id: runId, status: 'cancelled' }));
  }
}

Container.set(AgentRunRepository, new AgentRunRepository());
