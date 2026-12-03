const PALETTE = ['#4f8cff', '#ff8a3d', '#22c55e', '#e5484d', '#a76bff', '#f5c518', '#14b8d4', '#ec4899', '#84cc16', '#6366f1', '#14b8a6', '#fb7185']

const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)))
export const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255] }
const toHex = (c) => `#${c.map((v) => clamp(v).toString(16).padStart(2, '0')).join('')}`

const hsl = (h, s, l) => {
  s /= 100; l /= 100
  const k = (n) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
  return toHex([f(0) * 255, f(8) * 255, f(4) * 255])
}
const GOLDEN = 137.508
const LIGHTNESS = [54, 44, 63]

export const colorMap = (names) => {
  const palette = PALETTE
  const map = {}
  let index = 0
  for (const name of names) {
    if (name in map) continue
    map[name] = index < palette.length ? palette[index] : hsl(((index - palette.length) * GOLDEN + 20) % 360, 68, LIGHTNESS[(index - palette.length) % LIGHTNESS.length])
    index++
  }
  return map
}

export const css = (hex, alpha = 1) => { const [r, g, b] = rgb(hex); return `rgb(${r} ${g} ${b} / ${alpha})` }

export const FALLBACK = '#4f8cff'
export const NEUTRAL = '#8b93a1'

export const regionChains = (regions, lineCount) => {
  const lines = Array.from({ length: lineCount + 1 }, () => [])
  for (const region of regions) for (let line = region.startLine; line <= Math.min(region.endLine, lineCount); line++) lines[line].push(region)
  for (let line = 1; line <= lineCount; line++) {
    const chain = lines[line]
    lines[line] = chain.filter((region) => !(region.endLine === line && chain.some((other) => other !== region && other.startLine === line && other.elseOf !== undefined)))
  }
  return lines
}

const layer = (value) => `linear-gradient(${value}, ${value})`

const tint = (colors, alpha) => (colors.length === 1 ? layer(css(colors[0], alpha)) : `linear-gradient(90deg, ${colors.map((c) => css(c, alpha)).join(', ')})`)
const stripe = (colors, x) => {
  const image = colors.length === 1 ? layer(css(colors[0])) : `linear-gradient(to bottom, ${colors.map((c, i) => `${css(c)} ${(i / colors.length) * 100}% ${((i + 1) / colors.length) * 100}%`).join(', ')})`
  return `${image} ${x}px 0 / 3px 100% no-repeat`
}

export const lookOf = (chain, marker, colors, strength = 1) => {
  const paint = (region) => (region.features.length ? region.features.map((name) => colors[name] ?? FALLBACK) : [NEUTRAL])
  const inner = chain[chain.length - 1]
  const innerColors = paint(inner)
  const layers = []
  if (inner.elseOf !== undefined) layers.push(`repeating-linear-gradient(135deg, transparent 0 5px, ${css(innerColors[0], Math.min(0.5, 0.2 * strength))} 5px 7px)`)
  layers.push(tint(innerColors, Math.min(0.6, (marker ? 0.3 : 0.14) * strength)))
  return { background: layers.join(', '), margin: chain.map((region, i) => stripe(paint(region), i * 5)).join(', ') }
}

export const decorationRuns = (regions, lineCount) => {
  const chains = regionChains(regions, lineCount)
  const runs = []
  for (let line = 1; line <= lineCount; line++) {
    const chain = chains[line]
    if (!chain.length) continue
    const marker = chain.some((r) => r.startLine === line || r.endLine === line)
    const key = `${marker ? 'm' : 'b'}:${chain.map((r) => `${r.elseOf !== undefined ? '!' : ''}${r.features.join('+')}`).join('>')}`
    const last = runs[runs.length - 1]
    if (last && last.key === key && last.to === line - 1) last.to = line
    else runs.push({ from: line, to: line, key, chain, marker })
  }
  return runs
}

const TOKENS = /\s*(\|\||&&|!|\(|\)|[A-Za-z_$][\w$]*)/y

export const evalExpression = (expression, enabled) => {
  const text = String(expression ?? '').trim()
  if (!text) return null
  const tokens = []
  TOKENS.lastIndex = 0
  while (TOKENS.lastIndex < text.length) {
    const match = TOKENS.exec(text)
    if (!match) return null
    tokens.push(match[1])
    if (/^\s*$/.test(text.slice(TOKENS.lastIndex))) break
  }
  let at = 0
  const or = () => {
    let value = and()
    while (tokens[at] === '||') { at++; const right = and(); value = value || right }
    return value
  }
  const and = () => {
    let value = not()
    while (tokens[at] === '&&') { at++; const right = not(); value = value && right }
    return value
  }
  const not = () => {
    if (tokens[at] === '!') { at++; return !not() }
    if (tokens[at] === '(') { at++; const value = or(); if (tokens[at++] !== ')') throw new Error('paren'); return value }
    const name = tokens[at++]
    if (!name || !/^[A-Za-z_$]/.test(name)) throw new Error('name')
    if (name === 'true') return true
    if (name === 'false') return false
    return enabled.has(name)
  }
  try {
    const value = or()
    return at === tokens.length ? value : null
  } catch {
    return null
  }
}

const valueOf = (region, enabled, known) => (region.condition !== undefined && known?.has(region.condition) ? known.get(region.condition) : evalExpression(region.expression, enabled))

const walk = (regions, enabled, closedBefore, mark, known) => {
  const stack = []
  for (const region of regions) {
    let previous = null
    while (stack.length && closedBefore(stack[stack.length - 1], region)) previous = stack.pop()
    const inside = stack.some((r) => r.off)
    const value = valueOf(region, enabled, known)
    let taken
    if (region.elseOf !== undefined) {
      const before = previous && previous.chain !== undefined ? previous.chain : null
      if (before === true) taken = false
      else if (region.plainElse) taken = before === null ? null : !before
      else taken = value === null ? null : (before === false || before === null) && value
    } else taken = value
    const prevChain = region.elseOf !== undefined && previous ? previous.chain : null
    const chain = region.elseOf === undefined ? value : (prevChain === true ? true : (taken === null || prevChain === null ? null : Boolean(taken)))
    const entry = { endLine: region.endLine, contentEnd: region.contentEnd, off: inside || taken === false, chain, taken }
    stack.push(entry)
    mark(region, entry)
  }
}

export const regionStates = (regions, enabled, known) => {
  const states = new Map()
  walk(regions.filter((r) => r.contentStart !== undefined), enabled,
    (top, region) => top.contentEnd <= region.markerStart,
    (region, entry) => states.set(region, entry.off ? false : entry.taken === null || entry.taken === undefined ? null : true), known)
  return states
}

export const inactiveSpans = (regions, enabled, known) => {
  const spans = []
  walk(regions.filter((r) => r.contentStart !== undefined), enabled,
    (top, region) => top.contentEnd <= region.markerStart,
    (region, entry) => { if (entry.off) spans.push({ from: region.contentStart, to: region.contentEnd }) }, known)
  return spans
}
