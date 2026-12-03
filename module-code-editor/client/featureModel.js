const PRECEDENCE = { '<=>': 1, '=>': 2, '|': 3, '&': 4 }

export const treeFrom = (model) => {
  if (!model?.root?.name) return null
  const byName = new Map()
  const node = (source, parent, within) => {
    const made = { name: source.name, abstract: Boolean(source.abstract), parent, group: within, groups: [] }
    byName.set(made.name, made)
    for (const g of source.groups ?? []) {
      const cardinality = g.kind === 'cardinality'
      const group = {
        kind: cardinality ? null : g.kind,
        min: cardinality ? (g.min ?? 0) : null,
        max: cardinality ? (g.max ?? null) : null,
        unbounded: cardinality && g.max === undefined,
        features: [],
      }
      group.features = (g.features ?? []).map((child) => node(child, made, group))
      made.groups.push(group)
    }
    return made
  }
  const root = node(model.root, null, null)
  return { name: model.name ?? null, root, byName, constraints: Array.isArray(model.constraints) ? model.constraints : [] }
}

export const holds = (formula, on) => {
  if (formula.feature !== undefined) return on.has(formula.feature)
  if (formula.not !== undefined) return !holds(formula.not, on)
  const l = holds(formula.left, on)
  const r = holds(formula.right, on)
  if (formula.operator === '&') return l && r
  if (formula.operator === '|') return l || r
  if (formula.operator === '=>') return !l || r
  return l === r
}

const needs = (formula, on, add) => {
  if (holds(formula, on) && formula.operator !== '=>' && formula.operator !== '&') return
  if (formula.feature !== undefined) add(formula.feature)
  else if (formula.operator === '&') { needs(formula.left, on, add); needs(formula.right, on, add) }
  else if (formula.operator === '=>') { if (holds(formula.left, on)) needs(formula.right, on, add) }
  else if (formula.operator === '<=>') {
    if (holds(formula.left, on)) needs(formula.right, on, add)
    if (holds(formula.right, on)) needs(formula.left, on, add)
  }
}

export const allFeatures = (tree) => {
  const out = []
  const walk = (f) => { out.push(f); f.groups.forEach((g) => g.features.forEach(walk)) }
  if (tree) walk(tree.root)
  return out
}

export const completeTree = (tree, chosen) => {
  const selected = new Set()
  if (!tree) return selected
  let changed = true
  const add = (name) => { if (name && tree.byName.has(name) && !selected.has(name)) { selected.add(name); changed = true } }
  add(tree.root.name)
  for (const name of chosen) add(name)
  while (changed) {
    changed = false
    for (const name of [...selected]) {
      const f = tree.byName.get(name)
      add(f.parent?.name)
      for (const g of f.groups) if (g.kind === 'mandatory') g.features.forEach((c) => add(c.name))
    }
    for (const formula of tree.constraints) {
      try { needs(formula, selected, add) } catch { continue }
    }
  }
  return selected
}

const range = (g) => {
  if (g.kind === 'alternative') return { min: 1, max: 1 }
  if (g.kind === 'or') return { min: 1, max: Infinity }
  if (g.kind === 'mandatory' || g.kind === 'optional') return null
  return { min: g.min ?? 0, max: g.unbounded ? Infinity : (g.max ?? g.min ?? Infinity) }
}

export const groupProblems = (tree, selected) => {
  const out = []
  for (const f of allFeatures(tree)) {
    if (!selected.has(f.name)) continue
    for (const g of f.groups) {
      const r = range(g)
      if (!r) continue
      const on = g.features.filter((c) => selected.has(c.name)).map((c) => c.name)
      if (on.length < r.min || on.length > r.max) out.push({ parent: f.name, group: g, options: g.features.map((c) => c.name), on, tooMany: on.length > r.max })
    }
  }
  return out
}

export const brokenConstraints = (tree, selected) => (tree?.constraints ?? []).filter((formula) => {
  try { return !holds(formula, selected) } catch { return false }
})

export const formulaText = (formula) => {
  if (formula.feature !== undefined) return formula.feature
  if (formula.not !== undefined) return `!${formula.not.feature !== undefined ? formula.not.feature : `(${formulaText(formula.not)})`}`
  const side = (f) => (f.operator && PRECEDENCE[f.operator] < PRECEDENCE[formula.operator] ? `(${formulaText(f)})` : formulaText(f))
  return `${side(formula.left)} ${formula.operator} ${side(formula.right)}`
}

export const visibleFor = (tree, matches) => {
  const out = new Set()
  for (const f of allFeatures(tree)) {
    if (!matches(f)) continue
    for (let x = f; x; x = x.parent) out.add(x.name)
  }
  return out
}

export const featuresUsedIn = (text) => [...new Set([...String(text ?? '').matchAll(/\bfeature\.([A-Za-z_][\w]*)/g)].map((m) => m[1]))]

export const neededNames = (tree, selected) => {
  const out = new Set()
  for (const p of groupProblems(tree, selected)) (p.tooMany ? p.on : p.options.filter((name) => !selected.has(name))).forEach((name) => out.add(name))
  return out
}

const needed = (g) => (g.kind === 'or' || g.kind === 'alternative' ? 1 : g.kind === null && g.min > 0 ? g.min : 0)

export const fillHidden = (tree, chosen, shown) => {
  const next = new Set(chosen)
  if (!tree) return next
  for (let round = 0; round < 100; round++) {
    const on = completeTree(tree, next)
    let added = false
    for (const name of on) {
      for (const g of tree.byName.get(name)?.groups ?? []) {
        const need = needed(g)
        if (!need || g.features.some((m) => shown.has(m.name))) continue
        let have = g.features.filter((m) => on.has(m.name)).length
        for (const m of g.features) {
          if (have >= need) break
          if (on.has(m.name)) continue
          next.add(m.name)
          have++
          added = true
        }
      }
    }
    if (!added) break
  }
  return next
}

export const dropHidden = (tree, chosen, name, shown) => {
  const next = new Set(chosen)
  const node = tree?.byName.get(name)
  if (!node) return next
  const walk = (n) => n.groups.forEach((g) => g.features.forEach((c) => { if (!shown.has(c.name)) next.delete(c.name); walk(c) }))
  walk(node)
  return next
}
