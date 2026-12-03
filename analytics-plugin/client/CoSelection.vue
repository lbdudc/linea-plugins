<script setup>
import { computed, ref } from 'vue'
import { useT } from 'src/composables/useT'
import { coSelection } from './modelStats'
import { tint } from './featureColors'

/**
 * Which features go together. In the configurations the solver gave, how much two features tend to be chosen together (blue) or never (orange),
 * for the features that vary most: a matrix with one row and one column for each. It finds bundles, and exclusions nobody wrote as a constraint.
 */
const props = defineProps({
  // the solver's configurations: each a set of the features it chooses
  configurations: { type: Array, default: () => [] },
})
const emit = defineEmits(['reveal'])
const t = useT()

const MIN = 5
const matrix = computed(() => coSelection(props.configurations))
const ready = computed(() => props.configurations.length >= MIN && matrix.value.features.length >= 2)
const hover = ref(null)
const shade = (phi) => tint(phi >= 0 ? 'var(--chart-1)' : 'var(--chart-2)', Math.round(Math.abs(phi) * 80))
const text = (cell) => `${cell.a} + ${cell.b}: ${cell.both} / ${props.configurations.length} (${cell.phi.toFixed(2)})`
</script>

<template>
  <div class="cs">
    <p v-if="!ready" class="cs__empty">{{ t('labels.rel_none_configs') }}</p>
    <template v-else>
      <p class="cs__hint">{{ t('labels.rel_cosel_hint') }}</p>
      <div class="cs__scroll">
        <div class="cs__grid" :style="{ '--n': matrix.features.length }" role="table">
          <span class="cs__corner"></span>
          <span v-for="f in matrix.features" :key="`c-${f}`" class="cs__col" role="columnheader" :title="f"><span>{{ f }}</span></span>
          <template v-for="(row, i) in matrix.cells" :key="`r-${i}`">
            <button type="button" class="cs__row" role="rowheader" :title="matrix.features[i]" @click="emit('reveal', matrix.features[i])">{{ matrix.features[i] }}</button>
            <span
              v-for="cell in row"
              :key="`${cell.a}-${cell.b}`"
              class="cs__cell"
              :class="{ 'cs__cell--self': cell.a === cell.b }"
              role="cell"
              tabindex="0"
              :style="{ background: cell.a === cell.b ? 'var(--viz-track)' : shade(cell.phi) }"
              :title="text(cell)"
              @mouseenter="hover = cell"
              @focus="hover = cell"
              @mouseleave="hover = null"
            ></span>
          </template>
        </div>
      </div>
      <div class="cs__legend"><span>{{ t('labels.rel_apart') }}</span><span class="cs__ramp"></span><span>{{ t('labels.rel_together') }}</span></div>
      <p class="cs__read" aria-live="polite">{{ hover ? text(hover) : '' }}</p>
    </template>
  </div>
</template>

<style scoped lang="scss">
.cs { display: flex; flex-direction: column; gap: 0.5rem; }
.cs__empty, .cs__hint { margin: 0; color: var(--p-text-muted-color); font-size: 0.8125rem; }
.cs__scroll { overflow: auto; }

// one row and one column for each feature: a square cell, labels down the left and along the top
.cs__grid {
  display: grid;
  grid-template-columns: 9rem repeat(var(--n), 1.1rem);
  grid-auto-rows: 1.1rem;
  gap: 2px;
  inline-size: max-content;
  padding-block-start: 6rem;
}

.cs__col { position: relative; span { position: absolute; inset-block-end: 0.25rem; inset-inline-start: 0.3rem; transform-origin: 0 100%; rotate: -55deg; white-space: nowrap; font-family: var(--font-mono); font-size: 0.6875rem; color: var(--p-text-muted-color); } }
.cs__corner { block-size: 0; }
.cs__row { padding: 0; border: 0; background: none; text-align: end; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--font-mono); font-size: 0.6875rem; color: var(--p-text-muted-color); cursor: pointer; &:hover { color: var(--p-text-color); } }
.cs__cell { border-radius: 0.2rem; outline: none; &:hover, &:focus-visible { outline: 2px solid var(--p-text-color); outline-offset: 1px; } }

.cs__legend { display: flex; align-items: center; gap: 0.5rem; font-size: 0.75rem; color: var(--p-text-muted-color); }
.cs__ramp { inline-size: 8rem; block-size: 0.5rem; border-radius: 999px; background: linear-gradient(to right, color-mix(in srgb, var(--chart-2) 80%, var(--p-content-background)), var(--p-content-background), color-mix(in srgb, var(--chart-1) 80%, var(--p-content-background))); }
.cs__read { margin: 0; min-block-size: 1.2em; font-family: var(--font-mono); font-size: 0.75rem; color: var(--p-text-muted-color); }
</style>
