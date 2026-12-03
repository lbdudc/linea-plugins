<script setup>
import { ref, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import BangoWorkbench from 'components/modules/BangoWorkbench.vue'
import DiagnosticList from 'components/modules/DiagnosticList.vue'
import { MODEL_VIEWS } from 'components/modules/modelViews'
import { editableMetamodels, modelFile } from './models.js'

const props = defineProps({
  trial: { type: Object, required: true },
  edits: { type: Object, required: true },
  selected: { type: String, default: '' },
  check: { type: Object, default: null },
  checking: { type: Boolean, default: false },
})
const emit = defineEmits(['update:edits', 'update:selected', 'check'])
const { t } = useI18n()

const workbench = ref(null)
const states = ref({})
const engineTick = ref(0)
const chosen = ref({})
const showOffered = ref(false)

const metamodels = computed(() => editableMetamodels(props.trial.metamodels).map((m) => ({ ...m, model: props.edits[m.name] ?? props.trial.models?.[m.name] ?? '' })))
const current = computed(() => metamodels.value.find((m) => m.name === props.selected) ?? metamodels.value[0] ?? null)
const metamodel = computed(() => current.value?.name ?? null)
const offered = computed(() => [
  ...(props.trial.offered ?? []),
  ...(props.trial.configuration ?? []).map(({ level, metamodel: name, text }) => ({ origin: `level-${level}`, metamodel: name, text })),
])
const offeredFor = computed(() => offered.value.filter((o) => o.metamodel === metamodel.value))

const brought = computed(() => (engineTick.value >= 0 ? (workbench.value?.views?.(metamodel.value) ?? []) : []))
const MAIN = ['text', 'form']
const allViews = computed(() => [
  ...brought.value.map((v) => ({ id: v.id, text: v.label, icon: 'pi-objects-column', title: v.error ?? v.description })),
  ...MODEL_VIEWS.filter((v) => MAIN.includes(v.id)).map((v) => ({ id: v.id, text: t(`modules.${v.label}`), icon: v.icon })),
])
const moreViews = computed(() => MODEL_VIEWS.filter((v) => !MAIN.includes(v.id)).map((v) => ({ id: v.id, text: t(`modules.${v.label}`) })))
const view = computed(() => chosen.value[metamodel.value] ?? 'text')
const shownView = computed(() => ([...allViews.value, ...moreViews.value].some((v) => v.id === view.value) ? view.value : 'text'))
const choose = (id) => { chosen.value = { ...chosen.value, [metamodel.value]: id } }

const localErrors = (m) => (states.value[m.name]?.problems ?? []).filter((p) => p.severity === 'error').length
const serverErrors = (m) => (props.check?.diagnostics ?? []).filter((d) => d.severity === 'error' && d.file === modelFile(m)).length
const isEdited = (m) => typeof props.edits[m.name] === 'string' && props.edits[m.name] !== props.trial.models?.[m.name]
const selectors = computed(() => metamodels.value.map((m) => {
  const text = states.value[m.name]?.text ?? m.model
  const errors = states.value[m.name] ? localErrors(m) : serverErrors(m)
  let status = 'unknown'
  let label = t('splCodeEditor.tm_checking')
  if (!String(text ?? '').trim()) { status = 'empty'; label = t('splCodeEditor.tm_empty') } else if (states.value[m.name] || props.check) {
    status = errors ? 'bad' : 'ok'
    label = errors ? t('splCodeEditor.tm_errors', { n: errors }) : t('splCodeEditor.tm_valid')
  }
  return { ...m, status, label, edited: isEdited(m) }
}))

const currentProblems = computed(() => (current.value
  ? (states.value[current.value.name]?.problems ?? [])
    .filter((p) => p.severity === 'error' || p.severity === 'warning')
    .map((p) => ({ severity: p.severity, package: '', message: `${p.startLine + 1}:${p.startColumn + 1} ${p.message}` }))
  : []))
const modelFiles = computed(() => new Set(metamodels.value.map(modelFile)))
const serverProblems = computed(() => (props.check?.diagnostics ?? []).filter((d) => d.severity === 'error' && !modelFiles.value.has(d.file)))

const onStates = (list) => {
  states.value = Object.fromEntries(list.map((s) => [s.metamodel, s]))
  engineTick.value++
  let next = null
  for (const m of metamodels.value) {
    const text = states.value[m.name]?.text
    if (typeof text !== 'string' || text === (props.edits[m.name] ?? props.trial.models?.[m.name])) continue
    next ??= { ...props.edits }
    next[m.name] = text
  }
  if (next) emit('update:edits', next)
}

const resetModel = async () => {
  const m = current.value
  if (!m) return
  const next = { ...props.edits }
  delete next[m.name]
  emit('update:edits', next)
  await workbench.value?.setText(m.name, props.trial.models?.[m.name] ?? '')
}
const resetAll = async () => {
  const names = Object.keys(props.edits)
  emit('update:edits', {})
  for (const name of names) await workbench.value?.setText(name, props.trial.models?.[name] ?? '')
}
const editedCount = computed(() => selectors.value.filter((m) => m.edited).length)
</script>

<template>
  <div class="tm" data-test="trial-models">
    <div class="tm__selectors" role="tablist">
      <button
        v-for="m in selectors"
        :key="m.name"
        type="button"
        role="tab"
        class="tm__selector"
        :class="{ 'tm__selector--active': metamodel === m.name }"
        :aria-selected="metamodel === m.name"
        :title="m.description || m.name"
        data-test="model-selector"
        @click="emit('update:selected', m.name)"
      >
        <span class="tm__dot" :class="`tm__dot--${m.status}`" />
        <span class="tm__name">{{ m.name }}<span v-if="m.edited" class="tm__edited">●</span></span>
        <span class="tm__status">{{ m.label }}</span>
        <span class="tm__key">{{ m.extension }}</span>
      </button>
    </div>

    <div class="tm__bar">
      <div class="tm__views" role="tablist" :aria-label="$t('splCodeEditor.tm_views')">
        <button
          v-for="v in allViews"
          :key="v.id"
          type="button"
          role="tab"
          class="tm__view"
          :class="{ 'tm__view--active': shownView === v.id }"
          :aria-selected="shownView === v.id"
          :title="v.title"
          :data-test="`model-view-${v.id}`"
          @click="choose(v.id)"
        >
          <i class="pi" :class="v.icon" aria-hidden="true" /> {{ v.text }}
        </button>
      </div>
      <select
        class="tm__more"
        :class="{ 'tm__more--active': moreViews.some((v) => v.id === shownView) }"
        :aria-label="$t('splCodeEditor.tm_views_more')"
        :value="moreViews.some((v) => v.id === shownView) ? shownView : ''"
        @change="$event.target.value && choose($event.target.value)"
      >
        <option value="" disabled>{{ $t('splCodeEditor.tm_views_more') }}</option>
        <option v-for="v in moreViews" :key="v.id" :value="v.id">{{ v.text }}</option>
      </select>
      <span v-if="current" class="tm__file">.linea/models/{{ current.name }}.{{ current.extension }}</span>
      <Button v-if="offeredFor.length" text size="small" icon="pi pi-lock" :label="$t('splCodeEditor.tm_offered_n', { n: offeredFor.length })" :class="{ 'tm__toggle--on': showOffered }" @click="showOffered = !showOffered" />
      <Button :icon="checking ? 'pi pi-spin pi-spinner' : 'pi pi-check-circle'" :label="$t('splCodeEditor.models_check')" text size="small" :disabled="checking" :title="$t('splCodeEditor.models_check_title')" data-test="models-check" @click="emit('check')" />
      <Button icon="pi pi-undo" :label="$t('splCodeEditor.models_reset')" text size="small" :disabled="!current || !isEdited(current)" data-test="model-reset" @click="resetModel" />
    </div>

    <p v-if="current && current.requires?.length" class="tm__needs">{{ $t('splCodeEditor.tm_also_needs') }} {{ current.requires.join(', ') }}</p>

    <div class="tm__main" :class="{ 'tm__main--offered': showOffered && offeredFor.length }">
      <BangoWorkbench
        ref="workbench"
        class="tm__workbench"
        :bundle="trial.bundle"
        :metamodels="metamodels"
        :offered="offered"
        :offered-metamodels="(trial.configuration ?? []).map((c) => c.metamodel)"
        :metamodel="metamodel"
        :view="shownView"
        @states="onStates"
      />
      <aside v-if="showOffered && offeredFor.length" class="tm__offered" :aria-label="$t('splCodeEditor.tm_offered')">
        <p class="tm__hint">{{ $t('splCodeEditor.tm_offered_hint') }}</p>
        <details v-for="o in offeredFor" :key="`${o.origin}:${o.metamodel}`" class="tm__offer" open>
          <summary><span>{{ o.origin }}</span><span class="tm__tag">{{ $t('splCodeEditor.tm_read_only') }}</span></summary>
          <pre class="tm__offertext">{{ o.text }}</pre>
        </details>
      </aside>
    </div>

    <DiagnosticList :diagnostics="currentProblems" :empty-label="current && states[current.name] ? $t('splCodeEditor.tm_ok') : null" />
    <template v-if="serverProblems.length">
      <h4 class="tm__sub">{{ $t('splCodeEditor.tm_server_check') }}</h4>
      <DiagnosticList :diagnostics="serverProblems" />
    </template>

    <div class="tm__foot">
      <span class="tm__muted">{{ $t('splCodeEditor.models_edited', { n: editedCount }, editedCount) }}</span>
      <Button :label="$t('splCodeEditor.models_reset_all')" text size="small" :disabled="!editedCount" data-test="models-reset-all" @click="resetAll" />
    </div>
  </div>
</template>

<style scoped>
.tm { display: flex; flex-direction: column; gap: 8px; min-width: 0; min-height: 0; height: 100%; }
.tm__selectors { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; scrollbar-width: thin; flex: none; }
.tm__selector { flex: none; display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 11px; border: 1px solid var(--p-content-border-color); border-radius: 6px; background: var(--p-content-background); cursor: pointer; text-align: left; font: inherit; color: var(--p-text-color); }
.tm__selector--active { border-color: var(--p-primary-color); background: var(--p-highlight-background); }
.tm__dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: var(--p-text-muted-color); }
.tm__dot--ok { background: var(--status-ok, #16a34a); }
.tm__dot--bad { background: var(--status-bad, #dc2626); }
.tm__dot--empty { background: var(--status-warn, #b26a00); }
.tm__name { font-size: 13px; font-weight: 500; white-space: nowrap; }
.tm__edited { margin-left: 4px; color: var(--p-primary-color); font-size: 10px; }
.tm__status, .tm__key { font-size: 11px; color: var(--p-text-muted-color); white-space: nowrap; }
.tm__key { font-family: var(--font-mono, monospace); }
.tm__key::before { content: '.'; }
.tm__bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; flex: none; }
.tm__views { display: flex; gap: 2px; border: 1px solid var(--p-content-border-color); border-radius: 8px; padding: 2px; }
.tm__view { display: inline-flex; align-items: center; gap: 6px; background: none; border: 0; border-radius: 6px; padding: 4px 10px; font: inherit; font-size: 13px; color: var(--p-text-muted-color); cursor: pointer; }
.tm__view:hover { color: var(--p-text-color); }
.tm__view--active { background: var(--p-content-hover-background); color: var(--p-text-color); }
.tm__more { background: none; border: 1px solid var(--p-content-border-color); border-radius: 8px; padding: 4px 8px; font: inherit; font-size: 13px; color: var(--p-text-muted-color); cursor: pointer; }
.tm__more--active { background: var(--p-content-hover-background); color: var(--p-text-color); }
.tm__file { margin-left: auto; font-size: 12px; color: var(--p-text-muted-color); font-family: var(--font-mono, monospace); }
.tm__toggle--on { background: var(--p-content-hover-background); }
.tm__needs, .tm__hint, .tm__muted { margin: 0; font-size: 12px; color: var(--p-text-muted-color); }
.tm__main { flex: 1 1 auto; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; align-items: stretch; }
.tm__main--offered { grid-template-columns: minmax(0, 1fr) 240px; }
.tm__workbench { min-height: 0; display: flex; flex-direction: column; }
.tm__workbench :deep(.workbench__host) { flex: 1 1 auto; height: auto; min-height: 280px; }
.tm__offered { overflow: auto; }
.tm__offer { border: 1px solid var(--p-content-border-color); border-radius: 8px; margin-bottom: 8px; background: var(--p-content-hover-background); }
.tm__offer summary { cursor: pointer; padding: 8px 10px; display: flex; align-items: center; gap: 8px; font-size: 13px; }
.tm__tag { font-size: 11px; color: var(--p-text-muted-color); border: 1px solid var(--p-content-border-color); border-radius: 4px; padding: 0 5px; }
.tm__offertext { margin: 0; padding: 8px 10px 10px; font-size: 12px; line-height: 1.5; overflow: auto; max-height: 320px; white-space: pre; border-top: 1px solid var(--p-content-border-color); }
.tm__sub { margin: 6px 0 2px; font-size: 12px; font-weight: 600; color: var(--p-text-muted-color); text-transform: uppercase; letter-spacing: 0.04em; }
.tm__foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex: none; }
</style>
