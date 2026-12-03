<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps({
  text: { type: String, required: true },
  map: { type: Array, required: true },
  origin: { type: Function, required: true },
  here: { type: Function, default: () => false },
})
const emit = defineEmits(['jump'])
const { t } = useI18n({ useScope: 'global' })
const tr = (key, params) => t(`moduleCodeEditor.${key}`, params ?? {})

const LIMIT = 2500
const showAll = ref(false)
const all = computed(() => props.text.split('\n'))
const rows = computed(() => {
  const list = showAll.value ? all.value : all.value.slice(0, LIMIT)
  let last = null
  return list.map((text, i) => {
    const n = i + 1
    const source = props.map[n] ?? null
    const origin = source ? props.origin(source) : last
    const first = Boolean(origin) && origin.key !== last?.key
    if (origin) last = origin
    const style = origin ? { '--pv-bar': origin.color, '--pv-tint': `${origin.color}38` } : null
    const tagStyle = origin ? { color: '#fff', borderColor: origin.color, background: origin.color } : null
    return { n, text, source, origin, first, style, tagStyle }
  })
})
const lineOf = (row) => (row.source ? (props.here(row.source) ? String(row.source.line) : `${row.source.line}↗`) : '·')
const click = (row, event) => {
  if (!row.source) return
  if (event?.detail && !event.target?.closest?.('.pv__code')) return
  emit('jump', row.source)
}
</script>

<template>
  <div class="pv" name="composition-view">
    <div class="pv__bar">
      <span class="pv__muted">{{ tr('pv_count', { n: all.length }) }}</span>
      <span class="pv__barextra"><slot name="bar" /></span>
    </div>
    <div class="pv__main">
      <div class="pv__rows" role="list" :aria-label="tr('comp_debug_title')" name="cv-rows">
        <template v-for="r in rows" :key="r.n">
          <div v-if="r.first" class="pv__originrow" :style="r.style"><span class="pv__origin" :style="r.tagStyle">{{ r.origin.label }}</span></div>
          <button type="button" role="listitem" class="pv__row" :style="r.style" :class="{ 'pv__row--tinted': r.origin }" :title="r.source ? tr('cv_open', { file: r.source.path, line: r.source.line }) : null" name="cv-row" @click="click(r, $event)">
            <span class="pv__n">{{ r.n }}</span>
            <span class="pv__src"><i class="pi pi-arrow-left" aria-hidden="true" />{{ lineOf(r) }}</span>
            <span class="pv__text"><span class="pv__code">{{ r.text || ' ' }}</span></span>
          </button>
        </template>
        <button v-if="!showAll && all.length > LIMIT" type="button" class="pv__more" @click="showAll = true">{{ tr('debug_more') }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pv { display: flex; flex-direction: column; gap: 6px; min-height: 0; flex: 1; }
.pv__bar { flex: none; display: flex; align-items: center; gap: 10px; justify-content: space-between; flex-wrap: wrap; }
.pv__barextra { display: inline-flex; align-items: center; gap: 8px; margin-left: auto; font-size: 12px; }
.pv__muted { color: var(--p-text-muted-color); font-size: 12px; margin: 0; }
.pv__main { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; min-width: 0; border: 1px solid var(--p-content-border-color); border-radius: 8px; overflow: hidden; background: var(--p-content-background); }
.pv__rows { display: flex; flex-direction: column; flex: 1; min-height: 120px; overflow: auto; font-family: var(--font-mono, monospace); }
.pv__row { display: grid; grid-template-columns: 38px 58px minmax(0, 1fr); align-items: center; gap: 6px; border: 0; border-bottom: 1px solid transparent; background: transparent; padding: 1px 8px 1px 0; text-align: left; color: var(--p-text-color); cursor: default; font-size: 12px; font-family: inherit; }
.pv__row:hover { background: var(--p-content-hover-background); }
.pv__n { text-align: right; color: var(--p-text-muted-color); padding-right: 4px; font-size: 11px; }
.pv__src { font-size: 10.5px; color: var(--p-primary-color); white-space: nowrap; }
.pv__src i { font-size: 8px; margin-right: 2px; }
.pv__text { white-space: pre; overflow: hidden; text-overflow: ellipsis; }
.pv__code { cursor: pointer; }
.pv__code:hover { text-decoration: underline; text-decoration-color: var(--p-primary-color); text-underline-offset: 2px; }
.pv__originrow { padding: 5px 8px 3px 92px; margin-top: 6px; background: var(--pv-tint); box-shadow: inset 6px 0 0 var(--pv-bar); border-top: 2px solid var(--pv-bar); }
.pv__originrow:first-child { margin-top: 0; }
.pv__row--tinted { background: var(--pv-tint); box-shadow: inset 6px 0 0 var(--pv-bar); }
.pv__row--tinted:hover { background: var(--p-content-hover-background); }
.pv__origin { display: inline-block; padding: 0 6px; border: 1px solid var(--p-content-border-color); border-radius: 4px; font-family: var(--p-font-family, inherit); font-size: 10px; font-weight: 600; vertical-align: 1px; }
.pv__more { border: 0; background: transparent; color: var(--p-primary-color); padding: 6px; cursor: pointer; font-size: 12px; }
</style>
