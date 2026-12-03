<script setup>
import { computed, ref, watch } from 'vue'
import { useT } from 'src/composables/useT'
import { GROUP_COLORS, ROLE_COLORS } from './featureColors'

/**
 * The feature tree as an outline: one feature to a line, indented under its parent, closed or open. Each line says what the feature is (its group by a
 * coloured dot, its problems and core by a mark), how many features are under it and how likely it is to be in a configuration. A click on a name shows
 * it in the diagram; typing in the search opens the way to each feature that matches.
 */
const props = defineProps({
  tree: { type: Object, default: null },
  // name -> { group, roles, probability }
  index: { type: Object, default: () => ({}) },
})
const emit = defineEmits(['reveal'])
const t = useT()

const query = ref('')
const open = ref(new Set())
const LIMIT = 1500
// a model that changed under the outline: the first two levels open
const reset = () => { open.value = new Set(props.tree ? [props.tree.name, ...props.tree.children.map((c) => c.name)] : []) }
watch(() => props.tree, reset, { immediate: true })

const matches = (node, q) => node.name.toLowerCase().includes(q)
// with a search, what matches and the way down to it; without, what is open
const visibleRows = computed(() => {
  const q = query.value.trim().toLowerCase()
  const rows = []
  const keep = (node) => (q ? matches(node, q) || node.children.some(keep) : true)
  const walk = (node, depth) => {
    if (!keep(node)) return
    const expanded = q ? node.children.some(keep) : open.value.has(node.name)
    rows.push({ node, depth, expanded, hit: !!q && matches(node, q) })
    if (expanded) for (const child of node.children) walk(child, depth + 1)
  }
  if (props.tree) walk(props.tree, 0)
  return rows
})
const shown = computed(() => visibleRows.value.slice(0, LIMIT))

const toggle = (node) => {
  const next = new Set(open.value)
  if (next.has(node.name)) next.delete(node.name); else next.add(node.name)
  open.value = next
}
const expandAll = () => {
  const all = new Set()
  const walk = (n) => { if (n.children.length) { all.add(n.name); n.children.forEach(walk) } }
  if (props.tree) walk(props.tree)
  open.value = all
}
const collapseAll = () => { open.value = new Set(props.tree ? [props.tree.name] : []) }

const info = (node) => props.index[node.name] ?? { roles: [], probability: null }
const marks = (node) => [...['dead', 'falseOptional', 'core'].filter((r) => info(node).roles.includes(r)), ...(info(node).used === 0 ? ['unused'] : [])]
const markText = (r) => (r === 'unused' ? t('labels.unused') : t(`labels.flag_${r === 'falseOptional' ? 'false_optional' : r}`))
const percent = (p) => `${Math.round(p * 100)}%`
</script>

<template>
  <div class="fo">
    <div class="fo__bar">
      <div class="fo__search">
        <i class="pi pi-search" aria-hidden="true"></i>
        <input v-model="query" type="search" :placeholder="t('labels.filter_features')" :aria-label="t('labels.filter_features')" />
      </div>
      <button type="button" class="fo__link" :disabled="!!query" @click="expandAll">{{ t('labels.outline_expand') }}</button>
      <button type="button" class="fo__link" :disabled="!!query" @click="collapseAll">{{ t('labels.outline_collapse') }}</button>
    </div>

    <p v-if="!tree" class="fo__empty">{{ t('labels.information_not_available') }}</p>
    <p v-else-if="!shown.length" class="fo__empty">{{ t('labels.nothing_matches') }}</p>
    <ul v-else class="fo__list" role="tree" :aria-label="t('labels.map_title')">
      <li
        v-for="r in shown"
        :key="r.node.name"
        class="fo__row"
        role="treeitem"
        :aria-level="r.depth + 1"
        :aria-expanded="r.node.children.length ? r.expanded : undefined"
        :style="{ '--depth': r.depth }"
      >
        <button v-if="r.node.children.length" type="button" class="fo__chev" :aria-label="r.expanded ? t('labels.outline_collapse') : t('labels.outline_expand')" :disabled="!!query" @click="toggle(r.node)">
          <i class="pi" :class="r.expanded ? 'pi-chevron-down' : 'pi-chevron-right'" aria-hidden="true"></i>
        </button>
        <span v-else class="fo__chev fo__chev--leaf" aria-hidden="true"></span>

        <span class="fo__dot" :style="{ background: r.node.group ? GROUP_COLORS[r.node.group] : 'var(--p-primary-color)' }" :title="r.node.group ? t(`labels.group_${r.node.group}`) : ''"></span>
        <button type="button" class="fo__name" :class="{ 'fo__name--hit': r.hit, 'fo__name--abstract': r.node.abstract }" :title="t('labels.show_in_diagram')" @click="emit('reveal', r.node.name)">{{ r.node.name }}</button>

        <span class="fo__marks">
          <span v-for="m in marks(r.node)" :key="m" class="fo__mark" :style="{ color: { dead: ROLE_COLORS.dead, falseOptional: ROLE_COLORS.falseOptional, core: ROLE_COLORS.core, unused: 'var(--status-warn)' }[m], borderColor: 'currentColor' }" :title="markText(m)" :aria-label="markText(m)"></span>
        </span>

        <span v-if="r.node.children.length" class="fo__count" :title="t('labels.features_n', { n: r.node.size - 1 })">{{ r.node.size - 1 }}</span>
        <span v-else class="fo__count"></span>
        <span class="fo__prob" :title="info(r.node).probability === null ? '' : percent(info(r.node).probability)">
          <template v-if="info(r.node).probability !== null">
            <span class="fo__bar"><span :style="{ inlineSize: percent(info(r.node).probability) }"></span></span>
            <span class="fo__pct">{{ percent(info(r.node).probability) }}</span>
          </template>
        </span>
      </li>
    </ul>
    <p v-if="visibleRows.length > shown.length" class="fo__empty">{{ t('labels.features_shown', { shown: shown.length, total: visibleRows.length }) }}</p>
  </div>
</template>

<style scoped lang="scss">
.fo { display: flex; flex-direction: column; gap: 0.6rem; }

.fo__bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.75rem; }

.fo__search {
  flex: 1;
  min-inline-size: 12rem;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.4rem 0.75rem;
  border: 1px solid var(--p-content-border-color);
  border-radius: 0.6rem;
  background: var(--p-content-background);
  color: var(--p-text-muted-color);

  &:focus-within { border-color: var(--p-primary-color); }
  input { flex: 1; min-width: 0; border: 0; outline: none; background: transparent; color: var(--p-text-color); font: inherit; }
}

.fo__link { padding: 0.2em 0.4em; border: 0; background: none; color: var(--p-primary-color); font: inherit; font-size: 0.8125rem; cursor: pointer; &:disabled { opacity: 0.4; cursor: default; } }
.fo__empty { margin: 0; color: var(--p-text-muted-color); font-size: 0.8125rem; }

.fo__list { margin: 0; padding: 0; list-style: none; }

// a line: the indent, the chevron, the dot, the name, then the figures on the right in columns that line up from one line to the next
.fo__row {
  display: grid;
  grid-template-columns: auto 0.55rem minmax(0, 1fr) auto 2.5rem 6.5rem;
  align-items: center;
  gap: 0.5rem;
  padding: 0.2rem 0.4rem 0.2rem calc(0.4rem + var(--depth) * 1.25rem);
  border-radius: 0.4rem;

  &:hover { background: var(--p-content-hover-background); }
}

.fo__chev {
  inline-size: 1.25rem;
  block-size: 1.25rem;
  display: inline-grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 0.3rem;
  background: none;
  color: var(--p-text-muted-color);
  font-size: 0.65rem;
  cursor: pointer;

  &:hover:not(:disabled) { background: var(--p-content-border-color); color: var(--p-text-color); }
  &--leaf { cursor: default; }
  &:focus-visible { outline: 2px solid var(--p-primary-color); }
}

.fo__dot { inline-size: 0.55rem; block-size: 0.55rem; border-radius: 50%; }

.fo__name {
  min-inline-size: 0;
  padding: 0;
  border: 0;
  background: none;
  color: var(--p-text-color);
  font: inherit;
  font-family: var(--font-mono);
  font-size: 0.8125rem;
  text-align: start;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;

  &:hover { color: var(--p-primary-color); text-decoration: underline; }
  &:focus-visible { outline: 2px solid var(--p-primary-color); outline-offset: 2px; }
  &--hit { background: color-mix(in srgb, var(--status-warn) 25%, transparent); border-radius: 0.2rem; }
  &--abstract { font-style: italic; }
}

.fo__marks { display: inline-flex; flex: none; gap: 0.25rem; }
.fo__mark { inline-size: 0.5rem; block-size: 0.5rem; flex: none; border-radius: 999px; background: currentColor; }

.fo__count { text-align: end; font-family: var(--font-mono); font-size: 0.75rem; font-variant-numeric: tabular-nums; color: var(--p-text-muted-color); }

.fo__prob { display: inline-flex; align-items: center; gap: 0.4rem; justify-content: flex-end; }
.fo__bar { inline-size: 3rem; block-size: 0.4rem; border-radius: 999px; background: var(--viz-track); overflow: hidden; span { display: block; block-size: 100%; background: var(--chart-1); } }
.fo__pct { inline-size: 2.2rem; text-align: end; font-family: var(--font-mono); font-size: 0.6875rem; font-variant-numeric: tabular-nums; color: var(--p-text-muted-color); }
</style>
