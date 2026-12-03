<script setup>
import { computed, ref } from 'vue'
import { useT } from 'src/composables/useT'

/**
 * The cross-tree constraints as a chord diagram: the features the constraints name around a circle (those of one module together), a curve between
 * every two that a constraint ties, and the busiest features biggest. Pointing at a feature lights its curves; a click lists the constraints
 * that name it, and shows it in the diagram.
 */
const props = defineProps({
  // { nodes: [{ name, degree }], links: [{ a, b, weight, texts }] }
  graph: { type: Object, default: () => ({ nodes: [], links: [] }) },
  // name -> colour (the module of a feature), or nothing
  colorOf: { type: Function, default: () => 'var(--chart-1)' },
  // name -> what to sort the circle by (the module), so the features of one are side by side
  groupOf: { type: Function, default: () => '' },
})
const emit = defineEmits(['reveal'])
const t = useT()

const R = 150
const hover = ref(null)
const picked = ref(null)
const nodes = computed(() => {
  const sorted = [...props.graph.nodes].sort((a, b) => String(props.groupOf(a.name)).localeCompare(String(props.groupOf(b.name))) || a.name.localeCompare(b.name))
  return sorted.map((n, i) => {
    const angle = (i / sorted.length) * Math.PI * 2 - Math.PI / 2
    return { ...n, x: Math.cos(angle) * R, y: Math.sin(angle) * R, angle, r: 3 + Math.sqrt(n.degree) * 1.6 }
  })
})
const at = computed(() => Object.fromEntries(nodes.value.map((n) => [n.name, n])))
const curve = (l) => {
  const a = at.value[l.a], b = at.value[l.b]
  // through a point near the middle, so crossing links bend towards the centre
  return `M${a.x},${a.y} Q${(a.x + b.x) * 0.12},${(a.y + b.y) * 0.12} ${b.x},${b.y}`
}
const on = (l) => !hover.value || l.a === hover.value || l.b === hover.value
const active = computed(() => hover.value ?? picked.value)
const picked_links = computed(() => (picked.value ? props.graph.links.filter((l) => l.a === picked.value || l.b === picked.value) : []))
const texts = computed(() => [...new Set(picked_links.value.flatMap((l) => l.texts))])
// a label is written for every feature when there are few, else for the busiest only
const labelled = computed(() => (nodes.value.length <= 40 ? nodes.value : nodes.value.slice(0, 40)))
const labelled_names = computed(() => new Set(labelled.value.map((n) => n.name)))
const pick = (name) => { picked.value = picked.value === name ? null : name; if (picked.value) emit('reveal', name) }
</script>

<template>
  <div class="cg">
    <p v-if="!nodes.length" class="cg__empty">{{ t('labels.rel_none_constraints') }}</p>
    <template v-else>
      <svg class="cg__svg" viewBox="-230 -200 460 400" role="group" :aria-label="t('labels.rel_constraints')">
        <path v-for="l in graph.links" :key="`${l.a}-${l.b}`" :d="curve(l)" class="cg__link" :class="{ 'cg__link--off': !on(l) }" :style="{ strokeWidth: Math.min(1 + l.weight, 5) }" fill="none" />
        <g v-for="n in nodes" :key="n.name" class="cg__node" :class="{ 'cg__node--on': active === n.name }" tabindex="0" role="button" :aria-label="n.name" @mouseenter="hover = n.name" @mouseleave="hover = null" @focus="hover = n.name" @blur="hover = null" @click="pick(n.name)" @keydown.enter="pick(n.name)">
          <circle :cx="n.x" :cy="n.y" :r="n.r" :fill="colorOf(n.name)" />
          <text v-if="labelled_names.has(n.name)" :x="n.x + Math.cos(n.angle) * (n.r + 4)" :y="n.y + Math.sin(n.angle) * (n.r + 4)" :text-anchor="Math.cos(n.angle) < -0.1 ? 'end' : Math.cos(n.angle) > 0.1 ? 'start' : 'middle'" dominant-baseline="middle">{{ n.name }}</text>
        </g>
      </svg>
      <div v-if="picked" class="cg__texts">
        <strong>{{ t('labels.rel_select_constraints', { name: picked }) }}</strong>
        <code v-for="text in texts" :key="text">{{ text }}</code>
      </div>
    </template>
  </div>
</template>

<style scoped lang="scss">
.cg { display: flex; flex-direction: column; gap: 0.6rem; }
.cg__empty { margin: 0; color: var(--p-text-muted-color); font-size: 0.8125rem; }
.cg__svg { inline-size: 100%; block-size: auto; max-block-size: 70vh; }

.cg__link { stroke: var(--p-text-muted-color); opacity: 0.45; transition: opacity 0.1s; &--off { opacity: 0.06; } }
.cg__node { cursor: pointer; outline: none; }
.cg__node circle { stroke: var(--p-content-background); stroke-width: 2; }
.cg__node text { font-size: 7px; fill: var(--p-text-color); pointer-events: none; }
.cg__node--on text { font-weight: 700; }
.cg__node:focus-visible circle { stroke: var(--p-text-color); }

.cg__texts { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.8125rem; code { font-family: var(--font-mono); font-size: 0.75rem; color: var(--p-text-muted-color); } }
</style>
