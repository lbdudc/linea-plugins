/**
 * What the Agents pages read from a run and from the issues: what each agent's run looked at and concluded, where each piece of work
 * stands, the numbers of each agent, the run told in order, and a diff split into lines.
 */

import { buildUnifiedDiff } from './diffUtils.js';

/** What a step of the run gave (the last time it ran), or null. */
export const stepOutput = (run, name) => [...(run?.steps ?? [])].reverse().find((s) => s.name === name)?.outputSummary ?? null;

/** A Harvester run: the merge request, its changed files, the verdict and the issue it opened. */
export function harvesterDetail(run) {
  const read = stepOutput(run, 'read-merge-request');
  const assessment = stepOutput(run, 'assess');
  return {
    product: read?.product ?? null,
    line: read?.line ?? null,
    mergeRequest: read?.mergeRequest ?? { number: run?.input?.mrNumber ?? null, title: run?.input?.mrTitle ?? '' },
    files: read?.files ?? [],
    totalFiles: read?.totalFiles ?? read?.files?.length ?? 0,
    assessment,
    verdict: run?.result?.verdict ?? assessment?.verdict ?? null,
    issue: run?.result?.issue ?? stepOutput(run, 'open-spl-issue')?.issue ?? null,
  };
}

/** A Product updater run: the line's merge request, and how each product took it. */
export function updaterDetail(run) {
  const read = stepOutput(run, 'read-line-change');
  const updated = stepOutput(run, 'update-products');
  return {
    line: read?.line ?? null,
    mergeRequest: read?.mergeRequest ?? { number: run?.input?.mrNumber ?? null, title: run?.input?.mrTitle ?? '' },
    files: read?.files ?? [],
    products: read?.products ?? [],
    results: updated?.results ?? [],
    clean: run?.result?.clean ?? [],
    broken: run?.result?.broken ?? [],
  };
}

/**
 * The issues a run worked on, to open them in their panel: `[{ kind, id, lineId, number, title, webUrl }]`. The issue the Harvester
 * opened on the line, the issue an evolver planned or did (or the suggestions its review opened), the broken products' issues of the
 * Product updater, the issue of the resolver's fix.
 */
export function issuesOfRun(run) {
  const lineId = run?.scope?.lineId ? String(run.scope.lineId) : null;
  const productId = run?.scope?.productId ? String(run.scope.productId) : null;
  const at = (kind, id, issue) => (issue?.number && id ? [{ kind, id: String(id), lineId, number: Number(issue.number), title: issue.title ?? '', webUrl: issue.webUrl ?? null }] : []);
  const here = (issue) => (productId ? at('product', productId, issue) : at('line', lineId, issue));
  switch (run?.agentType) {
    case 'harvester':
      return at('line', lineId, harvesterDetail(run).issue);
    case 'product-updater':
      return updaterDetail(run).broken.flatMap((b) => at('product', b.productId, b.issue));
    case 'sync':
      return at('product', productId, run?.input?.issue);
    case 'spl-evolver':
    case 'product-evolver':
      if (run?.input?.mode === 'review') return (run?.result?.suggestions ?? []).flatMap(here);
      return here(evolverDetail(run).issue);
    default:
      return [];
  }
}

const countLines = (patch, mark) => String(patch ?? '').split('\n').filter((l) => l.startsWith(mark) && !l.startsWith(mark.repeat(3))).length;
const EDIT_STATUS = { create: 'added', delete: 'deleted', update: 'modified' };
const withDiff = (edits) => edits.map((e) => {
  const patch = buildUnifiedDiff({ path: e.path, oldText: e.oldContent ?? '', newText: e.newContent ?? '', action: e.action ?? 'update' });
  return { name: e.path, status: EDIT_STATUS[e.action ?? 'update'] ?? 'modified', additions: countLines(patch, '+'), deletions: countLines(patch, '-'), patch };
});

/** The fix the resolver proposed (or, when it could not resolve the conflicts alone, its plan for a person), or null. */
export const resolverProposal = (run) => [...(run?.proposals ?? [])].reverse().find((x) => ['merge_resolution', 'git_comment'].includes(x.kind)) ?? null;

/**
 * The files a run's work touches, each with its diff when there is one: `{ files: [{ name, status, additions, deletions, patch }],
 * total }`. The Harvester's: the merge request it read (as the host gives it). The Product updater's: the line's change (no diff). The
 * resolver's: its fix. An evolver's, once it wrote the change: every file before and after, and the feature model first.
 */
export function filesOfRun(run, { modelLabel = 'model.uvl' } = {}) {
  if (!run) return { files: [], total: 0 };
  if (run.agentType === 'harvester') {
    const d = harvesterDetail(run);
    const files = d.files.map((f) => ({ name: f.newPath ?? f.oldPath, status: f.status, additions: f.additions, deletions: f.deletions, patch: f.patch }));
    return { files, total: Math.max(d.totalFiles ?? 0, files.length) };
  }
  if (run.agentType === 'product-updater') {
    const files = updaterDetail(run).files.map((f) => ({ name: f.newPath ?? f.oldPath, status: f.status, additions: f.additions, deletions: f.deletions, patch: null }));
    return { files, total: files.length };
  }
  if (run.agentType === 'sync') {
    const files = withDiff(resolverProposal(run)?.body?.fileEdits ?? []);
    return { files, total: files.length };
  }
  const d = evolverDetail(run);
  if (!EVOLVERS.includes(run.agentType) || d.mode !== 'implement') return { files: [], total: 0 };
  const files = withDiff(d.edits);
  if (d.newModelUvl) {
    const patch = buildUnifiedDiff({ path: 'model.uvl', oldText: d.oldModelUvl ?? '', newText: d.newModelUvl, action: 'update' });
    files.unshift({ name: modelLabel, status: 'model', additions: countLines(patch, '+'), deletions: countLines(patch, '-'), patch });
  }
  return { files, total: files.length };
}

/**
 * The file changes proposed on an issue: those of the latest run on it that touches files (`{ run, files, total }`), or null. The
 * Product updater's line change (which has no diff) only when nothing else on the issue has one.
 */
export function proposedChanges(runs) {
  const ordered = [...(runs ?? [])].sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0));
  const pick = (allowed) => {
    for (const run of ordered) {
      if (!allowed(run)) continue;
      const found = filesOfRun(run);
      if (found.files.length) return { run, ...found };
    }
    return null;
  };
  return pick((r) => r.agentType !== 'product-updater') ?? pick((r) => r.agentType === 'product-updater');
}

/** An evolver run: the issue, and the plan it made or the change it wrote (with the files before and after) and its merge request. */
export function evolverDetail(run) {
  const read = stepOutput(run, 'read-issue');
  const thought = stepOutput(run, 'think');
  return {
    mode: run?.input?.mode ?? thought?.mode ?? 'plan',
    issue: read?.issue ?? { number: run?.input?.issueNumber ?? null, title: run?.input?.issueTitle ?? '' },
    plan: thought?.plan ?? null,
    summary: thought?.summary ?? null,
    edits: thought?.edits ?? [],
    newModelUvl: thought?.newModelUvl ?? null,
    oldModelUvl: thought?.oldModelUvl ?? null,
    mergeRequest: run?.result?.mergeRequest ?? stepOutput(run, 'publish')?.mergeRequest ?? null,
  };
}

const EVOLVERS = ['spl-evolver', 'product-evolver'];
export const isEvolver = (run) => EVOLVERS.includes(run?.agentType);

const WORKING = ['queued', 'running', 'awaiting_approval', 'awaiting_child', 'awaiting_external'];

/**
 * Where a piece of work stands, in the words of the pages: working, failed or cancelled; and once done, by agent: the Harvester
 * proposed (opened an issue) or found it not-for-line; the Product updater updated every product or some broke; an evolver planned an
 * issue or opened its merge request (mr-opened).
 */
export function workOutcome(run) {
  if (WORKING.includes(run?.status)) return 'working';
  if (run?.status === 'failed') return 'failed';
  if (run?.status === 'cancelled' || run?.status === 'superseded') return 'cancelled';
  if (run?.agentType === 'product-updater') return updaterDetail(run).broken.length ? 'broke' : 'updated';
  if (isEvolver(run)) return { implement: 'mr-opened', review: 'suggested' }[evolverDetail(run).mode] ?? 'planned';
  return harvesterDetail(run).issue ? 'proposed' : 'not-for-line';
}

export const OUTCOMES = ['working', 'proposed', 'not-for-line', 'updated', 'broke', 'planned', 'mr-opened', 'suggested', 'failed', 'cancelled'];

/**
 * Which piece of work a run is of, so that its retries go together: the merge request the Harvester or the Product updater looked at,
 * the issue an evolver planned or did, the issue a fix is for. A review is a piece of work of its own.
 */
export function workKey(run) {
  const where = String(run?.scope?.productId ?? run?.scope?.lineId ?? '');
  const input = run?.input ?? {};
  if (isEvolver(run) && input.mode === 'review') return `${run.agentType}|${where}|review:${run._id}`;
  const what = input.issueNumber ?? input.issue?.number ?? (input.mrNumber != null ? `!${input.mrNumber}` : null);
  return what == null ? `${run?.agentType}|run:${run?._id}` : `${run.agentType}|${where}|${what}`;
}

/**
 * The runs grouped by piece of work, newest first: `[{ key, latest, earlier }]`, `latest` the last run on it (what the work came to)
 * and `earlier` the ones before (failed tries, older plans), newest first.
 */
export function groupRuns(runs) {
  const byKey = new Map();
  const newest = [...(runs ?? [])].sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0));
  for (const run of newest) {
    const key = workKey(run);
    if (!byKey.has(key)) byKey.set(key, { key, latest: run, earlier: [] });
    else byKey.get(key).earlier.push(run);
  }
  return [...byKey.values()];
}

/** The pieces of work whose last run failed: a failure a later run on the same work got past no longer counts. */
export const unresolvedFailures = (runs) => groupRuns(runs).filter((g) => workOutcome(g.latest) === 'failed').length;

/** The outcomes an agent's work can have (for its filter). */
export const outcomesFor = (agent) => ({
  harvester: ['working', 'proposed', 'not-for-line', 'failed', 'cancelled'],
  'product-updater': ['working', 'updated', 'broke', 'failed', 'cancelled'],
  'spl-evolver': ['working', 'planned', 'mr-opened', 'suggested', 'failed', 'cancelled'],
  'product-evolver': ['working', 'planned', 'mr-opened', 'suggested', 'failed', 'cancelled'],
}[agent] ?? OUTCOMES);

/** The issues an agent has something to do with: the ones it opened and the ones it has now. */
export const issuesOf = (agent, issues) => (issues ?? []).filter((i) => i.handler === agent || i.openedBy === agent);

const hasLabel = (issue, label) => (issue.labels ?? []).includes(label);

/** The numbers of the Harvester: what it looked at, how that went, and where the issues it opened stand. */
export function harvesterStats(runs, issues) {
  const own = (runs ?? []).filter((r) => r.agentType === 'harvester');
  const count = (outcome) => own.filter((r) => workOutcome(r) === outcome).length;
  const opened = (issues ?? []).filter((i) => i.openedBy === 'harvester');
  return {
    looked: own.length,
    working: count('working'),
    notForLine: count('not-for-line'),
    failed: count('failed'),
    waiting: opened.filter((i) => i.handler === 'harvester' && i.stage === 'waiting').length,
    accepted: opened.filter((i) => hasLabel(i, 'harvest::accepted')).length,
    closed: opened.filter((i) => i.stage === 'closed').length,
  };
}

/**
 * The numbers each agent shows, in order: `[{ key, n, attention?, bad? }]` (key: `labels.agents_stat_<key>`), from its runs and the
 * issues (all of them, classified: see the service's issueStage.js). The ones a person should look at say so.
 */
export function agentStats(agent, runs, issues) {
  const own = (runs ?? []).filter((r) => r.agentType === agent);
  const count = (outcome) => own.filter((r) => workOutcome(r) === outcome).length;
  // the issues it has now that wait on a person, and the ones a person said yes to
  const mine = (issues ?? []).filter((i) => i.handler === agent);
  const waiting = mine.filter((i) => i.stage === 'waiting').length;
  const accepted = agent === 'product-updater'
    ? mine.filter((i) => hasLabel(i, 'update::fixed')).length
    : mine.filter((i) => ['working', 'review'].includes(i.stage) || (i.stage === 'closed' && hasLabel(i, 'plan::in-review'))).length;
  const stat = (key, n, flags = {}) => ({ key, n, ...flags });
  // (what failed and was not got past later: a retry that worked clears it)
  const failures = unresolvedFailures(own);
  const failed = stat('failed', failures, { bad: failures > 0 });

  if (agent === 'harvester') {
    const h = harvesterStats(runs, issues);
    return [stat('looked', h.looked), stat('waiting', h.waiting, { attention: h.waiting > 0 }), stat('accepted', h.accepted), stat('not_for_line', h.notForLine), failed];
  }
  if (agent === 'product-updater') {
    const sum = (f) => own.reduce((n, r) => n + f(updaterDetail(r)), 0);
    return [
      stat('changes_taken', own.length),
      stat('products_updated', sum((d) => d.clean.length)),
      stat('products_broke', sum((d) => d.broken.length), { attention: sum((d) => d.broken.length) > 0 }),
      stat('fixes_waiting', waiting, { attention: waiting > 0 }),
      stat('fixed', accepted),
      failed,
    ];
  }
  // (a review works on no issue: it opens its suggestions)
  const issuesWorked = new Set(own.filter((r) => r.input?.mode !== 'review').map((r) => `${r.scope?.productId ?? r.scope?.lineId}#${r.input?.issueNumber}`)).size;
  return [
    stat('issues_worked', issuesWorked),
    stat('plans_waiting', waiting, { attention: waiting > 0 }),
    stat('approved', accepted),
    stat('mrs_opened', count('mr-opened')),
    failed,
  ];
}

// `read-merge-request` → `Read merge request`
export const stepTitle = (name) => {
  const text = String(name ?? '').replace(/[_-]+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const summaryOf = (output) => {
  if (output == null) return '';
  if (typeof output === 'string') return output;
  return output.summaryLine ?? output.summary ?? output.message ?? output.note ?? '';
};

const FINISHED = ['done', 'failed', 'cancelled', 'superseded'];

/**
 * The run told in order: when and why it started, each step with what it found, and how it ended. An entry without a time takes the
 * one before it, so it keeps its place.
 */
export function runHistory(run) {
  if (!run) return [];
  const items = [{ kind: 'created', at: run.createdAt, trigger: run.trigger?.kind ?? 'manual' }];
  for (const step of run.steps ?? []) {
    items.push({
      kind: 'step',
      at: step.startedAt ?? step.endedAt,
      title: stepTitle(step.name),
      status: step.status,
      durationMs: step.durationMs,
      text: summaryOf(step.outputSummary),
      error: step.error,
    });
  }
  if (FINISHED.includes(run.status)) items.push({ kind: 'ended', at: run.updatedAt, status: run.status, error: run.error });

  let last = run.createdAt;
  return items
    .map((item, order) => {
      last = item.at ?? last;
      return { ...item, at: last, order };
    })
    .sort((a, b) => new Date(a.at ?? 0) - new Date(b.at ?? 0) || a.order - b.order)
    .map(({ order, ...item }) => item);
}

/**
 * A unified diff (what the host gives for each file of a merge request) as rows to show: hunk headers, and lines added, removed or
 * kept, each with its number on the old and the new side.
 */
export function parsePatch(patch) {
  const rows = [];
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  for (const line of String(patch ?? '').split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    // the git header before the first hunk only repeats the file's path, which the view already shows
    if (!hunk && !inHunk && /^(diff |index |--- |\+\+\+ |new file mode|deleted file mode|similarity |rename (from|to) )/.test(line)) continue;
    if (hunk) {
      inHunk = true;
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      rows.push({ type: 'hunk', text: line });
    // inside a hunk a line that starts with +++ or --- is one added or removed that starts with ++ or --
    } else if (line.startsWith('+') && (inHunk || !line.startsWith('+++'))) {
      rows.push({ type: 'add', text: line.slice(1), new: newNo++ });
    } else if (line.startsWith('-') && (inHunk || !line.startsWith('---'))) {
      rows.push({ type: 'del', text: line.slice(1), old: oldNo++ });
    } else if (line.startsWith('\\') || line.startsWith('…') || line.startsWith('diff ') || line.startsWith('+++') || line.startsWith('---')) {
      rows.push({ type: 'note', text: line });
    } else if (line !== '' || rows.length) {
      rows.push({ type: 'ctx', text: line.startsWith(' ') ? line.slice(1) : line, old: oldNo++, new: newNo++ });
    }
  }
  // a patch ends with a newline: not a line of the file
  while (rows.length && rows.at(-1).type === 'ctx' && rows.at(-1).text === '') rows.pop();
  return rows;
}
