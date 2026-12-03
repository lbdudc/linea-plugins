import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

import agentApi from '../api/agentApi.js';
import { setWaiting } from '../navBadge.js';
import { RUN_TYPE } from '../agentsCatalog.js';
import { socket } from '../boot/ws.js';
import { scope } from '../stores/scope.js';

const AGENT_TYPES = new Set(Object.values(RUN_TYPE));

/**
 * What the agents did and the issues, for the line of the top bar (or every line), with the names of the products and
 * lines to show them by. It follows the runs live while the page is open, and reloads when the line changes.
 */
export function useAgentWork({ error: errorText } = {}) {
  const runs = ref([]);
  // the issues of the lines and products, each with where it stands in the agents' flow
  const issues = ref([]);
  const productNames = ref({});
  const lineNames = ref({});
  const loading = ref(false);
  const error = ref('');

  // the tab's count is of every line: only a page of every line can tell it
  const countWaiting = (found) => { if (!scope.lineId) setWaiting(found.filter((i) => i.stage === 'waiting').length); };
  // The service keeps the listing a while; `fresh` asks LINEA again, after something changed the issues. An older listing comes at
  // once, marked `stale`, while the service reads it again: it is shown, and replaced when the new one is read.
  const loadIssues = async ({ fresh = false } = {}) => {
    const lineId = scope.lineId;
    const answer = (await agentApi.listIssues({ lineId, fresh }).catch(() => ({ issues: [] })));
    const found = answer.issues ?? [];
    countWaiting(found);
    if (answer.stale && !fresh) {
      agentApi.listIssues({ lineId, fresh: true })
        .then((again) => { if (scope.lineId === lineId && again?.issues) { issues.value = again.issues; countWaiting(again.issues); } })
        .catch(() => {});
    }
    return found;
  };
  const refreshIssues = async () => { issues.value = await loadIssues({ fresh: true }); };

  async function reload() {
    loading.value = true;
    error.value = '';
    // each shown as soon as it comes: a slow one (the names, say) does not hold the others back
    const names = Promise.all([
      agentApi.listEnrolledProducts().catch(() => []).then((productos) => {
        productNames.value = Object.fromEntries((productos ?? []).map((p) => [String(p._id ?? p.id), p.name]));
      }),
      agentApi.listLines().catch(() => []).then((lineas) => {
        lineNames.value = Object.fromEntries((lineas ?? []).map((l) => [String(l.id ?? l._id), l.name]));
      }),
    ]);
    try {
      await Promise.all([
        agentApi.listRuns({ lineId: scope.lineId }).then((lista) => { runs.value = (lista ?? []).filter((r) => AGENT_TYPES.has(r.agentType)); }),
        loadIssues().then((found) => { issues.value = found; }),
      ]);
      await names;
    } catch (e) {
      error.value = e?.response?.data?.error ?? errorText ?? 'error';
    } finally {
      loading.value = false;
    }
  }

  // what the service says about a run while the page is open
  const onRun = ({ run } = {}) => {
    if (!run || !AGENT_TYPES.has(run.agentType)) return;
    if (scope.lineId && String(run.scope?.lineId) !== String(scope.lineId)) return;
    const i = runs.value.findIndex((r) => r._id === run._id);
    if (i >= 0) runs.value[i] = { ...runs.value[i], ...run };
    else runs.value.unshift(run);
    // a run that finished may have opened, answered or relabelled an issue
    if (run.status === 'done') refreshIssues().catch(() => {});
  };

  onMounted(() => {
    reload();
    socket.on('agent-run', onRun);
  });
  onBeforeUnmount(() => socket.off('agent-run', onRun));
  watch(() => scope.lineId, reload);

  return { runs, issues, productNames, lineNames, loading, error, reload, refreshIssues };
}
