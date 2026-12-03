<script setup>
import { ref, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import BangoWorkbench from 'components/modules/BangoWorkbench.vue'
import DiagnosticList from 'components/modules/DiagnosticList.vue'
import { MODEL_VIEWS } from 'components/modules/modelViews'
import { modelFile } from './instances.js'

const props = defineProps({
  trial: { type: Object, required: true },
  metamodels: { type: Array, required: true },
  instances: { type: Object, required: true },
  edited: { type: Set, required: true },
  check: { type: Object, default: null },
  checking: { type: Boolean, default: false },
})
const emit = defineEmits(['update', 'reset', 'check'])
const { t } = useI18n({ useScope: 'global' })
const tr = (key, params) => t(`moduleCodeEditor.${key}`, params ?? {})

const workbench = ref(null)
const states = ref({})
const engineTick = ref(0)
const selected = ref(null)
const chosen = ref({})

const models = computed(() => props.metamodels.map((m) => ({ ...m, model: props.instances[m.name] ?? m.seed ?? '' })))
const current = computed(() => models.value.find((m) => m.name === selected.value) ?? models.value[0] ?? null)
const metamodel = computed(() => current.value?.name ?? null)
const offered = computed(() => [
  ...(props.trial.contributed ?? []),
  ...(props.trial.configuration ?? []).map(({ level, metamodel: name, text }) => ({ origin: `level-${level}`, metamodel: name, text })),
])
const offeredMetamodels = computed(() => (props.trial.configuration ?? []).map((c) => c.metamodel))

const MAIN = ['text', 'form']
const brought = computed(() => (engineTick.value >= 0 ? (workbench.value?.views?.(metamodel.value) ?? []) : []))
const mainViews = computed(() => [
  ...MODEL_VIEWS.filter((v) => MAIN.includes(v.id)).map((v) => ({ id: v.id, text: t(`modules.${v.label}`), icon: v.icon })),
  ...brought.value.map((v) => ({ id: v.id, text: v.label, icon: 'pi-objects-column', title: v.error ?? v.description })),
])
const moreViews = computed(() => MODEL_VIEWS.filter((v) => !MAIN.includes(v.id)).map((v) => ({ id: v.id, text: t(`modules.${v.label}`) })))
const view = computed(() => chosen.value[metamodel.value] ?? 'text')
const shownView = computed(() => ([...mainViews.value, ...moreViews.value].some((v) => v.id === view.value) ? view.value : 'text'))
const choose = (id) => { chosen.value = { ...chosen.value, [metamodel.value]: id } }

const localProblems = (name) => (states.value[name]?.problems ?? []).filter((p) => p.severity === 'error' || p.severity === 'warning')
const serverProblems = (m) => (props.check?.diagnostics ?? []).filter((d) => d.file === modelFile(m))
const errorCount = (m) => (states.value[m.name]
  ? localProblems(m.name).filter((p) => p.severity === 'error').length
  : serverProblems(m).filter((d) => d.severity === 'error').length)

const selectors = computed(() => models.value.map((m) => {
  const errors = errorCount(m)
  const known = Boolean(states.value[m.name] || props.check)
  const empty = !String(states.value[m.name]?.text ?? m.model ?? '').trim()
  const status = empty ? 'empty' : !known ? 'unknown' : errors ? 'bad' : 'ok'
  const label = empty ? tr('mm_empty') : !known ? tr('mm_checking') : errors ? tr('mm_errors', { n: errors }) : tr('mm_valid')
  return { ...m, status, label }
}))

const currentProblems = computed(() => (current.value
  ? localProblems(current.value.name).map((p) => ({ severity: p.severity, package: '', message: `${p.startLine + 1}:${p.startColumn + 1} ${p.message}` }))
  : []))
const currentServer = computed(() => (current.value ? serverProblems(current.value).map((d) => ({ ...d, package: '' })) : []))
const otherServer = computed(() => {
  const files = new Set(models.value.map(modelFile))
  return (props.check?.diagnostics ?? []).filter((d) => d.severity === 'error' && !files.has(d.file))
})

const onStates = (list) => {
  states.value = Object.fromEntries(list.map((s) => [s.metamodel, s]))
  engineTick.value++
  for (const m of models.value) {
    const text = states.value[m.name]?.text
    if (typeof text === 'string' && text !== m.model) emit('update', m.name, text)
  }
}

const setText = (name, text) => workbench.value?.setText(name, text)
defineExpose({ setText })
</script>

<template>
  <div class="mm" name="mce-models">
    <p v-if="!models.length" class="mm__hint">{{ tr('no_metamodels') }}</p>
    <template v-else>
      <div class="mm__selectors" role="tablist">
        <button
          v-for="m in selectors"
          :key="m.name"
          type="button"
          role="tab"
          class="mm__selector"
          :class="{ 'mm__selector--on': metamodel === m.name }"
          :aria-selected="metamodel === m.name"
          :name="`mce-instance-${m.name}`"
          @click="selected = m.name"
        >
          <span class="mm__dot" :class="`mm__dot--${m.status}`" aria-hidden="true" />
          <span class="mm__name">{{ m.name }}<span v-if="edited.has(m.name)" class="mm__edited" :title="tr('edited')">●</span></span>
          <span class="mm__status">{{ m.label }}</span>
          <code class="mm__key">.{{ m.extension }}</code>
        </button>
      </div>

      <div class="mm__bar">
        <div class="mm__views" role="tablist">
          <button
            v-for="v in mainViews"
            :key="v.id"
            type="button"
            role="tab"
            class="mm__view"
            :class="{ 'mm__view--on': shownView === v.id }"
            :aria-selected="shownView === v.id"
            :title="v.title"
            :name="`mce-model-view-${v.id}`"
            @click="choose(v.id)"
          ><i class="pi" :class="v.icon" aria-hidden="true" /> {{ v.text }}</button>
        </div>
        <select
          class="mm__more"
          :class="{ 'mm__more--on': moreViews.some((v) => v.id === shownView) }"
          :aria-label="tr('mm_more_views')"
          :value="moreViews.some((v) => v.id === shownView) ? shownView : ''"
          @change="$event.target.value && choose($event.target.value)"
        >
          <option value="" disabled>{{ tr('mm_more_views') }}</option>
          <option v-for="v in moreViews" :key="v.id" :value="v.id">{{ v.text }}</option>
        </select>
        <span v-if="current" class="mm__file">.linea/models/{{ current.name }}.{{ current.extension }}</span>
        <Button :icon="checking ? 'pi pi-spin pi-spinner' : 'pi pi-check-circle'" :label="tr('mm_check')" text size="small" :disabled="checking" :title="tr('mm_check_title')" name="mce-models-check" @click="emit('check')" />
        <Button icon="pi pi-undo" :label="tr('reset')" text size="small" :disabled="!current || !edited.has(current.name)" name="mce-model-reset" @click="emit('reset', current.name)" />
      </div>

      <p v-if="current && current.requires?.length" class="mm__hint">{{ tr('mm_needs', { list: current.requires.join(', ') }) }}</p>

      <BangoWorkbench
        ref="workbench"
        class="mm__workbench"
        :bundle="trial.bundle ?? {}"
        :metamodels="models"
        :offered="offered"
        :offered-metamodels="offeredMetamodels"
        :metamodel="metamodel"
        :view="shownView"
        @states="onStates"
      />

      <div class="mm__problems">
        <DiagnosticList :diagnostics="currentProblems" :empty-label="current && states[current.name] ? tr('mm_ok') : null" />
        <template v-if="currentServer.length || otherServer.length">
          <h4 class="mm__sub">{{ tr('mm_server_check') }}</h4>
          <DiagnosticList :diagnostics="[...currentServer, ...otherServer]" />
        </template>
        <p v-else-if="check && check.ok" class="mm__ok"><i class="pi pi-check-circle" aria-hidden="true" /> {{ tr('mm_server_ok') }}</p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.mm { display: flex; flex-direction: column; gap: 8px; min-width: 0; min-height: 0; height: 100%; }
.mm__selectors { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; scrollbar-width: thin; flex: none; }
.mm__selector { flex: none; display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 11px; border: 1px solid var(--p-content-border-color); border-radius: 6px; background: var(--p-content-background); cursor: pointer; font: inherit; color: var(--p-text-color); }
.mm__selector--on { border-color: var(--p-primary-color); background: var(--p-highlight-background); }
.mm__dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: var(--p-text-muted-color); }
.mm__dot--ok { background: var(--status-ok, #16a34a); }
.mm__dot--bad { background: var(--status-bad, #dc2626); }
.mm__dot--empty { background: var(--status-warn, #b26a00); }
.mm__name { font-size: 13px; font-weight: 500; white-space: nowrap; }
.mm__edited { margin-left: 4px; color: var(--p-primary-color); font-size: 10px; }
.mm__status, .mm__key { font-size: 11px; color: var(--p-text-muted-color); white-space: nowrap; }
.mm__bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; flex: none; }
.mm__views { display: flex; gap: 2px; border: 1px solid var(--p-content-border-color); border-radius: 8px; padding: 2px; }
.mm__view { display: inline-flex; align-items: center; gap: 6px; background: none; border: 0; border-radius: 6px; padding: 4px 10px; font: inherit; font-size: 13px; color: var(--p-text-muted-color); cursor: pointer; }
.mm__view:hover { color: var(--p-text-color); }
.mm__view--on { background: var(--p-content-hover-background); color: var(--p-text-color); }
.mm__more { background: none; border: 1px solid var(--p-content-border-color); border-radius: 8px; padding: 4px 8px; font: inherit; font-size: 13px; color: var(--p-text-muted-color); cursor: pointer; }
.mm__more--on { background: var(--p-content-hover-background); color: var(--p-text-color); }
.mm__file { margin-left: auto; font-size: 12px; color: var(--p-text-muted-color); font-family: var(--font-mono, monospace); }
.mm__hint { margin: 0; font-size: 12px; color: var(--p-text-muted-color); }
.mm__workbench { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
.mm__workbench :deep(.workbench__host) { flex: 1 1 auto; height: auto; min-height: 280px; }
.mm__problems { flex: none; max-height: 22vh; overflow: auto; }
.mm__sub { margin: 6px 0 2px; font-size: 12px; font-weight: 600; color: var(--p-text-muted-color); text-transform: uppercase; letter-spacing: 0.04em; }
.mm__ok { margin: 4px 0 0; font-size: 12px; color: var(--status-ok, #16a34a); }
</style>
