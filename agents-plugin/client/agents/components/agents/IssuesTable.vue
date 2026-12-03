<script setup>
import Button from 'primevue/button';
import Column from 'primevue/column';
import DataTable from 'primevue/datatable';
import Select from 'primevue/select';
import ToggleSwitch from 'primevue/toggleswitch';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { AGENTS } from '../../agentsCatalog.js';
import { relativeAge } from '../activity/format.js';
import SkeletonRows from './SkeletonRows.vue';
import StageChip from './StageChip.vue';
import StageLegend from './StageLegend.vue';
import { STAGE_ORDER } from './stages.js';
import { mergeRequestRoute } from './mergeRequestLink.js';

/**
 * The issues of the lines and products, each with where it stands in the agents' flow (its stage), the agent that has it and the one
 * that opened it. Filters by agent (or none), place, stage, and "waiting for you". A row opens the issue in a side panel; the title goes
 * to the git host. An issue with a merge request an agent opened for it links to it, in LINEA.
 */
const props = defineProps({
  issues: { type: Array, default: () => [] },
  // on an agent's own page: only its issues, nothing to choose
  agent: { type: String, default: null },
  selectedKey: { type: String, default: null },
  loading: { type: Boolean, default: false },
  // with more than one line in view, say which line each issue is on
  showLine: { type: Boolean, default: true },
  // only the ones waiting for a person (also set from outside: the agent's numbers, say)
  waitingOnly: { type: Boolean, default: false },
});
const emit = defineEmits(['select', 'update:waitingOnly']);

const { t } = useI18n();
const POR_PAGINA = 15;


const keyOf = (issue) => `${issue.where.kind}:${issue.where.id}#${issue.number}`;
const agentKey = (id) => AGENTS.find((a) => a.id === id)?.key;
const agentName = (id) => (id ? t(`labels.agent_${agentKey(id)}_name`) : null);

const agente = ref(null);
const lugar = ref(null);
const etapa = ref(null);
const soloMios = ref(props.waitingOnly);
watch(() => props.waitingOnly, (v) => { soloMios.value = v; });
watch(soloMios, (v) => { if (v !== props.waitingOnly) emit('update:waitingOnly', v); });
// by default the closed ones are out of the way
const conCerradas = ref(false);

const propias = computed(() => (props.agent ? props.issues.filter((i) => i.handler === props.agent || i.openedBy === props.agent) : props.issues));

const opcionesAgente = computed(() => [
  ...AGENTS.map((a) => ({ value: a.id, label: agentName(a.id) })),
  { value: '__none', label: t('labels.agents_no_agent') },
]);
const opcionesLugar = computed(() => {
  const vistos = new Map();
  for (const i of propias.value) {
    const k = `${i.where.kind}:${i.where.id}`;
    if (!vistos.has(k)) vistos.set(k, { value: k, label: i.where.kind === 'line' ? `${i.where.name} (${t('labels.agents_the_line_lc')})` : i.where.name });
  }
  return [...vistos.values()].sort((a, b) => a.label.localeCompare(b.label));
});
const opcionesEtapa = computed(() => STAGE_ORDER.map((s) => ({ value: s, label: t(`labels.agents_stage_${s}`) })));

const visibles = computed(() => propias.value.filter((i) =>
  (!agente.value || (agente.value === '__none' ? !i.handler && !i.openedBy : i.handler === agente.value || i.openedBy === agente.value))
  && (!lugar.value || `${i.where.kind}:${i.where.id}` === lugar.value)
  && (!etapa.value || i.stage === etapa.value)
  && (!soloMios.value || i.stage === 'waiting')
  && (conCerradas.value || etapa.value === 'closed' || i.stage !== 'closed')));
const hayFiltros = computed(() => Boolean(agente.value || lugar.value || etapa.value || soloMios.value || conCerradas.value));
const quitarFiltros = () => { agente.value = null; lugar.value = null; etapa.value = null; soloMios.value = false; conCerradas.value = false; };
const esperando = computed(() => propias.value.filter((i) => i.stage === 'waiting').length);

const claseFila = (row) => ({ 'fila--elegida': keyOf(row) === props.selectedKey, 'fila--espera': row.stage === 'waiting' });
</script>

<template>
  <section class="ist">
    <div class="ist__filtros">
      <label class="ist__mios">
        <ToggleSwitch v-model="soloMios" />
        <span>{{ t('labels.agents_only_waiting') }}</span>
        <span v-if="esperando" class="ist__cuenta">{{ esperando }}</span>
      </label>
      <Select v-if="!agent" v-model="agente" :options="opcionesAgente" option-label="label" option-value="value" show-clear size="small" :placeholder="t('labels.agents_col_agent')" class="ist__filtro" />
      <Select v-model="lugar" :options="opcionesLugar" option-label="label" option-value="value" show-clear filter size="small" :placeholder="t('labels.agents_col_where')" :disabled="!opcionesLugar.length" class="ist__filtro ist__filtro--ancho" />
      <Select v-model="etapa" :options="opcionesEtapa" option-label="label" option-value="value" show-clear size="small" :placeholder="t('labels.agents_col_stage')" class="ist__filtro" />
      <label class="ist__cerradas">
        <ToggleSwitch v-model="conCerradas" />
        <span>{{ t('labels.agents_with_closed') }}</span>
      </label>
      <Button v-if="hayFiltros" :label="t('labels.agents_filter_clear')" icon="pi pi-filter-slash" text size="small" @click="quitarFiltros" />
      <span class="ist__total">{{ t('labels.agents_issues_count', { n: visibles.length }, visibles.length) }}</span>
    </div>

    <StageLegend class="ist__leyenda" />

    <SkeletonRows v-if="loading && !issues.length" :columns="['110px', '1fr', '140px', '120px', '60px']" />
    <p v-else-if="!visibles.length" class="ist__vacio">{{ propias.length ? t('labels.agents_work_none_filtered') : t('labels.agents_issues_none') }}</p>

    <DataTable
      v-else
      :value="visibles"
      :data-key="keyOf"
      size="small"
      :paginator="visibles.length > POR_PAGINA"
      :rows="POR_PAGINA"
      :row-class="claseFila"
      class="ist__tabla"
      @row-click="emit('select', $event.data)"
    >
      <Column :header="t('labels.agents_col_stage')">
        <template #body="{ data }"><StageChip :stage="data.stage" /></template>
      </Column>
      <Column :header="t('labels.agents_col_issue')">
        <template #body="{ data }">
          <span class="titulo" :title="data.title">{{ data.title }}</span> <span class="numero">#{{ data.number }}</span>
          <a
            v-if="data.webUrl"
            :href="data.webUrl"
            target="_blank"
            rel="noopener"
            class="ir"
            :title="t('labels.agents_open_on_host')"
            :aria-label="`${t('labels.agents_open_on_host')}: #${data.number}`"
            @click.stop
          ><i class="pi pi-external-link" aria-hidden="true"></i></a>
          <RouterLink
            v-if="mergeRequestRoute(data)"
            :to="mergeRequestRoute(data)"
            class="mr"
            :title="t('labels.agents_open_merge_request', { mr: data.mergeRequest.number })"
            @click.stop
          ><i class="pi pi-arrow-right-arrow-left" aria-hidden="true"></i> !{{ data.mergeRequest.number }}</RouterLink>
        </template>
      </Column>
      <Column :header="t('labels.agents_col_where')">
        <template #body="{ data }">
          <span class="donde">{{ data.where.kind === 'line' ? t('labels.agents_the_line') : data.where.name }}</span>
          <span v-if="showLine" class="linea">{{ data.where.line.name }}</span>
        </template>
      </Column>
      <Column v-if="!agent" :header="t('labels.agents_col_agent')">
        <template #body="{ data }">
          <span v-if="data.handler" class="agente">{{ agentName(data.handler) }}</span>
          <span v-else class="sin">—</span>
          <span v-if="data.openedBy && data.openedBy !== data.handler" class="abrio">{{ t('labels.agents_opened_by', { agent: agentName(data.openedBy) }) }}</span>
        </template>
      </Column>
      <Column header-class="col--num" body-class="col--num">
        <template #header><i class="pi pi-comment" :aria-label="t('labels.agents_col_comments')"></i></template>
        <template #body="{ data }"><span class="comentarios">{{ data.commentCount || '' }}</span></template>
      </Column>
      <Column header-class="col--num" body-class="col--num">
        <template #header><i class="pi pi-clock" :title="t('labels.agents_col_updated')" :aria-label="t('labels.agents_col_updated')"></i></template>
        <template #body="{ data }"><span class="edad" :title="data.updatedAt">{{ relativeAge(data.updatedAt) }}</span></template>
      </Column>
      <Column header-class="col--flecha" body-class="col--flecha">
        <template #body><i class="pi pi-chevron-right flecha" aria-hidden="true"></i></template>
      </Column>
    </DataTable>
  </section>
</template>

<style scoped>
.ist__filtros {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-bottom: 10px;
}

.ist__mios,
.ist__cerradas {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--p-text-secondary-color);
  cursor: pointer;
}

.ist__mios {
  font-weight: 500;
  color: var(--p-text-color);
}

.ist__cuenta {
  padding: 0 7px;
  border-radius: 999px;
  background: var(--p-agent-highlight-soft);
  font-size: 11px;
  font-weight: 600;
  color: var(--p-agent-color);
}

.ist__filtro {
  min-width: 150px;
}

.ist__filtro--ancho {
  min-width: 200px;
}

.ist__total {
  margin-left: auto;
  font-size: 12px;
  color: var(--p-text-muted-color);
}

.ist__vacio {
  margin: 0;
  padding: 14px 0;
  font-size: 12.5px;
  color: var(--p-text-muted-color);
}

.ist__tabla :deep(tbody tr) {
  cursor: pointer;
}

.ist__tabla :deep(tr.fila--elegida) {
  background: var(--p-agent-highlight-soft);
}

.ist__tabla :deep(tr.fila--espera td:first-child) {
  box-shadow: inset 3px 0 0 var(--p-agent-color);
}

.titulo {
  display: inline-block;
  max-width: 420px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: bottom;
  font-weight: 500;
  color: var(--p-text-color);
  text-decoration: none;
}

.ir {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin-left: 2px;
  border-radius: 4px;
  color: var(--p-text-muted-color);
  vertical-align: middle;
}

.mr {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 6px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--p-agent-highlight-soft);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--p-agent-color);
  text-decoration: none;
  vertical-align: middle;
  white-space: nowrap;
}

.mr .pi {
  font-size: 9px;
}

.mr:hover,
.mr:focus-visible {
  text-decoration: underline;
  outline: none;
}

.ir .pi {
  font-size: 10px;
}

.ir:hover,
.ir:focus-visible {
  background: var(--p-agent-highlight-soft);
  color: var(--p-agent-color);
  outline: none;
}

.numero,
.linea,
.abrio,
.comentarios,
.edad,
.sin {
  font-size: 12px;
  color: var(--p-text-muted-color);
  white-space: nowrap;
}

.donde,
.agente {
  display: block;
  color: var(--p-text-color);
}

.linea,
.abrio {
  display: block;
  font-size: 11.5px;
}

.ist__leyenda {
  margin: -2px 0 2px;
}

.flecha {
  font-size: 10px;
  color: var(--p-text-dim-color);
}

:deep(.col--num) {
  text-align: right;
}

:deep(.col--flecha) {
  width: 28px;
}
</style>
