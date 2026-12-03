import express from 'express';
import { Container } from 'typedi';
import { requireAdmin, requireAuth } from '../../rest/common/auth.js';
import AgentController from './agentController.js';
import { createRunValidator, knowledgeMessageValidator, lineIdValidator, scanValidator } from './agentValidators.js';

const agentRouter = express.Router();
const agentController = Container.get(AgentController);

// the four agents
agentRouter.get('/', requireAuth, agentController.listAgents);

// an agent looks now (for one line, or every line the person sees) at what it works on: { agent, lineId? }
agentRouter.post('/scan', requireAuth, scanValidator, agentController.scan);
// an evolver reviews now (suggestions as issues): { agent, lineId, productId? }
agentRouter.post('/review', requireAuth, lineIdValidator, agentController.review);
// how a line's agents work (when they look, which issues the evolvers take, the review), and when they looked
agentRouter.get('/settings', requireAuth, lineIdValidator, agentController.getSettings);
agentRouter.put('/settings', requireAuth, lineIdValidator, agentController.putSettings);
// the models a line can choose; each agent's model, instructions and memory on a line or product (?lineId&productId?)
agentRouter.get('/models', requireAuth, agentController.getModels);
// the profiles lines follow: anyone signed in sees them (to choose one for a line); only an admin makes and changes them
agentRouter.get('/profiles', requireAuth, agentController.getProfiles);
agentRouter.post('/profiles', requireAdmin, agentController.postProfile);
agentRouter.put('/profiles/:id', requireAdmin, agentController.putProfile);
agentRouter.delete('/profiles/:id', requireAdmin, agentController.deleteProfile);
agentRouter.post('/models/test', requireAuth, agentController.testModel);
agentRouter.get('/setup', requireAuth, lineIdValidator, agentController.getSetup);
agentRouter.put('/setup', requireAuth, lineIdValidator, agentController.putSetup);
// the issues, and where each stands in the agents' flow (?lineId=); one of them in full
agentRouter.get('/issues', requireAuth, agentController.listIssues);
// how many wait for the person: { count }
agentRouter.get('/issues/waiting', requireAuth, agentController.waitingCount);
agentRouter.get('/issues/:kind/:id/:number', requireAuth, agentController.getIssue);
// a person acts on one: { lineId, action: approve | reject | evolve | comment | close, body? }
agentRouter.post('/issues/:kind/:id/:number/act', requireAuth, lineIdValidator, agentController.actOnIssue);

// what they did
agentRouter.post('/runs', requireAuth, createRunValidator, agentController.createRun);
agentRouter.get('/runs', requireAuth, agentController.listRuns);
agentRouter.get('/runs/:id', requireAuth, agentController.getRun);
agentRouter.post('/runs/:id/cancel', requireAuth, agentController.cancel);
agentRouter.delete('/runs/:id', requireAuth, agentController.deleteRun);

// the chat about a piece of their work
agentRouter.post('/knowledge/message', requireAuth, knowledgeMessageValidator, agentController.knowledgeMessage);
agentRouter.get('/knowledge/threads', requireAuth, agentController.knowledgeThreads);
agentRouter.get('/knowledge/threads/:id/messages', requireAuth, agentController.knowledgeMessages);

export default agentRouter;
