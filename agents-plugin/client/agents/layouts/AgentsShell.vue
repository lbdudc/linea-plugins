<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';

import Select from 'primevue/select';

import { wsConnected } from '../boot/ws.js';
import { scope } from '../stores/scope.js';
import agentApi from '../api/agentApi.js';
import { AGENTS } from '../agentsCatalog.js';
import ToastHost from '../components/agents/ToastHost.vue';

/**
 * The frame of the Agents pages: the line they look at, and the four agents in the side menu.
 */
const route = useRoute();
const { t } = useI18n();

const esInicio = computed(() => route.name === 'agentes');
const esConfig = computed(() => route.name === 'agentes-config');
const esAgente = (id) => route.name === 'agente' && route.params.agent === id;

const lineas = ref([]);
const lineasCargadas = ref(false);
async function cargarLineas() {
  try {
    lineas.value = await agentApi.listLines();
  } catch {
    lineas.value = [];
  } finally {
    lineasCargadas.value = true;
  }
}

const opcionesAmbito = computed(() => {
  const opciones = [{ label: t('labels.scope_all_lines'), value: null }];
  for (const l of lineas.value) {
    opciones.push({ label: l.name, value: l.id });
  }
  // a line the list does not bring (no access any more, or deleted) stays selectable, so the choice is not lost without a word; only
  // once the list has answered, or the selector would show the raw id
  if (lineasCargadas.value && scope.lineId && !opciones.some((o) => o.value === scope.lineId)) {
    opciones.push({ label: scope.lineId, value: scope.lineId });
  }
  return opciones;
});
const lineIdSeleccionado = computed({
  get: () => scope.lineId,
  set: (value) => scope.setScope({ lineId: value, productId: null }),
});

const CLAVE_COLAPSADO = 'linea-agents:lateral-colapsado';

function leerColapsadoGuardado() {
  try {
    return window.localStorage.getItem(CLAVE_COLAPSADO) === '1';
  } catch {
    return false;
  }
}

const colapsado = ref(leerColapsadoGuardado());

watch(colapsado, (valor) => {
  try {
    window.localStorage.setItem(CLAVE_COLAPSADO, valor ? '1' : '0');
  } catch {
    // a browser that keeps nothing: the menu opens as it was each time
  }
});

onMounted(cargarLineas);
</script>

<template>
  <div class="agents-shell">
    <header class="agents-shell__barra" :aria-label="t('labels.layout_topbar_aria')">
      <div class="marca">
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="stroke: var(--p-agent-color)" aria-hidden="true">
          <circle cx="12" cy="13" r="7"></circle>
          <path d="M12 6V3"></path>
          <path d="M9 13h.01"></path>
          <path d="M15 13h.01"></path>
        </svg>
        <span class="marca__nombre ident">{{ t('labels.agents_home_title') }}</span>
      </div>
      <div class="separador" aria-hidden="true"></div>
      <div class="ambito">
        <span class="ambito__rotulo rotulo">{{ t('labels.ops_col_scope') }}</span>
        <Select
          v-model="lineIdSeleccionado"
          :options="opcionesAmbito"
          option-label="label"
          option-value="value"
          :placeholder="t('labels.scope_all_lines')"
          class="ambito__select"
          :aria-label="t('labels.scope_select_aria')"
        />
      </div>
      <div class="agents-shell__fin">
        <div class="estado-conexion" :class="{ 'estado-conexion--activo': wsConnected }" role="status">
          <span class="estado-conexion__punto" aria-hidden="true"></span>
          <span>{{ wsConnected ? t('labels.ws_connected') : t('labels.ws_disconnected') }}</span>
        </div>
      </div>
    </header>

    <div class="agents-shell__cuerpo">
      <nav class="lateral" :class="{ 'lateral--colapsado': colapsado }" :aria-label="t('labels.layout_sections_aria')">
        <div class="lateral__colapsar">
          <button
            type="button"
            class="lateral__boton-colapsar"
            :aria-label="colapsado ? t('labels.expand_sidebar') : t('labels.collapse_sidebar')"
            :aria-expanded="!colapsado"
            @click="colapsado = !colapsado"
          >
            <i class="pi pi-chevron-left" :style="{ transform: colapsado ? 'rotate(180deg)' : 'none' }" aria-hidden="true"></i>
          </button>
        </div>
        <div class="lateral__grupo">
          <RouterLink :to="{ name: 'agentes' }" class="lateral__item" :class="{ 'lateral__item--activo': esInicio }" :title="colapsado ? t('labels.agents_overview') : null">
            <i class="pi pi-th-large lateral__icono" aria-hidden="true"></i>
            <span v-if="!colapsado" class="lateral__texto">{{ t('labels.agents_overview') }}</span>
          </RouterLink>
        </div>
        <p v-if="!colapsado" class="lateral__rotulo rotulo">{{ t('labels.agents_the_four') }}</p>
        <div class="lateral__grupo">
          <RouterLink
            v-for="a in AGENTS"
            :key="a.id"
            :to="{ name: 'agente', params: { agent: a.id } }"
            class="lateral__item"
            :class="{ 'lateral__item--activo': esAgente(a.id) }"
            :title="colapsado ? t(`labels.agent_${a.key}_name`) : null"
          >
            <i :class="a.icon" class="lateral__icono" aria-hidden="true"></i>
            <span v-if="!colapsado" class="lateral__texto">{{ t(`labels.agent_${a.key}_name`) }}</span>
          </RouterLink>
        </div>
        <div class="lateral__grupo lateral__grupo--fin">
          <RouterLink :to="{ name: 'agentes-config' }" class="lateral__item" :class="{ 'lateral__item--activo': esConfig }" :title="colapsado ? t('labels.agents_config_title') : null">
            <i class="pi pi-sliders-h lateral__icono" aria-hidden="true"></i>
            <span v-if="!colapsado" class="lateral__texto">{{ t('labels.agents_config_title') }}</span>
          </RouterLink>
        </div>
      </nav>

      <main class="contenido">
        <router-view />
      </main>
    </div>

    <ToastHost />
  </div>
</template>

<style scoped>
.agents-shell {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--p-surface-ground);
}

.agents-shell__cuerpo {
  flex-grow: 1;
  display: flex;
  min-height: 0;
}

.agents-shell__barra {
  display: flex;
  align-items: center;
  gap: 14px;
  height: 52px;
  flex-shrink: 0;
  padding: 0 18px;
  background: var(--p-content-background);
  border-bottom: 1px solid var(--p-content-border-color);
}

.agents-shell__fin {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-left: auto;
}

.marca {
  display: flex;
  align-items: center;
  gap: 9px;
}

.marca__nombre {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--p-text-color);
}

.separador {
  width: 1px;
  height: 20px;
  background: var(--p-content-border-color);
}

.ambito {
  display: flex;
  align-items: center;
  gap: 9px;
}

.ambito__rotulo {
  white-space: nowrap;
}

.ambito__select {
  min-width: 220px;
  height: 30px;
}

.ambito__select :deep(.p-select-label) {
  font-size: 13px;
  padding-top: 5px;
  padding-bottom: 5px;
}

.ambito__select :deep(.p-select-option-selected) {
  background: var(--p-agent-highlight) !important;
  color: var(--p-text-color) !important;
}

.estado-conexion {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--p-text-muted-color);
  white-space: nowrap;
}

.estado-conexion__punto {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--status-bad-solid);
}

.estado-conexion--activo .estado-conexion__punto {
  background: var(--status-ok-solid);
}

.lateral {
  width: 260px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--p-content-background);
  border-right: 1px solid var(--p-content-border-color);
  overflow-y: auto;
}

.lateral--colapsado {
  width: 64px;
}

.lateral__colapsar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding: 10px 12px 4px;
}

.lateral--colapsado .lateral__colapsar {
  justify-content: center;
}

.lateral__boton-colapsar {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  background: none;
  border: none;
  cursor: pointer;
}

.lateral__boton-colapsar .pi {
  font-size: 11px;
  color: var(--p-text-faint-color);
}

.lateral__rotulo {
  padding: 20px 12px 8px 22px;
}

.lateral__rotulo:first-of-type {
  padding-top: 4px;
}

.lateral__grupo {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 0 8px;
}

.lateral__grupo--fin {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--p-content-border-color);
}

.lateral__item {
  display: flex;
  align-items: center;
  gap: 11px;
  height: 34px;
  padding: 0 12px;
  border-radius: 5px;
  font-size: 13px;
  color: var(--p-text-secondary-color);
  text-decoration: none;
  cursor: pointer;
}

.lateral--colapsado .lateral__item {
  justify-content: center;
  padding: 0;
}

.lateral__item:hover {
  background: var(--hover-veil);
}

.lateral__item--activo {
  background: var(--p-agent-highlight);
  color: var(--p-text-color);
  font-weight: 500;
}

.lateral__item--activo:hover {
  background: var(--p-agent-highlight);
}

.lateral__icono {
  flex-shrink: 0;
  width: 16px;
  font-size: 13px;
  text-align: center;
  color: var(--p-text-dim-color);
}

.lateral__item--activo .lateral__icono {
  color: var(--p-agent-color);
}


.lateral__texto {
  flex-grow: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lateral__relleno {
  flex-grow: 1;
}

.lateral__pie {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 8px;
  border-top: 1px solid var(--p-content-hover-background);
}

.contenido {
  flex-grow: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
}
</style>
