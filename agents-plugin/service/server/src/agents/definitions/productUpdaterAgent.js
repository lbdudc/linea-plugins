import { Container } from 'typedi';
import LineSettingsRepository from '../models/LineSettingsRepository.js';
import { registerAgent } from '../core/AgentRegistry.js';
import { productName } from '../tools/productName.js';
import AgentRunner from '../core/AgentRunner.js';
import AgentRun from '../models/AgentRun.js';
import LineRepository from '../../model/repositories/LineRepository.js';
import ProductRepository from '../../model/repositories/ProductRepository.js';
import ProductService from '../../model/services/ProductService.js';
import { addMergeRequestComment, createIssue, listIssues, listMergeRequests, getMergeRequestDiff } from '../../linea/issues.js';
import { UPDATER_LABELS, brokenIssue, lineMergeRequestComment, updaterMarker } from './productUpdaterIssue.js';

/**
 * Product updater: SPL → products. For each merge request merged into the line, it brings every product of the line up to date with it
 * (LINEA generates each one again). When a product breaks, it opens an issue on that product saying what broke; for conflicts it hands
 * the product to the resolver, which works out a fix that is posted in that issue for a person to approve (see the issue watch).
 */

const PER_PRODUCT_MS = 10 * 60 * 1000;

const definition = {
  type: 'product-updater',
  title: 'Product updater',
  description: 'SPL → products: for each merge request merged into the line, updates every product and, where one breaks, opens an issue on it and works out the fix there.',
  scope: 'line',

  steps: [
    {
      name: 'read-line-change',
      kind: 'git',
      run: async (ctx) => {
        if (!ctx.lineId) throw new Error('The Product updater works on a line');
        const number = Number(ctx.input?.mrNumber);
        if (!number) throw new Error('The Product updater needs the line\'s merge request (input.mrNumber)');
        const target = { kind: 'line', id: ctx.lineId, userId: ctx.userId };
        const line = await Container.get(LineRepository).findById(ctx.lineId, { userId: ctx.userId });
        if (!line) throw new Error('Line not found');
        const merged = await listMergeRequests({ ...target, state: 'merged', perPage: 100 });
        const mr = merged.find((m) => m.number === number);
        if (!mr) throw new Error(`Merge request !${number} of ${line.name} is not among its merged ones`);
        const files = await getMergeRequestDiff({ ...target, number }).catch(() => []);
        const products = (await Container.get(ProductRepository).findByLineId(ctx.lineId, { userId: ctx.userId })) ?? [];
        return {
          output: {
            summary: `!${number} "${mr.title}": ${products.length} product(s) to update`,
            line: { id: String(line._id), name: line.name },
            mergeRequest: { number, title: mr.title, description: mr.description ?? '', author: mr.author, webUrl: mr.webUrl, mergedAt: mr.mergedAt },
            files: files.map(({ oldPath, newPath, status, additions, deletions }) => ({ oldPath, newPath, status, additions, deletions })),
            products: products.map((p) => ({ id: String(p._id), name: productName(p) })),
          },
        };
      },
    },
    {
      name: 'update-products',
      kind: 'regen',
      // one generation per product, one after the other: minutes each
      timeoutMs: 0,
      run: async (ctx) => {
        const { products } = ctx.getStepOutput('read-line-change');
        const results = [];
        for (const product of products) {
          try {
            const r = await Promise.race([
              Container.get(ProductService).generateProduct({ id: product.id, userId: ctx.userId }),
              new Promise((_, reject) => setTimeout(() => reject(new Error('the generation took too long')), PER_PRODUCT_MS).unref?.()),
            ]);
            results.push({ ...product, outcome: r?.conflicts ? 'conflicts' : 'clean', stage: r?.stage ?? null, version: r?.version ?? r?.spec?.basicData?.version ?? null });
          } catch (error) {
            results.push({ ...product, outcome: 'failed', error: error?.message ?? String(error) });
          }
        }
        const broken = results.filter((r) => r.outcome !== 'clean').length;
        return { output: { results, summaryLine: `${results.length - broken} clean, ${broken} broke` } };
      },
    },
    {
      name: 'report',
      kind: 'git',
      run: async (ctx) => {
        const read = ctx.getStepOutput('read-line-change');
        const { results } = ctx.getStepOutput('update-products');
        const clean = results.filter((r) => r.outcome === 'clean');
        const broken = [];
        for (const r of results.filter((x) => x.outcome !== 'clean')) {
          const target = { kind: 'product', id: r.id, userId: ctx.userId };
          const marker = updaterMarker({ lineId: read.line.id, mrNumber: read.mergeRequest.number, productId: r.id });
          let issue = null;
          try {
            issue = (await listIssues({ ...target, state: 'all', labels: [UPDATER_LABELS.agent] })).find((i) => i.description?.includes(marker))
              ?? await createIssue({ ...target, ...brokenIssue({ product: r, line: read.line, mergeRequest: read.mergeRequest, outcome: { kind: r.outcome, stage: r.stage, error: r.error }, marker, lang: await Container.get(LineSettingsRepository).languageOf(read.line.id) }) });
          } catch (error) {
            broken.push({ product: r.name, productId: r.id, outcome: r.outcome, error: `could not open the issue: ${error?.message ?? error}` });
            continue;
          }
          const found = { number: issue.number, title: issue.title, webUrl: issue.webUrl };

          // conflicts: the resolver works out the fix, and the issue watch takes it to the issue
          let fixRunId = null;
          if (r.outcome === 'conflicts') {
            const existing = await AgentRun.findOne({ agentType: 'sync', 'scope.productId': r.id, 'input.issue.number': issue.number }).select('_id');
            fixRunId = existing ? String(existing._id) : String((await Container.get(AgentRunner).enqueueNew({
              agentType: 'sync',
              scope: { lineId: read.line.id, productId: r.id },
              input: { version: r.version ?? undefined, issue: { kind: 'product', productId: r.id, number: issue.number }, origin: 'product-updater' },
              trigger: { kind: 'parent_run', payload: { runId: String(ctx.run._id) } },
              userId: ctx.userId,
            }))._id);
          }
          broken.push({ product: r.name, productId: r.id, outcome: r.outcome, issue: found, fixRunId });
        }

        await addMergeRequestComment({ kind: 'line', id: read.line.id, userId: ctx.userId, number: read.mergeRequest.number, body: lineMergeRequestComment({ clean, broken, lang: await Container.get(LineSettingsRepository).languageOf(read.line.id) }) })
          .catch(() => null); // a note for the line's team: not worth failing the run over

        return {
          output: { summary: `${clean.length} clean, ${broken.length} broke` },
          result: { mergeRequest: read.mergeRequest.number, clean: clean.map((c) => c.name), broken },
        };
      },
    },
  ],
};

registerAgent(definition);

export default definition;
