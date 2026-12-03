<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { outputRows, explainRow, explainSource, featuresOfCondition } from './provenance.js'

const props = defineProps({
  output: { type: Object, required: true },
  templateText: { type: String, default: '' },
  sourceLine: { type: Number, default: 0 },
  colors: { type: Function, default: () => ({}) },
  featureStats: { type: Object, default: () => ({ on: 0, total: 0 }) },
  valueStats: { type: Object, default: () => ({ count: 0, changed: 0 }) },
  lineText: { type: Function, default: null },
  lineShort: { type: Function, default: null },
  origin: { type: Function, default: null },
})
const emit = defineEmits(['jump', 'highlight', 'toggle-feature'])
const { t } = useI18n({ useScope: 'global' })
const tr = (key, params) => t(`splCodeEditor.${key}`, params ?? {})

const menu = ref('')
const toggleMenu = (name) => { menu.value = menu.value === name ? '' : name }
const menuOut = (event) => { if (!event.currentTarget.contains(event.relatedTarget)) menu.value = '' }

const provenance = computed(() => props.output?.provenance ?? null)
const active = computed(() => new Set(provenance.value?.features ?? []))
const rows = computed(() => (provenance.value ? outputRows(props.output.content, provenance.value) : []))
const sourceLines = computed(() => props.templateText.split('\n'))
const snippet = (n) => (sourceLines.value[n - 1] ?? '').trim().slice(0, 120)

const hover = ref(0)
const pinned = ref(0)
const atTop = ref(false)
let enterTimer = null
let leaveTimer = null
const main = ref(null)
const shown = computed(() => pinned.value || hover.value)
const lines = (row) => [...new Set(row.sources.map((s) => s.line))]
const enter = (row, event) => {
  clearTimeout(leaveTimer); clearTimeout(enterTimer)
  const box = event.currentTarget.getBoundingClientRect()
  const area = main.value?.getBoundingClientRect()
  enterTimer = setTimeout(() => {
    hover.value = row.n
    atTop.value = area ? box.top + box.height / 2 > area.top + area.height / 2 : false
    if (!pinned.value) emit('highlight', lines(row))
  }, 90)
}
const leave = () => {
  clearTimeout(enterTimer)
  leaveTimer = setTimeout(() => { hover.value = 0; if (!pinned.value) emit('highlight', []) }, 220)
}
const keep = () => clearTimeout(leaveTimer)
const click = (row, event) => {
  pinned.value = pinned.value === row.n ? 0 : row.n
  const onCode = !event?.detail || Boolean(event.target?.closest?.('.pv__code'))
  if (pinned.value) { emit('highlight', lines(row)); if (row.sources[0] && onCode) emit('jump', row.sources[0].line) } else emit('highlight', [])
}
const unpin = () => { pinned.value = 0; hover.value = 0; emit('highlight', []) }
watch(() => props.output, () => { pinned.value = 0; hover.value = 0 })
const letGo = () => { if (!pinned.value) { hover.value = 0; emit('highlight', []) } }
onMounted(() => window.addEventListener('resize', letGo))
onBeforeUnmount(() => { clearTimeout(enterTimer); clearTimeout(leaveTimer); window.removeEventListener('resize', letGo) })

const rowExplain = computed(() => {
  const row = rows.value[shown.value - 1]
  return row && provenance.value ? { row, ...explainRow(row, provenance.value, active.value) } : null
})
const sourceExplain = computed(() => {
  if (shown.value || !provenance.value || !props.sourceLine) return null
  const explained = { line: props.sourceLine, ...explainSource(props.sourceLine, rows.value, provenance.value, active.value) }
  return explained.produced.length || explained.blockedBy ? explained : null
})
const litRows = computed(() => new Set(sourceExplain.value?.produced ?? []))
const hasCard = computed(() => Boolean(rowExplain.value || sourceExplain.value))

const listBox = ref(null)
watch(litRows, (set) => { if (set.size) listBox.value?.querySelector('.pv__row--lit')?.scrollIntoView({ block: 'nearest' }) })

const LIMIT = 2500
const showAll = ref(false)
const visible = computed(() => (showAll.value ? rows.value : rows.value.slice(0, LIMIT)))
const innermost = (row) => { const id = [...row.whyIds].sort((a, b) => (provenance.value.whys[b]?.length ?? 0) - (provenance.value.whys[a]?.length ?? 0))[0]; const chain = provenance.value.whys[id] ?? []; return chain[chain.length - 1] ?? null }
const rowFeatures = (row) => {
  const id = [...row.whyIds].sort((a, b) => (provenance.value.whys[b]?.length ?? 0) - (provenance.value.whys[a]?.length ?? 0))[0]
  const names = []
  for (const item of provenance.value.whys[id] ?? []) for (const name of featuresOfCondition(item.condition)) if (!names.includes(name)) names.push(name)
  return names.map((name) => ({ name, on: active.value.has(name) }))
}
const lineLabel = (n) => (props.lineText ? props.lineText(n) : tr('pv_template_line', { n }))
const lineNum = (n) => (props.lineShort ? props.lineShort(n) : String(n))
const origins = computed(() => {
  const out = new Map()
  if (!props.origin) return out
  let last = null
  for (const row of visible.value) {
    const origin = props.origin(row)
    if (!origin) {
      if (last) out.set(row.n, { ...last, first: false })
      continue
    }
    const style = { '--pv-bar': origin.color, '--pv-tint': `${origin.color}38` }
    const tagStyle = { color: '#fff', borderColor: origin.color, background: origin.color }
    const entry = { ...origin, style, tagStyle }
    out.set(row.n, { ...entry, first: origin.key !== last?.key })
    last = entry
  }
  return out
})
const valueWord = (v) => (v === 'true' ? 'true' : v === 'false' ? 'false' : '')
</script>

<template>
  <div v-if="!provenance" class="pv__empty" data-test="pv-empty">{{ tr('pv_none') }}</div>
  <div v-else class="pv" data-test="product-view">
    <div class="pv__bar">
      <span class="pv__muted">{{ tr('pv_count', { n: rows.length }) }}</span>
      <span class="pv__barextra"><slot name="bar" /></span>
      <span v-if="$slots.config && (featureStats.total || valueStats.count)" class="pv__menu" @focusout="menuOut" @keydown.esc="menu = ''">
        <button type="button" class="pv__tweakbtn" :class="{ 'pv__tweakbtn--on': menu === 'config', 'pv__tweakbtn--changed': valueStats.changed }" :aria-expanded="menu === 'config'" data-test="pv-config-toggle" @click="toggleMenu('config')"><i class="pi pi-sliders-h" aria-hidden="true" /> {{ tr('config_tab') }}<i v-if="valueStats.changed" class="pv__dot" aria-hidden="true" /> <i class="pi pi-angle-down" aria-hidden="true" /></button>
        <div v-if="menu === 'config'" class="pv__pop pv__pop--config" data-test="pv-config" tabindex="-1"><slot name="config" /></div>
      </span>
    </div>
    <div class="pv__body">
      <div ref="main" class="pv__main">
        <div ref="listBox" class="pv__rows" role="listbox" :aria-label="tr('pv_title')" data-test="pv-rows">
          <template v-for="r in visible" :key="r.n">
            <div v-if="origins.get(r.n)?.first" class="pv__originrow" :style="origins.get(r.n).style"><span class="pv__origin" :style="origins.get(r.n).tagStyle">{{ origins.get(r.n).label }}</span></div>
            <button type="button" role="option" :aria-selected="pinned === r.n" class="pv__row" :style="origins.get(r.n)?.style" :class="[{ 'pv__row--tinted': origins.has(r.n) }, { 'pv__row--on': shown === r.n, 'pv__row--pinned': pinned === r.n, 'pv__row--lit': litRows.has(r.n), 'pv__row--empty': !r.text.trim() }]" data-test="pv-row" @mouseenter="enter(r, $event)" @mouseleave="leave" @focus="enter(r, $event)" @blur="leave" @click="click(r, $event)">
              <span class="pv__n">{{ r.n }}</span>
              <span class="pv__src" :title="lines(r).map(lineLabel).join(', ')"><i class="pi pi-arrow-left" aria-hidden="true" />{{ r.sources.length ? lines(r).slice(0, 2).map(lineNum).join(',') : '·' }}</span>
              <span class="pv__text"><span class="pv__code">{{ r.text || ' ' }}</span></span>
              <span v-if="r.values.length" class="pv__tag pv__tag--value" :title="r.values.join(' · ')">=</span>
              <span v-if="rowFeatures(r).length" class="pv__rowfeats" :title="rowFeatures(r).map((f) => f.name).join(' › ')"><span v-for="f in rowFeatures(r).slice(-2)" :key="f.name" class="pv__rowfeat" :class="f.on ? 'pv__rowfeat--on' : 'pv__rowfeat--off'"><i class="pv__fdot" :style="colors(f.name)" />{{ f.name }}</span><span v-if="rowFeatures(r).length > 2" class="pv__muted">+{{ rowFeatures(r).length - 2 }}</span></span>
              <span v-else-if="innermost(r)" class="pv__cond" :class="innermost(r).kind === 'else' || innermost(r).value === 'true' ? 'pv__cond--on' : ''">{{ innermost(r).kind === 'else' ? 'else' : innermost(r).kind === 'block' ? '↻' : (innermost(r).condition ?? '').slice(0, 22) }}</span>
              <span v-else />
            </button>
          </template>
          <button v-if="!showAll && rows.length > LIMIT" type="button" class="pv__more" @click="showAll = true">{{ tr('debug_more') }}</button>
        </div>

        <section v-if="hasCard" class="pv__card" :class="{ 'pv__card--top': atTop, 'pv__card--pinned': pinned }" data-test="pv-card" aria-live="polite" @mouseenter="keep" @mouseleave="leave">
          <div class="pv__cardtools">
            <span v-if="pinned" class="pv__pin"><i class="pi pi-thumbtack" aria-hidden="true" /> {{ tr('pv_pinned') }}</span>
            <button v-if="pinned" type="button" class="pv__x" :title="tr('pv_unpin')" :aria-label="tr('pv_unpin')" data-test="pv-close" @click="unpin"><i class="pi pi-times" /></button>
          </div>
          <template v-if="rowExplain">
            <p class="pv__title"><i class="pi pi-search" aria-hidden="true" /> {{ tr('pv_line', { n: rowExplain.row.n }) }}<code>{{ rowExplain.row.text.trim().slice(0, 80) }}</code></p>
            <p class="pv__h">{{ tr('pv_comes_from') }}</p>
            <ul class="pv__list">
              <li v-for="(s, i) in rowExplain.sources" :key="i">
                <button type="button" class="pv__line" data-test="pv-source" @click="emit('jump', s.line)">{{ lineLabel(s.line) }}</button>
                <template v-if="s.kind === 'value'"><span class="pv__tag pv__tag--value">=</span><code>{{ s.expr }}</code> → <code class="pv__val">{{ s.value }}</code></template>
                <template v-else><span class="pv__tag">{{ tr('pv_text') }}</span><code>{{ snippet(s.line) }}</code></template>
              </li>
            </ul>
            <p class="pv__h">{{ tr('pv_because') }}</p>
            <p v-if="!rowExplain.decisions.length" class="pv__muted" data-test="pv-always">{{ tr('pv_always') }}</p>
            <ol v-else class="pv__chain" data-test="pv-chain">
              <li v-for="(d, i) in rowExplain.decisions" :key="i" :style="{ marginLeft: `${i * 12}px` }">
                <button type="button" class="pv__line" @click="emit('jump', d.line)">{{ lineLabel(d.line) }}</button>
                <template v-if="d.kind === 'if' || d.kind === 'elseif'">
                  <span class="pv__tag" :class="d.value === 'true' ? 'pv__tag--on' : 'pv__tag--off'">{{ d.kind === 'if' ? 'if' : 'else if' }} {{ valueWord(d.value) }}</span>
                  <code>{{ d.condition }}</code>
                </template>
                <template v-else-if="d.kind === 'else'"><span class="pv__tag pv__tag--on">else</span><span class="pv__muted">{{ tr('pv_else_because') }}</span></template>
                <template v-else><span class="pv__tag">{{ tr('pv_loop') }}</span></template>
                <span v-if="d.features?.length" class="pv__feats">
                  <button v-for="f in d.features" :key="f.name" type="button" class="pv__feat" :class="f.on ? 'pv__feat--on' : 'pv__feat--off'" :title="f.on ? tr('pv_turn_off', { name: f.name }) : tr('pv_turn_on', { name: f.name })" data-test="pv-feature" @click="emit('toggle-feature', f.name)"><i class="pv__fdot" :style="colors(f.name)" />{{ f.name }} {{ f.on ? '✓' : '✗' }}</button>
                </span>
                <div v-if="d.after?.length" class="pv__after">
                  <span class="pv__muted">{{ tr('pv_before') }}</span>
                  <span v-for="a in d.after" :key="a.marker" class="pv__afteritem">
                    <button type="button" class="pv__line" @click="emit('jump', a.line)">{{ lineLabel(a.line) }}</button>
                    <code>{{ a.condition }}</code> <span class="pv__tag pv__tag--off">false</span>
                    <button v-for="f in a.features" :key="f.name" type="button" class="pv__feat" :class="f.on ? 'pv__feat--on' : 'pv__feat--off'" @click="emit('toggle-feature', f.name)"><i class="pv__fdot" :style="colors(f.name)" />{{ f.name }} {{ f.on ? '✓' : '✗' }}</button>
                  </span>
                </div>
              </li>
            </ol>
          </template>
          <template v-else-if="sourceExplain">
            <p class="pv__title"><i class="pi pi-code" aria-hidden="true" /> {{ lineLabel(sourceExplain.line) }}<code>{{ snippet(sourceExplain.line) }}</code></p>
            <template v-if="sourceExplain.produced.length">
              <p class="pv__h">{{ tr('pv_wrote') }}</p>
              <p class="pv__wrote"><button v-for="n in sourceExplain.produced.slice(0, 40)" :key="n" type="button" class="pv__line" data-test="pv-wrote" @click="click(rows[n - 1])">{{ n }}</button><span v-if="sourceExplain.produced.length > 40" class="pv__muted">…</span></p>
            </template>
            <template v-else-if="sourceExplain.blockedBy">
              <p class="pv__h pv__h--bad">{{ tr('pv_not_written') }}</p>
              <p class="pv__because" data-test="pv-blocked">
                <button type="button" class="pv__line" @click="emit('jump', sourceExplain.blockedBy.startLine)">{{ lineLabel(sourceExplain.blockedBy.startLine) }}</button>
                <template v-if="sourceExplain.blockedBy.kind === 'if' || sourceExplain.blockedBy.kind === 'elseif'"><span class="pv__tag pv__tag--off">{{ sourceExplain.blockedBy.kind === 'if' ? 'if' : 'else if' }} false</span><code>{{ sourceExplain.blockedBy.condition }}</code></template>
                <template v-else-if="sourceExplain.blockedBy.kind === 'else'"><span class="pv__tag pv__tag--off">else</span><span class="pv__muted">{{ tr('pv_else_skipped', { n: sourceExplain.blockedBy.previous?.startLine }) }}</span></template>
                <template v-else><span class="pv__tag pv__tag--off">{{ tr('pv_loop') }}</span><span class="pv__muted">{{ tr('pv_loop_empty') }}</span></template>
                <span v-if="sourceExplain.blockedBy.features?.length" class="pv__feats">
                  <button v-for="f in sourceExplain.blockedBy.features" :key="f.name" type="button" class="pv__feat" :class="f.on ? 'pv__feat--on' : 'pv__feat--off'" :title="f.on ? tr('pv_turn_off', { name: f.name }) : tr('pv_turn_on', { name: f.name })" @click="emit('toggle-feature', f.name)"><i class="pv__fdot" :style="colors(f.name)" />{{ f.name }} {{ f.on ? '✓' : '✗' }}</button>
                </span>
              </p>
            </template>
            <p v-else class="pv__muted">{{ sourceExplain.isMarker ? tr('pv_marker') : tr('pv_nothing') }}</p>
          </template>
        </section>
      </div>

    </div>
  </div>
</template>

<style scoped>
.pv { display: flex; flex-direction: column; gap: 6px; min-height: 0; flex: 1; container-type: inline-size; }
.pv__body { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; flex: 1; min-height: 0; }
.pv__main { position: relative; display: flex; flex-direction: column; min-height: 0; min-width: 0; border: 1px solid var(--p-content-border-color); border-radius: 8px; overflow: hidden; background: var(--p-content-background); }
.pv__tweaks { flex: none; max-height: 30%; overflow: auto; padding: 8px 10px; background: var(--p-content-hover-background); border-bottom: 1px solid var(--p-content-border-color); display: flex; flex-direction: column; gap: 8px; }
.pv__tweakbtn { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--p-content-border-color); border-radius: 6px; background: transparent; color: var(--p-text-muted-color); padding: 2px 10px; font-size: 12px; cursor: pointer; position: relative; }
.pv__tweakbtn:hover { color: var(--p-text-color); border-color: var(--p-primary-color); }
.pv__tweakbtn--on { color: var(--p-primary-color); border-color: var(--p-primary-color); background: var(--p-highlight-background, var(--p-content-hover-background)); }
.pv__empty { padding: 12px 4px; font-size: 12.5px; color: var(--p-text-muted-color); }
.pv__card { position: absolute; left: 6px; right: 6px; bottom: 6px; z-index: 5; max-height: 52%; overflow: auto; border: 1px solid var(--p-primary-color); border-radius: 10px; padding: 10px 12px; background: var(--p-content-background); box-shadow: 0 -6px 24px rgba(0, 0, 0, 0.28); font-size: 12.5px; }
.pv__card--top { bottom: auto; top: 6px; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.28); }
.pv__card--pinned { border-width: 2px; }
.pv__pin { font-size: 11px; color: var(--p-primary-color); align-self: center; padding-right: 4px; }
.pv__cardtools { position: absolute; top: 4px; right: 6px; display: flex; gap: 2px; z-index: 1; }
.pv__x { width: 24px; height: 24px; border: 0; border-radius: 6px; background: transparent; color: var(--p-text-muted-color); cursor: pointer; }
.pv__x:hover { background: var(--p-content-hover-background); color: var(--p-text-color); }
.pv__title { padding-right: 56px; }
.pv__title { margin: 0 0 6px; display: flex; align-items: baseline; gap: 8px; font-weight: 700; flex-wrap: wrap; }
.pv__title code { font-weight: 400; color: var(--p-text-muted-color); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pv__h { margin: 8px 0 4px; font-size: 10.5px; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; color: var(--p-text-muted-color); }
.pv__h--bad { color: var(--p-red-500, #dc2626); }
.pv__muted { color: var(--p-text-muted-color); font-size: 12px; margin: 0; }
.pv__list, .pv__chain { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 5px; }
.pv__list li, .pv__chain li, .pv__because { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
.pv__because { margin: 0; }
.pv__wrote { margin: 0; display: flex; flex-wrap: wrap; gap: 4px; }
.pv__line { border: 1px solid var(--p-content-border-color); border-radius: 5px; background: var(--p-content-background); color: var(--p-primary-color); font-family: var(--font-mono, monospace); font-size: 11.5px; padding: 0 6px; cursor: pointer; }
.pv__line:hover { border-color: var(--p-primary-color); }
.pv code { font-family: var(--font-mono, monospace); font-size: 11.5px; }
.pv__val { color: #b45309; }
.pv__tag { display: inline-block; font-size: 10.5px; font-weight: 700; padding: 0 7px; border-radius: 999px; border: 1px solid var(--p-content-border-color); color: var(--p-text-muted-color); }
.pv__tag--on { color: var(--p-green-600, #16a34a); border-color: currentColor; background: rgba(22, 163, 74, 0.08); }
.pv__tag--off { color: var(--p-red-500, #dc2626); border-color: currentColor; background: rgba(220, 38, 38, 0.07); }
.pv__tag--value { color: #b45309; border-color: rgba(245, 158, 11, 0.5); background: rgba(245, 158, 11, 0.14); }
.pv__feats, .pv__afteritem { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 4px 6px; }
.pv__after { width: 100%; display: flex; flex-wrap: wrap; gap: 4px 10px; padding-left: 4px; }
.pv__feat { display: inline-flex; align-items: center; gap: 5px; border: 1px solid var(--p-content-border-color); border-radius: 999px; background: var(--p-content-background); padding: 0 8px; font-size: 11.5px; cursor: pointer; color: var(--p-text-color); }
.pv__feat--on { border-color: var(--p-green-600, #16a34a); }
.pv__feat--off { border-color: var(--p-red-500, #dc2626); opacity: 0.9; }
.pv__feat:hover { background: var(--p-content-hover-background); }
.pv__barextra { display: inline-flex; align-items: center; gap: 8px; margin-left: auto; font-size: 12px; }
.pv__bar { flex: none; display: flex; align-items: center; gap: 10px; justify-content: space-between; flex-wrap: wrap; }
.pv__seg { display: inline-flex; border: 1px solid var(--p-content-border-color); border-radius: 6px; overflow: hidden; }
.pv__seg button { border: 0; background: transparent; padding: 3px 10px; font-size: 12px; cursor: pointer; color: var(--p-text-muted-color); }
.pv__seg--on { background: var(--p-highlight-background, var(--p-content-hover-background)) !important; color: var(--p-text-color) !important; font-weight: 600; }
.pv__rows { display: flex; flex-direction: column; flex: 1; min-height: 120px; overflow: auto; font-family: var(--font-mono, monospace); }
.pv__row { display: grid; grid-template-columns: 38px 58px minmax(0, 1fr) auto auto; align-items: center; gap: 6px; border: 0; border-bottom: 1px solid transparent; background: transparent; padding: 1px 8px 1px 0; text-align: left; color: var(--p-text-color); cursor: default; font-size: 12px; }
.pv__row:hover { background: var(--p-content-hover-background); }
.pv__row--on { background: var(--p-highlight-background, var(--p-content-hover-background)); box-shadow: inset 3px 0 0 var(--p-primary-color); }
.pv__row--pinned { box-shadow: inset 4px 0 0 var(--p-primary-color); font-weight: 600; }
.pv__row--lit { background: rgba(245, 158, 11, 0.18); box-shadow: inset 3px 0 0 #f59e0b; }
.pv__n { text-align: right; color: var(--p-text-muted-color); padding-right: 4px; font-size: 11px; }
.pv__src { font-size: 10.5px; color: var(--p-primary-color); white-space: nowrap; }
.pv__src i { font-size: 8px; margin-right: 2px; }
.pv__text { white-space: pre; overflow: hidden; text-overflow: ellipsis; }
.pv__code { cursor: pointer; }
.pv__code:hover { text-decoration: underline; text-decoration-color: var(--p-primary-color); text-underline-offset: 2px; }
.pv__cond { max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10px; color: var(--p-red-500, #dc2626); border: 1px solid currentColor; border-radius: 999px; padding: 0 6px; opacity: 0.8; }
.pv__cond--on { color: var(--p-green-600, #16a34a); }
.pv__rowfeats { display: inline-flex; align-items: center; gap: 4px; max-width: 220px; overflow: hidden; font-family: var(--p-font-family, inherit); }
.pv__rowfeat { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; font-size: 10.5px; padding: 0 6px; border: 1px solid var(--p-content-border-color); border-radius: 999px; }
.pv__rowfeat--on { color: var(--p-text-color); }
.pv__rowfeat--off { color: var(--p-text-muted-color); text-decoration: line-through; }
.pv__fdot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; flex: none; }
.pv__originrow { padding: 5px 8px 3px 92px; margin-top: 6px; background: var(--pv-tint); box-shadow: inset 6px 0 0 var(--pv-bar); border-top: 2px solid var(--pv-bar); }
.pv__originrow:first-child { margin-top: 0; }
.pv__row--tinted:not(.pv__row--on):not(.pv__row--pinned):not(.pv__row--lit) { background: var(--pv-tint); box-shadow: inset 6px 0 0 var(--pv-bar); }
.pv__row--tinted:not(.pv__row--on):not(.pv__row--pinned):not(.pv__row--lit):hover { background: var(--p-content-hover-background); }
.pv__origin { display: inline-block; padding: 0 6px; border: 1px solid var(--p-content-border-color); border-radius: 4px; font-family: var(--p-font-family, inherit); font-size: 10px; font-weight: 600; vertical-align: 1px; }
.pv__more { border: 0; background: transparent; color: var(--p-primary-color); padding: 6px; cursor: pointer; font-size: 12px; }
.pv__decision { display: flex; align-items: center; gap: 8px; border: 0; background: transparent; padding-top: 4px; padding-bottom: 4px; padding-right: 8px; text-align: left; color: var(--p-text-color); cursor: default; font-size: 12px; }
.pv__decision:hover { background: var(--p-content-hover-background); }
.pv__condtext { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pv__wroteN { font-size: 11px; color: var(--p-text-muted-color); white-space: nowrap; }
.pv__wroteN--zero { color: var(--p-red-500, #dc2626); }
.pv__menu { position: relative; }
.pv__tweakbtn b { font-weight: 700; color: var(--p-text-color); }
.pv__tweakbtn--changed { border-color: var(--p-primary-color); }
.pv__dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--p-primary-color); }
.pv__pop { position: absolute; right: 0; top: calc(100% + 6px); z-index: 30; width: min(420px, 86vw); max-height: min(60vh, 420px); overflow: auto; padding: 10px; background: var(--p-content-background); border: 1px solid var(--p-content-border-color); border-radius: 10px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.3); display: flex; flex-direction: column; gap: 6px; }
.pv__pop--config { width: min(440px, 88vw); max-height: min(58vh, 430px); padding: 0; gap: 0; }
.pv__pop .sce__valrow { grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) auto; }
</style>
