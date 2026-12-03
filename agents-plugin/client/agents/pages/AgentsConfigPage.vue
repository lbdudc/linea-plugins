<script setup>
import Button from 'primevue/button';
import Select from 'primevue/select';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';

import agentApi from '../api/agentApi.js';
import AgentSetupSection from '../components/agents/AgentSetupSection.vue';
import HelpPopover from '../components/agents/HelpPopover.vue';
import LineSettingsSections from '../components/agents/LineSettingsSections.vue';
import ProfileParts from '../components/agents/ProfileParts.vue';
import { AGENTS } from '../agentsCatalog.js';
import { timeAgo } from '../components/activity/format.js';
import { notify } from '../notify.js';
import { scope } from '../stores/scope.js';

/**
 * Everything about how the agents of the line of the top bar work, laid out as the other agents' pages: its title, what is being
 * configured (the line, or a profile: models/AgentProfile.js), tabs for the parts (general: profile, language, when they work,
 * budget; each agent's model, instructions and memory; the evolvers' issues and periodic review), and one part on show
 * (`?section=`). A profile shows the same boxes as a line, for the lines that follow it, plus what only it has (its name and rules,
 * and what it tells every agent): an admin changes it, anyone can look. What is changed is kept until it is saved, all at once,
 * from a bar that shows only then. `?agent=` opens the agents with that one in view; `?profile=` a profile. With no line chosen, the
 * lines to choose from.
 */
const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();

const lineId = computed(() => scope.lineId ?? null);
const lines = ref([]);
const lineName = computed(() => lines.value.find((l) => String(l.id ?? l._id) === lineId.value)?.name ?? '');
const settings = ref(null);
const model = ref(null);
const failed = ref(false);

// (`keep`: read again without clearing the page, after saving)
async function load(keep = false) {
  if (!keep) settings.value = null;
  failed.value = false;
  if (!lineId.value) return;
  try {
    settings.value = await agentApi.getSettings(lineId.value);
    // the line's own model (none: its profile's, or the service's)
    model.value = settings.value?.own?.model ? settings.value.model : null;
  } catch {
    failed.value = true;
  }
}
watch(lineId, load, { immediate: true });
agentApi.listLines().then((l) => { lines.value = l ?? []; }).catch(() => {});
// the profiles a line can follow, and whether the person may change them; and the models, for a profile's
const profiles = ref([]);
const canManage = ref(false);
const reviewOptions = ref(null);
const models = ref({ default: null, models: [] });
const loadProfiles = async () => {
  try {
    const r = await agentApi.listProfiles();
    profiles.value = r?.profiles ?? [];
    canManage.value = Boolean(r?.canManage);
    reviewOptions.value = r?.reviewOptions ?? null;
  } catch {
    profiles.value = [];
  }
};
loadProfiles();
agentApi.getModels().then((m) => { if (m) models.value = m; }).catch(() => {});

// ── what is configured: the line (null), or a profile (its id) ──
const target = computed(() => (route.query.profile ? String(route.query.profile) : null));
const profile = computed(() => (target.value ? profiles.value.find((p) => p.id === target.value) ?? null : null));
const editingProfile = computed(() => Boolean(target.value));
// a profile's own: what the boxes of a line show, and what only it has
const copyProfile = (p) => ({
  name: p?.name ?? '',
  description: p?.description ?? '',
  model: p?.settings?.model ?? null,
  instructions: Object.fromEntries(['all', ...AGENTS.map((a) => a.id)].map((k) => [k, p?.instructions?.[k] ?? ''])),
  rules: { allowedModels: [...(p?.rules?.allowedModels ?? [])], maxMonthlyTokens: p?.rules?.maxMonthlyTokens ?? 0 },
});
const profileForm = ref(copyProfile(null));
const profileBase = ref('');
watch(profile, (p) => {
  profileForm.value = copyProfile(p);
  profileBase.value = JSON.stringify(profileForm.value);
}, { immediate: true });
// what its lines get from it (its settings over the defaults), for the same boxes as a line's
const profileSettings = computed(() => (profile.value ? { ...(profile.value.effective ?? profile.value.settings ?? {}), reviewOptions: reviewOptions.value } : null));
const profileSections = ref(null);
const pickLine = (id) => scope.setScope({ lineId: id, productId: null });

// the parts, one on show at a time, as LINEA's own settings (`?section=`; an agent's link opens the agents)
const SECTIONS = [
  { key: 'general', icon: 'pi-cog', label: 'labels.agents_cfg_general' },
  { key: 'agents', icon: 'pi-sparkles', label: 'labels.agents_setup_title' },
  { key: 'review', icon: 'pi-replay', label: 'labels.agents_cfg_evolvers' },
];
const section = computed(() => {
  const asked = String(route.query.section ?? (route.query.agent ? 'agents' : 'general'));
  return SECTIONS.some((s) => s.key === asked) ? asked : 'general';
});
// what each part explains in its "How it works", as the agents' pages do: [title, text]
const HELP = {
  general: [
    ['labels.agents_set_language', 'labels.agents_cfg_help_language'],
    ['labels.agents_cfg_on_their_own', 'labels.agents_set_when_hint'],
    ['labels.agents_set_budget_limit', 'labels.agents_set_budget_hint'],
    ['labels.agents_cfg_spent_cost', 'labels.agents_set_budget_cost_hint'],
  ],
  agents: [
    ['labels.agents_cfg_help_models_t', 'labels.agents_cfg_help_models'],
    ['labels.agents_cfg_help_instructions_t', 'labels.agents_cfg_help_instructions'],
    ['labels.agents_setup_memory', 'labels.agents_cfg_help_memory'],
    ['labels.agents_setup_try', 'labels.agents_cfg_help_try'],
  ],
  review: [
    ['labels.agents_set_evolver_labelled', 'labels.agents_set_evolver_labelled_hint'],
    ['labels.agents_set_evolver_all', 'labels.agents_set_evolver_all_hint'],
    ['labels.agents_set_review', 'labels.agents_set_review_hint'],
    ['labels.agents_set_review_areas', 'labels.agents_set_review_areas_none'],
  ],
};
// on a profile, what only it has is explained first
const helpItems = computed(() => [
  ...(editingProfile.value && section.value === 'general' ? [['labels.agents_prof_rules', 'labels.agents_prof_help_rules']] : []),
  ...(editingProfile.value && section.value === 'agents' ? [['labels.agents_prof_instructions', 'labels.agents_prof_help_instructions']] : []),
  ...HELP[section.value].filter(([title]) => !editingProfile.value || !['labels.agents_setup_memory', 'labels.agents_setup_try', 'labels.agents_cfg_spent_cost'].includes(title)),
]);
const goTo = (key) => router.replace({ query: { ...route.query, section: key } });

// switching what is configured: what is not saved is not lost without a word
const editProfile = (id) => {
  if (dirty.value && !window.confirm(t('labels.agents_cfg_leave'))) return;
  discard();
  const { profile: _, agent: __, ...rest } = route.query;
  router.replace({ query: id ? { ...rest, profile: id } : rest });
};
// on a profile: which one (always one chosen), and a new one
const profileOptions = computed(() => profiles.value.map((p) => ({ value: p.id, label: `${p.name} · ${t('labels.agents_prof_lines', { n: p.lines ?? 0 }, p.lines ?? 0)}` })));
const profileChoice = computed({ get: () => target.value, set: (v) => { if (v && v !== target.value) editProfile(v); } });
async function newProfile() {
  if (dirty.value && !window.confirm(t('labels.agents_cfg_leave'))) return;
  try {
    const made = await agentApi.createProfile({ name: t('labels.agents_prof_new_name') });
    await loadProfiles();
    discard();
    editProfile(made.id);
  } catch (e) {
    notify({ type: 'negative', message: e?.response?.data?.error ?? t('labels.agents_set_save_error') });
  }
}
async function removeProfile() {
  if (!window.confirm(t('labels.agents_prof_delete_confirm', { name: profile.value.name, n: profile.value.lines ?? 0 }))) return;
  try {
    await agentApi.deleteProfile(profile.value.id);
    profileBase.value = JSON.stringify(profileForm.value);
    await Promise.all([loadProfiles(), load()]);
    editProfile(null);
  } catch (e) {
    notify({ type: 'negative', message: e?.response?.data?.error ?? t('labels.agents_set_save_error') });
  }
}

const sections = ref(null);
const setup = ref(null);
const ownModel = computed(() => (settings.value?.own?.model ? settings.value.model : null));
const modelChanged = computed(() => Boolean(settings.value) && (model.value ?? null) !== ownModel.value);
const lineDirty = computed(() => Boolean(sections.value?.dirty) || Boolean(setup.value?.dirty) || modelChanged.value);
const profileDirty = computed(() => editingProfile.value && (JSON.stringify(profileForm.value) !== profileBase.value || Boolean(profileSections.value?.dirty)));
const dirty = computed(() => (editingProfile.value ? profileDirty.value : lineDirty.value));

const saving = ref(false);
async function save() {
  saving.value = true;
  try {
    if (editingProfile.value) {
      // a profile: only what was changed of its settings (the rest stays the defaults' for its lines), and what only it has
      const { reset: _, profileId: __, ...changed } = profileSections.value?.changes() ?? {};
      await agentApi.updateProfile(profile.value.id, { ...profileForm.value, settings: { ...changed, model: profileForm.value.model } });
      await Promise.all([loadProfiles(), load(true)]);
      notify({ type: 'positive', message: t('labels.agents_set_saved') });
      return;
    }
    if (sections.value?.dirty || modelChanged.value) {
      // only what changed: what the line leaves to its profile stays its profile's
      const changes = sections.value?.changes() ?? {};
      if (modelChanged.value) changes.model = model.value;
      settings.value = await agentApi.saveSettings(lineId.value, changes);
      loadProfiles();
      model.value = ownModel.value;
    }
    await setup.value?.save();
    notify({ type: 'positive', message: t('labels.agents_set_saved') });
  } catch (e) {
    notify({ type: 'negative', message: e?.response?.data?.error ?? t('labels.agents_set_save_error') });
  } finally {
    saving.value = false;
  }
}
function discard() {
  sections.value?.reset();
  setup.value?.discard();
  model.value = ownModel.value;
  profileForm.value = copyProfile(profile.value);
  profileSections.value?.reset();
}

// what is not saved is not lost without a word
onBeforeRouteLeave(() => (dirty.value ? window.confirm(t('labels.agents_cfg_leave')) : true));
const beforeUnload = (e) => {
  if (!dirty.value) return;
  e.preventDefault();
  e.returnValue = '';
};
onMounted(() => window.addEventListener('beforeunload', beforeUnload));
onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload));
</script>

<template>
  <div class="config">
    <header class="config__cab">
      <i class="pi pi-sliders-h config__icono" aria-hidden="true"></i>
      <h1>{{ t('labels.agents_config_title') }}</h1>
      <span v-if="lineId" class="config__linea">{{ lineName || '…' }}</span>
      <span v-if="settings?.changedBy && !editingProfile" class="config__cambio">{{ t('labels.agents_setup_changed', { who: settings.changedBy, age: timeAgo(settings.changedAt, locale) }) }}</span>
    </header>

    <!-- no line yet: the lines to choose from -->
    <section v-if="!lineId" class="config__seccion">
      <h2 class="rotulo">{{ t('labels.agents_config_pick_line') }}</h2>
      <ul class="config__lineas">
        <li v-for="l in lines" :key="l.id ?? l._id">
          <button type="button" class="config__lineabtn" @click="pickLine(String(l.id ?? l._id))">
            <i class="pi pi-sitemap" aria-hidden="true"></i>
            <span>{{ l.name }}</span>
            <i class="pi pi-chevron-right config__flecha" aria-hidden="true"></i>
          </button>
        </li>
      </ul>
    </section>
    <p v-else-if="failed" class="config__error">{{ t('labels.agents_sched_load_error') }}</p>
    <template v-else-if="settings">
      <!-- what is configured: the line, or its profile; on a profile, which one, and a new one -->
      <div class="config__que" role="group" :aria-label="t('labels.agents_cfg_what')">
        <button type="button" class="config__objeto" :class="{ 'config__objeto--activo': !editingProfile }" :aria-pressed="!editingProfile" @click="editProfile(null)">
          <i class="pi pi-sitemap" aria-hidden="true"></i> {{ lineName || '…' }}
        </button>
        <button
          v-if="!editingProfile"
          type="button"
          class="config__objeto"
          :aria-pressed="false"
          :disabled="!settings.profile"
          @click="editProfile(settings.profile.id)"
        >
          <i class="pi pi-users" aria-hidden="true"></i> {{ t('labels.agents_cfg_its_profile', { profile: settings.profile?.name ?? '…' }) }}
        </button>
        <div v-else class="config__objeto config__objeto--activo config__objeto--perfil">
          <i class="pi pi-users" aria-hidden="true"></i>
          <span>{{ t('labels.agents_cfg_profile') }}:</span>
          <Select v-model="profileChoice" :options="profileOptions" option-label="label" option-value="value" class="config__perfil" :aria-label="t('labels.agents_cfg_profile')" />
        </div>
        <Button v-if="editingProfile && canManage" :label="t('labels.agents_prof_new')" icon="pi pi-plus" severity="secondary" text size="small" @click="newProfile" />
        <!-- what a profile is: there for whoever wonders -->
        <HelpPopover :label="t('labels.agents_cfg_profile_what')">
          <p class="config__ayuda">{{ t('labels.agents_prof_help') }}</p>
          <dl class="ficha">
            <div class="ficha__dato"><dt>{{ t('labels.agents_cfg_profile_follow_t') }}</dt><dd>{{ t('labels.agents_cfg_profile_follow') }}</dd></div>
            <div class="ficha__dato"><dt>{{ t('labels.agents_prof_rules') }}</dt><dd>{{ t('labels.agents_prof_help_rules') }}</dd></div>
            <div class="ficha__dato"><dt>{{ t('labels.agents_prof_instructions') }}</dt><dd>{{ t('labels.agents_prof_help_instructions') }}</dd></div>
            <div class="ficha__dato"><dt>{{ t('labels.agents_cfg_profile_who_t') }}</dt><dd>{{ t('labels.agents_cfg_profile_who') }}</dd></div>
          </dl>
        </HelpPopover>
        <span v-if="editingProfile && !canManage" class="config__solo">{{ t('labels.agents_prof_admins_only') }}</span>
      </div>

      <nav class="config__pestanas" :aria-label="t('labels.agents_cfg_index')">
        <button
          v-for="s in SECTIONS"
          :key="s.key"
          type="button"
          class="config__pestana"
          :class="{ 'config__pestana--activa': s.key === section }"
          :aria-current="s.key === section ? 'page' : null"
          @click="goTo(s.key)"
        >
          <i :class="['pi', s.icon]" aria-hidden="true"></i>
          {{ t(s.label) }}
        </button>
        <!-- how the tab on show works, named after it: there for whoever needs it, out of the way of the settings -->
        <span class="config__como"><HelpPopover :label="t('labels.agents_cfg_how', { part: t(SECTIONS.find((x) => x.key === section).label) })">
          <p class="config__ayuda">{{ editingProfile ? t('labels.agents_prof_help') : t(`labels.agents_cfg_${section}_sub`) }}</p>
          <dl class="ficha">
            <div v-for="[title, text] in helpItems" :key="title" class="ficha__dato">
              <dt>{{ t(title) }}</dt>
              <dd>{{ t(text) }}</dd>
            </div>
          </dl>
        </HelpPopover></span>
      </nav>

      <LineSettingsSections
        v-show="!editingProfile"
        ref="sections"
        :settings="settings"
        :section="section"
        :profiles="profiles"
        :can-manage="canManage"
        @edit-profile="editProfile"
      >
        <template #agents>
          <AgentSetupSection ref="setup" v-model:model="model" :line-id="lineId" :open="true" :focus="route.query.agent ?? null" :profile="settings.profile" />
        </template>
      </LineSettingsSections>

      <!-- a profile: the same boxes, for its lines, and what only it has; an admin's to change -->
      <div v-if="editingProfile && profile" :inert="!canManage || null">
        <LineSettingsSections :key="profile.id" ref="profileSections" :settings="profileSettings" :section="section" profile-mode>
          <template #general-top>
            <ProfileParts part="general" :form="profileForm" :profile="profile" :models="models" :can-manage="canManage" @delete="removeProfile" />
          </template>
          <template #budget-extra>
            <ProfileParts part="ceiling" :form="profileForm" :profile="profile" :models="models" />
          </template>
          <template #agents>
            <ProfileParts part="agents" :form="profileForm" :profile="profile" :models="models" :can-manage="canManage" />
          </template>
        </LineSettingsSections>
      </div>
    </template>

    <!-- what is not saved yet: kept from part to part, saved at once -->
    <div v-if="dirty" class="config__barra" role="region" :aria-label="t('labels.agents_set_save')">
      <span class="config__estado"><i class="pi pi-circle-fill" aria-hidden="true"></i> {{ t('labels.agents_cfg_unsaved') }}</span>
      <Button :label="t('labels.agents_cfg_discard')" severity="secondary" text :disabled="saving" @click="discard" />
      <Button :label="t('labels.agents_set_save')" icon="pi pi-check" :loading="saving" @click="save" />
    </div>
  </div>
</template>

<style scoped>
.config {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 1280px;
  min-height: 100%;
  margin: 0 auto;
  padding: 24px 24px 0;
}

.config__cab {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}

.config__cab h1 {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  color: var(--p-text-color);
}

.config__icono {
  font-size: 16px;
  color: var(--p-agent-color);
}

.config__linea {
  font-size: 13px;
  color: var(--p-text-muted-color);
}

.config__ayuda {
  margin: 0 0 12px;
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--p-text-secondary-color);
}

.ficha {
  display: grid;
  grid-template-columns: repeat(2, minmax(220px, 300px));
  gap: 12px;
  margin: 0;
}

.ficha__dato {
  padding: 12px 14px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  background: var(--p-content-background);
}

.ficha__dato dt {
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--p-text-dim-color);
}

.ficha__dato dd {
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--p-text-color);
}

.config__cambio {
  margin-left: auto;
  font-size: 12px;
  color: var(--p-text-muted-color);
}

.config__que {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.config__objeto {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 12px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  background: var(--p-content-background);
  font: inherit;
  font-size: 13px;
  color: var(--p-text-secondary-color);
  cursor: pointer;
}

.config__objeto .pi {
  font-size: 12px;
}

.config__objeto--perfil {
  padding: 2px 4px 2px 12px;
  cursor: default;
}

.config__objeto:disabled {
  opacity: 0.6;
  cursor: default;
}

.config__objeto--activo {
  border-color: var(--p-agent-color);
  background: var(--p-agent-highlight-soft);
  color: var(--p-text-color);
}

.config__objeto--activo .pi {
  color: var(--p-agent-color);
}

.config__perfil {
  min-width: 220px;
  border: 0;
  background: transparent;
  box-shadow: none;
}

.config__solo {
  margin-left: auto;
  font-size: 12px;
  color: var(--p-text-muted-color);
}

.config__pestanas {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  border-bottom: 1px solid var(--p-content-border-color);
}

.config__pestana {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-bottom: -1px;
  padding: 8px 14px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: none;
  font: inherit;
  font-size: 13px;
  color: var(--p-text-muted-color);
  cursor: pointer;
}

.config__como {
  align-self: center;
  margin-left: auto;
}

.config__pestana .pi {
  font-size: 12px;
}

.config__pestana:hover {
  color: var(--p-text-color);
}

.config__pestana--activa {
  border-bottom-color: var(--p-agent-color);
  color: var(--p-text-color);
  font-weight: 500;
}

.config__pestana--activa .pi {
  color: var(--p-agent-color);
}

.config__seccion {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.config__seccion h2 {
  margin: 0;
}

.config__barra {
  position: sticky;
  bottom: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 8px;
  margin: auto -24px 0;
  padding: 10px 24px;
  border-top: 1px solid var(--p-content-border-color);
  background: var(--p-content-background);
}

.config__estado {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-right: auto;
  font-size: 12.5px;
  color: var(--p-text-color);
}

.config__estado .pi {
  font-size: 8px;
  color: var(--status-warn);
}

.config__error {
  margin: 0;
  font-size: 12.5px;
  color: var(--status-bad);
}

.config__lineas {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.config__lineabtn {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 14px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  background: var(--p-content-background);
  font: inherit;
  font-size: 13px;
  color: var(--p-text-color);
  text-align: left;
  cursor: pointer;
}

.config__lineabtn:hover {
  border-color: var(--p-agent-color);
}

.config__lineabtn .pi {
  font-size: 12px;
  color: var(--p-agent-color);
}

.config__flecha {
  margin-left: auto;
  color: var(--p-text-dim-color) !important;
}
</style>
