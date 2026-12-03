<script setup>
import { computed, ref } from 'vue'
import { niceMax } from './modelStats'

/**
 * Columns for one series: a title, a few hairline gridlines, thin columns that grow from the baseline, the value of the tallest on its cap, a
 * tooltip on each column (by mouse or keyboard), and the same numbers as a table. One series, so it has no legend: the title says what it is.
 */
const props = defineProps({
  title: { type: String, default: '' },
  // [{ label, value, note? }]: `label` is under the column, `note` goes in its tooltip
  items: { type: Array, default: () => [] },
  // what a value counts (for the tooltip and the table)
  unit: { type: String, default: '' },
  // the label of the other column of the table
  labelHeading: { type: String, default: '' },
  tableLabel: { type: String, default: 'Table' },
  // the colour of the columns: a categorical slot of the page's palette
  color: { type: String, default: 'var(--chart-1)' },
  format: { type: Function, default: (n) => String(n) },
  // no frame of its own: it is one of the charts stacked in a larger one
  plain: { type: Boolean, default: false },
  // the column that is open (its features are shown elsewhere), or -1; with `selectable` a click or Enter on a column says which
  selected: { type: Number, default: -1 },
  selectable: { type: Boolean, default: false },
})
const emit = defineEmits(['select'])

const hover = ref(-1)
const max = computed(() => Math.max(0, ...props.items.map((i) => i.value)))
const top = computed(() => niceMax(max.value))
const ticks = computed(() => [top.value, top.value / 2, 0].map((value) => ({ value, at: 100 - (value / top.value) * 100 })))
const tallest = computed(() => (max.value > 0 ? props.items.findIndex((i) => i.value === max.value) : -1))
// with many columns, a label under every one would collide: every nth, and the tooltip names the rest
const step = computed(() => Math.max(1, Math.ceil(props.items.length / 10)))
const tip = computed(() => (hover.value >= 0 ? props.items[hover.value] : null))
const tipLeft = computed(() => `${((hover.value + 0.5) / props.items.length) * 100}%`)
</script>

<template>
  <figure class="cc" :class="{ 'cc--plain': plain }">
    <figcaption v-if="title" class="cc__title">{{ title }}</figcaption>
    <div v-if="!items.length || !max" class="cc__empty">—</div>
    <template v-else>
      <div class="cc__plot">
        <div class="cc__grid" aria-hidden="true">
          <div v-for="t in ticks" :key="t.value" class="cc__tick" :style="{ insetBlockStart: `${t.at}%` }"><span>{{ format(t.value) }}</span></div>
        </div>
        <div class="cc__cols" @mouseleave="hover = -1">
          <div
            v-for="(item, i) in items"
            :key="i"
            class="cc__slot"
            tabindex="0"
            role="img"
            :aria-label="`${item.label}: ${format(item.value)} ${unit}`"
            :class="{ 'cc__slot--pick': selectable }"
            :aria-pressed="selectable ? selected === i : undefined"
            @mouseenter="hover = i"
            @focus="hover = i"
            @blur="hover = -1"
            @click="selectable && emit('select', i)"
            @keydown.enter="selectable && emit('select', i)"
          >
            <div class="cc__bar">
              <span v-if="i === tallest" class="cc__val">{{ format(item.value) }}</span>
              <div class="cc__col" :style="{ blockSize: `${(item.value / top) * 100}%`, background: color }" :class="{ 'cc__col--on': hover === i, 'cc__col--open': selected === i, 'cc__col--dim': selected >= 0 && selected !== i }" />
            </div>
            <span class="cc__x">{{ i % step === 0 ? item.label : '' }}</span>
          </div>
          <div v-if="tip" class="cc__tip" role="status" :style="{ insetInlineStart: tipLeft }">
            <strong>{{ tip.label }}</strong>
            <span>{{ format(tip.value) }} {{ unit }}</span>
            <span v-if="tip.note" class="cc__note">{{ tip.note }}</span>
          </div>
        </div>
      </div>
      <details class="cc__table">
        <summary>{{ tableLabel }}</summary>
        <table>
          <thead><tr><th scope="col">{{ labelHeading }}</th><th scope="col">{{ unit }}</th></tr></thead>
          <tbody><tr v-for="(item, i) in items" :key="i"><th scope="row">{{ item.label }}</th><td>{{ format(item.value) }}</td></tr></tbody>
        </table>
      </details>
    </template>
  </figure>
</template>

<style scoped lang="scss">
.cc {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  padding: 0.8rem;
  border: 1px solid var(--p-content-border-color);
  border-radius: 0.6rem;
  min-block-size: 0;

  &--plain { padding: 0.8rem 0; border: 0; border-radius: 0; }

  &__title { font-size: 0.8125rem; font-weight: 600; }
  &__empty { color: var(--p-text-muted-color); }
}

// the plot: the gridlines behind, the columns over them, both inside the same box (less the row of labels and the column of numbers)
.cc__plot {
  position: relative;
  display: grid;
  grid-template-columns: 2.5rem 1fr;
  flex: 1;
  min-block-size: 9rem;
}

.cc__grid {
  position: absolute;
  inset-block: 0 1.4rem;
  inset-inline: 0;
}

.cc__tick {
  position: absolute;
  inset-inline: 0;
  border-block-start: 1px solid var(--viz-grid);

  span {
    position: absolute;
    inset-block-start: -0.55em;
    inset-inline-start: 0;
    inline-size: 2.1rem;
    text-align: end;
    font-size: 0.6875rem;
    color: var(--p-text-muted-color);
    font-variant-numeric: tabular-nums;
  }
}

.cc__cols {
  grid-column: 2;
  position: relative;
  display: flex;
  gap: 2px;
}

.cc__slot {
  flex: 1;
  min-inline-size: 0;
  display: flex;
  flex-direction: column;
  outline: none;
}

.cc__bar {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  align-items: center;
}

.cc__col {
  inline-size: 100%;
  max-inline-size: 1.5rem;
  min-block-size: 0;
  border-start-start-radius: 0.25rem;
  border-start-end-radius: 0.25rem;
  transition: filter 0.1s;

  &--on { filter: brightness(1.15); }
  &--open { box-shadow: 0 0 0 2px var(--p-text-color); }
  &--dim { opacity: 0.45; }
}

.cc__slot--pick { cursor: pointer; }

.cc__slot:focus-visible .cc__col { outline: 2px solid var(--p-text-color); outline-offset: 2px; }

.cc__val {
  position: absolute;
  inset-block-start: 0;
  font-size: 0.6875rem;
  font-weight: 600;
  color: var(--p-text-color);
  font-variant-numeric: tabular-nums;
}

.cc__x {
  block-size: 1.4rem;
  padding-block-start: 0.3rem;
  text-align: center;
  font-size: 0.6875rem;
  color: var(--p-text-muted-color);
  white-space: nowrap;
  overflow: visible;
}

.cc__tip {
  position: absolute;
  inset-block-start: 0;
  translate: -50% 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  padding: 0.4rem 0.6rem;
  border: 1px solid var(--p-content-border-color);
  border-radius: 0.4rem;
  background: var(--p-content-background);
  color: var(--p-text-color);
  font-size: 0.75rem;
  pointer-events: none;
  white-space: nowrap;
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.25);

  .cc__note { color: var(--p-text-muted-color); }
}

.cc__table {
  font-size: 0.75rem;
  color: var(--p-text-muted-color);

  summary { cursor: pointer; }

  table { margin-block-start: 0.4rem; border-collapse: collapse; }
  th, td { padding: 0.15rem 0.75rem 0.15rem 0; text-align: start; font-weight: 400; font-variant-numeric: tabular-nums; }
  thead th { font-size: 0.6875rem; text-transform: uppercase; letter-spacing: 0.05em; }
}
</style>
