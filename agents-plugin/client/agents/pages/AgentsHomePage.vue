<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';

import { AGENTS } from '../agentsCatalog.js';
import HelpPopover from '../components/agents/HelpPopover.vue';
import AgentLoop from '../components/agents/AgentLoop.vue';
import AgentWorkTable from '../components/agents/AgentWorkTable.vue';
import IssueDrawer from '../components/agents/IssueDrawer.vue';
import IssuesTable from '../components/agents/IssuesTable.vue';
import RunDrawer from '../components/agents/RunDrawer.vue';
import SkeletonRows from '../components/agents/SkeletonRows.vue';
import { agentStats, workOutcome } from '../components/agents/runDetail.js';
import { relativeAge } from '../components/activity/format.js';
import { useAgentWork } from '../composables/useAgentWork.js';
import { scope } from '../stores/scope.js';

/**
 * The agents at a glance: what waits for a person first; then the four agents, as the loop they make between the line and its
 * products beside each one's numbers (pointing at an arrow lights up its card, and the other way round); then the issues (where each
 * stands, which agent has it), each opening in a side panel with its conversation and what the agents did on it; and what the agents
 * did, run by run.
 */
const router = useRouter();
const route = useRoute();
const { t } = useI18n();

const { runs, issues, productNames, lineNames, loading, error, refreshIssues } = useAgentWork({ error: t('labels.agents_load_error') });

const MAX_ESPERA = 6;
const esperando = computed(() => issues.value.filter((i) => i.stage === 'waiting'));

// the numbers of each agent; each says what it means, and the ones to look at stand out
const cifras = computed(() => Object.fromEntries(AGENTS.map((a) => [a.id, agentStats(a.id, runs.value, issues.value)])));
const trabajando = computed(() => runs.value.filter((r) => workOutcome(r) === 'working').length);
// each card, at a glance: what waits for you, how much the agent did, and what failed (the rest is on its page)
const WAITING = ['waiting', 'fixes_waiting', 'plans_waiting'];
const resumen = computed(() => Object.fromEntries(AGENTS.map((a) => {
  const stats = cifras.value[a.id] ?? [];
  return [a.id, { waiting: stats.find((c) => WAITING.includes(c.key)) ?? null, activity: stats[0] ?? { key: 'looked', n: 0 }, failed: stats.find((c) => c.key === 'failed') ?? null }];
})));
// how many issues of each agent wait for a person (on its arrow of the loop)
const esperanPorAgente = computed(() => Object.fromEntries(AGENTS.map((a) => [a.id, esperando.value.filter((i) => i.handler === a.id).length])));
// the agent pointed at, on the loop or on its card: both light up
const vivo = ref(null);

const abrirAgente = (id) => router.push({ name: 'agente', params: { agent: id } });
const lado = (where) => (where === 'spl' ? 'SPL' : t('labels.agents_node_product'));
const agentName = (id) => t(`labels.agent_${AGENTS.find((a) => a.id === id)?.key}_name`);

// ── an issue in its panel ──
const issueAbierta = ref(null);
const panelIssue = ref(false);
const keyOf = (i) => (i ? `${i.where.kind}:${i.where.id}#${i.number}` : null);
function abrirIssue(issue) {
  issueAbierta.value = issue;
  panelIssue.value = true;
}

// an issue named in the address (`?issue=line:<id>#4`, from LINEA's home) opens once the issues are read
watch(() => [route.query.issue, issues.value.length], ([wanted]) => {
  if (!wanted || panelIssue.value) return;
  const found = issues.value.find((i) => keyOf(i) === wanted);
  if (found) abrirIssue(found);
}, { immediate: true });

// ── a run in its panel (from the table below, or from an issue's panel, on top of it) ──
const runAbierto = ref(null);
const panelRun = ref(false);
// what the service says about it while it is open
const runVivo = computed(() => runs.value.find((r) => String(r._id) === String(runAbierto.value?._id)) ?? runAbierto.value);
function abrirRun(run) {
  runAbierto.value = run;
  panelRun.value = true;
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
  panelRun.value = false;
}
</script>

<template>
  <div class="inicio">
    <header class="inicio__cab">
      <h1 class="inicio__titulo">{{ t('labels.agents_home_title') }}</h1>
      <!-- what the agents are for: there for whoever needs it, out of the way of what waits -->
      <HelpPopover><p class="inicio__intro">{{ t('labels.agents_home_intro') }}</p></HelpPopover>
    </header>

    <section class="inicio__espera">
        <div class="inicio__seccab">
          <h2 class="rotulo">{{ t('labels.agents_waiting_title') }}</h2>
          <span v-if="esperando.length" class="inicio__cuenta">{{ esperando.length }}</span>
          <span v-if="trabajando" class="inicio__trabajando"><i class="pi pi-spin pi-spinner" aria-hidden="true"></i> {{ t('labels.agents_working_now', { n: trabajando }) }}</span>
        </div>
        <p v-if="error" class="inicio__error">{{ error }}</p>
        <SkeletonRows v-else-if="loading && !issues.length" :rows="3" :columns="['100px', '1fr', '90px', '40px']" />
        <p v-else-if="!esperando.length" class="inicio__vacio inicio__vacio--caja"><i class="pi pi-check-circle" aria-hidden="true"></i> {{ t('labels.agents_waiting_none') }}</p>
        <ul v-else class="espera">
          <li v-for="i in esperando.slice(0, MAX_ESPERA)" :key="keyOf(i)">
            <button type="button" class="espera__fila" @click="abrirIssue(i)">
              <span class="espera__agente">{{ agentName(i.handler) }}</span>
              <span class="espera__titulo">{{ i.title }} <span class="espera__numero">#{{ i.number }}</span></span>
              <!-- named in full: two lines can have issues with the same title -->
              <span class="espera__donde">{{ i.where.kind === 'line' ? i.where.name : `${i.where.name} · ${i.where.line?.name ?? ''}` }}</span>
              <span class="espera__cuando">{{ relativeAge(i.updatedAt) }}</span>
            </button>
          </li>
          <li v-if="esperando.length > MAX_ESPERA" class="espera__mas">{{ t('labels.agents_more_waiting', { n: esperando.length - MAX_ESPERA }) }}</li>
        </ul>
    </section>

    <!-- the four agents: the loop they make, and each one's numbers beside it; pointing at one lights up the other -->
    <section class="inicio__seccion">
      <h2 class="rotulo">{{ t('labels.agents_the_four') }}</h2>
      <div class="equipo">
        <figure class="equipo__lazo" :aria-label="t('labels.agents_loop_aria')">
          <AgentLoop :highlight="vivo" :waiting="esperanPorAgente" @open="abrirAgente" @hover="vivo = $event" />
          <figcaption class="inicio__leyenda"><i class="pi pi-user" aria-hidden="true"></i> {{ t('labels.agents_loop_legend') }}</figcaption>
        </figure>
        <div class="tarjetas">
          <RouterLink
            v-for="a in AGENTS"
            :key="a.id"
            :to="{ name: 'agente', params: { agent: a.id } }"
            class="tarjeta"
            :class="{ 'tarjeta--viva': vivo === a.id }"
            :title="t(`labels.agent_${a.key}_goal`)"
            @mouseenter="vivo = a.id"
            @mouseleave="vivo = null"
            @focus="vivo = a.id"
            @blur="vivo = null"
          >
            <div class="tarjeta__cab">
              <i :class="a.icon" class="tarjeta__icono" aria-hidden="true"></i>
              <span class="tarjeta__nombre">{{ t(`labels.agent_${a.key}_name`) }}</span>
              <span class="tarjeta__ruta">{{ lado(a.from) }} → {{ lado(a.to) }}</span>
            </div>
            <div class="resumen">
              <p v-if="loading && !runs.length" class="resumen__espera">—</p>
              <p v-else-if="resumen[a.id].waiting?.n" class="resumen__espera resumen__espera--si">
                <span class="resumen__n">{{ resumen[a.id].waiting.n }}</span> {{ t(`labels.agents_stat_${resumen[a.id].waiting.key}`) }}
              </p>
              <p v-else class="resumen__espera">{{ t('labels.agents_card_nothing_waits') }}</p>
              <p class="resumen__linea">
                <span>{{ resumen[a.id].activity.n }} {{ t(`labels.agents_stat_${resumen[a.id].activity.key}`) }}</span>
                <span v-if="resumen[a.id].failed?.n" class="resumen__mal">· {{ resumen[a.id].failed.n }} {{ t('labels.agents_stat_failed') }}</span>
              </p>
            </div>
          </RouterLink>
        </div>
      </div>
    </section>

    <section class="inicio__seccion">
      <h2 class="rotulo">{{ t('labels.agents_issues_section') }}</h2>
      <IssuesTable :issues="issues" :loading="loading" :show-line="!scope.lineId" :selected-key="panelIssue ? keyOf(issueAbierta) : null" @select="abrirIssue" />
    </section>

    <section class="inicio__seccion">
      <h2 class="rotulo">{{ t('labels.agents_all_work') }}</h2>
      <AgentWorkTable :runs="runs" :product-names="productNames" :line-names="lineNames" :selected-id="panelRun ? String(runAbierto?._id) : null" :loading="loading" @select="abrirRun" />
    </section>

    <IssueDrawer v-model="panelIssue" :issue="issueAbierta" @open-run="abrirRun" @changed="refreshIssues" />
    <RunDrawer v-model="panelRun" :run="runVivo" :product-names="productNames" :line-names="lineNames" @open-issue="abrirIssueDe" />
  </div>
</template>

<style scoped>
.inicio {
  display: flex;
  flex-direction: column;
  gap: 28px;
  max-width: 1280px;
  margin: 0 auto;
  padding: 24px 24px 40px;
}

.inicio__cab {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}

.inicio__titulo {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  color: var(--p-text-color);
}

.inicio__intro {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--p-text-secondary-color);
}

/* the loop at a size it reads at, the four cards beside it; one above the other when narrow */
.equipo {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* (drawn at its own size: wider would only make the empty space around it grow) */
.equipo__lazo :deep(.lazo) {
  max-width: 760px;
}

.equipo__lazo {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 8px;
  margin: 0;
  padding: 18px 20px 14px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 10px;
  background: var(--p-content-background);
}

.inicio__leyenda {
  margin: 0;
  font-size: 12px;
  text-align: center;
  color: var(--p-text-muted-color);
}

.resumen {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px solid var(--p-content-border-color);
}

.resumen p {
  margin: 0;
}

.resumen__espera {
  font-size: 13px;
  color: var(--p-text-muted-color);
}

.resumen__espera--si {
  color: var(--status-warn);
  font-weight: 600;
}

.resumen__n {
  font-size: 20px;
  font-variant-numeric: tabular-nums;
}

.resumen__linea {
  font-size: 12px;
  color: var(--p-text-secondary-color);
}

.resumen__mal {
  color: var(--status-bad);
}

.tarjeta--viva {
  border-color: var(--p-agent-color);
  box-shadow: 0 0 0 1px var(--p-agent-color);
}

.inicio__vacio--caja {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px;
  border: 1px dashed var(--p-content-border-color);
  border-radius: 8px;
}

.inicio__vacio--caja .pi {
  color: var(--status-ok);
}

.inicio__espera,
.inicio__seccion {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.inicio__seccab {
  display: flex;
  align-items: center;
  gap: 8px;
}

h2 {
  margin: 0;
  line-height: 22px;
}

.inicio__cuenta {
  padding: 0 7px;
  border-radius: 999px;
  background: var(--p-agent-highlight-soft);
  font-size: 11px;
  font-weight: 600;
  color: var(--p-agent-color);
}

.inicio__trabajando {
  margin-left: auto;
  font-size: 12px;
  color: var(--p-agent-color);
}

.inicio__vacio {
  margin: 0;
  padding: 10px 0;
  font-size: 12.5px;
  color: var(--p-text-muted-color);
}

.espera {
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  background: var(--p-content-background);
}

.espera li + li {
  border-top: 1px solid var(--p-content-border-color);
}

.espera__fila {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 12px;
  border: 0;
  border-left: 3px solid var(--p-agent-color);
  background: transparent;
  font: inherit;
  font-size: 12.5px;
  text-align: left;
  color: var(--p-text-color);
  cursor: pointer;
}

.espera__fila:hover {
  background: var(--hover-veil);
}

.espera__agente {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--p-agent-color);
}

.espera__titulo {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.espera__numero,
.espera__donde,
.espera__cuando,
.espera__mas {
  font-size: 11.5px;
  color: var(--p-text-muted-color);
  white-space: nowrap;
}

.espera__mas {
  padding: 7px 12px;
}

.inicio__error {
  margin: 0;
  font-size: 12.5px;
  color: var(--status-bad);
}

.tarjetas {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 1100px) {
  .tarjetas {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 560px) {
  .tarjetas {
    grid-template-columns: minmax(0, 1fr);
  }
}

.tarjeta {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 10px;
  background: var(--p-content-background);
  text-decoration: none;
  color: inherit;
}

.tarjeta:hover {
  border-color: var(--p-agent-color);
}

.tarjeta__cab {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
}

.tarjeta__icono {
  font-size: 13px;
  color: var(--p-agent-color);
}


.tarjeta__nombre {
  font-size: 14px;
  font-weight: 600;
  color: var(--p-text-color);
}

.tarjeta__ruta {
  font-size: 11.5px;
  color: var(--p-text-muted-color);
}

.cifras {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(58px, 1fr));
  gap: 6px;
  margin: auto 0 0;
  padding-top: 8px;
  border-top: 1px solid var(--p-content-border-color);
}

.cifra {
  display: flex;
  flex-direction: column;
}

.cifra__n {
  order: -1;
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--p-text-color);
}

.cifra__que {
  font-size: 10.5px;
  line-height: 1.3;
  color: var(--p-text-muted-color);
}

.cifra--aviso .cifra__n {
  color: var(--p-agent-color);
}

.cifra--mal .cifra__n {
  color: var(--status-bad);
}
</style>
