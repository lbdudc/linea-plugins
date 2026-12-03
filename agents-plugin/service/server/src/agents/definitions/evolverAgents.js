import { registerAgent } from '../core/AgentRegistry.js';
import { productAccess, lineAccess, branches } from '../tools/git.js';
import { productName } from '../tools/productName.js';
import { readLineModel } from '../tools/lineModel.js';
import { normalizeFeatureSelection } from '../tools/splContext.js';
import { FEATURE_MODEL_PATH, toLineaFeatureModel } from '../../linea/featureModelFormat.js';
import { normalizeUvl } from '../../linea/featureModel.js';
import * as repo from '../../linea/repo.js';
import { createIssue, createMergeRequest, listIssues } from '../../linea/issues.js';
import { notifyWaiting } from '../../linea/notifications.js';
import { comment, conversationForPrompt, lastAgentComment, readIssue, readMarker, relabel } from '../issues/issueLoop.js';
import { PLAN_LABELS, SUGGESTION_LABEL, mergeRequestDescription, mrComment, planComment, suggestionIssue } from './evolverIssue.js';
import { EFFORTS, REVIEW_AREAS } from '../models/LineSettings.js';
import { Container } from 'typedi';
import LineSettingsRepository from '../models/LineSettingsRepository.js';
import { wordsFor } from './words.js';

/**
 * The evolvers: the SPL evolver works on the line's issues, the Product evolver on a product's. For an issue they are asked to work on,
 * they plan it and post the plan in the issue; a person approves it (label plan::approved) or answers with what to change, and the
 * evolver plans again. Once approved, it writes the change on a branch and opens a merge request that closes the issue; people review
 * and merge it on the git host. A merged change to the line is what the Product updater takes to the products; a merged change to a
 * product is what the Harvester looks at: that is how each evolver involves the other agents.
 *
 * They also review the line (or a product) every so often, as its settings say, and suggest improvements as issues waiting on a
 * person (label evolver::suggestion): handing one to the evolver (agent::evolve) has it planned; closing it drops it.
 *
 * One run does one thing (`input.mode`): 'plan' or 'implement' one issue (`input.issueNumber`), or 'review' the line or product
 * (`input.maxSuggestions`, `input.focus`).
 */

const MAX_FILES_LISTED = 400;
const MAX_FILE_CHARS = 15_000;
const MAX_EDITS = 20;

const READ_TOOLS = [
  { name: 'list_files', description: 'Paths of the repository files under a folder (all, when no prefix).', input_schema: { type: 'object', properties: { prefix: { type: 'string' } } } },
  { name: 'read_file', description: 'The content of one file of the repository.', input_schema: { type: 'object', required: ['path'], properties: { path: { type: 'string' } } } },
];

const PLAN_TOOL = {
  name: 'submit_plan',
  description: 'Your plan for the issue. Call it once, at the end.',
  input_schema: {
    type: 'object',
    required: ['summary', 'steps'],
    properties: {
      summary: { type: 'string', description: 'Markdown: what will be done and why, in a few sentences.' },
      steps: { type: 'array', items: { type: 'string' }, description: 'The changes, in order, each naming the files it touches.' },
      featureModel: { type: 'string', description: 'For the line: how the feature model changes (new or changed features), if it does.' },
      products: { type: 'string', description: 'Which products it affects and how.' },
      servesLine: { type: 'boolean', description: 'For a product: whether the change would be useful to the whole line (the Harvester will look at it).' },
      risks: { type: 'string', description: 'What could break, and how to check it.' },
      questions: { type: 'array', items: { type: 'string' }, description: 'What you need a person to decide before doing it.' },
    },
  },
};

const CHANGES_TOOL = {
  name: 'submit_changes',
  description: 'The files to write for the approved plan. Call it once, at the end, with the full new content of each file.',
  input_schema: {
    type: 'object',
    required: ['summary', 'edits'],
    properties: {
      summary: { type: 'string', description: 'Markdown: what the change does, for the merge request.' },
      edits: {
        type: 'array',
        items: {
          type: 'object',
          required: ['path', 'action'],
          properties: { path: { type: 'string' }, action: { type: 'string', enum: ['create', 'update', 'delete'] }, content: { type: 'string', description: 'The whole new file (not for delete).' } },
        },
      },
      newModelUvl: { type: 'string', description: 'For the line: the whole new feature model in UVL, when the plan changes it.' },
    },
  },
};

const SUGGEST_TOOL = {
  name: 'submit_suggestions',
  description: 'Your suggestions of improvements, most valuable first. Call it once, at the end; an empty list is a fine answer.',
  input_schema: {
    type: 'object',
    required: ['suggestions'],
    properties: {
      suggestions: {
        type: 'array',
        items: {
          type: 'object',
          required: ['title', 'description', 'why'],
          properties: {
            title: { type: 'string', description: 'Imperative, under 80 characters, as an issue title.' },
            description: { type: 'string', description: 'Markdown: what to change, and where (files, features).' },
            why: { type: 'string', description: 'Markdown: what it improves, grounded in what you read.' },
            effort: { type: 'string', enum: ['small', 'medium', 'large'] },
          },
        },
      },
    },
  },
};

const TASK = {
  plan: 'You work on one issue. Plan it: what to change, in which files, in what order, what could break. If something must be decided by a person first, ask it in questions. Answer by calling submit_plan once.',
  implement: 'You work on one issue. Implement the plan the person approved, and only that. Give the whole new content of each file you change. Answer by calling submit_changes once.',
  review: 'You review the whole repository and suggest improvements worth an issue each: real problems or clear gains (bugs, missing checks, duplicated code, a capability the products would want), not style. Do not suggest what an open issue already covers. Answer by calling submit_suggestions once.',
};

const system = ({ on, mode }) => `You are the ${on === 'line' ? 'SPL evolver of a Software Product Line: you evolve the line (its feature model and its platform code, from which products are generated)' : 'Product evolver of a product generated from a Software Product Line: you evolve that one product'}.
Read what you need of the repository with the tools before deciding; do not invent files.
${TASK[mode]}
${mode === 'review' ? '' : 'Take into account what people said in the issue: their latest comments win over your earlier plan.'}`;

const MODES = ['plan', 'implement', 'review'];

/** What a review looks for, as the line's settings say: the areas picked, the line's own words, and the sizes of change it wants. */
export function reviewBrief(input = {}) {
  const areas = (input.areas ?? []).filter((a) => a in REVIEW_AREAS).map((a) => `- ${REVIEW_AREAS[a]}`);
  const focus = String(input.focus ?? '').trim();
  const efforts = EFFORTS.filter((e) => (input.efforts?.length ? input.efforts : EFFORTS).includes(e));
  const parts = [
    areas.length ? `Look at:\n${areas.join('\n')}` : 'Look at anything worth improving.',
    focus ? `The people of the line add: ${focus}` : null,
    efforts.length < EFFORTS.length ? `Only suggest changes of effort ${efforts.join(' or ')}.` : null,
    `Suggest at most ${Number(input.maxSuggestions) || 3}.`,
  ];
  return { text: parts.filter(Boolean).join('\n\n'), efforts };
}
const modeOf = (ctx) => (MODES.includes(ctx.input?.mode) ? ctx.input.mode : 'plan');

// what the model gave through the final tool; read from the saved conversation, so a run that resumed after a restart still has it
const submitted = (stepDoc, name, captured) => {
  if (captured) return captured;
  for (const block of [...(stepDoc?.loop?.convo ?? [])].reverse()) {
    const use = Array.isArray(block.content) ? [...block.content].reverse().find((c) => c.type === 'tool_use' && c.name === name) : null;
    if (use) return use.input;
  }
  return null;
};

// where the issue is, and what the repository is
const subjectOf = async (ctx, on) => {
  if (on === 'line') {
    const { lineProjectId } = await lineAccess({ lineId: ctx.lineId, userId: ctx.userId });
    return { target: { kind: 'line', id: ctx.lineId, userId: ctx.userId }, repoId: lineProjectId, name: null };
  }
  const { product } = await productAccess({ productId: ctx.productId, userId: ctx.userId });
  return { target: { kind: 'product', id: ctx.productId, userId: ctx.userId }, repoId: product.repo?.id, name: productName(product), product };
};

export const makeEvolver = ({ type, on, title, description }) => ({
  type,
  title,
  description,
  scope: on,

  steps: [
    {
      name: 'read-issue',
      kind: 'git',
      run: async (ctx) => {
        const mode = modeOf(ctx);
        const number = Number(ctx.input?.issueNumber);
        if (mode !== 'review' && !number) throw new Error(`The ${title} needs the issue to work on (input.issueNumber)`);
        if (on === 'product' && !ctx.productId) throw new Error('The Product evolver works on a product');
        const subject = await subjectOf(ctx, on);
        const { issue, comments } = mode === 'review' ? { issue: null, comments: [] } : await readIssue({ ...subject.target, number });
        // a review does not suggest what is already open
        const openIssues = mode === 'review' ? (await listIssues({ ...subject.target, state: 'opened', perPage: 100 })).map((i) => i.title) : [];
        const files = (await repo.listFiles({ id: subject.repoId, userId: ctx.userId, ref: branches.default })) ?? [];
        const model = on === 'line' ? await readLineModel({ lineProjectId: subject.repoId, lineId: ctx.lineId, userId: ctx.userId }).catch(() => null) : null;
        const plan = mode === 'implement' ? lastAgentComment(comments, type) : null;
        return {
          output: {
            summary: issue ? `#${number} ${issue.title}` : `Review of ${subject.name ?? 'the line'}: ${files.length} files, ${openIssues.length} open issues`,
            issue: issue ? { number, title: issue.title, webUrl: issue.webUrl, labels: issue.labels ?? [] } : null,
            conversation: issue ? conversationForPrompt({ issue, comments }) : null,
            openIssues,
            files: files.slice(0, MAX_FILES_LISTED),
            totalFiles: files.length,
            model: model ? { type: model.type, path: model.path, content: String(model.content ?? '') } : null,
            product: subject.product ? { name: productName(subject.product), features: normalizeFeatureSelection({ spec: subject.product.spec }) } : null,
            approvedPlan: plan ? String(plan.body ?? '') : null,
          },
        };
      },
    },
    {
      name: 'think',
      kind: 'llm',
      toolLoop: true,
      run: async (ctx) => {
        const read = ctx.getStepOutput('read-issue');
        const mode = modeOf(ctx);
        const subject = await subjectOf(ctx, on);
        const finalTool = { plan: PLAN_TOOL, implement: CHANGES_TOOL, review: SUGGEST_TOOL }[mode];
        let captured = null;
        const before = {};

        const executeTool = async (name, input) => {
          if (name === 'list_files') return read.files.filter((p) => !input?.prefix || p.startsWith(input.prefix)).join('\n') || '(no files)';
          if (name === 'read_file') {
            const content = await repo.readFile({ id: subject.repoId, userId: ctx.userId, path: input.path, ref: branches.default });
            if (content == null) return `There is no file ${input.path}`;
            before[input.path] = content;
            return content.length > MAX_FILE_CHARS ? `${content.slice(0, MAX_FILE_CHARS)}\n… (${content.length - MAX_FILE_CHARS} more characters)` : content;
          }
          if (name === finalTool.name) {
            captured = input;
            return 'Received.';
          }
          return `Unknown tool ${name}`;
        };

        const context = [
          on === 'product' && read.product ? `Product: ${read.product.name}, with the features ${read.product.features.join(', ') || '(none)'}.` : null,
          read.model ? `## The line's feature model (${read.model.type})\n\`\`\`\n${read.model.content.slice(0, 12_000)}\n\`\`\`` : null,
          `## The repository (${read.totalFiles} files)\n${read.files.slice(0, 150).join('\n')}${read.totalFiles > 150 ? '\n… (list_files for the rest)' : ''}`,
          read.conversation ? `## The issue\n${read.conversation}` : null,
          mode === 'implement' ? `## The plan the person approved\n${read.approvedPlan ?? '(none found: implement what the issue asks)'}` : null,
          mode === 'review' ? `## Open issues (do not suggest these again)\n${read.openIssues.map((t) => `- ${t}`).join('\n') || '(none)'}` : null,
          mode === 'review' ? `## What to look for\n${reviewBrief(ctx.input).text}` : null,
        ].filter(Boolean).join('\n\n');

        await ctx.runToolLoop({
          system: system({ on, mode }),
          messages: [{ role: 'user', content: context }],
          tools: [...READ_TOOLS, finalTool],
          executeTool,
          maxTurns: { plan: 10, implement: 14, review: 12 }[mode],
        });
        const stepDoc = [...(ctx.run.steps ?? [])].reverse().find((s) => s.name === 'think');
        const answer = submitted(stepDoc, finalTool.name, captured);
        if (!answer) throw new Error(`The model did not call ${finalTool.name}`);

        if (mode === 'plan') return { output: { mode, plan: answer, summaryLine: `Plan: ${answer.steps?.length ?? 0} steps` } };
        if (mode === 'review') {
          // (one without an effort is kept: the model was told the sizes)
          const { efforts } = reviewBrief(ctx.input);
          const suggestions = (answer.suggestions ?? []).filter((s) => !s.effort || efforts.includes(s.effort)).slice(0, Number(ctx.input?.maxSuggestions) || 3);
          return { output: { mode, suggestions, summaryLine: `${suggestions.length} suggestion(s)` } };
        }

        // each edit with the file as it was, so the change can be shown before and after
        const edits = [];
        for (const edit of (answer.edits ?? []).slice(0, MAX_EDITS)) {
          const old = edit.action === 'create' ? '' : before[edit.path] ?? await repo.readFile({ id: subject.repoId, userId: ctx.userId, path: edit.path, ref: branches.default }) ?? '';
          edits.push({ path: edit.path, action: edit.action, oldContent: old, newContent: edit.action === 'delete' ? '' : edit.content ?? '' });
        }
        return { output: { mode, summary: answer.summary, edits, newModelUvl: on === 'line' ? answer.newModelUvl ?? null : null, oldModelUvl: read.model?.content ?? null, summaryLine: `${edits.length} file(s) to change` } };
      },
    },
    {
      name: 'publish',
      kind: 'git',
      run: async (ctx) => {
        const read = ctx.getStepOutput('read-issue');
        const thought = ctx.getStepOutput('think');
        const subject = await subjectOf(ctx, on);
        // what it writes is in the line's language (its settings)
        const lang = await Container.get(LineSettingsRepository).languageOf(ctx.lineId);
        const words = wordsFor(lang);

        // a review: each suggestion an issue, waiting on a person; none that an open issue already has the title of
        if (thought.mode === 'review') {
          const taken = new Set((read.openIssues ?? []).map((t) => t.trim().toLowerCase()));
          const opened = [];
          for (const s of thought.suggestions) {
            if (taken.has(s.title.trim().toLowerCase())) continue;
            const made = await createIssue({ ...subject.target, ...suggestionIssue({ suggestion: s, agent: type, runId: String(ctx.run._id), on, lang }) });
            opened.push({ number: made.number, title: made.title, webUrl: made.webUrl });
            taken.add(s.title.trim().toLowerCase());
            await notifyWaiting({ userId: ctx.userId, ...subject.target, name: subject.name, number: made.number, title: made.title, agent: type, excerpt: words.waiting.suggestion });
          }
          return { output: { summary: `${opened.length} suggestion(s) opened` }, result: { review: true, suggestions: opened } };
        }

        const target = { ...subject.target, number: read.issue.number };
        const issue = { number: read.issue.number, labels: read.issue.labels };

        if (thought.mode === 'plan') {
          await comment(target, { agent: type, data: { kind: 'plan', run: String(ctx.run._id) }, body: planComment({ plan: thought.plan, on, lang }) });
          await relabel(target, issue, { add: [PLAN_LABELS.agent(type), PLAN_LABELS.proposed], remove: ['plan::'] });
          await notifyWaiting({ userId: ctx.userId, ...subject.target, name: subject.name, number: issue.number, title: read.issue.title, agent: type, excerpt: words.waiting.plan });
          return { output: { summary: `Plan posted on #${issue.number}` }, result: { issue: read.issue, plan: thought.plan } };
        }

        const actions = thought.edits.map((e) => ({ action: e.action, path: e.path, ...(e.action === 'delete' ? {} : { content: e.newContent }) }));
        if (thought.newModelUvl) {
          // back where it was read from: the line's own model file (in LINEA's format), or an older line's UVL file as it is
          const modelPath = read.model?.path ?? FEATURE_MODEL_PATH;
          const uvl = normalizeUvl({ uvl: thought.newModelUvl });
          actions.push({ action: 'update', path: modelPath, content: modelPath === FEATURE_MODEL_PATH ? await toLineaFeatureModel({ lineId: ctx.lineId, userId: ctx.userId, uvl }) : uvl });
        }
        if (!actions.length) throw new Error('The change has no files to write');

        const branch = `agents/issue-${issue.number}-${Date.now()}`;
        try {
          await repo.createBranch({ id: subject.repoId, userId: ctx.userId, branch, ref: branches.default });
        } catch (error) {
          if (!repo.isBranchAlreadyExistsError(error)) throw error;
        }
        await repo.commit({ id: subject.repoId, userId: ctx.userId, branch, message: `${read.issue.title} (#${issue.number})`, actions });
        const mr = await createMergeRequest({
          ...subject.target,
          title: read.issue.title,
          description: mergeRequestDescription({ issue: read.issue, summary: thought.summary, agent: type, lang }),
          sourceBranch: branch,
          targetBranch: branches.default,
        });
        const found = { number: mr.number, title: mr.title, webUrl: mr.webUrl, branch };
        await comment(target, { agent: type, data: { kind: 'mr', run: String(ctx.run._id), mr: mr.number }, body: mrComment({ mr: found, on, lang }) });
        await relabel(target, issue, { add: [PLAN_LABELS.inReview], remove: ['plan::'] });
        return { output: { summary: `Opened !${mr.number}`, mergeRequest: found }, result: { issue: read.issue, mergeRequest: found } };
      },
    },
  ],
});

export const splEvolver = makeEvolver({
  type: 'spl-evolver',
  on: 'line',
  title: 'SPL evolver',
  description: "Plans the line's issues in the issue itself and, once a person approves the plan, opens the merge request that does it.",
});

export const productEvolver = makeEvolver({
  type: 'product-evolver',
  on: 'product',
  title: 'Product evolver',
  description: "Plans a product's issues in the issue itself and, once a person approves the plan, opens the merge request that does it.",
});

registerAgent(splEvolver);
registerAgent(productEvolver);

// (for the watch: which of an issue's comments are the evolver's plans)
export const isPlanComment = (c, type) => {
  const mark = readMarker(c?.body);
  return mark?.agent === type && mark.data.kind === 'plan';
};
