<script setup>
import { computed, ref } from 'vue'
import { niceMax } from './modelStats'

/**
 * One chart for everything: a column for each bucket on the x axis (a level, a number of children...), the series that are bars stacked in it and the
 * series that are lines drawn across it, all counting features on the same y axis. The legend is the selector: a click puts a series in or takes it out.
 * A click on a bucket says which, for the page to open its features; the tooltip gives every series for the bucket the pointer is on.
 */
const props = defineProps({
  // [{ key, label, rows }]: the features in each bucket
  buckets: { type: Array, default: () => [] },
  // every series there can be: { id, kind: 'bar' | 'line', label, color, dash?, pick(row) }
  series: { type: Array, default: () => [] },
  chosen: { type: Object, default: () => new Set() },
  selected: { type: [String, Number], default: null },
  unit: { type: String, default: '' },
  tableLabel: { type: String, default: 'Table' },
  bucketHeading: { type: String, default: '' },
  // the series chips are behind a button (there is not room for them beside the editor)
  fold: { type: Boolean, default: false },
  foldLabel: { type: String, default: 'Series' },
})
const emit = defineEmits(['toggle', 'pick'])

const hover = ref(-1)
const active = computed(() => props.series.filter((s) => props.chosen.has(s.id)))
const bars = computed(() => active.value.filter((s) => s.kind === 'bar'))
const lines = computed(() => active.value.filter((s) => s.kind === 'line'))
const value = (bucket, s) => bucket.rows.filter(s.pick).length
// per bucket, per series: counted once
const table = computed(() => props.buckets.map((b) => ({ ...b, values: Object.fromEntries(active.value.map((s) => [s.id, value(b, s)])) })))
const stackOf = (row) => bars.value.reduce((n, s) => n + row.values[s.id], 0)
const max = computed(() => Math.max(0, ...table.value.map((r) => Math.max(stackOf(r), ...lines.value.map((s) => r.values[s.id])))))
const top = computed(() => niceMax(max.value))
const ticks = computed(() => [top.value, top.value / 2, 0].map((v) => ({ v, at: 100 - (v / top.value) * 100 })))
const n = computed(() => props.buckets.length)
const at = (i) => ((i + 0.5) / n.value) * 100
const up = (v) => 100 - (v / top.value) * 100
const points = (s) => table.value.map((r, i) => `${at(i)},${up(r.values[s.id])}`).join(' ')
const step = computed(() => Math.max(1, Math.ceil(n.value / 12)))
const tip = computed(() => (hover.value >= 0 ? table.value[hover.value] : null))
</script>

<template>
  <div class="gc">
    <component :is="fold ? 'details' : 'div'" class="gc__legend-box">
      <summary v-if="fold" class="gc__fold">{{ foldLabel }} <b>{{ active.length }}/{{ series.length }}</b></summary>
    <div class="gc__legend" role="group" aria-label="series">
      <button
        v-for="s in series"
        :key="s.id"
        type="button"
        class="gc__chip"
        :class="{ 'gc__chip--on': chosen.has(s.id) }"
        :aria-pressed="chosen.has(s.id)"
        @click="emit('toggle', s.id)"
      >
        <span class="gc__mark" :class="`gc__mark--${s.kind}`" :style="{ '--c': s.color, '--dash': s.dash ? '3 2' : 'none' }"></span>
        {{ s.label }}
      </button>
    </div>
    </component>

    <div v-if="!buckets.length || !active.length || !max" class="gc__empty"><slot name="empty">—</slot></div>
    <template v-else>
      <div class="gc__plot">
        <div class="gc__grid" aria-hidden="true">
          <div v-for="t in ticks" :key="t.v" class="gc__tick" :style="{ insetBlockStart: `${t.at}%` }"><span>{{ t.v }}</span></div>
        </div>
        <div class="gc__area" @mouseleave="hover = -1">
          <div class="gc__cols">
            <div v-for="(row, i) in table" :key="row.key" class="gc__col" :class="{ 'gc__col--open': selected === row.key }">
              <div class="gc__stack">
                <template v-for="s in bars" :key="s.id">
                  <span v-if="row.values[s.id] > 0" class="gc__seg" :style="{ blockSize: `${(row.values[s.id] / top) * 100}%`, background: s.color }" />
                </template>
              </div>
            </div>
          </div>

          <svg class="gc__lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <polyline v-for="s in lines" :key="s.id" :points="points(s)" fill="none" :stroke="s.color" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" :stroke-dasharray="s.dash ? '4 3' : undefined" vector-effect="non-scaling-stroke" />
          </svg>
          <template v-for="s in lines" :key="s.id">
            <span v-for="(row, i) in table" :key="row.key" class="gc__dot" :style="{ insetInlineStart: `${at(i)}%`, insetBlockStart: `${up(row.values[s.id])}%`, background: s.color }" aria-hidden="true" />
          </template>

          <div class="gc__slots">
            <button
              v-for="(row, i) in table"
              :key="row.key"
              type="button"
              class="gc__slot"
              :aria-pressed="selected === row.key"
              :aria-label="`${row.label}: ${active.map((s) => `${s.label} ${row.values[s.id]}`).join(', ')}`"
              @mouseenter="hover = i"
              @focus="hover = i"
              @blur="hover = -1"
              @click="emit('pick', row.key)"
            />
          </div>
          <div v-if="tip" class="gc__tip" role="status" :style="{ insetInlineStart: `${at(hover)}%` }">
            <strong>{{ tip.label }}</strong>
            <span v-for="s in active" :key="s.id" class="gc__tipline"><i :style="{ background: s.color }"></i>{{ s.label }} <b>{{ tip.values[s.id] }}</b></span>
          </div>
        </div>
        <div class="gc__xs"><span v-for="(row, i) in table" :key="row.key">{{ i % step === 0 ? row.label : '' }}</span></div>
      </div>

      <details class="gc__table">
        <summary>{{ tableLabel }}</summary>
        <table>
          <thead><tr><th scope="col">{{ bucketHeading }}</th><th v-for="s in active" :key="s.id" scope="col">{{ s.label }}</th></tr></thead>
          <tbody><tr v-for="row in table" :key="row.key"><th scope="row">{{ row.label }}</th><td v-for="s in active" :key="s.id">{{ row.values[s.id] }}</td></tr></tbody>
        </table>
      </details>
    </template>
  </div>
</template>

<style scoped lang="scss">
// two more slots of the categorical palette than the page's tokens give, for the lines (the same hues, stepped for each theme)
.gc {
  --gc-6: #008300;
  --gc-7: #6250d6;
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
  flex: 1;
  min-block-size: 0;
}
:global(.dark-theme) .gc { --gc-6: #0ca30c; --gc-7: #9085e9; }

.gc__legend { display: flex; flex-wrap: wrap; gap: 0.35rem; }
.gc__fold { cursor: pointer; font-size: 0.8125rem; color: var(--p-text-muted-color); margin-block-end: 0.5rem; b { font-family: var(--font-mono); font-weight: 600; color: var(--p-text-color); } }

.gc__chip {
  display: inline-flex;
  align-items: center;
  gap: 0.5em;
  padding: 0.25em 0.75em;
  border: 1px solid var(--p-content-border-color);
  border-radius: 999px;
  background: transparent;
  color: var(--p-text-muted-color);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;

  &--on { color: var(--p-text-color); }
  &:not(&--on) .gc__mark { opacity: 0.35; }
  &:focus-visible { outline: 2px solid var(--p-primary-color); outline-offset: 2px; }
}

.gc__mark {
  display: inline-block;
  background: var(--c);

  &--bar { inline-size: 0.65rem; block-size: 0.65rem; border-radius: 0.15rem; }
  &--line { inline-size: 1rem; block-size: 0; border-block-start: 2px solid var(--c); background: none; }
}

.gc__empty { padding: 2rem; color: var(--p-text-muted-color); text-align: center; }

.gc__plot { position: relative; flex: 1; display: grid; grid-template-columns: 2.25rem 1fr; grid-template-rows: 1fr 1.5rem; min-block-size: 18rem; }
.gc__grid { position: absolute; inset-block: 0 1.5rem; inset-inline: 0; }

.gc__tick {
  position: absolute;
  inset-inline: 0;
  border-block-start: 1px solid var(--viz-grid);

  span { position: absolute; inset-block-start: -0.55em; inset-inline-start: 0; inline-size: 1.9rem; text-align: end; font-size: 0.6875rem; color: var(--p-text-muted-color); font-variant-numeric: tabular-nums; }
}

.gc__area { grid-column: 2; grid-row: 1; position: relative; }

.gc__cols { position: absolute; inset: 0; display: flex; }
.gc__col { flex: 1; min-inline-size: 0; display: flex; justify-content: center; align-items: flex-end; &--open { background: var(--p-content-hover-background); } }

.gc__stack {
  inline-size: 100%;
  max-inline-size: 1.5rem;
  block-size: 100%;
  display: flex;
  flex-direction: column-reverse;
  gap: 2px;
}

.gc__seg { flex: none; &:last-child { border-start-start-radius: 0.25rem; border-start-end-radius: 0.25rem; } }

.gc__lines { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; pointer-events: none; overflow: visible; }

.gc__dot {
  position: absolute;
  inline-size: 0.5rem;
  block-size: 0.5rem;
  translate: -50% -50%;
  border-radius: 50%;
  box-shadow: 0 0 0 2px var(--p-content-background);
  pointer-events: none;
}

.gc__slots { position: absolute; inset: 0; display: flex; }
.gc__slot { flex: 1; min-inline-size: 0; border: 0; background: none; cursor: pointer; &:hover, &:focus-visible { background: color-mix(in srgb, var(--p-text-color) 6%, transparent); outline: none; } }

.gc__xs { grid-column: 2; grid-row: 2; display: flex; span { flex: 1; text-align: center; padding-block-start: 0.35rem; font-size: 0.6875rem; color: var(--p-text-muted-color); white-space: nowrap; } }

.gc__tip {
  position: absolute;
  inset-block-start: 0;
  translate: -50% 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  padding: 0.45rem 0.65rem;
  border: 1px solid var(--p-content-border-color);
  border-radius: 0.4rem;
  background: var(--p-content-background);
  color: var(--p-text-color);
  font-size: 0.75rem;
  pointer-events: none;
  white-space: nowrap;
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.25);
}
.gc__tipline { display: flex; align-items: center; gap: 0.4rem; i { inline-size: 0.5rem; block-size: 0.5rem; border-radius: 50%; } b { margin-inline-start: auto; padding-inline-start: 0.75rem; font-variant-numeric: tabular-nums; } }

.gc__table {
  font-size: 0.75rem;
  color: var(--p-text-muted-color);
  summary { cursor: pointer; }
  table { margin-block-start: 0.4rem; border-collapse: collapse; }
  th, td { padding: 0.15rem 0.9rem 0.15rem 0; text-align: start; font-weight: 400; font-variant-numeric: tabular-nums; }
  thead th { font-size: 0.6875rem; text-transform: uppercase; letter-spacing: 0.05em; }
}
</style>
