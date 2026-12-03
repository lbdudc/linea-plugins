/**
 * What the knowledge chat is told about one run, when a person asks about it from the run's panel: its steps, what it
 * proposed (file by file, before and after) and what was decided. Long texts are cut so a big run still fits a prompt.
 */

const STEP_TEXT_MAX = 1500;
const FILE_TEXT_MAX = 6000;
const MARKDOWN_MAX = 4000;
const PROPOSAL_FILES_MAX = 20;

const cut = (value, max) => {
  if (value == null) return undefined;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > max ? `${text.slice(0, max)}… [${text.length - max} more characters]` : text;
};

// the files a proposal (the resolver's fix) writes, before and after
const proposalFiles = (body) => (body?.fileEdits ?? []).slice(0, PROPOSAL_FILES_MAX).map((edit) => ({
  path: edit.path,
  action: edit.action ?? 'update',
  before: cut(edit.oldContent ?? '', FILE_TEXT_MAX),
  after: cut(edit.newContent ?? '', FILE_TEXT_MAX),
}));

export function runDigest(run) {
  if (!run) return null;
  return {
    id: String(run._id),
    agentType: run.agentType,
    status: run.status,
    trigger: run.trigger?.kind,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    error: run.error,
    steps: (run.steps ?? []).map((s) => ({
      name: s.name,
      kind: s.kind,
      status: s.status,
      input: cut(s.inputSummary, STEP_TEXT_MAX),
      output: cut(s.outputSummary, STEP_TEXT_MAX),
      error: s.error,
    })),
    proposals: (run.proposals ?? []).map((p) => ({
      kind: p.kind,
      title: p.body?.title,
      summary: cut(p.body?.markdown, MARKDOWN_MAX),
      decision: p.decision ?? 'pending',
      decidedAt: p.decidedAt,
      versions: (p.body?.versions ?? []).map((v) => ({ label: v.label, at: v.at })),
      files: proposalFiles(p.body),
    })),
  };
}
