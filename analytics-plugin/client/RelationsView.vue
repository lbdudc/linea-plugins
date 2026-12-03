<script setup>
import { computed, ref } from 'vue'
import { useT } from 'src/composables/useT'
import ColumnChart from './ColumnChart.vue'
import ConstraintGraph from './ConstraintGraph.vue'
import CoSelection from './CoSelection.vue'
import DrillDown from './DrillDown.vue'
import ShareBar from './ShareBar.vue'
import { constraintGraph, featureIndex, ownerName, parseFeatures } from './modelStats'
import { OTHER_COLOR, ownerColors } from './featureColors'

/**
 * How the features relate to what is around them: to the products that choose them (coverage), to the modules that bring them, to each other by the
 * constraints, and to each other by the configurations. Each is a section that opens; a click on a part of one lists its features underneath.
 */
const props = defineProps({
  results: { type: Object, default: () => ({}) },
  uvl: { type: String, default: '' },
  owners: { type: Object, default: () => ({}) },
  usage: { type: Object, default: () => ({ products: 0, features: {} }) },
  compact: { type: Boolean, default: false },
})
const emit = defineEmits(['reveal'])
const t = useT()

const index = computed(() => featureIndex(props.uvl, props.results, { owners: props.owners, usage: props.usage }))
const names = computed(() => parseFeatures(props.uvl).features.map((f) => f.name))
const palette = computed(() => ownerColors(props.owners))
const hasModules = computed(() => Object.keys(palette.value).length > 1)
const graph = computed(() => constraintGraph(props.uvl))

// ---- coverage: how many features are chosen by 0, 1, 2... of the line's products
const products = computed(() => props.usage?.products ?? 0)
const byUse = computed(() => {
  const buckets = Array.from({ length: products.value + 1 }, () => [])
  for (const n of names.value) buckets[Math.min(products.value, index.value[n]?.used ?? 0)].push(n)
  return buckets
})
const coverage = computed(() => byUse.value.map((list, k) => ({ label: String(k), value: list.length, note: t('labels.used_by', { n: k, of: products.value }) })))
const never = computed(() => byUse.value[0] ?? [])
const always = computed(() => (products.value > 1 ? byUse.value[products.value] ?? [] : []))

// ---- modules: how many features each brings, and the constraints that tie two of them
const byOwner = computed(() => {
  const by = {}
  for (const n of names.value) (by[props.owners[n] ?? 'spl'] ??= []).push(n)
  return by
})
const shares = computed(() => Object.entries(byOwner.value).sort((a, b) => b[1].length - a[1].length).map(([owner, list]) => ({ key: owner, label: ownerName(owner) || 'spl', value: list.length, color: palette.value[owner] ?? OTHER_COLOR })))
const modules = computed(() => Object.keys(byOwner.value).sort())
const coupling = computed(() => {
  const cells = {}
  for (const l of graph.value.links) {
    const a = props.owners[l.a] ?? 'spl', b = props.owners[l.b] ?? 'spl'
    const key = [a, b].sort().join('\u0000')
    cells[key] = (cells[key] ?? 0) + l.weight
  }
  return cells
})
const couplingOf = (a, b) => coupling.value[[a, b].sort().join('\u0000')] ?? 0
const maxCoupling = computed(() => Math.max(1, ...Object.values(coupling.value)))
const tied = computed(() => Object.keys(coupling.value).length > 0)

// ---- what is open: a part of coverage or a module
const open = ref(null)
const drilled = computed(() => {
  if (!open.value) return null
  const { kind, key } = open.value
  if (kind === 'use') return { title: t('labels.used_by', { n: key, of: products.value }), names: byUse.value[key] ?? [] }
  if (kind === 'module') return { title: ownerName(key) || 'spl', names: byOwner.value[key] ?? [] }
  return null
})
const pick = (kind, key) => { open.value = open.value?.kind === kind && open.value.key === key ? null : { kind, key } }
const colorOf = (name) => palette.value[props.owners[name]] ?? 'var(--chart-1)'

// the configurations as sets of features, from what the solver gave
const configs = computed(() => props.results.configurations ?? [])
</script>

<template>
  <div class="rv">
    <details class="rv__section" :open="!compact">
      <summary><i class="pi pi-users" aria-hidden="true"></i> {{ t('labels.rel_coverage') }}</summary>
      <div class="rv__body">
        <p v-if="!products" class="rv__empty">{{ t('labels.rel_none_products') }}</p>
        <template v-else>
          <p class="rv__line">
            <span><b>{{ never.length }}</b> {{ t('labels.rel_never', { n: '' }).trim() }}</span>
            <span v-if="always.length"><b>{{ always.length }}</b> {{ t('labels.rel_all', { n: '' }).trim() }}</span>
          </p>
          <ColumnChart plain selectable :selected="open?.kind === 'use' ? open.key : -1" :title="t('labels.rel_coverage_hint')" :items="coverage" :unit="t('labels.features')" :label-heading="t('labels.rel_users')" :table-label="t('labels.table_view')" color="var(--chart-3)" @select="pick('use', $event)" />
        </template>
      </div>
    </details>

    <details class="rv__section" :open="!compact">
      <summary><i class="pi pi-box" aria-hidden="true"></i> {{ t('labels.rel_modules') }}</summary>
      <div class="rv__body">
        <p v-if="!hasModules" class="rv__empty">{{ t('labels.rel_none_modules') }}</p>
        <template v-else>
          <ShareBar plain selectable :title="t('labels.rel_modules_share')" :parts="shares" :unit="t('labels.features')" :selected="open?.kind === 'module' ? open.key : ''" @select="pick('module', $event)" />
          <h4 class="rv__sub">{{ t('labels.rel_coupling') }}</h4>
          <p v-if="!tied" class="rv__empty">{{ t('labels.rel_coupling_none') }}</p>
          <div v-else class="rv__matrix" :style="{ '--n': modules.length }">
            <span></span><span v-for="m in modules" :key="`h-${m}`" class="rv__mh" :title="m">{{ ownerName(m) || 'spl' }}</span>
            <template v-for="a in modules" :key="`r-${a}`">
              <span class="rv__mh rv__mh--row" :title="a">{{ ownerName(a) || 'spl' }}</span>
              <span v-for="b in modules" :key="`${a}-${b}`" class="rv__mc" :style="{ background: couplingOf(a, b) ? `color-mix(in srgb, var(--chart-2) ${Math.round(15 + (couplingOf(a, b) / maxCoupling) * 65)}%, var(--p-content-background))` : 'transparent' }" :title="`${ownerName(a)} ↔ ${ownerName(b)}: ${couplingOf(a, b)}`">{{ couplingOf(a, b) || '' }}</span>
            </template>
          </div>
        </template>
      </div>
    </details>

    <details class="rv__section" :open="!compact">
      <summary><i class="pi pi-share-alt" aria-hidden="true"></i> {{ t('labels.rel_constraints') }}</summary>
      <div class="rv__body"><ConstraintGraph :graph="graph" :color-of="colorOf" :group-of="(n) => owners[n] ?? ''" @reveal="emit('reveal', $event)" /></div>
    </details>

    <details class="rv__section">
      <summary><i class="pi pi-th-large" aria-hidden="true"></i> {{ t('labels.rel_cosel') }}</summary>
      <div class="rv__body"><CoSelection :configurations="configs" @reveal="emit('reveal', $event)" /></div>
    </details>

    <DrillDown v-if="drilled" :title="drilled.title" :names="drilled.names" :index="index" @close="open = null" @reveal="emit('reveal', $event)" />
  </div>
</template>

<style scoped lang="scss">
.rv { display: flex; flex-direction: column; gap: 0.75rem; }

.rv__section {
  border: 1px solid var(--p-content-border-color);
  border-radius: 0.6rem;

  summary {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.7rem 0.9rem;
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
    list-style: none;
    &::-webkit-details-marker { display: none; }
    &:focus-visible { outline: 2px solid var(--p-primary-color); outline-offset: -2px; border-radius: 0.6rem; }
    .pi { color: var(--p-primary-color); }
  }

  &[open] > summary { border-block-end: 1px solid var(--p-content-border-color); }
}

.rv__body { display: flex; flex-direction: column; gap: 0.6rem; padding: 0.9rem; }
.rv__empty { margin: 0; color: var(--p-text-muted-color); font-size: 0.8125rem; }
.rv__sub { margin: 0.5rem 0 0; font-size: 0.8125rem; font-weight: 600; }
.rv__line { display: flex; flex-wrap: wrap; gap: 0.25rem 1.5rem; margin: 0; font-size: 0.8125rem; color: var(--p-text-muted-color); b { font-family: var(--font-mono); font-size: 1.125rem; color: var(--p-text-color); margin-inline-end: 0.3em; } }

.rv__matrix { display: grid; grid-template-columns: auto repeat(var(--n), minmax(2.5rem, 1fr)); gap: 2px; font-size: 0.75rem; }
.rv__mh { padding: 0.2rem 0.4rem; color: var(--p-text-muted-color); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; &--row { text-align: end; } }
.rv__mc { display: grid; place-items: center; min-block-size: 1.6rem; border-radius: 0.25rem; font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
</style>
