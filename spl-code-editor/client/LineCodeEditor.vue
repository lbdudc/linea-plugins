<script setup>
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, shallowRef, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import FileTree from './FileTree.vue'
import Splitter from './Splitter.vue'
import { readLayout, fit, dockPosition, DEFAULT_LAYOUT, clamp, LIMITS } from './panes.js'
import { buildTree, regionAt } from './tree.js'
import { repoApi, pluginApi, decode, encode, messageOf, settings } from './api.js'
import { delimitersFor, parseAnnotations, annotateRange, removeAnnotation, cleanExpression } from '../shared/parser.js'
import { runSandboxed, openSandbox } from './sandboxHost.js'
import { deriveAll } from './fullDerive.js'
import { readModel, completeSelection } from './selection.js'
import * as scen from './scenarios.js'
import ProductView from './ProductView.vue'
import { whyNoResult } from './noResult.js'
import { parseProblems } from './diagnose.js'
import { MODEL_PATH, CODE_ROOT, derivedPath, featureModelNames } from './assist.js'
import { inactiveSpans } from './config.js'
import { searchText, replaceText, searchRegExp } from './nav.js'
import { colorMap, css, decorationRuns, lookOf, STRENGTH, DEFAULT_PRESET, FALLBACK } from './colors.js'
import { SELECTION, changedModels, editableMetamodels, modelFile, parseEdits, withModels } from './models.js'
import TrialModels from './TrialModels.vue'
import FeatureTreeView from './FeatureTreeView.vue'
import { readTree, completeTree, groupProblems, brokenConstraints, fillHidden, dropHidden } from './featureTree.js'
import { configKey, sameEdits, sameSet } from './draft.js'

defineOptions({ inheritAttrs: false })
const props = defineProps({ lineId: { type: String, required: true }, line: { type: Object, default: () => ({}) } })
const { t } = useI18n()

const root = ref(null)
const container = ref(null)
const monaco = shallowRef(null)
let editor = null
const models = new Map() // path -> monaco model
const originals = new Map() // path -> { text, revision } of what the branch has
let decorations = []
let dims = []

const info = ref(null)
const branches = ref([])
const branch = ref('')
const files = ref([])
const changes = reactive({}) // path -> { action: create | update | delete, content?, revision? }
const current = ref(null)
const notice = ref('')
const status = ref({ kind: '', text: '' })
const loading = ref(true)
const panel = ref('files')
const showReplace = ref(false)
const folded = ref(new Set())
const toggleFold = (key) => { const next = new Set(folded.value); if (next.has(key)) next.delete(key); else next.add(key); folded.value = next }

const LAYOUT_KEY = 'spl-code-editor.layout'
const layout = reactive(readLayout((() => { try { return localStorage.getItem(LAYOUT_KEY) } catch { return null } })()))
layout.tab = 'debug'
layout.pos = 'right'
watch(layout, () => { try { localStorage.setItem(LAYOUT_KEY, JSON.stringify({ ...layout })) } catch { return false } return true }, { deep: true })
const debugOn = computed(() => layout.tab === 'debug' && Boolean(debugResult.value))
const setDebug = (on) => { layout.tab = on ? 'debug' : 'result' }
const size = reactive({ width: 1200, height: 700 })
const dockBottom = computed(() => dockPosition(layout.pos, size.width) === 'bottom')
const sideWidth = computed(() => fit('side', layout.side, size.width))
const dockSize = computed(() => {
  if (dockBottom.value) return fit('dockBottom', layout.dockBottom, size.height)
  const room = size.width - sideWidth.value - 1
  return Math.min(fit('dock', layout.dock, size.width), Math.max(LIMITS.dock[0], room - 320))
})
const dockStyle = computed(() => ({ flex: `0 0 ${dockSize.value}px` }))
const dragSide = (dx) => { layout.side = clamp(sideWidth.value + dx, ...LIMITS.side) }
const dragDock = (delta) => {
  if (dockBottom.value) layout.dockBottom = clamp(dockSize.value - delta, ...LIMITS.dockBottom)
  else layout.dock = clamp(dockSize.value - delta, ...LIMITS.dock)
}
const resetSide = () => { layout.side = DEFAULT_LAYOUT.side }
const resetDock = () => { layout.dock = DEFAULT_LAYOUT.dock; layout.dockBottom = DEFAULT_LAYOUT.dockBottom }
let sizeObserver = null
const cfgFilter = ref('')
const onlyHere = ref(false)

// annotations
const serverNames = ref([]) // the features of the model the branch has
const delimiters = ref({}) // by extension, from the line's engine config
const byFeature = ref({})
const regions = ref([])

// the configuration being looked at: remembered for the line, so it is there next time
const cfgKey = () => `spl-code-editor.config.${props.lineId}`
const readConfig = () => { try { return new Set(JSON.parse(localStorage.getItem(cfgKey()) ?? '[]')) } catch { return new Set() } }
const config = ref(readConfig())
watch(config, (value) => { try { localStorage.setItem(cfgKey(), JSON.stringify([...value])) } catch { /* not kept */ } })

// moving around: the open files, the recent ones, going to a file, searching in all of them, the whole window
const tabs = ref([]) // paths of the open files, in the order they were opened
const viewStates = new Map() // path -> where the cursor and the scroll were
const treeFilter = ref('')
const sideQuery = computed({
  get: () => (panel.value === 'search' ? search.query : treeFilter.value),
  set: (value) => { if (panel.value === 'search') search.query = value; else treeFilter.value = value },
})
const maximized = ref(false)
const search = reactive({ query: '', replace: '', caseSensitive: false, regex: false, word: false, running: false, done: false, error: '', results: [], total: 0 })
const contentCache = new Map() // branch + path -> text of what the branch has, for searching what is not open
let searchRun = 0
let themeWatch = null

const newFile = reactive({ open: false, value: '' })
const newFileInput = ref(null)
const pathDialog = reactive({ open: false, from: '', value: '', error: '' })
// the commit dialog
const commit = reactive({ open: false, branch: '', message: '', busy: false, error: '' })
// what git refuses in a branch name, said before asking the server
const branchProblem = computed(() => {
  const b = commit.branch.trim()
  if (!b) return ''
  if (/[\s~^:?*[\\\x00-\x1f\x7f]/.test(b) || b.includes('..') || b.includes('@{') || b.includes('//') || /^[/.-]|[/.]$|\.lock$|\/\./.test(b) || b === '@') return t('splCodeEditor.branch_invalid')
  return ''
})
const readable = (text) => (/^error_messages\./.test(text) ? t(text) : text)

let statusTimer = null
// a message stays long enough to read and then goes; the next one replaces it
const say = (kind, text) => { status.value = { kind, text }; clearTimeout(statusTimer); statusTimer = setTimeout(() => { status.value = { kind: '', text: '' } }, kind === 'error' ? 10000 : 5000) }
const base = computed(() => info.value?.defaultBranch ?? 'main')
const allowed = computed(() => {
  const list = Array.isArray(settings.editableExtensions) ? settings.editableExtensions : String(settings.editableExtensions ?? '').split(',')
  return new Set(list.map((e) => e.trim().toLowerCase()).filter(Boolean))
})
const editable = (path) => path.endsWith('.featuremodel') || !allowed.value.size || allowed.value.has(path.split('/').pop().split('.').slice(1).pop()?.toLowerCase() ?? '')

const visiblePaths = computed(() => {
  const all = new Set(files.value)
  for (const [path, change] of Object.entries(changes)) if (change.action === 'create') all.add(path)
  return [...all].sort()
})
const treePaths = computed(() => { const f = treeFilter.value.trim().toLowerCase(); return f ? visiblePaths.value.filter((p) => p.toLowerCase().includes(f)) : visiblePaths.value })
const tree = computed(() => buildTree(treePaths.value))
const changeCount = computed(() => Object.keys(changes).length)

const darkMode = () => {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(document.body).backgroundColor)
  return m ? (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) / 255 < 0.5 : false
}

// ---------- colors ----------
// every feature has its own color (see colors.js); the rules of the looks in use are written to one stylesheet
const preset = DEFAULT_PRESET
// the features of the model, root first: the branch's, or the model's own text once it is being edited here
const names = computed(() => {
  const pending = changes[MODEL_PATH]
  return pending && pending.action !== 'delete' && pending.content !== undefined ? featureModelNames(pending.content) : serverNames.value
})
const featureChoices = computed(() => names.value.slice(1)) // the root is in every configuration: nothing to annotate with it
const modelSource = ref('')
const featureTree = computed(() => {
  const pending = changes[MODEL_PATH]
  return readTree(pending && pending.action !== 'delete' && pending.content !== undefined ? pending.content : modelSource.value)
})
// what is ticked and still exists in the model (a remembered name that was renamed or removed is not sent)
const enabledFeatures = computed(() => [...config.value].filter((n) => featureChoices.value.includes(n)))
const colors = computed(() => colorMap([...names.value, ...Object.keys(byFeature.value), ...regions.value.flatMap((r) => r.features)], preset))
const swatch = (name) => ({ background: css(colors.value[name] ?? FALLBACK) })
const fileFeatures = computed(() => [...new Set(regions.value.flatMap((r) => r.features))])
const looks = new Map() // key -> class number
let sheet = null
const lookClass = (run) => {
  const key = `${run.key}|${JSON.stringify(run.chain.map((r) => r.features.map((f) => colors.value[f])))}`
  let n = looks.get(key)
  if (n === undefined) {
    n = looks.size
    looks.set(key, n)
    if (!sheet) { sheet = document.createElement('style'); sheet.dataset.sce = ''; document.head.appendChild(sheet) }
    const look = lookOf(run.chain, run.marker, colors.value, STRENGTH[preset])
    sheet.appendChild(document.createTextNode(`.sce-bg-${n}{background:${look.background}}.sce-mg-${n}{background:${look.margin}}\n`))
  }
  return n
}

// ---------- the three things the engine reads ----------

// ---------- the editor ----------
const effectiveFeatures = computed(() => (featureTree.value ? completeTree(featureTree.value, new Set(enabledFeatures.value)) : new Set(enabledFeatures.value)))
const regionHover = (chain, off) => {
  const parts = chain.map((r) => (r.elseOf !== undefined && r.plainElse ? `${t('splCodeEditor.fc_else')} **${r.elseOf || '…'}**` : `**${r.expression || '…'}**`))
  return `${parts.join(' › ')}

${off ? t('splCodeEditor.fc_off') : t('splCodeEditor.fc_on')}`
}
const refreshDecorations = () => {
  if (!editor || !current.value) return
  const model = editor.getModel()
  if (!model) return
  const table = delimiters.value
  regions.value = parseAnnotations(model.getValue(), { delimiters: delimitersFor(current.value, table) })
  const M = monaco.value
  // what the chosen configuration leaves out is dimmed (only in the files that are part of the product)
  const offSpans = inactiveSpans(regions.value, effectiveFeatures.value)
  const offLines = new Set()
  for (const span of offSpans) for (let line = model.getPositionAt(span.from).lineNumber, last = model.getPositionAt(span.to).lineNumber; line <= last; line++) offLines.add(line)
  dims = editor.deltaDecorations(dims, derivedPath(current.value) ? offSpans.map((s) => { const a = model.getPositionAt(s.from); const b = model.getPositionAt(s.to); return { range: new M.Range(a.lineNumber, a.column, b.lineNumber, b.column), options: { inlineClassName: 'sce-off' } } }) : [])
  const dark = darkMode()
  decorations = editor.deltaDecorations(decorations, decorationRuns(regions.value, model.getLineCount()).flatMap((run) => {
    const n = lookClass(run)
    const inner = run.chain[run.chain.length - 1]
    const list = [{
      range: new M.Range(run.from, 1, run.to, 1),
      options: {
        isWholeLine: true,
        className: `sce-bg-${n}`,
        linesDecorationsClassName: `sce-mg-${n}`,
        hoverMessage: { value: regionHover(run.chain, offLines.has(run.from) && offLines.has(run.to)) },
        overviewRuler: { color: css(colors.value[inner.features[0]] ?? FALLBACK, 0.9), position: M.editor.OverviewRulerLane.Right },
      },
    }]
    // the text of a marker (`/*% if (...) { %*/`) is a comment to the editor's theme: dim green on a tint, hard to read; it gets its own color
    if (run.marker) list.push({ range: new M.Range(run.from, 1, run.to, model.getLineMaxColumn(run.to)), options: { inlineClassName: dark ? 'sce-marker-text sce-marker-text--dark' : 'sce-marker-text sce-marker-text--light' } })
    return list
  }))
}

const onChange = (path) => {
  const model = models.get(path)
  if (!model) return
  const text = model.getValue()
  const original = originals.get(path)
  if (!original) changes[path] = { action: 'create', content: text }
  else if (text === original.text) delete changes[path]
  else changes[path] = { action: 'update', content: text, revision: original.revision }
  if (path === current.value) refreshDecorations()
}

// extensions Monaco does not know by itself: the closest language it has (.vue is HTML with script and style)
const LANGUAGE_OF = { vue: 'html', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', properties: 'ini', env: 'ini', conf: 'ini', jsp: 'html', xhtml: 'html', svg: 'xml', sld: 'xml', gradle: 'java', tsx: 'typescript', zsh: 'shell', bash: 'shell', yml: 'yaml' }
const modelFor = (path, text) => {
  const M = monaco.value
  const uri = M.Uri.parse(`inmemory:///${encodeURI(path)}`)
  let model = M.editor.getModel(uri)
  if (!model) model = M.editor.createModel(text, LANGUAGE_OF[path.split('.').pop().toLowerCase()], uri)
  models.set(path, model)
  model.onDidChangeContent(() => onChange(path))
  return model
}

// the model of a file (made when it is first needed), or why there is none: too big, not text
const loadModel = async (path) => {
  if (models.has(path)) return { model: models.get(path) }
  let text = changes[path]?.content
  if (text === undefined) {
    const file = await repoApi.file(props.lineId, path, branch.value)
    text = decode(file.content)
    if (text.length > settings.maxFileKb * 1024) return { notice: t('splCodeEditor.too_big', { kb: settings.maxFileKb }) }
    if (text.includes('\0')) return { notice: t('splCodeEditor.binary') }
    originals.set(path, { text, revision: file.revision })
  }
  return { model: modelFor(path, text) }
}

const track = (path) => {
  if (!tabs.value.includes(path)) tabs.value = [...tabs.value, path]
}

const showNotice = (path, text) => { current.value = path; editor?.setModel(null); regions.value = []; notice.value = text; track(path) }

const open = async (path, line, column, length) => {
  notice.value = ''
  if (current.value && current.value !== path && editor?.getModel()) viewStates.set(current.value, editor.saveViewState())
  if (!editable(path)) { showNotice(path, t('splCodeEditor.binary')); return }
  try {
    const loaded = await loadModel(path)
    if (!loaded.model) { showNotice(path, loaded.notice); return }
    current.value = path
    track(path)
    editor.setModel(loaded.model)
    refreshDecorations()
    const saved = viewStates.get(path)
    if (saved && !line) editor.restoreViewState(saved)
    if (line) {
      editor.revealLineInCenter(line)
      editor.setPosition({ lineNumber: line, column: column ?? 1 })
      if (column && length) editor.setSelection(new monaco.value.Range(line, column, line, column + length))
    }
    editor.focus()
  } catch (error) { say('error', messageOf(error)) }
}

const closeTab = (path) => {
  const index = tabs.value.indexOf(path)
  if (index < 0) return
  if (current.value === path && editor?.getModel()) viewStates.set(path, editor.saveViewState())
  tabs.value = tabs.value.filter((p) => p !== path)
  if (current.value !== path) return
  const next = tabs.value[index] ?? tabs.value[index - 1]
  if (next) open(next)
  else { current.value = null; editor?.setModel(null); regions.value = []; notice.value = '' }
}
const tabLabel = (path) => {
  const name = path.split('/').pop()
  return tabs.value.some((p) => p !== path && p.split('/').pop() === name) ? path.split('/').slice(-2).join('/') : name
}
const crumbs = computed(() => (current.value ? current.value.split('/') : []))
const filterFolder = (index) => { panel.value = 'files'; treeFilter.value = `${crumbs.value.slice(0, index + 1).join('/')}/` }

// ---------- files ----------
const dropModel = (path) => { models.get(path)?.dispose(); models.delete(path) }
// why a path is refused ('' when it is fine)
const pathProblem = (p) => {
  if (!p) return t('splCodeEditor.path_empty')
  if (p.startsWith('/') || p.endsWith('/') || /\\|\0/.test(p) || p.split('/').some((part) => part === '..' || part === '.' || part === '')) return t('splCodeEditor.path_invalid')
  if (visiblePaths.value.includes(p)) return t('splCodeEditor.path_exists', { path: p })
  if (visiblePaths.value.some((f) => f.startsWith(`${p}/`) || p.startsWith(`${f}/`))) return t('splCodeEditor.path_clash')
  return ''
}

const askNewFile = () => {
  Object.assign(newFile, { open: true, value: CODE_ROOT })
  nextTick(() => newFileInput.value?.$el?.focus?.())
}
const confirmNewFile = async () => {
  const value = newFile.value.trim().replace(/^\.\//, '')
  const problem = pathProblem(value)
  if (problem) { say('error', problem); return }
  newFile.open = false
  changes[value] = { action: 'create', content: '' }
  modelFor(value, '')
  await open(value)
}
const askPath = (from) => Object.assign(pathDialog, { open: true, from, value: from, error: '' })
const confirmPath = async () => {
  const value = pathDialog.value.trim().replace(/^\.\//, '')
  const problem = value === pathDialog.from ? '' : pathProblem(value)
  if (problem) { pathDialog.error = problem; return }
  pathDialog.open = false
  if (value === pathDialog.from) return
  const from = pathDialog.from
  let text = models.get(from)?.getValue() ?? changes[from]?.content
  if (text === undefined) text = decode((await repoApi.file(props.lineId, from, branch.value)).content)
  removeFile(from)
  changes[value] = { action: 'create', content: text }
  modelFor(value, text)
  await open(value)
}

const removeFile = (path) => {
  dropModel(path)
  if (changes[path]?.action === 'create') delete changes[path]
  else changes[path] = { action: 'delete', revision: originals.get(path)?.revision }
  const index = tabs.value.indexOf(path)
  tabs.value = tabs.value.filter((p) => p !== path)
  if (current.value === path) {
    const next = tabs.value[index] ?? tabs.value[index - 1]
    current.value = null; editor?.setModel(null); regions.value = []
    if (next) open(next)
  }
}

const discard = () => {
  for (const path of [...models.keys()]) dropModel(path)
  for (const key of Object.keys(changes)) delete changes[key]
  originals.clear()
  // the tabs of files that exist stay (as in VS Code); only the new files are gone
  const kept = tabs.value.filter((p) => files.value.includes(p))
  tabs.value = kept
  viewStates.clear()
  const keep = kept.includes(current.value) ? current.value : kept[kept.length - 1]
  current.value = null
  editor?.setModel(null)
  if (keep) open(keep)
}
const discardAsk = ref(false)
const discardAll = () => {
  if (!discardAsk.value) { discardAsk.value = true; return }
  discardAsk.value = false
  discard()
}

// ---------- branches, index, saving ----------
let loadedBranch = '' // the branch whose files are on screen
const loadFiles = async () => { loadedBranch = branch.value; contentCache.clear(); files.value = await repoApi.files(props.lineId, branch.value) }
const loadFeatures = async () => {
  try {
    const data = await pluginApi.features(props.lineId, branch.value)
    serverNames.value = data.names ?? []
    delimiters.value = data.delimiters ?? {}
    byFeature.value = data.annotations ?? {}
  } catch (error) { say('error', messageOf(error)) }
  try { modelSource.value = await textOf(MODEL_PATH) } catch { modelSource.value = '' }
}

// switching with changes not saved asks first, in the app's own dialog (a native confirm freezes the page)
const switchAsk = reactive({ open: false, target: '' })
const goToBranch = async () => {
  discard()
  await loadFiles()
  await loadFeatures()
}
const switchBranch = async (event) => {
  if (changeCount.value && branch.value !== loadedBranch) {
    switchAsk.target = branch.value
    switchAsk.open = true
    branch.value = loadedBranch
    if (event?.target) event.target.value = loadedBranch
    return
  }
  await goToBranch()
}
const confirmSwitch = async () => {
  switchAsk.open = false
  branch.value = switchAsk.target
  await goToBranch()
}

const openCommit = () => { Object.assign(commit, { open: true, branch: branch.value, message: t('splCodeEditor.commit_default'), error: '' }) }
const doCommit = async () => {
  if (branchProblem.value || !commit.message.trim()) return
  commit.busy = true
  commit.error = ''
  try {
    const target = commit.branch.trim()
    if (!branches.value.includes(target)) {
      await repoApi.createBranch(props.lineId, target, branch.value)
      branches.value = [...branches.value, target]
    }
    const actions = Object.entries(changes).map(([path, c]) => (c.action === 'delete'
      ? { action: 'delete', path }
      : { action: c.action, path, content: c.content, encoding: 'text', ...(c.action === 'update' && target === branch.value && c.revision ? { expectedRevision: c.revision } : {}) }))
    await repoApi.commit(props.lineId, target, commit.message, actions)
    commit.open = false
    say('ok', t('splCodeEditor.saved', { branch: target }))
    const keep = current.value
    const keepTabs = [...tabs.value]
    branch.value = target
    discard()
    await loadFiles()
    tabs.value = keepTabs.filter((p) => files.value.includes(p))
    await pluginApi.reindex(props.lineId, target).catch(() => {})
    await loadFeatures()
    if (keep && files.value.includes(keep)) await open(keep)
  } catch (error) { commit.error = readable(messageOf(error)) } finally { commit.busy = false }
}


// ---------- annotations ----------
// Done here, on what the editor holds: no round trip, and it works on text that is not saved yet.
const annotateWith = (feature) => {
  const model = editor?.getModel()
  if (!model || !current.value) { say('error', t('splCodeEditor.nothing_to_annotate')); return }
  const selection = editor.getSelection()
  const startLine = selection.startLineNumber
  const endLine = selection.endColumn === 1 && selection.endLineNumber > selection.startLineNumber ? selection.endLineNumber - 1 : selection.endLineNumber
  try {
    const text = annotateRange(model.getValue(), { startLine, endLine, feature, delimiters: delimitersFor(current.value, delimiters.value) })
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null)
    editor.revealLineInCenterIfOutsideViewport(startLine)
    editor.setPosition({ lineNumber: startLine + 1, column: 1 })
    say('ok', t('splCodeEditor.annotated', { feature, from: startLine, to: endLine }))
  } catch (error) { say('error', error.status === 400 && /feature expression/i.test(error.message) ? t('splCodeEditor.bad_expression') : error.message) }
}
const unannotateHere = () => {
  const model = editor?.getModel()
  if (!model || !current.value) { say('error', t('splCodeEditor.nothing_to_annotate')); return }
  const region = regionAt(regions.value, editor.getPosition().lineNumber)
  if (!region) { say('error', t('splCodeEditor.no_region_here')); return }
  try {
    const text = removeAnnotation(model.getValue(), { line: region.startLine, delimiters: delimitersFor(current.value, delimiters.value) })
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null)
  } catch (error) { say('error', error.message) }
}
const pick = reactive({ open: false, text: '', index: 0 })
const pickInput = ref(null)
const pickItems = computed(() => {
  const q = pick.text.trim()
  const list = featureChoices.value.filter((n) => !q || n.toLowerCase().includes(q.toLowerCase())).map((name) => ({ name, custom: false }))
  const typed = cleanExpression(q)
  if (typed && !featureChoices.value.includes(typed)) list.push({ name: typed, custom: true })
  return list
})
watch(() => pick.text, () => { pick.index = 0 })
const openPick = () => {
  if (!editor?.getModel() || !current.value) { say('error', t('splCodeEditor.nothing_to_annotate')); return }
  Object.assign(pick, { open: true, text: '', index: 0 })
  nextTick(() => pickInput.value?.focus())
}
const closePick = () => { pick.open = false; editor?.focus() }
const choosePick = (item) => {
  pick.open = false
  annotateWith(item.name)
  editor?.focus()
}
const onPickKey = (event) => {
  const count = pickItems.value.length
  if (event.key === 'ArrowDown') { event.preventDefault(); if (count) pick.index = (pick.index + 1) % count }
  else if (event.key === 'ArrowUp') { event.preventDefault(); if (count) pick.index = (pick.index - 1 + count) % count }
  else if (event.key === 'Enter') { event.preventDefault(); if (count) choosePick(pickItems.value[pick.index]) }
  else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePick() }
}

const searchOptions = () => ({ query: search.query, caseSensitive: search.caseSensitive, regex: search.regex, word: search.word })
const textOf = async (path) => {
  const model = models.get(path)
  if (model) return model.getValue()
  if (changes[path]?.content !== undefined) return changes[path].content
  const key = `${branch.value}\0${path}`
  if (contentCache.has(key)) return contentCache.get(key)
  const text = decode((await repoApi.file(props.lineId, path, branch.value)).content)
  const value = text.length > settings.maxFileKb * 1024 || text.includes('\0') ? null : text
  contentCache.set(key, value)
  return value
}
const runSearch = async () => {
  const run = ++searchRun
  search.error = ''
  const options = searchOptions()
  let compiled
  try { compiled = searchRegExp(options) } catch (error) {
    search.error = error.invalid ? t('splCodeEditor.search_invalid') : ''
    Object.assign(search, { results: [], total: 0, running: false, done: false })
    return
  }
  search.running = true
  const paths = visiblePaths.value.filter((p) => editable(p) && changes[p]?.action !== 'delete')
  const results = []
  let total = 0
  let next = 0
  let slow = false
  const worker = async () => {
    while (next < paths.length) {
      const path = paths[next++]
      try {
        const text = await textOf(path)
        if (run !== searchRun) return
        if (text == null) continue
        const matches = searchText(text, options)
        if (run !== searchRun) return
        if (matches.length) { results.push({ path, matches }); total += matches.length }
      } catch (error) {
        if (error.slow || error.invalid) { slow = error.slow ? true : slow; next = paths.length; if (error.invalid) search.error = t('splCodeEditor.search_invalid') }
        /* otherwise a file that cannot be read is left out */
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, paths.length) }, worker))
  if (run !== searchRun) return
  results.sort((a, b) => a.path.localeCompare(b.path))
  if (slow) search.error = t('splCodeEditor.search_slow')
  // an incomplete search must not feed "replace all"
  Object.assign(search, search.error ? { results: [], total: 0, running: false, done: false } : { results, total, running: false, done: true })
}
let searchTimer = null
watch(() => [search.query, search.caseSensitive], () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 250) })
const replaceAll = async () => {
  const options = searchOptions()
  let files = 0
  let count = 0
  for (const { path, matches } of search.results) {
    const loaded = await loadModel(path)
    if (!loaded.model) continue
    const before = loaded.model.getValue()
    const after = replaceText(before, options, search.replace)
    if (after === before) continue
    loaded.model.pushEditOperations([], [{ range: loaded.model.getFullModelRange(), text: after }], () => null)
    files++
    count += matches.length
  }
  say('ok', t('splCodeEditor.replaced', { n: count, f: files }))
  await runSearch()
}
const previewParts = (m) => {
  const lead = m.preview.length - m.preview.trimStart().length
  const start = Math.max(lead, m.column - 1)
  const before = m.preview.slice(lead, start)
  return { before: before.length > 30 ? `…${before.slice(-30)}` : before, hit: m.preview.slice(start, start + m.length), after: m.preview.slice(start + m.length, start + m.length + 80) }
}
const searchSummary = computed(() => t('splCodeEditor.search_summary', { n: search.total, f: search.results.length }))

const jumpTo = (line) => {
  if (line == null) { say('error', t('splCodeEditor.no_region')); return }
  editor.revealLineInCenter(line)
  editor.setPosition({ lineNumber: line, column: 1 })
  editor.focus()
}

const setMaximized = async (on) => {
  maximized.value = on
  nextTick(() => editor?.layout())
}

// heard on the whole page (a click on an empty part of the editor leaves the focus outside it), but only while the editor is on screen
const onKey = (event) => {
  if (!root.value || !root.value.getClientRects().length) return
  const mod = event.ctrlKey || event.metaKey
  const key = event.key.toLowerCase()
  if (mod && !event.shiftKey && !event.altKey && key === 's') { event.preventDefault(); if (changeCount.value) openCommit() }
  else if (mod && !event.shiftKey && !event.altKey && event.key === 'Enter' && !cfgOpen.value) { event.preventDefault(); rerun() }
  else if (event.key === 'Escape' && !event.defaultPrevented && maximized.value && !commit.open && !cfgOpen.value && !pathDialog.open) setMaximized(false)
}
const warnUnsaved = (event) => { if (changeCount.value) { event.preventDefault(); event.returnValue = '' } }

// ---------- the output of a file for a configuration ----------
const derived = reactive({ open: true, running: false })
const derivedBox = ref(null)
let derivedEditor = null
const derivedTarget = computed(() => derivedPath(current.value))
const lastRun = shallowRef(null)
const runError = ref(null)
const runWarning = ref(null)
const runDiagnostics = ref([])
const runFor = ref(null)
const overridesOf = () => Object.entries(changes).map(([path, c]) => ({ path, action: c.action, ...(c.action === 'delete' ? {} : { content: c.content }) }))
const showDerived = async (path, text) => {
  await nextTick()
  const M = monaco.value
  if (derivedEditor && derivedEditor.getContainerDomNode() !== derivedBox.value) {
    derivedEditor.getModel()?.dispose()
    derivedEditor.dispose()
    derivedEditor = null
  }
  if (!derivedEditor) {
    derivedEditor = M.editor.create(derivedBox.value, { readOnly: true, automaticLayout: true, minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, glyphMargin: false, theme: darkMode() ? 'vs-dark' : 'vs', model: null })
  }
  const uri = M.Uri.parse(`derived:///${encodeURI(path)}`)
  let model = M.editor.getModel(uri)
  if (!model) model = M.editor.createModel(text, undefined, uri)
  else if (model.getValue() !== text) model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null)
  const previous = derivedEditor.getModel()
  if (previous !== model) { derivedEditor.setModel(model); previous?.dispose() }
}

// ---------- the data the templates see, and the debugger ----------
// The `=` and `@` markers and the plain code of a template work on `data` (the product's spec as the SPL's transformation.js makes it):
// a sample of that spec is part of the configuration. LINEA's derivation gets it too, and so does the debugger, which runs the open
// file in a sandboxed frame of this page and says what every marker did.
const dataKey = () => `spl-code-editor.data.${props.lineId}`
const DEFAULT_DATA = '{\n  "basicData": { "name": "demo", "version": "1.0.0" }\n}'
const readData = () => { try { return localStorage.getItem(dataKey()) ?? DEFAULT_DATA } catch { return DEFAULT_DATA } }
const debug = reactive({ data: readData(), running: false, result: null, selected: 0, ms: 0, forPath: '' })
const specProblem = computed(() => {
  if (!debug.data.trim()) return ''
  try { const v = JSON.parse(debug.data); return v && typeof v === 'object' && !Array.isArray(v) ? '' : t('splCodeEditor.data_object') } catch (error) { return error.message }
})
const specOf = () => (specProblem.value || !debug.data.trim() ? undefined : JSON.parse(debug.data))

const isProject = computed(() => props.line?.kind === 'project')
const MODELS_KEY = () => `spl-code-editor.models.${props.lineId}`
const lineModels = reactive({ loading: false, error: '', metamodels: [], seed: {}, trial: null, edits: parseEdits((() => { try { return localStorage.getItem(MODELS_KEY()) } catch { return null } })()), selected: '', check: null, checking: false, open: true })
const modelChoices = computed(() => editableMetamodels(lineModels.metamodels))
const modelEdits = computed(() => changedModels(lineModels.seed, lineModels.edits))
const selectionFile = computed(() => { const m = lineModels.metamodels.find((x) => x.name === SELECTION); return m ? modelFile(m) : null })
let modelTimer = null
let modelRun = 0
const checkLineModels = async () => {
  if (!isProject.value || !lineModels.metamodels.length) return
  const run = ++modelRun
  lineModels.checking = true
  try {
    const spec = specOf()
    const result = await pluginApi.checkModels(props.lineId, { ref: branch.value, files: overridesOf(), features: enabledFeatures.value, models: modelEdits.value, ...(spec ? { spec } : {}) })
    if (run === modelRun) lineModels.check = result
  } catch (error) {
    if (run === modelRun) lineModels.check = { ok: false, diagnostics: [{ severity: 'error', message: messageOf(error) }] }
  } finally {
    if (run === modelRun) lineModels.checking = false
  }
}
const scheduleModelCheck = (delay = 600) => { if (!isProject.value) return; clearTimeout(modelTimer); modelTimer = setTimeout(checkLineModels, delay) }
const loadLineModels = async () => {
  if (!isProject.value || !branch.value) return
  lineModels.loading = true
  lineModels.error = ''
  try {
    const data = await pluginApi.models(props.lineId, branch.value)
    lineModels.metamodels = data.metamodels ?? []
    lineModels.seed = data.models ?? {}
    lineModels.trial = data
    if (!modelChoices.value.some((m) => m.name === lineModels.selected)) lineModels.selected = modelChoices.value[0]?.name ?? ''
    await checkLineModels()
  } catch (error) { lineModels.error = messageOf(error) } finally { lineModels.loading = false }
}
watch(() => lineModels.edits, (value) => {
  try { localStorage.setItem(MODELS_KEY(), JSON.stringify(value)) } catch { /* not kept */ }
  scheduleModelCheck()
}, { deep: true })
watch(() => [enabledFeatures.value.join('|'), Object.entries(changes).filter(([path]) => path.startsWith('models/') || path === 'spl.json' || path === 'linea.lock.json').map(([path, c]) => `${path}:${c.action}:${c.content ?? ''}`).join('\0')], () => scheduleModelCheck())


// ---------- scenarios: going back to earlier ones, and the values changed by hand ----------
// The scenario is the features ticked, the sample data and the values changed by hand over it. Every change is remembered (a history walked
// with back / forward like undo) and a scenario can be given a name to keep it. Values changed by hand are applied over `data` in the
// Browser source and in the debugger; LINEA's own derivation takes the sample data only.
const SCEN_KEY = () => `spl-code-editor.scenarios.${props.lineId}`
const scenarios = reactive(scen.read((() => { try { return localStorage.getItem(SCEN_KEY()) } catch { return null } })()))
const scenName = ref('')
const scenOpen = ref(false)
const persistScenarios = () => { try { localStorage.setItem(SCEN_KEY(), JSON.stringify({ recent: scenarios.recent, saved: scenarios.saved })) } catch { /* not kept */ } }
const currentSnap = () => scen.snapshot({ features: enabledFeatures.value, models: isProject.value ? lineModels.edits : {}, alongside: [] })
const scenWords = (snap) => scen.describe(snap, {
  features: (n) => t('splCodeEditor.scen_features', { n }),
  models: (n) => t('splCodeEditor.scen_models', { n }),
  modules: () => '',
  edited: (models) => Object.keys(changedModels(lineModels.seed, models)).length,
})
const currentWords = computed(() => scenWords(currentSnap()))
const applyScenario = (snap) => {
  scenOpen.value = false
  clearTimeout(scenTimer)
  config.value = new Set(snap.features.filter((name) => featureChoices.value.includes(name)))
  if (isProject.value) lineModels.edits = { ...snap.models }
  say('ok', t('splCodeEditor.scen_applied'))
  deriveQueued.value = true
}
const pickRecent = (index) => { scenarios.cursor = index; applyScenario(scenarios.recent[index]) }
const pickSaved = (item) => applyScenario(item.snap)
const saveScenario = () => {
  const saved = scen.save(scenarios.saved, scenName.value, currentSnap())
  if (saved === scenarios.saved) return
  scenarios.saved = saved
  persistScenarios()
  say('ok', t('splCodeEditor.scen_saved', { name: scenName.value.trim() }))
  scenName.value = ''
}
const dropScenario = (name) => { scenarios.saved = scen.remove(scenarios.saved, name); persistScenarios() }
const onScenOut = (event) => { if (!event.currentTarget.contains(event.relatedTarget)) scenOpen.value = false }
let scenTimer = null
const remember = () => {
  clearTimeout(scenTimer)
  scenTimer = setTimeout(() => {
    const snap = currentSnap()
    // looking at an entry of the history that has not changed: nothing new
    if (scenarios.recent[scenarios.cursor] && scen.same(scenarios.recent[scenarios.cursor], snap)) return
    Object.assign(scenarios, scen.record(scenarios, snap))
    persistScenarios()
  }, 800)
}

// ---------- the product line by line: where each line comes from, and why ----------
const cursorLine = ref(0)
let originDecor = []
const showOrigin = (lines) => {
  const model = editor?.getModel()
  if (!model) return
  const M = monaco.value
  const unique = [...new Set(lines)].filter((n) => n >= 1 && n <= model.getLineCount())
  originDecor = editor.deltaDecorations(originDecor, unique.map((n) => ({ range: new M.Range(n, 1, n, 1), options: { isWholeLine: true, className: 'sce-origin-line', linesDecorationsClassName: 'sce-origin-margin' } })))
}
const clearOrigin = () => { if (editor) originDecor = editor.deltaDecorations(originDecor, []) }

const debugResult = computed(() => (debug.result && debug.forPath === current.value ? debug.result : null))
const debugOutput = computed(() => (debugResult.value?.ok ? debugResult.value.outputs[Math.min(debug.selected, debugResult.value.outputs.length - 1)] ?? null : null))
watch(() => [current.value, layout.tab], clearOrigin)

watch([enabledFeatures, () => lineModels.edits], remember, { deep: true })
// the first scenario of the visit is where the history starts
watch(featureChoices, (list, before) => { if (list.length && !before?.length && !scenarios.recent.length) { Object.assign(scenarios, scen.record(scenarios, currentSnap())); persistScenarios() } })

let localRun = 0
let debugDecor = []

// what each marker did, shown at the end of its line: the value of an `=`, the way a condition went, what a declaration made
const refreshDebugDecorations = () => {
  const model = editor?.getModel()
  if (!model) return
  const M = monaco.value
  const result = debug.result
  const marks = result && debug.forPath === current.value ? result.marks : {}
  const list = []
  for (const m of Object.values(marks ?? {})) {
    if (!m.line || m.line > model.getLineCount() || m.kind === 'close') continue
    let text = ''
    let cls = 'sce-dbg'
    if (m.hits === 0) { text = t('splCodeEditor.dbg_not_run'); cls = 'sce-dbg sce-dbg--off' }
    else if (m.kind === 'echo') text = `→ ${m.value}${m.hits > 1 ? ` (×${m.hits})` : ''}`
    else if (m.kind === 'if') text = `→ ${m.value}${m.hits > 1 ? ` (${m.trues}/${m.hits})` : ''}`
    else if (m.vars) text = `${Object.entries(m.vars).map(([k, v]) => `${k} = ${v}`).join(', ')}${m.hits > 1 ? ` (×${m.hits})` : ''}`
    else if (m.hits > 1) text = `×${m.hits}`
    if (!text) continue
    list.push({ range: new M.Range(m.line, model.getLineMaxColumn(m.line), m.line, model.getLineMaxColumn(m.line)), options: { after: { content: `  ${text.length > 140 ? `${text.slice(0, 140)}…` : text}`, inlineClassName: cls }, showIfCollapsed: true } })
  }
  debugDecor = editor.deltaDecorations(debugDecor, list)
  const e = result && !result.ok && debug.forPath === current.value ? result.error : null
  M.editor.setModelMarkers(model, 'sce-debug', e?.line ? [{ severity: M.MarkerSeverity.Error, message: `${e.message}${e.hint ? `\n${e.hint}` : ''}`, startLineNumber: e.line, endLineNumber: e.line, startColumn: 1, endColumn: model.getLineMaxColumn(Math.min(e.line, model.getLineCount())) }] : [])
}


// what the sandbox is given for the open file: its text, the delimiters, the configuration completed, the SPL's own helpers and the sample data
const sandboxInput = async (path, debugOn) => {
  const target = derivedPath(path)
  const slash = target.lastIndexOf('/')
  const [extra, transformation, modelText] = await Promise.all([
    textOf('src/platform/extra.js').catch(() => null),
    textOf('src/platform/transformation.js').catch(() => null),
    textOf(MODEL_PATH).catch(() => null),
  ])
  return {
    text: editor.getModel().getValue(),
    fileName: target.slice(slash + 1),
    basePath: slash < 0 ? '' : target.slice(0, slash),
    delimiters: delimitersFor(path, delimiters.value),
    features: completeSelection(readModel(modelText), enabledFeatures.value),
    spec: withModels(specOf() ?? {}, isProject.value ? lineModels.check : null),
    data: (specOf() ?? {}).data ?? {},
    transformation: transformation ?? undefined,
    extraJS: extra ?? '',
    overrides: {},
    probe: [],
    debug: debugOn,
  }
}
const debugTemplate = ref('')
const runLocal = async (path) => {
  const run = ++localRun
  debug.running = true
  const started = performance.now()
  try {
    debugTemplate.value = editor.getModel().getValue()
    const result = await runSandboxed(await sandboxInput(path, true))
    if (run !== localRun) return null
    debug.result = result
    debug.forPath = path
    debug.selected = Math.min(debug.selected, Math.max(0, (result.outputs?.length ?? 1) - 1))
    return result
  } catch (error) {
    if (run !== localRun) return null
    debug.result = { ok: false, outputs: [], marks: {}, trace: [], error: { phase: 'run', message: messageOf(error) } }
    debug.forPath = path
    return debug.result
  } finally {
    if (run === localRun) { debug.running = false; debug.ms = Math.round(performance.now() - started); refreshDebugDecorations() }
  }
}
const signature = () => JSON.stringify([Object.entries(changes).map(([p, c]) => [p, c.action, c.content ?? '']), [...effectiveFeatures.value].sort(), isProject.value ? modelEdits.value : {}])
const configSignature = () => JSON.stringify([[...effectiveFeatures.value].sort(), isProject.value ? modelEdits.value : {}])
const runHere = computed(() => Boolean(lastRun.value) && runFor.value === current.value)
const stale = computed(() => runHere.value && lastRun.value.signature !== signature())
const configChanged = computed(() => runHere.value && lastRun.value.config !== configSignature())
const debugSigned = ref(null)
const debugStale = computed(() => Boolean(debugResult.value) && debugSigned.value !== signature())
const shownResult = computed(() => {
  if (!runHere.value) return null
  const { made, result } = lastRun.value
  const wanted = debugResult.value?.ok ? debugResult.value.outputs[debug.selected]?.path : null
  const path = [wanted, ...made].find((p) => p && result.contents?.[p] !== undefined)
  return path ? { path, text: result.contents[path] } : null
})
const derivedEmpty = computed(() => Boolean(shownResult.value) && !String(shownResult.value.text ?? '').trim())
const resultState = computed(() => {
  if (!current.value) return 'pick'
  if (notice.value) return 'notice'
  if (!derivedTarget.value) return 'outside'
  if (runFor.value !== current.value || (!lastRun.value && !runError.value)) return 'run'
  if (runError.value) return 'failed'
  return shownResult.value && !derivedEmpty.value ? 'ok' : 'none'
})
const running = computed(() => derived.running || debug.running)
const deriveAndDebug = async () => {
  if (running.value || !current.value || !editor?.getModel() || !derivedTarget.value) return
  chooseFileFeatures()
  const path = current.value
  derived.open = true
  derived.running = true
  runError.value = null
  runWarning.value = null
  runDiagnostics.value = []
  runFor.value = path
  const sent = signature()
  const sentConfig = configSignature()
  try {
    const local = await runLocal(path)
    if (current.value !== path) return
    debugSigned.value = sent
    const made = local?.ok ? local.outputs.filter((o) => !o.empty).map((o) => o.path) : [derivedTarget.value]
    const spec = specOf()
    const models = isProject.value ? modelEdits.value : {}
    const result = await pluginApi.tryDerivation(props.lineId, { features: enabledFeatures.value, ref: branch.value, files: overridesOf(), include: made.length ? made.slice(0, 20) : [derivedTarget.value], ...(spec && Object.keys(spec).length ? { spec } : {}), ...(Object.keys(models).length ? { models } : {}) })
    if (current.value !== path) return
    if (!result?.ok) {
      const error = String(result?.error ?? '').trim() || t('splCodeEditor.try_fail')
      runDiagnostics.value = result?.diagnostics ?? []
      if (!local?.ok) { runError.value = error; return }
      runWarning.value = error
      lastRun.value = { path, made, result: { contents: Object.fromEntries(local.outputs.map((o) => [o.path, o.content])) }, signature: sent, config: sentConfig }
      return
    }
    lastRun.value = { path, made, result, signature: sent, config: sentConfig }
  } catch (error) {
    if (current.value === path) runError.value = readable(messageOf(error))
  } finally {
    derived.running = false
  }
}
const rerun = () => deriveAndDebug()
const deriveQueued = ref(false)
watch([deriveQueued, running, current], () => {
  if (!deriveQueued.value || running.value) return
  deriveQueued.value = false
  if (current.value) deriveAndDebug()
})
watch(() => [resultState.value, shownResult.value?.path, shownResult.value?.text, derived.open, layout.tab], () => { if (resultState.value === 'ok' && derived.open) showDerived(shownResult.value.path, shownResult.value.text) })
watch(current, (path) => { if (path && derivedPath(path) && derived.open) deriveQueued.value = true })
watch(() => derived.open, (open) => { if (open && resultState.value === 'run') deriveQueued.value = true })
const noResultWhy = computed(() => whyNoResult({ path: current.value ?? '', result: debugResult.value, templateText: debugTemplate.value, delimiters: delimitersFor(current.value ?? '', delimiters.value), ignore: [], active: effectiveFeatures.value }))
const featureIssues = computed(() => (featureTree.value ? groupProblems(featureTree.value, effectiveFeatures.value).length + brokenConstraints(featureTree.value, effectiveFeatures.value).length : 0))
const lineText = (n) => t('splCodeEditor.pv_template_line', { n })
const jumpToMarker = (line) => { if (editor?.getModel()) jumpTo(line) }
watch(enabledFeatures, () => refreshDecorations())
const hereFeatures = computed(() => fileFeatures.value.filter((n) => featureChoices.value.includes(n)))
// the list of the configuration panel: every feature of the model (the filter narrows it, never hides what is ticked without saying so)
const shownChoices = computed(() => {
  const f = cfgFilter.value.trim().toLowerCase()
  return featureChoices.value.filter((n) => (!f || n.toLowerCase().includes(f)) && (!onlyHere.value || hereFeatures.value.includes(n)))
})
// ---------- trying a derivation ----------
const toggleFeature = (name) => {
  const next = new Set(config.value)
  if (next.has(name)) next.delete(name); else next.add(name)
  config.value = next
}
const openFeatures = () => openConfig('features')

const whole = reactive({ open: false, running: false, phase: '', done: 0, total: 0, result: null, ms: 0 })
let wholeStop = false
let wholeSandbox = null
const deriveWhole = async () => {
  if (whole.running || specProblem.value) return
  chooseFileFeatures()
  wholeStop = false
  Object.assign(whole, { open: true, running: true, phase: 'read', done: 0, total: 0, result: null })
  const started = performance.now()
  wholeSandbox = openSandbox()
  try {
    const [extra, transformation, modelText] = await Promise.all([
      textOf('src/platform/extra.js').catch(() => null),
      textOf('src/platform/transformation.js').catch(() => null),
      textOf(MODEL_PATH).catch(() => null),
    ])
    const base = {
      features: completeSelection(readModel(modelText), enabledFeatures.value),
      spec: withModels(specOf() ?? {}, isProject.value ? lineModels.check : null),
      data: (specOf() ?? {}).data ?? {},
      transformation: transformation ?? undefined,
      extraJS: extra ?? '',
      overrides: {},
      probe: [],
    }
    const paths = visiblePaths.value.filter((path) => derivedPath(path) && changes[path]?.action !== 'delete')
    const sandbox = wholeSandbox
    whole.result = await deriveAll({
      paths,
      read: textOf,
      delimitersOf: (path) => delimitersFor(path, delimiters.value),
      targetOf: derivedPath,
      run: (input) => sandbox.run(input),
      base,
      onProgress: ({ phase, done, total }) => Object.assign(whole, { phase, done, total }),
      stopped: () => wholeStop,
    })
  } catch (error) {
    whole.result = { ok: false, files: 0, errors: [{ path: '', phase: 'run', message: readable(messageOf(error)), hint: '', line: null }] }
  } finally {
    wholeSandbox?.close()
    wholeSandbox = null
    whole.running = false
    whole.ms = Math.round(performance.now() - started)
  }
}
const stopWhole = () => { wholeStop = true; wholeSandbox?.close() }
watch(() => whole.open, (open) => { if (!open && whole.running) stopWhole() })
const openWholeError = (error) => { if (!error.path) return; whole.open = false; open(error.path, error.line ?? undefined) }

// ---------- the configuration: features, models and data, a draft until it is saved ----------
const cfgOpen = ref(false)
const cfgTab = ref('features')
const openConfig = (tab = 'features') => { cfgTab.value = tab === 'models' && !isProject.value ? 'features' : tab; cfgOpen.value = true }
const draft = reactive({ features: null, edits: null })
const shownConfig = computed(() => draft.features ?? config.value)
const shownEdits = computed(() => draft.edits ?? lineModels.edits)
const draftEnabled = computed(() => [...shownConfig.value].filter((n) => featureChoices.value.includes(n)))
const draftEffective = computed(() => (featureTree.value ? completeTree(featureTree.value, new Set(draftEnabled.value)) : new Set(draftEnabled.value)))
const featureTotal = computed(() => (featureTree.value ? featureTree.value.byName.size : featureChoices.value.length))
const autoHere = ref(false)
const opened = shallowRef(null)
const draftIssues = computed(() => {
  const tree = featureTree.value
  if (!tree) return 0
  const on = completeTree(tree, shownConfig.value)
  return groupProblems(tree, on).length + brokenConstraints(tree, on).length
})
const draftModels = () => changedModels(lineModels.seed, shownEdits.value)
const unsaved = computed(() => draft.features !== null || draft.edits !== null)
const setDraftFeatures = (next) => { draft.features = sameSet(next, config.value) ? null : next }
const setDraftEdits = (next) => { draft.edits = sameEdits(next, lineModels.edits, lineModels.seed) ? null : next }
const toggleDraft = (name) => {
  let next = new Set(shownConfig.value)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  if (onlyHere.value && featureTree.value) {
    const shown = new Set(hereFeatures.value)
    if (!next.has(name)) next = dropHidden(featureTree.value, next, name, shown)
    next = fillHidden(featureTree.value, next, shown)
  }
  setDraftFeatures(next)
}

const cfgCheck = reactive({ state: 'idle', for: null, messages: [], problems: [], models: null })
const cfgSignature = computed(() => configKey({
  features: draftEnabled.value,
  models: isProject.value ? draftModels() : {},
  ref: branch.value,
  files: JSON.stringify(overridesOf()),
}))
const checkState = computed(() => (!cfgOpen.value ? 'idle' : cfgCheck.for !== cfgSignature.value ? 'checking' : cfgCheck.state))
const shownModelCheck = computed(() => (cfgOpen.value && cfgCheck.for === cfgSignature.value && cfgCheck.models ? cfgCheck.models : lineModels.check))
let cfgAsked = 0
let cfgTimer = null
const checkConfig = async () => {
  const asked = ++cfgAsked
  const key = cfgSignature.value
  if (draftIssues.value) return
  const spec = specOf()
  try {
    if (isProject.value) {
      const result = await pluginApi.checkModels(props.lineId, { ref: branch.value, files: overridesOf(), features: draftEnabled.value, models: draftModels(), ...(spec ? { spec } : {}) })
      if (asked !== cfgAsked) return
      const errors = (result?.diagnostics ?? []).filter((d) => d.severity === 'error')
      const { problems } = parseProblems('', errors.filter((d) => d.file === selectionFile.value))
      const bad = !result?.ok || errors.length > 0
      Object.assign(cfgCheck, { state: bad ? 'bad' : 'ok', for: key, messages: errors.map((d) => (d.file ? `${d.file}: ${d.message}` : d.message)), problems, models: result })
    } else {
      const result = await pluginApi.tryDerivation(props.lineId, { features: draftEnabled.value, ref: branch.value, files: overridesOf(), include: [], ...(spec && Object.keys(spec).length ? { spec } : {}) })
      if (asked !== cfgAsked) return
      if (result?.ok) Object.assign(cfgCheck, { state: 'ok', for: key, messages: [], problems: [], models: null })
      else {
        const { problems, rest } = parseProblems(String(result?.error ?? ''), result?.diagnostics ?? [])
        Object.assign(cfgCheck, { state: 'bad', for: key, messages: rest.length ? rest : [String(result?.error ?? t('splCodeEditor.try_fail'))], problems, models: null })
      }
    }
  } catch (error) {
    if (asked === cfgAsked) Object.assign(cfgCheck, { state: 'bad', for: key, messages: [readable(messageOf(error))], problems: [], models: null })
  }
}
const checkConfigNow = () => { clearTimeout(cfgTimer); cfgCheck.for = null; checkConfig() }
watch([cfgOpen, cfgSignature, draftIssues], ([open]) => {
  clearTimeout(cfgTimer)
  if (!open) { cfgAsked++; Object.assign(cfgCheck, { state: 'idle', for: null, messages: [], problems: [], models: null }); return }
  if (cfgCheck.for === cfgSignature.value) return
  cfgTimer = setTimeout(checkConfig, 500)
})
const chooseFileFeatures = () => {
  if (!autoHere.value) return
  const base = cfgOpen.value ? shownConfig.value : config.value
  const missing = hereFeatures.value.filter((name) => !base.has(name))
  if (!missing.length) return
  const next = fillHidden(featureTree.value, new Set([...base, ...missing]), new Set(hereFeatures.value))
  if (cfgOpen.value) return setDraftFeatures(next)
  config.value = next
}
watch(autoHere, () => chooseFileFeatures())
watch(() => [current.value, featureTree.value], () => nextTick(chooseFileFeatures))
const applyConfig = () => {
  if (opened.value) opened.value = { autoHere: autoHere.value }
  if (!unsaved.value) return
  if (draft.features !== null) config.value = draft.features
  if (draft.edits !== null) lineModels.edits = draft.edits
  if (isProject.value && cfgCheck.models && cfgCheck.for === cfgSignature.value) lineModels.check = cfgCheck.models
  Object.assign(draft, { features: null, edits: null })
  say('ok', t('splCodeEditor.cfg_saved'))
  deriveQueued.value = true
}
const saveConfig = () => {
  if (!unsaved.value || draftIssues.value || checkState.value !== 'ok') return
  applyConfig()
  cfgOpen.value = false
}
watch(cfgOpen, (open) => {
  Object.assign(draft, { features: null, edits: null })
  if (open) { opened.value = { autoHere: autoHere.value }; return }
  const before = opened.value
  opened.value = null
  if (before) autoHere.value = before.autoHere
})

const disposables = []
const registerAssistance = () => {
  const M = monaco.value
  disposables.push(editor.onDidChangeCursorPosition((e) => { cursorLine.value = e.position.lineNumber }))
  disposables.push(editor.addAction({ id: 'sce.annotate', label: t('splCodeEditor.annotate_action'), keybindings: [M.KeyMod.CtrlCmd | M.KeyMod.Alt | M.KeyCode.KeyA], contextMenuGroupId: '1_modification', contextMenuOrder: 0.5, run: () => openPick() }))
  disposables.push(editor.addAction({ id: 'sce.unannotate', label: t('splCodeEditor.unannotate'), keybindings: [M.KeyMod.CtrlCmd | M.KeyMod.Alt | M.KeyCode.KeyU], contextMenuGroupId: '1_modification', contextMenuOrder: 0.6, run: () => unannotateHere() }))
}
watch(names, () => refreshDecorations())

onMounted(async () => {
  if (root.value && typeof ResizeObserver !== 'undefined') {
    sizeObserver = new ResizeObserver(([entry]) => { size.width = entry.contentRect.width; size.height = entry.contentRect.height })
    sizeObserver.observe(root.value)
  }
  try {
    monaco.value = await import('monaco-editor')
    editor = monaco.value.editor.create(container.value, {
      automaticLayout: true, minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, glyphMargin: false,
      theme: darkMode() ? 'vs-dark' : 'vs', model: null, lineDecorationsWidth: 22,
      bracketPairColorization: { enabled: true }, guides: { bracketPairs: true, indentation: true }, stickyScroll: { enabled: true },
      renderWhitespace: 'selection', smoothScrolling: true, cursorSmoothCaretAnimation: 'on', mouseWheelZoom: true, formatOnPaste: false,
      folding: true, showFoldingControls: 'mouseover', matchBrackets: 'always', occurrencesHighlight: 'singleFile', padding: { top: 4 },
    })
    document.addEventListener('keydown', onKey)
    registerAssistance()
    // the app's theme can change while the editor is open: the editor's theme and the text of the markers follow it
    themeWatch = new MutationObserver(() => { monaco.value.editor.setTheme(darkMode() ? 'vs-dark' : 'vs'); refreshDecorations() })
    for (const node of [document.documentElement, document.body]) themeWatch.observe(node, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
    window.addEventListener('beforeunload', warnUnsaved)
    info.value = await repoApi.info(props.lineId)
    const list = await repoApi.branches(props.lineId)
    branches.value = list.map((b) => (typeof b === 'string' ? b : b.name))
    branch.value = base.value
    await loadFiles()
    loading.value = false
    await loadFeatures()
  } catch (error) { loading.value = false; say('error', messageOf(error)) }
})
onBeforeUnmount(() => { stopWhole(); clearTimeout(modelTimer); clearTimeout(cfgTimer); clearTimeout(scenTimer); clearTimeout(statusTimer); sizeObserver?.disconnect(); themeWatch?.disconnect(); for (const d of disposables) d.dispose(); derivedEditor?.getModel()?.dispose(); derivedEditor?.dispose(); document.removeEventListener('keydown', onKey); window.removeEventListener('beforeunload', warnUnsaved); clearTimeout(searchTimer); for (const model of models.values()) model.dispose(); editor?.dispose(); sheet?.remove(); sheet = null; looks.clear() })
watch(() => JSON.stringify(colors.value), () => { looks.clear(); if (sheet) sheet.textContent = ''; refreshDecorations() })
watch(() => [branch.value, isProject.value], () => loadLineModels())
defineExpose({ open })
</script>

<template>
  <Teleport to="body" :disabled="!maximized">
  <section class="sce" :class="{ 'sce--max': maximized, 'sce--narrow': size.width < 1000, 'sce--short': size.height < 520 }" ref="root" data-test="spl-code-editor">
    <header class="sce__bar">
      <label class="sce__branch">
        <span>{{ $t('splCodeEditor.branch') }}</span>
        <select v-model="branch" data-test="branch" @change="switchBranch($event)">
          <option v-for="b in branches" :key="b" :value="b">{{ b }}</option>
        </select>
      </label>
      <span class="sce__spacer" />
      <span v-if="changeCount" class="sce__count" data-test="change-count">{{ $t('splCodeEditor.changes', { n: changeCount }, changeCount) }}</span>
      <Button v-if="changeCount" :label="discardAsk ? $t('splCodeEditor.review_confirm_all', { n: changeCount }) : $t('splCodeEditor.discard')" :icon="discardAsk ? 'pi pi-exclamation-triangle' : undefined" :severity="discardAsk ? 'danger' : undefined" text size="small" data-test="discard-all" @click="discardAll" @blur="discardAsk = false" />
      <Button :label="$t('splCodeEditor.toggle_result')" :icon="derived.open ? 'pi pi-eye-slash' : 'pi pi-eye'" text size="small" :aria-pressed="derived.open" data-test="toggle-result" @click="derived.open = !derived.open" />
      <Button :label="$t('splCodeEditor.save')" icon="pi pi-check" size="small" :disabled="!changeCount" title="Ctrl/Cmd+S" data-test="save" @click="openCommit" />
      <Button :icon="maximized ? 'pi pi-window-minimize' : 'pi pi-window-maximize'" severity="secondary" outlined size="small" :aria-label="maximized ? $t('splCodeEditor.restore_short') : $t('splCodeEditor.fullscreen')" :title="maximized ? $t('splCodeEditor.exit_fullscreen') : $t('splCodeEditor.maximize_hint')" :aria-pressed="maximized" data-test="fullscreen" @click="setMaximized(!maximized)" />
    </header>
    <p v-if="status.text" class="sce__status" :class="`sce__status--${status.kind}`" role="status" data-test="status" @click="status = { kind: '', text: '' }">{{ status.text }}</p>

    <div class="sce__body">
      <aside class="sce__side" :style="{ width: `${sideWidth}px` }" data-test="side">
        <div class="sce__panel">
          <div class="sce__tools sce__tools--new">
            <Button icon="pi pi-plus" :label="newFile.open ? undefined : $t('splCodeEditor.new_file')" :aria-label="$t('splCodeEditor.new_file')" text size="small" data-test="new-file" @click="askNewFile" />
            <form v-if="newFile.open" class="sce__newinline" data-test="new-file-form" @submit.prevent="confirmNewFile">
              <InputText ref="newFileInput" v-model="newFile.value" size="small" :placeholder="$t('splCodeEditor.new_file_prompt')" data-test="path-input" />
              <Button type="submit" icon="pi pi-check" size="small" text :aria-label="$t('splCodeEditor.accept')" />
              <Button type="button" icon="pi pi-times" size="small" text :aria-label="$t('splCodeEditor.cancel')" @click="newFile.open = false" />
            </form>
          </div>
          <div class="sce__search" data-test="search-panel">
            <div class="sce__searchrow">
              <button type="button" class="sce__sicon" :class="{ 'sce__sicon--on': showReplace }" :disabled="panel !== 'search'" :aria-pressed="showReplace" :title="panel === 'search' ? $t('splCodeEditor.replace_toggle') : $t('splCodeEditor.replace_need_text')" :aria-label="$t('splCodeEditor.replace_toggle')" data-test="replace-toggle" @click="showReplace = !showReplace"><i class="pi" :class="showReplace && panel === 'search' ? 'pi-chevron-down' : 'pi-chevron-right'" aria-hidden="true" /></button>
              <span class="sce__sfield">
                <i class="pi sce__sfieldicon" :class="panel === 'search' ? 'pi-search' : 'pi-filter'" aria-hidden="true" />
                <input v-model="sideQuery" class="sce__sinput" :placeholder="panel === 'search' ? $t('splCodeEditor.search_placeholder') : $t('splCodeEditor.tree_filter')" spellcheck="false" :data-test="panel === 'search' ? 'search-input' : 'tree-filter'" @keydown.esc="sideQuery = ''" />
                <button v-if="sideQuery" type="button" class="sce__sclear" :aria-label="$t('splCodeEditor.close')" @click="sideQuery = ''"><i class="pi pi-times" aria-hidden="true" /></button>
              </span>
              <button type="button" class="sce__sicon sce__sicon--text" :disabled="panel !== 'search'" :class="{ 'sce__sicon--on': search.caseSensitive }" :aria-pressed="search.caseSensitive" :title="$t('splCodeEditor.match_case')" :aria-label="$t('splCodeEditor.match_case')" data-test="opt-case" @click="search.caseSensitive = !search.caseSensitive">Aa</button>
              <button type="button" class="sce__sicon" :class="{ 'sce__sicon--on': panel === 'search' }" :aria-pressed="panel === 'search'" :title="panel === 'search' ? $t('splCodeEditor.search_by_name') : $t('splCodeEditor.search_in_files')" :aria-label="$t('splCodeEditor.search_in_files')" data-test="tab-search" @click="panel = panel === 'search' ? 'files' : 'search'"><i class="pi pi-file-edit" aria-hidden="true" /></button>
            </div>
            <div v-if="panel === 'search' && showReplace" class="sce__searchrow">
              <span class="sce__sicon sce__sicon--ghost" aria-hidden="true" />
              <span class="sce__sfield">
                <i class="pi pi-pencil sce__sfieldicon" aria-hidden="true" />
                <input v-model="search.replace" class="sce__sinput" :placeholder="$t('splCodeEditor.replace_placeholder')" spellcheck="false" data-test="replace-input" @keydown.enter.prevent="replaceAll" />
              </span>
              <button type="button" class="sce__sicon" :disabled="!search.results.length" :title="$t('splCodeEditor.replace_all')" :aria-label="$t('splCodeEditor.replace_all')" data-test="replace-all" @click="replaceAll"><i class="pi pi-check-square" aria-hidden="true" /></button>
              <span class="sce__sicon sce__sicon--ghost" aria-hidden="true" />
            </div>
          </div>
          <div v-if="panel === 'search'" class="sce__results" data-test="search-results">
            <p class="sce__resinfo">
              <span v-if="search.error" class="sce__bad" data-test="search-error">{{ search.error }}</span>
              <span v-else-if="search.running"><i class="pi pi-spin pi-spinner" aria-hidden="true" /> {{ $t('splCodeEditor.searching') }}</span>
              <span v-else-if="!search.query">{{ $t('splCodeEditor.search_hint') }}</span>
              <span v-else-if="search.done" data-test="search-summary">{{ search.total ? searchSummary : $t('splCodeEditor.search_none') }}</span>
            </p>
            <div v-for="group in search.results" :key="group.path" class="sce__resfile" data-test="search-group">
              <div class="sce__reshead" :title="group.path" @click="toggleFold(group.path)">
                <i class="pi sce__resfold" :class="folded.has(group.path) ? 'pi-chevron-right' : 'pi-chevron-down'" aria-hidden="true" />
                <span class="sce__resname">{{ group.path.split('/').pop() }}</span>
                <span class="sce__resdir">{{ group.path.split('/').slice(0, -1).join('/') }}</span>
                <span v-if="changes[group.path]" class="sce__dirty" :class="`sce__dirty--${changes[group.path].action}`" aria-hidden="true">●</span>
                <span class="sce__rescount">{{ group.matches.length }}</span>
              </div>
              <template v-if="!folded.has(group.path)">
                <button v-for="(m, i) in group.matches" :key="i" type="button" class="sce__resline" :title="`${group.path}:${m.line}`" data-test="search-hit" @click="open(group.path, m.line, m.column, m.length)">
                  <span class="sce__resln">{{ m.line }}</span>
                  <span class="sce__restext">{{ previewParts(m).before }}<mark :class="{ 'sce__resmark--repl': showReplace && search.replace !== '' }">{{ previewParts(m).hit }}</mark><ins v-if="showReplace && search.replace !== ''" class="sce__resins">{{ search.replace }}</ins>{{ previewParts(m).after }}</span>
                </button>
              </template>
            </div>
          </div>
          <template v-else>
            <p v-if="loading" class="sce__resinfo">{{ $t('splCodeEditor.loading') }}</p>
            <FileTree :nodes="tree" :current="current" :changes="changes" @open="open($event)" @rename="askPath" @remove="removeFile" />
          </template>
        </div>
      </aside>
      <Splitter :label="$t('splCodeEditor.resize_side')" @resize="dragSide" @reset="resetSide" />

      <div class="sce__main">
        <div v-if="tabs.length" class="sce__files" role="tablist" data-test="open-tabs">
          <div v-for="p in tabs" :key="p" class="sce__file" :class="{ 'sce__file--on': p === current }" role="tab" :aria-selected="p === current" :title="p" data-test="open-tab" @click="open(p)" @auxclick.middle.prevent="closeTab(p)">
            <span class="sce__fname">{{ tabLabel(p) }}</span>
            <span v-if="changes[p]" class="sce__dirty" :class="`sce__dirty--${changes[p].action}`" aria-hidden="true">●</span>
            <button type="button" class="sce__x" :aria-label="$t('splCodeEditor.close')" @click.stop="closeTab(p)"><i class="pi pi-times" aria-hidden="true" /></button>
          </div>
        </div>
        <div v-if="current" class="sce__crumbs" data-test="breadcrumbs">
          <template v-for="(part, i) in crumbs" :key="i">
            <span v-if="i" class="sce__sep">›</span>
            <button v-if="i < crumbs.length - 1" type="button" class="sce__crumb" @click="filterFolder(i)">{{ part }}</button>
            <span v-else class="sce__crumb sce__crumb--file">{{ part }}</span>
          </template>
        </div>
        <div class="sce__split" :class="{ 'sce__split--col': dockBottom }">
          <div class="sce__editor">
            <div ref="container" class="sce__monaco" />
            <div v-if="current && !notice" class="sce__annbar" role="toolbar" :aria-label="$t('splCodeEditor.annotate_group')" data-test="annotate-bar">
              <button type="button" class="sce__annbtn" :title="$t('splCodeEditor.annotate_title')" data-test="annotate" @click="openPick"><i class="pi pi-tag" aria-hidden="true" /> {{ $t('splCodeEditor.ann_feature') }}</button>
              <span class="sce__annsep" aria-hidden="true" />
              <button type="button" class="sce__annbtn sce__annbtn--icon" :title="$t('splCodeEditor.unannotate_title')" :aria-label="$t('splCodeEditor.unannotate')" data-test="unannotate" @click="unannotateHere"><i class="pi pi-eraser" aria-hidden="true" /></button>
            </div>
            <div v-if="!current || notice" class="sce__empty sce__emptymsg"><i class="pi pi-file" aria-hidden="true" /><span>{{ notice || $t('splCodeEditor.open_hint') }}</span></div>
          </div>
          <Splitter v-if="derived.open" :horizontal="dockBottom" :label="$t('splCodeEditor.resize_dock')" @resize="dragDock" @reset="resetDock" />
          <aside v-show="derived.open" class="sce__dock" :class="{ 'sce__dock--col': dockBottom }" :style="dockStyle" data-test="derived-pane">
            <nav class="sce__docktabs" role="tablist" :aria-label="$t('splCodeEditor.dock_label')">
              <button type="button" role="tab" aria-selected="true" class="on" data-test="dock-derive">{{ $t('splCodeEditor.dock_derive') }}</button>
              <span class="sce__spacer" />
              <button type="button" class="sce__dockclose" :aria-label="$t('splCodeEditor.close')" :title="$t('splCodeEditor.close')" data-test="dock-close" @click="derived.open = false"><i class="pi pi-times" aria-hidden="true" /></button>
            </nav>
            <div v-if="!current" class="sce__dockempty sce__emptymsg"><i class="pi pi-file" aria-hidden="true" /><span>{{ $t('splCodeEditor.open_hint') }}</span></div>
            <template v-else>
              <div class="sce__panebar sce__panebar--one">
                <button type="button" class="sce__scenbtn" :class="{ 'sce__scenbtn--on': cfgOpen }" aria-haspopup="dialog" :title="`${$t('splCodeEditor.config_edit_title')} · ${$t('splCodeEditor.config_active', { n: effectiveFeatures.size, total: featureTotal })}`" data-test="cfg-edit" @click="openConfig('features')">
                  <i class="pi pi-sliders-h" aria-hidden="true" />
                  <span>{{ $t('splCodeEditor.cfg_button') }}</span>
                  <i class="pi pi-external-link sce__scenopen" aria-hidden="true" />
                </button>
                <span v-if="derivedTarget" class="sce__panefile" :title="derivedTarget">{{ derivedTarget.split('/').pop() }}</span>
                <span v-if="debugOn ? debugStale : stale" class="sce__stale" data-test="stale"><i class="pi pi-circle-fill" aria-hidden="true" /> {{ $t('splCodeEditor.stale') }}</span>
                <span class="sce__spacer" />
                <span class="sce__history" data-test="scenario-history" @focusout="onScenOut" @keydown.esc="scenOpen = false">
                  <button type="button" class="sce__histbtn" :class="{ 'sce__histbtn--on': scenOpen }" :aria-expanded="scenOpen" :title="$t('splCodeEditor.scen_title')" :aria-label="$t('splCodeEditor.scen_button')" data-test="scen-toggle" @click="scenOpen = !scenOpen"><i class="pi pi-history" aria-hidden="true" /></button>
                  <div v-if="scenOpen" class="sce__scenpop" data-test="scen-panel" tabindex="-1">
                    <p class="sce__scenhead">{{ $t('splCodeEditor.scen_now') }}</p>
                    <p class="sce__scenwords" data-test="scen-now">{{ currentWords }}</p>
                    <form class="sce__scensave" @submit.prevent="saveScenario">
                      <InputText v-model="scenName" size="small" :placeholder="$t('splCodeEditor.scen_name')" data-test="scen-name" />
                      <Button type="submit" icon="pi pi-bookmark" :label="$t('splCodeEditor.scen_save')" size="small" :disabled="!scenName.trim()" data-test="scen-save" />
                    </form>
                    <p class="sce__scenhead">{{ $t('splCodeEditor.scen_saved_title') }}</p>
                    <p v-if="!scenarios.saved.length" class="sce__muted sce__scenempty">{{ $t('splCodeEditor.scen_saved_none') }}</p>
                    <div v-for="s in scenarios.saved" :key="s.name" class="sce__scenitem" data-test="scen-saved">
                      <button type="button" class="sce__scenpick" @click="pickSaved(s)"><strong>{{ s.name }}</strong><span class="sce__muted">{{ scenWords(s.snap) }}</span></button>
                      <button type="button" class="sce__histbtn" :title="$t('splCodeEditor.delete')" :aria-label="$t('splCodeEditor.delete')" @click="dropScenario(s.name)"><i class="pi pi-trash" aria-hidden="true" /></button>
                    </div>
                    <p class="sce__scenhead">{{ $t('splCodeEditor.scen_recent_title') }}</p>
                    <p v-if="!scenarios.recent.length" class="sce__muted sce__scenempty">{{ $t('splCodeEditor.scen_recent_none') }}</p>
                    <div v-for="(r, i) in scenarios.recent" :key="i" class="sce__scenitem" data-test="scen-recent">
                      <button type="button" class="sce__scenpick" :class="{ 'sce__scenpick--on': i === scenarios.cursor }" @click="pickRecent(i)"><span>{{ scenWords(r) }}</span><span class="sce__muted">{{ i === scenarios.cursor ? $t('splCodeEditor.scen_current') : '' }}</span></button>
                    </div>
                  </div>
                </span>
                <button type="button" class="sce__dbgtoggle" :class="{ 'sce__dbgtoggle--on': debugOn }" role="switch" :aria-checked="debugOn" :disabled="!debugResult" :title="debugResult ? $t('splCodeEditor.debug_hint') : $t('splCodeEditor.debug_need_derive')" data-test="debug-toggle" @click="setDebug(layout.tab !== 'debug' || !debugOn)"><span class="sce__switch2" aria-hidden="true"><span class="sce__knob" /></span><svg class="sce__bug" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2l1.9 1.9M16 2l-1.9 1.9M9 7.1V6a3 3 0 0 1 6 0v1.1" /><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6z" /><path d="M12 20v-9M6.5 9C4.6 8.8 3 7.1 3 5M6 13H2M3 21c0-2.1 1.7-3.9 3.8-4M20.97 5c0 2.1-1.6 3.8-3.5 4M22 13h-4M17.2 17c2.1.1 3.8 1.9 3.8 4" /></svg> {{ $t('splCodeEditor.debug_switch') }}<i v-if="debugResult && !debugResult.ok" class="pi pi-circle-fill sce__tabbad" aria-hidden="true" /></button>
                <Button icon="pi pi-box" :label="$t('splCodeEditor.whole_run')" size="small" severity="secondary" outlined :loading="whole.running" :disabled="whole.running || !!specProblem" :title="$t('splCodeEditor.whole_run_title')" data-test="whole-run" @click="deriveWhole" />
                <Button :icon="running ? 'pi pi-spin pi-spinner' : 'pi pi-play'" :label="$t('splCodeEditor.derive_run')" size="small" :disabled="running || !!specProblem || !derivedTarget || !!notice" :class="{ 'sce__rederive': configChanged && !running }" :title="configChanged ? `${$t('splCodeEditor.derive_again')} (Ctrl/Cmd+Enter)` : 'Ctrl/Cmd+Enter'" data-test="debug-run" @click="rerun" />
              </div>

              <section v-show="!debugOn" class="sce__dockbody sce__dockbody--result" data-test="result-view">
                <div v-if="featureIssues" class="sce__needed sce__needed--bad" data-test="features-invalid">
                  <i class="pi pi-exclamation-triangle" aria-hidden="true" />
                  <span>{{ $t('splCodeEditor.cfg_invalid_features', { n: featureIssues }) }}</span>
                  <Button size="small" outlined severity="danger" :label="$t('splCodeEditor.features_review')" data-test="features-review" @click="openFeatures" />
                </div>
                <div v-if="runWarning" class="sce__needed sce__needed--warn" role="status" data-test="run-partial">
                  <i class="pi pi-exclamation-triangle" aria-hidden="true" />
                  <span>{{ $t('splCodeEditor.run_partial') }}<details class="sce__partial"><summary>{{ $t('splCodeEditor.run_partial_why') }}</summary><pre>{{ runWarning }}</pre><ul v-if="runDiagnostics.length" class="sce__diagnostics"><li v-for="(d, i) in runDiagnostics" :key="i" :class="`sce__diagitem--${d.severity}`"><code v-if="d.file">{{ d.file }}</code> {{ d.message }}</li></ul></details></span>
                </div>
                <p v-if="runError" class="sce__dbgerr sce__runerr" role="alert" data-test="run-error"><strong>{{ $t('splCodeEditor.run_failed') }}</strong><br />{{ runError }}</p>
                <ul v-if="runError && runDiagnostics.length" class="sce__diagnostics"><li v-for="(d, i) in runDiagnostics" :key="i" :class="`sce__diagitem--${d.severity}`"><code v-if="d.file">{{ d.file }}</code> {{ d.message }}</li></ul>
                <div v-if="derived.running" class="sce__emptymsg sce__deriving" role="status" data-test="deriving"><i class="pi pi-spin pi-spinner" aria-hidden="true" /><span>{{ $t('splCodeEditor.try_running') }}</span></div>
                <div v-else-if="resultState === 'pick'" class="sce__emptymsg"><i class="pi pi-file" aria-hidden="true" /><span>{{ $t('splCodeEditor.open_hint') }}</span></div>
                <div v-else-if="resultState === 'notice'" class="sce__emptymsg"><i class="pi pi-file" aria-hidden="true" /><span>{{ notice }}</span></div>
                <div v-else-if="resultState === 'outside'" class="sce__emptymsg"><i class="pi pi-info-circle" aria-hidden="true" /><span>{{ $t('splCodeEditor.derive_outside') }}</span></div>
                <div v-else-if="resultState === 'none'" class="sce__emptymsg sce__noresult" role="status" data-test="no-result"><i class="pi pi-ban" aria-hidden="true" /><strong>{{ $t('splCodeEditor.no_result_title') }}</strong><span>{{ $t('splCodeEditor.no_result', { file: derivedTarget ? derivedTarget.split('/').pop() : '' }) }}</span><Button size="small" outlined icon="pi pi-sliders-h" :label="$t('splCodeEditor.no_result_change')" data-test="no-result-config" @click="openFeatures" /><div v-if="noResultWhy" class="sce__why" data-test="no-result-why">
                    <p class="sce__whyh">{{ $t('splCodeEditor.why_title') }}</p>
                    <template v-if="noResultWhy.kind === 'header'">
                      <p>{{ $t('splCodeEditor.why_header') }} <button type="button" class="sce__whyline" @click="jumpToMarker(1)">{{ lineText(1) }}</button></p>
                      <code class="sce__whycode">{{ noResultWhy.code }}</code>
                      <p v-if="noResultWhy.features.length" class="sce__whyfeats">{{ $t('splCodeEditor.why_header_features') }} <button v-for="f in noResultWhy.features" :key="f.name" type="button" class="sce__whyfeat" :class="f.on ? 'sce__whyfeat--on' : 'sce__whyfeat--off'" :title="f.on ? $t('splCodeEditor.pv_turn_off', { name: f.name }) : $t('splCodeEditor.pv_turn_on', { name: f.name })" @click="toggleFeature(f.name)"><i class="sce__whydot" :style="swatch(f.name)" />{{ f.name }} {{ f.on ? '✓' : '✗' }}</button></p>
                    </template>
                    <template v-else-if="noResultWhy.kind === 'conditions'">
                      <p>{{ $t('splCodeEditor.why_conditions') }}</p>
                      <ul class="sce__whylist">
                        <li v-for="b in noResultWhy.blocks" :key="b.line">
                          <button type="button" class="sce__whyline" @click="jumpToMarker(b.line)">{{ lineText(b.line) }}</button>
                          <template v-if="b.kind === 'else'"><span class="sce__whytag">else</span><span>{{ $t('splCodeEditor.why_else', { line: b.previous ? lineText(b.previous) : '' }) }}</span></template>
                          <template v-else-if="b.kind === 'if' || b.kind === 'elseif'"><span class="sce__whytag">{{ b.kind === 'if' ? 'if' : 'else if' }} false</span><code>{{ b.condition }}</code></template>
                          <template v-else><span class="sce__whytag">{{ $t('splCodeEditor.pv_loop') }}</span><span>{{ $t('splCodeEditor.pv_loop_empty') }}</span></template>
                          <span v-if="b.features.length" class="sce__whyfeats"><button v-for="f in b.features" :key="f.name" type="button" class="sce__whyfeat" :class="f.on ? 'sce__whyfeat--on' : 'sce__whyfeat--off'" :title="f.on ? $t('splCodeEditor.pv_turn_off', { name: f.name }) : $t('splCodeEditor.pv_turn_on', { name: f.name })" @click="toggleFeature(f.name)"><i class="sce__whydot" :style="swatch(f.name)" />{{ f.name }} {{ f.on ? '✓' : '✗' }}</button></span>
                        </li>
                      </ul>
                    </template>
                    <p v-else-if="noResultWhy.kind === 'blank'">{{ $t('splCodeEditor.why_blank') }}</p>
                    <p v-else-if="noResultWhy.kind === 'error'">{{ $t('splCodeEditor.why_error', { message: noResultWhy.message ?? '' }) }}</p>
                  </div></div>
                <div v-show="resultState === 'ok' && !derived.running" ref="derivedBox" class="sce__derivedbox" data-test="derived-output" />
              </section>

              <section v-show="debugOn" class="sce__dockbody sce__dockbody--fill" data-test="debug-panel">
                <div v-if="featureIssues" class="sce__needed sce__needed--bad" data-test="debug-features-invalid">
                  <i class="pi pi-exclamation-triangle" aria-hidden="true" />
                  <span>{{ $t('splCodeEditor.cfg_invalid_features', { n: featureIssues }) }}</span>
                  <Button size="small" outlined severity="danger" :label="$t('splCodeEditor.features_review')" data-test="debug-features-review" @click="openFeatures" />
                </div>
                <div v-if="debug.running" class="sce__emptymsg sce__deriving" role="status"><i class="pi pi-spin pi-spinner" aria-hidden="true" /><span>{{ $t('splCodeEditor.try_running') }}</span></div>
                <p v-else-if="runError" class="sce__dbgerr sce__runerr" role="alert"><strong>{{ $t('splCodeEditor.run_failed') }}</strong><br />{{ runError }}</p>
                <template v-else-if="!debugResult" />
                <div v-else-if="!debugResult.ok" class="sce__dbgerr" data-test="debug-result">
                  <strong>{{ $t(`splCodeEditor.phase_${debugResult.error.phase}`) }}</strong>
                  <pre data-test="debug-error">{{ debugResult.error.message }}</pre>
                  <p v-if="debugResult.error.hint" class="sce__hint">{{ debugResult.error.hint }}</p>
                  <button v-if="debugResult.error.line" type="button" class="sce__link" @click="jumpToMarker(debugResult.error.line)">{{ $t('splCodeEditor.debug_go_line', { line: debugResult.error.line }) }}</button>
                </div>
                <div v-else-if="!debugOutput || debugOutput.empty" class="sce__emptymsg sce__noresult" role="status" data-test="debug-no-result"><i class="pi pi-ban" aria-hidden="true" /><strong>{{ $t('splCodeEditor.no_result_title') }}</strong><span>{{ $t('splCodeEditor.no_result', { file: derivedTarget ? derivedTarget.split('/').pop() : '' }) }}</span><Button size="small" outlined icon="pi pi-sliders-h" :label="$t('splCodeEditor.no_result_change')" data-test="debug-no-result-config" @click="openFeatures" /><div v-if="noResultWhy" class="sce__why" data-test="debug-no-result-why">
                    <p class="sce__whyh">{{ $t('splCodeEditor.why_title') }}</p>
                    <template v-if="noResultWhy.kind === 'header'">
                      <p>{{ $t('splCodeEditor.why_header') }} <button type="button" class="sce__whyline" @click="jumpToMarker(1)">{{ lineText(1) }}</button></p>
                      <code class="sce__whycode">{{ noResultWhy.code }}</code>
                      <p v-if="noResultWhy.features.length" class="sce__whyfeats">{{ $t('splCodeEditor.why_header_features') }} <button v-for="f in noResultWhy.features" :key="f.name" type="button" class="sce__whyfeat" :class="f.on ? 'sce__whyfeat--on' : 'sce__whyfeat--off'" :title="f.on ? $t('splCodeEditor.pv_turn_off', { name: f.name }) : $t('splCodeEditor.pv_turn_on', { name: f.name })" @click="toggleFeature(f.name)"><i class="sce__whydot" :style="swatch(f.name)" />{{ f.name }} {{ f.on ? '✓' : '✗' }}</button></p>
                    </template>
                    <template v-else-if="noResultWhy.kind === 'conditions'">
                      <p>{{ $t('splCodeEditor.why_conditions') }}</p>
                      <ul class="sce__whylist">
                        <li v-for="b in noResultWhy.blocks" :key="b.line">
                          <button type="button" class="sce__whyline" @click="jumpToMarker(b.line)">{{ lineText(b.line) }}</button>
                          <template v-if="b.kind === 'else'"><span class="sce__whytag">else</span><span>{{ $t('splCodeEditor.why_else', { line: b.previous ? lineText(b.previous) : '' }) }}</span></template>
                          <template v-else-if="b.kind === 'if' || b.kind === 'elseif'"><span class="sce__whytag">{{ b.kind === 'if' ? 'if' : 'else if' }} false</span><code>{{ b.condition }}</code></template>
                          <template v-else><span class="sce__whytag">{{ $t('splCodeEditor.pv_loop') }}</span><span>{{ $t('splCodeEditor.pv_loop_empty') }}</span></template>
                          <span v-if="b.features.length" class="sce__whyfeats"><button v-for="f in b.features" :key="f.name" type="button" class="sce__whyfeat" :class="f.on ? 'sce__whyfeat--on' : 'sce__whyfeat--off'" :title="f.on ? $t('splCodeEditor.pv_turn_off', { name: f.name }) : $t('splCodeEditor.pv_turn_on', { name: f.name })" @click="toggleFeature(f.name)"><i class="sce__whydot" :style="swatch(f.name)" />{{ f.name }} {{ f.on ? '✓' : '✗' }}</button></span>
                        </li>
                      </ul>
                    </template>
                    <p v-else-if="noResultWhy.kind === 'blank'">{{ $t('splCodeEditor.why_blank') }}</p>
                    <p v-else-if="noResultWhy.kind === 'error'">{{ $t('splCodeEditor.why_error', { message: noResultWhy.message ?? '' }) }}</p>
                  </div></div>
                <ProductView v-else :output="debugOutput" :template-text="debugTemplate" :source-line="cursorLine" :colors="swatch" :line-text="lineText" @jump="jumpToMarker" @highlight="showOrigin" @toggle-feature="toggleFeature">
                  <template #bar>
                    <select v-if="debugResult.outputs.length > 1" v-model="debug.selected" class="sce__outsel" :title="$t('splCodeEditor.debug_files')">
                      <option v-for="(o, i) in debugResult.outputs" :key="i" :value="i">{{ o.fileName }}</option>
                    </select>
                    <span class="sce__ok" data-test="debug-status"><i class="pi pi-check" aria-hidden="true" /> {{ $t('splCodeEditor.debug_ok', { n: debugResult.outputs.length, ms: debug.ms }) }}</span>
                  </template>
                </ProductView>
              </section>
            </template>
          </aside>
        </div>
      </div>
    </div>

    <div v-if="pick.open" class="sce__pick" data-test="pick-panel" @mousedown.self="closePick">
      <div class="sce__pickbox" role="dialog" :aria-label="$t('splCodeEditor.pick_feature')">
        <div class="sce__pickhead"><i class="pi pi-tag" aria-hidden="true" /><span>{{ $t('splCodeEditor.pick_feature') }}</span></div>
        <input ref="pickInput" v-model="pick.text" class="sce__pickinput" :placeholder="$t('splCodeEditor.pick_placeholder')" data-test="pick-input" autocomplete="off" spellcheck="false" @keydown="onPickKey">
        <ul class="sce__picklist" role="listbox">
          <li v-for="(item, i) in pickItems" :key="item.name" role="option" :aria-selected="i === pick.index" class="sce__pickitem" :class="{ 'sce__pickitem--on': i === pick.index }" data-test="pick-item" @mousedown.prevent="choosePick(item)" @mousemove="pick.index = i">
            <i class="sce__dot" :style="swatch(item.name)" />
            <span class="sce__pickname">{{ item.name }}</span>
          </li>
          <li v-if="!pickItems.length" class="sce__picknone">{{ $t('splCodeEditor.pick_none') }}</li>
        </ul>
        <p class="sce__pickkeys">{{ $t('splCodeEditor.pick_hint') }}</p>
      </div>
    </div>

    <Dialog v-model:visible="cfgOpen" modal maximizable dismissable-mask :header="$t('splCodeEditor.cfg_title')" :style="{ width: '78rem', maxWidth: '96vw' }" :content-style="{ height: '80vh' }" data-test="config-dialog">
      <div class="sce__cfgpanel" data-test="config-panel">
        <nav class="sce__docktabs sce__cfgtabs" role="tablist">
          <button type="button" role="tab" :aria-selected="cfgTab === 'features'" :class="{ on: cfgTab === 'features' }" data-test="cfg-tab-features" @click="cfgTab = 'features'">
            <i class="pi pi-list-check" aria-hidden="true" /> {{ $t('splCodeEditor.features_title') }} <span class="sce__tabcount" data-test="config-count">{{ draftEffective.size }}/{{ featureTotal }}</span><span v-if="draftIssues" class="sce__tabbad" :title="$t('splCodeEditor.cfg_invalid_features', { n: draftIssues })">{{ draftIssues }}</span><span v-if="draft.features" class="sce__tag">{{ $t('splCodeEditor.cfg_unsaved') }}</span>
          </button>
          <button v-if="isProject" type="button" role="tab" :aria-selected="cfgTab === 'models'" :class="{ on: cfgTab === 'models' }" data-test="cfg-tab-models" @click="cfgTab = 'models'">
            <i class="pi pi-sitemap" aria-hidden="true" /> {{ $t('splCodeEditor.models_title') }} <span class="sce__tabcount">{{ modelChoices.length }}</span><span v-if="draft.edits" class="sce__tag">{{ $t('splCodeEditor.cfg_unsaved') }}</span>
          </button>
        </nav>

        <div v-show="cfgTab === 'features'" role="tabpanel" class="sce__cfgtab">
          <div class="sce__head"><h3>{{ $t('splCodeEditor.features_title') }} <span class="sce__muted">{{ draftEffective.size }}/{{ featureTotal }}</span></h3></div>
          <div class="sce__ftbar">
            <InputText v-model="cfgFilter" size="small" :placeholder="$t('splCodeEditor.config_filter')" class="sce__ftsearch" data-test="config-filter" />
            <div class="sce__vseg" role="radiogroup" :aria-label="$t('splCodeEditor.ft_view')" data-test="feature-view">
              <button type="button" role="radio" :aria-checked="!onlyHere" :class="{ on: !onlyHere }" data-test="view-all" @click="onlyHere = false">{{ $t('splCodeEditor.ft_view_all') }} <span class="sce__tabcount">{{ featureTotal }}</span></button>
              <button type="button" role="radio" :aria-checked="onlyHere" :class="{ on: onlyHere }" :disabled="!current" data-test="cfg-only-here" @click="onlyHere = true">{{ $t('splCodeEditor.ft_view_file') }} <span class="sce__tabcount">{{ hereFeatures.length }}</span></button>
            </div>
          </div>
          <div class="sce__ftopts">
            <label class="sce__autohere"><input v-model="autoHere" type="checkbox" data-test="auto-here" /> {{ $t('splCodeEditor.auto_here') }}</label>
          </div>
          <div class="sce__selcheck" :class="`sce__selcheck--${draftIssues ? 'bad' : checkState}`" role="status" aria-live="polite" data-test="scenario-validity">
            <template v-if="draftIssues"><i class="pi pi-times-circle" aria-hidden="true" /><span>{{ $t('splCodeEditor.cfg_invalid_features', { n: draftIssues }) }}</span></template>
            <template v-else-if="checkState === 'checking'"><i class="pi pi-spin pi-spinner" aria-hidden="true" /><span>{{ $t('splCodeEditor.cfg_checking') }}</span></template>
            <template v-else-if="checkState === 'ok'"><i class="pi pi-check-circle" aria-hidden="true" /><span>{{ $t('splCodeEditor.cfg_ok') }}</span></template>
            <template v-else-if="checkState === 'bad'"><i class="pi pi-times-circle" aria-hidden="true" /><span>{{ $t('splCodeEditor.cfg_bad') }}<template v-for="(d, i) in cfgCheck.messages.slice(0, 3)" :key="i"><br /><small>{{ d }}</small></template></span></template>
          </div>
          <FeatureTreeView v-if="featureTree" :tree="featureTree" :chosen="shownConfig" :here="hereFeatures" :filter="cfgFilter" :only-here="onlyHere" data-test="config-list" @toggle="toggleDraft" />
          <div v-else class="sce__checks" data-test="config-list">
            <label v-for="n in shownChoices" :key="n" class="sce__check" :class="{ 'sce__check--on': shownConfig.has(n) }">
              <input type="checkbox" :checked="shownConfig.has(n)" data-test="cfg-feature" @change="toggleDraft(n)"><i class="sce__dot" :style="swatch(n)" /><span class="sce__checkname">{{ n }}</span>
              <span v-if="hereFeatures.includes(n)" class="sce__badge" :title="$t('splCodeEditor.here_badge_title')">{{ $t('splCodeEditor.here_badge') }}</span>
            </label>
            <p v-if="!shownChoices.length" class="sce__muted">{{ featureChoices.length ? $t('splCodeEditor.config_no_match') : $t('splCodeEditor.derive_no_features') }}</p>
          </div>
        </div>

        <div v-if="isProject && cfgTab === 'models'" role="tabpanel" class="sce__cfgtab sce__cfgtab--models" data-test="models-section">
          <p v-if="lineModels.loading" class="sce__hint">{{ $t('splCodeEditor.loading') }}</p>
          <p v-else-if="lineModels.error" class="sce__hint sce__bad" data-test="models-error">{{ lineModels.error }}</p>
          <p v-else-if="!modelChoices.length" class="sce__hint">{{ $t('splCodeEditor.models_none') }}</p>
          <TrialModels v-else :key="branch" :edits="shownEdits" v-model:selected="lineModels.selected" :trial="lineModels.trial" :check="shownModelCheck" :checking="checkState === 'checking'" @update:edits="setDraftEdits" @check="checkConfigNow" />
        </div>
      </div>
      <template #footer>
        <span class="sce__cfgfoot" :class="unsaved ? 'sce__cfgfoot--warn' : draftIssues ? 'sce__cfgfoot--bad' : 'sce__muted'">{{ unsaved ? $t('splCodeEditor.cfg_unsaved_hint') : draftIssues ? $t('splCodeEditor.cfg_invalid_features', { n: draftIssues }) : $t('splCodeEditor.config_active', { n: draftEffective.size, total: featureTotal }) }}</span>
        <Button :label="unsaved ? $t('splCodeEditor.cfg_discard') : $t('splCodeEditor.close')" text size="small" data-test="cfg-close" @click="cfgOpen = false" />
        <span v-if="unsaved && !draftIssues && checkState === 'checking'" class="sce__savecheck" role="status" data-test="cfg-save-checking"><i class="pi pi-spin pi-spinner" aria-hidden="true" /> {{ $t('splCodeEditor.cfg_checking') }}</span>
        <span v-else-if="unsaved && !draftIssues && checkState === 'bad'" class="sce__savecheck sce__savecheck--bad" role="alert" :title="cfgCheck.messages.join('\n')" data-test="cfg-save-bad"><i class="pi pi-times-circle" aria-hidden="true" /> {{ $t('splCodeEditor.cfg_bad') }}</span>
        <Button :label="$t('splCodeEditor.cfg_save')" icon="pi pi-save" size="small" :disabled="!unsaved || draftIssues > 0 || checkState !== 'ok'" :title="draftIssues ? $t('splCodeEditor.cfg_invalid_features', { n: draftIssues }) : checkState === 'bad' ? (cfgCheck.messages.join('\n') || $t('splCodeEditor.cfg_bad')) : null" data-test="cfg-save" @click="saveConfig" />
      </template>
    </Dialog>

    <Dialog v-model:visible="whole.open" modal :header="$t('splCodeEditor.whole_title')" :style="{ width: '42rem', maxWidth: '96vw' }" data-test="whole-dialog">
      <div v-if="whole.running" class="sce__whole" role="status" aria-live="polite" data-test="whole-progress">
        <p><i class="pi pi-spin pi-spinner" aria-hidden="true" /> {{ whole.phase === 'read' ? $t('splCodeEditor.whole_reading', { done: whole.done, total: whole.total }) : $t('splCodeEditor.whole_running', { done: whole.done, total: whole.total }) }}</p>
        <progress class="sce__wholebar" :value="whole.done" :max="whole.total || 1" />
      </div>
      <template v-else-if="whole.result">
        <p v-if="whole.result.cancelled" class="sce__muted" data-test="whole-cancelled">{{ $t('splCodeEditor.whole_cancelled') }}</p>
        <div v-else-if="whole.result.ok" class="sce__selcheck sce__selcheck--ok" role="status" data-test="whole-ok"><i class="pi pi-check-circle" aria-hidden="true" /><span>{{ $t('splCodeEditor.whole_ok', { n: whole.result.files, s: (whole.ms / 1000).toFixed(1) }) }}</span></div>
        <template v-else>
          <div class="sce__selcheck sce__selcheck--bad" role="alert" data-test="whole-bad"><i class="pi pi-times-circle" aria-hidden="true" /><span>{{ $t('splCodeEditor.whole_bad', { n: whole.result.errors.length }, whole.result.errors.length) }}</span></div>
          <ul class="sce__wholelist" data-test="whole-errors">
            <li v-for="(e, i) in whole.result.errors" :key="i">
              <button v-if="e.path" type="button" class="sce__wholefile" @click="openWholeError(e)"><code>{{ e.path }}</code><span v-if="e.line"> · {{ lineText(e.line) }}</span></button>
              <strong>{{ $t(`splCodeEditor.phase_${e.phase}`) }}</strong>
              <pre>{{ e.message }}</pre>
              <p v-if="e.hint" class="sce__hint">{{ e.hint }}</p>
            </li>
          </ul>
        </template>
      </template>
      <p v-if="isProject" class="sce__hint">{{ $t('splCodeEditor.whole_project_note') }}</p>
      <template #footer>
        <Button v-if="whole.running" text severity="secondary" :label="$t('splCodeEditor.cancel')" data-test="whole-cancel" @click="stopWhole" />
        <Button v-else text severity="secondary" :label="$t('splCodeEditor.close')" @click="whole.open = false" />
      </template>
    </Dialog>

    <Dialog v-model:visible="commit.open" modal :header="$t('splCodeEditor.commit_title')" :style="{ width: '26rem', maxWidth: '96vw' }">
      <form class="sce__form" @submit.prevent="doCommit">
        <label>{{ $t('splCodeEditor.commit_message') }}<InputText v-model="commit.message" fluid data-test="commit-message" /></label>
        <label>{{ $t('splCodeEditor.commit_branch', { base: branch }) }}<InputText v-model="commit.branch" fluid data-test="commit-branch" :invalid="!!branchProblem" /></label>
        <small v-if="branchProblem" class="sce__muted sce__muted--bad" data-test="branch-problem">{{ branchProblem }}</small>
        <p v-if="commit.error" class="sce__muted sce__muted--bad" role="alert" data-test="commit-error">{{ commit.error }}</p>
      </form>
      <template #footer>
        <Button text severity="secondary" :label="$t('splCodeEditor.cancel')" @click="commit.open = false" />
        <Button :label="$t('splCodeEditor.save')" :loading="commit.busy" :disabled="!commit.branch.trim() || !!branchProblem || !commit.message.trim()" data-test="commit-submit" @click="doCommit" />
      </template>
    </Dialog>

    <Dialog v-model:visible="pathDialog.open" modal :header="$t('splCodeEditor.rename')" :style="{ width: '30rem', maxWidth: '96vw' }">
      <InputText v-model="pathDialog.value" fluid data-test="rename-input" @keydown.enter="confirmPath" />
      <p v-if="pathDialog.error" class="sce__muted sce__muted--bad">{{ pathDialog.error }}</p>
      <template #footer>
        <Button text severity="secondary" :label="$t('splCodeEditor.cancel')" @click="pathDialog.open = false" />
        <Button :label="$t('splCodeEditor.accept')" data-test="rename-confirm" @click="confirmPath" />
      </template>
    </Dialog>

    <Dialog :visible="switchAsk.open" modal :closable="false" :header="$t('splCodeEditor.switch_title')" :style="{ width: '24rem', maxWidth: '96vw' }">
      <p data-test="switch-ask">{{ $t('splCodeEditor.switch_confirm', { n: changeCount, branch: switchAsk.target }) }}</p>
      <template #footer>
        <Button text severity="secondary" :label="$t('splCodeEditor.cancel')" data-test="switch-cancel" @click="switchAsk.open = false" />
        <Button severity="danger" :label="$t('splCodeEditor.switch_discard')" data-test="switch-confirm" @click="confirmSwitch" />
      </template>
    </Dialog>
  </section>
  </Teleport>
</template>

<style scoped>
.sce { display: flex; flex-direction: column; gap: 8px; flex: 1; height: 100%; min-height: 320px; padding: 10px 14px 12px; box-sizing: border-box; }
.sce--max { padding: 10px 14px 12px; }
.sce__bar { display: flex; align-items: center; gap: 10px; }
.sce__branch { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--p-text-muted-color); }
.sce__branch select { padding: 4px 8px; border: 1px solid var(--p-content-border-color); border-radius: 6px; background: var(--p-content-background); color: var(--p-text-color); }
.sce__spacer { flex: 1; }
.sce__count { font-size: 12px; color: var(--p-text-muted-color); background: none; border: 0; cursor: pointer; text-decoration: underline dotted; padding: 2px 4px; font-family: inherit; }
.sce__count:hover { color: var(--p-primary-color); }
.sce__check { display: flex; align-items: center; gap: 8px; padding: 5px 8px; border-radius: 6px; cursor: pointer; }
.sce__check:hover { background: var(--p-content-hover-background); }
.sce__check--on { font-weight: 600; }
.sce__checkname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* a notice floats over the bottom of the editor: it must not push the code down and back */
.sce__status { position: absolute; left: 50%; bottom: 40px; transform: translateX(-50%); z-index: 60; max-width: min(90%, 720px); margin: 0; padding: 8px 14px; border-radius: 8px; font-size: 13px; background: var(--p-content-background); border: 1px solid var(--p-content-border-color); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35); }
.sce__status--error { color: var(--status-bad, #c62828); }
.sce__status--ok { color: var(--status-good, #2e7d32); }
.sce__body { display: flex; flex: 1; min-height: 0; border: 1px solid var(--p-content-border-color); border-radius: 8px; overflow: hidden; background: var(--p-content-background); }
.sce__side { width: 300px; flex-shrink: 0; display: flex; flex-direction: column; border-right: 1px solid var(--p-content-border-color); }
.sce__panel { flex: 1; overflow: auto; padding: 10px 0 14px; }
.sce__tools { display: flex; align-items: center; gap: 6px; padding: 0 12px 8px; }
.sce__tools--new { flex-wrap: wrap; gap: 2px 4px; padding-left: 8px; padding-right: 8px; }
.sce__tools--new > :deep(.p-button) { flex: none; }
.sce__newinline { display: flex; align-items: center; gap: 0; flex: 1; min-width: 0; }
.sce__newinline :deep(input) { flex: 1; min-width: 0; width: 0; }
.sce__newinline :deep(.p-button) { flex: none; }
.sce__pathinput :deep(input) { flex: 1; }
.sce__muted { color: var(--p-text-muted-color); font-size: 12px; margin: 4px 12px; line-height: 1.4; }
.sce__badge { font-size: 11px; padding: 0 6px; border-radius: 10px; background: var(--p-content-hover-background); color: var(--p-text-secondary-color, var(--p-text-muted-color)); }
.sce__checks { display: flex; flex-direction: column; gap: 1px; padding: 2px 6px 6px; font-size: 13px; }
.sce__main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.sce__editor { position: relative; flex: 1; min-height: 0; }
.sce__monaco { position: absolute; inset: 0; }
.sce__empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; margin: 0; background: var(--p-content-background); color: var(--p-text-muted-color); font-size: 14px; }
.sce__form { display: flex; flex-direction: column; gap: 12px; }
.sce__form label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
.sce__dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; flex-shrink: 0; }
.sce__checks label { display: flex; align-items: center; }
/* the text of a marker keeps its contrast on any tint, whatever the editor theme makes of a comment */
:global(.monaco-editor .sce-marker-text) { font-weight: 600; font-style: normal; }
:global(.monaco-editor .sce-marker-text--dark) { color: #f8fafc !important; }
:global(.monaco-editor .sce-marker-text--light) { color: #111827 !important; }
/* the derived output and the help */
.sce__split { display: flex; flex: 1; min-height: 0; }
.sce__editor { min-width: 0; }
.sce--narrow [data-test="unannotate"] :deep(.p-button-label), .sce--narrow [data-test="legend-toggle"] :deep(.p-button-label) { display: none; }
.sce--short .sce__crumbs { display: none; }
.sce--short { gap: 4px; padding-top: 6px; padding-bottom: 8px; }
:global(.monaco-editor .sce-off) { opacity: 0.4; }
.sce__derivedbox { position: relative; flex: 1; min-height: 0; }
.sce__derivedmsg { padding: 10px; overflow: auto; }
/* going around */
.sce.sce--max { position: fixed; inset: 0; z-index: 1000; height: 100vh; min-height: 0; padding: 10px 14px 12px; background: var(--p-content-background, var(--p-surface-0, #fff)); box-sizing: border-box; }
.sce__files { display: flex; overflow-x: auto; border-bottom: 1px solid var(--p-content-border-color); scrollbar-width: thin; }
.sce__file { display: flex; align-items: center; gap: 6px; padding: 5px 6px 5px 12px; font-size: 12.5px; cursor: pointer; white-space: nowrap; color: var(--p-text-muted-color); border-right: 1px solid var(--p-content-border-color); border-bottom: 2px solid transparent; }
.sce__file:hover { background: var(--p-content-hover-background); }
.sce__file--on { color: var(--p-text-color); border-bottom-color: var(--p-primary-color); background: var(--p-content-hover-background); }
.sce__x { border: 0; background: transparent; color: var(--p-text-muted-color); cursor: pointer; padding: 2px 4px; border-radius: 4px; font-size: 10px; opacity: 0.6; }
.sce__file:hover .sce__x, .sce__file--on .sce__x { opacity: 1; }
.sce__x:hover { background: var(--p-content-border-color); color: var(--p-text-color); }
.sce__dirty { font-size: 9px; }
.sce__dirty--create { color: var(--status-good, #2e7d32); }
.sce__dirty--update { color: var(--status-warn, #b26a00); }
.sce__crumbs { display: flex; align-items: center; gap: 2px; padding: 2px 10px; font-size: 12px; color: var(--p-text-muted-color); border-bottom: 1px solid var(--p-content-border-color); overflow: hidden; white-space: nowrap; }
.sce__crumb { border: 0; background: transparent; color: inherit; padding: 1px 3px; border-radius: 4px; font: inherit; cursor: pointer; }
.sce__crumb:hover { background: var(--p-content-hover-background); color: var(--p-text-color); }
.sce__crumb--file { color: var(--p-text-color); cursor: default; }
.sce__sep { opacity: 0.5; }
.sce__searchrow { display: flex; align-items: center; gap: 3px; }
.sce__muted--bad { color: var(--status-bad, #c62828); }
.sce { position: relative; }
.sce__outsel { max-width: 160px; font-size: 12px; }
:global(.monaco-editor .sce-op) { border-radius: 3px; font-weight: 600; }
:global(.monaco-editor .sce-op-echo.sce-op--light) { color: #92400e !important; background: rgba(245, 158, 11, 0.22); }
:global(.monaco-editor .sce-op-echo.sce-op--dark) { color: #fcd34d !important; background: rgba(245, 158, 11, 0.2); }
:global(.monaco-editor .sce-op-header.sce-op--light) { color: #6b21a8 !important; background: rgba(168, 99, 235, 0.22); }
:global(.monaco-editor .sce-op-header.sce-op--dark) { color: #d8b4fe !important; background: rgba(168, 99, 235, 0.22); }
:global(.monaco-editor .sce-op-code.sce-op--light) { color: #115e59 !important; background: rgba(20, 184, 166, 0.2); }
:global(.monaco-editor .sce-op-code.sce-op--dark) { color: #5eead4 !important; background: rgba(20, 184, 166, 0.2); }
:global(.monaco-editor .sce-dbg) { font-style: italic; font-weight: 400; opacity: 0.85; color: #0e7490 !important; }
:global(.monaco-editor .sce-dbg--off) { color: #94a3b8 !important; opacity: 0.8; }
/* ---- the dock: Result / Scenario / Debugger ---- */
.sce__split--col { flex-direction: column; }
.sce__dock { min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--p-content-background); container-type: inline-size; }
/* a narrow dock: only the open view keeps its words, the others and the history button keep their icons (and tooltips) */
@container (max-width: 600px) {
  .sce__docktabs button:not([aria-selected='true']) span, .sce__histbtn span { display: none; }
  .sce__docktabs button { padding: 9px 10px; }
}
.sce__docktabs { display: flex; min-width: 0; overflow-x: auto; scrollbar-width: none; }
.sce__docktabs button { display: inline-flex; align-items: center; gap: 6px; padding: 9px 12px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--p-text-muted-color); font-size: 13px; cursor: pointer; white-space: nowrap; }
.sce__docktabs button:hover { color: var(--p-text-color); }
.sce__dockbody { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; }
.sce__ok { color: var(--p-green-600, #16a34a); }
.sce__bad { color: var(--p-red-500, #dc2626); }
.sce__link { border: 0; background: transparent; color: var(--p-primary-color); cursor: pointer; font-size: 12px; padding: 2px 4px; text-decoration: underline; }
.sce__main { min-width: 0; }
.sce__side { min-width: 0; }
/* narrow windows: the dock is a drawer under the code and the bars wrap */
@media (max-width: 720px) {
  .sce__bar { flex-wrap: wrap; }
  .sce__docktabs span { display: none; }
  .sce__docktabs button { padding: 9px 14px; }
}
.sce__history { display: inline-flex; align-items: center; position: relative; gap: 2px; }
.sce__histbtn { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--p-content-border-color); border-radius: 6px; background: var(--p-content-background); color: var(--p-text-color); padding: 3px 9px; font-size: 12px; cursor: pointer; }
.sce__histbtn:hover { border-color: var(--p-primary-color); }
.sce__scenpop { position: absolute; right: 0; top: calc(100% + 6px); z-index: 40; width: 330px; max-height: 420px; overflow: auto; padding: 10px; display: flex; flex-direction: column; gap: 4px; background: var(--p-content-background); border: 1px solid var(--p-content-border-color); border-radius: 10px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28); }
.sce__scenwords { margin: 0 4px 4px; font-size: 13px; font-weight: 600; }
.sce__scensave { display: flex; gap: 6px; padding-bottom: 6px; }
.sce__scensave input { flex: 1; min-width: 0; }
.sce__scenpick { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; text-align: left; border: 0; border-radius: 6px; background: transparent; padding: 5px 8px; cursor: pointer; font-size: 12.5px; color: var(--p-text-color); }
.sce__scenpick:hover { background: var(--p-content-hover-background); }
.sce__scenpick--on { background: var(--p-highlight-background, var(--p-content-hover-background)); font-weight: 600; }
.sce__scenpick .sce__muted { font-size: 11.5px; }
:global(.monaco-editor .sce-origin-line) { background: rgba(245, 158, 11, 0.28) !important; }
:global(.monaco-editor .sce-origin-margin) { background: #f59e0b; width: 4px !important; margin-left: 2px; }
.sce__dockbody--fill { overflow: hidden; padding: 6px 8px 8px; gap: 4px; }
/* the configuration: one list { display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; }

/* ---- the look of module-code-editor ---- */
.sce__count { text-decoration: none; }
.sce__panel { display: flex; flex-direction: column; min-height: 0; padding: 8px 0 10px; }
.sce__tools--new { align-items: center; padding: 0 6px 4px 8px; }
.sce__search { display: flex; flex-direction: column; gap: 4px; padding: 2px 6px 6px; }
.sce__searchrow { display: flex; align-items: center; gap: 2px; }
.sce__sfield { flex: 1; min-width: 0; display: flex; align-items: center; gap: 4px; padding: 0 4px 0 7px; border: 1px solid var(--p-content-border-color); border-radius: 6px; background: var(--p-content-background); }
.sce__sfield:focus-within { border-color: var(--p-primary-color); }
.sce__sfieldicon { font-size: 11px; color: var(--p-text-muted-color); }
.sce__sinput { flex: 1; min-width: 0; padding: 5px 0; border: 0; outline: none; background: transparent; font: inherit; font-size: 12.5px; color: var(--p-text-color); }
.sce__sclear { border: 0; background: none; padding: 2px; color: var(--p-text-muted-color); cursor: pointer; font-size: 10px; }
.sce__sicon { flex: none; width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid transparent; border-radius: 5px; background: none; color: var(--p-text-muted-color); cursor: pointer; font: inherit; font-size: 12px; }
.sce__sicon .pi { font-size: 12px; }
.sce__sicon:hover:not(:disabled) { background: var(--p-content-hover-background); color: var(--p-text-color); }
.sce__sicon:disabled { opacity: 0.35; cursor: default; }
.sce__sicon--on { border-color: var(--p-primary-color); background: color-mix(in srgb, var(--p-primary-color) 14%, transparent); color: var(--p-primary-color); }
.sce__sicon--text { font-weight: 600; font-size: 11.5px; font-family: var(--font-mono, monospace); }
.sce__sicon--ghost { visibility: hidden; }
.sce__results { flex: 1; min-height: 0; overflow: auto; padding: 0 2px 8px; font-size: 12px; }
.sce__resinfo { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 0; padding: 2px 8px 6px; color: var(--p-text-muted-color); font-size: 11.5px; }
.sce__resinfo .sce__link { text-decoration: none; padding: 0; font-size: 11.5px; }
.sce__reshead { display: flex; align-items: center; gap: 5px; padding: 3px 6px; border-radius: 4px; cursor: pointer; white-space: nowrap; }
.sce__reshead:hover { background: var(--p-content-hover-background); }
.sce__reshead .sce__dot { margin-right: 0; }
.sce__resfold { font-size: 9px; color: var(--p-text-muted-color); }
.sce__resname { font-weight: 600; color: var(--p-text-color); overflow: hidden; text-overflow: ellipsis; }
.sce__resdir { min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--p-text-muted-color); font-size: 11px; }
.sce__rescount { margin-left: auto; flex: none; padding: 0 6px; border-radius: 999px; background: var(--p-content-hover-background); font-size: 10.5px; color: var(--p-text-muted-color); }
.sce__resline { display: flex; gap: 6px; width: 100%; padding: 2px 6px 2px 20px; border: 0; border-radius: 4px; background: none; text-align: left; font: inherit; font-size: 11.5px; color: var(--p-text-color); cursor: pointer; white-space: nowrap; }
.sce__resline:hover { background: var(--p-content-hover-background); }
.sce__resln { flex: none; min-width: 22px; text-align: right; color: var(--p-text-muted-color); font-family: var(--font-mono, monospace); }
.sce__restext { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-family: var(--font-mono, monospace); }
.sce__restext mark { background: color-mix(in srgb, #f59e0b 40%, transparent); color: inherit; border-radius: 2px; }
.sce__restext mark.sce__resmark--repl { background: color-mix(in srgb, #ef4444 25%, transparent); text-decoration: line-through; }
.sce__resins { background: color-mix(in srgb, #10b981 30%, transparent); text-decoration: none; border-radius: 2px; }
.sce__main { position: relative; }
.sce__editor { overflow: hidden; }
.sce__crumbs { min-height: 30px; padding: 2px 6px 2px 10px; }
.sce__crumb--file { cursor: default; }
.sce__annbar { position: absolute; top: 6px; right: 22px; z-index: 6; display: inline-flex; align-items: center; gap: 1px; padding: 2px; border: 1px solid var(--p-content-border-color); border-radius: 8px; background: var(--p-content-background); box-shadow: 0 2px 8px rgb(0 0 0 / 0.14); }
.sce__annsep { width: 1px; height: 16px; margin: 0 2px; background: var(--p-content-border-color); }
.sce__annbtn { display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px; border: 1px solid transparent; border-radius: 6px; background: none; font: inherit; font-size: 12px; color: var(--p-text-color); cursor: pointer; }
.sce__annbtn:hover:not(:disabled) { border-color: var(--p-content-border-color); background: var(--p-content-hover-background); }
.sce__annbtn .pi { font-size: 12px; color: var(--p-primary-color); }
.sce__annbtn--icon { padding: 3px 6px; }
.sce__emptymsg { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 24px; text-align: center; font-size: 13px; line-height: 1.4; color: var(--p-text-muted-color); }
.sce__emptymsg .pi { font-size: 22px; opacity: 0.6; }
.sce__empty.sce__emptymsg { position: absolute; inset: 0; background: var(--p-content-background); }
.sce__deriving { flex: 1; min-height: 120px; }
.sce__deriving .pi { color: var(--p-primary-color); opacity: 1; }
.sce__noresult strong { color: var(--p-text-color); font-size: 14px; }
.sce__noresult > .pi { font-size: 22px; }
.sce__dock { background: var(--p-content-background); box-shadow: inset 1px 0 0 var(--p-content-border-color); }
.sce__dock--col { box-shadow: inset 0 1px 0 var(--p-content-border-color); }
.sce__dockempty { flex: 1; }
.sce__docktabs { display: flex; align-items: center; flex: none; min-width: 0; overflow: visible; border-bottom: 1px solid var(--p-content-border-color); background: none; padding-right: 4px; }
.sce__docktabs > button[role='tab'] { display: inline-flex; align-items: center; gap: 6px; padding: 9px 12px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--p-text-muted-color); font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap; }
.sce__docktabs > button[role='tab']:hover { color: var(--p-text-color); }
.sce__docktabs > button[role='tab'].on { color: var(--p-text-color); border-bottom-color: var(--p-primary-color); font-weight: 500; }
.sce__docktabs > button[role='tab'] .pi { font-size: 12px; }
.sce__panebar { flex: none; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 6px 10px; border-bottom: 1px solid var(--p-content-border-color); }
.sce__panefile { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--p-text-muted-color); font-size: 12px; }
.sce__panebar--one { flex-wrap: nowrap; }
.sce__panebar--one > * { flex-shrink: 0; white-space: nowrap; }
.sce__panebar--one > .sce__panefile, .sce__panebar--one > .sce__spacer { flex-shrink: 1; }
.sce__scenbtn { display: inline-flex; align-items: center; gap: 7px; padding: 6px 12px; border: 1px solid color-mix(in srgb, var(--p-primary-color) 55%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--p-primary-color) 10%, var(--p-content-background)); color: var(--p-text-color); font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; box-shadow: 0 1px 2px color-mix(in srgb, var(--p-primary-color) 18%, transparent); transition: background-color 0.12s, border-color 0.12s, box-shadow 0.12s; }
.sce__scenbtn > .pi:first-child { color: var(--p-primary-color); font-size: 13px; }
.sce__scenbtn:hover, .sce__scenbtn--on { border-color: var(--p-primary-color); background: color-mix(in srgb, var(--p-primary-color) 18%, var(--p-content-background)); box-shadow: 0 2px 6px color-mix(in srgb, var(--p-primary-color) 25%, transparent); }
.sce__scenbtn:focus-visible { outline: 2px solid var(--p-primary-color); outline-offset: 2px; }
.sce__scenopen { font-size: 11px; color: var(--p-primary-color); }
.sce__tabcount { font-size: 11px; font-weight: 600; padding: 0 6px; border-radius: 8px; color: var(--p-text-muted-color); background: var(--p-content-hover-background); border: 1px solid var(--p-content-border-color); }
.sce__tabbad { font-size: 11px; font-weight: 700; padding: 0 6px; border-radius: 8px; color: #fff; background: var(--status-bad, #dc2626); }
.sce__tag { font-size: 10px; color: var(--status-warn, #b26a00); }
.sce__dbgtoggle { display: inline-flex; align-items: center; gap: 6px; padding: 2px 4px; border: 0; border-radius: 6px; background: none; font: inherit; font-size: 12.5px; color: var(--p-text-muted-color); cursor: pointer; }
.sce__dbgtoggle:disabled { opacity: 0.45; cursor: not-allowed; }
.sce__dbgtoggle:focus-visible { outline: 2px solid var(--p-primary-color); outline-offset: 1px; }
.sce__dbgtoggle--on { color: var(--p-text-color); }
.sce__switch2 { position: relative; width: 28px; height: 16px; flex: none; border-radius: 999px; background: var(--p-content-border-color); transition: background 0.15s; }
.sce__knob { position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgb(0 0 0 / 0.25); transition: transform 0.15s; }
.sce__dbgtoggle--on .sce__switch2 { background: var(--p-primary-color); }
.sce__dbgtoggle--on .sce__knob { transform: translateX(12px); }
.sce__bug { flex: none; }
.sce__dockbody--result { overflow: auto; }
.sce__derivedbox { border-top: 1px solid var(--p-content-border-color); min-height: 140px; }
.sce__derivedmsg { padding: 0 12px 12px; }
.sce__dbgerr { margin: 0 0 10px; padding: 8px 10px; border: 1px solid color-mix(in srgb, var(--status-bad, #dc2626) 40%, transparent); border-radius: 6px; background: color-mix(in srgb, var(--status-bad, #dc2626) 8%, transparent); font-size: 12px; }
.sce__dbgerr pre { margin: 4px 0; white-space: pre-wrap; font-family: var(--font-mono, monospace); font-size: 12px; }
.sce__hint { margin: 4px 0 10px; font-size: 12px; color: var(--p-text-muted-color); }
.sce__pick { position: absolute; inset: 0; z-index: 30; display: flex; justify-content: center; align-items: flex-start; padding-top: 70px; background: rgb(0 0 0 / 0.08); }
.sce__pickbox { width: min(520px, 92%); max-height: 70%; display: flex; flex-direction: column; border: 1px solid var(--p-content-border-color); border-radius: 10px; background: var(--p-content-background); box-shadow: 0 12px 32px rgb(0 0 0 / 0.25); overflow: hidden; }
.sce__pickhead { display: flex; align-items: center; gap: 8px; padding: 9px 12px 4px; font-size: 12px; color: var(--p-text-muted-color); }
.sce__pickhead .pi { color: var(--p-primary-color); }
.sce__pickinput { margin: 4px 10px 8px; padding: 7px 10px; border: 1px solid var(--p-primary-color); border-radius: 6px; font: inherit; font-size: 13px; font-family: var(--font-mono, monospace); background: var(--p-content-background); color: var(--p-text-color); outline: none; }
.sce__picklist { list-style: none; margin: 0; padding: 0 4px 4px; overflow: auto; }
.sce__pickitem { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 6px; font-size: 13px; cursor: pointer; color: var(--p-text-color); }
.sce__pickitem b { color: var(--p-primary-color); font-weight: 700; }
.sce__pickitem--on { background: var(--p-highlight-background, var(--p-content-hover-background)); }
.sce__pickname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sce__picknone { padding: 8px; font-size: 12px; color: var(--p-text-muted-color); }
.sce__pickkeys { margin: 0; padding: 6px 12px; border-top: 1px solid var(--p-content-border-color); font-size: 11px; color: var(--p-text-muted-color); }
.sce__cfgpanel { font-size: 13px; display: flex; flex-direction: column; min-height: 100%; }
.sce__cfgtabs { position: sticky; top: 0; z-index: 1; margin: 0 0 10px; background: var(--p-dialog-background, var(--p-content-background)); }
.sce__cfgtabs .sce__tag { margin-left: 2px; }
.sce__cfgtab--models { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; }
.sce__ftopts { display: flex; align-items: center; margin: 0 0 8px; }
.sce__ftopts label { margin: 0; }
.sce__ftbar { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 14px; margin-bottom: 8px; }
.sce__ftbar .sce__link, .sce__ftopts .sce__link { text-decoration: none; padding: 0; }
.sce__ftsearch { width: 240px; }
.sce__vseg { display: inline-flex; padding: 2px; border: 1px solid var(--p-content-border-color); border-radius: 8px; background: var(--p-content-hover-background); }
.sce__vseg button { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border: 0; border-radius: 6px; background: none; font: inherit; font-size: 13px; color: var(--p-text-muted-color); cursor: pointer; }
.sce__vseg button:disabled { opacity: 0.45; cursor: not-allowed; }
.sce__vseg button.on { background: var(--p-content-background); color: var(--p-text-color); box-shadow: 0 1px 3px rgb(0 0 0 / 0.12); }
.sce__selcheck { display: flex; align-items: flex-start; gap: 6px; margin: 0 0 8px; padding: 5px 10px; border-radius: 6px; font-size: 12.5px; }
.sce__selcheck:empty { display: none; }
.sce__selcheck .pi { margin-top: 2px; }
.sce__selcheck--checking { color: var(--p-text-muted-color); background: var(--p-content-hover-background); }
.sce__selcheck--ok { color: #047857; background: color-mix(in srgb, #10b981 12%, transparent); }
.sce__selcheck--bad { color: var(--status-bad, #dc2626); background: rgba(220, 38, 38, 0.06); }
.sce__selcheck--idle { display: none; }
.sce__cfgfoot { margin-right: auto; font-size: 12px; align-self: center; }
.sce__cfgfoot--warn { color: #b45309; }
.sce__savecheck { display: inline-flex; align-items: center; gap: 6px; align-self: center; font-size: 12px; color: var(--p-text-muted-color); }
.sce__savecheck--bad { color: var(--status-bad, #dc2626); cursor: help; }
.sce__count { font-size: 12px; color: var(--p-text-muted-color); background: none; border: 0; padding: 0; cursor: default; text-decoration: none; }
.sce__dockclose { flex: none; border: 0; background: none; padding: 4px 6px; color: var(--p-text-muted-color); cursor: pointer; }
.sce__autohere { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; cursor: pointer; }
.sce__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 4px 0 6px; }
.sce__head h3 { margin: 0; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--p-text-muted-color); }
.sce__cfgfoot--bad { color: var(--status-bad, #dc2626); }
.sce__histbtn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--p-text-muted-color); cursor: pointer; font-size: 13px; }
.sce__histbtn:hover:not(:disabled) { background: var(--p-content-hover-background); color: var(--p-text-color); border-color: transparent; }
.sce__histbtn--on { background: var(--p-content-hover-background); color: var(--p-primary-color); }
.sce__scenhead { margin: 6px 4px 2px; font-size: 11px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--p-text-muted-color); }
.sce__scenempty { margin: 0 4px; font-size: 12px; }
.sce__scenitem { display: flex; align-items: center; gap: 2px; }
.sce__rederive { animation: sce-rederive 1.2s ease-in-out infinite; }
@keyframes sce-rederive { 0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--p-primary-color) 55%, transparent); filter: none; } 50% { box-shadow: 0 0 0 5px color-mix(in srgb, var(--p-primary-color) 0%, transparent); filter: brightness(1.25); } }
@media (prefers-reduced-motion: reduce) { .sce__rederive { animation: none; outline: 2px solid var(--p-primary-color); outline-offset: 2px; } }
.sce__whole p { margin: 0 0 8px; }
.sce__wholebar { width: 100%; height: 8px; accent-color: var(--p-primary-color); }
.sce__wholelist { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 10px; max-height: 55vh; overflow: auto; }
.sce__wholelist li { padding: 8px 10px; border: 1px solid color-mix(in srgb, var(--status-bad, #dc2626) 35%, transparent); border-radius: 8px; }
.sce__wholelist strong { display: block; margin-top: 4px; font-size: 12.5px; }
.sce__wholelist pre { margin: 4px 0 0; white-space: pre-wrap; font-family: var(--font-mono, monospace); font-size: 12px; }
.sce__wholefile { border: 0; background: none; padding: 0; color: var(--p-primary-color); cursor: pointer; font: inherit; font-size: 12.5px; text-align: left; overflow-wrap: anywhere; }
.sce__wholefile:hover { text-decoration: underline; }
.sce__needed--warn { color: var(--status-warn, #b26a00); background: color-mix(in srgb, #f59e0b 10%, transparent); }
.sce__partial { margin-top: 4px; color: var(--p-text-muted-color); }
.sce__partial summary { cursor: pointer; }
.sce__partial pre { margin: 4px 0; white-space: pre-wrap; font-family: var(--font-mono, monospace); font-size: 11.5px; }
.sce__needed--bad { color: var(--status-bad, #dc2626); background: rgba(220, 38, 38, 0.06); }
.sce__needed { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 0 12px 8px; padding: 8px 10px; border-radius: 6px; font-size: 12px; background: color-mix(in srgb, var(--status-warn, #b26a00) 10%, transparent); border: 1px solid color-mix(in srgb, var(--status-warn, #b26a00) 35%, transparent); }
.sce__needed > span { flex: 1; min-width: 160px; }
.sce__stale { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--status-warn, #b26a00); }
.sce__stale .pi { font-size: 7px; }
.sce__why { align-self: stretch; max-width: 640px; margin: 6px auto 0; padding: 10px 12px; text-align: left; border: 1px solid var(--p-content-border-color); border-radius: 8px; background: var(--p-content-background); color: var(--p-text-color); font-size: 12.5px; }
.sce__why p { margin: 0 0 6px; }
.sce__whyh { font-size: 10.5px; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; color: var(--p-text-muted-color); }
.sce__whyline { border: 1px solid var(--p-content-border-color); border-radius: 5px; background: var(--p-content-background); color: var(--p-primary-color); font-family: var(--font-mono, monospace); font-size: 11.5px; padding: 0 6px; cursor: pointer; }
.sce__whyline:hover { border-color: var(--p-primary-color); }
.sce__whycode { display: block; margin: 0 0 6px; padding: 4px 8px; border-radius: 6px; background: var(--p-content-hover-background); font-family: var(--font-mono, monospace); font-size: 11.5px; white-space: pre-wrap; word-break: break-word; }
.sce__whylist { list-style: none; margin: 0 0 6px; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.sce__whylist li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
.sce__whylist code { font-family: var(--font-mono, monospace); font-size: 11.5px; }
.sce__whytag { display: inline-block; font-size: 10.5px; font-weight: 700; padding: 0 7px; border-radius: 999px; border: 1px solid currentColor; color: var(--p-red-500, #dc2626); background: rgba(220, 38, 38, 0.07); }
.sce__whyfeats { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
.sce__whyfeat { display: inline-flex; align-items: center; gap: 5px; border: 1px solid var(--p-content-border-color); border-radius: 999px; background: var(--p-content-background); padding: 0 8px; font-size: 11.5px; cursor: pointer; color: var(--p-text-color); }
.sce__whyfeat--on { border-color: var(--p-green-600, #16a34a); }
.sce__whyfeat--off { border-color: var(--p-red-500, #dc2626); }
.sce__whyfeat:hover { background: var(--p-content-hover-background); }
.sce__whydot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; }
.sce__diagnostics li { margin-bottom: 6px; font-size: 12px; overflow-wrap: anywhere; }
.sce__diagitem--error { color: var(--status-bad, #c62828); }
.sce__diagitem--warning { color: var(--status-warn, #b26a00); }
.sce__diagnostics { margin: 0 12px 8px; padding-left: 18px; }
.sce__runerr { margin: 0 12px 8px; }
@container (max-width: 520px) {
  .sce__dbgtoggle { font-size: 0; gap: 4px; }
  .sce__panebar :deep(.p-button-label) { display: none; }
}
</style>
