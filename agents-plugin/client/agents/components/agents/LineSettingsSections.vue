<script setup>
import InputNumber from 'primevue/inputnumber';
import Select from 'primevue/select';
import SelectButton from 'primevue/selectbutton';
import Textarea from 'primevue/textarea';
import ToggleSwitch from 'primevue/toggleswitch';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { tokensLabel } from '../activity/format.js';
import { costLabel } from './cost.js';
import { AGENTS } from '../../agentsCatalog.js';
import OriginTag from './OriginTag.vue';

/**
 * How a line's agents work, as the parts of the Configuration page, one on show at a time (`section`): the general part (the
 * profile the line follows, the language they write in, whether each looks on its own and how often, the monthly budget and what
 * each spent this month), the agents (the `agents` slot: models and instructions), and the evolvers (which issues they take, and the
 * periodic review). Each box says whether it is the line's own or its profile's, and can go back to the profile's. What is changed is
 * kept here until the page saves it (`changes()`: only the groups changed, the profile, and those going back); `dirty` says whether
 * there is any.
 *
 * With `profileMode`, the same boxes set a profile's settings (models/AgentProfile.js): no profile box, no spend, no origin.
 */
const props = defineProps({
  // the settings as the service gave them (`agentApi.getSettings`)
  settings: { type: Object, default: null },
  // the part on show: general | agents | review (the others stay, hidden, with what was changed in them); profile: general and review
  section: { type: String, default: 'general' },
  // the profiles a line can follow, and whether the person may change them (a link to their page)
  profiles: { type: Array, default: () => [] },
  canManage: { type: Boolean, default: false },
  // a profile's settings, not a line's
  profileMode: { type: Boolean, default: false },
});

const emit = defineEmits(['edit-profile']);
const { t } = useI18n();

const copy = (s) => ({
  auto: { ...(s?.auto ?? {}) },
  minutes: { merges: 60, issues: 30, ...(s?.minutes ?? {}) },
  evolverIssues: s?.evolverIssues ?? 'labelled',
  review: { enabled: false, everyDays: 7, maxSuggestions: 3, areas: [], efforts: ['small', 'medium', 'large'], focus: '', ...(s?.review ?? {}), areas: [...(s?.review?.areas ?? [])], efforts: [...(s?.review?.efforts ?? ['small', 'medium', 'large'])] },
  budget: { monthlyTokens: 0, ...(s?.budget ?? {}) },
  language: s?.language ?? 'en',
});
const form = ref(copy(props.settings));
const base = ref(JSON.stringify(copy(props.settings)));
// the profile the line follows, and the groups going back to the profile's when saved
const profileId = ref(props.settings?.profile?.id ?? null);
const pending = ref([]);
watch(() => props.settings, (s) => {
  form.value = copy(s);
  base.value = JSON.stringify(copy(s));
  profileId.value = s?.profile?.id ?? null;
  pending.value = [];
});
const profileChanged = computed(() => !props.profileMode && profileId.value !== (props.settings?.profile?.id ?? null));
const changedGroups = () => {
  const before = JSON.parse(base.value);
  return Object.keys(form.value).filter((g) => !pending.value.includes(g) && JSON.stringify(form.value[g]) !== JSON.stringify(before[g]));
};
const dirty = computed(() => {
  void form.value;
  return JSON.stringify(form.value) !== base.value || profileChanged.value || pending.value.length > 0;
});
/** What to save: only the groups changed, the profile when another, and the groups going back to the profile's. */
const changes = () => ({
  ...Object.fromEntries(changedGroups().map((g) => [g, form.value[g]])),
  ...(profileChanged.value ? { profileId: profileId.value } : {}),
  ...(pending.value.length ? { reset: [...pending.value] } : {}),
});
const reset = () => {
  form.value = copy(props.settings);
  profileId.value = props.settings?.profile?.id ?? null;
  pending.value = [];
};
defineExpose({ form, dirty, reset, changes });

// where each box comes from (not for a profile's own settings)
const own = computed(() => (props.profileMode ? null : props.settings?.own ?? null));
const profileName = computed(() => props.profiles.find((p) => p.id === profileId.value)?.name ?? props.settings?.profile?.name ?? '');
const isOwn = (groups) => Boolean(own.value) && groups.some((g) => own.value[g]);
const isPending = (groups) => groups.every((g) => pending.value.includes(g));
// back to the profile's: what was changed in it here is dropped
const useProfile = (groups) => {
  const before = JSON.parse(base.value);
  for (const g of groups) if (g in before) form.value[g] = before[g];
  pending.value = [...new Set([...pending.value, ...groups])];
};
const undo = (groups) => { pending.value = pending.value.filter((g) => !groups.includes(g)); };
const profileOptions = computed(() => props.profiles.map((p) => ({ value: p.id, label: p.isDefault ? `${p.name} · ${t('labels.agents_cfg_profile_default')}` : p.name })));
const chosenProfile = computed(() => props.profiles.find((p) => p.id === profileId.value) ?? null);

// the language the agents write in on the git host (each language in its own name, as language pickers do)
const languages = [
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Español' },
  { value: 'gl', label: 'Galego' },
];
// what the line's agents spent on the model this month (and what it cost, when the models have a price)
const usage = computed(() => props.settings?.usage ?? null);
// what the review can look at, and the sizes of change, as the service lists them
const areas = computed(() => props.settings?.reviewOptions?.areas ?? []);
const efforts = computed(() => props.settings?.reviewOptions?.efforts ?? ['small', 'medium', 'large']);
const toggle = (list, value) => {
  const i = list.indexOf(value);
  if (i >= 0) list.splice(i, 1);
  else list.push(value);
};
// the last size cannot be taken out: a review that may suggest no size suggests nothing
const toggleEffort = (value) => {
  if (form.value.review.efforts.length === 1 && form.value.review.efforts[0] === value) return;
  toggle(form.value.review.efforts, value);
};
const agentKey = (id) => AGENTS.find((a) => a.id === id)?.key ?? id;
const takes = computed(() => [
  { value: 'labelled', label: t('labels.agents_set_evolver_labelled') },
  { value: 'all', label: t('labels.agents_set_evolver_all') },
]);
</script>

<template>
  <div class="lss">
    <section v-show="section === 'general' || section === 'profile'" id="cfg-general" class="lss__parte">
      <!-- what only a profile has (its name, its rules), when a profile is what is configured -->
      <slot name="general-top" />
      <div class="tarjetas">
        <!-- the profile the line follows: what it leaves unset comes from it, and its rules hold -->
        <div v-if="!profileMode" class="tarjeta tarjeta--perfil">
          <div class="tarjeta__cabeza">
            <h3 class="tarjeta__titulo">
              <i class="pi pi-users" aria-hidden="true"></i>
              {{ t('labels.agents_cfg_profile') }}
            </h3>
            <button v-if="canManage" type="button" class="perfil__gestionar" @click="emit('edit-profile', profileId)">
              <i class="pi pi-pencil" aria-hidden="true"></i> {{ t('labels.agents_cfg_profile_edit') }}
            </button>
          </div>
          <div class="perfil">
            <Select v-model="profileId" :options="profileOptions" option-label="label" option-value="value" class="perfil__select" :aria-label="t('labels.agents_cfg_profile')" />
            <span v-if="chosenProfile?.description" class="perfil__desc">{{ chosenProfile.description }}</span>
            <span v-if="chosenProfile?.rules?.allowedModels?.length" class="regla">
              <i class="pi pi-lock" aria-hidden="true"></i> {{ t('labels.agents_cfg_rule_models', { n: chosenProfile.rules.allowedModels.length }, chosenProfile.rules.allowedModels.length) }}
            </span>
            <span v-if="chosenProfile?.rules?.maxMonthlyTokens" class="regla">
              <i class="pi pi-lock" aria-hidden="true"></i> {{ t('labels.agents_cfg_rule_ceiling', { limit: tokensLabel(chosenProfile.rules.maxMonthlyTokens) }) }}
            </span>
          </div>
        </div>

        <div class="tarjeta" :class="{ 'lss__off': isPending(['language']) }" :inert="isPending(['language']) || null">
          <div class="tarjeta__cabeza">
            <h3 class="tarjeta__titulo">
              <i class="pi pi-language" aria-hidden="true"></i>
              {{ t('labels.agents_set_language') }}
            </h3>
            <OriginTag v-if="own" :own="isOwn(['language'])" :pending="isPending(['language'])" :profile="profileName" @use-profile="useProfile(['language'])" @undo="undo(['language'])" />
          </div>
          <SelectButton v-model="form.language" :options="languages" option-label="label" option-value="value" :allow-empty="false" />
        </div>

        <div class="tarjeta tarjeta--ancha" :class="{ 'lss__off': isPending(['auto', 'minutes']), 'tarjeta--ultima': profileMode }" :inert="isPending(['auto', 'minutes']) || null">
          <div class="tarjeta__cabeza">
            <h3 class="tarjeta__titulo">
              <i class="pi pi-clock" aria-hidden="true"></i>
              {{ t('labels.agents_cfg_on_their_own') }}
            </h3>
            <OriginTag v-if="own" :own="isOwn(['auto', 'minutes'])" :pending="isPending(['auto', 'minutes'])" :profile="profileName" @use-profile="useProfile(['auto', 'minutes'])" @undo="undo(['auto', 'minutes'])" />
          </div>
          <ul class="lss__agentes">
            <li v-for="a in AGENTS" :key="a.id">
              <label class="fila">
                <ToggleSwitch v-model="form.auto[a.id]" />
                <i :class="a.icon" aria-hidden="true"></i>
                <span>{{ t(`labels.agent_${a.key}_name`) }}</span>
              </label>
            </li>
          </ul>
          <div class="lss__cada">
            <label class="campo">
              <span class="campo__rotulo">{{ t('labels.agents_set_minutes_merges') }}</span>
              <InputNumber v-model="form.minutes.merges" :min="1" :max="1440" show-buttons :suffix="' min'" input-class="lss__num" />
            </label>
            <label class="campo">
              <span class="campo__rotulo">{{ t('labels.agents_set_minutes_issues') }}</span>
              <InputNumber v-model="form.minutes.issues" :min="1" :max="1440" show-buttons :suffix="' min'" input-class="lss__num" />
            </label>
          </div>
        </div>

        <!-- what they spent this month, agent by agent, against the line's limit -->
        <div class="tarjeta" :class="{ 'lss__off': isPending(['budget']), 'tarjeta--ancha': !profileMode, 'tarjeta--presupuesto': profileMode }" :inert="isPending(['budget']) || null">
          <div class="tarjeta__cabeza" :class="{ 'tarjeta__cabeza--columna': profileMode }">
            <h3 class="tarjeta__titulo">
              <i class="pi pi-chart-bar" aria-hidden="true"></i>
              {{ profileMode ? t('labels.agents_cfg_budget') : t('labels.agents_cfg_spent') }}
            </h3>
            <OriginTag v-if="own" :own="isOwn(['budget'])" :pending="isPending(['budget'])" :profile="profileName" @use-profile="useProfile(['budget'])" @undo="undo(['budget'])" />
            <label class="campo campo--fila">
              <span class="campo__rotulo">
                {{ t('labels.agents_set_budget_limit') }}
              </span>
              <InputNumber v-model="form.budget.monthlyTokens" :min="0" :step="100000" show-buttons :suffix="' tokens'" input-class="lss__num lss__num--ancho" />
            </label>
            <!-- in a profile: the ceiling its lines cannot pass, beside the limit they take -->
            <slot name="budget-extra" />
          </div>
          <template v-if="usage && !profileMode">
            <div v-if="usage.limit" class="limite" :class="{ 'limite--mal': usage.over }" role="img" :aria-label="t('labels.agents_set_budget_of', { limit: tokensLabel(usage.limit) })">
              <div class="limite__barra"><span :style="{ width: `${Math.min(100, (usage.month.counted / usage.limit) * 100)}%` }"></span></div>
              <span class="limite__texto">{{ tokensLabel(usage.month.counted) }} / {{ tokensLabel(usage.limit) }} · {{ Math.round((usage.month.counted / usage.limit) * 100) }}%</span>
            </div>
            <table class="gasto">
              <thead>
                <tr>
                  <th scope="col">{{ t('labels.agents_col_agent') }}</th>
                  <th scope="col" class="num">{{ t('labels.agents_cfg_spent_runs') }}</th>
                  <th scope="col" class="num">{{ t('labels.agents_cfg_spent_tokens') }}</th>
                  <th scope="col" class="num" :title="t('labels.agents_set_budget_cost_hint')">{{ t('labels.agents_cfg_spent_cost') }}</th>
                  <th scope="col" class="gasto__parte">{{ t('labels.agents_cfg_spent_share') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in usage.byAgent ?? []" :key="r.agent">
                  <td>{{ r.agent === 'other' ? t('labels.agents_cfg_spent_other') : t(`labels.agent_${agentKey(r.agent)}_name`) }}</td>
                  <td class="num">{{ r.runs || '—' }}</td>
                  <td class="num">{{ tokensLabel(r.counted) }}</td>
                  <td class="num">{{ r.cost > 0 ? costLabel(r.cost) : '—' }}</td>
                  <td class="gasto__parte">
                    <span class="gasto__barra"><span :style="{ width: `${usage.month.counted ? (r.counted / usage.month.counted) * 100 : 0}%` }"></span></span>
                  </td>
                </tr>
                <tr v-if="!(usage.byAgent ?? []).length">
                  <td colspan="5" class="gasto__nada">{{ t('labels.agents_cfg_spent_none') }}</td>
                </tr>
              </tbody>
              <tfoot>
                <tr :class="{ 'gasto--mal': usage.over }">
                  <th scope="row">{{ t('labels.agents_cfg_spent_total') }}</th>
                  <td class="num">{{ usage.month.runs }}</td>
                  <td class="num">{{ tokensLabel(usage.month.counted) }}</td>
                  <td class="num">{{ usage.month.cost > 0 ? costLabel(usage.month.cost) : '—' }}</td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </template>
        </div>
      </div>
    </section>

    <section v-show="section === 'agents'" id="cfg-agents" class="lss__parte">
      <slot name="agents" />
    </section>

    <section v-show="section === 'review' || section === 'profile'" id="cfg-review" class="lss__parte">
      <div class="tarjetas">
        <div class="tarjeta" :class="{ 'lss__off': isPending(['evolverIssues']) }" :inert="isPending(['evolverIssues']) || null">
          <div class="tarjeta__cabeza">
            <h3 class="tarjeta__titulo">
              <i class="pi pi-inbox" aria-hidden="true"></i>
              {{ t('labels.agents_set_evolvers') }}
            </h3>
            <OriginTag v-if="own" :own="isOwn(['evolverIssues'])" :pending="isPending(['evolverIssues'])" :profile="profileName" @use-profile="useProfile(['evolverIssues'])" @undo="undo(['evolverIssues'])" />
          </div>
          <SelectButton v-model="form.evolverIssues" :options="takes" option-label="label" option-value="value" :allow-empty="false" />
        </div>

        <div class="tarjeta" :class="{ 'lss__off': isPending(['review']) }" :inert="isPending(['review']) || null">
          <div class="tarjeta__cabeza">
            <h3 class="tarjeta__titulo">
              <i class="pi pi-lightbulb" aria-hidden="true"></i>
              {{ t('labels.agents_set_review') }}
            </h3>
            <OriginTag v-if="own" :own="isOwn(['review'])" :pending="isPending(['review'])" :profile="profileName" @use-profile="useProfile(['review'])" @undo="undo(['review'])" />
          </div>
          <label class="fila">
            <ToggleSwitch v-model="form.review.enabled" />
            <span>{{ t('labels.agents_set_review_on') }}</span>
          </label>
          <div class="lss__cada" :class="{ 'lss__off': !form.review.enabled }">
            <label class="campo">
              <span class="campo__rotulo">{{ t('labels.agents_set_review_every') }}</span>
              <InputNumber v-model="form.review.everyDays" :min="1" :max="365" show-buttons :suffix="` ${t('labels.agents_set_days')}`" input-class="lss__num lss__num--dias" :disabled="!form.review.enabled" />
            </label>
            <label class="campo">
              <span class="campo__rotulo">{{ t('labels.agents_set_review_max') }}</span>
              <InputNumber v-model="form.review.maxSuggestions" :min="1" :max="10" show-buttons input-class="lss__num" :disabled="!form.review.enabled" />
            </label>
          </div>
        </div>

        <div class="tarjeta tarjeta--ancha" :class="{ 'lss__off': !form.review.enabled }">
          <h3 class="tarjeta__titulo">
            <i class="pi pi-search" aria-hidden="true"></i>
            {{ t('labels.agents_cfg_review_what') }}
          </h3>
          <div class="tarjeta__dos">
            <div class="campo">
              <span class="campo__rotulo">
                {{ t('labels.agents_set_review_areas') }}
              </span>
              <div class="chips" role="group" :aria-label="t('labels.agents_set_review_areas')">
                <button
                  v-for="a in areas"
                  :key="a"
                  type="button"
                  class="chip"
                  :class="{ 'chip--si': form.review.areas.includes(a) }"
                  :aria-pressed="form.review.areas.includes(a)"
                  @click="toggle(form.review.areas, a)"
                >
                  {{ t(`labels.agents_area_${a}`) }}
                </button>
              </div>
              <span class="campo__rotulo campo__rotulo--sep">{{ t('labels.agents_set_review_efforts') }}</span>
              <div class="chips" role="group" :aria-label="t('labels.agents_set_review_efforts')">
                <button
                  v-for="e in efforts"
                  :key="e"
                  type="button"
                  class="chip"
                  :class="{ 'chip--si': form.review.efforts.includes(e) }"
                  :aria-pressed="form.review.efforts.includes(e)"
                  @click="toggleEffort(e)"
                >
                  {{ t(`labels.agents_effort_${e}`) }}
                </button>
              </div>
            </div>
            <label class="campo">
              <span class="campo__rotulo">{{ t('labels.agents_set_review_focus') }}</span>
              <Textarea v-model="form.review.focus" rows="4" auto-resize :maxlength="2000" :placeholder="t('labels.agents_set_review_focus_hint')" />
            </label>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
/* (a profile's General: the budget beside the language, when they look across, last) */
.tarjeta--ultima {
  order: 1;
}

.tarjeta__cabeza.tarjeta__cabeza--columna {
  flex-direction: column;
  align-items: flex-start;
}

.tarjeta--perfil {
  gap: 10px;
}

.perfil {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}

.perfil__select {
  width: min(320px, 100%);
}

.perfil__desc {
  font-size: 12.5px;
  color: var(--p-text-secondary-color);
}

.perfil__gestionar {
  margin-left: auto;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  cursor: pointer;
  font-size: 12px;
  color: var(--p-agent-color);
  text-decoration: none;
}

.perfil__gestionar:hover {
  text-decoration: underline;
}

.regla {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 10px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--p-text-secondary-color);
}

.regla .pi {
  font-size: 10px;
}

.tarjeta__cabeza {
  width: 100%;
}

/* cards that fill the width, as LINEA's settings lay out theirs: two side by side, a wide one across */
.tarjetas {
  display: grid;
  /* two side by side, as wide together as a wide one below them; one under another when there is no room */
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 900px) {
  .tarjetas {
    grid-template-columns: minmax(0, 1fr);
  }
}


.tarjeta {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  background: var(--p-content-background);
}

.tarjeta--ancha {
  grid-column: 1 / -1;
  align-items: stretch;
}

.tarjeta__cabeza {
  display: flex;
  flex-wrap: wrap;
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

.tarjeta__titulo > .pi:first-child {
  font-size: 13px;
  color: var(--p-agent-color);
}



.tarjeta__dos {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(380px, 100%), 1fr));
  gap: 16px 32px;
}

.campo.campo--fila {
  flex-direction: row;
  align-items: center;
  gap: 10px;
}

.campo__rotulo--sep {
  margin-top: 8px;
}

.lss__off {
  opacity: 0.55;
}

.limite {
  display: flex;
  align-items: center;
  gap: 12px;
}

.limite__barra {
  flex: 1;
  height: 6px;
  border-radius: 999px;
  background: var(--p-content-hover-background);
  overflow: hidden;
}

.limite__barra span {
  display: block;
  height: 100%;
  background: var(--p-agent-color);
}

.limite--mal .limite__barra span {
  background: var(--status-warn);
}

.limite__texto {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--p-text-secondary-color);
}

.gasto__parte {
  width: 30%;
}

.gasto__barra {
  display: block;
  height: 6px;
  border-radius: 999px;
  background: var(--p-content-hover-background);
  overflow: hidden;
}

.gasto__barra span {
  display: block;
  height: 100%;
  background: var(--p-agent-color);
  opacity: 0.7;
}
.lss__parte {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.lss__dos {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr));
  gap: 20px 32px;
  max-width: 820px;
}

.lss__revision {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.campo {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

.campo__rotulo {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 500;
  color: var(--p-text-color);
}


.lss__agentes {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 28px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.fila {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
  color: var(--p-text-color);
  cursor: pointer;
}

.fila .pi {
  font-size: 12px;
  color: var(--p-agent-color);
}

.lss__cada {
  display: flex;
  flex-wrap: wrap;
  gap: 16px 24px;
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

.campo :deep(.lss__num) {
  width: 110px;
}

.campo :deep(.lss__num--dias) {
  width: 120px;
}

.campo :deep(.lss__num--ancho) {
  width: 160px;
}

.campo :deep(textarea) {
  width: 100%;
}

.gasto {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}

.gasto th,
.gasto td {
  padding: 6px 10px;
  border-bottom: 1px solid var(--p-content-border-color);
  text-align: left;
  font-weight: 400;
  color: var(--p-text-color);
}

.gasto thead th {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: var(--p-text-muted-color);
}

.gasto tfoot th,
.gasto tfoot td {
  border-bottom: 0;
  font-weight: 600;
}

.gasto .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.gasto__nada {
  color: var(--p-text-muted-color) !important;
}

.gasto--mal td,
.gasto--mal th {
  color: var(--status-warn);
}
</style>
