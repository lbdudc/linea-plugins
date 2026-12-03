<script setup>
import { computed, ref, watch } from 'vue'
import { useT } from 'src/composables/useT'

/**
 * The features in one part of a chart (a level, a kind of group...): what they are by role and by group, each a filter, and the features themselves,
 * each a click away from the diagram. Choosing a role and a group narrows the list to the features that are both.
 */
const props = defineProps({
  title: { type: String, required: true },
  names: { type: Array, default: () => [] },
  // name -> { group, depth, roles: [...], probability }
  index: { type: Object, default: () => ({}) },
  // for a version: the features it has that the one before did not, and the other way round
  added: { type: Array, default: () => [] },
  removed: { type: Array, default: () => [] },
})
const emit = defineEmits(['close', 'reveal'])
const t = useT()

const ROLES = ['core', 'leaf', 'dead', 'falseOptional', 'variant', 'unique']
const GROUPS = ['mandatory', 'optional', 'or', 'alternative', 'cardinality']
const role = ref(null)
const group = ref(null)
// a new part starts without filters
watch(() => props.title, () => { role.value = null; group.value = null })

const info = (name) => props.index[name] ?? { roles: [] }
const roleCounts = computed(() => Object.fromEntries(ROLES.map((r) => [r, props.names.filter((n) => info(n).roles.includes(r)).length])))
const groupCounts = computed(() => Object.fromEntries(GROUPS.map((g) => [g, props.names.filter((n) => info(n).group === g).length])))
const visible = computed(() => props.names.filter((n) => (!role.value || info(n).roles.includes(role.value)) && (!group.value || info(n).group === group.value)))
const roleLabel = (r) => t(`labels.flag_${r === 'falseOptional' ? 'false_optional' : r}`)
</script>

<template>
  <section class="dd" aria-live="polite">
    <header class="dd__head">
      <h4 class="dd__title">{{ title }}</h4>
      <span class="dd__count">{{ t('labels.features_shown', { shown: visible.length, total: names.length }) }}</span>
      <button type="button" class="dd__close" :aria-label="t('labels.drill_close')" :title="t('labels.drill_close')" @click="emit('close')"><i class="pi pi-times" aria-hidden="true"></i></button>
    </header>

    <div class="dd__filters">
      <span class="dd__kind">{{ t('labels.drill_by_role') }}</span>
      <button v-for="r in ROLES.filter((x) => roleCounts[x])" :key="r" type="button" class="dd__chip" :class="{ 'dd__chip--on': role === r }" :aria-pressed="role === r" @click="role = role === r ? null : r">
        {{ roleLabel(r) }} <span>{{ roleCounts[r] }}</span>
      </button>
    </div>
    <div class="dd__filters">
      <span class="dd__kind">{{ t('labels.drill_by_group') }}</span>
      <button v-for="g in GROUPS.filter((x) => groupCounts[x])" :key="g" type="button" class="dd__chip" :class="{ 'dd__chip--on': group === g }" :aria-pressed="group === g" @click="group = group === g ? null : g">
        {{ t(`labels.group_${g}`) }} <span>{{ groupCounts[g] }}</span>
      </button>
    </div>

    <div v-if="added.length || removed.length" class="dd__filters">
      <span class="dd__kind">{{ t('labels.hist_changes') }}</span>
      <button v-for="n in added" :key="`a-${n}`" type="button" class="dd__name dd__name--add" :title="t('labels.show_in_diagram')" @click="emit('reveal', n)">+ {{ n }}</button>
      <span v-for="n in removed" :key="`r-${n}`" class="dd__name dd__name--del">− {{ n }}</span>
    </div>

    <div class="dd__names">
      <button v-for="n in visible" :key="n" type="button" class="dd__name" :title="t('labels.show_in_diagram')" @click="emit('reveal', n)">{{ n }}</button>
      <span v-if="!visible.length" class="dd__none">{{ t('labels.nothing_matches') }}</span>
    </div>
  </section>
</template>

<style scoped lang="scss">
.dd {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  padding: 0.8rem;
  border-block-start: 1px solid var(--p-content-border-color);
  background: var(--p-content-hover-background);

  &__head { display: flex; align-items: baseline; gap: 0.75rem; }
  &__title { margin: 0; font-size: 0.875rem; font-weight: 600; }
  &__count { flex: 1; font-size: 0.75rem; color: var(--p-text-muted-color); }
  &__close { border: 0; background: none; color: var(--p-text-muted-color); cursor: pointer; padding: 0.2rem 0.4rem; border-radius: 0.3rem; &:hover { color: var(--p-text-color); } }

  &__filters { display: flex; flex-wrap: wrap; align-items: center; gap: 0.3rem; }
  &__kind { min-inline-size: 4rem; font-size: 0.6875rem; letter-spacing: 0.05em; text-transform: uppercase; color: var(--p-text-muted-color); }

  &__chip {
    display: inline-flex;
    gap: 0.4em;
    padding: 0.15em 0.65em;
    border: 1px solid var(--p-content-border-color);
    border-radius: 999px;
    background: var(--p-content-background);
    color: var(--p-text-muted-color);
    font: inherit;
    font-size: 0.75rem;
    cursor: pointer;

    span { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
    &--on { color: var(--p-text-color); border-color: var(--p-primary-color); }
  }

  &__names { display: flex; flex-wrap: wrap; gap: 0.3rem; }
  &__name {
    padding: 0.15em 0.6em;
    border: 0;
    border-radius: 0.3rem;
    background: var(--p-content-background);
    color: var(--p-text-color);
    font: inherit;
    font-family: var(--font-mono);
    font-size: 0.75rem;
    cursor: pointer;

    &:hover { color: var(--p-primary-color); }
    &:focus-visible { outline: 2px solid var(--p-primary-color); }
  }
  &__name--add { color: var(--status-ok); }
  &__name--del { color: var(--status-bad); cursor: default; text-decoration: line-through; }
  &__none { color: var(--p-text-muted-color); font-size: 0.8125rem; }
}
</style>
