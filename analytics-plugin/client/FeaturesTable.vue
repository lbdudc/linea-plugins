<script setup>
import { computed, ref } from 'vue'
import { featureRows } from './exportResults'
import { featureIndex, ownerName } from './modelStats'
import { GROUP_COLORS, ROLE_COLORS } from './featureColors'

/**
 * Every feature of the model in one table: what the analysis found of each (core, leaf, dead, false optional, variant, unique) and how
 * likely it is to be in a configuration. Narrow it by name or by what it is, order it, and click a feature to show it in the diagram.
 */
const props = defineProps({
  results: { type: Object, default: () => ({}) },
  // the UVL text: with it the table also has the level and the group of each feature
  uvl: { type: String, default: '' },
  // who declares each feature, and how many of the line's products choose each
  owners: { type: Object, default: () => ({}) },
  usage: { type: Object, default: () => ({ products: 0, features: {} }) },
})
const emit = defineEmits(['reveal'])

const FLAGS = [
  { key: 'core', label: 'core', tone: 'primary' },
  { key: 'leaf', label: 'leaf', tone: 'leaf' },
  { key: 'dead', label: 'dead', tone: 'bad' },
  { key: 'falseOptional', label: 'false_optional', tone: 'warn' },
  { key: 'variant', label: 'variant', tone: 'primary' },
  { key: 'unique', label: 'unique', tone: 'primary' },
]
// a long model is shown in pages: the table is for reading, not for 5 000 rows at once
const PAGE = 100

const query = ref('')
const active = ref(new Set())
const sortKey = ref('feature')
const sortDir = ref('asc')
const limit = ref(PAGE)

const known = computed(() => featureIndex(props.uvl, props.results, { owners: props.owners, usage: props.usage }))
const hasOwners = computed(() => new Set(Object.values(props.owners)).size > 1)
const hasUsage = computed(() => (props.usage?.products ?? 0) > 0)
const hasModel = computed(() => Object.keys(known.value).length > 0)
const rows = computed(() => featureRows(props.results).map((r) => ({ ...r, depth: known.value[r.feature]?.depth ?? null, group: known.value[r.feature]?.group ?? null, owner: known.value[r.feature]?.owner ?? null, used: known.value[r.feature]?.used ?? null })))
const counts = computed(() => Object.fromEntries(FLAGS.map(({ key }) => [key, rows.value.filter((r) => r[key]).length])))
const hasProbability = computed(() => rows.value.some((r) => r.inclusionProbability !== null))

const visible = computed(() => {
  const q = query.value.trim().toLowerCase()
  const list = rows.value.filter((r) => (!q || r.feature.toLowerCase().includes(q)) && [...active.value].every((flag) => r[flag]))
  const sign = sortDir.value === 'asc' ? 1 : -1
  return list.sort((a, b) => {
    if (sortKey.value === 'probability') return sign * ((a.inclusionProbability ?? -1) - (b.inclusionProbability ?? -1)) || a.feature.localeCompare(b.feature)
    if (sortKey.value === 'used') return sign * ((a.used ?? -1) - (b.used ?? -1)) || a.feature.localeCompare(b.feature)
    if (sortKey.value === 'depth') return sign * ((a.depth ?? -1) - (b.depth ?? -1)) || a.feature.localeCompare(b.feature)
    if (sortKey.value === 'group') return sign * (a.group ?? '').localeCompare(b.group ?? '') || a.feature.localeCompare(b.feature)
    return sign * a.feature.localeCompare(b.feature)
  })
})
const shown = computed(() => visible.value.slice(0, limit.value))

const toggle = (flag) => {
  const next = new Set(active.value)
  if (next.has(flag)) next.delete(flag); else next.add(flag)
  active.value = next
  limit.value = PAGE
}
const sortBy = (key) => {
  if (sortKey.value === key) sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc'
  else { sortKey.value = key; sortDir.value = key === 'probability' ? 'desc' : 'asc' }
}
const ariaSort = (key) => (sortKey.value === key ? (sortDir.value === 'asc' ? 'ascending' : 'descending') : 'none')
const percent = (p) => `${Math.round(p * 100)}%`
const sortIcon = (key) => (sortKey.value === key ? (sortDir.value === 'asc' ? 'pi-sort-amount-up-alt' : 'pi-sort-amount-down') : 'pi-sort-alt')
</script>

<template>
  <div class="ft">
    <div class="ft__filter">
      <i class="pi pi-search" aria-hidden="true"></i>
      <input v-model="query" type="search" :placeholder="$t('labels.filter_features')" :aria-label="$t('labels.filter_features')" @input="limit = PAGE" />
    </div>

    <div class="ft__chips" role="group" :aria-label="$t('labels.features_flags')">
      <button
        v-for="f in FLAGS"
        :key="f.key"
        type="button"
        class="ft__chip"
        :class="[`ft__chip--${f.tone}`, { 'ft__chip--on': active.has(f.key) }]"
        :aria-pressed="active.has(f.key)"
        :disabled="!counts[f.key] && !active.has(f.key)"
        @click="toggle(f.key)"
      >
        {{ $t(`labels.flag_${f.label}`) }}
        <span class="ft__count">{{ counts[f.key] }}</span>
      </button>
    </div>

    <p class="ft__summary" aria-live="polite">{{ $t('labels.features_shown', { shown: shown.length, total: visible.length }) }}</p>

    <table class="ft__table">
      <thead>
        <tr>
          <th scope="col" :aria-sort="ariaSort('feature')"><button type="button" @click="sortBy('feature')">{{ $t('labels.feature') }} <i class="pi" :class="sortIcon('feature')" aria-hidden="true"></i></button></th>
          <th v-if="hasModel" scope="col" :aria-sort="ariaSort('depth')"><button type="button" @click="sortBy('depth')">{{ $t('labels.level') }} <i class="pi" :class="sortIcon('depth')" aria-hidden="true"></i></button></th>
          <th v-if="hasModel" scope="col" :aria-sort="ariaSort('group')"><button type="button" @click="sortBy('group')">{{ $t('labels.drill_by_group') }} <i class="pi" :class="sortIcon('group')" aria-hidden="true"></i></button></th>
          <th v-if="hasOwners" scope="col">{{ $t('labels.rel_modules') }}</th>
          <th v-if="hasUsage" scope="col" :aria-sort="ariaSort('used')"><button type="button" @click="sortBy('used')">{{ $t('labels.rel_users') }} <i class="pi" :class="sortIcon('used')" aria-hidden="true"></i></button></th>
          <th scope="col">{{ $t('labels.drill_by_role') }}</th>
          <th v-if="hasProbability" scope="col" :aria-sort="ariaSort('probability')"><button type="button" @click="sortBy('probability')">{{ $t('labels.inclusion_probability') }} <i class="pi" :class="sortIcon('probability')" aria-hidden="true"></i></button></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in shown" :key="r.feature">
          <td><button type="button" class="ft__name" :title="$t('labels.show_in_diagram')" @click="emit('reveal', r.feature)">{{ r.feature }}</button></td>
          <td v-if="hasModel" class="ft__num">{{ r.depth ?? '—' }}</td>
          <td v-if="hasModel"><span v-if="r.group" class="ft__group"><i :style="{ background: GROUP_COLORS[r.group] }"></i>{{ $t(`labels.group_${r.group}`) }}</span></td>
          <td v-if="hasOwners" class="ft__owner">{{ ownerName(r.owner) }}</td>
          <td v-if="hasUsage" class="ft__num" :class="{ 'ft__num--warn': r.used === 0 }">{{ r.used ?? '—' }} / {{ usage.products }}</td>
          <td>
            <span class="ft__flags">
              <span v-for="f in FLAGS.filter((x) => r[x.key])" :key="f.key" class="ft__flag" :style="{ color: ROLE_COLORS[f.key] ?? 'var(--p-primary-color)' }">{{ $t(`labels.flag_${f.label}`) }}</span>
            </span>
          </td>
          <td v-if="hasProbability" class="ft__prob">
            <template v-if="r.inclusionProbability !== null">
              <span class="ft__bar" role="img" :aria-label="percent(r.inclusionProbability)"><span :style="{ inlineSize: percent(r.inclusionProbability) }"></span></span>
              <span class="ft__pct">{{ percent(r.inclusionProbability) }}</span>
            </template>
            <span v-else class="ft__pct">—</span>
          </td>
        </tr>
      </tbody>
    </table>
    <p v-if="!shown.length" class="ft__empty">{{ $t('labels.nothing_matches') }}</p>
    <button v-if="visible.length > shown.length" type="button" class="ft__more" @click="limit += PAGE">{{ $t('labels.show_more') }}</button>
  </div>
</template>

<style scoped lang="scss">
.ft {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
}

.ft__filter {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.45rem 0.75rem;
  border: 1px solid var(--p-content-border-color);
  border-radius: 0.6rem;
  background: var(--p-content-background);
  color: var(--p-text-muted-color);

  &:focus-within { border-color: var(--p-primary-color); }

  input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--p-text-color);
    font: inherit;
  }
}

.ft__chips { display: flex; flex-wrap: wrap; gap: 0.35rem; }

.ft__chip {
  display: inline-flex;
  align-items: center;
  gap: 0.4em;
  padding: 0.25em 0.7em;
  border: 1px solid var(--p-content-border-color);
  border-radius: 999px;
  background: transparent;
  color: var(--p-text-muted-color);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;

  &:disabled { opacity: 0.4; cursor: default; }
  &:focus-visible { outline: 2px solid var(--p-primary-color); outline-offset: 2px; }
  &--on { color: var(--p-text-color); background: var(--p-content-hover-background); border-color: var(--p-primary-color); }
}

.ft__count { font-family: var(--font-mono); font-variant-numeric: tabular-nums; opacity: 0.75; }
.ft__summary { margin: 0; font-size: 0.75rem; color: var(--p-text-muted-color); }

.ft__table {
  inline-size: 100%;
  border-collapse: collapse;

  th, td { padding: 0.45rem 0.5rem; text-align: start; vertical-align: middle; border-bottom: 1px solid var(--p-content-border-color); }
  thead th { font-size: 0.6875rem; font-weight: 400; letter-spacing: 0.05em; text-transform: uppercase; color: var(--p-text-muted-color); position: sticky; inset-block-start: -14px; background: var(--p-content-background); z-index: 1; }
  tbody tr:hover td { background: var(--p-content-hover-background); }

  th button {
    display: inline-flex;
    text-align: start;
    align-items: center;
    gap: 0.4em;
    padding: 0;
    border: 0;
    background: none;
    color: var(--p-text-muted-color);
    font: inherit;
    font-size: 0.6875rem;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    cursor: pointer;
  }
}

.ft__name {
  padding: 0;
  border: 0;
  background: none;
  color: var(--p-text-color);
  font: inherit;
  font-family: var(--font-mono);
  font-size: 0.8125rem;
  text-align: start;
  cursor: pointer;

  &:hover { color: var(--p-primary-color); text-decoration: underline; }
  &:focus-visible { outline: 2px solid var(--p-primary-color); outline-offset: 2px; }
}

.ft__flags { display: flex; flex-wrap: wrap; gap: 0.2rem 0.6rem; }
.ft__flag { font-size: 0.75rem; font-weight: 600; }
.ft__owner { font-size: 0.75rem; color: var(--p-text-muted-color); }
.ft__num--warn { color: var(--status-warn); }
.ft__num { font-family: var(--font-mono); font-size: 0.75rem; font-variant-numeric: tabular-nums; color: var(--p-text-muted-color); }
.ft__group { display: inline-flex; align-items: center; gap: 0.4em; font-size: 0.8125rem; i { inline-size: 0.55rem; block-size: 0.55rem; border-radius: 50%; } }

.ft__prob { inline-size: 1%; white-space: nowrap; }

.ft__bar {
  display: inline-block;
  inline-size: 3.5rem;
  block-size: 0.45rem;
  margin-inline-end: 0.5rem;
  vertical-align: middle;
  border-radius: 999px;
  background: var(--p-content-hover-background);
  overflow: hidden;

  span { display: block; block-size: 100%; background: var(--p-primary-color); }
}

.ft__pct { font-family: var(--font-mono); font-size: 0.75rem; font-variant-numeric: tabular-nums; color: var(--p-text-muted-color); }
.ft__empty { margin: 0; color: var(--p-text-muted-color); font-size: 0.8125rem; }

.ft__more {
  align-self: center;
  padding: 0.4em 1em;
  border: 1px solid var(--p-content-border-color);
  border-radius: 999px;
  background: transparent;
  color: var(--p-text-color);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
}
</style>
