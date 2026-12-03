<script setup>
import { useI18n } from 'vue-i18n';

import StageChip from './StageChip.vue';
import { STAGE_ORDER } from './stages.js';

/** What each stage means, in the colours the issues have (see StageChip.vue); each says more on hover. */
const { t } = useI18n();
</script>

<template>
  <ul class="leyenda" :aria-label="t('labels.agents_stage_legend')">
    <li v-for="s in STAGE_ORDER" :key="s" :title="t(`labels.agents_stage_${s}_hint`)">
      <StageChip :stage="s" dot />
    </li>
  </ul>
</template>

<style scoped>
.leyenda {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.leyenda li {
  cursor: help;
}
</style>
