// Figures about the shape of a feature model, read from its UVL text: how deep it goes, how it branches, how its features are grouped.
// They need no solver (the analysis service gives the logical ones), so they are there as soon as the model is.

const GROUPS = new Set(['mandatory', 'optional', 'or', 'alternative'])
const CARDINALITY = /^\[[^\]]*\]$/

const indentOf = (line) => line.length - line.trimStart().length

/** The features of the UVL text, each with its depth, its parent, and the kind of group it is in. */
export const parseFeatures = (uvl = '') => {
  const features = []
  const stack = []
  let section = null
  let constraints = 0
  for (const raw of uvl.replace(/\t/g, '    ').split('\n')) {
    const text = raw.trim()
    if (!text || text.startsWith('//')) continue
    if (/^features$/.test(text)) { section = 'features'; continue }
    if (/^constraints$/.test(text)) { section = 'constraints'; continue }
    if (/^(namespace|imports|include)\b/.test(text) && !indentOf(raw)) { section = null; continue }
    if (section === 'constraints') { constraints++; continue }
    if (section !== 'features') continue

    const indent = indentOf(raw)
    while (stack.length && stack.at(-1).indent >= indent) stack.pop()
    const first = text.split(/\s+/)[0]
    if (GROUPS.has(first) || CARDINALITY.test(first)) {
      stack.push({ indent, group: CARDINALITY.test(first) ? 'cardinality' : first })
      continue
    }
    const parent = [...stack].reverse().find((s) => s.feature)?.feature
    const group = stack.at(-1)?.group
    const feature = {
      name: text.replace(/\{.*$/, '').replace(/\s+cardinality\b.*$/, '').trim().replace(/^"|"$/g, ''),
      depth: parent ? parent.depth + 1 : 0,
      parent,
      group: parent ? group : undefined,
      abstract: /\{[^}]*\babstract\b/i.test(text),
      children: 0,
    }
    if (parent) parent.children++
    features.push(feature)
    stack.push({ indent, feature })
  }
  return { features, constraints }
}

/** Counts by position: `[a, b, c]` for the values 0, 1 and 2 (a gap is a 0). */
const tally = (values) => {
  const out = []
  for (const v of values) out[v] = (out[v] ?? 0) + 1
  return Array.from(out, (n) => n ?? 0)
}

/** The names of the features by what `key` says of each: `{ 3: ['A', 'B'], ... }`. */
const membersBy = (features, key) => {
  const out = {}
  for (const f of features) {
    const k = key(f)
    if (k !== undefined) (out[k] ??= []).push(f.name)
  }
  return out
}

/** The feature tree as nested nodes `{ name, depth, group, abstract, size, children }` (`size`: the feature and everything under it), or null. */
export const featureTree = (uvl) => {
  const { features } = parseFeatures(uvl)
  const nodes = new Map(features.map((f) => [f, { name: f.name, depth: f.depth, group: f.group, abstract: f.abstract, size: 1, children: [] }]))
  let root = null
  for (const f of features) {
    const node = nodes.get(f)
    if (f.parent) nodes.get(f.parent).children.push(node)
    else root ??= node
  }
  const total = (node) => { node.size = 1 + node.children.reduce((n, c) => n + total(c), 0); return node.size }
  if (root) total(root)
  return root
}

export const modelStats = (uvl) => {
  const { features, constraints } = parseFeatures(uvl)
  const inner = features.filter((f) => f.children > 0)
  const groups = { mandatory: 0, optional: 0, or: 0, alternative: 0, cardinality: 0 }
  for (const f of features) if (f.group) groups[f.group]++
  return {
    features: features.length,
    abstract: features.filter((f) => f.abstract).length,
    constraints,
    leaves: features.length - inner.length,
    depthProfile: tally(features.map((f) => f.depth)),
    childrenHistogram: tally(features.map((f) => f.children)),
    groups,
    // who is in each part of each count, for going from a bar to its features
    members: {
      depth: membersBy(features, (f) => f.depth),
      children: membersBy(features, (f) => f.children),
      group: membersBy(features, (f) => f.group),
    },
    maxChildren: Math.max(0, ...features.map((f) => f.children)),
    averageChildren: inner.length ? inner.reduce((n, f) => n + f.children, 0) / inner.length : 0,
  }
}

/** `values` (each from 0 to 1) counted into `bins` equal parts; 1 belongs to the last. */
export const histogram = (values, bins = 10) => {
  const out = Array(bins).fill(0)
  for (const v of values) if (Number.isFinite(v)) out[Math.min(bins - 1, Math.max(0, Math.floor(v * bins)))]++
  return out
}

/** A top for an axis that is a round number: 7 → 8, 130 → 150, 0 → 1. */
export const niceMax = (max) => {
  if (!(max > 0)) return 1
  const power = 10 ** Math.floor(Math.log10(max))
  const unit = max / power
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power
}

/**
 * Fits boxes in a rectangle with the areas in proportion to their values (squarified: boxes as square as it can). `items` are `{ value, ... }`;
 * what comes back is `{ item, x, y, w, h }` for each, the biggest first.
 */
export const squarify = (items, rect) => {
  const live = items.filter((i) => i.value > 0)
  const total = live.reduce((n, i) => n + i.value, 0)
  if (!total) return []
  const scale = (rect.w * rect.h) / total
  const nodes = live.map((item) => ({ item, area: item.value * scale })).sort((a, b) => b.area - a.area)
  const out = []
  let { x, y, w, h } = rect
  let row = []
  const sum = (r) => r.reduce((n, d) => n + d.area, 0)
  const worst = (r, side) => {
    const s = sum(r)
    const areas = r.map((d) => d.area)
    return Math.max((side * side * Math.max(...areas)) / (s * s), (s * s) / (side * side * Math.min(...areas)))
  }
  const place = (r) => {
    const s = sum(r)
    if (w >= h) {
      const strip = s / h
      let at = y
      for (const d of r) { const dh = d.area / strip; out.push({ item: d.item, x, y: at, w: strip, h: dh }); at += dh }
      x += strip; w -= strip
    } else {
      const strip = s / w
      let at = x
      for (const d of r) { const dw = d.area / strip; out.push({ item: d.item, x: at, y, w: dw, h: strip }); at += dw }
      y += strip; h -= strip
    }
  }
  for (const n of nodes) {
    const next = [...row, n]
    if (!row.length || worst(next, Math.min(w, h)) <= worst(row, Math.min(w, h))) row = next
    else { place(row); row = [n] }
  }
  if (row.length) place(row)
  return out
}

/** How many cross-tree constraints name each feature: the ones a change to the model is most likely to touch. `{ name: count }`, most first. */
export const constraintMentions = (uvl) => {
  const { features } = parseFeatures(uvl)
  const names = new Set(features.map((f) => f.name))
  const counts = {}
  let inConstraints = false
  for (const raw of (uvl ?? '').replace(/\t/g, '    ').split('\n')) {
    const text = raw.trim()
    if (/^constraints$/.test(text)) { inConstraints = true; continue }
    if (/^features$/.test(text)) { inConstraints = false; continue }
    if (!inConstraints || !text || text.startsWith('//')) continue
    const seen = new Set()
    for (const token of text.match(/"[^"]+"|[A-Za-z_][\w.-]*/g) ?? []) {
      const name = token.replace(/^"|"$/g, '')
      if (names.has(name)) seen.add(name)
    }
    for (const name of seen) counts[name] = (counts[name] ?? 0) + 1
  }
  return Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])))
}

const ROLE_KEYS = [['core', 'coreFeatures'], ['leaf', 'leafFeatures'], ['dead', 'deadFeatures'], ['falseOptional', 'falseOptionalFeatures'], ['variant', 'variantFeatures'], ['unique', 'uniqueFeatures']]

/** What is known of each feature, from the model and from the analysis: `{ name: { group, depth, roles, probability } }`. */
export const featureIndex = (uvl, results = {}, extra = {}) => {
  const { features } = parseFeatures(uvl)
  const out = {}
  const probabilities = results.featureInclusionProb ?? {}
  const roles = (name) => ROLE_KEYS.filter(([, key]) => (results[key] ?? []).includes(name)).map(([role]) => role)
  const { owners = {}, usage = { products: 0, features: {} } } = extra
  for (const f of features) {
    out[f.name] = {
      group: f.group,
      depth: f.depth,
      roles: roles(f.name),
      probability: probabilities[f.name] ?? null,
      owner: owners[f.name] ?? null,
      // how many of the line's products choose it (null when the line has no products)
      used: usage.products && Object.keys(usage.features ?? {}).length ? usage.features[f.name] ?? 0 : null,
    }
  }
  return out
}

/** The short name of a module from where it lives: `gitlab:registry/modules/map-viewer` → `map-viewer`. */
export const ownerName = (owner) => (owner ? String(owner).split(/[/:]/).filter(Boolean).at(-1) : '')

/**
 * The cross-tree constraints as a graph: a node for each feature a constraint names, a link for each two features named by the same constraint
 * (its weight: how many constraints name both), and what each constraint says. `{ nodes: [{ name, degree }], links: [{ a, b, weight, texts }] }`.
 */
export const constraintGraph = (uvl) => {
  const { features } = parseFeatures(uvl)
  const names = new Set(features.map((f) => f.name))
  const degree = {}
  const links = new Map()
  let inConstraints = false
  for (const raw of (uvl ?? '').replace(/\t/g, '    ').split('\n')) {
    const text = raw.trim()
    if (/^constraints$/.test(text)) { inConstraints = true; continue }
    if (/^features$/.test(text)) { inConstraints = false; continue }
    if (!inConstraints || !text || text.startsWith('//')) continue
    const named = [...new Set((text.match(/"[^"]+"|[A-Za-z_][\w.-]*/g) ?? []).map((t) => t.replace(/^"|"$/g, '')).filter((n) => names.has(n)))]
    for (const n of named) degree[n] = (degree[n] ?? 0) + 1
    for (let i = 0; i < named.length; i++) {
      for (let j = i + 1; j < named.length; j++) {
        const [a, b] = [named[i], named[j]].sort()
        const key = `${a}\u0000${b}`
        const link = links.get(key) ?? { a, b, weight: 0, texts: [] }
        link.weight++
        link.texts.push(text)
        links.set(key, link)
      }
    }
  }
  return { nodes: Object.entries(degree).map(([name, d]) => ({ name, degree: d })).sort((x, y) => y.degree - x.degree || x.name.localeCompare(y.name)), links: [...links.values()] }
}

/**
 * How much two features go together in a set of configurations: the correlation (phi) of "has a" and "has b", from -1 (never together) to 1 (always
 * together). `configurations` is a list of sets of selected feature names. Features chosen always or never say nothing and are left out.
 */
export const coSelection = (configurations, { limit = 18 } = {}) => {
  const sets = configurations.map((c) => new Set(Array.isArray(c) ? c : Object.keys(c)))
  const n = sets.length
  if (n < 2) return { features: [], cells: [] }
  const count = {}
  for (const s of sets) for (const f of s) count[f] = (count[f] ?? 0) + 1
  // the features that vary most (closest to being in half of them) tell the most
  const features = Object.keys(count).filter((f) => count[f] > 0 && count[f] < n).sort((a, b) => Math.abs(count[a] / n - 0.5) - Math.abs(count[b] / n - 0.5) || a.localeCompare(b)).slice(0, limit)
  const cells = features.map((a) => features.map((b) => {
    let both = 0
    for (const s of sets) if (s.has(a) && s.has(b)) both++
    const pa = count[a] / n, pb = count[b] / n, pab = both / n
    const denom = Math.sqrt(pa * (1 - pa) * pb * (1 - pb))
    return { a, b, both, phi: denom ? (pab - pa * pb) / denom : 0 }
  }))
  return { features, cells }
}
