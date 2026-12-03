<script setup>
import Button from 'primevue/button';
import Select from 'primevue/select';
import Textarea from 'primevue/textarea';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import agentApi from '../../api/agentApi.js';
import { AGENTS } from '../../agentsCatalog.js';
import { timeAgo } from '../activity/format.js';

/**
 * The models the line's agents work with, and what a person tells each one: on the whole line, or on one of its products (what a
 * product leaves as is, it takes from the line; its instructions add to the line's). Part of the line's settings: the line's model
 * goes with them (`v-model:model`), and the rest is saved, agent by agent, by `save()` when the settings are.
 */
const props = defineProps({
  lineId: { type: String, default: null },
  // the line's model (null: the server's default)
  model: { type: String, default: null },
  // whether it is shown: what is read again each time
  open: { type: Boolean, default: false },
  // the agent to bring into view (its id)
  focus: { type: String, default: null },
  // the profile the line follows (its name, model and rules: the models it allows)
  profile: { type: Object, default: null },
});
const emit = defineEmits(['update:model']);

const { t, locale } = useI18n();

const catalogue = ref({ default: null, models: [] });
const products = ref([]);
const scope = ref('');
// each scope's set-up as the service gave it, and what the person changed (by `${scope}|${agent}`)
const loaded = ref({});
const edits = ref({});
const failed = ref(false);

// what a choice is when it takes the line's, or the defaults (a value of its own: an empty one would show as nothing chosen)
const INHERIT = 'inherit';
const own = (v) => (v && v !== INHERIT ? v : null);
// (… while the list of models is on its way)
const labelOf = (id) => catalogue.value.models.find((m) => m.id === id)?.label ?? id ?? '…';
const defaultLabel = computed(() => labelOf(catalogue.value.default));

async function loadScope(s) {
  if (loaded.value[s]) return;
  const got = await agentApi.getSetup(props.lineId, s || undefined);
  loaded.value = { ...loaded.value, [s]: got.agents ?? {} };
}

watch(
  () => [props.open, props.lineId],
  async () => {
    if (!props.open || !props.lineId) return;
    loaded.value = {};
    edits.value = {};
    scope.value = '';
    failed.value = false;
    try {
      const [models, all] = await Promise.all([agentApi.getModels(), agentApi.listEnrolledProducts().catch(() => [])]);
      catalogue.value = models ?? { default: null, models: [] };
      products.value = (all ?? []).filter((p) => String(p.lineId) === String(props.lineId)).map((p) => ({ value: String(p._id ?? p.id), label: p.name }));
      await loadScope('');
    } catch {
      failed.value = true;
    }
  },
  { immediate: true }
);
watch(scope, (s) => loadScope(s).catch(() => { failed.value = true; }));

const scopes = computed(() => [{ value: 'line', label: t('labels.agents_setup_whole_line') }, ...products.value]);
// the scope as the select shows it: the whole line has a value of its own (an empty one would show as nothing chosen)
const scopeChoice = computed({ get: () => scope.value || 'line', set: (v) => { scope.value = v === 'line' ? '' : v; } });

// what the line takes when it sets no model: its profile's, else the service's
// the models the line's profile allows (none: any)
const allowed = computed(() => props.profile?.rules?.allowedModels ?? []);
// (as the service picks it, models/profiles.js allowedModel: one the profile allows)
const profileModel = computed(() => {
  const wanted = props.profile?.model || catalogue.value.default;
  return !allowed.value.length || allowed.value.includes(wanted) ? wanted : allowed.value[0];
});
const notAllowed = (id) => allowed.value.length > 0 && !allowed.value.includes(id);

// every model listed, also those the service cannot use yet: they say why, and can be chosen ahead of the key; those the profile
// does not allow are there too, but cannot be chosen
const modelOptions = (inheritLabel) => [
  { value: INHERIT, label: inheritLabel, needs: [] },
  ...catalogue.value.models.map((m) => ({
    value: m.id,
    label: notAllowed(m.id) ? `${m.label} · ${t('labels.agents_setup_not_allowed')}` : m.label,
    needs: m.available ? [] : (m.needs ?? []),
    price: m.price ?? null,
    disabled: notAllowed(m.id),
  })),
];
// what the service lacks for a model (the env variables), empty when it can use it
const needsOf = (id) => {
  const m = catalogue.value.models.find((x) => x.id === id);
  return m && !m.available ? (m.needs?.length ? m.needs : ['?']) : [];
};
const needsText = (needs) => (needs?.length ? t('labels.agents_setup_needs', { vars: needs.join(', ') }) : null);
// the model a choice comes to, to warn when it cannot be used: the agent's own, else the line's
const lineModelNeeds = computed(() => needsOf(own(lineModel.value)));
const agentModelNeeds = (agent) => needsOf(own(current(agent).model));
const lineModelOptions = computed(() => modelOptions(props.profile
  ? t('labels.agents_setup_profile_default', { profile: props.profile.name, model: labelOf(profileModel.value) })
  : t('labels.agents_setup_server_default', { model: defaultLabel.value })));
const lineModel = computed({
  get: () => props.model ?? INHERIT,
  set: (v) => emit('update:model', own(v)),
});

// what an agent has here: the person's change, else what was saved
const rowOf = (agent) => {
  const saved = loaded.value[scope.value]?.[agent];
  return (scope.value ? saved?.product : saved?.line) ?? null;
};
const current = (agent) => {
  const key = `${scope.value}|${agent}`;
  if (edits.value[key]) return edits.value[key];
  const row = rowOf(agent);
  return { model: row?.model ?? INHERIT, instructions: row?.instructions ?? '', memoryRead: row?.memoryRead ?? INHERIT, memoryWrite: row?.memoryWrite ?? INHERIT, reset: false };
};
const change = (agent, field, value) => {
  const key = `${scope.value}|${agent}`;
  edits.value = { ...edits.value, [key]: { ...current(agent), reset: false, [field]: value } };
};
const useLine = (agent) => {
  edits.value = { ...edits.value, [`${scope.value}|${agent}`]: { model: INHERIT, instructions: '', memoryRead: INHERIT, memoryWrite: INHERIT, reset: true } };
};

// what an agent takes when it has nothing of its own here
const inheritLabel = (agent) => {
  if (!scope.value) return t('labels.agents_setup_as_line', { model: labelOf(props.model ?? profileModel.value) });
  const onLine = loaded.value['']?.[agent]?.line?.model;
  return t('labels.agents_setup_as_line_agent', { model: labelOf(onLine || props.model || profileModel.value) });
};
// what an agent recalls of past runs, and where it records new ones (INHERIT: as the line, or the default)
const memoryOptions = (kind) => [
  { value: INHERIT, label: t(scope.value ? 'labels.agents_setup_memory_as_line' : 'labels.agents_setup_memory_default') },
  ...(kind === 'read' ? ['product_line', 'product', 'none'] : ['run', 'auto', 'line', 'product', 'off']).map((v) => ({
    value: v,
    label: t(`labels.agents_setup_memory_${kind}_${v}`),
  })),
];
// a price per million tokens, in and out
const priceText = (price) => t('labels.agents_setup_price', { input: `$${price.input}`, output: `$${price.output}` });

// the model a choice comes to: its own, else what it takes (the agent's on the line, for a product; the line's; the service's)
const resolvedLine = () => own(lineModel.value) || profileModel.value;
const resolvedAgent = (agent) => own(current(agent).model) || (scope.value ? loaded.value['']?.[agent]?.line?.model : null) || own(lineModel.value) || profileModel.value;

// trying a model: one short call, to see that the service can use it
const trying = ref({});
const tried = ref({});
async function tryIt(key, model) {
  trying.value = { ...trying.value, [key]: true };
  try {
    tried.value = { ...tried.value, [key]: await agentApi.testModel(model, props.lineId) };
  } catch (e) {
    tried.value = { ...tried.value, [key]: { ok: false, error: e?.response?.data?.error ?? e?.message } };
  } finally {
    trying.value = { ...trying.value, [key]: false };
  }
}
const triedText = (r) => {
  if (r.ok) return t('labels.agents_setup_try_ok', { s: (r.ms / 1000).toFixed(1) });
  if (r.error === 'needs') return t('labels.agents_setup_needs', { vars: (r.needs ?? []).join(', ') });
  return t('labels.agents_setup_try_failed', { error: r.error ?? '' });
};

// what an agent remembers: folded away unless opened, or set to something of its own
const memoryOpen = ref({});
const memoryShown = (agent) => Boolean(memoryOpen.value[agent]);
const toggleMemory = (agent) => { memoryOpen.value = { ...memoryOpen.value, [agent]: !memoryOpen.value[agent] }; };
const memorySummary = (agent) => {
  const c = current(agent);
  const label = (kind, v) => (v === INHERIT ? null : t(`labels.agents_setup_memory_${kind}_${v}`));
  const parts = [label('read', c.memoryRead), label('write', c.memoryWrite)].filter(Boolean);
  return parts.length ? parts.join(' · ') : t(scope.value ? 'labels.agents_setup_memory_as_line' : 'labels.agents_setup_memory_default');
};

// who changed an agent's set-up here last, and when
const changedText = (agent) => {
  const row = rowOf(agent);
  return row?.changedBy ? t('labels.agents_setup_changed', { who: row.changedBy, age: timeAgo(row.changedAt, locale.value) }) : '';
};
const lineInstructions = (agent) => loaded.value['']?.[agent]?.line?.instructions ?? '';
const hasOwn = (agent) => Boolean(scope.value && rowOf(agent) && !edits.value[`${scope.value}|${agent}`]?.reset);

/** Saves what was changed, agent by agent. */
async function save() {
  for (const [key, e] of Object.entries(edits.value)) {
    const [s, agentType] = key.split('|');
    const base = { lineId: props.lineId, productId: s || undefined, agentType };
    await agentApi.saveSetup(
      e.reset
        ? { ...base, reset: true }
        : { ...base, model: own(e.model), instructions: e.instructions, memoryRead: own(e.memoryRead), memoryWrite: own(e.memoryWrite) }
    );
  }
  edits.value = {};
  // read again what is now saved, for the scope on show (and the line's, which a product shows beside its own)
  loaded.value = {};
  await loadScope('');
  if (scope.value) await loadScope(scope.value);
}
// whether something is not saved yet
const dirty = computed(() => Object.keys(edits.value).length > 0);
// what was changed and not saved, dropped
const discard = () => { edits.value = {}; };
defineExpose({ save, dirty, discard });

watch(
  () => [props.focus, loaded.value['']],
  ([agent, ready]) => {
    if (!agent || !ready) return;
    requestAnimationFrame(() => document.getElementById(`ags-${agent}`)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }));
  }
);
</script>

<template>
  <section class="ags">
    <p v-if="failed" class="ags__error">{{ t('labels.agents_setup_load_error') }}</p>

    <div class="ags__arriba">
      <div class="campo">
        <span>{{ t('labels.agents_setup_line_model') }}</span>
        <Select v-model="lineModel" :options="lineModelOptions" option-label="label" option-value="value" option-disabled="disabled" class="ags__select">
          <template #option="{ option }">
            <span class="ags__opcion" :title="needsText(option.needs)">
              {{ option.label }}
              <i v-if="option.needs?.length" class="pi pi-exclamation-triangle ags__aviso-icono" :aria-label="needsText(option.needs)"></i>
              <span v-if="option.price" class="ags__precio">{{ priceText(option.price) }}</span>
            </span>
          </template>
        </Select>
        <div class="ags__prueba">
          <Button :label="t('labels.agents_setup_try')" icon="pi pi-play" size="small" text :loading="trying['line']" :title="t('labels.agents_setup_try_hint', { model: labelOf(resolvedLine()) })" @click="tryIt('line', resolvedLine())" />
          <span v-if="tried['line']" class="ags__resultado" :class="tried['line'].ok ? 'ags__resultado--si' : 'ags__resultado--no'" role="status">
            <i class="pi" :class="tried['line'].ok ? 'pi-check' : 'pi-times'" aria-hidden="true"></i>
            {{ triedText(tried['line']) }}
          </span>
        </div>
        <p v-if="lineModelNeeds.length" class="ags__aviso" role="alert">
          <i class="pi pi-exclamation-triangle" aria-hidden="true"></i>
          <span>{{ t('labels.agents_setup_cannot_use', { vars: lineModelNeeds.join(', '), model: defaultLabel }) }}</span>
        </p>
      </div>
      <label class="campo">
        <span>{{ t('labels.agents_setup_applies_to') }}</span>
        <Select v-model="scopeChoice" :options="scopes" option-label="label" option-value="value" class="ags__select" :filter="scopes.length > 8" />
      </label>
    </div>
    <p v-if="scope" class="ags__nota">{{ t('labels.agents_setup_product_hint') }}</p>

    <div class="ags__agentes">
      <div v-for="a in AGENTS" :id="`ags-${a.id}`" :key="a.id" class="ags__agente" :class="{ 'ags__agente--foco': focus === a.id }">
        <div class="ags__cabeza">
          <i :class="a.icon" aria-hidden="true"></i>
          <span>{{ t(`labels.agent_${a.key}_name`) }}</span>
          <span v-if="changedText(a.id)" class="ags__cambio">{{ changedText(a.id) }}</span>
          <Button v-if="hasOwn(a.id)" :label="t('labels.agents_setup_use_line')" size="small" text class="ags__reset" @click="useLine(a.id)" />
        </div>
        <Select
          :model-value="current(a.id).model"
          :options="modelOptions(inheritLabel(a.id))"
          option-label="label"
          option-value="value"
          option-disabled="disabled"
          class="ags__select"
          :aria-label="t('labels.agents_setup_model_of', { agent: t(`labels.agent_${a.key}_name`) })"
          @update:model-value="change(a.id, 'model', $event)"
        >
          <template #option="{ option }">
            <span class="ags__opcion" :title="needsText(option.needs)">
              {{ option.label }}
              <i v-if="option.needs?.length" class="pi pi-exclamation-triangle ags__aviso-icono" :aria-label="needsText(option.needs)"></i>
              <span v-if="option.price" class="ags__precio">{{ priceText(option.price) }}</span>
            </span>
          </template>
        </Select>
        <div class="ags__prueba">
          <Button :label="t('labels.agents_setup_try')" icon="pi pi-play" size="small" text :loading="trying[a.id]" :title="t('labels.agents_setup_try_hint', { model: labelOf(resolvedAgent(a.id)) })" @click="tryIt(a.id, resolvedAgent(a.id))" />
          <span v-if="tried[a.id]" class="ags__resultado" :class="tried[a.id].ok ? 'ags__resultado--si' : 'ags__resultado--no'" role="status">
            <i class="pi" :class="tried[a.id].ok ? 'pi-check' : 'pi-times'" aria-hidden="true"></i>
            {{ triedText(tried[a.id]) }}
          </span>
        </div>
        <p v-if="agentModelNeeds(a.id).length" class="ags__aviso" role="alert">
          <i class="pi pi-exclamation-triangle" aria-hidden="true"></i>
          <span>{{ t('labels.agents_setup_cannot_use', { vars: agentModelNeeds(a.id).join(', '), model: defaultLabel }) }}</span>
        </p>
        <p v-if="scope && lineInstructions(a.id)" class="ags__heredado">
          <span>{{ t('labels.agents_setup_line_says') }}</span> {{ lineInstructions(a.id) }}
        </p>
        <Textarea
          :model-value="current(a.id).instructions"
          rows="2"
          auto-resize
          :maxlength="4000"
          :placeholder="t(`labels.agents_setup_placeholder_${a.key}`)"
          :aria-label="t('labels.agents_setup_instructions_of', { agent: t(`labels.agent_${a.key}_name`) })"
          @update:model-value="change(a.id, 'instructions', $event)"
        />
        <button
          type="button"
          class="ags__mas"
          :aria-expanded="memoryShown(a.id)"
          @click="toggleMemory(a.id)"
        >
          <i class="pi" :class="memoryShown(a.id) ? 'pi-chevron-down' : 'pi-chevron-right'" aria-hidden="true"></i>
          {{ t('labels.agents_setup_memory') }}
          <span v-if="!memoryShown(a.id)" class="ags__resumen">{{ memorySummary(a.id) }}</span>
        </button>
        <div v-show="memoryShown(a.id)" class="ags__memoria">
          <label class="campo">
            <span>{{ t('labels.agents_setup_memory_read') }}</span>
            <Select :model-value="current(a.id).memoryRead" :options="memoryOptions('read')" option-label="label" option-value="value" size="small" @update:model-value="change(a.id, 'memoryRead', $event)" />
          </label>
          <label class="campo">
            <span>{{ t('labels.agents_setup_memory_write') }}</span>
            <Select :model-value="current(a.id).memoryWrite" :options="memoryOptions('write')" option-label="label" option-value="value" size="small" @update:model-value="change(a.id, 'memoryWrite', $event)" />
          </label>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.ags h3 {
  margin: 0 0 8px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--p-text-color);
}

.ags__nota {
  margin: 6px 0 10px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--p-text-muted-color);
}

.campo {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: var(--p-text-secondary-color);
}

.ags__arriba {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 20px;
}

.ags__arriba .campo {
  flex: 1 1 260px;
  max-width: 420px;
}

.ags__select {
  width: 100%;
}

/* the four agents side by side when there is room, one under another when not */
.ags__agentes {
  display: grid;
  /* two side by side at most, one under another when there is no room for two */
  grid-template-columns: repeat(auto-fill, minmax(min(100%, max(340px, calc(50% - 6px))), 1fr));
  gap: 12px;
  margin-top: 4px;
}

.ags__agente {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
}

.ags__agente--foco {
  border-color: var(--p-agent-color);
}

.ags__cabeza {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--p-text-color);
}

.ags__cabeza .pi {
  font-size: 12px;
  color: var(--p-agent-color);
}

.ags__reset {
  margin-left: auto;
}

.ags__heredado {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--p-text-muted-color);
  white-space: pre-wrap;
}

.ags__heredado span {
  font-weight: 600;
}

.ags__memoria {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
}

.ags__memoria .campo {
  flex: 1 1 160px;
}

.ags__opcion {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.ags__aviso-icono {
  font-size: 12px;
  color: var(--status-warn);
}

.ags__aviso {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--status-warn);
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--p-text-color);
}

.ags__aviso .pi {
  margin-top: 2px;
  color: var(--status-warn);
}

.ags__precio {
  margin-left: auto;
  padding-left: 12px;
  font-size: 11px;
  color: var(--p-text-muted-color);
}

.ags__opcion {
  width: 100%;
}

.ags__prueba {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  margin: -2px 0 0;
}

.ags__resultado {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.ags__resultado--si {
  color: var(--status-ok, var(--p-text-color));
}

.ags__resultado--no {
  color: var(--status-bad);
}

.ags__cambio {
  margin-left: auto;
  font-size: 11px;
  color: var(--p-text-muted-color);
}

.ags__cambio + .ags__reset {
  margin-left: 0;
}

.ags__mas {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  padding: 2px 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: 12px;
  color: var(--p-text-secondary-color);
  cursor: pointer;
}

.ags__mas .pi {
  font-size: 9px;
}

.ags__resumen {
  color: var(--p-text-muted-color);
}

.ags__error {
  margin: 0 0 8px;
  font-size: 12.5px;
  color: var(--status-bad);
}
</style>
