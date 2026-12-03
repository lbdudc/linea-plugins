<script setup>
import Popover from 'primevue/popover';
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';

/**
 * "How it works": a small button that opens what a page explains (what an agent does, what the agents are for) in a popover, so the
 * page itself shows only the work. The explanation is the default slot.
 */
defineProps({
  // what the button says (default: "How it works"), for one that explains a part of a page only
  label: { type: String, default: null },
});
const { t } = useI18n();
const popover = ref(null);
const open = ref(false);
</script>

<template>
  <button type="button" class="ayuda" :aria-expanded="open" @click="popover.toggle($event)">
    <i class="pi pi-question-circle" aria-hidden="true"></i> {{ label ?? t('labels.agents_how_it_works') }}
  </button>
  <Popover ref="popover" @show="open = true" @hide="open = false">
    <div class="ayuda__cuerpo"><slot /></div>
  </Popover>
</template>

<style scoped>
.ayuda {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 999px;
  background: transparent;
  font: inherit;
  font-size: 12px;
  color: var(--p-text-secondary-color);
  cursor: pointer;
}

.ayuda:hover,
.ayuda:focus-visible,
.ayuda[aria-expanded='true'] {
  border-color: var(--p-agent-color);
  color: var(--p-agent-color);
  outline: none;
}

.ayuda__cuerpo {
  max-width: 640px;
}
</style>
