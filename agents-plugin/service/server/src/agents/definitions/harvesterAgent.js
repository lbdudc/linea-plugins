import { registerAgent } from '../core/AgentRegistry.js';
import { notifyWaiting } from '../../linea/notifications.js';
import { Container } from 'typedi';
import LineSettingsRepository from '../models/LineSettingsRepository.js';
import { wordsFor } from './words.js';
import { complete } from '../core/llm.js';
import { productAccess } from '../tools/git.js';
import { productName } from '../tools/productName.js';
import { readLineModel } from '../tools/lineModel.js';
import { normalizeFeatureSelection } from '../tools/splContext.js';
import { addMergeRequestComment, createIssue, getMergeRequestDiff, listIssues, listMergeRequests } from '../../linea/issues.js';
import { HARVESTER_LABELS, harvesterIssue, harvesterMarker, mergeRequestComment } from './harvesterIssue.js';

/**
 * Harvester: product → SPL. For each merge request people merge into a product's main branch, it asks whether that change is a feature
 * the line (the SPL) should have, and when it is, it opens an issue on the line saying what, why and where it came from. The person
 * answers in that issue (the line's own evolver works on what they accept); the agent never changes the line itself.
 *
 * Everything goes through LINEA: the merge request, its diff, the line's feature model and the issue.
 */

const MAX_FILES = 25;
const MAX_PATCH_CHARS = 2500;
const MAX_TOTAL_CHARS = 40_000;
const MAX_MODEL_CHARS = 12_000;

const VERDICTS = ['feature', 'improvement', 'product-specific', 'not-relevant'];
// what goes to the line as an issue: a new feature, or a change every product would want
export const PROPOSES = ['feature', 'improvement'];

const ASSESS_TOOL = {
  name: 'harvest_assessment',
  description: 'Your verdict on whether the merged change should become an issue on the SPL.',
  input_schema: {
    type: 'object',
    required: ['verdict', 'title', 'summary', 'rationale', 'confidence'],
    properties: {
      verdict: {
        type: 'string',
        enum: VERDICTS,
        description: 'feature: a capability other products could select (a new optional feature). improvement: a fix or improvement every product of the line should get. product-specific: only makes sense for this product. not-relevant: configuration, data, formatting or noise.',
      },
      title: { type: 'string', description: 'A short title for the SPL issue (imperative, under 80 characters).' },
      summary: { type: 'string', description: 'Markdown: what the change does, in terms of the line, in a few sentences.' },
      rationale: { type: 'string', description: 'Markdown: why this verdict, citing the files and the feature model.' },
      featureName: { type: 'string', description: 'For a feature: the name it would have in the feature model.' },
      parentFeature: { type: 'string', description: 'For a feature: the existing feature it would hang from.' },
      files: { type: 'array', items: { type: 'string' }, description: 'The changed files that carry the change.' },
      confidence: { type: 'number', minimum: 0, maximum: 1 },
    },
  },
};

const SYSTEM = `You are the Harvester of a Software Product Line (SPL). Products are generated from the line and then changed by their own teams.
You look at one merge request merged into a product and decide whether the line should take that change back:
- "feature" when it is a capability other products could want, so the line should offer it as a feature;
- "improvement" when it fixes or improves something every product of the line has;
- "product-specific" when it only makes sense for this product;
- "not-relevant" for configuration, data, formatting or noise.
Ground everything in the diff and the feature model you are given; do not invent files or features. Be concise.`;

// the changed files, cut so a big merge request still fits a prompt (and the run's record)
export const trimFiles = (files) =>
  (files ?? []).slice(0, MAX_FILES).map(({ oldPath, newPath, status, additions, deletions, patch }) => {
    const text = String(patch ?? '');
    return { oldPath, newPath, status, additions, deletions, patch: text.length > MAX_PATCH_CHARS ? `${text.slice(0, MAX_PATCH_CHARS)}\n… (${text.length - MAX_PATCH_CHARS} more characters)` : text };
  });

export const diffForPrompt = (files, totalFiles = files.length) => {
  const parts = [];
  let size = 0;
  for (const f of files) {
    const part = `### ${f.status ?? 'modified'} ${f.newPath ?? f.oldPath}\n\`\`\`diff\n${f.patch}\n\`\`\``;
    if (size + part.length > MAX_TOTAL_CHARS) break;
    parts.push(part);
    size += part.length;
  }
  if (totalFiles > parts.length) parts.push(`… and ${totalFiles - parts.length} more files`);
  return parts.join('\n\n');
};

const definition = {
  type: 'harvester',
  title: 'Harvester',
  description: 'Product → SPL: for each merge request merged into a product, decides whether it is a feature the line should have, and opens an issue on the line when it is.',
  scope: 'product',

  steps: [
    {
      name: 'read-merge-request',
      kind: 'git',
      run: async (ctx) => {
        if (!ctx.productId) throw new Error('The Harvester works on a product');
        const number = Number(ctx.input?.mrNumber);
        if (!number) throw new Error('The Harvester needs the merge request to look at (input.mrNumber)');

        const target = { kind: 'product', id: ctx.productId, userId: ctx.userId };
        const { product, line } = await productAccess({ productId: ctx.productId, userId: ctx.userId });
        const merged = await listMergeRequests({ ...target, state: 'merged', perPage: 100 });
        const mr = merged.find((m) => m.number === number);
        if (!mr) throw new Error(`Merge request !${number} of ${productName(product)} is not among its merged ones`);
        const files = await getMergeRequestDiff({ ...target, number });
        const model = await readLineModel({ lineProjectId: line.repoId, lineId: String(line._id), userId: ctx.userId });

        return {
          output: {
            summary: `!${number} "${mr.title}": ${files.length} files changed`,
            product: { id: String(product._id), name: productName(product), features: normalizeFeatureSelection({ spec: product.spec }) },
            line: { id: String(line._id), name: line.name },
            mergeRequest: { number, title: mr.title, description: mr.description ?? '', author: mr.author, webUrl: mr.webUrl, mergedAt: mr.mergedAt },
            files: trimFiles(files),
            totalFiles: files.length,
            model: { type: model.type, content: String(model.content ?? '').slice(0, MAX_MODEL_CHARS) },
          },
        };
      },
    },
    {
      name: 'assess',
      kind: 'llm',
      run: async (ctx) => {
        const read = ctx.getStepOutput('read-merge-request');
        const prompt = [
          `Line: ${read.line.name}. Product: ${read.product.name}, with the features ${read.product.features.join(', ') || '(none)'}.`,
          `## The line's feature model (${read.model.type})\n\`\`\`\n${read.model.content}\n\`\`\``,
          `## Merge request !${read.mergeRequest.number}: ${read.mergeRequest.title}\n${read.mergeRequest.description || '(no description)'}`,
          `## What it changed\n${diffForPrompt(read.files, read.totalFiles)}`,
        ].join('\n\n');

        const { toolUses } = await complete({
          system: SYSTEM,
          messages: [{ role: 'user', content: prompt }],
          tools: [ASSESS_TOOL],
          memories: ctx.memories,
          instructions: ctx.instructions,
        });
        const assessment = toolUses.find((t) => t.name === ASSESS_TOOL.name)?.input;
        if (!assessment || !VERDICTS.includes(assessment.verdict)) throw new Error('The model gave no assessment');
        return { output: { ...assessment, summaryLine: `${assessment.verdict}: ${assessment.title}` } };
      },
    },
    {
      name: 'open-spl-issue',
      kind: 'git',
      run: async (ctx) => {
        const read = ctx.getStepOutput('read-merge-request');
        const assessment = ctx.getStepOutput('assess');
        const base = { verdict: assessment.verdict, title: assessment.title, mergeRequest: read.mergeRequest.number };
        if (!PROPOSES.includes(assessment.verdict)) {
          return { output: { summary: `No issue: ${assessment.verdict}` }, result: { ...base, issue: null } };
        }

        const line = { kind: 'line', id: read.line.id, userId: ctx.userId };
        const marker = harvesterMarker({ productId: read.product.id, mrNumber: read.mergeRequest.number });
        // the same merge request harvested twice (a retry, a second scan) finds the issue it opened the first time
        const existing = (await listIssues({ ...line, state: 'all', labels: [HARVESTER_LABELS.agent] })).find((i) => i.description?.includes(marker));
        // what it writes is in the line's language (its settings)
        const lang = await Container.get(LineSettingsRepository).languageOf(read.line.id);
        const issue = existing ?? await createIssue({ ...line, ...harvesterIssue({ read, assessment, marker, lang }) });

        if (!existing) {
          await notifyWaiting({ userId: ctx.userId, kind: 'line', id: read.line.id, name: read.line.name, number: issue.number, title: issue.title, agent: 'harvester', excerpt: wordsFor(lang).waiting.harvest(read.product.name) });
          await addMergeRequestComment({ kind: 'product', id: read.product.id, userId: ctx.userId, number: read.mergeRequest.number, body: mergeRequestComment({ issue, line: read.line, lang }) })
            .catch(() => null); // a note for the product's team: not worth failing the run over
        }
        const found = { number: issue.number, title: issue.title, webUrl: issue.webUrl };
        return { output: { summary: `${existing ? 'Already opened' : 'Opened'} #${issue.number} on ${read.line.name}`, issue: found }, result: { ...base, issue: found } };
      },
    },
  ],
};

registerAgent(definition);

export default definition;
