<script setup>
import Button from 'primevue/button';
import InputNumber from 'primevue/inputnumber';
import InputText from 'primevue/inputtext';
import Select from 'primevue/select';
import Textarea from 'primevue/textarea';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import { AGENTS } from '../../agentsCatalog.js';
import { timeAgo } from '../activity/format.js';

/**
 * What only a profile has, in the Configuration page's tabs when a profile is what is configured: in General, its name and its rules
 * (the models its lines may use, a ceiling on their budget); in the agents' tab, its model and what it tells every agent and each
 * one. The rest of a profile's settings are the same boxes as a line's (LineSettingsSections). `form` is the page's, changed here.
 */
const props = defineProps({
  part: { type: String, required: true },
  form: { type: Object, required: true },
  profile: { type: Object, required: true },
  // the models of the catalogue: `{ default, models }`
  models: { type: Object, default: () => ({ default: null, models: [] }) },
  canManage: { type: Boolean, default: false },
});
const emit = defineEmits(['delete']);
const { t, locale } = useI18n();

const labelOf = (id) => props.models.models.find((m) => m.id === id)?.label ?? id ?? '…';
const SERVICE = '__service';
const modelOptions = computed(() => [
  { value: SERVICE, label: t('labels.agents_setup_server_default', { model: labelOf(props.models.default) }) },
  ...props.models.models.map((m) => ({
    value: m.id,
    label: props.form.rules.allowedModels.length && !props.form.rules.allowedModels.includes(m.id) ? `${m.label} · ${t('labels.agents_setup_not_allowed')}` : m.label,
    disabled: props.form.rules.allowedModels.length > 0 && !props.form.rules.allowedModels.includes(m.id),
  })),
]);
const modelChoice = computed({
  get: () => props.form.model ?? SERVICE,
  set: (v) => { props.form.model = v === SERVICE ? null : v; },
});
const toggleAllowed = (id) => {
  const list = props.form.rules.allowedModels;
  const i = list.indexOf(id);
  if (i >= 0) list.splice(i, 1);
  else list.push(id);
};
</script>

<template>
  <div v-if="part === 'general'" class="tarjetas">
    <div class="tarjeta">
      <h3 class="tarjeta__titulo"><i class="pi pi-users" aria-hidden="true"></i> {{ t('labels.agents_prof_profile') }}</h3>
      <label class="campo">
        <span class="campo__rotulo">{{ t('labels.agents_prof_name') }}</span>
        <InputText v-model="form.name" :maxlength="80" class="campo__ancho" />
      </label>
      <label class="campo">
        <span class="campo__rotulo">{{ t('labels.agents_prof_description') }}</span>
        <Textarea v-model="form.description" rows="2" auto-resize :maxlength="300" :placeholder="t('labels.agents_prof_description_hint')" />
      </label>
      <div class="pie">
        <span v-if="profile.changedBy" class="nota">{{ t('labels.agents_setup_changed', { who: profile.changedBy, age: timeAgo(profile.changedAt, locale) }) }}</span>
        <Button v-if="canManage && !profile.isDefault" :label="t('labels.agents_prof_delete')" icon="pi pi-trash" severity="danger" text size="small" class="pie__borrar" @click="emit('delete')" />
      </div>
    </div>

    <div class="tarjeta">
      <h3 class="tarjeta__titulo"><i class="pi pi-lock" aria-hidden="true"></i> {{ t('labels.agents_prof_allowed') }}</h3>
      <div class="campo">
        <div class="chips" role="group" :aria-label="t('labels.agents_prof_allowed')">
          <button
            v-for="m in models.models"
            :key="m.id"
            type="button"
            class="chip"
            :class="{ 'chip--si': form.rules.allowedModels.includes(m.id) }"
            :aria-pressed="form.rules.allowedModels.includes(m.id)"
            @click="toggleAllowed(m.id)"
          >
            {{ m.label }}
          </button>
        </div>
        <span class="nota">{{ form.rules.allowedModels.length ? t('labels.agents_prof_allowed_some', { n: form.rules.allowedModels.length }, form.rules.allowedModels.length) : t('labels.agents_prof_allowed_any') }}</span>
      </div>
    </div>
  </div>

  <!-- the ceiling, beside the limit its lines take (in the budget's box) -->
  <label v-else-if="part === 'ceiling'" class="campo campo--fila">
    <span class="campo__rotulo">
      <i class="pi pi-lock" aria-hidden="true"></i> {{ t('labels.agents_prof_ceiling') }}
    </span>
    <InputNumber v-model="form.rules.maxMonthlyTokens" :min="0" :step="100000" show-buttons :suffix="' tokens'" input-class="campo__num" :placeholder="t('labels.agents_prof_ceiling_none')" />
  </label>

  <div v-else-if="part === 'agents'" class="partes">
    <div class="arriba">
      <label class="campo">
        <span class="campo__rotulo">{{ t('labels.agents_prof_model') }}</span>
        <Select v-model="modelChoice" :options="modelOptions" option-label="label" option-value="value" option-disabled="disabled" class="campo__ancho" />
      </label>
    </div>
    <div class="tarjeta">
      <h3 class="tarjeta__titulo"><i class="pi pi-comment" aria-hidden="true"></i> {{ t('labels.agents_prof_to_all') }}</h3>
      <Textarea v-model="form.instructions.all" rows="2" auto-resize :maxlength="4000" :placeholder="t('labels.agents_prof_to_all_hint')" />
    </div>
    <div class="agentes">
      <div v-for="a in AGENTS" :key="a.id" class="tarjeta">
        <h3 class="tarjeta__titulo"><i :class="a.icon" aria-hidden="true"></i> {{ t(`labels.agent_${a.key}_name`) }}</h3>
        <Textarea v-model="form.instructions[a.id]" rows="2" auto-resize :maxlength="4000" :placeholder="t(`labels.agents_setup_placeholder_${a.key}`)" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.tarjetas,
.agentes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 900px) {
  .tarjetas,
  .agentes {
    grid-template-columns: minmax(0, 1fr);
  }
}

.partes {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.tarjeta {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  background: var(--p-content-background);
}

.tarjeta__cabeza {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.tarjeta__titulo {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--p-text-color);
}

.tarjeta__titulo .pi {
  font-size: 13px;
  color: var(--p-agent-color);
}

.tarjeta :deep(textarea) {
  width: 100%;
}

.campo {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.campo--fila {
  flex-direction: row;
  align-items: center;
  gap: 10px;
}

.campo__rotulo .pi {
  font-size: 11px;
  color: var(--p-agent-color);
}

.campo__rotulo {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--p-text-color);
}

.campo__ancho {
  width: min(420px, 100%);
}

.campo :deep(textarea) {
  width: 100%;
}

.campo :deep(.campo__num) {
  width: 160px;
}

.nota {
  font-size: 12px;
  color: var(--p-text-muted-color);
}

.pie {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: auto;
}

.pie__borrar {
  margin-left: auto;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.chip {
  padding: 3px 10px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 999px;
  background: var(--p-content-background);
  font: inherit;
  font-size: 12px;
  color: var(--p-text-secondary-color);
  cursor: pointer;
}

.chip:hover {
  border-color: var(--p-agent-color);
}

.chip--si {
  border-color: var(--p-agent-color);
  background: var(--p-agent-highlight-soft);
  color: var(--p-agent-color);
  font-weight: 500;
}
</style>
