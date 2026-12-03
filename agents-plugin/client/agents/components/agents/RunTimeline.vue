<script setup>
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import { durationLabel, fullDateTime } from '../activity/format.js';
import { runHistory } from './runDetail.js';

/**
 * What happened in a run, oldest first: when and why it started, each step with what it found, and how it ended.
 */
const props = defineProps({
  run: { type: Object, required: true },
});

const { t, te } = useI18n();

const ESTADO_PASO = {
  done: { icono: 'pi pi-check', color: 'var(--status-ok)' },
  failed: { icono: 'pi pi-times', color: 'var(--status-bad)' },
  running: { icono: 'pi pi-spin pi-spinner', color: 'var(--p-agent-color)' },
  skipped: { icono: 'pi pi-minus', color: 'var(--p-text-dim-color)' },
  pending: { icono: 'pi pi-circle', color: 'var(--p-text-dim-color)' },
};
const FIN = {
  done: { icono: 'pi pi-flag', color: 'var(--status-ok)' },
  failed: { icono: 'pi pi-exclamation-triangle', color: 'var(--status-bad)' },
  cancelled: { icono: 'pi pi-ban', color: 'var(--p-text-muted-color)' },
  superseded: { icono: 'pi pi-link', color: 'var(--p-text-muted-color)' },
};

const traducir = (clave, fallback) => (te(clave) ? t(clave) : fallback);
const hora = (iso) => (iso ? new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '');

function vista(item) {
  if (item.kind === 'created') {
    return { icono: 'pi pi-play', color: 'var(--p-agent-color)', titulo: t('labels.agents_history_created', { trigger: traducir(`labels.agents_trigger_${item.trigger}`, item.trigger) }) };
  }
  if (item.kind === 'ended') {
    return { ...(FIN[item.status] ?? FIN.done), titulo: traducir(`labels.status_${item.status}`, item.status), texto: item.error, error: !!item.error };
  }
  const e = ESTADO_PASO[item.status] ?? ESTADO_PASO.pending;
  return { ...e, titulo: traducir(`labels.agents_step_${item.title.toLowerCase().replace(/ /g, '_')}`, item.title), texto: item.error || item.text, error: !!item.error, duracion: durationLabel(item.durationMs) };
}

const items = computed(() => runHistory(props.run).map((item) => ({ item, v: vista(item) })));
</script>

<template>
  <ol class="rtl">
    <li v-for="({ item, v }, i) in items" :key="i" class="evento">
      <span class="evento__hora" :title="fullDateTime(item.at)">{{ hora(item.at) }}</span>
      <span class="evento__marca" :style="{ color: v.color }"><i :class="v.icono" aria-hidden="true"></i></span>
      <div class="evento__cuerpo">
        <div class="evento__titulo">
          {{ v.titulo }}
          <span v-if="v.duracion" class="evento__duracion">{{ v.duracion }}</span>
        </div>
        <p v-if="v.texto" class="evento__texto" :class="{ 'evento__texto--error': v.error }">{{ v.texto }}</p>
      </div>
    </li>
  </ol>
</template>

<style scoped>
.rtl {
  margin: 0;
  padding: 0;
  list-style: none;
}

.evento {
  position: relative;
  display: grid;
  grid-template-columns: 44px 20px minmax(0, 1fr);
  gap: 0 10px;
  padding: 6px 0;
}

/* the line that joins the events */
.evento::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 63px;
  width: 1px;
  background: var(--p-content-border-color);
}

.evento__hora {
  padding-top: 2px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: var(--p-text-dim-color);
}

.evento__marca {
  position: relative;
  display: flex;
  justify-content: center;
  height: 18px;
  padding-top: 2px;
  background: var(--p-overlay-modal-background, var(--p-content-background));
  font-size: 12px;
  line-height: 1;
}

.evento__titulo {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--p-text-color);
}

.evento__duracion {
  margin-left: 6px;
  font-size: 11px;
  font-weight: 400;
  color: var(--p-text-dim-color);
}

.evento__texto {
  margin: 2px 0 0;
  font-size: 12px;
  line-height: 1.45;
  white-space: pre-wrap;
  color: var(--p-text-secondary-color);
}

.evento__texto--error {
  color: var(--status-bad);
}
</style>
