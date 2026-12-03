<script setup>
import { computed, ref } from 'vue'
import { useT } from 'src/composables/useT'
import BarList from './BarList.vue'
import DrillDown from './DrillDown.vue'
import GeneralChart from './GeneralChart.vue'
import { constraintMentions, featureIndex, parseFeatures } from './modelStats'

/**
 * The model as one chart. The x axis is how the features are cut up (by level, by number of children, by chance of being in a configuration), and
 * every series is a count of features in each cut: the kinds of group stacked as columns, the roles drawn as lines. The person chooses the cut and
 * which series are in it; a click on a column opens the features in it underneath, to narrow down and to show in the diagram.
 */
const props = defineProps({
  results: { type: Object, default: () => ({}) },
  uvl: { type: String, default: '' },
  owners: { type: Object, default: () => ({}) },
  usage: { type: Object, default: () => ({ products: 0, features: {} }) },
  // the line's versions ({ items: [{ version, uvl }], loading }), or null when it has none to read
  history: { type: Object, default: null },
  compact: { type: Boolean, default: false },
})
const emit = defineEmits(['reveal', 'need-history'])
const t = useT()

const index = computed(() => featureIndex(props.uvl, props.results, { owners: props.owners, usage: props.usage }))
const rows = computed(() => parseFeatures(props.uvl).features.map((f) => ({
  name: f.name,
  depth: f.depth,
  children: f.children,
  group: f.group,
  roles: index.value[f.name]?.roles ?? [],
  probability: index.value[f.name]?.probability ?? null,
  used: index.value[f.name]?.used ?? null,
})))
const hasProbability = computed(() => Object.keys(props.results.featureInclusionProb ?? {}).length > 0)

// how the features are cut up: which cut a feature is in (or none), and what a cut is called
const MANY = 10
const AXES = computed(() => [
  { id: 'level', label: t('labels.axis_level'), heading: t('labels.level'), cut: (r) => r.depth, name: (k) => t('labels.level_n', { n: k }), text: (k) => String(k), fill: true },
  { id: 'children', label: t('labels.axis_children'), heading: t('labels.children'), cut: (r) => Math.min(r.children, MANY), name: (k) => (k === MANY ? `${MANY}+ ${t('labels.children').toLowerCase()}` : t('labels.children_n', { n: k })), text: (k) => (k === MANY ? `${MANY}+` : String(k)), fill: true },
  ...(props.history ? [{ id: 'version', label: t('labels.axis_version'), heading: t('labels.hist_version'), cut: () => undefined, name: (k) => String(k), text: (k) => String(k) }] : []),
  ...(hasProbability.value ? [{ id: 'probability', label: t('labels.axis_probability'), heading: t('labels.inclusion_probability'), cut: (r) => (r.probability === null ? undefined : Math.min(9, Math.floor(r.probability * 10))), name: (k) => `${k * 10}–${(k + 1) * 10}%`, text: (k) => `${k * 10}%`, fill: true, span: [0, 9] }] : []),
])
const KEY = 'linea.analysis.chart'
const kept = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? {} } catch { return {} } })()
const axisId = ref(kept.axis ?? 'level')
const axis = computed(() => AXES.value.find((a) => a.id === axisId.value) ?? AXES.value[0])

// the versions of the line, each with its features (the model as it is now is the last one when it is not among them)
const versions = computed(() => {
  const items = (props.history?.items ?? []).map((h, i) => ({ key: i, label: h.version, name: `v${h.version}`, rows: parseFeatures(h.uvl).features.map((f) => ({ name: f.name, depth: f.depth, children: f.children, group: f.group, roles: [], probability: null, used: null })) }))
  return items
})
const buckets = computed(() => {
  if (axisId.value === 'version') return versions.value
  const a = axis.value
  const by = new Map()
  for (const r of rows.value) {
    const k = a.cut(r)
    if (k !== undefined) (by.get(k) ?? by.set(k, []).get(k)).push(r)
  }
  if (!by.size) return []
  const keys = [...by.keys()]
  const from = a.span ? a.span[0] : Math.min(...keys)
  const to = a.span ? a.span[1] : Math.max(...keys)
  return Array.from({ length: to - from + 1 }, (_, i) => from + i).map((k) => ({ key: k, label: a.text(k), name: a.name(k), rows: by.get(k) ?? [] }))
})

// the series, in a fixed order with a fixed colour each: the kinds of group are columns, the rest lines
const SERIES = computed(() => [
  { id: 'mandatory', kind: 'bar', label: t('labels.group_mandatory'), color: 'var(--chart-1)', pick: (r) => r.group === 'mandatory' },
  { id: 'optional', kind: 'bar', label: t('labels.group_optional'), color: 'var(--chart-2)', pick: (r) => r.group === 'optional' },
  { id: 'or', kind: 'bar', label: t('labels.group_or'), color: 'var(--chart-3)', pick: (r) => r.group === 'or' },
  { id: 'alternative', kind: 'bar', label: t('labels.group_alternative'), color: 'var(--chart-4)', pick: (r) => r.group === 'alternative' },
  { id: 'cardinality', kind: 'bar', label: t('labels.group_cardinality'), color: 'var(--chart-5)', pick: (r) => r.group === 'cardinality' },
  { id: 'total', kind: 'line', label: t('labels.chart_total'), color: 'var(--p-text-color)', pick: () => true },
  { id: 'core', kind: 'line', label: t('labels.flag_core'), color: 'var(--gc-6)', pick: (r) => r.roles.includes('core') },
  { id: 'leaf', kind: 'line', label: t('labels.flag_leaf'), color: 'var(--gc-7)', pick: (r) => r.roles.includes('leaf') },
  { id: 'variant', kind: 'line', label: t('labels.flag_variant'), color: 'var(--p-text-muted-color)', dash: true, pick: (r) => r.roles.includes('variant') },
  { id: 'dead', kind: 'line', label: t('labels.flag_dead'), color: 'var(--status-bad)', pick: (r) => r.roles.includes('dead') },
  { id: 'falseOptional', kind: 'line', label: t('labels.flag_false_optional'), color: 'var(--status-warn)', pick: (r) => r.roles.includes('falseOptional') },
].filter((s) => (axisId.value !== 'version' || s.kind === 'bar' || s.id === 'total') && (hasProbability.value || !['core', 'leaf', 'variant', 'dead', 'falseOptional'].includes(s.id) || props.results.coreFeatures)))
const chosen = ref(new Set(Array.isArray(kept.series) ? kept.series : ['mandatory', 'optional', 'or', 'alternative', 'cardinality', 'total']))
const remember = () => { try { localStorage.setItem(KEY, JSON.stringify({ axis: axisId.value, series: [...chosen.value] })) } catch { /* it lasts until the page is closed */ } }
const toggle = (id) => {
  const next = new Set(chosen.value)
  if (next.has(id)) next.delete(id); else next.add(id)
  chosen.value = next
  remember()
}
const setAxis = (id) => {
  axisId.value = id
  open.value = null
  remember()
  if (id === 'version') emit('need-history')
}
// a chart that was left cut by version asks for the versions when it is drawn
if (axisId.value === 'version') emit('need-history')
const all = () => { chosen.value = new Set(SERIES.value.map((s) => s.id)); remember() }
const none = () => { chosen.value = new Set(); remember() }

// the column that is open: its features go underneath
const open = ref(null)
const pick = (key) => { open.value = open.value === key ? null : key }
const drilled = computed(() => {
  const b = buckets.value.find((x) => x.key === open.value)
  if (!b) return null
  const names = b.rows.map((r) => r.name)
  // for a version: what it has that the one before did not, and what that one had that it lost
  const before = axisId.value === 'version' ? buckets.value[buckets.value.findIndex((x) => x.key === open.value) - 1] : undefined
  const was = new Set((before?.rows ?? []).map((r) => r.name))
  const is = new Set(names)
  return { title: `${axis.value.heading} · ${b.name}`, names, added: before ? names.filter((n) => !was.has(n)) : [], removed: before ? [...was].filter((n) => !is.has(n)) : [] }
})

const constrained = computed(() => Object.entries(constraintMentions(props.uvl)).map(([label, value]) => ({ label, value, text: String(value) })))
const maxConstrained = computed(() => Math.max(1, ...constrained.value.map((r) => r.value)))
</script>

<template>
  <section class="general" :aria-label="t('labels.charts_tab')">
    <header class="general__bar">
      <h3 class="general__title"><i class="pi pi-chart-bar" aria-hidden="true"></i> {{ t('labels.chart_general') }}</h3>
      <div class="general__axis" role="group" :aria-label="t('labels.axis_by')">
        <span class="general__by">{{ t('labels.axis_by') }}</span>
        <button v-for="a in AXES" :key="a.id" type="button" :class="{ 'general__axis--on': axisId === a.id }" :aria-pressed="axisId === a.id" @click="setAxis(a.id)">{{ a.label }}</button>
      </div>
      <span class="general__spacer"></span>
      <button type="button" class="general__link" :disabled="chosen.size === SERIES.length" @click="all">{{ t('labels.chart_all') }}</button>
      <button type="button" class="general__link" :disabled="!chosen.size" @click="none">{{ t('labels.chart_none') }}</button>
    </header>

    <div class="general__body">
      <GeneralChart
        :buckets="buckets"
        :series="SERIES"
        :chosen="chosen"
        :selected="open"
        :unit="t('labels.features')"
        :table-label="t('labels.table_view')"
        :bucket-heading="axis.heading"
        :fold="compact"
        :fold-label="t('labels.chart_series')"
        @toggle="toggle"
        @pick="pick"
      >
        <template #empty>{{ axisId === 'version' && history?.loading ? t('labels.hist_loading') : axisId === 'version' ? t('labels.hist_none') : chosen.size ? t('labels.information_not_available') : t('labels.chart_pick') }}</template>
      </GeneralChart>
      <p v-if="buckets.length && chosen.size && !compact" class="general__hint"><i class="pi pi-hand-pointer" aria-hidden="true"></i> {{ t('labels.drill_hint') }}</p>
    </div>

    <DrillDown v-if="drilled" :title="drilled.title" :names="drilled.names" :added="drilled.added" :removed="drilled.removed" :index="index" @close="open = null" @reveal="emit('reveal', $event)" />

    <section v-if="constrained.length && !compact" class="general__bars">
      <h4 class="general__subtitle">{{ t('labels.chart_constrained') }}</h4>
      <BarList :rows="constrained" :max="maxConstrained" color="var(--chart-3)" :more-label="t('labels.show_more')" @select="emit('reveal', $event)" />
    </section>
  </section>
</template>

<style scoped lang="scss">
// one frame: the chart, the features of the column that is open, and a ranking of what the constraints name
.general {
  display: flex;
  flex-direction: column;
  min-block-size: 100%;
  border: 1px solid var(--p-content-border-color);
  border-radius: 0.6rem;
  overflow: hidden;

  &__bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; padding: 0.7rem 0.9rem; border-block-end: 1px solid var(--p-content-border-color); }
  &__title { display: flex; align-items: center; gap: 0.45em; margin: 0; font-size: 0.875rem; font-weight: 600; .pi { color: var(--p-primary-color); } }
  &__subtitle { margin: 0 0 0.5rem; font-size: 0.8125rem; font-weight: 600; }
  &__spacer { flex: 1; }
  &__by { padding-inline: 0.7em; font-size: 0.75rem; color: var(--p-text-muted-color); align-self: center; }

  &__axis {
    display: inline-flex;
    border: 1px solid var(--p-content-border-color);
    border-radius: 999px;
    overflow: hidden;

    button { padding: 0.25em 0.9em; border: 0; background: none; color: var(--p-text-muted-color); font: inherit; font-size: 0.8125rem; cursor: pointer; }
    button:focus-visible { outline: 2px solid var(--p-primary-color); outline-offset: -2px; }
    .general__axis--on { color: var(--p-text-color); background: var(--p-content-hover-background); }
  }

  &__link { padding: 0.25em 0.5em; border: 0; background: none; color: var(--p-primary-color); font: inherit; font-size: 0.8125rem; cursor: pointer; &:disabled { opacity: 0.4; cursor: default; } }

  &__body { flex: 1; display: flex; flex-direction: column; gap: 0.5rem; padding: 0.9rem; }
  &__hint { margin: 0; font-size: 0.75rem; color: var(--p-text-muted-color); }
  &__bars { padding: 0.9rem; border-block-start: 1px solid var(--p-content-border-color); }
}
</style>
