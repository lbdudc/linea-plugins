<script setup>
import Button from 'primevue/button';
import Column from 'primevue/column';
import DataTable from 'primevue/datatable';
import Select from 'primevue/select';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { AGENTS, RUN_TYPE } from '../../agentsCatalog.js';
import { relativeAge } from '../activity/format.js';
import SkeletonRows from './SkeletonRows.vue';
import { evolverDetail, groupRuns, harvesterDetail, isEvolver, outcomesFor, updaterDetail, workOutcome } from './runDetail.js';

/**
 * Everything the agents did, one row per piece of work (a merge request the Harvester or the Product updater looked at, an issue an
 * evolver planned or did), newest first, with filters by agent, product and outcome. A row is the last run on that work (what it came
 * to); the runs before it (failed tries, older plans) fold under it. A row opens its detail, and links to the issue or merge request
 * it led to. The line is the page's (the scope of the top bar). The outcome filter can be set from outside (`v-model:outcome`).
 */
const props = defineProps({
  runs: { type: Array, default: () => [] },
  productNames: { type: Object, default: () => ({}) },
  lineNames: { type: Object, default: () => ({}) },
  // on an agent's own page there is nothing to choose: it is that agent
  agent: { type: String, default: null },
  selectedId: { type: String, default: null },
  loading: { type: Boolean, default: false },
  // the outcome to show only (from the agent's numbers, say)
  outcome: { type: String, default: null },
});
const emit = defineEmits(['select', 'update:outcome']);

const { t } = useI18n();
const POR_PAGINA = 12;

const AGENT_OF_TYPE = Object.fromEntries(Object.entries(RUN_TYPE).map(([agent, type]) => [type, agent]));
const agentKey = (agentId) => AGENTS.find((a) => a.id === agentId)?.key;

// what a row says the work was about, and whose it was, by agent
function sobre(run) {
  const productId = String(run.scope?.productId ?? '');
  const productName = props.productNames[productId];
  if (run.agentType === 'product-updater') {
    const d = updaterDetail(run);
    return {
      line: d.line?.name,
      product: d.products.length ? t('labels.agents_n_products', { n: d.products.length }, d.products.length) : '—',
      what: d.mergeRequest?.number ? `!${d.mergeRequest.number} ${d.mergeRequest.title ?? ''}` : '',
      link: d.broken.find((b) => b.issue)?.issue ?? null,
    };
  }
  if (isEvolver(run)) {
    const d = evolverDetail(run);
    return {
      product: run.agentType === 'product-evolver' ? productName ?? '—' : t('labels.agents_the_line'),
      what: d.mode === 'review'
        ? t('labels.agents_review_what', { n: run.result?.suggestions?.length ?? 0 }, run.result?.suggestions?.length ?? 0)
        : (d.issue?.number ? `#${d.issue.number} ${d.issue.title ?? ''}` : ''),
      link: d.mergeRequest ? { number: d.mergeRequest.number, webUrl: d.mergeRequest.webUrl, mr: true } : null,
    };
  }
  const d = harvesterDetail(run);
  return {
    line: d.line?.name,
    product: d.product?.name ?? productName ?? '—',
    what: d.mergeRequest?.number ? `!${d.mergeRequest.number} ${d.mergeRequest.title ?? ''}` : '',
    link: d.issue,
  };
}

const filaDe = (run) => {
  const s = sobre(run);
  return {
    id: String(run._id),
    run,
    agent: AGENT_OF_TYPE[run.agentType],
    product: s.product,
    what: s.what,
    outcome: workOutcome(run),
    link: s.link,
    createdAt: run.createdAt,
  };
};

const filas = computed(() =>
  groupRuns(props.runs.filter((run) => AGENT_OF_TYPE[run.agentType] && (!props.agent || AGENT_OF_TYPE[run.agentType] === props.agent)))
    .map(({ latest: run, earlier }) => {
      const s = sobre(run);
      return {
        id: String(run._id),
        run,
        earlier: earlier.map(filaDe),
        agent: AGENT_OF_TYPE[run.agentType],
        productId: String(run.scope?.productId ?? ''),
        product: s.product,
        line: s.line ?? props.lineNames[String(run.scope?.lineId)] ?? '—',
        what: s.what,
        outcome: workOutcome(run),
        link: s.link,
        createdAt: run.createdAt,
      };
    })
    .sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0)),
);

const agente = ref(null);
const producto = ref(null);
const resultado = ref(props.outcome);
watch(() => props.outcome, (v) => { resultado.value = v; });
watch(resultado, (v) => { if (v !== props.outcome) emit('update:outcome', v); });

// the rows whose earlier runs are shown
const abiertas = ref({});
const plegar = (row) => {
  const next = { ...abiertas.value };
  if (next[row.id]) delete next[row.id];
  else next[row.id] = true;
  abiertas.value = next;
};

const opcionesAgente = computed(() => [...new Set(filas.value.map((f) => f.agent))].map((id) => ({ value: id, label: t(`labels.agent_${agentKey(id)}_name`) })));
const opcionesProducto = computed(() => {
  const vistos = new Map();
  for (const f of filas.value) if (f.productId && !vistos.has(f.productId) && f.agent !== 'product-updater') vistos.set(f.productId, f.product);
  return [...vistos].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
});
const opcionesResultado = computed(() => {
  const posibles = props.agent ? outcomesFor(props.agent) : [...new Set(filas.value.map((f) => f.outcome))];
  return posibles.map((o) => ({ value: o, label: t(`labels.agents_outcome_${o}`) }));
});

const visibles = computed(() => filas.value.filter((f) =>
  (!agente.value || f.agent === agente.value)
  && (!producto.value || f.productId === producto.value)
  && (!resultado.value || f.outcome === resultado.value)));
const hayFiltros = computed(() => Boolean(agente.value || producto.value || resultado.value));
const quitarFiltros = () => { agente.value = null; producto.value = null; resultado.value = null; };

const claseFila = (row) => ({ 'fila--elegida': row.id === props.selectedId });
</script>

<template>
  <section class="awt">
    <div class="awt__filtros">
      <Select v-if="!agent" v-model="agente" :options="opcionesAgente" option-label="label" option-value="value" show-clear size="small" :placeholder="t('labels.agents_col_agent')" class="awt__filtro" />
      <Select v-model="producto" :options="opcionesProducto" option-label="label" option-value="value" show-clear filter size="small" :placeholder="t('labels.agents_col_product')" :disabled="!opcionesProducto.length" class="awt__filtro awt__filtro--ancho" />
      <Select v-model="resultado" :options="opcionesResultado" option-label="label" option-value="value" show-clear size="small" :placeholder="t('labels.agents_col_outcome')" class="awt__filtro" />
      <Button v-if="hayFiltros" :label="t('labels.agents_filter_clear')" icon="pi pi-filter-slash" text size="small" @click="quitarFiltros" />
      <span class="awt__cuenta">{{ t('labels.agents_work_count', { n: visibles.length }, visibles.length) }}</span>
    </div>

    <SkeletonRows v-if="loading && !runs.length" :rows="4" :columns="['120px', '1fr', '160px', '110px', '60px']" />
    <p v-else-if="!visibles.length" class="awt__vacio">{{ filas.length ? t('labels.agents_work_none_filtered') : t('labels.agents_runs_none') }}</p>

    <DataTable
      v-else
      :value="visibles"
      data-key="id"
      size="small"
      :paginator="visibles.length > POR_PAGINA"
      :rows="POR_PAGINA"
      :row-class="claseFila"
      :expanded-rows="abiertas"
      class="awt__tabla"
      @row-click="emit('select', $event.data.run)"
    >
      <Column v-if="!agent" :header="t('labels.agents_col_agent')">
        <template #body="{ data }"><span class="agente">{{ t(`labels.agent_${agentKey(data.agent)}_name`) }}</span></template>
      </Column>
      <Column :header="t('labels.agents_col_product')">
        <template #body="{ data }">
          <span class="producto">{{ data.product }}</span>
          <span class="linea">{{ data.line }}</span>
        </template>
      </Column>
      <Column :header="t('labels.agents_col_what')">
        <template #body="{ data }">
          <span class="que">{{ data.what }}</span>
          <button
            v-if="data.earlier.length"
            type="button"
            class="antes"
            :aria-expanded="Boolean(abiertas[data.id])"
            @click.stop="plegar(data)"
          >
            <i class="pi" :class="abiertas[data.id] ? 'pi-chevron-down' : 'pi-chevron-right'" aria-hidden="true"></i>
            {{ t('labels.agents_earlier_runs', { n: data.earlier.length }, data.earlier.length) }}
          </button>
        </template>
      </Column>
      <Column :header="t('labels.agents_col_outcome')">
        <template #body="{ data }">
          <span class="resultado" :class="`resultado--${data.outcome}`">{{ t(`labels.agents_outcome_${data.outcome}`) }}</span>
          <a v-if="data.link" :href="data.link.webUrl" target="_blank" rel="noopener" class="issue" :title="t('labels.agents_open_on_host')" @click.stop>{{ data.link.mr ? '!' : '#' }}{{ data.link.number }} <i class="pi pi-external-link" aria-hidden="true"></i></a>
        </template>
      </Column>
      <Column :header="t('labels.agents_col_started')" header-class="col--num" body-class="col--num">
        <template #body="{ data }"><span class="edad" :title="data.createdAt">{{ relativeAge(data.createdAt) }}</span></template>
      </Column>
      <Column header-class="col--flecha" body-class="col--flecha">
        <template #body><i class="pi pi-chevron-right flecha" aria-hidden="true"></i></template>
      </Column>
      <!-- the runs before the last one on the same work: each opens as the row does -->
      <template #expansion="{ data }">
        <ul class="previos">
          <li v-for="e in data.earlier" :key="e.id">
            <button type="button" class="previo" :class="{ 'previo--elegido': e.id === selectedId }" @click="emit('select', e.run)">
              <span class="resultado" :class="`resultado--${e.outcome}`">{{ t(`labels.agents_outcome_${e.outcome}`) }}</span>
              <span class="edad" :title="e.createdAt">{{ relativeAge(e.createdAt) }}</span>
              <i class="pi pi-chevron-right flecha" aria-hidden="true"></i>
            </button>
          </li>
        </ul>
      </template>
    </DataTable>
  </section>
</template>

<style scoped>
.awt__filtros {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

.awt__filtro {
  min-width: 150px;
}

.awt__filtro--ancho {
  min-width: 200px;
}

.awt__cuenta {
  margin-left: auto;
  font-size: 12px;
  color: var(--p-text-muted-color);
}

.awt__vacio {
  margin: 0;
  padding: 14px 0;
  font-size: 12.5px;
  color: var(--p-text-muted-color);
}

.awt__tabla :deep(tbody tr) {
  cursor: pointer;
}

.awt__tabla :deep(tr.fila--elegida) {
  background: var(--p-agent-highlight-soft);
}

.agente,
.producto {
  font-weight: 500;
  color: var(--p-text-color);
}

.linea {
  display: block;
  font-size: 11.5px;
  color: var(--p-text-muted-color);
}

.que {
  display: inline-block;
  max-width: 360px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: bottom;
  color: var(--p-text-secondary-color);
}

.resultado {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--p-content-hover-background);
  font-size: 11px;
  font-weight: 500;
  color: var(--p-text-secondary-color);
  white-space: nowrap;
}

.resultado--proposed {
  background: var(--p-agent-highlight-soft);
  color: var(--p-agent-color);
}

.resultado--working {
  color: var(--p-agent-color);
}

.resultado--failed {
  color: var(--status-bad);
}

.issue {
  margin-left: 6px;
  font-size: 12px;
  color: var(--p-agent-color);
  text-decoration: none;
}

.issue .pi {
  font-size: 9px;
}

.issue:hover {
  text-decoration: underline;
}

.edad {
  font-size: 12px;
  color: var(--p-text-muted-color);
  white-space: nowrap;
}

.antes {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 8px;
  padding: 1px 8px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 999px;
  background: none;
  font: inherit;
  font-size: 11px;
  color: var(--p-text-muted-color);
  cursor: pointer;
  vertical-align: bottom;
}

.antes:hover {
  border-color: var(--p-agent-color);
  color: var(--p-agent-color);
}

.antes .pi {
  font-size: 9px;
}

.previos {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 2px 0 2px 24px;
  list-style: none;
}

.previo {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  max-width: 420px;
  padding: 5px 8px;
  border: 0;
  border-radius: 5px;
  background: none;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.previo:hover,
.previo--elegido {
  background: var(--p-agent-highlight-soft);
}

.previo .edad {
  margin-left: auto;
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
