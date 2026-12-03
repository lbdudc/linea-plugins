<script setup>
import { computed, ref } from 'vue'

/** A ranking as horizontal bars: the name, a thin bar as long as the value (0 to 1 of the width, or of `max`), and the figure. A click names the row. */
const props = defineProps({
  // [{ label, value, text? }]: `text` is what is written for the value (the value itself otherwise)
  rows: { type: Array, default: () => [] },
  max: { type: Number, default: 1 },
  color: { type: String, default: 'var(--chart-1)' },
  limit: { type: Number, default: 10 },
  moreLabel: { type: String, default: 'Show more' },
})
const emit = defineEmits(['select'])

const open = ref(false)
const shown = computed(() => (open.value ? props.rows : props.rows.slice(0, props.limit)))
</script>

<template>
  <div class="bl">
    <button v-for="r in shown" :key="r.label" type="button" class="bl__row" @click="emit('select', r.label)">
      <span class="bl__name">{{ r.label }}</span>
      <span class="bl__track" role="img" :aria-label="r.text ?? String(r.value)"><span class="bl__fill" :style="{ inlineSize: `${Math.min(100, (r.value / max) * 100)}%`, background: color }"></span></span>
      <span class="bl__val">{{ r.text ?? r.value }}</span>
    </button>
    <button v-if="rows.length > limit" type="button" class="bl__more" @click="open = !open">{{ open ? '−' : `${moreLabel} (${rows.length - limit})` }}</button>
  </div>
</template>

<style scoped lang="scss">
.bl { display: flex; flex-direction: column; gap: 0.1rem; }

.bl__row {
  display: grid;
  grid-template-columns: minmax(6rem, 40%) 1fr 3.5rem;
  align-items: center;
  gap: 0.6rem;
  padding: 0.3rem 0.35rem;
  border: 0;
  border-radius: 0.4rem;
  background: none;
  color: var(--p-text-color);
  font: inherit;
  text-align: start;
  cursor: pointer;

  &:hover { background: var(--p-content-hover-background); }
  &:focus-visible { outline: 2px solid var(--p-primary-color); outline-offset: 1px; }
}

.bl__name { font-family: var(--font-mono); font-size: 0.8125rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bl__track { block-size: 0.5rem; border-radius: 999px; background: var(--viz-track); overflow: hidden; }
.bl__fill { display: block; block-size: 100%; border-radius: 999px; }
.bl__val { text-align: end; font-family: var(--font-mono); font-size: 0.75rem; font-variant-numeric: tabular-nums; color: var(--p-text-muted-color); }

.bl__more {
  align-self: center;
  margin-block-start: 0.35rem;
  padding: 0.25em 0.9em;
  border: 1px solid var(--p-content-border-color);
  border-radius: 999px;
  background: none;
  color: var(--p-text-color);
  font: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
}
</style>
