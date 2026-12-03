<script setup>
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, shallowRef, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import FileTree from './FileTree.vue'
import FeatureTree from './FeatureTree.vue'
import ProductView from './ProductView.vue'
import CompositionView from './CompositionView.vue'
import ModuleModels from './ModuleModels.vue'
import { allFeatures, brokenConstraints, completeTree, dropHidden, featuresUsedIn, fillHidden, groupProblems, treeFrom } from './featureModel.js'
import { annotateRange, cleanExpression, delimiterTable, delimitersFor, linesOfSelection, parseAnnotations, parseOperators, removeAnnotation } from './annotations.js'
import { colorMap, css, decorationRuns, FALLBACK, inactiveSpans, lookOf, regionStates } from './featureColors.js'
import { buildTree } from './tree.js'
import { openTemplateSandbox, runSandboxed, runTemplate } from './sandbox.js'
import { deriveAll } from './fullDerive.js'
import { decode, messageOf, moduleApi, router, settings } from './api.js'
import { ANNOTATION, blocksOf, cipKindOf, compositionOf, insertTip, markerName, markerPattern, memberKey, membersOf, nextTipName, removeTip, shortName, targetOf, TIP_NAME, tipAtLine, tipNamesIn, wrapTip } from './cip.js'
import { derivedOf } from './result.js'
import { findMatches, previewOf, replaceAllIn, searchable } from './search.js'
import { ignoredBy, whyNoResult } from './noResult.js'
import * as scen from './scenarios.js'
import { lineMap, originsOf, spliceWithOrigins } from './provenance.js'
import { changedFromSeed, editableMetamodels, featuresFrom, instancesFrom, readStored, writeStored } from './instances.js'

const props = defineProps({
  kind: { type: String, default: 'module' },
  packageId: { type: String, required: true },
  pkg: { type: Object, default: null },
})

const { t } = useI18n({ useScope: 'global' })
const tr = (key, params) => t(`moduleCodeEditor.${key}`, params ?? {})

const loading = ref(true)
const failure = ref(null)
const branches = ref([])
const branch = ref('main')
const files = ref([])
const changes = reactive({})
const originals = new Map()
const notice = ref(null)

const tabs = ref([])
const active = ref(null)
const fileFilter = ref('')
const newFile = reactive({ open: false, value: '' })
const newFileInput = ref(null)
const discardAsk = ref(false)
const scenarioTab = ref('features')
const dock = reactive({ open: true, comp: true, derive: false, debug: true, compDebug: true, scenario: false })
const showPane = (which) => {
  dock.comp = which === 'comp'
  dock.derive = which === 'derive'
}
const alongside = ref([])
const leaving = ref(new Set())
const changingModules = ref(false)
const maxed = ref(false)
const LAYOUT_KEY = 'mce:layout'
const LAYOUT = { side: 280, dock: null, dockTall: null }
const readLayout = () => {
  try {
    const stored = JSON.parse(globalThis.localStorage?.getItem(LAYOUT_KEY) || '{}')
    return Object.fromEntries(Object.entries(LAYOUT).map(([key, value]) => [key, Number.isFinite(stored?.[key]) ? stored[key] : value]))
  } catch {
    return { ...LAYOUT }
  }
}
const sizes = reactive(readLayout())
const saveLayout = () => {
  try {
    globalThis.localStorage?.setItem(LAYOUT_KEY, JSON.stringify(sizes))
    return true
  } catch {
    return false
  }
}
const stackedQuery = globalThis.matchMedia?.('(max-width: 1100px)') ?? null
const stacked = ref(Boolean(stackedQuery?.matches))
const onStacked = (event) => { stacked.value = event.matches }
const bodyBox = ref(null)
const splitBox = ref(null)
const dockBox = ref(null)
const resizing = ref(null)
const clamp = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high))
const measure = {
  side: () => ({ size: sizes.side, low: 180, high: (bodyBox.value?.clientWidth ?? 1200) - 360 }),
  dock: () => (stacked.value
    ? { size: dockBox.value?.offsetHeight ?? 300, low: 160, high: (splitBox.value?.clientHeight ?? 600) - 120 }
    : { size: dockBox.value?.offsetWidth ?? 420, low: 300, high: (splitBox.value?.clientWidth ?? 900) - 240 }),
}
const isVertical = (which) => which === 'dock' && stacked.value
const growsBackwards = (which) => which === 'dock'
const applySize = (which, value) => {
  const { low, high } = measure[which]()
  const next = clamp(value, low, high)
  if (which === 'dock') sizes[stacked.value ? 'dockTall' : 'dock'] = next
  else sizes[which] = next
}
const startResize = (which, event) => {
  if (event.button !== 0) return
  event.preventDefault()
  const vertical = isVertical(which)
  const sign = growsBackwards(which) ? -1 : 1
  const origin = vertical ? event.clientY : event.clientX
  const { size } = measure[which]()
  const handle = event.currentTarget
  handle.setPointerCapture?.(event.pointerId)
  handle.focus?.()
  resizing.value = vertical ? 'row' : 'col'
  const move = (moved) => applySize(which, size + sign * ((vertical ? moved.clientY : moved.clientX) - origin))
  const stop = () => {
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', stop)
    handle.removeEventListener('pointercancel', stop)
    resizing.value = null
    saveLayout()
  }
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', stop)
  handle.addEventListener('pointercancel', stop)
}
const nudgeResize = (which, event) => {
  const keys = isVertical(which) ? { ArrowUp: -1, ArrowDown: 1 } : { ArrowLeft: -1, ArrowRight: 1 }
  if (!(event.key in keys)) return
  event.preventDefault()
  const sign = growsBackwards(which) ? -1 : 1
  applySize(which, measure[which]().size + sign * keys[event.key] * (event.shiftKey ? 64 : 16))
  saveLayout()
}
const resetSize = (which) => {
  if (which === 'dock') sizes[stacked.value ? 'dockTall' : 'dock'] = null
  else sizes[which] = LAYOUT[which]
  saveLayout()
}
const sideStyle = computed(() => ({ width: `${sizes.side}px` }))
const dockStyle = computed(() => {
  const size = stacked.value ? sizes.dockTall : sizes.dock
  return size ? { flex: `0 0 ${size}px` } : null
})
const featureFilter = ref('')

const trial = ref(null)
const trialLoading = ref(false)
const instances = reactive({})
const selected = ref(new Set())

const running = ref(false)
const lastRun = shallowRef(null)
const runError = ref(null)
const runDiagnostics = ref([])
const runFor = ref(null)
const runHere = computed(() => runFor.value === null || runFor.value === debugKey.value)
const shownRunError = computed(() => (runHere.value ? runError.value : null))
const shownRunDiagnostics = computed(() => (runHere.value ? runDiagnostics.value : []))
const runSignature = ref(null)
const composedAs = ref(null)


const saveDialog = reactive({ open: false, message: '', branch: '', busy: false })
const pathDialog = reactive({ open: false, value: '', from: null, error: null })
const askDialog = reactive({ open: false, title: '', text: '', accept: '', resolve: null })

const editorBox = ref(null)
const rootBox = ref(null)
const resultBox = ref(null)
const compBox = ref(null)
const monaco = shallowRef(null)
let editor = null
let resultEditor = null
let compEditor = null
let decorations = null
let removeGuard = null
let noticeTimer = null
const models = new Map()
const packages = ref([])
const others = reactive({})
const otherOriginals = new Map()
const otherBranches = reactive({})

const LANGUAGES = { vue: 'html', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', js: 'javascript', json: 'json', html: 'html', xml: 'xml', css: 'css', scss: 'scss', md: 'markdown', yml: 'yaml', yaml: 'yaml', java: 'java', py: 'python', sql: 'sql', sh: 'shell', properties: 'ini', gradle: 'java' }
const languageOf = (path) => LANGUAGES[path.split('.').pop().toLowerCase()]

const location = computed(() => trial.value?.location ?? null)
const otherCount = computed(() => Object.values(others).reduce((n, bucket) => n + Object.keys(bucket).length, 0))
const changeCount = computed(() => Object.keys(changes).length + otherCount.value)
const dirty = computed(() => changeCount.value > 0)
const allPaths = computed(() => [...new Set([...files.value, ...Object.keys(changes)])].sort())
const tree = computed(() => {
  const filter = search.content ? '' : fileFilter.value.trim().toLowerCase()
  return buildTree(filter ? allPaths.value.filter((p) => p.toLowerCase().includes(filter)) : allPaths.value)
})
const activeTab = computed(() => tabs.value.find((tab) => tab.key === active.value) ?? null)
const search = reactive({ content: false, caseSensitive: false, replace: false, replacement: '', pending: 0, query: '', folded: new Set() })
const searchTick = ref(0)
const skippedTexts = new Set()
let searchTimer = null
let searchRound = 0
const searchPaths = computed(() => allPaths.value.filter((path) => changes[path]?.action !== 'delete' && searchable(path)))
const textOf = (path) => models.get(`file:${path}`)?.getValue() ?? changes[path]?.content ?? originals.get(path)
const loadSearchTexts = async () => {
  const round = ++searchRound
  const queue = searchPaths.value.filter((path) => textOf(path) === undefined && !skippedTexts.has(path))
  search.pending = queue.length
  const worker = async () => {
    while (queue.length && round === searchRound) {
      const path = queue.shift()
      try {
        const file = await moduleApi.file(props.packageId, path, branch.value)
        const raw = !file ? null : file.encoding === 'text' ? file.content : decode(file.content)
        if (round !== searchRound) return
        if (raw === null || raw.length > settings.maxFileKb * 1024 || raw.includes('\0')) skippedTexts.add(path)
        else if (!originals.has(path)) originals.set(path, raw)
      } catch {
        skippedTexts.add(path)
      }
      search.pending = Math.max(0, search.pending - 1)
      searchTick.value++
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
}
watch(() => search.content, (on) => {
  if (on) loadSearchTexts()
  else { searchRound++; search.pending = 0; search.replace = false }
})
watch(fileFilter, (value) => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => { search.query = value }, 200)
})
const searchResults = computed(() => {
  searchTick.value
  if (!search.content || !search.query) return []
  const out = []
  for (const path of searchPaths.value) {
    const text = changes[path]?.content ?? textOf(path)
    if (text === undefined) continue
    const { matches, total } = findMatches(text, search.query, { caseSensitive: search.caseSensitive, limit: 50 })
    if (total) out.push({ path, name: path.split('/').pop(), dir: path.split('/').slice(0, -1).join('/'), matches, total })
  }
  return out
})
const searchTotal = computed(() => searchResults.value.reduce((n, r) => n + r.total, 0))
const toggleFold = (path) => {
  const next = new Set(search.folded)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  search.folded = next
}
const openMatch = async (path, match) => {
  await openFile(path)
  await nextTick()
  if (!editor?.getModel()) return
  editor.revealLineInCenter(match.line)
  editor.setSelection(new monaco.value.Range(match.line, match.column, match.line, match.column + match.length))
  editor.focus()
}
const replaceInFile = (path) => {
  const text = textOf(path)
  if (text === undefined) return 0
  const { text: next, count } = replaceAllIn(text, search.query, search.replacement, { caseSensitive: search.caseSensitive })
  if (!count) return 0
  const model = models.get(`file:${path}`)
  if (model) model.pushEditOperations([], [{ range: model.getFullModelRange(), text: next }], () => null)
  else {
    const original = originals.get(path)
    if (changes[path]?.action === 'create') changes[path] = { action: 'create', content: next }
    else if (original === next) delete changes[path]
    else changes[path] = { action: 'update', content: next }
  }
  searchTick.value++
  return count
}
const replaceEverywhere = () => {
  let count = 0
  let touched = 0
  for (const { path } of searchResults.value) {
    const n = replaceInFile(path)
    if (n) { count += n; touched++ }
  }
  if (count) say(tr('replace_done', { n: count, files: touched }), 'success')
}
const metamodels = computed(() => editableMetamodels(trial.value?.metamodels ?? []))
const editedInstances = computed(() => new Set(changedFromSeed(trial.value?.metamodels ?? [], instances)))
const modelDraft = reactive({})
const modelsUnsaved = computed(() => Object.keys(modelDraft).length > 0)
const shownInstances = computed(() => ({ ...instances, ...modelDraft }))
const shownEdited = computed(() => new Set(changedFromSeed(trial.value?.metamodels ?? [], shownInstances.value)))
const clearModelDraft = () => { for (const name of Object.keys(modelDraft)) delete modelDraft[name] }
const featureList = computed(() => (trial.value?.features ?? []).slice(1))
const featureTree = computed(() => treeFrom(trial.value?.featureModel))
const effectiveFeatures = computed(() => (featureTree.value ? completeTree(featureTree.value, selected.value) : selected.value))
const featureTotal = computed(() => (featureTree.value ? featureTree.value.byName.size : featureList.value.length))
const featureIssues = computed(() => (featureTree.value ? groupProblems(featureTree.value, effectiveFeatures.value).length + brokenConstraints(featureTree.value, effectiveFeatures.value).length : 0))
const draft = ref(null)
const autoHere = ref(false)
const shownSelection = computed(() => draft.value ?? selected.value)
const draftEffective = computed(() => (featureTree.value ? completeTree(featureTree.value, shownSelection.value) : shownSelection.value))
const draftIssues = computed(() => (featureTree.value ? groupProblems(featureTree.value, draftEffective.value).length + brokenConstraints(featureTree.value, draftEffective.value).length : 0))
const sameSet = (a, b) => a.size === b.size && [...a].every((name) => b.has(name))
const setDraft = (next) => { draft.value = sameSet(next, selected.value) ? null : next }
const hereFeatures = ref([])
const onlyFile = ref(false)

const annotationTable = ref({})
const ignoreList = ref([])
const loadAnnotationTable = async () => {
  try {
    const file = await moduleApi.file(props.packageId, '.linea/config/config.json', branch.value)
    const text = !file ? '' : file.encoding === 'text' ? file.content : decode(file.content)
    annotationTable.value = delimiterTable(text || '{}')
    try {
      const ignore = JSON.parse(text || '{}').ignore
      ignoreList.value = Array.isArray(ignore) ? ignore : []
    } catch {
      ignoreList.value = []
    }
  } catch {
    annotationTable.value = {}
    ignoreList.value = []
  }
}
const fileRegions = shallowRef([])
const conditionValues = shallowRef(new Map())
const featureColors = computed(() => colorMap([...(featureTree.value ? allFeatures(featureTree.value).map((f) => f.name) : featureList.value.map((f) => f.name)), ...fileRegions.value.flatMap((r) => r.features)]))
const colorableTab = (tab) => Boolean(tab) && (tab.kind === 'file' || tab.kind === 'other' || (tab.kind === 'view' && Boolean(tab.from)))
const featureLooks = new Map()
let featureSheet = null
const featureLookClass = (run) => {
  const key = `${run.key}|${JSON.stringify(run.chain.map((r) => r.features.map((f) => featureColors.value[f])))}`
  let n = featureLooks.get(key)
  if (n === undefined) {
    n = featureLooks.size
    featureLooks.set(key, n)
    if (!featureSheet) {
      featureSheet = document.createElement('style')
      featureSheet.dataset.mce = 'features'
      document.head.appendChild(featureSheet)
    }
    const look = lookOf(run.chain, run.marker, featureColors.value)
    featureSheet.appendChild(document.createTextNode(`.mce-fbg-${n}{background:${look.background}}.mce-fmg-${n}{background:${look.margin}}\n`))
  }
  return n
}
const regionHover = (chain, off) => {
  const parts = chain.map((r) => (r.elseOf !== undefined && r.plainElse ? `${tr('fc_else')} **${r.elseOf || '…'}**` : `**${r.expression || '…'}**`))
  return `${parts.join(' › ')}\n\n${off ? tr('fc_off') : tr('fc_on')}`
}
const featureDecorations = (model, M) => {
  const tab = activeTab.value
  if (!colorableTab(tab)) {
    fileRegions.value = []
    return []
  }
  const text = model.getValue()
  const regions = parseAnnotations(text, { delimiters: delimitersFor(tab.path, annotationTable.value) })
  fileRegions.value = regions
  if (!regions.length) return []
  const enabled = effectiveFeatures.value
  const known = conditionValues.value
  const spans = inactiveSpans(regions, enabled, known)
  const offLines = new Set()
  for (const span of spans) {
    const a = model.getPositionAt(span.from).lineNumber
    const b = model.getPositionAt(span.to).lineNumber
    for (let line = a; line <= b; line++) offLines.add(line)
  }
  const dark = document.documentElement.classList.contains('dark') || document.body.classList.contains('dark')
  const out = []
  for (const run of decorationRuns(regions, model.getLineCount())) {
    const n = featureLookClass(run)
    const inner = run.chain[run.chain.length - 1]
    const off = offLines.has(run.from) && offLines.has(run.to)
    out.push({
      range: new M.Range(run.from, 1, run.to, model.getLineMaxColumn(run.to)),
      options: {
        isWholeLine: true,
        className: `mce-fbg-${n}`,
        linesDecorationsClassName: `mce-fmg-${n} mce-fmg`,
        hoverMessage: { value: regionHover(run.chain, off) },
        overviewRuler: { color: css(featureColors.value[inner.features[0]] ?? FALLBACK, 0.9), position: M.editor.OverviewRulerLane.Right },
      },
    })
    if (run.marker) out.push({ range: new M.Range(run.from, 1, run.to, model.getLineMaxColumn(run.to)), options: { inlineClassName: dark ? 'mce-fmarker mce-fmarker--dark' : 'mce-fmarker mce-fmarker--light' } })
  }
  const states = regionStates(regions, enabled, known)
  for (const region of debugShowing.value ? [] : regions) {
    const state = states.get(region)
    if (typeof state !== 'boolean' || region.startLine > model.getLineCount()) continue
    const column = model.getLineMaxColumn(region.startLine)
    out.push({ range: new M.Range(region.startLine, column, region.startLine, column), options: { showIfCollapsed: true, after: { content: `  ${state}`, inlineClassName: `mce-fstate mce-fstate--${state ? 'on' : 'off'}` } } })
  }
  for (const span of spans) {
    const a = model.getPositionAt(span.from)
    const b = model.getPositionAt(span.to)
    out.push({ range: new M.Range(a.lineNumber, a.column, b.lineNumber, b.column), options: { inlineClassName: 'mce-foff' } })
  }
  return out
}

const currentFile = computed(() => (activeTab.value?.kind === 'file' ? activeTab.value.path : null))
const crumbs = computed(() => (activeTab.value && activeTab.value.kind !== 'result' ? activeTab.value.path.split('/') : []))

const delimiters = computed(() => ({ start: trial.value?.cips?.start ?? '/*→', end: trial.value?.cips?.end ?? '←*/' }))
const allCompositions = computed(() => trial.value?.cips?.compositions ?? [])

const sourcePath = computed(() => {
  const tab = activeTab.value
  if (!tab) return null
  if (tab.kind === 'file') return tab.path
  if ((tab.kind === 'view' || tab.kind === 'other') && cipKindOf(tab.path)) return tab.path
  return null
})
const composition = computed(() => compositionOf(allCompositions.value, location.value, sourcePath.value))
const members = computed(() => membersOf(composition.value, location.value))
const packageIdOf = (from) => packages.value.find((p) => p.location === from)?.id ?? null
const canEdit = (from) => from === location.value || packageIdOf(from) != null
const contributors = computed(() => {
  const cip = composition.value
  return new Set(cip ? [cip.main?.from, ...cip.fragments.filter((f) => !f.outside).map((f) => f.from)].filter(Boolean) : [])
})
const trialModules = computed(() => {
  const listed = trial.value?.modules ?? []
  const byLocation = new Map(listed.map((m) => [m.location, m]))
  const requirers = (from) => (byLocation.get(from)?.requiredBy ?? []).filter((by) => by !== from)
  const row = (from) => ({ from, name: shortName(from), requiredBy: requirers(from), contributes: contributors.value.has(from) })
  const added = new Set(alongside.value)
  return {
    self: location.value ? row(location.value) : null,
    required: listed.map((m) => m.location).filter((from) => from !== location.value && !added.has(from) && !leaving.value.has(from)).map(row),
    added: alongside.value.map(row),
    total: new Set([...listed.map((m) => m.location).filter((from) => !leaving.value.has(from)), ...alongside.value]).size || alongside.value.length,
  }
})
const toAdd = ref(null)
const addable = computed(() => {
  const inside = new Set([location.value, ...(trial.value?.modules ?? []).map((m) => m.location), ...alongside.value])
  return packages.value
    .filter((p) => p.location && p.latest && !p.unavailable && !inside.has(p.location) && needed.value.includes(p.location))
    .map((p) => ({ from: p.location, name: p.name || shortName(p.location) }))
    .sort((a, b) => a.name.localeCompare(b.name))
})
const addOne = async () => {
  const from = toAdd.value
  if (!from) return
  toAdd.value = null
  await includeModules([from])
}
const requirerNames = (list) => list.map((from) => (from === location.value ? tr('mods_this') : shortName(from))).join(', ')
const moduleLabel = (from) => (from === location.value ? `${shortName(from)} · ${tr('cip_this_module')}` : shortName(from))
const otherKey = (from, path) => `other:${from}|${path}`
const pendingOf = (m) => (m.from === location.value ? changes[m.path] : others[m.from]?.[m.path]) ?? null
const isOpenMember = (m) => {
  const tab = activeTab.value
  return Boolean(tab) && tab.path === m.path && (tab.kind === 'file' ? location.value : tab.from) === m.from
}

const signature = () => JSON.stringify([Object.entries(changes).map(([p, c]) => [p, c.action, c.content ?? '']), othersList(), { ...instances }, [...selected.value].sort(), [...alongside.value].sort()])
const stale = computed(() => Boolean(lastRun.value) && runSignature.value !== signature())
const configSignature = () => JSON.stringify([{ ...instances }, [...effectiveFeatures.value].sort(), [...alongside.value].sort()])
const runConfig = ref(null)
const configChanged = computed(() => Boolean(lastRun.value) && runFor.value === debugKey.value && runConfig.value !== null && runConfig.value !== configSignature())
const composeSignature = () => JSON.stringify([Object.entries(changes).map(([p, c]) => [p, c.action, c.content ?? '']), othersList(), [...alongside.value].sort()])
const compStale = computed(() => composedAs.value !== null && composedAs.value !== composeSignature())

const compMain = computed(() => members.value.find((m) => m.kind === 'main') ?? null)
const compFragments = computed(() => members.value.filter((m) => m.kind === 'fragment'))
const compDialog = ref(false)
const compSegments = computed(() => (compText.value === null ? null : originsOf(composition.value, delimiters.value.start, delimiters.value.end)))
const compOrigins = computed(() => {
  const list = []
  const seen = new Set()
  let tone = 0
  for (const segment of compSegments.value ?? []) {
    const key = `${segment.from}|${segment.path}`
    if (seen.has(key)) continue
    seen.add(key)
    list.push({ key, from: segment.from, path: segment.path, kind: segment.kind, tone: segment.kind === 'main' ? 'main' : (tone++ % 8) })
  }
  return list
})
const compMap = computed(() => {
  const cip = composition.value
  if (!cip?.main || compText.value === null) return null
  const { text, pieces } = spliceWithOrigins({ main: cip.main, fragments: cip.fragments ?? [], start: delimiters.value.start, end: delimiters.value.end })
  return text === compText.value ? lineMap(text, pieces) : null
})
const compDebugShown = computed(() => dock.compDebug && Boolean(compMap.value))
const compOrigin = (source) => {
  const key = `${source.from}|${source.path}`
  const tone = compOrigins.value.find((origin) => origin.key === key)?.tone ?? 'main'
  return { key, label: `${shortName(source.from)} · ${source.path.split('/').pop()}`, color: ORIGIN_COLORS[tone] ?? ORIGIN_COLORS.main }
}
const jumpFromComp = async (source) => {
  if (sameFile(source)) return jumpToLine(source.line)
  const cip = composition.value
  const entry = [cip?.main, ...(cip?.fragments ?? [])].find((m) => m && m.from === source.from && m.path === source.path)
  if (!entry) return
  await openCipFile(entry)
  await nextTick()
  jumpToLine(source.line)
}
const compOutsideList = computed(() => [...new Set(members.value.filter((m) => m.outside).map((m) => shortName(m.from)))])
const compOutside = computed(() => compOutsideList.value.join(', '))
const compOutsideCount = computed(() => compOutsideList.value.length)
const openFromComp = (entry, options) => {
  compDialog.value = false
  return openCipFile(entry, options)
}
const compText = computed(() => (composition.value?.main ? composition.value.spliced ?? '' : null))
const needed = computed(() => {
  const cip = composition.value
  if (!cip) return []
  const outside = [...(cip.main?.outside ? [cip.main.from] : []), ...cip.fragments.filter((f) => f.outside).map((f) => f.from)]
  return [...new Set(outside)].filter((from) => !alongside.value.includes(from))
})
const derivation = computed(() => fileDerivation.value)
const derivedEmpty = computed(() => fileDerivation.value.state === 'ok' && !String(fileDerivation.value.text ?? '').trim())
const fileDerivation = computed(() => {
  const path = sourcePath.value
  if (!path) return { state: 'pick' }
  const cip = composition.value
  const label = (cip?.target ?? path).split('/').pop()
  if (!lastRun.value || runFor.value !== debugKey.value) return { state: 'run', label }
  const made = derivedOf(cip?.main?.path ?? path, lastRun.value.files) ?? derivedOf(path, lastRun.value.files)
  if (made) return { state: 'ok', path: made, text: lastRun.value.contents?.[made] ?? '', label }
  return { state: cip?.main?.outside ? 'outside' : 'none', label }
})
const shownFeatures = computed(() => {
  const filter = featureFilter.value.trim().toLowerCase()
  return filter ? featureList.value.filter((f) => f.name.toLowerCase().includes(filter)) : featureList.value
})

const changeList = () => Object.entries(changes).map(([path, c]) => ({ path, action: c.action, ...(c.action === 'delete' ? {} : { content: c.content }) }))
function othersList() {
  return Object.entries(others)
    .map(([from, bucket]) => ({ location: from, changes: Object.entries(bucket).map(([path, c]) => ({ path, action: c.action, content: c.content })) }))
    .filter((group) => group.changes.length > 0)
}

const ask = ({ title, text, accept }) => new Promise((resolve) => {
  Object.assign(askDialog, { open: true, title, text, accept, resolve })
})
const answer = (value) => {
  askDialog.open = false
  askDialog.resolve?.(value)
  askDialog.resolve = null
}

const say = (text, severity = 'error') => {
  notice.value = { text, severity }
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { notice.value = null }, severity === 'error' ? 10000 : 5000)
}

const SCEN_KEY = () => `module-code-editor:scenarios:${props.packageId}`
const scenarios = reactive(scen.read((() => { try { return globalThis.localStorage?.getItem(SCEN_KEY()) } catch { return null } })()))
const scenName = ref('')
const scenOpen = ref(false)
const persistScenarios = () => { try { globalThis.localStorage?.setItem(SCEN_KEY(), JSON.stringify({ recent: scenarios.recent, saved: scenarios.saved })) } catch { return false } return true }
const currentSnap = () => scen.snapshot({ features: [...selected.value], models: { ...instances }, alongside: alongside.value })
const scenWords = (snap) => scen.describe(snap, {
  features: (n) => tr('scen_features', { n }),
  models: (n) => tr('scen_models', { n }),
  modules: (n) => tr('scen_modules', { n }),
  edited: (models) => changedFromSeed(trial.value?.metamodels ?? [], models).length,
})
const currentWords = computed(() => scenWords(currentSnap()))
const recordScenario = () => {
  const snap = currentSnap()
  if (scenarios.recent[scenarios.cursor] && scen.same(scenarios.recent[scenarios.cursor], snap)) return
  Object.assign(scenarios, scen.record(scenarios, snap))
  persistScenarios()
}
let scenTimer = null
const storeConfig = () => writeStored(props.packageId, { models: { ...instances }, features: [...selected.value], alongside: [...alongside.value] })
const remember = () => {
  storeConfig()
  clearTimeout(scenTimer)
  scenTimer = setTimeout(recordScenario, 800)
}
const applyScenario = async (snap) => {
  scenOpen.value = false
  clearTimeout(scenTimer)
  if (!sameSet(new Set(alongside.value), new Set(snap.alongside))) {
    alongside.value = [...snap.alongside]
    changingModules.value = true
    try { await loadTrial() } finally { changingModules.value = false }
  }
  const known = new Set(featureList.value.map((f) => f.name))
  selected.value = new Set(snap.features.filter((name) => known.has(name)))
  Object.assign(instances, instancesFrom(trial.value?.metamodels ?? [], snap.models))
  storeConfig()
  say(tr('scen_applied'), 'success')
  deriveQueued.value = true
}
const pickRecent = (index) => { scenarios.cursor = index; applyScenario(scenarios.recent[index]) }
const pickSaved = (item) => applyScenario(item.snap)
const saveScenario = () => {
  const name = scenName.value.trim()
  const saved = scen.save(scenarios.saved, name, currentSnap())
  if (saved === scenarios.saved) return
  scenarios.saved = saved
  persistScenarios()
  say(tr('scen_saved', { name }), 'success')
  scenName.value = ''
}
const dropScenario = (name) => { scenarios.saved = scen.remove(scenarios.saved, name); persistScenarios() }
const onScenOut = (event) => { if (!event.currentTarget.contains(event.relatedTarget)) scenOpen.value = false }

let trialAsked = 0
let trialInFlight = Promise.resolve(true)
const loadTrial = () => {
  trialInFlight = loadTrialNow()
  return trialInFlight
}
const loadTrialNow = async () => {
  const asked = ++trialAsked
  const composing = composeSignature()
  trialLoading.value = true
  try {
    const answerOf = await moduleApi.trial(props.packageId, { ref: branch.value, changes: changeList(), others: othersList(), alongside: [...alongside.value] })
    if (asked !== trialAsked) return false
    composedAs.value = composing
    const known = trial.value !== null
    trial.value = answerOf
    if (!known) {
      const stored = readStored(props.packageId)
      Object.assign(instances, instancesFrom(answerOf.metamodels, stored.models))
      selected.value = new Set(featuresFrom(answerOf.features, answerOf.selected, stored.features))
      if (!scenarios.recent.length) recordScenario()
    } else {
      const merged = instancesFrom(answerOf.metamodels, instances)
      for (const name of Object.keys(instances)) if (!(name in merged)) delete instances[name]
      Object.assign(instances, merged)
    }
    if (answerOf.ok === false) { runDiagnostics.value = answerOf.diagnostics ?? []; runFor.value = null }
    return true
  } catch (error) {
    if (asked === trialAsked) say(messageOf(error))
    return false
  } finally {
    if (asked === trialAsked) trialLoading.value = false
  }
}

const start = async () => {
  loading.value = true
  failure.value = null
  try {
    const [info, list] = await Promise.all([moduleApi.info(props.packageId), moduleApi.branches(props.packageId)])
    branches.value = list.map((b) => (typeof b === 'string' ? b : b.name))
    branch.value = info.defaultBranch ?? branches.value[0] ?? 'main'
    files.value = await moduleApi.files(props.packageId, branch.value)
    loadAnnotationTable().then(refreshDecorations)
    const stored = readStored(props.packageId)
    alongside.value = Array.isArray(stored.alongside) ? stored.alongside.filter((from) => typeof from === 'string') : []
    if (opened.value) opened.value = { ...opened.value, alongside: [...alongside.value] }
    moduleApi.packages().then((list) => { packages.value = list }).catch(() => {})
    await loadTrial()
  } catch (error) {
    failure.value = messageOf(error)
  } finally {
    loading.value = false
  }
}

const modelFor = (key, text, path, { editable = false } = {}) => {
  const M = monaco.value
  const uri = M.Uri.parse(`inmemory:///mce/${encodeURIComponent(key)}`)
  let model = M.editor.getModel(uri)
  if (!model) {
    model = M.editor.createModel(text, languageOf(path), uri)
    if (editable) model.onDidChangeContent(() => onEdit(key, model))
  } else if (model.getValue() !== text) model.setValue(text)
  models.set(key, model)
  return model
}

const onEdit = (key, model) => {
  const text = model.getValue()
  if (key.startsWith('other:')) {
    const rest = key.slice('other:'.length)
    const at = rest.indexOf('|')
    const from = rest.slice(0, at)
    const path = rest.slice(at + 1)
    if (otherOriginals.get(rest) === text) {
      if (others[from]) delete others[from][path]
      if (others[from] && !Object.keys(others[from]).length) delete others[from]
    } else {
      if (!others[from]) others[from] = {}
      others[from][path] = { action: 'update', content: text }
    }
    refreshDecorations()
    return
  }
  const path = key.slice('file:'.length)
  const original = originals.get(path)
  if (original === undefined) changes[path] = { action: 'create', content: text }
  else if (original === text) delete changes[path]
  else changes[path] = { action: 'update', content: text }
  refreshDecorations()
}

let tips = []
const fence = (code, path) => {
  const ticks = '`'.repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)))
  return `${ticks}${languageOf(path) ?? ''}\n${code}\n${ticks}`
}
const tipTargets = (name) => {
  const tab = activeTab.value
  const cip = composition.value
  if (!tab || !cip) return { kind: null, list: [] }
  const from = tab.from ?? location.value
  if (cip.main && cip.main.from === from && cip.main.path === tab.path) {
    return { kind: 'main', list: cip.fragments.map((f) => ({ entry: f, blocks: blocksOf(f.text, name, delimiters.value) })).filter((f) => f.blocks.length) }
  }
  return { kind: 'fragment', list: cip.main ? [{ entry: cip.main, blocks: [] }] : [] }
}
const tipHover = (name) => {
  const { kind, list } = tipTargets(name)
  if (kind === 'fragment') {
    return list.length ? `${tr('tip_goes_in', { module: shortName(list[0].entry.from) })} \`${list[0].entry.path}\`\n\n${tr('tip_click_main')}` : tr('tip_no_main')
  }
  if (!list.length) return `**${name}** · ${tr('tip_nobody')}`
  const parts = list.map(({ entry, blocks }) => `**${shortName(entry.from)}** · \`${entry.path}\`${entry.outside ? ` · ${tr('cip_outside')}` : ''}\n\n${fence(blocks.join('\n\n'), entry.path)}`)
  return `${tr('tip_gives', { name })}\n\n${parts.join('\n\n---\n\n')}\n\n${list.length > 1 ? tr('tip_click_first') : tr('tip_click')}`
}
const openTip = async (name) => {
  const { list } = tipTargets(name)
  const target = list[0]?.entry
  if (!target) return
  await openCipFile(target)
  await nextTick()
  const model = editor?.getModel()
  if (!model) return
  const match = [...model.getValue().matchAll(markerPattern(delimiters.value))].find((m) => markerName(m[0], delimiters.value) === name)
  if (!match) return
  const at = model.getPositionAt(match.index)
  editor.revealLineInCenter(at.lineNumber)
  editor.setPosition(at)
  editor.focus()
}
const tipAt = (position) => tips.find((tip) => tip.range.containsPosition(position))
const paint = () => {
  const M = monaco.value
  const model = editor?.getModel()
  if (!M || !model) return []
  const text = model.getValue()
  if (text.length > 512 * 1024) return []
  const out = []
  const mark = (pattern, className) => {
    for (const match of text.matchAll(pattern)) {
      const from = model.getPositionAt(match.index)
      const to = model.getPositionAt(match.index + match[0].length)
      out.push({ range: new M.Range(from.lineNumber, from.column, to.lineNumber, to.column), options: { inlineClassName: className } })
    }
  }
  const featureOut = featureDecorations(model, M)
  tips = []
  const tipText = new Map()
  for (const match of text.matchAll(markerPattern(delimiters.value))) {
    const from = model.getPositionAt(match.index)
    const to = model.getPositionAt(match.index + match[0].length)
    const name = markerName(match[0], delimiters.value)
    const range = new M.Range(from.lineNumber, from.column, to.lineNumber, to.column)
    if (!tipText.has(name)) tipText.set(name, tipHover(name))
    tips.push({ range, name })
    out.push({ range, options: { inlineClassName: 'mce-cip-marker mce-tip', hoverMessage: { value: tipText.get(name) } } })
  }
  if (!featureOut.length) mark(ANNOTATION, 'mce-annotation')
  return [...featureOut, ...out]
}

function refreshDecorations() {
  if (!editor) return
  decorations?.clear()
  decorations = editor.createDecorationsCollection(paint())
}

const showTab = async () => {
  await nextTick()
  const tab = activeTab.value
  if (!monaco.value || !tab) return
  editor.updateOptions({ readOnly: tab.kind === 'view' })
  editor.setModel(models.get(tab.key) ?? null)
  refreshDecorations()
  editor.layout()
  editor.focus()
}

watch(active, showTab)

const showPanes = async () => {
  await nextTick()
  if (!monaco.value) return
  const made = derivation.value
  if (resultEditor) {
    if (!dock.open || !dock.derive || made.state !== 'ok') resultEditor.setModel(null)
    else {
      resultEditor.setModel(modelFor(`dock:${made.path}`, made.text ?? '', made.path))
      resultEditor.layout()
    }
  }
  if (compEditor) {
    const text = compText.value
    if (!dock.open || !dock.comp || text === null) compEditor.setModel(null)
    else {
      const target = composition.value.target
      compEditor.setModel(modelFor(`comp:${target}`, text, target))
      compEditor.layout()
    }
  }
}
watch(() => [derivation.value.state, derivation.value.path, derivation.value.text, compText.value, composition.value?.target, dock.open, dock.comp, dock.compDebug, dock.derive, dock.scenario], showPanes)

const openTab = (tab) => {
  if (!tabs.value.some((known) => known.key === tab.key)) tabs.value = [...tabs.value, tab]
  active.value = tab.key
  showTab()
}

const closeTab = (key) => {
  const at = tabs.value.findIndex((tab) => tab.key === key)
  tabs.value = tabs.value.filter((tab) => tab.key !== key)
  if (active.value === key) active.value = tabs.value[Math.max(0, at - 1)]?.key ?? null
}

const moduleOfTab = (tab) => (tab.kind === 'file' ? location.value : tab.from ?? null)
const isCodeTab = (tab) => ['file', 'other', 'view'].includes(tab.kind) && Boolean(moduleOfTab(tab))
const tabLabel = (tab) => {
  if (!isCodeTab(tab)) return tab.label
  const name = tab.path.split('/').pop()
  const twin = tabs.value.some((other) => other.key !== tab.key && isCodeTab(other) && moduleOfTab(other) === moduleOfTab(tab) && other.path.split('/').pop() === name)
  return `${twin ? tab.path.split('/').slice(-2).join('/') : name} (${shortName(moduleOfTab(tab))})`
}
const tabPending = (tab) => (tab.kind === 'file' ? changes[tab.path] : tab.kind === 'other' ? others[tab.from]?.[tab.path] : null) ?? null

const openFile = async (path) => {
  if (changes[path]?.action === 'delete') return
  const key = `file:${path}`
  if (!models.has(key)) {
    let text = changes[path]?.content
    if (text === undefined) {
      try {
        const file = await moduleApi.file(props.packageId, path, branch.value)
        if (!file) throw new Error(path)
        const raw = file.encoding === 'text' ? file.content : decode(file.content)
        if (raw.length > settings.maxFileKb * 1024) return say(tr('too_big', { kb: settings.maxFileKb }))
        if (raw.includes('\0')) return say(tr('not_text'))
        originals.set(path, raw)
        text = raw
      } catch (error) {
        return say(messageOf(error))
      }
    }
    modelFor(key, text, path, { editable: true })
  }
  openTab({ key, kind: 'file', path, label: path.split('/').pop() })
}

const openView = (key, label, text, path, from = null) => {
  modelFor(key, text, path)
  openTab({ key, kind: 'view', path, label, from })
}

const openOther = async (entry) => {
  const key = otherKey(entry.from, entry.path)
  if (!models.has(key)) {
    let text = others[entry.from]?.[entry.path]?.content
    if (text === undefined) {
      try {
        const id = packageIdOf(entry.from)
        if (!otherBranches[entry.from]) otherBranches[entry.from] = (await moduleApi.info(id)).defaultBranch ?? 'main'
        const file = await moduleApi.file(id, entry.path, otherBranches[entry.from])
        if (!file) throw new Error(entry.path)
        text = file.encoding === 'text' ? file.content : decode(file.content)
        otherOriginals.set(`${entry.from}|${entry.path}`, text)
      } catch (error) {
        return say(messageOf(error))
      }
    }
    modelFor(key, text, entry.path, { editable: true })
  }
  closeTab(`foreign:${entry.from}:${entry.path}`)
  openTab({ key, kind: 'other', path: entry.path, from: entry.from, label: entry.path.split('/').pop() })
}

const openCipFile = (entry, { edit = true } = {}) => {
  if (entry.from === location.value) return openFile(entry.path)
  if (edit && canEdit(entry.from)) return openOther(entry)
  if (!edit && tabs.value.some((tab) => tab.key === otherKey(entry.from, entry.path))) { active.value = otherKey(entry.from, entry.path); return showTab() }
  return openView(`foreign:${entry.from}:${entry.path}`, entry.path.split('/').pop(), entry.text, entry.path, entry.from)
}

const openFileOrCreate = async (path) => {
  if (files.value.includes(path) || changes[path]) return openFile(path)
  changes[path] = { action: 'create', content: '' }
  modelFor(`file:${path}`, '', path, { editable: true })
  return openTab({ key: `file:${path}`, kind: 'file', path, label: path.split('/').pop() })
}

const pathProblem = (value) => {
  if (!value || value.endsWith('/') || value.startsWith('/') || value.split('/').some((part) => part === '..' || part === '.' || part === '')) return tr('path_invalid')
  if (files.value.includes(value) || (changes[value] && changes[value].action !== 'delete')) return tr('path_taken')
  return ''
}

const askNewFile = () => {
  Object.assign(newFile, { open: true, value: 'code/' })
  nextTick(() => newFileInput.value?.$el?.focus?.())
}
const confirmNewFile = async () => {
  const value = newFile.value.trim()
  const problem = pathProblem(value)
  if (problem) return say(problem)
  newFile.open = false
  await openFileOrCreate(value)
}

const askPath = (from) => Object.assign(pathDialog, { open: true, value: from, from, error: null })

const confirmPath = async () => {
  const value = pathDialog.value.trim()
  const problem = pathProblem(value)
  if (problem) { pathDialog.error = problem; return }
  const from = pathDialog.from
  pathDialog.open = false
  await openFile(from)
  const text = models.get(`file:${from}`)?.getValue() ?? ''
  await removeFile(from)
  changes[value] = { action: 'create', content: text }
  modelFor(`file:${value}`, text, value, { editable: true })
  return openTab({ key: `file:${value}`, kind: 'file', path: value, label: value.split('/').pop() })
}

const dropModel = (key) => {
  models.get(key)?.dispose()
  models.delete(key)
}

const removeFile = async (path) => {
  const key = `file:${path}`
  closeTab(key)
  dropModel(key)
  if (files.value.includes(path)) changes[path] = { action: 'delete' }
  else delete changes[path]
}

const filterFolder = (index) => { fileFilter.value = `${crumbs.value.slice(0, index + 1).join('/')}/` }

const sameText = (a, b) => String(a ?? '').replace(/\r\n/g, '\n') === String(b ?? '').replace(/\r\n/g, '\n')
const draftInstance = (name, text) => {
  if (sameText(instances[name], text)) delete modelDraft[name]
  else modelDraft[name] = text
  modelCheck.value = null
}
const resetInstance = (name) => {
  const seed = metamodels.value.find((m) => m.name === name)?.seed ?? ''
  draftInstance(name, seed)
  modelsPanel.value?.setText(name, seed)
}

const modelsPanel = ref(null)
const modelCheck = ref(null)
const checkingModels = ref(false)
const setInstance = (name, text) => {
  if (name in modelDraft ? modelDraft[name] === text : sameText(instances[name], text)) return
  draftInstance(name, text)
}
const featureContext = shallowRef(null)
let contextAsked = 0
let contextTimer = null
const contextSignature = () => JSON.stringify([trial.value?.ok === false ? null : trial.value?.location, branch.value, { ...instances }, [...effectiveFeatures.value].sort(), [...alongside.value].sort(), Object.entries(changes).filter(([path]) => path.startsWith('.linea/')).map(([path, c]) => [path, c.action, c.content ?? ''])])
const loadFeatureContext = async () => {
  if (!trial.value || trial.value.ok === false) return
  const asked = ++contextAsked
  try {
    const answer = await moduleApi.checkModels(props.packageId, {
      ref: branch.value,
      changes: changeList(),
      others: othersList(),
      alongside: [...alongside.value],
      models: { ...instances },
      features: [...effectiveFeatures.value],
    })
    if (asked === contextAsked) featureContext.value = answer?.ok ? answer.context ?? null : null
  } catch {
    if (asked === contextAsked) featureContext.value = null
  }
}
watch(contextSignature, () => {
  clearTimeout(contextTimer)
  contextTimer = setTimeout(loadFeatureContext, 800)
})

let conditionsAsked = 0
let conditionsTimer = null
const fileConditions = computed(() => [...new Set(fileRegions.value.map((r) => r.condition).filter((c) => typeof c === 'string' && c))].sort())
const evaluateConditions = async () => {
  const context = featureContext.value
  const conditions = fileConditions.value
  const asked = ++conditionsAsked
  if (!context || !conditions.length) {
    if (conditionValues.value.size) { conditionValues.value = new Map(); refreshDecorations() }
    return
  }
  const result = await runSandboxed({ transformation: context.transformation, extraJs: context.extraJs, spec: { ...context.spec, features: [...effectiveFeatures.value] }, conditions })
  if (asked !== conditionsAsked) return
  conditionValues.value = new Map(result?.ok ? Object.entries(result.values ?? {}) : [])
  refreshDecorations()
}
watch([featureContext, () => fileConditions.value.join('\u0000'), () => [...effectiveFeatures.value].join('|')], () => {
  clearTimeout(conditionsTimer)
  conditionsTimer = setTimeout(evaluateConditions, 250)
})

const debug = reactive({ result: null, forKey: null, running: false, ms: 0, selected: 0 })
let debugAsked = 0
let debugDecor = null
const debugKey = computed(() => (composition.value?.main ? `cip:${composition.value.target}` : activeTab.value?.key ?? null))
const debugResult = computed(() => (debug.result && debug.forKey === debugKey.value ? debug.result : null))
const debugMode = computed(() => dock.debug && Boolean(debugResult.value))
const debugShowing = computed(() => dock.open && dock.derive && debugMode.value)
const debugOutputs = computed(() => debugResult.value?.outputs ?? [])
const debugOutput = computed(() => debugOutputs.value[Math.min(debug.selected, Math.max(0, debugOutputs.value.length - 1))] ?? null)
const DATA_METHODS = new Set(['find', 'map', 'filter', 'forEach', 'some', 'every', 'reduce', 'flatMap', 'length', 'includes', 'indexOf', 'join', 'slice', 'push', 'split', 'toLowerCase', 'toUpperCase', 'sort', 'concat', 'keys', 'values', 'entries', 'trim', 'replace', 'startsWith', 'endsWith', 'toString'])
const memberText = (member) => models.get(member.from === location.value ? `file:${member.path}` : otherKey(member.from, member.path))?.getValue() ?? member.text ?? ''
const debugSource = () => {
  const tab = activeTab.value
  if (!tab) return { text: '', map: null }
  const cip = composition.value
  if (cip?.main) {
    const { text, pieces } = spliceWithOrigins({
      main: { ...cip.main, text: memberText(cip.main) },
      fragments: cip.fragments.filter((f) => !f.outside).map((f) => ({ ...f, text: memberText(f) })),
      start: delimiters.value.start,
      end: delimiters.value.end,
    })
    return { text, map: lineMap(text, pieces) }
  }
  return { text: models.get(tab.key)?.getValue() ?? '', map: null }
}
const debugMap = shallowRef(null)
const debugPath = computed(() => {
  const tab = activeTab.value
  if (!tab) return ''
  return composition.value?.main ? composition.value.main.path : tab.path
})
const sameFile = (origin) => {
  const tab = activeTab.value
  return Boolean(origin && tab && origin.from === (tab.from ?? location.value) && origin.path === tab.path)
}
const toEditorLine = (line) => {
  if (!debugMap.value) return line
  const origin = debugMap.value[line]
  return sameFile(origin) ? origin.line : null
}
const toDebugLine = (line) => {
  const map = debugMap.value
  if (!map) return line
  const found = map.findIndex((origin) => sameFile(origin) && origin.line === line)
  return found > 0 ? found : 0
}
const debugLineText = (line) => {
  const origin = debugMap.value?.[line]
  if (!origin) return tr('pv_template_line', { n: line })
  return sameFile(origin) ? tr('pv_template_line', { n: origin.line }) : tr('pv_line_in', { n: origin.line, module: shortName(origin.from) })
}
const ORIGIN_COLORS = { main: '#94a3b8', 0: '#3b82f6', 1: '#f59e0b', 2: '#10b981', 3: '#ec4899', 4: '#8b5cf6', 5: '#ef4444', 6: '#14b8a6', 7: '#84cc16' }
const debugTones = computed(() => new Map(compOrigins.value.map((origin) => [origin.key, origin.tone])))
const debugOrigin = (row) => {
  const map = debugMap.value
  if (!map) return null
  const origin = row.sources.map((source) => map[source.line]).find(Boolean)
  if (!origin) return null
  const key = `${origin.from}|${origin.path}`
  const tone = debugTones.value.get(key) ?? 'main'
  return { key, label: `${shortName(origin.from)} · ${origin.path.split('/').pop()}`, color: ORIGIN_COLORS[tone] ?? ORIGIN_COLORS.main }
}
const debugLineShort = (line) => {
  const origin = debugMap.value?.[line]
  if (!origin) return String(line)
  return sameFile(origin) ? String(origin.line) : `${origin.line}↗`
}
const probePaths = (text) => {
  const tab = activeTab.value
  if (!tab) return []
  const found = new Set()
  for (const operator of parseOperators(text, { delimiters: delimitersFor(debugPath.value, annotationTable.value) })) {
    for (const match of String(operator.code ?? '').matchAll(/\bdata((?:\??\.[A-Za-z_$][\w$]*)+)/g)) {
      const parts = match[1].replace(/\?/g, '').split('.').filter(Boolean)
      const cut = parts.findIndex((part) => DATA_METHODS.has(part))
      const path = (cut < 0 ? parts : parts.slice(0, cut)).join('.')
      if (path) found.add(path)
    }
  }
  return [...found].slice(0, 40)
}
const debugInput = (text) => {
  const target = targetOf(debugPath.value).replace(/^code\//, '')
  const slash = target.lastIndexOf('/')
  const context = featureContext.value
  return {
    text,
    fileName: target.slice(slash + 1),
    basePath: slash < 0 ? '' : target.slice(0, slash),
    delimiters: delimitersFor(debugPath.value, annotationTable.value),
    features: [...effectiveFeatures.value],
    ...(context ? { spec: { ...context.spec, features: [...effectiveFeatures.value] }, transformation: context.transformation } : { data: {} }),
    extraJS: context?.extraJs ?? '',
    probe: probePaths(text),
    debug: true,
  }
}
const refreshDebugDecorations = () => {
  const model = editor?.getModel()
  const M = monaco.value
  if (!model || !M) return
  const result = debugShowing.value ? debugResult.value : null
  const list = []
  for (const mark of Object.values(result?.marks ?? {})) {
    const line = mark.line ? toEditorLine(mark.line) : null
    if (!line || line > model.getLineCount() || mark.kind === 'close') continue
    let text = ''
    let cls = 'mce-dbg'
    if (mark.hits === 0) { text = tr('dbg_not_run'); cls = 'mce-dbg mce-dbg--off' }
    else if (mark.kind === 'echo') text = `→ ${mark.value}${mark.hits > 1 ? ` (×${mark.hits})` : ''}`
    else if (mark.kind === 'if') text = `→ ${mark.value}${mark.hits > 1 ? ` (${mark.trues}/${mark.hits})` : ''}`
    else if (mark.vars) text = `${Object.entries(mark.vars).map(([k, v]) => `${k} = ${v}`).join(', ')}${mark.hits > 1 ? ` (×${mark.hits})` : ''}`
    else if (mark.hits > 1) text = `×${mark.hits}`
    if (!text) continue
    const column = model.getLineMaxColumn(line)
    list.push({ range: new M.Range(line, column, line, column), options: { showIfCollapsed: true, after: { content: `  ${text.length > 140 ? `${text.slice(0, 140)}…` : text}`, inlineClassName: cls } } })
  }
  debugDecor ??= editor.createDecorationsCollection()
  debugDecor.set(list)
  const failure = result && !result.ok ? result.error : null
  const failureLine = failure?.line ? toEditorLine(failure.line) : null
  M.editor.setModelMarkers(model, 'mce-debug', failureLine && failureLine <= model.getLineCount()
    ? [{ severity: M.MarkerSeverity.Error, message: `${failure.message}${failure.hint ? `\n${failure.hint}` : ''}`, startLineNumber: failureLine, endLineNumber: failureLine, startColumn: 1, endColumn: model.getLineMaxColumn(failureLine) }]
    : [])
}
const runDebug = async () => {
  const tab = activeTab.value
  if (!tab || !editor?.getModel()) return
  highlightLines([])
  const key = debugKey.value
  const asked = ++debugAsked
  debug.running = true
  const started = performance.now()
  const source = debugSource()
  try {
    const result = await runTemplate(debugInput(source.text))
    if (asked !== debugAsked) return
    debug.result = result
    debug.forKey = key
    debugTemplate.value = source.text
    debugMap.value = source.map
    debug.selected = Math.min(debug.selected, Math.max(0, (result.outputs?.length ?? 1) - 1))
  } catch (error) {
    if (asked === debugAsked) { debug.result = { ok: false, outputs: [], marks: {}, trace: [], error: { phase: 'run', message: messageOf(error) } }; debug.forKey = key }
  } finally {
    if (asked === debugAsked) {
      debug.running = false
      debug.ms = Math.round(performance.now() - started)
      refreshDebugDecorations()
      refreshDecorations()
    }
  }
}
const whole = reactive({ open: false, running: false, phase: '', done: 0, total: 0, result: null, ms: 0 })
let wholeStop = false
let wholeSandbox = null
const readOwn = async (path) => {
  const known = textOf(path)
  if (known !== undefined) return known
  const file = await moduleApi.file(props.packageId, path, branch.value)
  const raw = !file ? null : file.encoding === 'text' ? file.content : decode(file.content)
  if (raw === null || raw.length > settings.maxFileKb * 1024 || raw.includes('\0')) return null
  if (!originals.has(path)) originals.set(path, raw)
  return raw
}
const deriveWhole = async () => {
  if (whole.running || changingModules.value) return
  chooseFileFeatures()
  wholeStop = false
  Object.assign(whole, { open: true, running: true, phase: 'read', done: 0, total: 0, result: null })
  const started = performance.now()
  wholeSandbox = openTemplateSandbox()
  const maps = new Map()
  try {
    await loadFeatureContext()
    const context = featureContext.value
    const base = {
      features: [...effectiveFeatures.value],
      ...(context ? { spec: { ...context.spec, features: [...effectiveFeatures.value] }, transformation: context.transformation } : { data: {} }),
      extraJS: context?.extraJs ?? '',
      probe: [],
    }
    const paths = allPaths.value.filter((path) => path.startsWith('code/') && changes[path]?.action !== 'delete' && !ignoredBy(path, ignoreList.value) && cipKindOf(path) !== 'fragment')
    const read = async (path) => {
      const own = await readOwn(path)
      if (own === null || cipKindOf(path) !== 'main') return own
      const cip = compositionOf(allCompositions.value, location.value, path)
      if (!cip?.main) return own
      const fragments = await Promise.all(cip.fragments.filter((f) => !f.outside).map(async (f) => ({ ...f, text: f.from === location.value ? (await readOwn(f.path)) ?? '' : f.text ?? '' })))
      const { text, pieces } = spliceWithOrigins({ main: { ...cip.main, text: own }, fragments, start: delimiters.value.start, end: delimiters.value.end })
      maps.set(path, lineMap(text, pieces))
      return text
    }
    const sandbox = wholeSandbox
    const result = await deriveAll({
      paths,
      read,
      delimitersOf: (path) => delimitersFor(path, annotationTable.value),
      targetOf: (path) => targetOf(path).replace(/^code\//, ''),
      run: (input) => sandbox.run(input),
      base,
      onProgress: ({ phase, done, total }) => Object.assign(whole, { phase, done, total }),
      stopped: () => wholeStop,
    })
    if (result.errors) {
      result.errors = result.errors.map((e) => {
        const origin = e.line ? maps.get(e.path)?.[e.line] : null
        return origin && origin.from === location.value ? { ...e, path: origin.path, line: origin.line } : e
      })
    }
    whole.result = result
  } catch (error) {
    whole.result = { ok: false, files: 0, errors: [{ path: '', phase: 'run', message: messageOf(error), hint: '', line: null }] }
  } finally {
    wholeSandbox?.close()
    wholeSandbox = null
    whole.running = false
    whole.ms = Math.round(performance.now() - started)
  }
}
const stopWhole = () => { wholeStop = true; wholeSandbox?.close() }
watch(() => whole.open, (open) => { if (!open && whole.running) stopWhole() })
const openWholeError = async (error) => {
  if (!error.path) return
  whole.open = false
  await openFile(error.path)
  if (error.line) { await nextTick(); jumpToLine(error.line) }
}
const debugSigned = ref(null)
const debugStale = computed(() => Boolean(debugResult.value) && debugSigned.value !== signature())
const deriving = computed(() => running.value || debug.running)
const deriveAndDebug = async () => {
  if (deriving.value || changingModules.value || !activeTab.value) return
  const key = activeTab.value.key
  debug.running = true
  try {
    await Promise.all([run(), loadFeatureContext()])
  } finally {
    debug.running = false
  }
  if (runError.value || activeTab.value?.key !== key) return
  debugSigned.value = signature()
  await runDebug()
}
watch(() => [dock.open, dock.derive, dock.debug, active.value], () => { refreshDebugDecorations(); refreshDecorations() })
const cursorLine = ref(0)
const debugTemplate = ref('')
const noResultWhy = computed(() => whyNoResult({
  path: composition.value?.target ?? activeTab.value?.path ?? '',
  result: debugResult.value,
  templateText: debugTemplate.value,
  delimiters: delimitersFor(debugPath.value, annotationTable.value),
  ignore: ignoreList.value,
  active: effectiveFeatures.value,
}))
const swatch = (name) => ({ background: css(featureColors.value[name] ?? FALLBACK) })
let litDecor = null
const highlightLines = (debugLines) => {
  const model = editor?.getModel()
  const M = monaco.value
  if (!model || !M) return
  const lines = (debugLines ?? []).map(toEditorLine).filter(Boolean)
  litDecor ??= editor.createDecorationsCollection()
  litDecor.set(lines.filter((line) => line >= 1 && line <= model.getLineCount()).map((line) => ({ range: new M.Range(line, 1, line, 1), options: { isWholeLine: true, className: 'mce-lit', linesDecorationsClassName: 'mce-litbar' } })))
  if (lines?.length) editor.revealLineInCenterIfOutsideViewport(lines[0])
}
const jumpToLine = (line) => {
  if (!editor?.getModel() || !line) return
  editor.revealLineInCenter(line)
  editor.setPosition({ lineNumber: line, column: 1 })
  editor.focus()
}
const jumpToDebugLine = async (debugLine) => {
  const origin = debugMap.value?.[debugLine]
  if (!origin) return jumpToLine(debugLine)
  if (sameFile(origin)) return jumpToLine(origin.line)
  const cip = composition.value
  const entry = [cip?.main, ...(cip?.fragments ?? [])].find((m) => m && m.from === origin.from && m.path === origin.path)
  if (!entry) return
  await openCipFile(entry)
  await nextTick()
  jumpToLine(origin.line)
}

const editableTab = computed(() => {
  const tab = activeTab.value
  return Boolean(tab) && (tab.kind === 'file' || tab.kind === 'other')
})
const tipKind = computed(() => (editableTab.value ? cipKindOf(activeTab.value.path) : null))
const applyText = (text, line) => {
  const model = editor?.getModel()
  if (!model) return
  model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null)
  if (line) {
    editor.revealLineInCenterIfOutsideViewport(line)
    editor.setPosition({ lineNumber: line, column: model.getLineMaxColumn(Math.min(line, model.getLineCount())) })
  }
  editor.focus()
}
const pick = reactive({ open: false, mode: 'feature', text: '', index: 0 })
const pickInput = ref(null)
const pickLines = ref({ startLine: 1, endLine: 1 })
const featureNamesAll = computed(() => (featureTree.value ? allFeatures(featureTree.value).map((f) => f.name).filter((name) => name !== featureTree.value.root?.name) : featureList.value.filter((f) => f.depth > 0).map((f) => f.name)))
const pickItems = computed(() => {
  const query = pick.text.trim()
  const lower = query.toLowerCase()
  if (pick.mode === 'feature') {
    const here = new Set(featuresUsedIn(editor?.getModel()?.getValue() ?? ''))
    const names = [...featureNamesAll.value].sort((a, b) => Number(here.has(b)) - Number(here.has(a)))
    const list = names.filter((name) => !lower || name.toLowerCase().includes(lower)).map((name) => ({ value: name, label: name, color: name, hint: here.has(name) ? tr('ann_here') : '' }))
    const typed = cleanExpression(query)
    if (typed && !featureNamesAll.value.includes(typed)) {
      const unknown = (typed.match(/[A-Za-z_$][\w$]*/g) ?? []).filter((name) => !featureNamesAll.value.includes(name))
      const custom = { value: typed, label: tr('ann_use', { expr: typed }), hint: unknown.length ? tr('ann_unknown', { list: unknown.join(', ') }) : '', warn: unknown.length > 0 }
      if (/[&|!()\s]/.test(typed) || !list.length) list.unshift(custom)
      else list.push(custom)
    }
    return list
  }
  const cip = composition.value
  const taken = tipNamesIn(cip?.main?.text ?? '', delimiters.value)
  if (tipKind.value === 'main') {
    const fresh = nextTipName(cip?.main?.from ?? location.value, [...taken, ...tipNamesIn(editor?.getModel()?.getValue() ?? '', delimiters.value)])
    const name = TIP_NAME.test(query) ? query : fresh
    return [{ value: name, label: tr('ann_tip_new', { name }), hint: tr('ann_tip_point', { line: pickLines.value.startLine }), warn: taken.includes(name) }]
  }
  const points = (cip?.points ?? []).map((point) => point.name)
  const list = points.filter((name) => !lower || name.toLowerCase().includes(lower)).map((name) => {
    const point = cip.points.find((p) => p.name === name)
    const by = [...(point.providers ?? []), ...(point.elsewhere ?? [])].map(shortName)
    return { value: name, label: name, hint: by.length ? tr('ann_tip_filled', { list: by.join(', ') }) : tr('ann_tip_empty') }
  })
  if (TIP_NAME.test(query) && !points.includes(query)) list.push({ value: query, label: tr('ann_tip_new', { name: query }), hint: tr('ann_tip_missing'), warn: true })
  return list
})
watch(() => pick.text, () => { pick.index = 0 })
const openPick = (mode) => {
  if (!editableTab.value || !editor?.getModel()) { say(tr('ann_need_file')); return }
  if (mode === 'tip' && !tipKind.value) { say(tr('ann_tip_need_cip')); return }
  pickLines.value = linesOfSelection(editor.getSelection())
  Object.assign(pick, { open: true, mode, text: '', index: 0 })
  nextTick(() => pickInput.value?.focus())
}
const closePick = () => { pick.open = false; editor?.focus() }
const choosePick = (item) => {
  if (!item) return
  pick.open = false
  const model = editor?.getModel()
  if (!model) return
  const { startLine, endLine } = pickLines.value
  try {
    if (pick.mode === 'feature') {
      applyText(annotateRange(model.getValue(), { startLine, endLine, feature: item.value, delimiters: delimitersFor(activeTab.value.path, annotationTable.value) }), startLine)
    } else if (tipKind.value === 'main') {
      applyText(insertTip(model.getValue(), { line: startLine, name: item.value, delimiters: delimiters.value }), startLine)
    } else {
      applyText(wrapTip(model.getValue(), { startLine, endLine, name: item.value, delimiters: delimiters.value }), startLine)
    }
  } catch {
    say(tr('ann_bad_expression'))
  }
}
const onPickKey = (event) => {
  const count = pickItems.value.length
  if (event.key === 'ArrowDown') { event.preventDefault(); if (count) pick.index = (pick.index + 1) % count }
  else if (event.key === 'ArrowUp') { event.preventDefault(); if (count) pick.index = (pick.index - 1 + count) % count }
  else if (event.key === 'Enter') { event.preventDefault(); choosePick(pickItems.value[pick.index]) }
  else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePick() }
}
const unannotateHere = () => {
  const model = editor?.getModel()
  if (!editableTab.value || !model) { say(tr('ann_need_file')); return }
  const line = editor.getPosition()?.lineNumber ?? 1
  const text = model.getValue()
  if (tipKind.value && tipAtLine(text, line, delimiters.value)) {
    const removed = removeTip(text, { line, delimiters: delimiters.value, pair: tipKind.value === 'fragment' })
    if (removed) { applyText(removed.text, Math.max(1, line - 1)); return }
  }
  try {
    const { text: next, region } = removeAnnotation(text, { line, delimiters: delimitersFor(activeTab.value.path, annotationTable.value) })
    applyText(next, region.startLine)
  } catch (error) {
    say(error.message === 'else' ? tr('ann_remove_else') : tr('ann_remove_none'))
  }
}

const checkModels = async () => {
  if (checkingModels.value) return
  checkingModels.value = true
  try {
    modelCheck.value = await moduleApi.checkModels(props.packageId, {
      ref: branch.value,
      changes: changeList(),
      others: othersList(),
      alongside: [...alongside.value],
      models: { ...shownInstances.value },
      features: [...draftEffective.value],
    })
  } catch (error) {
    modelCheck.value = { ok: false, diagnostics: [{ severity: 'error', package: '', message: messageOf(error) }] }
  } finally {
    checkingModels.value = false
  }
}


const toggleDraft = (name) => {
  let next = new Set(shownSelection.value)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  if (onlyFile.value && featureTree.value) {
    const shown = new Set(hereFeatures.value)
    if (!next.has(name)) next = dropHidden(featureTree.value, next, name, shown)
    next = fillHidden(featureTree.value, next, shown)
  }
  setDraft(next)
}

const opened = shallowRef(null)
const modulesUnsaved = computed(() => Boolean(opened.value) && !sameSet(new Set(alongside.value), new Set(opened.value.alongside)))
const unsaved = computed(() => Boolean(draft.value) || modelsUnsaved.value || modulesUnsaved.value)
const applyDraft = () => {
  if (!unsaved.value) return
  if (draft.value) selected.value = draft.value
  draft.value = null
  Object.assign(instances, modelDraft)
  clearModelDraft()
  if (opened.value) opened.value = { ...opened.value, alongside: [...alongside.value], autoHere: autoHere.value }
  remember()
  say(tr('features_saved'), 'success')
  deriveQueued.value = true
}
const saveDraft = () => {
  if (!unsaved.value || draftIssues.value || checkState.value !== 'ok') return
  applyDraft()
  dock.scenario = false
}
const deriveQueued = ref(false)
watch([deriveQueued, deriving, changingModules, () => activeTab.value?.key], () => {
  if (!deriveQueued.value || deriving.value || changingModules.value) return
  deriveQueued.value = false
  if (activeTab.value) deriveAndDebug()
})

const selectionCheck = reactive({ state: 'idle', diagnostics: [], for: null })
const configKey = computed(() => JSON.stringify([[...draftEffective.value].sort(), Object.entries(shownInstances.value).sort(([a], [b]) => a.localeCompare(b)).map(([name, text]) => [name, String(text ?? '').replace(/\r\n/g, '\n')]), [...alongside.value].sort(), trial.value?.ok !== false]))
const checkState = computed(() => (!dock.scenario ? 'idle' : selectionCheck.for !== configKey.value ? 'checking' : selectionCheck.state))
let selectionAsked = 0
let selectionTimer = null
const checkSelection = async () => {
  const asked = ++selectionAsked
  const key = configKey.value
  if (!trial.value || trial.value.ok === false) { Object.assign(selectionCheck, { state: 'idle', diagnostics: [], for: key }); return }
  try {
    const answer = await moduleApi.checkModels(props.packageId, {
      ref: branch.value,
      changes: changeList(),
      others: othersList(),
      alongside: [...alongside.value],
      models: { ...shownInstances.value },
      features: [...draftEffective.value],
    })
    if (asked !== selectionAsked) return
    const diagnostics = (answer?.diagnostics ?? []).filter((d) => d.severity === 'error')
    Object.assign(selectionCheck, { diagnostics, state: answer?.ok && !diagnostics.length ? 'ok' : 'bad', for: key })
  } catch (error) {
    if (asked !== selectionAsked) return
    Object.assign(selectionCheck, { diagnostics: [{ severity: 'error', message: messageOf(error) }], state: 'bad', for: key })
  }
}
watch([() => dock.scenario, configKey], ([open]) => {
  clearTimeout(selectionTimer)
  if (!open) { selectionAsked++; Object.assign(selectionCheck, { state: 'idle', diagnostics: [], for: null }); return }
  if (selectionCheck.for === configKey.value) return
  selectionTimer = setTimeout(checkSelection, 500)
})

const toggleChosen = (name) => {
  const next = new Set(selected.value)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  selected.value = next
  remember()
}

const knownFeature = (name) => (featureTree.value ? featureTree.value.byName.has(name) : featureList.value.some((f) => f.name === name))
const chooseFileFeatures = () => {
  hereFeatures.value = featuresUsedIn(debugSource().text)
  if (!autoHere.value) return
  const base = dock.scenario ? shownSelection.value : selected.value
  const missing = hereFeatures.value.filter((name) => knownFeature(name) && !base.has(name))
  if (!missing.length) return
  const next = fillHidden(featureTree.value, new Set([...base, ...missing]), new Set(hereFeatures.value))
  if (dock.scenario) return setDraft(next)
  selected.value = next
  remember()
}
watch(autoHere, () => chooseFileFeatures())
watch([active, () => featureTree.value, composition], () => nextTick(chooseFileFeatures))

const openFeatures = () => {
  scenarioTab.value = 'features'
  dock.scenario = true
}

watch(() => [...effectiveFeatures.value].join('|'), () => refreshDecorations())

watch(() => dock.scenario, (open) => {
  draft.value = null
  clearModelDraft()
  if (open) {
    opened.value = { alongside: [...alongside.value], autoHere: autoHere.value }
    hereFeatures.value = featuresUsedIn(debugSource().text)
    return
  }
  const before = opened.value
  opened.value = null
  if (!before) return
  autoHere.value = before.autoHere
  if (!sameSet(new Set(alongside.value), new Set(before.alongside))) {
    alongside.value = [...before.alongside]
    loadTrial()
  }
})

const toggleFeature = (name, on) => {
  const next = new Set(shownSelection.value)
  if (on) next.add(name)
  else next.delete(name)
  setDraft(next)
}

const run = async () => {
  if (running.value || !activeTab.value) return
  chooseFileFeatures()
  running.value = true
  runError.value = null
  runDiagnostics.value = []
  runFor.value = debugKey.value
  runConfig.value = null
  dock.open = true
  showPane('derive')
  while (trialLoading.value) await trialInFlight
  const sent = signature()
  const sentConfig = configSignature()
  try {
    const answerOf = await moduleApi.derive(props.packageId, {
      ref: branch.value,
      changes: changeList(),
      others: othersList(),
      alongside: [...alongside.value],
      models: { ...instances },
      features: [...effectiveFeatures.value],
      contents: true,
    })
    if (answerOf.ok === false) {
      runError.value = answerOf.error
      runDiagnostics.value = answerOf.diagnostics ?? []
      return
    }
    lastRun.value = answerOf
    runSignature.value = sent
    runConfig.value = sentConfig
    for (const key of [...models.keys()]) if (key.startsWith('dock:')) dropModel(key)
    showPanes()
  } catch (error) {
    runError.value = messageOf(error)
  } finally {
    running.value = false
  }
}

const compose = () => {
  showPane('comp')
  return loadTrial()
}

const reloadWithModules = async (next) => {
  const before = new Set(featureList.value.map((f) => f.name))
  alongside.value = next
  changingModules.value = true
  try {
    if (!(await loadTrial())) return
    const known = new Set(featureList.value.map((f) => f.name))
    const fresh = (trial.value?.selected ?? []).filter((name) => !before.has(name))
    const kept = (set) => new Set([...[...set].filter((name) => known.has(name)), ...fresh])
    if (dock.scenario) return setDraft(kept(shownSelection.value))
    selected.value = kept(selected.value)
    remember()
  } finally {
    changingModules.value = false
  }
}

const includeModules = (list) => reloadWithModules([...new Set([...alongside.value, ...list])])

const dropAlongside = async (from) => {
  leaving.value = new Set([...leaving.value, from])
  try {
    await reloadWithModules(alongside.value.filter((other) => other !== from))
  } finally {
    const rest = new Set(leaving.value)
    rest.delete(from)
    leaving.value = rest
  }
}

const discard = async () => {
  for (const path of Object.keys(changes)) {
    const key = `file:${path}`
    delete changes[path]
    if (originals.has(path)) models.get(key)?.setValue(originals.get(path))
    else { closeTab(key); dropModel(key) }
  }
  for (const [from, bucket] of Object.entries(others)) {
    for (const path of Object.keys(bucket)) models.get(otherKey(from, path))?.setValue(otherOriginals.get(`${from}|${path}`) ?? '')
    delete others[from]
  }
  await loadTrial()
}
const discardAll = () => {
  if (!discardAsk.value) { discardAsk.value = true; return }
  discardAsk.value = false
  discard()
}

const openSave = () => Object.assign(saveDialog, { open: true, message: '', branch: '', busy: false })

const confirmSave = async () => {
  if (!saveDialog.message.trim() || saveDialog.busy) return
  saveDialog.busy = true
  try {
    const target = saveDialog.branch.trim() || branch.value
    const message = saveDialog.message.trim()
    const asActions = (list) => list.map(({ path, action, content }) => (action === 'delete' ? { action, path } : { action, path, content, encoding: 'text' }))
    const own = changeList()
    if (own.length) {
      if (target !== branch.value) await moduleApi.createBranch(props.packageId, target, branch.value)
      await moduleApi.commit(props.packageId, target, message, asActions(own))
      for (const [path, change] of Object.entries(changes)) {
        if (change.action === 'delete') originals.delete(path)
        else originals.set(path, change.content)
        delete changes[path]
      }
      if (target !== branch.value) {
        branch.value = target
        if (!branches.value.includes(target)) branches.value = [...branches.value, target]
      }
      files.value = await moduleApi.files(props.packageId, branch.value)
    }
    for (const group of othersList()) {
      await moduleApi.commit(packageIdOf(group.location), otherBranches[group.location] ?? 'main', message, asActions(group.changes))
      for (const change of group.changes) otherOriginals.set(`${group.location}|${change.path}`, change.content)
      delete others[group.location]
    }
    saveDialog.open = false
    say(tr('saved', { branch: target }), 'success')
    await loadTrial()
  } catch (error) {
    say(messageOf(error))
  } finally {
    saveDialog.busy = false
  }
}

const switchBranch = async (next, event) => {
  if (next === branch.value) return
  if (dirty.value && !(await ask({ title: tr('switch_title'), text: tr('switch_text'), accept: tr('discard') }))) {
    if (event?.target) event.target.value = branch.value
    return
  }
  for (const key of [...models.keys()]) if (key.startsWith('file:')) dropModel(key)
  tabs.value = tabs.value.filter((tab) => tab.kind !== 'file')
  active.value = tabs.value[0]?.key ?? null
  for (const path of Object.keys(changes)) delete changes[path]
  originals.clear()
  skippedTexts.clear()
  branch.value = next
  if (search.content) nextTick(loadSearchTexts)
  files.value = await moduleApi.files(props.packageId, next)
  loadAnnotationTable().then(refreshDecorations)
  await loadTrial()
}

const warnUnsaved = (event) => {
  if (dirty.value) event.preventDefault()
}

const onKey = (event) => {
  if (!rootBox.value?.getClientRects().length) return
  if (event.key === 'Escape' && maxed.value && !askDialog.open && !saveDialog.open && !pathDialog.open && !dock.scenario && !compDialog.value) { maxed.value = false; return }
  const mod = event.ctrlKey || event.metaKey
  if (mod && event.key === 'Enter') { event.preventDefault(); deriveAndDebug() }
  else if (mod && !event.shiftKey && event.key.toLowerCase() === 's') { event.preventDefault(); if (dirty.value) openSave() }
}

onMounted(async () => {
  await start()
  await nextTick()
  monaco.value = await import('monaco-editor')
  const dark = () => document.documentElement.classList.contains('dark') || document.body.classList.contains('dark')
  const common = { automaticLayout: true, minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, theme: dark() ? 'vs-dark' : 'vs' }
  editor = monaco.value.editor.create(editorBox.value, { ...common, model: null, fixedOverflowWidgets: true })
  editor.onDidChangeCursorPosition((event) => { cursorLine.value = event.position.lineNumber })
  const M = monaco.value
  editor.addAction({ id: 'mce.annotate', label: tr('ann_feature_action'), keybindings: [M.KeyMod.CtrlCmd | M.KeyMod.Alt | M.KeyCode.KeyA], contextMenuGroupId: '1_modification', contextMenuOrder: 1, run: () => openPick('feature') })
  editor.addAction({ id: 'mce.tip', label: tr('ann_tip_action'), keybindings: [M.KeyMod.CtrlCmd | M.KeyMod.Alt | M.KeyCode.KeyT], contextMenuGroupId: '1_modification', contextMenuOrder: 2, run: () => openPick('tip') })
  editor.addAction({ id: 'mce.unannotate', label: tr('ann_remove_action'), keybindings: [M.KeyMod.CtrlCmd | M.KeyMod.Alt | M.KeyCode.KeyU], contextMenuGroupId: '1_modification', contextMenuOrder: 3, run: unannotateHere })
  let pressed = null
  editor.onMouseDown((event) => {
    pressed = event.event.leftButton && !event.event.shiftKey && event.target.type === monaco.value.editor.MouseTargetType.CONTENT_TEXT && event.target.position ? tipAt(event.target.position) ?? null : null
  })
  editor.onMouseUp((event) => {
    const tip = pressed
    pressed = null
    if (!tip || event.target.type !== monaco.value.editor.MouseTargetType.CONTENT_TEXT || !event.target.position || tipAt(event.target.position) !== tip || !editor.getSelection()?.isEmpty()) return
    openTip(tip.name)
  })
  resultEditor = monaco.value.editor.create(resultBox.value, { ...common, readOnly: true, model: null, glyphMargin: false })
  compEditor = monaco.value.editor.create(compBox.value, { ...common, readOnly: true, model: null, glyphMargin: false })
  showPanes()
  window.addEventListener('beforeunload', warnUnsaved)
  document.addEventListener('keydown', onKey)
  stackedQuery?.addEventListener?.('change', onStacked)
  removeGuard = router?.beforeEach?.(async () => {
    if (!dirty.value) return true
    return ask({ title: tr('leave_title'), text: tr('leave_text'), accept: tr('leave') })
  })
})

onBeforeUnmount(() => {
  clearTimeout(contextTimer)
  clearTimeout(conditionsTimer)
  clearTimeout(noticeTimer)
  window.removeEventListener('beforeunload', warnUnsaved)
  document.removeEventListener('keydown', onKey)
  stackedQuery?.removeEventListener?.('change', onStacked)
  removeGuard?.()
  editor?.setModel(null)
  resultEditor?.setModel(null)
  compEditor?.setModel(null)
  for (const model of models.values()) model.dispose()
  editor?.dispose()
  resultEditor?.dispose()
  compEditor?.dispose()
  featureSheet?.remove()
  featureSheet = null
})
</script>

<template>
  <section ref="rootBox" class="mce" :class="{ 'mce--max': maxed }" name="module-code-editor">
    <div v-if="loading" class="mce__state mce__state--loading" role="status" aria-live="polite"><i class="pi pi-spin pi-spinner" aria-hidden="true" /><span>{{ tr('loading') }}</span></div>
    <div v-else-if="failure" class="mce__state mce__state--bad" role="alert">
      <span>{{ failure }}</span>
      <Button text size="small" :label="tr('retry')" @click="start" />
    </div>

    <header v-show="!loading && !failure" class="mce__bar">
      <label class="mce__branch">
        <span>{{ tr('branch') }}</span>
        <select name="mce-branch" :value="branch" @change="switchBranch($event.target.value, $event)">
          <option v-for="name in branches" :key="name" :value="name">{{ name }}</option>
        </select>
      </label>
      <span class="mce__spacer" />
      <span v-if="dirty" class="mce__count" name="mce-change-count">{{ tr('changes_n', { n: changeCount }) }}</span>
      <Button v-if="dirty" :label="discardAsk ? tr('discard_confirm', { n: changeCount }) : tr('discard')" :icon="discardAsk ? 'pi pi-exclamation-triangle' : undefined" :severity="discardAsk ? 'danger' : undefined" text size="small" name="mce-discard" @click="discardAll" @blur="discardAsk = false" />
      <Button :label="tr('toggle_result')" :icon="dock.open ? 'pi pi-eye-slash' : 'pi pi-eye'" text size="small" :aria-pressed="dock.open" name="mce-panel-result" @click="dock.open = !dock.open" />
      <Button :label="tr('save')" icon="pi pi-check" size="small" :disabled="!dirty" name="mce-save" title="Ctrl/Cmd+S" @click="openSave" />
      <Button :aria-label="maxed ? tr('restore_short') : tr('maximize')" :icon="maxed ? 'pi pi-window-minimize' : 'pi pi-window-maximize'" severity="secondary" outlined size="small" :title="maxed ? tr('restore') : tr('maximize_hint')" :aria-pressed="maxed" name="mce-maximize" @click="maxed = !maxed" />
    </header>

    <p v-if="notice" class="mce__notice" :class="`mce__notice--${notice.severity}`" role="status" @click="notice = null">{{ notice.text }}</p>

    <div v-show="!loading && !failure" ref="bodyBox" class="mce__body" :class="resizing ? `mce--resizing-${resizing}` : null">
      <aside class="mce__side" :style="sideStyle">
        <div class="mce__panel">
          <div class="mce__tools mce__tools--new">
            <Button icon="pi pi-plus" :label="newFile.open ? undefined : tr('new_file')" :aria-label="tr('new_file')" text size="small" name="mce-new-file" @click="askNewFile" />
            <form v-if="newFile.open" class="mce__newinline" @submit.prevent="confirmNewFile">
              <InputText ref="newFileInput" v-model="newFile.value" size="small" :placeholder="tr('new_file_prompt')" name="mce-path" />
              <Button type="submit" icon="pi pi-check" size="small" text :aria-label="tr('accept')" name="mce-path-confirm" />
              <Button type="button" icon="pi pi-times" size="small" text :aria-label="tr('cancel')" @click="newFile.open = false" />
            </form>
          </div>
          <div class="mce__search" name="mce-search">
            <div class="mce__searchrow">
              <button type="button" class="mce__sicon" :class="{ 'mce__sicon--on': search.replace }" :disabled="!search.content" :aria-pressed="search.replace" :title="search.content ? tr('replace_toggle') : tr('replace_need_text')" :aria-label="tr('replace_toggle')" name="mce-replace-toggle" @click="search.replace = !search.replace"><i class="pi" :class="search.replace ? 'pi-chevron-down' : 'pi-chevron-right'" aria-hidden="true" /></button>
              <span class="mce__sfield">
                <i class="pi mce__sfieldicon" :class="search.content ? 'pi-search' : 'pi-filter'" aria-hidden="true" />
                <input v-model="fileFilter" class="mce__sinput" :placeholder="search.content ? tr('search_text') : tr('filter_files')" spellcheck="false" name="mce-file-filter" @keydown.esc="fileFilter = ''" />
                <button v-if="fileFilter" type="button" class="mce__sclear" :aria-label="tr('close')" :title="tr('search_clear')" @click="fileFilter = ''"><i class="pi pi-times" aria-hidden="true" /></button>
              </span>
              <button type="button" class="mce__sicon mce__sicon--text" :class="{ 'mce__sicon--on': search.caseSensitive }" :disabled="!search.content" :aria-pressed="search.caseSensitive" :title="tr('search_case')" :aria-label="tr('search_case')" name="mce-search-case" @click="search.caseSensitive = !search.caseSensitive">Aa</button>
              <button type="button" class="mce__sicon" :class="{ 'mce__sicon--on': search.content }" :aria-pressed="search.content" :title="search.content ? tr('search_by_name') : tr('search_in_files')" :aria-label="tr('search_in_files')" name="mce-search-content" @click="search.content = !search.content"><i class="pi pi-file-edit" aria-hidden="true" /></button>
            </div>
            <div v-if="search.content && search.replace" class="mce__searchrow mce__searchrow--replace">
              <span class="mce__sicon mce__sicon--ghost" aria-hidden="true" />
              <span class="mce__sfield">
                <i class="pi pi-pencil mce__sfieldicon" aria-hidden="true" />
                <input v-model="search.replacement" class="mce__sinput" :placeholder="tr('replace_with')" spellcheck="false" name="mce-replace-with" @keydown.enter.prevent="replaceEverywhere" />
              </span>
              <button type="button" class="mce__sicon" :disabled="!searchTotal" :title="tr('replace_all_title', { n: searchTotal, files: searchResults.length })" :aria-label="tr('replace_all')" name="mce-replace-all" @click="replaceEverywhere"><i class="pi pi-check-square" aria-hidden="true" /></button>
              <span class="mce__sicon mce__sicon--ghost" aria-hidden="true" />
            </div>
          </div>
          <div v-if="search.content" class="mce__results" name="mce-search-results">
            <p class="mce__resinfo">
              <span v-if="search.pending"><i class="pi pi-spin pi-spinner" aria-hidden="true" /> {{ tr('search_loading', { n: search.pending }) }}</span>
              <span v-else-if="!search.query">{{ tr('search_hint') }}</span>
              <span v-else-if="!searchResults.length">{{ tr('search_none') }}</span>
              <span v-else>{{ tr('search_count', { n: searchTotal, files: searchResults.length }) }}</span>
            </p>
            <div v-for="r in searchResults" :key="r.path" class="mce__resfile">
              <div class="mce__reshead" :title="r.path" @click="toggleFold(r.path)">
                <i class="pi mce__resfold" :class="search.folded.has(r.path) ? 'pi-chevron-right' : 'pi-chevron-down'" aria-hidden="true" />
                <span class="mce__resname">{{ r.name }}</span>
                <span class="mce__resdir">{{ r.dir }}</span>
                <span v-if="changes[r.path]" class="mce__dirty" :class="`mce__dirty--${changes[r.path].action}`" aria-hidden="true">●</span>
                <span class="mce__rescount">{{ r.total }}</span>
                <button v-if="search.replace" type="button" class="mce__resact" :title="tr('replace_file_title', { n: r.total })" :aria-label="tr('replace_file_title', { n: r.total })" name="mce-replace-file" @click.stop="replaceInFile(r.path)"><i class="pi pi-check-square" aria-hidden="true" /></button>
              </div>
              <template v-if="!search.folded.has(r.path)">
                <button v-for="(m, i) in r.matches" :key="i" type="button" class="mce__resline" :title="`${r.path}:${m.line}`" @click="openMatch(r.path, m)">
                  <span class="mce__resln">{{ m.line }}</span>
                  <span class="mce__restext">{{ previewOf(m).before }}<mark :class="{ 'mce__resmark--repl': search.replace && search.replacement !== '' }">{{ previewOf(m).hit }}</mark><ins v-if="search.replace && search.replacement !== ''" class="mce__resins">{{ search.replacement }}</ins>{{ previewOf(m).after }}</span>
                </button>
                <p v-if="r.total > r.matches.length" class="mce__resmore">{{ tr('search_more', { n: r.total - r.matches.length }) }}</p>
              </template>
            </div>
          </div>
          <FileTree v-else :nodes="tree" :current="currentFile" :changes="changes" @open="openFile" @rename="askPath" @remove="removeFile" />
        </div>

      </aside>
      <div class="mce__gutter" :class="'mce__gutter--col'" role="separator" :aria-orientation="isVertical('side') ? 'horizontal' : 'vertical'" tabindex="0" :aria-label="tr('resize_side')" :title="tr('resize_hint')" name="mce-resize-side" @pointerdown="startResize('side', $event)" @keydown="nudgeResize('side', $event)" @dblclick="resetSize('side')" />

      <div class="mce__main">
        <div v-if="tabs.length" class="mce__files" role="tablist">
          <div v-for="tab in tabs" :key="tab.key" class="mce__file" :class="{ 'mce__file--on': tab.key === active }" role="tab" :aria-selected="tab.key === active" :title="tab.path" @click="active = tab.key" @auxclick.middle.prevent="closeTab(tab.key)">
            <i v-if="tab.kind === 'view' && tab.from" class="pi pi-lock mce__lock" :title="tr('read_only')" aria-hidden="true" />
            <span class="mce__fname">{{ tabLabel(tab) }}</span>
            <span v-if="tabPending(tab)" class="mce__dirty" :class="`mce__dirty--${tabPending(tab).action}`" aria-hidden="true">●</span>
            <button type="button" class="mce__x" :aria-label="tr('close')" @click.stop="closeTab(tab.key)"><i class="pi pi-times" aria-hidden="true" /></button>
          </div>
        </div>
        <div v-if="crumbs.length" class="mce__crumbs">
          <template v-for="(part, i) in crumbs" :key="i">
            <span v-if="i" class="mce__sep">›</span>
            <button v-if="i < crumbs.length - 1 && activeTab?.kind === 'file'" type="button" class="mce__crumb" @click="filterFolder(i)">{{ part }}</button>
            <span v-else class="mce__crumb" :class="{ 'mce__crumb--file': i === crumbs.length - 1 }">{{ part }}</span>
          </template>
        </div>
        <div v-if="pick.open" class="mce__pick" name="mce-annotate-pick" @mousedown.self="closePick">
          <div class="mce__pickbox" role="dialog" :aria-label="pick.mode === 'feature' ? tr('ann_feature') : tr('ann_tip')">
            <div class="mce__pickhead">
              <i class="pi" :class="pick.mode === 'feature' ? 'pi-tag' : 'pi-sign-in'" aria-hidden="true" />
              <span>{{ pick.mode === 'feature' ? tr('ann_pick_feature', { from: pickLines.startLine, to: pickLines.endLine }) : tipKind === 'main' ? tr('ann_pick_tip_main', { line: pickLines.startLine }) : tr('ann_pick_tip_fragment', { from: pickLines.startLine, to: pickLines.endLine }) }}</span>
            </div>
            <input ref="pickInput" v-model="pick.text" class="mce__pickinput" :placeholder="pick.mode === 'feature' ? tr('ann_pick_feature_ph') : tr('ann_pick_tip_ph')" autocomplete="off" spellcheck="false" name="mce-annotate-input" @keydown="onPickKey" />
            <ul class="mce__picklist" role="listbox">
              <li v-for="(item, i) in pickItems" :key="item.value + i" role="option" :aria-selected="i === pick.index" class="mce__pickitem" :class="{ 'mce__pickitem--on': i === pick.index }" @mousedown.prevent="choosePick(item)" @mousemove="pick.index = i">
                <i v-if="item.color" class="mce__pickdot" :style="swatch(item.color)" aria-hidden="true" />
                <span class="mce__pickname">{{ item.label }}</span>
                <small v-if="item.hint" class="mce__pickhint" :class="{ 'mce__pickhint--warn': item.warn }">{{ item.hint }}</small>
              </li>
              <li v-if="!pickItems.length" class="mce__picknone">{{ pick.mode === 'feature' ? tr('ann_none') : tr('ann_tip_none') }}</li>
            </ul>
            <p class="mce__pickkeys">{{ tr('ann_keys') }}</p>
          </div>
        </div>


        <div ref="splitBox" class="mce__split">
          <div class="mce__editor">
            <div ref="editorBox" v-show="activeTab" class="mce__monaco" />
            <div v-if="editableTab" class="mce__annbar" role="toolbar" :aria-label="tr('ann_group')" name="mce-annotate-bar">
              <button type="button" class="mce__annbtn" :title="tr('ann_feature_title')" name="mce-annotate" @click="openPick('feature')"><i class="pi pi-tag" aria-hidden="true" /> {{ tr('ann_feature') }}</button>
              <button type="button" class="mce__annbtn" :disabled="!tipKind" :title="tipKind === 'main' ? tr('ann_tip_title_main') : tipKind === 'fragment' ? tr('ann_tip_title_fragment') : tr('ann_tip_need_cip')" name="mce-add-tip" @click="openPick('tip')"><i class="pi pi-sign-in" aria-hidden="true" /> {{ tr('ann_tip') }}</button>
              <span class="mce__annsep" aria-hidden="true" />
              <button type="button" class="mce__annbtn mce__annbtn--icon" :title="tr('ann_remove_title')" :aria-label="tr('ann_remove_title')" name="mce-unannotate" @click="unannotateHere"><i class="pi pi-eraser" aria-hidden="true" /></button>
            </div>
            <div v-if="!activeTab" class="mce__empty mce__emptymsg" name="mce-editor-empty"><i class="pi pi-file" aria-hidden="true" /><span>{{ tr('no_file') }}</span></div>
          </div>

          <div v-show="dock.open" class="mce__gutter" :class="stacked ? 'mce__gutter--row' : 'mce__gutter--col'" role="separator" :aria-orientation="isVertical('dock') ? 'horizontal' : 'vertical'" tabindex="0" :aria-label="tr('resize_dock')" :title="tr('resize_hint')" name="mce-resize-dock" @pointerdown="startResize('dock', $event)" @keydown="nudgeResize('dock', $event)" @dblclick="resetSize('dock')" />
          <aside v-show="dock.open" ref="dockBox" class="mce__dock" :style="dockStyle" name="mce-dock">
            <nav class="mce__docktabs" role="tablist" name="mce-dock-tabs">
              <button type="button" role="tab" :aria-selected="dock.comp && !!activeTab" :class="{ on: dock.comp && activeTab }" :disabled="!activeTab" :title="activeTab ? null : tr('dock_need_file')" name="mce-comp-toggle" @click="showPane('comp')">
                <span class="mce__step">1</span>{{ tr('dock_comp') }}<span v-if="composition?.main" class="mce__tabcount">{{ members.length }}</span>
              </button>
              <button type="button" role="tab" :aria-selected="dock.derive && !!activeTab" :class="{ on: dock.derive && activeTab }" :disabled="!activeTab" :title="activeTab ? null : tr('dock_need_file')" name="mce-derive-toggle" @click="showPane('derive')">
                <span class="mce__step">2</span>{{ tr('dock_derive') }}<i v-if="stale" class="pi pi-circle-fill mce__tabstale" :title="tr('stale')" aria-hidden="true" />
              </button>
              <span class="mce__spacer" />
              <button type="button" class="mce__dockclose" :aria-label="tr('close')" :title="tr('close')" @click="dock.open = false"><i class="pi pi-times" aria-hidden="true" /></button>
            </nav>
            <div v-if="!activeTab" class="mce__dockempty mce__emptymsg" name="mce-dock-empty"><i class="pi pi-file" aria-hidden="true" /><span>{{ tr('dock_need_file') }}</span></div>
            <section v-show="dock.comp && activeTab" class="mce__pane2" role="tabpanel">
              <div class="mce__panebar">
                <span v-if="composition" class="mce__panefile" :title="composition.target">{{ composition.target }}</span>
                <span v-if="composition?.main" class="mce__cipchip">{{ tr('result_cip', { n: members.length }) }}</span>
                <span v-if="compStale" class="mce__stale" name="mce-comp-stale"><i class="pi pi-circle-fill" aria-hidden="true" /> {{ tr('comp_stale') }}</span>
                <span class="mce__spacer" />
                <button type="button" class="mce__dbgtoggle" :class="{ 'mce__dbgtoggle--on': dock.compDebug && compText !== null }" :aria-checked="dock.compDebug && compText !== null" role="switch" :disabled="compText === null" :title="compText === null ? tr('comp_debug_need') : tr('comp_debug_title')" name="mce-comp-debug-toggle" @click="dock.compDebug = !dock.compDebug"><span class="mce__switch" aria-hidden="true"><span class="mce__knob" /></span><svg class="mce__bug" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2l1.9 1.9M16 2l-1.9 1.9M9 7.1V6a3 3 0 0 1 6 0v1.1" /><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6z" /><path d="M12 20v-9M6.5 9C4.6 8.8 3 7.1 3 5M6 13H2M3 21c0-2.1 1.7-3.9 3.8-4M20.97 5c0 2.1-1.6 3.8-3.5 4M22 13h-4M17.2 17c2.1.1 3.8 1.9 3.8 4" /></svg> {{ tr('debug_tab') }}</button>
                <Button icon="pi pi-link" :label="tr('compose')" size="small" :loading="trialLoading" :disabled="!compStale && composedAs !== null" :title="compStale || composedAs === null ? tr('compose_title') : tr('compose_none')" name="mce-compose" @click="compose" />
              </div>
              <div class="mce__panebody" name="mce-composition">
                <p v-if="!sourcePath" class="mce__hint mce__pad">{{ tr('comp_pick') }}</p>
                <p v-else-if="!composition" class="mce__hint mce__pad">{{ tr('comp_not_cip') }}</p>
                <template v-else>
                  <div class="mce__scenrow">
                    <button type="button" class="mce__scenbtn" :class="{ 'mce__scenbtn--on': compDialog }" aria-haspopup="dialog" :title="tr('comp_open')" name="mce-comp-files" @click="compDialog = true">
                      <i class="pi pi-sitemap" aria-hidden="true" />
                      <span>{{ compMain ? tr('comp_summary', { main: compMain.path.split('/').pop(), n: compFragments.length }) : tr('comp_summary_nomain', { n: compFragments.length }) }}</span>
                      <i class="pi pi-external-link mce__scenopen" aria-hidden="true" />
                    </button>
                    <span v-if="compOutside" class="mce__chipx mce__chipx--plain" :title="tr('cip_outside_hint', { module: compOutside })">{{ compOutsideCount === 1 ? tr('comp_outside_1') : tr('comp_outside_n', { n: compOutsideCount }) }}</span>
                  </div>
                  <p v-if="!composition.main" class="mce__problem mce__pad">{{ tr('cip_no_main_here') }}</p>
                </template>
                <CompositionView v-if="compDebugShown" :text="compText" :map="compMap" :origin="compOrigin" :here="sameFile" class="mce__pv mce__cv" @jump="jumpFromComp" />
                <div class="mce__codebox" :class="{ 'mce__codebox--off': compText === null || compDebugShown }"><div ref="compBox" class="mce__monaco" /></div>
              </div>
            </section>

            <section v-show="dock.derive && activeTab" class="mce__pane2" role="tabpanel">
              <div class="mce__panebar mce__panebar--one">
                <button type="button" class="mce__scenbtn" :class="{ 'mce__scenbtn--on': dock.scenario }" aria-haspopup="dialog" :title="`${tr('scenario_open')} · ${tr('scenario_summary', { n: effectiveFeatures.size, m: editedInstances.size })}`" name="mce-scenario-edit" @click="dock.scenario = true">
                  <i class="pi pi-sliders-h" aria-hidden="true" />
                  <span>{{ tr('scenario_button') }}</span>
                  <i class="pi pi-external-link mce__scenopen" aria-hidden="true" />
                </button>
                <button v-if="alongside.length" type="button" class="mce__chipx" :title="alongside.map(shortName).join(', ')" name="mce-added" @click="scenarioTab = 'modules'; dock.scenario = true">{{ tr('derive_added_n', { n: alongside.length }) }}</button>
                <span v-if="derivation.label" class="mce__panefile" :title="derivation.label">{{ derivation.label }}</span>
                <span v-if="debugMode ? debugStale : stale" class="mce__stale" name="mce-stale"><i class="pi pi-circle-fill" aria-hidden="true" /> {{ tr('stale') }}</span>
                <span class="mce__spacer" />
                <span class="mce__history" name="mce-scenario-history" @focusout="onScenOut" @keydown.esc="scenOpen = false">
                  <button type="button" class="mce__histbtn" :class="{ 'mce__histbtn--on': scenOpen }" :aria-expanded="scenOpen" :title="tr('scen_title')" :aria-label="tr('scen_button')" name="mce-scen-toggle" @click="scenOpen = !scenOpen"><i class="pi pi-history" aria-hidden="true" /></button>
                  <div v-if="scenOpen" class="mce__scenpop" name="mce-scen-panel" tabindex="-1">
                    <p class="mce__scenhead">{{ tr('scen_now') }}</p>
                    <p class="mce__scenwords" name="mce-scen-now">{{ currentWords }}</p>
                    <form class="mce__scensave" @submit.prevent="saveScenario">
                      <InputText v-model="scenName" size="small" :placeholder="tr('scen_name')" name="mce-scen-name" />
                      <Button type="submit" icon="pi pi-bookmark" :label="tr('scen_save')" size="small" :disabled="!scenName.trim()" name="mce-scen-save" />
                    </form>
                    <p class="mce__scenhead">{{ tr('scen_saved_title') }}</p>
                    <p v-if="!scenarios.saved.length" class="mce__muted mce__scenempty">{{ tr('scen_saved_none') }}</p>
                    <div v-for="s in scenarios.saved" :key="s.name" class="mce__scenitem" name="mce-scen-saved">
                      <button type="button" class="mce__scenpick" :disabled="changingModules" @click="pickSaved(s)"><strong>{{ s.name }}</strong><span class="mce__muted">{{ scenWords(s.snap) }}</span></button>
                      <button type="button" class="mce__histbtn" :title="tr('delete')" :aria-label="tr('delete')" @click="dropScenario(s.name)"><i class="pi pi-trash" aria-hidden="true" /></button>
                    </div>
                    <p class="mce__scenhead">{{ tr('scen_recent_title') }}</p>
                    <p v-if="!scenarios.recent.length" class="mce__muted mce__scenempty">{{ tr('scen_recent_none') }}</p>
                    <div v-for="(r, i) in scenarios.recent" :key="i" class="mce__scenitem" name="mce-scen-recent">
                      <button type="button" class="mce__scenpick" :class="{ 'mce__scenpick--on': i === scenarios.cursor }" :disabled="changingModules" @click="pickRecent(i)"><span>{{ scenWords(r) }}</span><span class="mce__muted">{{ i === scenarios.cursor ? tr('scen_current') : '' }}</span></button>
                    </div>
                  </div>
                </span>
                <button type="button" class="mce__dbgtoggle" :class="{ 'mce__dbgtoggle--on': debugMode }" :aria-checked="debugMode" role="switch" :disabled="!debugResult" :title="debugResult ? tr('debug_title') : tr('debug_need_derive')" name="mce-debug-toggle" @click="dock.debug = !debugMode"><span class="mce__switch" aria-hidden="true"><span class="mce__knob" /></span><svg class="mce__bug" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2l1.9 1.9M16 2l-1.9 1.9M9 7.1V6a3 3 0 0 1 6 0v1.1" /><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6z" /><path d="M12 20v-9M6.5 9C4.6 8.8 3 7.1 3 5M6 13H2M3 21c0-2.1 1.7-3.9 3.8-4M20.97 5c0 2.1-1.6 3.8-3.5 4M22 13h-4M17.2 17c2.1.1 3.8 1.9 3.8 4" /></svg> {{ tr('debug_tab') }}<i v-if="debugResult && !debugResult.ok" class="pi pi-circle-fill mce__tabbad" aria-hidden="true" /></button>
                <Button icon="pi pi-box" :label="tr('whole_run')" size="small" severity="secondary" outlined :loading="whole.running" :disabled="whole.running || changingModules" :title="tr('whole_run_title')" name="mce-derive-all" @click="deriveWhole" />
                <Button :icon="deriving ? 'pi pi-spin pi-spinner' : 'pi pi-play'" :label="tr('derive_file_run')" size="small" :disabled="deriving || changingModules" :class="{ 'mce__rederive': configChanged && !deriving }" :title="configChanged ? `${tr('derive_again')} (Ctrl/Cmd+Enter)` : 'Ctrl/Cmd+Enter'" name="mce-derive" @click="deriveAndDebug" />
              </div>
              <div v-show="!debugMode" class="mce__panebody" name="mce-result">
                <div v-if="featureIssues" class="mce__needed mce__needed--bad" name="mce-features-invalid">
                  <i class="pi pi-exclamation-triangle" aria-hidden="true" />
                  <span>{{ tr('features_invalid', { n: featureIssues }) }}</span>
                  <Button size="small" outlined severity="danger" :label="tr('features_review')" name="mce-features-review" @click="openFeatures" />
                </div>
                <div v-if="needed.length" class="mce__needed" name="mce-needed">
                  <i class="pi pi-info-circle" aria-hidden="true" />
                  <span>{{ composition?.main?.outside ? tr('derive_needs_main', { module: shortName(composition.main.from), list: needed.map(shortName).join(', ') }) : tr('derive_needs', { list: needed.map(shortName).join(', ') }) }}</span>
                  <Button size="small" outlined :label="tr('derive_include')" :loading="trialLoading" name="mce-include" @click="includeModules(needed)" />
                </div>
                <p v-if="shownRunError" class="mce__problem mce__pad" role="alert"><strong>{{ tr('run_failed') }}</strong><br />{{ shownRunError }}</p>
                <ul v-if="shownRunDiagnostics.length" class="mce__plain mce__diagnostics mce__pad">
                  <li v-for="(d, i) in shownRunDiagnostics" :key="i" :class="`mce__diag--${d.severity}`"><code v-if="d.file">{{ d.file }}</code> {{ d.message }}</li>
                </ul>
                <div v-if="running" class="mce__emptymsg mce__deriving" role="status" aria-live="polite" name="mce-deriving"><i class="pi pi-spin pi-spinner" aria-hidden="true" /><span>{{ tr('deriving') }}</span></div>
                <p v-else-if="derivation.state === 'pick'" class="mce__hint mce__pad">{{ tr('result_pick') }}</p>
                <p v-else-if="derivation.state === 'run' && !shownRunError" class="mce__hint mce__pad" name="mce-run-first">{{ tr('pv_run_first') }}</p>
                <div v-else-if="derivation.state === 'none' || derivedEmpty" class="mce__emptymsg mce__noresult" role="status" name="mce-no-result"><i class="pi pi-ban" aria-hidden="true" /><strong>{{ tr('no_result_title') }}</strong><span>{{ tr('no_result', { file: derivation.label ?? '' }) }}</span><Button size="small" outlined icon="pi pi-sliders-h" :label="tr('no_result_change')" name="mce-no-result-config" @click="scenarioTab = 'features'; dock.scenario = true" /><div v-if="noResultWhy" class="mce__why" name="mce-no-result-why">
                    <p class="mce__whyh">{{ tr('why_title') }}</p>
                    <template v-if="noResultWhy.kind === 'header'">
                      <p>{{ tr('why_header') }} <button type="button" class="mce__whyline" @click="jumpToDebugLine(1)">{{ debugLineText(1) }}</button></p>
                      <code class="mce__whycode">{{ noResultWhy.code }}</code>
                      <p v-if="noResultWhy.features.length" class="mce__whyfeats">{{ tr('why_header_features') }} <button v-for="f in noResultWhy.features" :key="f.name" type="button" class="mce__whyfeat" :class="f.on ? 'mce__whyfeat--on' : 'mce__whyfeat--off'" :title="f.on ? tr('pv_turn_off', { name: f.name }) : tr('pv_turn_on', { name: f.name })" @click="toggleChosen(f.name)"><i class="mce__whydot" :style="swatch(f.name)" />{{ f.name }} {{ f.on ? '✓' : '✗' }}</button></p>
                    </template>
                    <template v-else-if="noResultWhy.kind === 'conditions'">
                      <p>{{ tr('why_conditions') }}</p>
                      <ul class="mce__whylist">
                        <li v-for="b in noResultWhy.blocks" :key="b.line">
                          <button type="button" class="mce__whyline" @click="jumpToDebugLine(b.line)">{{ debugLineText(b.line) }}</button>
                          <template v-if="b.kind === 'else'"><span class="mce__whytag">else</span><span>{{ tr('why_else', { line: b.previous ? debugLineText(b.previous) : '' }) }}</span></template>
                          <template v-else-if="b.kind === 'if' || b.kind === 'elseif'"><span class="mce__whytag">{{ b.kind === 'if' ? 'if' : 'else if' }} false</span><code>{{ b.condition }}</code></template>
                          <template v-else><span class="mce__whytag">{{ tr('pv_loop') }}</span><span>{{ tr('pv_loop_empty') }}</span></template>
                          <span v-if="b.features.length" class="mce__whyfeats"><button v-for="f in b.features" :key="f.name" type="button" class="mce__whyfeat" :class="f.on ? 'mce__whyfeat--on' : 'mce__whyfeat--off'" :title="f.on ? tr('pv_turn_off', { name: f.name }) : tr('pv_turn_on', { name: f.name })" @click="toggleChosen(f.name)"><i class="mce__whydot" :style="swatch(f.name)" />{{ f.name }} {{ f.on ? '✓' : '✗' }}</button></span>
                        </li>
                      </ul>
                    </template>
                    <p v-else-if="noResultWhy.kind === 'ignored'">{{ tr('why_ignored', { pattern: noResultWhy.pattern }) }}</p>
                    <p v-else-if="noResultWhy.kind === 'blank'">{{ tr('why_blank') }}</p>
                    <p v-else-if="noResultWhy.kind === 'error'">{{ tr('why_error', { message: noResultWhy.message ?? '' }) }}</p>
                  </div></div>
                <p v-else-if="derivation.state === 'outside'" class="mce__hint mce__pad">{{ tr('derive_outside') }}</p>
                <div class="mce__codebox" :class="{ 'mce__codebox--off': running || derivation.state !== 'ok' || derivedEmpty }"><div ref="resultBox" class="mce__monaco" /></div>
              </div>
              <template v-if="debugMode">
                <div v-if="featureIssues" class="mce__needed mce__needed--bad" name="mce-debug-features-invalid">
                  <i class="pi pi-exclamation-triangle" aria-hidden="true" />
                  <span>{{ tr('features_invalid', { n: featureIssues }) }}</span>
                  <Button size="small" outlined severity="danger" :label="tr('features_review')" name="mce-debug-features-review" @click="openFeatures" />
                </div>
                <div v-if="needed.length" class="mce__needed" name="mce-debug-needed">
                  <i class="pi pi-info-circle" aria-hidden="true" />
                  <span>{{ composition?.main?.outside ? tr('derive_needs_main', { module: shortName(composition.main.from), list: needed.map(shortName).join(', ') }) : tr('derive_needs', { list: needed.map(shortName).join(', ') }) }}</span>
                  <Button size="small" outlined :label="tr('derive_include')" :loading="trialLoading" name="mce-debug-include" @click="includeModules(needed)" />
                </div>
                <div class="mce__dbgbody">
                  <div v-if="deriving" class="mce__emptymsg mce__deriving" role="status" aria-live="polite" name="mce-debug-deriving"><i class="pi pi-spin pi-spinner" aria-hidden="true" /><span>{{ tr('deriving') }}</span></div>
                  <p v-else-if="shownRunError" class="mce__problem mce__pad" role="alert"><strong>{{ tr('run_failed') }}</strong><br />{{ shownRunError }}</p>
                  <p v-else-if="!debugResult" class="mce__hint mce__pad">{{ tr('pv_run_first') }}</p>
                  <div v-else-if="!debugResult.ok" class="mce__dbgerr" role="alert" name="mce-debug-error">
                    <strong>{{ tr(`phase_${debugResult.error.phase}`) }}</strong>
                    <pre>{{ debugResult.error.message }}</pre>
                    <p v-if="debugResult.error.hint" class="mce__hint">{{ debugResult.error.hint }}</p>
                    <button v-if="debugResult.error.line" type="button" class="mce__link" @click="jumpToDebugLine(debugResult.error.line)">{{ tr('debug_go_where', { where: debugLineText(debugResult.error.line) }) }}</button>
                  </div>
                  <div v-else-if="!debugOutput || debugOutput.empty" class="mce__emptymsg mce__noresult" role="status" name="mce-debug-no-result"><i class="pi pi-ban" aria-hidden="true" /><strong>{{ tr('no_result_title') }}</strong><span>{{ tr('no_result', { file: derivation.label ?? '' }) }}</span><Button size="small" outlined icon="pi pi-sliders-h" :label="tr('no_result_change')" name="mce-debug-no-result-config" @click="scenarioTab = 'features'; dock.scenario = true" /><div v-if="noResultWhy" class="mce__why" name="mce-debug-no-result-why">
                    <p class="mce__whyh">{{ tr('why_title') }}</p>
                    <template v-if="noResultWhy.kind === 'header'">
                      <p>{{ tr('why_header') }} <button type="button" class="mce__whyline" @click="jumpToDebugLine(1)">{{ debugLineText(1) }}</button></p>
                      <code class="mce__whycode">{{ noResultWhy.code }}</code>
                      <p v-if="noResultWhy.features.length" class="mce__whyfeats">{{ tr('why_header_features') }} <button v-for="f in noResultWhy.features" :key="f.name" type="button" class="mce__whyfeat" :class="f.on ? 'mce__whyfeat--on' : 'mce__whyfeat--off'" :title="f.on ? tr('pv_turn_off', { name: f.name }) : tr('pv_turn_on', { name: f.name })" @click="toggleChosen(f.name)"><i class="mce__whydot" :style="swatch(f.name)" />{{ f.name }} {{ f.on ? '✓' : '✗' }}</button></p>
                    </template>
                    <template v-else-if="noResultWhy.kind === 'conditions'">
                      <p>{{ tr('why_conditions') }}</p>
                      <ul class="mce__whylist">
                        <li v-for="b in noResultWhy.blocks" :key="b.line">
                          <button type="button" class="mce__whyline" @click="jumpToDebugLine(b.line)">{{ debugLineText(b.line) }}</button>
                          <template v-if="b.kind === 'else'"><span class="mce__whytag">else</span><span>{{ tr('why_else', { line: b.previous ? debugLineText(b.previous) : '' }) }}</span></template>
                          <template v-else-if="b.kind === 'if' || b.kind === 'elseif'"><span class="mce__whytag">{{ b.kind === 'if' ? 'if' : 'else if' }} false</span><code>{{ b.condition }}</code></template>
                          <template v-else><span class="mce__whytag">{{ tr('pv_loop') }}</span><span>{{ tr('pv_loop_empty') }}</span></template>
                          <span v-if="b.features.length" class="mce__whyfeats"><button v-for="f in b.features" :key="f.name" type="button" class="mce__whyfeat" :class="f.on ? 'mce__whyfeat--on' : 'mce__whyfeat--off'" :title="f.on ? tr('pv_turn_off', { name: f.name }) : tr('pv_turn_on', { name: f.name })" @click="toggleChosen(f.name)"><i class="mce__whydot" :style="swatch(f.name)" />{{ f.name }} {{ f.on ? '✓' : '✗' }}</button></span>
                        </li>
                      </ul>
                    </template>
                    <p v-else-if="noResultWhy.kind === 'ignored'">{{ tr('why_ignored', { pattern: noResultWhy.pattern }) }}</p>
                    <p v-else-if="noResultWhy.kind === 'blank'">{{ tr('why_blank') }}</p>
                    <p v-else-if="noResultWhy.kind === 'error'">{{ tr('why_error', { message: noResultWhy.message ?? '' }) }}</p>
                  </div></div>
                  <ProductView v-else-if="debugOutput" :output="debugOutput" :template-text="debugTemplate" :source-line="toDebugLine(cursorLine)" :colors="swatch" :line-text="debugLineText" :line-short="debugLineShort" :origin="debugOrigin" class="mce__pv" @jump="jumpToDebugLine" @highlight="highlightLines" @toggle-feature="toggleChosen">
                    <template #bar>
                      <select v-if="debugOutputs.length > 1" v-model="debug.selected" class="mce__dbgsel" :title="tr('debug_files')" name="mce-debug-output">
                        <option v-for="(o, i) in debugOutputs" :key="i" :value="i">{{ o.fileName }}</option>
                      </select>
                      <span class="mce__dbgok" name="mce-debug-status"><i class="pi pi-check" aria-hidden="true" /> {{ tr('debug_ok', { n: debugOutputs.length, ms: debug.ms }) }}</span>
                    </template>
                  </ProductView>
                </div>
              </template>
            </section>
          </aside>
        </div>
      </div>
    </div>

    <Dialog v-model:visible="compDialog" modal maximizable dismissable-mask :header="tr('comp_title', { file: composition ? composition.target.split('/').pop() : '' })" :style="{ width: '36rem', maxWidth: '96vw' }" name="mce-comp-dialog">
      <p v-if="!composition" class="mce__hint">{{ tr('comp_not_cip') }}</p>
      <section v-else class="mce__comp mce__comp--dialog">
        <div v-if="compMain" class="mce__compmain" :class="{ 'mce__compitem--on': isOpenMember(compMain) }" name="mce-comp-main">
          <i class="pi pi-star-fill mce__compstar" aria-hidden="true" />
          <div class="mce__compinfo">
            <span class="mce__comptag">{{ tr('comp_main') }}</span>
            <strong :title="compMain.path">{{ compMain.path.split('/').pop() }}</strong>
            <small>{{ moduleLabel(compMain.from) }}<span v-if="compMain.outside" class="mce__outside" :title="tr('cip_outside_hint', { module: shortName(compMain.from) })"> · {{ tr('cip_outside') }}</span></small>
          </div>
          <span v-if="pendingOf(compMain)" class="mce__dirty mce__dirty--update" aria-hidden="true">●</span>
          <span class="mce__compacts">
            <Button v-if="!compMain.own" text size="small" icon="pi pi-eye" :aria-label="tr('comp_view')" :title="tr('comp_view')" name="mce-comp-main-view" @click="openFromComp(compMain, { edit: false })" />
            <Button text size="small" icon="pi pi-pencil" :aria-label="tr('comp_edit')" :title="canEdit(compMain.from) ? tr('comp_edit') : tr('comp_no_edit')" :disabled="!canEdit(compMain.from)" name="mce-comp-main-edit" @click="openFromComp(compMain)" />
          </span>
        </div>
        <p v-else class="mce__problem">{{ tr('cip_no_main_here') }}</p>
        <h4 class="mce__comphead">{{ tr('comp_fragments', { n: compFragments.length }) }}</h4>
        <ul class="mce__plain mce__complist">
          <li v-for="m in compFragments" :key="memberKey(m)" class="mce__compitem" :class="{ 'mce__compitem--on': isOpenMember(m) }" :name="`mce-comp-${shortName(m.from)}`">
            <i class="pi pi-file mce__compicon" aria-hidden="true" />
            <div class="mce__compinfo">
              <span :title="m.path">{{ m.path.split('/').pop() }}</span>
              <small>{{ moduleLabel(m.from) }}<span v-if="m.outside" class="mce__outside"> · {{ tr('cip_outside') }}</span></small>
            </div>
            <span v-if="pendingOf(m)" class="mce__dirty mce__dirty--update" aria-hidden="true">●</span>
            <span class="mce__compacts">
              <Button v-if="!m.own" text size="small" icon="pi pi-eye" :aria-label="tr('comp_view')" :title="tr('comp_view')" @click="openFromComp(m, { edit: false })" />
              <Button text size="small" icon="pi pi-pencil" :aria-label="tr('comp_edit')" :title="canEdit(m.from) ? tr('comp_edit') : tr('comp_no_edit')" :disabled="!canEdit(m.from)" @click="openFromComp(m)" />
            </span>
          </li>
        </ul>
      </section>
      <template #footer>
        <span class="mce__muted mce__scenfoot">{{ tr('result_cip', { n: members.length }) }}</span>
        <Button :label="tr('close')" text size="small" name="mce-comp-close" @click="compDialog = false" />
      </template>
    </Dialog>
    <Dialog v-model:visible="dock.scenario" modal maximizable dismissable-mask :header="tr('scenario_title')" :style="{ width: '78rem', maxWidth: '96vw' }" :content-style="{ height: '80vh' }" name="mce-scenario-dialog">
      <div class="mce__scenpanel" name="mce-instances">
        <nav class="mce__docktabs mce__scentabs" role="tablist" name="mce-scenario-tabs">
          <button type="button" role="tab" :aria-selected="scenarioTab === 'features'" :class="{ on: scenarioTab === 'features' }" name="mce-scenario-features" @click="scenarioTab = 'features'">
            <i class="pi pi-list-check" aria-hidden="true" /> {{ tr('features') }} <span class="mce__tabcount">{{ draftEffective.size }}/{{ featureTotal }}</span><span v-if="draftIssues" class="mce__tabbad" :title="tr('features_invalid', { n: draftIssues })">{{ draftIssues }}</span><span v-if="draft" class="mce__tag">{{ tr('features_unsaved') }}</span>
          </button>
          <button type="button" role="tab" :aria-selected="scenarioTab === 'models'" :class="{ on: scenarioTab === 'models' }" name="mce-scenario-models" @click="scenarioTab = 'models'">
            <i class="pi pi-sitemap" aria-hidden="true" /> {{ tr('models') }} <span class="mce__tabcount">{{ metamodels.length }}</span><span v-if="shownEdited.size" class="mce__tag">{{ tr('edited') }} {{ shownEdited.size }}</span><span v-if="modelsUnsaved" class="mce__tag">{{ tr('features_unsaved') }}</span>
          </button>
          <button type="button" role="tab" :aria-selected="scenarioTab === 'modules'" :class="{ on: scenarioTab === 'modules' }" name="mce-scenario-modules" @click="scenarioTab = 'modules'">
            <i class="pi pi-box" aria-hidden="true" /> {{ tr('modules_tab') }} <span class="mce__tabcount">{{ trialModules.total }}</span>
          </button>
        </nav>
        <div v-show="scenarioTab === 'features'" role="tabpanel" class="mce__scentab">
          <div class="mce__head"><h3>{{ tr('features') }} <span class="mce__muted">{{ draftEffective.size }}/{{ featureTotal }}</span></h3></div>
          <div class="mce__ftbar">
            <InputText v-model="featureFilter" size="small" :placeholder="tr('features_filter')" class="mce__ftsearch" name="mce-feature-filter" />
            <div class="mce__seg" role="radiogroup" :aria-label="tr('ft_view')" name="mce-feature-view">
              <button type="button" role="radio" :aria-checked="!onlyFile" :class="{ on: !onlyFile }" name="mce-view-all" @click="onlyFile = false">{{ tr('ft_view_all') }} <span class="mce__tabcount">{{ featureTotal }}</span></button>
              <button type="button" role="radio" :aria-checked="onlyFile" :class="{ on: onlyFile }" name="mce-view-file" @click="onlyFile = true">{{ tr('ft_view_file') }} <span class="mce__tabcount">{{ hereFeatures.length }}</span></button>
            </div>
          </div>
          <div class="mce__ftopts">
            <label class="mce__check"><input v-model="autoHere" type="checkbox" name="mce-auto-here" /> {{ tr('auto_here') }}</label>
          </div>
          <div class="mce__selcheck" :class="`mce__selcheck--${draftIssues ? 'bad' : checkState}`" role="status" aria-live="polite" name="mce-selection-check">
            <template v-if="draftIssues"><i class="pi pi-times-circle" aria-hidden="true" /><span>{{ tr('features_invalid', { n: draftIssues }) }}</span></template>
            <template v-else-if="checkState === 'checking'"><i class="pi pi-spin pi-spinner" aria-hidden="true" /><span>{{ tr('selection_checking') }}</span></template>
            <template v-else-if="checkState === 'ok'"><i class="pi pi-check-circle" aria-hidden="true" /><span>{{ tr('selection_ok') }}</span></template>
            <template v-else-if="checkState === 'bad'"><i class="pi pi-times-circle" aria-hidden="true" /><span>{{ tr('selection_bad') }}<template v-for="(d, i) in selectionCheck.diagnostics.slice(0, 3)" :key="i"><br /><small>{{ d.message }}</small></template></span></template>
          </div>
          <FeatureTree v-if="featureTree" :tree="featureTree" :chosen="shownSelection" :here="hereFeatures" :filter="featureFilter" :only="onlyFile ? hereFeatures : null" @toggle="toggleDraft" />
          <ul v-else class="mce__features">
            <li v-for="f in shownFeatures.filter((f) => !onlyFile || hereFeatures.includes(f.name))" :key="f.name" :class="{ 'mce__fhere': hereFeatures.includes(f.name) }" :style="{ paddingLeft: featureFilter || onlyFile ? 0 : `${(f.depth - 1) * 14}px` }">
              <label>
                <input type="checkbox" :name="`mce-feature-${f.name}`" :checked="shownSelection.has(f.name)" @change="toggleFeature(f.name, $event.target.checked)" />
                <span>{{ f.name }}</span>
                <small v-if="f.kind === 'mandatory'">{{ tr('required') }}</small>
              </label>
            </li>
          </ul>
        </div>
        <div v-if="scenarioTab === 'models'" role="tabpanel" class="mce__scentab mce__scentab--models">
          <ModuleModels ref="modelsPanel" :trial="trial ?? {}" :metamodels="metamodels" :instances="shownInstances" :edited="shownEdited" :check="modelCheck" :checking="checkingModels" @update="setInstance" @reset="resetInstance" @check="checkModels" />
        </div>
        <div v-show="scenarioTab === 'modules'" role="tabpanel" class="mce__scentab" name="mce-scenario-modules-panel">
          <div class="mce__head"><h3>{{ tr('mods_title') }} <span class="mce__muted">{{ trialModules.total }}</span></h3></div>
          <p class="mce__hint">{{ tr('mods_intro') }}</p>
          <section v-if="trialModules.self" class="mce__modsec" name="mce-mods-self">
            <h4 class="mce__modhead"><i class="pi pi-folder-open" aria-hidden="true" /> {{ tr('mods_self') }}</h4>
            <div class="mce__modrow mce__modrow--self">
              <span class="mce__modname">{{ trialModules.self.name }}<small>{{ trialModules.self.from }}</small></span>
              <span v-if="trialModules.self.contributes" class="mce__modtag mce__modtag--code" :title="tr('mods_code_title')"><i class="pi pi-code" aria-hidden="true" /> {{ tr('mods_code') }}</span>
            </div>
          </section>
          <section class="mce__modsec" name="mce-mods-required">
            <h4 class="mce__modhead"><i class="pi pi-link" aria-hidden="true" /> {{ tr('mods_required') }} <span class="mce__tabcount">{{ trialModules.required.length }}</span></h4>
            <p class="mce__hint">{{ trialModules.required.length ? tr('mods_required_hint') : tr('mods_required_none') }}</p>
            <div v-for="m in trialModules.required" :key="m.from" class="mce__modrow">
              <span class="mce__modname">{{ m.name }}<small>{{ m.from }}</small><span v-if="m.requiredBy.length" class="mce__modwhy"><i class="pi pi-arrow-up-left" aria-hidden="true" /> {{ tr('mods_required_by', { names: requirerNames(m.requiredBy) }) }}</span></span>
              <span v-if="m.contributes" class="mce__modtag mce__modtag--code" :title="tr('mods_code_title')"><i class="pi pi-code" aria-hidden="true" /> {{ tr('mods_code') }}</span>
              <span class="mce__modlock" :title="tr('mods_locked')"><i class="pi pi-lock" aria-hidden="true" /></span>
            </div>
          </section>
          <section class="mce__modsec" name="mce-mods-added">
            <h4 class="mce__modhead"><i class="pi pi-plus-circle" aria-hidden="true" /> {{ tr('mods_added') }} <span class="mce__tabcount">{{ trialModules.added.length }}</span></h4>
            <p class="mce__hint">{{ trialModules.added.length ? tr('modules_tab_hint') : tr('modules_tab_none') }}</p>
            <div class="mce__modadd" name="mce-mods-add">
              <Select v-model="toAdd" :options="addable" option-label="name" option-value="from" filter :filter-fields="['name', 'from']" show-clear size="small" :placeholder="addable.length ? tr('mods_add_pick') : tr('mods_add_none')" :empty-filter-message="tr('mods_add_nomatch')" :disabled="!addable.length || trialLoading" class="mce__modpick" name="mce-mods-pick">
                <template #option="{ option }">
                  <span class="mce__modname">{{ option.name }}<small>{{ option.from }}</small></span>
                </template>
              </Select>
              <Button icon="pi pi-plus" size="small" :label="tr('mods_add')" :disabled="!toAdd" :loading="trialLoading" name="mce-mods-add-one" @click="addOne" />
            </div>
            <div v-for="m in trialModules.added" :key="m.from" class="mce__modrow">
              <span class="mce__modname">{{ m.name }}<small>{{ m.from }}</small><span v-if="m.requiredBy.length" class="mce__modwhy"><i class="pi pi-arrow-up-left" aria-hidden="true" /> {{ tr('mods_also_required', { names: requirerNames(m.requiredBy) }) }}</span></span>
              <span v-if="m.contributes" class="mce__modtag mce__modtag--code" :title="tr('mods_code_title')"><i class="pi pi-code" aria-hidden="true" /> {{ tr('mods_code') }}</span>
              <button type="button" class="mce__link" :name="`mce-drop-${m.name}`" :disabled="trialLoading" @click="dropAlongside(m.from)">{{ tr('derive_remove') }}</button>
            </div>
          </section>
        </div>
      </div>
      <template #footer>
        <span class="mce__scenfoot" :class="unsaved ? 'mce__scenfoot--warn' : draftIssues ? 'mce__scenfoot--bad' : 'mce__muted'">{{ unsaved ? tr('features_unsaved_hint') : draftIssues ? tr('features_invalid', { n: draftIssues }) : tr('scenario_summary', { n: draftEffective.size, m: shownEdited.size }) }}</span>
        <Button :label="unsaved ? tr('features_discard') : tr('close')" text size="small" name="mce-scenario-close" @click="dock.scenario = false" />
        <span v-if="unsaved && !draftIssues && checkState === 'checking'" class="mce__savecheck" role="status" name="mce-save-checking"><i class="pi pi-spin pi-spinner" aria-hidden="true" /> {{ tr('config_checking') }}</span>
        <span v-else-if="unsaved && !draftIssues && checkState === 'bad'" class="mce__savecheck mce__savecheck--bad" role="alert" :title="selectionCheck.diagnostics.map((d) => d.message).join('\n')" name="mce-save-bad"><i class="pi pi-times-circle" aria-hidden="true" /> {{ tr('config_bad') }}</span>
        <Button :label="tr('features_save')" icon="pi pi-save" size="small" :disabled="!unsaved || draftIssues > 0 || checkState !== 'ok'" :title="draftIssues ? tr('features_invalid', { n: draftIssues }) : checkState === 'bad' ? selectionCheck.diagnostics.map((d) => d.message).join('\n') || tr('config_bad') : null" name="mce-scenario-save" @click="saveDraft" />
      </template>
    </Dialog>
    <Dialog v-model:visible="whole.open" modal :header="tr('whole_title')" :style="{ width: '42rem', maxWidth: '96vw' }" name="mce-whole-dialog">
      <div v-if="whole.running" class="mce__whole" role="status" aria-live="polite" name="mce-whole-progress">
        <p><i class="pi pi-spin pi-spinner" aria-hidden="true" /> {{ whole.phase === 'read' ? tr('whole_reading', { done: whole.done, total: whole.total }) : tr('whole_running', { done: whole.done, total: whole.total }) }}</p>
        <progress class="mce__wholebar" :value="whole.done" :max="whole.total || 1" />
      </div>
      <template v-else-if="whole.result">
        <p v-if="whole.result.cancelled" class="mce__muted" name="mce-whole-cancelled">{{ tr('whole_cancelled') }}</p>
        <div v-else-if="whole.result.ok" class="mce__selcheck mce__selcheck--ok" role="status" name="mce-whole-ok"><i class="pi pi-check-circle" aria-hidden="true" /><span>{{ tr('whole_ok', { n: whole.result.files, s: (whole.ms / 1000).toFixed(1) }) }}</span></div>
        <template v-else>
          <div class="mce__selcheck mce__selcheck--bad" role="alert" name="mce-whole-bad"><i class="pi pi-times-circle" aria-hidden="true" /><span>{{ t('moduleCodeEditor.whole_bad', { n: whole.result.errors.length }, whole.result.errors.length) }}</span></div>
          <ul class="mce__wholelist" name="mce-whole-errors">
            <li v-for="(e, i) in whole.result.errors" :key="i">
              <button v-if="e.path" type="button" class="mce__wholefile" @click="openWholeError(e)"><code>{{ e.path }}</code><span v-if="e.line"> · {{ tr('pv_template_line', { n: e.line }) }}</span></button>
              <strong>{{ tr(`phase_${e.phase}`) }}</strong>
              <pre>{{ e.message }}</pre>
              <p v-if="e.hint" class="mce__hint">{{ e.hint }}</p>
            </li>
          </ul>
        </template>
      </template>
      <p class="mce__hint">{{ tr('whole_module_note') }}</p>
      <template #footer>
        <Button v-if="whole.running" text severity="secondary" :label="tr('cancel')" name="mce-whole-cancel" @click="stopWhole" />
        <Button v-else text severity="secondary" :label="tr('close')" @click="whole.open = false" />
      </template>
    </Dialog>
    <Dialog v-model:visible="saveDialog.open" modal :header="tr('save_title')" :style="{ width: '26rem', maxWidth: '96vw' }">
      <form class="mce__form" @submit.prevent="confirmSave">
        <label>{{ tr('save_message') }}<InputText v-model="saveDialog.message" fluid name="mce-save-message" /></label>
        <label v-if="Object.keys(changes).length">{{ tr('save_branch') }}<InputText v-model="saveDialog.branch" fluid name="mce-save-branch" /></label>
        <div v-if="otherCount" class="mce__saveothers" name="mce-save-others">
          <span>{{ tr('save_others') }}</span>
          <ul class="mce__plain">
            <li v-for="group in othersList()" :key="group.location">{{ tr('save_other_row', { module: shortName(group.location), branch: otherBranches[group.location] ?? 'main', n: group.changes.length }) }}</li>
          </ul>
        </div>
      </form>
      <template #footer>
        <Button text severity="secondary" :label="tr('cancel')" @click="saveDialog.open = false" />
        <Button :label="tr('save')" :loading="saveDialog.busy" :disabled="!saveDialog.message.trim()" name="mce-save-confirm" @click="confirmSave" />
      </template>
    </Dialog>

    <Dialog v-model:visible="pathDialog.open" modal :header="tr('rename')" :style="{ width: '30rem', maxWidth: '96vw' }">
      <InputText v-model="pathDialog.value" fluid name="mce-rename" @keydown.enter="confirmPath" />
      <p v-if="pathDialog.error" class="mce__problem">{{ pathDialog.error }}</p>
      <template #footer>
        <Button text severity="secondary" :label="tr('cancel')" @click="pathDialog.open = false" />
        <Button :label="tr('accept')" name="mce-rename-confirm" @click="confirmPath" />
      </template>
    </Dialog>

    <Dialog :visible="askDialog.open" modal :closable="false" :header="askDialog.title" :style="{ width: '24rem', maxWidth: '96vw' }">
      <p>{{ askDialog.text }}</p>
      <template #footer>
        <Button text severity="secondary" :label="tr('stay')" @click="answer(false)" />
        <Button severity="danger" :label="askDialog.accept" name="mce-ask-accept" @click="answer(true)" />
      </template>
    </Dialog>
  </section>
</template>

<style scoped>
.mce { display: flex; flex-direction: column; gap: 8px; min-height: 0; height: calc(100vh - 220px); min-height: 520px; padding: 10px 14px 12px; box-sizing: border-box; }
.mce__state { display: flex; align-items: center; gap: 10px; padding: 32px; color: var(--p-text-muted-color); }
.mce__state--bad { color: var(--status-bad, #c62828); }
.mce__state--loading { flex: 1; flex-direction: column; justify-content: center; gap: 12px; padding: 0; font-size: 14px; }
.mce__state--loading .pi { font-size: 26px; color: var(--p-primary-color); }
.mce__bar { display: flex; align-items: center; gap: 10px; }
.mce__branch { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--p-text-muted-color); }
.mce__branch select { padding: 4px 8px; border: 1px solid var(--p-content-border-color); border-radius: 6px; background: var(--p-content-background); color: var(--p-text-color); font: inherit; }
.mce__spacer { flex: 1; }
.mce__count { font-size: 12px; color: var(--p-text-muted-color); }
.mce__notice { margin: 0; padding: 6px 12px; border-radius: 6px; font-size: 13px; cursor: pointer; }
.mce__notice--error { color: var(--status-bad, #c62828); background: color-mix(in srgb, currentColor 10%, transparent); }
.mce__notice--success { color: var(--status-good, #2e7d32); background: color-mix(in srgb, currentColor 10%, transparent); }
.mce__body { display: flex; flex: 1; min-height: 0; border: 1px solid var(--p-content-border-color); border-radius: 8px; overflow: hidden; background: var(--p-content-background); }
.mce__side { width: 280px; max-width: calc(100% - 360px); flex-shrink: 0; display: flex; flex-direction: column; }
.mce__gutter { flex: none; position: relative; z-index: 3; background: var(--p-content-border-color); outline: none; touch-action: none; transition: background-color 0.12s, box-shadow 0.12s; }
.mce__gutter--col { width: 1px; cursor: col-resize; }
.mce__gutter--row { height: 1px; cursor: row-resize; }
.mce__gutter::after { content: ''; position: absolute; }
.mce__gutter--col::after { inset: 0 -4px; }
.mce__gutter--row::after { inset: -4px 0; }
.mce__gutter:hover, .mce__gutter:focus-visible { background: var(--p-primary-color); box-shadow: 0 0 0 1px var(--p-primary-color); }
.mce--resizing-col, .mce--resizing-col * { cursor: col-resize !important; user-select: none !important; }
.mce--resizing-row, .mce--resizing-row * { cursor: row-resize !important; user-select: none !important; }

.mce__docktabs { display: flex; border-bottom: 1px solid var(--p-content-border-color); }
.mce__docktabs > button.on { color: var(--p-text-color); border-bottom-color: var(--p-primary-color); font-weight: 500; }
.mce__panel { flex: 1; overflow: auto; padding: 10px 0 14px; }
.mce__tools { display: flex; align-items: center; gap: 6px; padding: 0 12px 8px; }
.mce__tools--new { flex-wrap: wrap; gap: 2px 4px; padding-left: 8px; padding-right: 8px; }
.mce__tools--new > :deep(.p-button) { flex: none; }
.mce__newinline { display: flex; align-items: center; flex: 1; min-width: 0; }
.mce__newinline :deep(input) { flex: 1; min-width: 0; width: 0; }
.mce__newinline :deep(.p-button) { flex: none; }
.mce__filter { flex: 1; min-width: 0; }
.mce__main { position: relative; flex: 1; min-width: 0; display: flex; flex-direction: column; }
.mce__files { display: flex; overflow-x: auto; border-bottom: 1px solid var(--p-content-border-color); scrollbar-width: thin; }
.mce__file { display: flex; align-items: center; gap: 6px; padding: 5px 6px 5px 12px; font-size: 12.5px; cursor: pointer; white-space: nowrap; color: var(--p-text-muted-color); border-right: 1px solid var(--p-content-border-color); border-bottom: 2px solid transparent; }
.mce__file:hover { background: var(--p-content-hover-background); }
.mce__file--on { color: var(--p-text-color); border-bottom-color: var(--p-primary-color); background: var(--p-content-hover-background); }
.mce__x { border: 0; background: transparent; color: var(--p-text-muted-color); cursor: pointer; padding: 2px 4px; border-radius: 4px; font-size: 10px; opacity: 0.6; }
.mce__file:hover .mce__x, .mce__file--on .mce__x { opacity: 1; }
.mce__x:hover { background: var(--p-content-border-color); color: var(--p-text-color); }
.mce__dirty { font-size: 9px; }
.mce__lock { font-size: 10px; color: var(--p-text-muted-color); }
.mce__pane2 { display: flex; flex-direction: column; flex: 1 1 0; min-height: 0; overflow: hidden; }
.mce__panebar { flex: none; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 6px 10px; border-bottom: 1px solid var(--p-content-border-color); }
.mce__panesub { flex: none; display: flex; align-items: center; gap: 8px; padding: 6px 12px; border-bottom: 1px solid var(--p-content-border-color); }
.mce__panesub .mce__stale { margin-left: auto; }
.mce__tabcount { font-size: 11px; font-weight: 600; padding: 0 6px; border-radius: 8px; color: var(--p-text-muted-color); background: var(--p-content-hover-background); border: 1px solid var(--p-content-border-color); }
.mce__tabstale { font-size: 7px; color: var(--status-warn, #b26a00); }
.mce__docktabs { align-items: stretch; flex: none; }
.mce__step { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 50%; font-size: 11px; font-weight: 700; color: var(--p-primary-contrast-color, #fff); background: var(--p-primary-color); }
.mce__panefile { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--p-text-muted-color); font-size: 12px; }
.mce__panebar--one { flex-wrap: nowrap; }
.mce__panebar--one > * { flex-shrink: 0; white-space: nowrap; }
.mce__panebar--one > .mce__panefile, .mce__panebar--one > .mce__spacer { flex-shrink: 1; }
.mce__panebody { flex: 1; display: flex; flex-direction: column; min-height: 0; overflow: auto; }
.mce__whole p { margin: 0 0 8px; }
.mce__wholebar { width: 100%; height: 8px; accent-color: var(--p-primary-color); }
.mce__wholelist { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 10px; max-height: 55vh; overflow: auto; }
.mce__wholelist li { padding: 8px 10px; border: 1px solid color-mix(in srgb, var(--status-bad, #dc2626) 35%, transparent); border-radius: 8px; }
.mce__wholelist strong { display: block; margin-top: 4px; font-size: 12.5px; }
.mce__wholelist pre { margin: 4px 0 0; white-space: pre-wrap; font-family: var(--font-mono, monospace); font-size: 12px; }
.mce__wholefile { border: 0; background: none; padding: 0; color: var(--p-primary-color); cursor: pointer; font: inherit; font-size: 12.5px; text-align: left; overflow-wrap: anywhere; }
.mce__wholefile:hover { text-decoration: underline; }
.mce__dockclose { flex: none; border: 0; background: none; padding: 4px 6px; color: var(--p-text-muted-color); cursor: pointer; }
.mce__gutter--row.mce__gutter { height: 1px; }
.mce__codebox { position: relative; flex: 1 0 140px; min-height: 140px; border-top: 1px solid var(--p-content-border-color); }
.mce__codebox--off { flex: 0 0 0; min-height: 0; border-top: 0; overflow: hidden; }
.mce__scentab--models { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; }
.mce__scenrow { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 8px 12px; }
.mce__scenbtn { display: inline-flex; align-items: center; gap: 7px; padding: 6px 12px; border: 1px solid color-mix(in srgb, var(--p-primary-color) 55%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--p-primary-color) 10%, var(--p-content-background)); color: var(--p-text-color); font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; box-shadow: 0 1px 2px color-mix(in srgb, var(--p-primary-color) 18%, transparent); transition: background-color 0.12s, border-color 0.12s, box-shadow 0.12s; }
.mce__scenbtn > .pi:first-child { color: var(--p-primary-color); font-size: 13px; }
.mce__scenbtn:hover, .mce__scenbtn--on { border-color: var(--p-primary-color); background: color-mix(in srgb, var(--p-primary-color) 18%, var(--p-content-background)); box-shadow: 0 2px 6px color-mix(in srgb, var(--p-primary-color) 25%, transparent); }
.mce__scenbtn:focus-visible { outline: 2px solid var(--p-primary-color); outline-offset: 2px; }
.mce__scenpanel { font-size: 13px; display: flex; flex-direction: column; min-height: 100%; height: 100%; }
.mce__ftopts { display: flex; align-items: center; margin: 0 0 8px; }
.mce__ftopts label { margin: 0; }
.mce__ftbar { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 16px; margin-bottom: 8px; }
.mce__search { display: flex; flex-direction: column; gap: 4px; padding: 4px 6px 6px; }
.mce__searchrow { display: flex; align-items: center; gap: 2px; }
.mce__sfield { flex: 1; min-width: 0; display: flex; align-items: center; gap: 4px; padding: 0 4px 0 7px; border: 1px solid var(--p-content-border-color); border-radius: 6px; background: var(--p-content-background); }
.mce__sfield:focus-within { border-color: var(--p-primary-color); }
.mce__sfieldicon { font-size: 11px; color: var(--p-text-muted-color); }
.mce__sinput { flex: 1; min-width: 0; padding: 5px 0; border: 0; outline: none; background: transparent; font: inherit; font-size: 12.5px; color: var(--p-text-color); }
.mce__sclear { border: 0; background: none; padding: 2px; color: var(--p-text-muted-color); cursor: pointer; font-size: 10px; }
.mce__sicon { flex: none; width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid transparent; border-radius: 5px; background: none; color: var(--p-text-muted-color); cursor: pointer; font: inherit; font-size: 12px; }
.mce__sicon .pi { font-size: 12px; }
.mce__sicon:hover:not(:disabled) { background: var(--p-content-hover-background); color: var(--p-text-color); }
.mce__sicon:disabled { opacity: 0.35; cursor: default; }
.mce__sicon--on { border-color: var(--p-primary-color); background: color-mix(in srgb, var(--p-primary-color) 14%, transparent); color: var(--p-primary-color); }
.mce__sicon--text { font-weight: 600; font-size: 11.5px; }
.mce__sicon--ghost { visibility: hidden; }
.mce__results { flex: 1; min-height: 0; overflow: auto; padding: 0 2px 8px; font-size: 12px; }
.mce__resinfo { margin: 0; padding: 2px 8px 6px; color: var(--p-text-muted-color); font-size: 11.5px; }
.mce__reshead { display: flex; align-items: center; gap: 5px; padding: 3px 6px; border-radius: 4px; cursor: pointer; white-space: nowrap; }
.mce__reshead:hover { background: var(--p-content-hover-background); }
.mce__resfold { font-size: 9px; color: var(--p-text-muted-color); }
.mce__resname { font-weight: 600; color: var(--p-text-color); }
.mce__resdir { min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--p-text-muted-color); font-size: 11px; }
.mce__rescount { margin-left: auto; flex: none; padding: 0 6px; border-radius: 999px; background: var(--p-content-hover-background); font-size: 10.5px; color: var(--p-text-muted-color); }
.mce__resact { flex: none; border: 0; background: none; padding: 1px 3px; color: var(--p-text-muted-color); cursor: pointer; }
.mce__resact:hover { color: var(--p-primary-color); }
.mce__resline { display: flex; gap: 6px; width: 100%; padding: 2px 6px 2px 20px; border: 0; border-radius: 4px; background: none; text-align: left; font: inherit; font-size: 11.5px; color: var(--p-text-color); cursor: pointer; white-space: nowrap; }
.mce__resline:hover { background: var(--p-content-hover-background); }
.mce__resln { flex: none; min-width: 22px; text-align: right; color: var(--p-text-muted-color); font-family: var(--font-mono, monospace); }
.mce__restext { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-family: var(--font-mono, monospace); }
.mce__restext mark { background: color-mix(in srgb, #f59e0b 40%, transparent); color: inherit; border-radius: 2px; }
.mce__restext mark.mce__resmark--repl { background: color-mix(in srgb, #ef4444 25%, transparent); text-decoration: line-through; }
.mce__resins { background: color-mix(in srgb, #10b981 30%, transparent); text-decoration: none; border-radius: 2px; }
.mce__resmore { margin: 0; padding: 2px 6px 4px 48px; color: var(--p-text-muted-color); font-size: 11px; }
.mce__ftbar .mce__check { margin: 0; }
.mce__selcheck { display: flex; align-items: flex-start; gap: 6px; margin: 0 0 8px; padding: 5px 10px; border-radius: 6px; font-size: 12.5px; }
.mce__selcheck:empty { display: none; }
.mce__selcheck .pi { margin-top: 2px; }
.mce__selcheck--checking { color: var(--p-text-muted-color); background: var(--p-content-hover-background); }
.mce__selcheck--ok { color: #047857; background: color-mix(in srgb, #10b981 12%, transparent); }
.mce__selcheck--bad { color: var(--status-bad, #dc2626); background: rgba(220, 38, 38, 0.06); }
.mce__scenfoot--warn { color: #b45309; }
.mce__savecheck { display: inline-flex; align-items: center; gap: 6px; align-self: center; font-size: 12px; color: var(--p-text-muted-color); }
.mce__savecheck--bad { color: var(--status-bad, #dc2626); cursor: help; }
.mce__rederive { animation: mce-rederive 1.2s ease-in-out infinite; }
@keyframes mce-rederive { 0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--p-primary-color) 55%, transparent); filter: none; } 50% { box-shadow: 0 0 0 5px color-mix(in srgb, var(--p-primary-color) 0%, transparent); filter: brightness(1.25); } }
@media (prefers-reduced-motion: reduce) { .mce__rederive { animation: none; outline: 2px solid var(--p-primary-color); outline-offset: 2px; } }
.mce__dbgtoggle { display: inline-flex; align-items: center; gap: 6px; margin-right: 8px; padding: 2px 4px; border: 0; border-radius: 6px; background: none; font: inherit; font-size: 12.5px; color: var(--p-text-muted-color); cursor: pointer; }
.mce__dbgtoggle:disabled { opacity: 0.45; cursor: not-allowed; }
.mce__dbgtoggle:focus-visible { outline: 2px solid var(--p-primary-color); outline-offset: 1px; }
.mce__dbgtoggle--on { color: var(--p-text-color); }
.mce__switch { position: relative; width: 28px; height: 16px; flex: none; border-radius: 999px; background: var(--p-content-border-color); transition: background 0.15s; }
.mce__knob { position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgb(0 0 0 / 0.25); transition: transform 0.15s; }
.mce__dbgtoggle--on .mce__switch { background: var(--p-primary-color); }
.mce__dbgtoggle--on .mce__knob { transform: translateX(12px); }
.mce__bug { flex: none; }
.mce__seg { display: inline-flex; padding: 2px; border: 1px solid var(--p-content-border-color); border-radius: 8px; background: var(--p-content-hover-background); }
.mce__seg button { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border: 0; border-radius: 6px; background: none; font: inherit; font-size: 13px; color: var(--p-text-muted-color); cursor: pointer; }
.mce__seg button.on { background: var(--p-content-background); color: var(--p-text-color); box-shadow: 0 1px 3px rgb(0 0 0 / 0.12); }
.mce__seg button:focus-visible { outline: 2px solid var(--p-primary-color); outline-offset: 1px; }
.mce__fhere { background: color-mix(in srgb, var(--p-primary-color) 20%, transparent); box-shadow: inset 3px 0 0 var(--p-primary-color); border-radius: 4px; font-weight: 600; }
.mce__ftsearch { width: 220px; }
.mce__autorow { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.mce__autorow .mce__check { margin: 0; }
.mce__autochecks { display: flex; flex-direction: column; gap: 4px; }
.mce__autorow { margin: 4px 0 8px; }
.mce__tabbad { font-size: 11px; font-weight: 700; padding: 0 6px; border-radius: 8px; color: #fff; background: var(--status-bad, #dc2626); }
.mce__needed--bad { color: var(--status-bad, #dc2626); background: rgba(220, 38, 38, 0.06); }
.mce__scenfoot--bad { color: var(--status-bad, #dc2626); }
.mce__scentabs { position: sticky; top: 0; z-index: 1; margin: 0 0 10px; background: var(--p-dialog-background, var(--p-content-background)); }
.mce__scentabs > button .pi { font-size: 12px; }
.mce__scentabs .mce__tag { margin-left: 2px; }
.mce__scentab > .mce__head:first-child { margin-top: 0; }
.mce__modsec { margin: 0 0 14px; }
.mce__modadd { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; }
.mce__modpick { flex: 1; min-width: 0; }
:global(.p-select-option) .mce__modname { flex: 1; display: flex; flex-direction: column; }
.mce__modhead { display: flex; align-items: center; gap: 6px; margin: 0 0 2px; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.03em; color: var(--p-text-muted-color); }
.mce__modhead .pi { font-size: 12px; }
.mce__modsec > .mce__hint { margin: 0 0 6px; }
.mce__modrow { display: flex; align-items: center; gap: 8px; padding: 6px 10px; margin-bottom: 4px; border: 1px solid var(--p-content-border-color); border-radius: 8px; }
.mce__modrow--self { border-color: var(--p-primary-color); background: color-mix(in srgb, var(--p-primary-color) 8%, transparent); }
.mce__modrow .mce__modname { flex: 1; font-size: 13px; font-weight: 600; color: var(--p-text-color); }
.mce__modrow .mce__modname small { font-weight: 400; }
.mce__modwhy { margin-top: 2px; font-size: 11.5px; font-weight: 400; color: var(--p-text-color); opacity: 0.8; }
.mce__modwhy .pi { font-size: 10px; }
.mce__modtag { flex: none; display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 999px; font-size: 11px; white-space: nowrap; }
.mce__modtag--code { background: color-mix(in srgb, #10b981 16%, transparent); color: #047857; }
.mce__modlock { flex: none; color: var(--p-text-muted-color); font-size: 12px; }
.mce__modicon { font-size: 12px; color: var(--p-text-muted-color); }
.mce__modname { display: flex; flex-direction: column; min-width: 0; }
.mce__modname small { font-size: 11px; color: var(--p-text-muted-color); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mce__scenopen { font-size: 11px; color: var(--p-primary-color); }
.mce__scenfoot { margin-right: auto; font-size: 12px; align-self: center; }
.mce__scenpanel .mce__features { margin-top: 6px; }
.mce__needed { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 0 12px 8px; padding: 8px 10px; border-radius: 6px; font-size: 12px; background: color-mix(in srgb, var(--status-warn, #b26a00) 10%, transparent); border: 1px solid color-mix(in srgb, var(--status-warn, #b26a00) 35%, transparent); }
.mce__needed > span { flex: 1; min-width: 160px; }
.mce__chipx { display: inline-flex; align-items: center; gap: 4px; padding: 2px 9px; border-radius: 10px; font: inherit; font-size: 12px; color: var(--p-text-color); background: var(--p-content-background); border: 1px solid var(--p-content-border-color); cursor: pointer; }
.mce__chipx--plain { cursor: default; color: var(--p-text-muted-color); }
.mce__comp.mce__comp--dialog { padding: 0; }
.mce__chipx:hover { border-color: var(--p-primary-color); }
.mce.mce--max { position: fixed; inset: 0; z-index: 1000; height: 100vh; min-height: 0; background: var(--p-content-background, var(--p-surface-0, #fff)); }
.mce__outside { color: var(--status-warn, #b26a00); cursor: help; }
.mce__comp { flex: none; padding: 6px 12px 4px; display: flex; flex-direction: column; gap: 6px; }
.mce__compmain, .mce__compitem { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 6px; border: 1px solid var(--p-content-border-color); }
.mce__compmain { border-color: color-mix(in srgb, var(--p-primary-color) 55%, transparent); background: color-mix(in srgb, var(--p-primary-color) 9%, transparent); }
.mce__compitem--on { outline: 2px solid color-mix(in srgb, var(--p-primary-color) 45%, transparent); }
.mce__compstar { color: var(--p-primary-color); }
.mce__compicon { color: var(--p-text-muted-color); font-size: 12px; }
.mce__compinfo { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.25; }
.mce__compinfo > strong, .mce__compinfo > span:not(.mce__comptag) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
.mce__compinfo small { color: var(--p-text-muted-color); font-size: 11px; }
.mce__comptag { font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--p-primary-color); }
.mce__comphead { margin: 4px 0 0; font-size: 12px; font-weight: 600; color: var(--p-text-muted-color); }
.mce__complist { display: flex; flex-direction: column; gap: 4px; margin: 0; }
.mce__compacts { flex: none; display: inline-flex; }
.mce__saveothers { font-size: 13px; display: flex; flex-direction: column; gap: 4px; }
.mce__saveothers ul { padding-left: 16px; list-style: disc; color: var(--p-text-muted-color); }
.mce__dirty--create { color: var(--status-good, #2e7d32); }
.mce__dirty--update { color: var(--status-warn, #b26a00); }
.mce__annbar { position: absolute; top: 6px; right: 22px; z-index: 6; display: inline-flex; align-items: center; gap: 1px; padding: 2px; border: 1px solid var(--p-content-border-color); border-radius: 8px; background: var(--p-content-background); box-shadow: 0 2px 8px rgb(0 0 0 / 0.14); }
.mce__annsep { width: 1px; height: 16px; margin: 0 2px; background: var(--p-content-border-color); }
.mce__annbtn { display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px; border: 1px solid transparent; border-radius: 6px; background: none; font: inherit; font-size: 12px; color: var(--p-text-color); cursor: pointer; }
.mce__annbtn:hover:not(:disabled) { border-color: var(--p-content-border-color); background: var(--p-content-hover-background); }
.mce__annbtn:disabled { opacity: 0.45; cursor: not-allowed; }
.mce__annbtn .pi { font-size: 12px; color: var(--p-primary-color); }
.mce__annbtn--icon { padding: 3px 6px; }
.mce__pick { position: absolute; inset: 0; z-index: 30; display: flex; justify-content: center; align-items: flex-start; padding-top: 70px; background: rgb(0 0 0 / 0.08); }
.mce__pickbox { width: min(460px, 92%); max-height: 70%; display: flex; flex-direction: column; border: 1px solid var(--p-content-border-color); border-radius: 10px; background: var(--p-content-background); box-shadow: 0 12px 32px rgb(0 0 0 / 0.25); overflow: hidden; }
.mce__pickhead { display: flex; align-items: center; gap: 8px; padding: 9px 12px 4px; font-size: 12px; color: var(--p-text-muted-color); }
.mce__pickhead .pi { color: var(--p-primary-color); }
.mce__pickinput { margin: 4px 10px 8px; padding: 7px 10px; border: 1px solid var(--p-primary-color); border-radius: 6px; font: inherit; font-size: 13px; font-family: var(--font-mono, monospace); background: var(--p-content-background); color: var(--p-text-color); outline: none; }
.mce__picklist { list-style: none; margin: 0; padding: 0 4px 4px; overflow: auto; }
.mce__pickitem { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 6px; font-size: 13px; cursor: pointer; }
.mce__pickitem--on { background: var(--p-highlight-background, var(--p-content-hover-background)); }
.mce__pickdot { width: 9px; height: 9px; border-radius: 50%; flex: none; }
.mce__pickname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mce__pickhint { flex: none; font-size: 11px; color: var(--p-text-muted-color); }
.mce__pickhint--warn { color: var(--status-warn, #b26a00); }
.mce__picknone { padding: 8px; font-size: 12px; color: var(--p-text-muted-color); }
.mce__pickkeys { margin: 0; padding: 6px 12px; border-top: 1px solid var(--p-content-border-color); font-size: 11px; color: var(--p-text-muted-color); }
.mce__crumbs { display: flex; align-items: center; gap: 2px; padding: 2px 6px 2px 10px; min-height: 30px; font-size: 12px; color: var(--p-text-muted-color); border-bottom: 1px solid var(--p-content-border-color); overflow: hidden; white-space: nowrap; }
.mce__crumb { border: 0; background: transparent; color: inherit; padding: 1px 3px; border-radius: 4px; font: inherit; }
button.mce__crumb { cursor: pointer; }
button.mce__crumb:hover { background: var(--p-content-hover-background); color: var(--p-text-color); }
.mce__crumb--file { color: var(--p-text-color); }
.mce__sep { opacity: 0.5; }
.mce__cfg { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 6px 12px; border-bottom: 1px solid var(--p-content-border-color); }
.mce__scenario { display: inline-flex; align-items: center; gap: 8px; border: 0; background: transparent; color: var(--p-text-color); font: inherit; font-size: 13px; padding: 2px 4px; border-radius: 6px; cursor: pointer; }
.mce__scenario:hover { background: var(--p-content-hover-background); }
.mce__scenarioedit { font-size: 11px; color: var(--p-text-muted-color); }
.mce__grouplabel { font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--p-text-muted-color); }
.mce__stale { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--status-warn, #b26a00); }
.mce__stale .pi { font-size: 7px; }
.mce__split { display: flex; flex: 1; min-height: 0; }
.mce__editor { position: relative; flex: 1; min-width: 0; min-height: 0; }
.mce__monaco { position: absolute; inset: 0; }
.mce__empty { position: absolute; inset: 0; margin: 0; }
.mce__why { align-self: stretch; max-width: 640px; margin: 6px auto 0; padding: 10px 12px; text-align: left; border: 1px solid var(--p-content-border-color); border-radius: 8px; background: var(--p-content-background); color: var(--p-text-color); font-size: 12.5px; }
.mce__why p { margin: 0 0 6px; }
.mce__whyh { font-size: 10.5px; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; color: var(--p-text-muted-color); }
.mce__whyline { border: 1px solid var(--p-content-border-color); border-radius: 5px; background: var(--p-content-background); color: var(--p-primary-color); font-family: var(--font-mono, monospace); font-size: 11.5px; padding: 0 6px; cursor: pointer; }
.mce__whyline:hover { border-color: var(--p-primary-color); }
.mce__whycode { display: block; margin: 0 0 6px; padding: 4px 8px; border-radius: 6px; background: var(--p-content-hover-background); font-family: var(--font-mono, monospace); font-size: 11.5px; white-space: pre-wrap; word-break: break-word; }
.mce__whylist { list-style: none; margin: 0 0 6px; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.mce__whylist li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
.mce__whylist code { font-family: var(--font-mono, monospace); font-size: 11.5px; }
.mce__whytag { display: inline-block; font-size: 10.5px; font-weight: 700; padding: 0 7px; border-radius: 999px; border: 1px solid currentColor; color: var(--p-red-500, #dc2626); background: rgba(220, 38, 38, 0.07); }
.mce__whyfeats { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
.mce__whyfeat { display: inline-flex; align-items: center; gap: 5px; border: 1px solid var(--p-content-border-color); border-radius: 999px; background: var(--p-content-background); padding: 0 8px; font-size: 11.5px; cursor: pointer; color: var(--p-text-color); }
.mce__whyfeat--on { border-color: var(--p-green-600, #16a34a); }
.mce__whyfeat--off { border-color: var(--p-red-500, #dc2626); }
.mce__whyfeat:hover { background: var(--p-content-hover-background); }
.mce__whydot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; }
.mce__noresult strong { color: var(--p-text-color); font-size: 14px; }
.mce__noresult > .pi { font-size: 22px; }
.mce__emptymsg { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 24px; text-align: center; font-size: 13px; line-height: 1.4; color: var(--p-text-muted-color); }
.mce__emptymsg .pi { font-size: 22px; opacity: 0.6; }
.mce__deriving { flex: 1; min-height: 120px; }
.mce__deriving .pi { color: var(--p-primary-color); opacity: 1; }
.mce__dock { container-type: inline-size; flex: 0 0 42%; min-width: 300px; max-width: calc(100% - 240px); display: flex; flex-direction: column; min-height: 0; background: var(--p-content-background); }
.mce__docktabs > button { display: inline-flex; align-items: center; gap: 6px; padding: 9px 12px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--p-text-muted-color); font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap; }
.mce__docktabs > button:disabled { opacity: 0.45; cursor: not-allowed; }
.mce__docktabs > button:disabled .mce__step { background: var(--p-text-muted-color); }
.mce__dockempty { flex: 1; }
.mce__docktabs > button:hover { color: var(--p-text-color); }
.mce__tabbad { font-size: 7px; color: var(--status-bad, #dc2626); }
.mce__dbgbody { flex: 1 1 auto; min-height: 0; overflow: auto; display: flex; flex-direction: column; padding: 0 12px 12px; }
.mce__pv { flex: 1 1 auto; min-height: 0; }
.mce__cv { flex: 1 0 140px; padding: 6px 8px 8px; }
.mce__dbgok { font-size: 12px; color: var(--status-ok, #16a34a); }
.mce__dbgsel { font: inherit; font-size: 12px; padding: 2px 6px; border: 1px solid var(--p-content-border-color); border-radius: 6px; background: var(--p-content-background); color: var(--p-text-color); }
.mce__dbgerr { margin: 0 0 10px; padding: 8px 10px; border: 1px solid color-mix(in srgb, var(--status-bad, #dc2626) 40%, transparent); border-radius: 6px; background: color-mix(in srgb, var(--status-bad, #dc2626) 8%, transparent); font-size: 12px; }
.mce__dbgerr pre { margin: 4px 0; white-space: pre-wrap; font-family: var(--font-mono, monospace); font-size: 12px; }
.mce__dbgsec { padding: 0 12px; margin-bottom: 10px; }
.mce__docktabs .mce__dockclose { padding: 9px 10px; }
.mce__result { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.mce__resulthead { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 12px 4px; }
.mce__resultname { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.mce__cipchip { flex: none; font-size: 12px; font-weight: 600; white-space: nowrap; padding: 1px 9px; border-radius: 10px; color: var(--status-ok, #16a34a); background: color-mix(in srgb, var(--status-ok, #16a34a) 14%, transparent); border: 1px solid color-mix(in srgb, var(--status-ok, #16a34a) 35%, transparent); }
.mce__pad { padding: 0 12px; }
.mce__resultcode { position: relative; flex: 1; min-height: 160px; border-top: 1px solid var(--p-content-border-color); }
.mce__resultcode--off { flex: 0 0 0; min-height: 0; border-top: 0; overflow: hidden; }
.mce__muted { color: var(--p-text-muted-color); font-weight: 400; }
.mce__history { display: inline-flex; align-items: center; position: relative; gap: 2px; }
.mce__histbtn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border: 0; border-radius: 6px; background: transparent; color: var(--p-text-muted-color); cursor: pointer; font-size: 13px; }
.mce__histbtn:hover:not(:disabled) { background: var(--p-content-hover-background); color: var(--p-text-color); }
.mce__histbtn:disabled { opacity: 0.4; cursor: not-allowed; }
.mce__histbtn--on { background: var(--p-content-hover-background); color: var(--p-primary-color); }
.mce__scenpop { position: absolute; right: 0; top: calc(100% + 6px); z-index: 40; width: 330px; max-height: 420px; overflow: auto; padding: 10px; display: flex; flex-direction: column; gap: 4px; background: var(--p-content-background); border: 1px solid var(--p-content-border-color); border-radius: 10px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28); }
.mce__scenhead { margin: 6px 4px 2px; font-size: 11px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--p-text-muted-color); }
.mce__scenwords { margin: 0 4px 4px; font-size: 13px; font-weight: 600; }
.mce__scenempty { margin: 0 4px; font-size: 12px; }
.mce__scensave { display: flex; gap: 6px; padding-bottom: 6px; }
.mce__scensave input { flex: 1; min-width: 0; }
.mce__scenitem { display: flex; align-items: center; gap: 2px; }
.mce__scenpick { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; text-align: left; border: 0; border-radius: 6px; background: transparent; padding: 5px 8px; cursor: pointer; font: inherit; font-size: 12.5px; color: var(--p-text-color); }
.mce__scenpick:hover:not(:disabled) { background: var(--p-content-hover-background); }
.mce__scenpick:disabled { opacity: 0.5; cursor: not-allowed; }
.mce__scenpick--on { background: var(--p-highlight-background, var(--p-content-hover-background)); font-weight: 600; }
.mce__scenpick .mce__muted { font-size: 11.5px; }
.mce__pane { flex: 1; overflow: auto; padding: 10px 12px; font-size: 13px; }
.mce__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 4px 0 6px; }
.mce__head h3 { margin: 0; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--p-text-muted-color); }
.mce__hint { margin: 4px 0 10px; font-size: 12px; color: var(--p-text-muted-color); }
.mce__link { border: 0; background: none; padding: 0; font: inherit; font-size: 12px; color: var(--p-primary-color); cursor: pointer; text-align: left; }
.mce__list, .mce__features, .mce__plain { list-style: none; margin: 0 0 12px; padding: 0; }
.mce__row { display: flex; align-items: center; gap: 6px; padding: 3px 0; }
.mce__row--bad .mce__rowmain { color: var(--status-bad, #c62828); }
.mce__rowmain { flex: 1; min-width: 0; border: 0; background: none; padding: 0; font: inherit; color: var(--p-text-color); cursor: pointer; text-align: left; }
.mce__rowmain code { margin-left: 4px; font-size: 11px; color: var(--p-text-muted-color); }
.mce__tag { font-size: 10px; color: var(--status-warn, #b26a00); }
.mce__features label { display: flex; align-items: center; gap: 6px; padding: 2px 0; cursor: pointer; }
.mce__features small { font-size: 10px; color: var(--p-text-muted-color); }
.mce__check { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--p-text-muted-color); margin: 4px 0 8px; font-weight: 400; }
.mce__problem { margin: 4px 0; font-size: 12px; color: var(--status-warn, #b26a00); }
.mce__diagnostics li { margin-bottom: 6px; font-size: 12px; overflow-wrap: anywhere; }
.mce__diag--error { color: var(--status-bad, #c62828); }
.mce__diag--warning { color: var(--status-warn, #b26a00); }
.mce__form { display: flex; flex-direction: column; gap: 10px; font-size: 13px; }
.mce__form label { display: flex; flex-direction: column; gap: 4px; }
@media (max-width: 1100px) {
  .mce__split { flex-direction: column; }
  .mce__dock { flex: 0 0 45%; min-width: 0; max-width: none; max-height: calc(100% - 120px); }
}
</style>

<style>
.mce-cip-marker { color: var(--p-primary-color) !important; font-weight: 600; background: color-mix(in srgb, var(--p-primary-color) 20%, transparent); }
.mce-tip { cursor: pointer; }
.mce-tip:hover { text-decoration: underline; }
.mce-annotation { color: var(--status-warn, #b26a00) !important; }
.mce-fmg { width: 18px !important; }
.mce-fmarker { font-weight: 600; font-style: normal; }
.mce-fmarker--dark { color: #f8fafc !important; }
.mce-fmarker--light { color: #111827 !important; }
.mce-foff { opacity: 0.4; }
.mce-dbg { font-style: italic; font-size: 0.92em; color: var(--p-primary-color) !important; }
.mce-dbg--off { color: var(--p-text-muted-color) !important; }
.mce-lit { background: rgb(245 158 11 / 0.18); }
.mce-litbar { background: #f59e0b; width: 3px !important; margin-left: 3px; }
.mce-fstate { font-style: italic; font-weight: 600; font-size: 0.92em; }
.mce-fstate--on { color: var(--status-ok, #16a34a) !important; }
.mce-fstate--off { color: var(--status-bad, #dc2626) !important; }
.mce-origbar { width: 4px !important; margin-left: 4px; border-radius: 2px; }
.mce-origbar-main { background: rgba(128, 128, 128, 0.35); }
.mce-origbar-0 { background: #3b82f6; } .mce-orig-0 { background: rgba(59, 130, 246, 0.10); }
.mce-origbar-1 { background: #f59e0b; } .mce-orig-1 { background: rgba(245, 158, 11, 0.12); }
.mce-origbar-2 { background: #10b981; } .mce-orig-2 { background: rgba(16, 185, 129, 0.11); }
.mce-origbar-3 { background: #ec4899; } .mce-orig-3 { background: rgba(236, 72, 153, 0.10); }
.mce-origbar-4 { background: #8b5cf6; } .mce-orig-4 { background: rgba(139, 92, 246, 0.11); }
.mce-origbar-5 { background: #ef4444; } .mce-orig-5 { background: rgba(239, 68, 68, 0.10); }
.mce-origbar-6 { background: #14b8a6; } .mce-orig-6 { background: rgba(20, 184, 166, 0.11); }
.mce-origbar-7 { background: #84cc16; } .mce-orig-7 { background: rgba(132, 204, 22, 0.12); }
</style>
