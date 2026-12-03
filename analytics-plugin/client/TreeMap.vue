<script setup>
import { computed, ref, watch } from 'vue'
import { useT } from 'src/composables/useT'
import { ownerName, squarify } from './modelStats'
import { GROUP_COLORS, OTHER_COLOR, ROLE_COLORS, mainRole, ownerColors, tint } from './featureColors'

/**
 * The feature tree as a map: each box a feature, as big as the features it holds, with its own features inside it one level down. A click goes into a
 * feature (the map becomes its part of the tree; the path above is a row of buttons to go back); a feature with nothing under it is shown in the diagram.
 * Colour says the kind of group a feature is in, or how likely it is to be in a configuration.
 */
const props = defineProps({
  tree: { type: Object, default: null },
  // name -> { probability, roles: [...] }
  index: { type: Object, default: () => ({}) },
  // how many products the line has (0: none, so there is no usage to colour by)
  products: { type: Number, default: 0 },
  // the colouring the map starts with
  mode: { type: String, default: 'group' },
})
const emit = defineEmits(['reveal'])
const t = useT()

const COLORS = GROUP_COLORS
const ROLES = ['dead', 'falseOptional', 'core', 'variant', 'unique', 'leaf']
const colorBy = ref(props.mode)
const owners = computed(() => Object.fromEntries(Object.entries(props.index).filter(([, v]) => v.owner).map(([k, v]) => [k, v.owner])))
const ownerPalette = computed(() => ownerColors(owners.value))
const hasOwners = computed(() => Object.keys(ownerPalette.value).length > 1)
const modes = computed(() => [
  ['group', t('labels.map_by_group')],
  ['role', t('labels.map_by_role')],
  ['probability', t('labels.map_by_probability')],
  ...(hasOwners.value ? [['owner', t('labels.map_by_module')]] : []),
  ...(props.products > 0 ? [['usage', t('labels.map_by_usage')]] : []),
])
const path = ref([])
const root = computed(() => path.value.at(-1) ?? props.tree)
// a model that changed under the map: start again from its root
watch(() => props.tree, () => { path.value = [] })

const outer = { x: 0, y: 0, w: 2, h: 1 }
const cells = computed(() => {
  const children = root.value?.children ?? []
  return squarify(children.map((node) => ({ node, value: node.size })), outer).map((box) => ({
    ...box,
    node: box.item.node,
    inner: squarify(box.item.node.children.map((node) => ({ node, value: node.size })), outer).map((b) => ({ ...b, node: b.item.node })),
  }))
})

const pct = (n, of) => `${(n / of) * 100}%`
const style = (box, of = 2) => ({ insetInlineStart: pct(box.x, of), insetBlockStart: pct(box.y, 1), inlineSize: pct(box.w, of), blockSize: pct(box.h, 1) })
// what a box is coloured by: its group, its role, or how likely it is to be in a configuration. Always a soft tint with a stripe on top, so the
// names stay readable and a strip of colour says what it is.
const accent = (node) => {
  if (colorBy.value === 'role') { const r = mainRole(props.index[node.name]?.roles); return r ? ROLE_COLORS[r] : 'var(--p-text-muted-color)' }
  if (colorBy.value === 'probability') return 'var(--chart-1)'
  if (colorBy.value === 'owner') return ownerPalette.value[props.index[node.name]?.owner] ?? OTHER_COLOR
  if (colorBy.value === 'usage') return 'var(--chart-3)'
  return node.group ? COLORS[node.group] : 'var(--p-primary-color)'
}
// how much of the line's products choose a feature, 0 to 1 (null without products)
const usedShare = (node) => { const used = props.index[node.name]?.used; return used === null || used === undefined || !props.products ? null : used / props.products }
const chance = (node) => props.index[node.name]?.probability
const fill = (node, level = 0) => {
  if (colorBy.value === 'probability') {
    const p = chance(node)
    return p === undefined || p === null ? tint('var(--p-text-muted-color)', 8) : tint('var(--chart-1)', Math.round(8 + p * 52))
  }
  if (colorBy.value === 'usage') {
    const share = usedShare(node)
    // a feature no product chooses is the one to look at: warm, not a pale green
    return share === null ? tint('var(--p-text-muted-color)', 8) : share === 0 ? tint('var(--status-warn)', 28) : tint('var(--chart-3)', Math.round(10 + share * 50))
  }
  return tint(accent(node), level ? 30 : 42)
}
const stripe = (node) => (colorBy.value === 'probability' || colorBy.value === 'usage' ? 'transparent' : accent(node))
// a feature that is dead or false optional is ringed whatever the colour says
const problem = (node) => { const roles = props.index[node.name]?.roles ?? []; return roles.includes('dead') ? 'var(--status-bad)' : roles.includes('falseOptional') ? 'var(--status-warn)' : null }
const details = (node) => {
  const info = props.index[node.name]
  const lines = [node.name, t('labels.features_n', { n: node.size })]
  if (node.group) lines.push(t(`labels.group_${node.group}`))
  if (info?.probability !== undefined && info.probability !== null) lines.push(`${Math.round(info.probability * 100)}%`)
  if (info?.owner) lines.push(ownerName(info.owner))
  if (info?.used !== undefined && info.used !== null) lines.push(t('labels.used_by', { n: info.used, of: props.products }))
  return lines.join(' · ')
}
// a label is written where its box is big enough for it
const fits = (box, wide) => box.w * 50 >= wide && box.h * 100 >= 12
const into = (node) => { if (node.children.length) path.value = [...path.value, node]; else emit('reveal', node.name) }
const up = (i) => { path.value = path.value.slice(0, i) }
</script>

<template>
  <div class="tm">
    <div class="tm__bar">
      <nav class="tm__path" :aria-label="t('labels.map_path')">
        <button type="button" class="tm__crumb" :disabled="!path.length" @click="up(0)">{{ tree?.name }}</button>
        <template v-for="(node, i) in path" :key="node.name">
          <i class="pi pi-angle-right" aria-hidden="true"></i>
          <button type="button" class="tm__crumb" :disabled="i === path.length - 1" @click="up(i + 1)">{{ node.name }}</button>
        </template>
      </nav>
      <button v-if="root" type="button" class="tm__reveal" @click="emit('reveal', root.name)"><i class="pi pi-external-link" aria-hidden="true"></i> {{ t('labels.show_in_diagram') }}</button>
      <label class="tm__mode">
        <span>{{ t('labels.map_color') }}</span>
        <select v-model="colorBy">
          <option v-for="[id, label] in modes" :key="id" :value="id">{{ label }}</option>
        </select>
      </label>
    </div>

    <ul v-if="tree && colorBy === 'group'" class="tm__legend">
      <li v-for="(color, key) in COLORS" :key="key"><span class="tm__dot" :style="{ background: color }"></span>{{ t(`labels.group_${key}`) }}</li>
    </ul>
    <ul v-else-if="tree && colorBy === 'owner'" class="tm__legend">
      <li v-for="(color, name) in ownerPalette" :key="name"><span class="tm__dot" :style="{ background: color }"></span>{{ ownerName(name) }}</li>
    </ul>
    <ul v-else-if="tree && colorBy === 'usage'" class="tm__legend">
      <li><span class="tm__dot" :style="{ background: 'var(--status-warn)' }"></span>{{ t('labels.used_never') }}</li>
      <li><span class="tm__dot" :style="{ background: 'var(--chart-3)' }"></span>{{ t('labels.used_by', { n: '≥1', of: products }) }}</li>
    </ul>
    <ul v-else-if="tree && colorBy === 'role'" class="tm__legend">
      <li v-for="r in ROLES" :key="r"><span class="tm__dot" :style="{ background: ROLE_COLORS[r] }"></span>{{ t(`labels.flag_${r === 'falseOptional' ? 'false_optional' : r}`) }}</li>
    </ul>
    <div v-else-if="tree && colorBy === 'probability'" class="tm__ramp"><span>0%</span><span class="tm__gradient"></span><span>100%</span></div>

    <p v-if="!tree" class="tm__empty">{{ t('labels.information_not_available') }}</p>
    <p v-else-if="!cells.length" class="tm__empty">{{ root.name }} · {{ t('labels.map_leaf') }}</p>
    <div v-else class="tm__plot" role="group" :aria-label="t('labels.map_title')">
      <button
        v-for="c in cells"
        :key="c.node.name"
        type="button"
        class="tm__cell"
        :style="style(c)"
        :title="details(c.node)"
        @click="into(c.node)"
      >
        <span class="tm__fill" :style="{ background: fill(c.node), boxShadow: `inset 0 3px 0 ${stripe(c.node)}` }"></span>
        <span v-if="problem(c.node)" class="tm__flag" :style="{ borderColor: problem(c.node) }"></span>
        <span v-if="fits(c, 9)" class="tm__label">
          <strong>{{ c.node.name }}</strong>
          <small v-if="c.node.children.length">{{ c.node.size }}</small>
        </span>
        <span v-if="c.inner.length && c.h * 100 > 30 && c.w * 50 > 14" class="tm__inner" aria-hidden="true">
          <span v-for="k in c.inner" :key="k.node.name" class="tm__sub" :style="{ ...style(k), background: fill(k.node, 1), borderInlineStartColor: stripe(k.node), outlineColor: problem(k.node) ?? 'transparent' }">
            <small v-if="(k.w / 2) * (c.w / 2) * 100 >= 9 && k.h * c.h * 100 >= 7">{{ k.node.name }}</small>
          </span>
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped lang="scss">
.tm { display: flex; flex-direction: column; flex: 1; gap: 0.6rem; min-block-size: 0; }

.tm__bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; }
.tm__path { display: flex; flex-wrap: wrap; align-items: center; gap: 0.15rem; flex: 1; min-inline-size: 0; font-size: 0.8125rem; color: var(--p-text-muted-color); }

.tm__crumb {
  padding: 0.15em 0.5em;
  border: 0;
  border-radius: 0.3rem;
  background: none;
  color: var(--p-primary-color);
  font: inherit;
  font-family: var(--font-mono);
  cursor: pointer;

  &:disabled { color: var(--p-text-color); font-weight: 600; cursor: default; }
  &:not(:disabled):hover { background: var(--p-content-hover-background); }
}

.tm__reveal { padding: 0.2em 0.6em; border: 0; background: none; color: var(--p-primary-color); font: inherit; font-size: 0.8125rem; cursor: pointer; }

.tm__mode {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.8125rem;
  color: var(--p-text-muted-color);

  select { padding: 0.2em 0.6em; border: 1px solid var(--p-content-border-color); border-radius: 0.5rem; background: var(--p-content-background); color: var(--p-text-color); font: inherit; }
}

.tm__empty { color: var(--p-text-muted-color); }

// the boxes are placed by share of the plot, so the map is whatever size its box is; two to one is the shape the layout was made for
.tm__plot {
  position: relative;
  flex: 1;
  min-block-size: 16rem;
  inline-size: 100%;
}

.tm__legend { display: flex; flex-wrap: wrap; gap: 0.25rem 1rem; margin: 0; padding: 0; list-style: none; font-size: 0.75rem; color: var(--p-text-muted-color); li { display: inline-flex; align-items: center; gap: 0.4em; } }
.tm__dot { inline-size: 0.6rem; block-size: 0.6rem; border-radius: 50%; }
.tm__ramp { display: flex; align-items: center; gap: 0.5rem; font-size: 0.75rem; color: var(--p-text-muted-color); }
.tm__gradient { inline-size: 8rem; block-size: 0.5rem; border-radius: 999px; background: linear-gradient(to right, color-mix(in srgb, var(--chart-1) 8%, var(--p-content-background)), color-mix(in srgb, var(--chart-1) 60%, var(--p-content-background))); }

.tm__cell {
  position: absolute;
  padding: 0;
  border: 0;
  background: none;
  text-align: start;
  cursor: pointer;
  // the surface shows between boxes: a 2px gap by inset on the fill, not a line drawn around
  &:focus-visible { outline: 2px solid var(--p-text-color); outline-offset: -2px; z-index: 2; }
  &:hover .tm__fill { filter: brightness(1.12); }
}

.tm__fill { position: absolute; inset: 1px; border-radius: 0.3rem; }
.tm__flag { position: absolute; inset: 1px; border: 2px solid; border-radius: 0.3rem; pointer-events: none; }

.tm__label {
  position: absolute;
  inset-block-start: 0.4rem;
  inset-inline: 0.55rem;
  display: flex;
  align-items: baseline;
  gap: 0.4rem;
  color: var(--p-text-color);
  font-size: 0.75rem;
  overflow: hidden;
  white-space: nowrap;
  text-shadow: 0 0 3px var(--p-content-background);

  strong { overflow: hidden; text-overflow: ellipsis; }
  small { opacity: 0.8; font-family: var(--font-mono); }
}

.tm__inner { position: absolute; inset: 1.7rem 0.4rem 0.4rem; }
.tm__sub {
  position: absolute;
  border-radius: 0.2rem;
  border-inline-start: 2px solid transparent;
  outline: 2px solid transparent;
  outline-offset: -2px;
  box-shadow: 0 0 0 1px var(--p-content-background);
  overflow: hidden;

  small { display: block; padding: 0.15rem 0.3rem; font-size: 0.625rem; color: var(--p-text-color); white-space: nowrap; text-shadow: 0 0 3px var(--p-content-background); }
}
</style>
