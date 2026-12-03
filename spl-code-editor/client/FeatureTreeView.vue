<script setup>
import { ref, computed, nextTick, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { brokenConstraints, completeTree, formulaText, groupProblems, visibleFor } from './featureTree.js'

const props = defineProps({
  tree: { type: Object, required: true },
  chosen: { type: Object, required: true },
  here: { type: Array, default: () => [] },
  needed: { type: Array, default: () => [] },
  filter: { type: String, default: '' },
  only: { type: Array, default: null },
  onlyHere: { type: Boolean, default: false },
})
const emit = defineEmits(['toggle'])
const { t } = useI18n()
const tr = (key, params) => t(`splCodeEditor.${key}`, params ?? {})

const collapsed = ref(new Set())
const hereSet = computed(() => new Set(props.here))
const onlyList = computed(() => props.only ?? (props.onlyHere ? props.here : null))
const selected = computed(() => completeTree(props.tree, props.chosen))
const forced = computed(() => completeTree(props.tree, []))
const reasons = computed(() => {
  const out = new Map()
  for (const cause of props.chosen) {
    if (!props.tree.byName.has(cause) || forced.value.has(cause)) continue
    for (const name of completeTree(props.tree, [cause])) {
      if (name === cause || forced.value.has(name) || props.chosen.has(name)) continue
      if (!out.has(name)) out.set(name, [])
      out.get(name).push(cause)
    }
  }
  return out
})
const namesOf = (list) => (list.length > 2 ? `${list.slice(0, 2).join(', ')} +${list.length - 2}` : list.join(', '))
const problems = computed(() => groupProblems(props.tree, selected.value))
const broken = computed(() => brokenConstraints(props.tree, selected.value))
const neededSet = computed(() => {
  const out = new Set()
  for (const p of problems.value) (p.tooMany ? p.on : p.options.filter((name) => !selected.value.has(name))).forEach((name) => out.add(name))
  for (const name of props.needed) if (props.tree.byName.has(name) && !selected.value.has(name)) out.add(name)
  return out
})
const visible = computed(() => {
  const f = props.filter.trim().toLowerCase()
  if (!f) return null
  return visibleFor(props.tree, (node) => node.name.toLowerCase().includes(f))
})

const groupLabel = (g) => {
  if (g.kind) return tr(`ft_${g.kind}`)
  if (g.unbounded) return tr('ft_at_least', { min: g.min })
  if (g.max === g.min) return tr('ft_exactly', { min: g.min })
  return tr('ft_between', { min: g.min, max: g.max })
}

const rows = computed(() => {
  const out = []
  if (onlyList.value) {
    const only = new Set(onlyList.value)
    const f = props.filter.trim().toLowerCase()
    const walk = (node) => {
      if (node.parent && only.has(node.name) && (!f || node.name.toLowerCase().includes(f))) out.push({ type: 'feature', node, depth: 0 })
      node.groups.forEach((g) => g.features.forEach(walk))
    }
    walk(props.tree.root)
    return out
  }
  const shown = (node) => !visible.value || visible.value.has(node.name)
  const render = (node, depth) => {
    if (!shown(node)) return
    out.push({ type: 'feature', node, depth })
    if (collapsed.value.has(node.name) && !visible.value) return
    let last = null
    node.groups.forEach((g, index) => {
      const members = g.features.filter(shown)
      if (!members.length) return
      const label = groupLabel(g)
      const plain = g.kind === 'mandatory' || g.kind === 'optional'
      if (!(plain && label === last)) out.push({ type: 'group', key: `${node.name}#${index}`, label, depth: depth + 1 })
      last = plain ? label : null
      members.forEach((c) => render(c, depth + 2))
    })
  }
  render(props.tree.root, 0)
  return out
})

watch(() => [...props.here, ...neededSet.value].join('|'), () => {
  const open = new Set(collapsed.value)
  for (const name of [...props.here, ...neededSet.value]) for (let x = props.tree.byName.get(name)?.parent; x; x = x.parent) open.delete(x.name)
  collapsed.value = open
}, { immediate: true })

const toggleCollapse = (name) => {
  const next = new Set(collapsed.value)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  collapsed.value = next
}

const stateOf = (node) => {
  const isChosen = props.chosen.has(node.name)
  const isOn = selected.value.has(node.name)
  const isForced = node.parent !== null && forced.value.has(node.name)
  const implied = isOn && !isChosen && !isForced && node.parent !== null
  return { isChosen, isOn, isForced, implied, because: implied ? reasons.value.get(node.name) ?? [] : [] }
}
const titleOf = (node) => {
  const s = stateOf(node)
  if (!node.parent) return tr('ft_root')
  if (s.isForced) return tr('ft_forced_title')
  if (s.isChosen) return tr('ft_click_deselect')
  if (s.implied) return s.because.length ? tr('ft_click_implied_by', { names: s.because.join(', ') }) : tr('ft_click_implied')
  return tr('ft_click_select')
}
const ruleOf = (g) => (g.kind === 'alternative' || g.kind === 'or' ? tr(`ft_rule_${g.kind}`) : groupLabel(g))
const onToggle = async (event, node) => {
  const box = event.target
  emit('toggle', node.name)
  await nextTick()
  box.checked = stateOf(node).isOn
}
const problemText = (p) => tr('ft_problem', { parent: p.parent, rule: ruleOf(p.group), n: p.on.length })
</script>

<template>
  <div class="ftv" data-test="feature-tree">
    <ul v-if="problems.length || broken.length" class="ftv__problems" data-test="ft-problems" role="alert">
      <li v-for="(p, i) in problems" :key="`g${i}`">{{ problemText(p) }}</li>
      <li v-for="(f, i) in broken" :key="`c${i}`">{{ tr('ft_constraint', { text: formulaText(f) }) }}</li>
    </ul>
    <p v-else class="ftv__valid" data-test="ft-valid"><i class="pi pi-check-circle" aria-hidden="true" /> {{ tr('ft_valid') }}</p>
    <div class="ftv__body" role="tree">
      <template v-for="r in rows" :key="r.type === 'feature' ? r.node.name : r.key">
        <div v-if="r.type === 'group'" class="ftv__group" :style="{ paddingLeft: `${r.depth * 18 + 20}px` }">{{ r.label }}</div>
        <div v-else class="ftv__row" :class="{ 'ftv__row--on': stateOf(r.node).isOn, 'ftv__row--needed': neededSet.has(r.node.name), 'ftv__row--here': hereSet.has(r.node.name) && !neededSet.has(r.node.name) && r.node.parent && !stateOf(r.node).isForced }" role="treeitem" :aria-selected="stateOf(r.node).isOn" :style="{ paddingLeft: `${r.depth * 18}px` }" data-test="ft-row">
          <span v-if="r.node.groups.length && !onlyList" class="ftv__toggle" role="button" tabindex="0" :aria-label="collapsed.has(r.node.name) ? tr('ft_expand') : tr('ft_collapse')" @click="toggleCollapse(r.node.name)" @keydown.enter.prevent="toggleCollapse(r.node.name)">{{ collapsed.has(r.node.name) && !visible ? '▸' : '▾' }}</span>
          <span v-else class="ftv__toggle" />
          <label class="ftv__label" :title="titleOf(r.node)">
            <input type="checkbox" :name="`sce-feature-${r.node.name}`" :checked="stateOf(r.node).isOn" :disabled="!r.node.parent || stateOf(r.node).isForced" data-test="cfg-feature" @change="onToggle($event, r.node)">
            <span class="ftv__name" :class="{ 'ftv__name--implied': stateOf(r.node).implied || stateOf(r.node).isForced, 'ftv__name--abstract': r.node.abstract }">{{ r.node.name }}</span>
          </label>
          <span v-if="stateOf(r.node).isForced" class="ftv__tag" :title="tr('ft_forced_title')" data-test="ft-forced">{{ tr('ft_forced') }}</span>
          <span v-else-if="stateOf(r.node).implied" class="ftv__tag" :title="titleOf(r.node)" data-test="ft-implied">{{ stateOf(r.node).because.length ? tr('ft_implied_by', { names: namesOf(stateOf(r.node).because) }) : tr('ft_implied') }}</span>
          <span v-if="neededSet.has(r.node.name)" class="ftv__here ftv__here--needed" :title="tr('ft_needed_title')" data-test="ft-needed">{{ tr('ft_needed') }}</span>
          <span v-else-if="hereSet.has(r.node.name) && r.node.parent && !stateOf(r.node).isForced" class="ftv__here" :title="tr('here_badge_title')">{{ tr('here_badge') }}</span>
        </div>
      </template>
      <p v-if="!rows.length" class="ftv__empty">{{ tr('config_no_match') }}</p>
    </div>
  </div>
</template>

<style scoped>
.ftv { font-size: 13px; }
.ftv__problems { margin: 4px 0; padding: 6px 8px 6px 24px; border-radius: 6px; color: var(--status-bad, #dc2626); background: rgba(220, 38, 38, 0.06); font-size: 12.5px; }
.ftv__valid { margin: 4px 0; color: var(--status-ok, #16a34a); font-size: 12.5px; }
.ftv__body { padding: 4px 0; }
.ftv__group { padding-top: 2px; font-size: 11px; opacity: 0.6; text-transform: uppercase; letter-spacing: 0.04em; }
.ftv__row { display: flex; align-items: center; gap: 6px; padding-top: 2px; padding-bottom: 2px; min-width: 0; }
.ftv__toggle { width: 14px; display: inline-block; flex-shrink: 0; cursor: pointer; color: var(--p-text-muted-color); user-select: none; }
.ftv__label { display: inline-flex; align-items: center; gap: 6px; min-width: 0; cursor: pointer; }
.ftv__label:has(input:disabled) { cursor: default; }
.ftv__name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ftv__name--implied { opacity: 0.75; }
.ftv__name--abstract { font-style: italic; }
.ftv__tag { font-size: 11px; opacity: 0.55; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.ftv__here { margin-left: auto; flex-shrink: 0; font-size: 11px; padding: 0 6px; border-radius: 10px; background: var(--p-content-hover-background); color: var(--p-text-secondary-color, var(--p-text-muted-color)); }
.ftv__row--here { background: color-mix(in srgb, var(--p-primary-color) 20%, transparent); box-shadow: inset 3px 0 0 var(--p-primary-color); border-radius: 4px; }
.ftv__row--here .ftv__name { font-weight: 600; }
.ftv__row--here .ftv__here { background: var(--p-primary-color); color: var(--p-primary-contrast-color, #fff); }
.ftv__row--needed { background: rgba(220, 38, 38, 0.08); border-radius: 4px; }
.ftv__row--needed .ftv__name { color: var(--status-bad, #dc2626); font-weight: 600; }
.ftv__here--needed { background: var(--status-bad, #dc2626); color: #fff; }
.ftv__empty { margin: 4px 0; color: var(--p-text-muted-color); font-size: 12px; }
</style>
