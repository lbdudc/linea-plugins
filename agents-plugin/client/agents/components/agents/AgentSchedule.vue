<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import agentApi from '../../api/agentApi.js';
import { relativeAge, timeUntil, tokensLabel } from '../activity/format.js';

/**
 * When an agent looks on its own at the line of the top bar: every how many minutes, when it last looked and when it looks next; for
 * an evolver, its regular review too; and the model it works with there. What to do about it is on the agent's page (the buttons)
 * and on the Configuration page.
 */
const props = defineProps({
  // the agent of the catalog (`agentsCatalog.js`)
  agent: { type: Object, required: true },
  lineId: { type: String, default: null },
  lineName: { type: String, default: '' },
});

const { t } = useI18n();

const settings = ref(null);
const failed = ref(false);
async function load() {
  if (!props.lineId) {
    settings.value = null;
    return;
  }
  try {
    settings.value = await agentApi.getSettings(props.lineId);
    failed.value = false;
  } catch {
    failed.value = true;
  }
}
watch(() => props.lineId, load, { immediate: true });

// the times move on their own: read again every minute while the page is open
const tick = ref(0);
let timer = null;
onMounted(() => {
  timer = setInterval(() => {
    tick.value += 1;
    if (tick.value % 5 === 0) load();
  }, 60_000);
});
onBeforeUnmount(() => clearInterval(timer));

const isEvolver = computed(() => props.agent.id === 'spl-evolver' || props.agent.id === 'product-evolver');
const looks = computed(() => {
  void tick.value;
  const s = settings.value;
  if (!s) return null;
  const mine = s.agents?.[props.agent.id] ?? {};
  const every = ['harvester', 'product-updater'].includes(props.agent.id) ? s.minutes.merges : s.minutes.issues;
  return {
    on: Boolean(s.auto?.[props.agent.id]) && s.schedulerOn,
    serviceOff: !s.schedulerOn,
    every,
    last: mine.lastLookAt ? relativeAge(mine.lastLookAt) : null,
    next: mine.nextLookAt ? (timeUntil(mine.nextLookAt) ?? t('labels.agents_sched_soon')) : null,
  };
});
const review = computed(() => {
  void tick.value;
  const s = settings.value;
  if (!s || !isEvolver.value) return null;
  const keys = Object.keys(s.reviews ?? {}).filter((k) => (props.agent.id === 'spl-evolver' ? k === 'line' : k !== 'line'));
  const lastAt = keys.map((k) => s.reviews[k]).sort().at(-1) ?? null;
  return { ...s.review, last: lastAt ? relativeAge(lastAt) : null };
});

// the model it works with on this line: its own there, else the line's, else the service's (and whether the service can use it)
const setup = ref(null);
const models = ref(null);
async function loadModel() {
  setup.value = null;
  if (!props.lineId) return;
  try {
    [setup.value, models.value] = await Promise.all([agentApi.getSetup(props.lineId), models.value ?? agentApi.getModels()]);
  } catch {
    setup.value = null;
  }
}
watch(() => props.lineId, loadModel, { immediate: true });
const model = computed(() => {
  if (!setup.value || !models.value || !settings.value) return null;
  const own = setup.value.agents?.[props.agent.id]?.line?.model;
  const id = own || settings.value.model || models.value.default;
  const m = models.value.models.find((x) => x.id === id);
  return { label: m?.label ?? id, own: Boolean(own), available: m?.available !== false };
});
defineExpose({ load: () => Promise.all([load(), loadModel()]) });
</script>

<template>
  <div class="horario">
    <p v-if="!lineId" class="horario__linea">
      <i class="pi pi-clock" aria-hidden="true"></i> {{ t('labels.agents_sched_pick_line') }}
    </p>
    <p v-else-if="failed" class="horario__linea horario__linea--mal">{{ t('labels.agents_sched_load_error') }}</p>
    <template v-else-if="looks">
      <p class="horario__linea" :class="{ 'horario__linea--off': !looks.on }">
        <i class="pi pi-clock" aria-hidden="true"></i>
        <template v-if="looks.serviceOff">{{ t('labels.agents_sched_service_off') }}</template>
        <template v-else-if="settings.usage?.over">{{ t('labels.agents_sched_over_budget', { limit: tokensLabel(settings.usage.limit) }) }}</template>
        <template v-else-if="!looks.on">{{ t('labels.agents_sched_manual') }}</template>
        <template v-else>
          <span>{{ t('labels.agents_sched_every', { n: looks.every }) }}</span>
          <span v-if="looks.last" class="horario__sep">· {{ t('labels.agents_sched_last', { age: looks.last }) }}</span>
          <span v-if="looks.next" class="horario__sep">· {{ t('labels.agents_sched_next', { age: looks.next }) }}</span>
        </template>
      </p>
      <p v-if="review" class="horario__linea" :class="{ 'horario__linea--off': !review.enabled }">
        <i class="pi pi-lightbulb" aria-hidden="true"></i>
        <span v-if="review.enabled">{{ t('labels.agents_sched_review_every', { n: review.everyDays, max: review.maxSuggestions }) }}</span>
        <span v-else>{{ t('labels.agents_sched_review_off') }}</span>
        <span v-if="review.last" class="horario__sep">· {{ t('labels.agents_sched_review_last', { age: review.last }) }}</span>
      </p>
      <p v-if="model" class="horario__linea" :class="{ 'horario__linea--mal': !model.available }">
        <i class="pi" :class="model.available ? 'pi-sparkles' : 'pi-exclamation-triangle'" aria-hidden="true"></i>
        <span>{{ t(model.own ? 'labels.agents_sched_model_own' : 'labels.agents_sched_model', { model: model.label }) }}</span>
        <span v-if="!model.available" class="horario__sep">· {{ t('labels.agents_sched_model_unusable') }}</span>
      </p>
    </template>
  </div>
</template>

<style scoped>
.horario {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 18px;
  padding: 8px 12px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  background: var(--p-content-background);
}

.horario__linea {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 12.5px;
  color: var(--p-text-secondary-color);
}

.horario__linea .pi {
  font-size: 12px;
  color: var(--p-agent-color);
}

.horario__linea--off .pi {
  color: var(--p-text-muted-color);
}

.horario__linea--mal {
  color: var(--status-bad);
}

.horario__sep {
  color: var(--p-text-muted-color);
}
</style>
