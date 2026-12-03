<script setup>
import { useI18n } from 'vue-i18n';

import { AGENTS } from '../../agentsCatalog.js';

/**
 * The four agents as the loop they make between the line (the SPL) and its products: the Harvester brings a product's change to the
 * line, the Product updater takes the line's to the products, and each evolver improves one of them on its own. Each arrow opens its
 * agent, says how many of its issues wait for a person, and lights up with the agent's card beside it (`highlight`, `hover`).
 */
defineProps({
  // the agent lit up (its card is pointed at)
  highlight: { type: String, default: null },
  // agent id -> issues of it waiting for a person
  waiting: { type: Object, default: () => ({}) },
});
const emit = defineEmits(['open', 'hover']);
const { t } = useI18n();

// where each agent's arrow and name go in the drawing
const DIBUJO = {
  // (its name is above its arrow: the count goes above the name)
  'product-updater': { d: 'M262 104 C322 40, 398 40, 458 104', x: 360, y: 44, anchor: 'middle', below: -16 },
  harvester: { d: 'M458 156 C398 220, 322 220, 262 156', x: 360, y: 228, anchor: 'middle' },
  'spl-evolver': { d: 'M172 112 C104 72, 104 188, 172 148', x: 106, y: 134, anchor: 'end' },
  'product-evolver': { d: 'M548 112 C616 72, 616 188, 548 148', x: 614, y: 134, anchor: 'start' },
};
const flechas = AGENTS.map((a) => ({ below: 16, ...a, ...DIBUJO[a.id] }));
</script>

<template>
  <svg class="lazo" viewBox="0 0 720 250" role="group" :aria-label="t('labels.agents_loop_aria')">
    <defs>
      <marker id="lazo-punta" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M0 0 L10 5 L0 10 z" fill="currentColor" />
      </marker>
    </defs>

    <g
      v-for="f in flechas"
      :key="f.id"
      class="flecha"
      :class="{ 'flecha--viva': highlight === f.id }"
      role="link"
      tabindex="0"
      :aria-label="t(`labels.agent_${f.key}_name`)"
      @click="emit('open', f.id)"
      @keydown.enter="emit('open', f.id)"
      @mouseenter="emit('hover', f.id)"
      @mouseleave="emit('hover', null)"
      @focus="emit('hover', f.id)"
      @blur="emit('hover', null)"
    >
      <path :d="f.d" class="flecha__traza" marker-end="url(#lazo-punta)" />
      <!-- wider and invisible: what the pointer hits -->
      <path :d="f.d" class="flecha__zona" />
      <text :x="f.x" :y="f.y" :text-anchor="f.anchor" class="flecha__nombre">
        {{ t(`labels.agent_${f.key}_name`) }}<tspan v-if="waiting[f.id]" class="flecha__espera" :x="f.x" :dy="f.below">{{ t('labels.agents_loop_waiting', { n: waiting[f.id] }) }}</tspan>
      </text>
    </g>

    <g class="nodo">
      <rect x="172" y="102" width="116" height="56" rx="10" />
      <text x="230" y="127" text-anchor="middle" class="nodo__nombre">SPL</text>
      <text x="230" y="145" text-anchor="middle" class="nodo__sub">{{ t('labels.agents_node_line') }}</text>
    </g>
    <g class="nodo">
      <rect x="432" y="102" width="116" height="56" rx="10" />
      <text x="490" y="127" text-anchor="middle" class="nodo__nombre">{{ t('labels.agents_node_product') }}</text>
      <text x="490" y="145" text-anchor="middle" class="nodo__sub">{{ t('labels.agents_node_products') }}</text>
    </g>
  </svg>
</template>

<style scoped>
.lazo {
  display: block;
  width: 100%;
  max-width: 720px;
  height: auto;
  margin: 0 auto;
  overflow: visible;
}

.nodo rect {
  fill: var(--p-content-background);
  stroke: var(--p-content-border-color);
  stroke-width: 1.5;
}

.nodo__nombre {
  font-size: 15px;
  font-weight: 600;
  fill: var(--p-text-color);
}

.nodo__sub {
  font-size: 11px;
  fill: var(--p-text-muted-color);
}

.flecha {
  color: var(--p-agent-color);
  cursor: pointer;
  outline: none;
}

.flecha__traza {
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
}

.flecha__zona {
  fill: none;
  stroke: transparent;
  stroke-width: 18;
}

.flecha__nombre {
  font-size: 13px;
  font-weight: 600;
  fill: currentColor;
}

.flecha__espera {
  font-size: 11.5px;
  font-weight: 600;
  fill: var(--status-warn);
}

.flecha:hover .flecha__traza,
.flecha:focus-visible .flecha__traza,
.flecha--viva .flecha__traza {
  stroke-width: 3;
}

.flecha:hover .flecha__nombre,
.flecha:focus-visible .flecha__nombre,
.flecha--viva .flecha__nombre {
  text-decoration: underline;
}
</style>
