<script setup>
/** Grey rows that hold a table's or a list's place while it loads, so the page does not jump when it arrives. */
defineProps({
  rows: { type: Number, default: 5 },
  // the width of each column, as CSS grid tracks
  columns: { type: Array, default: () => ['90px', '1fr', '140px', '60px'] },
});
const widths = ['72%', '88%', '64%', '80%', '58%'];
</script>

<template>
  <div class="esqueleto" aria-busy="true" role="status">
    <div v-for="r in rows" :key="r" class="esqueleto__fila" :style="{ gridTemplateColumns: columns.join(' ') }">
      <span v-for="(c, i) in columns" :key="i" class="esqueleto__barra" :style="{ width: i === 1 ? widths[(r - 1) % widths.length] : '100%' }"></span>
    </div>
  </div>
</template>

<style scoped>
.esqueleto {
  border: 1px solid var(--p-content-border-color);
  border-radius: 8px;
  background: var(--p-content-background);
}

.esqueleto__fila {
  display: grid;
  align-items: center;
  gap: 16px;
  padding: 12px 14px;
}

.esqueleto__fila + .esqueleto__fila {
  border-top: 1px solid var(--p-content-border-color);
}

.esqueleto__barra {
  height: 10px;
  border-radius: 5px;
  background: linear-gradient(90deg, var(--p-content-hover-background) 0%, var(--p-content-border-color) 50%, var(--p-content-hover-background) 100%);
  background-size: 200% 100%;
  animation: brillo 1.4s ease-in-out infinite;
}

@keyframes brillo {
  from { background-position: 100% 0; }
  to { background-position: -100% 0; }
}

@media (prefers-reduced-motion: reduce) {
  .esqueleto__barra {
    animation: none;
  }
}
</style>
