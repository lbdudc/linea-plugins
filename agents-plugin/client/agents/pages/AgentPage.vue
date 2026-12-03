<script setup>
import Button from 'primevue/button';
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';

import agentApi from '../api/agentApi.js';
import { RUN_TYPE, agentById } from '../agentsCatalog.js';
import HelpPopover from '../components/agents/HelpPopover.vue';
import IssueDrawer from '../components/agents/IssueDrawer.vue';
import IssuesTable from '../components/agents/IssuesTable.vue';
import AgentWorkTable from '../components/agents/AgentWorkTable.vue';
import AgentSchedule from '../components/agents/AgentSchedule.vue';
import RunDrawer from '../components/agents/RunDrawer.vue';
import { agentStats, workOutcome } from '../components/agents/runDetail.js';
import { useAgentWork } from '../composables/useAgentWork.js';
import { notify } from '../notify.js';
import { scope } from '../stores/scope.js';

/**
 * One agent: what starts it, what it works on, what it is for and what the person does; what it can be asked (look now, and for an
 * evolver, suggest improvements now) and its configuration, together; when it looks on its own and with which model; its numbers,
 * each showing what it counts in the tables below; the issues it opened or has, each opening with its conversation and the agents'
 * work on it; everything it did, each piece opening in a side panel.
 */
const route = useRoute();
const router = useRouter();
const { t } = useI18n();

const agent = computed(() => agentById(route.params.agent));
const runType = computed(() => RUN_TYPE[agent.value?.id] ?? null);
const lado = (where) => (where === 'spl' ? 'SPL' : t('labels.agents_node_product'));

const work = useAgentWork({ error: t('labels.agents_load_error') });
const { productNames, lineNames, loading, error, reload, refreshIssues } = work;
const runs = computed(() => work.runs.value.filter((r) => r.agentType === runType.value));
// all the issues: the table and the numbers pick this agent's
const issues = computed(() => work.issues.value);

// its numbers, with what it has on its hands right now first
const cifras = computed(() => {
  const working = runs.value.filter((r) => workOutcome(r) === 'working').length;
  return [{ key: 'working', n: working }, ...agentStats(agent.value?.id, runs.value, issues.value)];
});

// ── a number shows what it counts: the issues waiting for a person, or the work that came to that ──
const STAT_FILTER = {
  working: { work: 'working' },
  waiting: { waiting: true },
  plans_waiting: { waiting: true },
  fixes_waiting: { waiting: true },
  failed: { work: 'failed' },
  not_for_line: { work: 'not-for-line' },
  mrs_opened: { work: 'mr-opened' },
  products_broke: { work: 'broke' },
  products_updated: { work: 'updated' },
  looked: { work: null },
  changes_taken: { work: null },
  issues_worked: { work: null },
};
const soloEsperan = ref(false);
const resultado = ref(null);
const issuesRef = ref(null);
const trabajoRef = ref(null);
const activa = (key) => {
  const f = STAT_FILTER[key];
  if (!f) return false;
  return f.waiting ? soloEsperan.value : f.work != null && resultado.value === f.work;
};
function verCifra(key) {
  const f = STAT_FILTER[key];
  if (!f) return;
  if (f.waiting) {
    soloEsperan.value = !soloEsperan.value;
    issuesRef.value?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  } else {
    resultado.value = resultado.value === f.work ? null : f.work;
    trabajoRef.value?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }
}

// ── an issue in its panel ──
const issueAbierta = ref(null);
const panelIssue = ref(false);
const keyOf = (i) => (i ? `${i.where.kind}:${i.where.id}#${i.number}` : null);
function abrirIssue(issue) {
  issueAbierta.value = issue;
  panelIssue.value = true;
}

// ── a run in its panel (from the table, or from an issue's panel, on top of it) ──
const runAbierto = ref(null);
const panel = ref(false);
// what the service says about it while it is open
const abierto = computed(() => work.runs.value.find((r) => String(r._id) === String(runAbierto.value?._id)) ?? runAbierto.value);
const abiertoId = computed(() => (runAbierto.value ? String(runAbierto.value._id) : null));
function abrir(run) {
  runAbierto.value = run;
  panel.value = true;
}

// an issue a run worked on (from the run's panel): as the list has it, or as the run says, until its panel reads it
function abrirIssueDe(target) {
  const found = issues.value.find((i) => i.where.kind === target.kind && String(i.where.id) === target.id && i.number === target.number);
  const lineName = lineNames.value[target.lineId] ?? '';
  abrirIssue(found ?? {
    where: { kind: target.kind, id: target.id, name: target.kind === 'line' ? lineName : (productNames.value[target.id] ?? ''), line: { id: target.lineId, name: lineName } },
    number: target.number,
    title: target.title,
    webUrl: target.webUrl,
    labels: [],
    stage: 'none',
  });
  panel.value = false;
}

// ── the agent looks now at what it works on ──
const horario = ref(null);
const buscando = ref(false);
async function buscar() {
  buscando.value = true;
  try {
    const { started, skipped, fixes = [] } = await agentApi.scan({ agent: agent.value.id, lineId: scope.lineId });
    const n = started.length + fixes.length;
    notify({
      type: n ? 'positive' : 'info',
      message: n ? t('labels.agents_scan_started', { n }, n) : t('labels.agents_scan_nothing'),
    });
    if (skipped.length) notify({ type: 'warning', message: t('labels.agents_scan_skipped', { n: skipped.length }, skipped.length) });
    await Promise.all([reload(), refreshIssues()]);
    horario.value?.load();
  } catch (e) {
    notify({ type: 'negative', message: e?.response?.data?.error ?? t('labels.agents_load_error') });
  } finally {
    buscando.value = false;
  }
}

// ── an evolver suggests improvements now (its review of the line, or of its products) ──
const esEvolver = computed(() => ['spl-evolver', 'product-evolver'].includes(agent.value?.id));
const revisando = ref(false);
async function revisar() {
  revisando.value = true;
  try {
    const { started } = await agentApi.review({ agent: agent.value.id, lineId: scope.lineId });
    notify(started.length
      ? { type: 'positive', message: t('labels.agents_review_started', { n: started.length }) }
      : { type: 'info', message: t('labels.agents_review_busy') });
    await reload();
    horario.value?.load();
  } catch (e) {
    notify({ type: 'negative', message: e?.response?.data?.error ?? t('labels.agents_load_error') });
  } finally {
    revisando.value = false;
  }
}

// its part of the Configuration page
const configurar = () => router.push({ name: 'agentes-config', query: { agent: agent.value.id } });
</script>

<template>
  <div v-if="agent" class="agente">
    <header class="agente__cab">
      <div class="agente__titulo">
        <i :class="agent.icon" class="agente__icono" aria-hidden="true"></i>
        <h1>{{ t(`labels.agent_${agent.key}_name`) }}</h1>
        <span class="agente__ruta">{{ lado(agent.from) }} → {{ lado(agent.to) }}</span>
        <!-- what the agent is for and how it works: there for whoever needs it, out of the way of its work -->
        <HelpPopover>
          <p class="agente__meta">{{ t(`labels.agent_${agent.key}_goal`) }}</p>
          <dl class="ficha">
            <div class="ficha__dato">
              <dt><i class="pi pi-bolt" aria-hidden="true"></i> {{ t('labels.agents_when') }}</dt>
              <dd>{{ t(`labels.agent_${agent.key}_trigger`) }}</dd>
            </div>
            <div class="ficha__dato">
              <dt><i class="pi pi-box" aria-hidden="true"></i> {{ t('labels.agents_works_on') }}</dt>
              <dd>{{ t(`labels.agent_${agent.key}_subject`) }}</dd>
            </div>
            <div class="ficha__dato">
              <dt><i class="pi pi-flag" aria-hidden="true"></i> {{ t('labels.agents_does') }}</dt>
              <dd>{{ t(`labels.agent_${agent.key}_does`) }}</dd>
            </div>
            <div class="ficha__dato">
              <dt><i class="pi pi-user" aria-hidden="true"></i> {{ t('labels.agents_you_do') }}</dt>
              <dd>{{ t(`labels.agent_${agent.key}_you`) }}</dd>
            </div>
          </dl>
        </HelpPopover>
      </div>
    </header>

    <div class="agente__acciones">
      <!-- what it looks at, on hover -->
      <Button
        :label="t(`labels.agent_${agent.key}_scan`)"
        icon="pi pi-search"
        :loading="buscando"
        :title="`${t(`labels.agent_${agent.key}_scan_hint`)} ${scope.lineId ? t('labels.agents_scan_in_line') : t('labels.agents_scan_in_all')}`"
        @click="buscar"
      />
      <Button
        v-if="esEvolver"
        :label="t('labels.agents_review_now')"
        icon="pi pi-lightbulb"
        severity="secondary"
        outlined
        :loading="revisando"
        :disabled="!scope.lineId"
        :title="scope.lineId ? null : t('labels.agents_review_pick_line')"
        @click="revisar"
      />
      <Button :label="t('labels.agents_configure')" icon="pi pi-sliders-h" severity="secondary" text class="agente__configurar" @click="configurar" />
    </div>
    <AgentSchedule ref="horario" :agent="agent" :line-id="scope.lineId" :line-name="lineNames[scope.lineId] ?? ''" class="agente__horario" />

    <p v-if="error" class="agente__error">{{ error }}</p>

    <dl class="cifras">
      <div
        v-for="c in cifras"
        :key="c.key"
        class="cifra"
        :class="{ 'cifra--aviso': c.attention, 'cifra--mal': c.bad, 'cifra--boton': STAT_FILTER[c.key], 'cifra--activa': activa(c.key) }"
        :role="STAT_FILTER[c.key] ? 'button' : null"
        :tabindex="STAT_FILTER[c.key] ? 0 : null"
        :aria-pressed="STAT_FILTER[c.key] ? activa(c.key) : null"
        :title="STAT_FILTER[c.key] ? t(STAT_FILTER[c.key].waiting ? 'labels.agents_stat_show_issues' : 'labels.agents_stat_show_work') : null"
        @click="verCifra(c.key)"
        @keydown.enter.prevent="verCifra(c.key)"
        @keydown.space.prevent="verCifra(c.key)"
      >
        <dd class="cifra__n">{{ loading && !runs.length ? '—' : c.n }}</dd>
        <dt class="cifra__que">{{ t(`labels.agents_stat_${c.key}`) }}</dt>
      </div>
    </dl>

    <section ref="issuesRef" class="agente__seccion">
      <h2 class="rotulo">{{ t('labels.agents_issues_title') }}</h2>
      <IssuesTable v-model:waiting-only="soloEsperan" :issues="issues" :agent="agent.id" :loading="loading" :show-line="!scope.lineId" :selected-key="panelIssue ? keyOf(issueAbierta) : null" @select="abrirIssue" />
    </section>

    <section ref="trabajoRef" class="agente__seccion">
      <h2 class="rotulo">{{ t('labels.agents_runs_title') }}</h2>
      <AgentWorkTable v-model:outcome="resultado" :runs="runs" :product-names="productNames" :line-names="lineNames" :agent="agent.id" :selected-id="panel ? abiertoId : null" :loading="loading" @select="abrir" />
    </section>

    <IssueDrawer v-model="panelIssue" :issue="issueAbierta" @open-run="abrir" @changed="refreshIssues" />
    <RunDrawer v-model="panel" :run="abierto" :product-names="productNames" :line-names="lineNames" @open-issue="abrirIssueDe" />
  </div>
  <p v-else class="agente agente__error">{{ t('labels.agents_unknown') }}</p>
</template>

<style scoped>
.agente__horario {
  margin: 12px 0 18px;
}

.agente {
  display: flex;
  flex-direction: column;
  gap: 22px;
  max-width: 1280px;
  margin: 0 auto;
  padding: 24px 24px 40px;
}

.agente__titulo {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}

.agente__titulo h1 {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  color: var(--p-text-color);
}

.agente__icono {
  font-size: 16px;
  color: var(--p-agent-color);
}

.agente__ruta {
  font-size: 13px;
  color: var(--p-text-muted-color);
}


.agente__meta {
  margin: 0 0 12px;
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--p-text-secondary-color);
}

.ficha {
  display: grid;
  grid-template-columns: repeat(2, minmax(220px, 300px));
  gap: 12px;
  margin: 0;
}

.ficha__dato {
  padding: 12px 14px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  background: var(--p-content-background);
}

.ficha__dato dt {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--p-text-dim-color);
}

.ficha__dato dd {
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--p-text-color);
}

.agente__acciones {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.agente__seccion {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.agente__seccion h2 {
  margin: 0;
}

.cifras {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 12px;
  margin: 0;
}

.cifra {
  display: flex;
  flex-direction: column;
  padding: 12px 14px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  background: var(--p-content-background);
}

.cifra__n {
  order: -1;
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--p-text-color);
}

.cifra__que {
  font-size: 11.5px;
  color: var(--p-text-muted-color);
}

.cifra--boton {
  cursor: pointer;
}

.cifra--boton:hover,
.cifra--boton:focus-visible {
  border-color: var(--p-agent-color);
  outline: none;
}

.cifra--activa {
  border-color: var(--p-agent-color);
  background: var(--p-agent-highlight-soft);
}

.agente__configurar {
  margin-left: auto;
}

.cifra--aviso .cifra__n {
  color: var(--p-agent-color);
}

.cifra--mal .cifra__n {
  color: var(--status-bad);
}

.agente__error {
  margin: 0;
  font-size: 12.5px;
  color: var(--status-bad);
}

</style>
