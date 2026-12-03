<script setup>
import { computed } from 'vue';

import { parsePatch } from './runDetail.js';

/**
 * One file of a merge request as the host gives it (a unified diff): what was removed in red, what was added in green, with the line
 * numbers of before and after.
 */
const props = defineProps({
  patch: { type: String, default: '' },
});

const rows = computed(() => parsePatch(props.patch));
</script>

<template>
  <div class="patch" role="table">
    <div v-for="(row, i) in rows" :key="i" class="fila" :class="`fila--${row.type}`" role="row">
      <template v-if="row.type === 'hunk' || row.type === 'note'">
        <span class="fila__texto fila__texto--meta" role="cell">{{ row.text }}</span>
      </template>
      <template v-else>
        <span class="fila__num" role="cell">{{ row.old ?? '' }}</span>
        <span class="fila__num" role="cell">{{ row.new ?? '' }}</span>
        <span class="fila__marca" aria-hidden="true">{{ row.type === 'add' ? '+' : row.type === 'del' ? '−' : '' }}</span>
        <span class="fila__texto" role="cell">{{ row.text }}</span>
      </template>
    </div>
  </div>
</template>

<style scoped>
.patch {
  min-width: max-content;
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: 12px;
  line-height: 1.55;
}

.fila {
  display: flex;
}

.fila__num {
  flex-shrink: 0;
  width: 44px;
  padding-right: 8px;
  text-align: right;
  color: var(--p-text-dim-color);
  user-select: none;
}

.fila__marca {
  flex-shrink: 0;
  width: 16px;
  text-align: center;
  user-select: none;
}

.fila__texto {
  padding-right: 16px;
  white-space: pre;
  color: var(--p-text-color);
}

.fila__texto--meta {
  padding: 2px 12px;
  color: var(--p-text-muted-color);
}

.fila--hunk {
  background: var(--p-content-hover-background);
}

.fila--add {
  background: color-mix(in srgb, var(--status-ok) 14%, transparent);
}

.fila--add .fila__marca {
  color: var(--status-ok);
}

.fila--del {
  background: color-mix(in srgb, var(--status-bad) 14%, transparent);
}

.fila--del .fila__marca {
  color: var(--status-bad);
}
</style>
