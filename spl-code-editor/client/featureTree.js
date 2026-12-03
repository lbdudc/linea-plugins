const strip = (text) => String(text ?? '').replace(/\/\/.*$/gm, '')
const unquote = (token) => (token?.startsWith('"') ? token.slice(1, -1) : token)
const GROUP_KINDS = new Set(['mandatory', 'optional', 'alternative', 'or'])
const PRECEDENCE = { '<=>': 1, '=>': 2, '|': 3, '&': 4 }

export const readTree = (text) => {
  const tokens = strip(text).match(/"[^"]*"|<=>|=>|\.\.|\d+|[{}()[\]|&!*]|[^\s{}()[\]|&!*"=<>]+/g) ?? []
  let i = 0
  const byName = new Map()
  const feature = (parent, group) => {
    const abstract = tokens[i] === 'abstract'
    if (abstract) i++
    if (tokens[i] !== 'feature') throw new Error(`feature expected at token ${i}`)
    i++
    const node = { name: unquote(tokens[i++]), abstract, parent, group, groups: [] }
    byName.set(node.name, node)
    if (tokens[i] === '{') {
      i++
      while (tokens[i] && tokens[i] !== '}') {
        const g = { kind: null, min: null, max: null, unbounded: false, features: [] }
        if (GROUP_KINDS.has(tokens[i])) g.kind = tokens[i++]
        else if (tokens[i] === '[') {
          i++
          g.min = Number(tokens[i++])
          if (tokens[i] === '..') {
            i++
            if (tokens[i] === '*') { g.unbounded = true; i++ } else g.max = Number(tokens[i++])
          } else g.max = g.min
          i++
        } else throw new Error(`group expected at token ${i}`)
        if (tokens[i] !== '{') throw new Error(`{ expected at token ${i}`)
        i++
        while (tokens[i] && tokens[i] !== '}') g.features.push(feature(node, g))
        i++
        node.groups.push(g)
      }
      i++
    }
    return node
  }
  try {
    let name = null
    if (tokens[0] === 'featuremodel') { name = unquote(tokens[1]); i = 2 }
    while (tokens[i] && tokens[i] !== 'feature' && tokens[i] !== 'abstract') i++
    if (!tokens[i]) return null
    const root = feature(null, null)
    const constraints = []
    if (tokens[i] === 'constraints' && tokens[i + 1] === '{') {
      i += 2
      const end = tokens.indexOf('}', i)
      const list = tokens.slice(i, end < 0 ? tokens.length : end)
      constraints.push(...splitConstraints(list).map(parseFormula).filter(Boolean))
    }
    return { name, root, byName, constraints }
  } catch {
    return null
  }
}

const isName = (t) => t !== undefined && !['(', ')', '!', '&', '|', '=>', '<=>'].includes(t)

const splitConstraints = (tokens) => {
  const out = []
  let current = []
  let depth = 0
  for (const t of tokens) {
    const last = current[current.length - 1]
    if (depth === 0 && current.length && (isName(last) || last === ')') && (isName(t) || t === '(' || t === '!')) {
      out.push(current)
      current = []
    }
    if (t === '(') depth++
    if (t === ')') depth--
    current.push(t)
  }
  if (current.length) out.push(current)
  return out
}

const parseFormula = (tokens) => {
  let at = 0
  const operand = () => {
    let negated = false
    while (tokens[at] === '!') { negated = !negated; at++ }
    let base
    if (tokens[at] === '(') { at++; base = chain(1); at++ } else base = { feature: unquote(tokens[at++]) }
    return negated ? { not: base } : base
  }
  const chain = (least) => {
    let left = operand()
    while (tokens[at] in PRECEDENCE && PRECEDENCE[tokens[at]] >= least) {
      const operator = tokens[at++]
      left = { operator, left, right: chain(PRECEDENCE[operator] + 1) }
    }
    return left
  }
  try { return chain(1) } catch { return null }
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
    for (const formula of tree.constraints) { try { needs(formula, selected, add) } catch { /* a constraint on a feature that is not there */ } }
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

export const brokenConstraints = (tree, selected) => (tree?.constraints ?? []).filter((formula) => { try { return !holds(formula, selected) } catch { return false } })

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
