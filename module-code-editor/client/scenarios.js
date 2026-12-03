export const MAX_RECENT = 25

const sorted = (list) => [...new Set(list ?? [])].sort()
const sameLines = (text) => String(text ?? '').replace(/\r\n/g, '\n')

export const snapshot = ({ features = [], models = {}, alongside = [] } = {}) => ({
  features: sorted(features),
  models: Object.fromEntries(Object.keys(models ?? {}).sort().map((name) => [name, sameLines(models[name])])),
  alongside: sorted(alongside),
})

export const same = (a, b) => JSON.stringify(snapshot(a)) === JSON.stringify(snapshot(b))

export const record = ({ recent = [], cursor = 0 } = {}, snap) => {
  const kept = recent.slice(cursor)
  if (kept.length && same(kept[0], snap)) return { recent: kept, cursor: 0 }
  return { recent: [snapshot(snap), ...kept].slice(0, MAX_RECENT), cursor: 0 }
}

export const step = ({ recent = [], cursor = 0 }, direction) => Math.max(0, Math.min(recent.length - 1, cursor + direction))
export const canBack = ({ recent = [], cursor = 0 }) => cursor < recent.length - 1
export const canForward = ({ cursor = 0 }) => cursor > 0

export const save = (saved = [], name, snap) => {
  const clean = String(name ?? '').trim().slice(0, 60)
  if (!clean) return saved
  return [{ name: clean, savedAt: Date.now(), snap: snapshot(snap) }, ...saved.filter((s) => s.name !== clean)]
}
export const remove = (saved = [], name) => saved.filter((s) => s.name !== name)

const valid = (s) => s && Array.isArray(s.features) && s.models && typeof s.models === 'object' && Array.isArray(s.alongside ?? [])

export const read = (text) => {
  let data = {}
  try { data = JSON.parse(text ?? '{}') ?? {} } catch { data = {} }
  return {
    recent: (Array.isArray(data.recent) ? data.recent : []).filter(valid).map(snapshot).slice(0, MAX_RECENT),
    cursor: 0,
    saved: (Array.isArray(data.saved) ? data.saved : []).filter((s) => s && typeof s.name === 'string' && valid(s.snap)).map((s) => ({ name: s.name, savedAt: Number(s.savedAt) || 0, snap: snapshot(s.snap) })),
  }
}

export const describe = (snap, { features, models, modules, edited = () => 0 }) => {
  const changed = edited(snap.models)
  return [features(snap.features.length), changed ? models(changed) : '', snap.alongside.length ? modules(snap.alongside.length) : ''].filter(Boolean).join(' · ')
}
