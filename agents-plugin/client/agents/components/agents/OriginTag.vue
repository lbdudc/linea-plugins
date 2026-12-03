<script setup>
import { useI18n } from 'vue-i18n';

/**
 * Where a box of a line's settings comes from: its profile, or the line's own (with a way back to the profile's), or the profile's
 * once saved (with a way to undo that).
 */
defineProps({
  // the line sets it itself
  own: { type: Boolean, default: false },
  // it goes back to the profile's when saved
  pending: { type: Boolean, default: false },
  profile: { type: String, default: '' },
});
const emit = defineEmits(['use-profile', 'undo']);
const { t } = useI18n();
</script>

<template>
  <span class="origen" :class="{ 'origen--propio': own && !pending }">
    <template v-if="pending">
      {{ t('labels.agents_cfg_from_profile_on_save', { profile }) }}
      <button type="button" class="origen__accion" @click="emit('undo')">{{ t('labels.agents_cfg_undo') }}</button>
    </template>
    <template v-else-if="own">
      {{ t('labels.agents_cfg_own') }}
      <button type="button" class="origen__accion" @click="emit('use-profile')">{{ t('labels.agents_cfg_use_profile') }}</button>
    </template>
    <template v-else>
      <i class="pi pi-link" aria-hidden="true"></i>
      {{ t('labels.agents_cfg_from_profile', { profile }) }}
    </template>
  </span>
</template>

<style scoped>
.origen {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  font-size: 11.5px;
  color: var(--p-text-muted-color);
  white-space: nowrap;
}

.origen .pi {
  font-size: 10px;
}

.origen--propio {
  color: var(--p-text-secondary-color);
}

.origen__accion {
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  color: var(--p-agent-color);
  cursor: pointer;
}

.origen__accion:hover {
  text-decoration: underline;
}
</style>
