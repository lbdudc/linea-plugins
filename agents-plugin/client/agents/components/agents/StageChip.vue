<script setup>
import { useI18n } from 'vue-i18n';

/**
 * Where an issue stands in the agents' flow, as a chip. Every page shows a stage with this one, so a stage has the same colour
 * everywhere: waiting for a person stands out (amber), an agent's own stages are the agents' colour, a merge request open and done are
 * green, and closed or no agent fade.
 */
defineProps({
  stage: { type: String, required: true },
  // with its dot only, for a legend or a tight row
  dot: { type: Boolean, default: false },
});
const { t } = useI18n();
</script>

<template>
  <span class="etapa" :class="[`etapa--${stage}`, { 'etapa--punto': dot }]">
    <span class="etapa__punto" aria-hidden="true"></span>
    <span>{{ t(`labels.agents_stage_${stage}`) }}</span>
  </span>
</template>

<style scoped>
.etapa {
  --etapa-fg: var(--p-text-secondary-color);
  --etapa-bg: var(--p-content-hover-background);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 9px 2px 7px;
  border-radius: 999px;
  background: var(--etapa-bg);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.5;
  color: var(--etapa-fg);
  white-space: nowrap;
}

.etapa__punto {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.etapa--waiting {
  --etapa-fg: var(--status-warn);
  --etapa-bg: var(--status-warn-soft);
  font-weight: 600;
}

.etapa--queued {
  --etapa-fg: var(--p-agent-color);
  --etapa-bg: transparent;
  box-shadow: inset 0 0 0 1px var(--p-agent-highlight-soft);
}

.etapa--working {
  --etapa-fg: var(--p-agent-color);
  --etapa-bg: var(--p-agent-highlight-soft);
}

.etapa--review {
  --etapa-fg: var(--status-ok);
  --etapa-bg: var(--status-ok-soft);
}

.etapa--done {
  --etapa-fg: var(--status-ok);
  --etapa-bg: transparent;
}

.etapa--closed,
.etapa--none {
  --etapa-fg: var(--p-text-dim-color);
  --etapa-bg: transparent;
}

.etapa--punto {
  padding: 0;
  background: none;
  box-shadow: none;
  font-weight: 500;
  color: var(--p-text-secondary-color);
}

.etapa--punto .etapa__punto {
  width: 8px;
  height: 8px;
  background: var(--etapa-fg);
}
</style>
