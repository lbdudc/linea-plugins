<script setup>
import { computed } from 'vue'

/**
 * How a whole divides: one thin bar, its parts side by side with a 2px gap, and under it a legend with the name, the number and the share of each.
 * The numbers are in the legend (and the tooltip), not on the segments, so a small part never has a label that does not fit.
 */
const props = defineProps({
  title: { type: String, required: true },
  // [{ label, value, color }], in a fixed order
  parts: { type: Array, default: () => [] },
  unit: { type: String, default: '' },
  // no frame of its own: it is one of the charts stacked in a larger one
  plain: { type: Boolean, default: false },
  // with `selectable`, a part (in the bar or the legend) can be chosen: `selected` is the `key` of the one that is open
  selectable: { type: Boolean, default: false },
  selected: { type: String, default: '' },
})
const emit = defineEmits(['select'])

const total = computed(() => props.parts.reduce((n, p) => n + p.value, 0))
const drawn = computed(() => props.parts.filter((p) => p.value > 0))
const percent = (n) => (total.value ? `${Math.round((n / total.value) * 100)}%` : '0%')
</script>

<template>
  <figure class="sb" :class="{ 'sb--plain': plain }">
    <figcaption class="sb__title">{{ title }}</figcaption>
    <div v-if="!total" class="sb__empty">—</div>
    <template v-else>
      <div class="sb__bar" role="img" :aria-label="parts.map((p) => `${p.label} ${p.value}`).join(', ')">
        <component
          :is="selectable ? 'button' : 'span'"
          v-for="p in drawn"
          :key="p.label"
          class="sb__part"
          :class="{ 'sb__part--dim': selected && selected !== (p.key ?? p.label) }"
          :style="{ flexGrow: p.value, background: p.color }"
          :title="`${p.label}: ${p.value} ${unit} (${percent(p.value)})`"
          :type="selectable ? 'button' : undefined"
          @click="selectable && emit('select', p.key ?? p.label)"
        />
      </div>
      <ul class="sb__legend">
        <li v-for="p in parts" :key="p.label" :class="{ 'sb__none': !p.value, 'sb__pick': selectable && p.value, 'sb__open': selected === (p.key ?? p.label) }" @click="selectable && p.value && emit('select', p.key ?? p.label)">
          <span class="sb__dot" :style="{ background: p.color }"></span>
          <span class="sb__name">{{ p.label }}</span>
          <span class="sb__val">{{ p.value }}</span>
          <span class="sb__pct">{{ percent(p.value) }}</span>
        </li>
      </ul>
    </template>
  </figure>
</template>

<style scoped lang="scss">
.sb {
  margin: 0;
  align-self: start;
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  padding: 0.8rem;
  border: 1px solid var(--p-content-border-color);
  border-radius: 0.6rem;

  &--plain { align-self: stretch; padding: 0.8rem 0; border: 0; border-radius: 0; }
  &__title { font-size: 0.8125rem; font-weight: 600; }
  &__empty { color: var(--p-text-muted-color); }
  &__bar { display: flex; gap: 2px; block-size: 0.75rem; }
  &__part { min-inline-size: 2px; border: 0; padding: 0; border-radius: 0.25rem; }
  &__part--dim { opacity: 0.4; }
  &__pick { cursor: pointer; }
  &__open .sb__name { font-weight: 600; }
  &__legend {
    display: grid;
    gap: 0.35rem;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 0.8125rem;

    li { display: grid; grid-template-columns: auto 1fr auto 3.5em; align-items: center; gap: 0.5rem; }
  }
  &__none { opacity: 0.5; }
  &__dot { inline-size: 0.6rem; block-size: 0.6rem; border-radius: 50%; }
  &__val { font-family: var(--font-mono); font-weight: 600; font-variant-numeric: tabular-nums; }
  &__pct { text-align: end; color: var(--p-text-muted-color); font-variant-numeric: tabular-nums; }
}

.sb button.sb__part { cursor: pointer; }
</style>
