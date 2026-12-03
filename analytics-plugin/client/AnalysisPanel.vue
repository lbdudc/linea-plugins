<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import { notify } from 'src/composables/useNotify'
import { useT } from 'src/composables/useT'
import PanelGhost from 'components/feature-model/PanelGhost.vue'
import { analysisFor, forgetAnalysis, runAnalysis, runMetric, stopAnalysis } from './analysisStore'
import { download, toCsv, toJson } from './exportResults'

// the charts load after the page is up: a ghost holds the place meanwhile
const UVLAnalysis = defineAsyncComponent({ loader: () => import('./UVLAnalysis.vue').then((m) => m.default), loadingComponent: PanelGhost, delay: 0 })

const props = defineProps({
  lineId: { type: String, required: true },
  uvl: { type: String, default: '' },
  uvlInvalid: { type: Boolean, default: false },
  readOnly: { type: Boolean, default: false },
  isFeatureModel: { type: Boolean, default: false },
  loading: { type: Boolean, default: false },
  requestSave: { type: Function, default: null },
  // show a feature in the editor (the diagram opens the way to it and selects it)
  reveal: { type: Function, default: null },
  owners: { type: Object, default: () => ({}) },
  usage: { type: Object, default: () => ({ products: 0, features: {} }) },
})

const t = useT()
const state = analysisFor(props.lineId)
const modelInvalid = computed(() => (props.uvlInvalid ? 'yes' : state.modelInvalid))

const say = (type, message, timeout) => notify({ type, message, position: 'bottom-right', timeout })
const run = () => runAnalysis({ lineId: props.lineId, uvl: props.uvl, say, t })

// the UVL the editor works out each time the model changes is what is analysed
watch(() => props.uvl, (uvl) => { if (uvl) run() }, { immediate: true })
watch(() => state.mode, () => { if (props.uvl) run() })
watch(modelInvalid, (now, before) => {
  if (before === 'yes' && now === 'no') say('positive', t('labels.new_valid_model'), 1500)
})

const onMetricModeChanged = ({ metric, mode }) => runMetric({ lineId: props.lineId, uvl: props.uvl, metric, mode, say, t })

// a feature the analysis names: the editor shows it in its diagram. A panel that is as large as the window covers the diagram, so it goes back to
// being a drawer (its place is where it was left) and the feature is there to be seen.
const onReveal = async (name) => {
  if (!props.reveal) return
  if (big.value) toggleBig()
  await props.reveal(name)
}

// the panel is the person's to arrange: how wide, and whether it is out of the way (kept in the browser)
const KEY = 'linea.analysis.panel'
const kept = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { return {} } })()
const collapsed = ref(kept.collapsed === true)
const width = ref(Number.isFinite(kept.width) ? kept.width : null)
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify({ collapsed: collapsed.value, width: width.value })) } catch { /* the choice lasts until the page is closed */ } }
const toggle = () => { collapsed.value = !collapsed.value; keep(); window.dispatchEvent(new Event('resize')) }
const panel = ref(null)
// the analysis as large as the window, over the editor: for reading the charts and tables
const big = ref(false)
const toggleBig = () => {
  big.value = !big.value
  if (big.value) collapsed.value = false
  nextTick(() => window.dispatchEvent(new Event('resize')))
}
const onKeydown = (event) => { if (event.key === 'Escape' && big.value) toggleBig() }
onMounted(() => window.addEventListener('keydown', onKeydown))
const startResize = (event) => {
  event.preventDefault()
  const grip = event.currentTarget
  grip.setPointerCapture?.(event.pointerId)
  const startX = event.clientX
  const startWidth = panel.value.getBoundingClientRect().width
  const move = (e) => { width.value = Math.round(startWidth + (startX - e.clientX)) }
  const up = () => {
    grip.removeEventListener('pointermove', move)
    grip.removeEventListener('pointerup', up)
    keep()
    window.dispatchEvent(new Event('resize'))
  }
  grip.addEventListener('pointermove', move)
  grip.addEventListener('pointerup', up)
}

const exportMenu = ref(null)
const exportItems = computed(() => [
  { label: t('labels.export_csv'), icon: 'pi pi-file', command: () => download('feature-model-analysis.csv', toCsv(state.flamapyResults), 'text/csv') },
  { label: t('labels.export_json'), icon: 'pi pi-code', command: () => download('feature-model-analysis.json', toJson(state.flamapyResults), 'application/json') },
])
const canExport = computed(() => modelInvalid.value === 'no' && Boolean(state.flamapyResults?.coreFeatures))

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  stopAnalysis(props.lineId)
  forgetAnalysis(props.lineId)
})
</script>

<template>
  <div
    v-if="isFeatureModel"
    ref="panel"
    class="fm-analysis-panel"
    :class="{ 'fm-analysis-panel--collapsed': collapsed, 'fm-analysis-panel--big': big }"
    :style="width && !collapsed && !big ? { width: `${width}px` } : null"
  >
    <div v-if="!collapsed && !big" class="fm-analysis-grip" role="separator" aria-orientation="vertical" :title="$t('labels.analysis_resize')" @pointerdown="startResize" />
    <div class="fm-analysis-bar">
      <span v-if="!collapsed" class="fm-analysis-bar__title">{{ $t('labels.analysis_title') }}</span>
      <template v-if="!collapsed">
        <Button
          text
          size="small"
          icon="pi pi-download"
          :label="$t('labels.export')"
          :disabled="!canExport"
          aria-haspopup="menu"
          name="export-analysis"
          @click="exportMenu.toggle($event)"
        />
        <Menu ref="exportMenu" :model="exportItems" popup />
      </template>
      <Button
        v-if="!collapsed"
        text
        rounded
        size="small"
        :icon="big ? 'pi pi-window-minimize' : 'pi pi-window-maximize'"
        :aria-label="big ? $t('labels.analysis_small') : $t('labels.analysis_big')"
        :aria-pressed="big"
        name="analysis-big"
        @click="toggleBig"
      />
      <Button
        v-if="!big"
        text
        rounded
        size="small"
        :icon="collapsed ? 'pi pi-angle-double-left' : 'pi pi-angle-double-right'"
        :aria-label="collapsed ? $t('labels.analysis_expand') : $t('labels.analysis_collapse')"
        :aria-expanded="!collapsed"
        name="toggle-analysis"
        @click="toggle"
      />
    </div>
    <UVLAnalysis
      v-show="!collapsed"
      class="fm-analysis-body"
      :flamapyResults="state.flamapyResults"
      :mode="state.mode"
      :mode-tabs="state.modeTabs"
      :active-tab="state.activeTab"
      :model-invalid="modelInvalid"
      :unavailable="state.unavailable"
      :read-only="readOnly"
      :file-content="uvl"
      :owners="owners"
      :usage="usage"
      :line-id="lineId"
      :compact="!big"
      :loading="loading || state.metricsLoading"
      :metrics-loading="state.metricsLoading"
      :bdd-loading="state.bddLoading"
      :metric-loading="state.metricLoading"
      @update:mode="state.mode = $event"
      @product-created="requestSave?.()"
      @metric-mode-changed="onMetricModeChanged"
      @reveal="onReveal"
    />
  </div>
</template>

<style scoped lang="scss">
// a drawer beside the editor: as wide as the person drags it (a share of the page until then), or folded to its button
.fm-analysis-panel {
  display: flex;
  flex-direction: column;
  flex: 0 0 auto;
  width: 32%;
  min-width: 22em;
  max-width: 60%;
  min-height: 0;
  position: relative;
  overflow: hidden;
  background: var(--surface-bg);
  border-left: 1px solid var(--p-content-border-color);

  &--collapsed {
    width: auto;
    min-width: 0;
  }
}

.fm-analysis-grip {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 0.5em;
  cursor: col-resize;
  z-index: 2;

  &:hover { background: var(--p-primary-color); opacity: 0.4; }
}

.fm-analysis-bar {
  display: flex;
  align-items: center;
  gap: 0.25em;
  padding: 0.25em 0.5em;
  border-bottom: 1px solid var(--p-content-border-color);

  &__title { flex: 1; font-weight: 600; }
}

.fm-analysis-panel--collapsed .fm-analysis-bar { border-bottom: 0; }

// as large as the window, over the editor
.fm-analysis-panel--big {
  position: fixed;
  inset: 0;
  z-index: 1200;
  width: auto !important;
  min-width: 0;
  max-width: none;
  border: 0;
  background: var(--p-content-background);
}

.fm-analysis-body {
  flex: 1;
  min-height: 0;
}

// below a wide screen the editor and the panel are one over the other
@media (max-width: 1099px) {
  .fm-analysis-panel {
    flex: 1 1 0;
    width: auto !important;
    max-width: none;
    min-width: 0;
    border-left: 0;
    border-top: 1px solid var(--p-content-border-color);

    &--collapsed { flex: 0 0 auto; }
  }
  .fm-analysis-grip { display: none; }
}
</style>
