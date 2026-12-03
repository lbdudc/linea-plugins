const MAIN = '.cipmain.'
const FRAGMENT = '.cip.'

export const cipKindOf = (path) => {
  const name = path.slice(path.lastIndexOf('/') + 1)
  if (name.includes(MAIN)) return 'main'
  if (name.includes(FRAGMENT)) return 'fragment'
  return null
}

export const targetOf = (path) => path.replace(MAIN, '.').replace(FRAGMENT, '.')

export const fragmentPathOf = (main) => main.replace(MAIN, FRAGMENT)

export const shortName = (location) => String(location).split(/[/:]/).filter(Boolean).pop() ?? String(location)

export const blockOf = (name, { start, end }) => `${start} ${name} ${end}\n\n${start} ${name} ${end}\n`

export const withBlock = (text, name, delimiters) => {
  const block = blockOf(name, delimiters)
  if (!text) return block
  return `${text}${text.endsWith('\n') ? '' : '\n'}${block}`
}

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const markerPattern = ({ start, end }) => new RegExp(`${escaped(start)}[\\s\\S]*?${escaped(end)}`, 'g')

export const markerName = (marker, { start, end }) => marker.slice(start.length, marker.length - end.length).trim()

export const blocksOf = (text, name, delimiters) => {
  const offsets = [...String(text ?? '').matchAll(markerPattern(delimiters))].filter((match) => markerName(match[0], delimiters) === name)
  const blocks = []
  for (let i = 0; i + 1 < offsets.length; i += 2) {
    blocks.push(text.slice(offsets[i].index + offsets[i][0].length, offsets[i + 1].index).replace(/^[^\S\n]*\n/, '').replace(/\n[^\S\n]*$/, ''))
  }
  return blocks
}

export const ANNOTATION = /\/\*%[\s\S]*?%\*\/|<!--%[\s\S]*?%-->/g

export const compositionsOf = (compositions, location) => compositions.filter((c) => c.main?.from === location || c.fragments.some((f) => f.from === location))

export const problemsOf = (composition, location) => {
  const own = composition.fragments.filter((f) => f.from === location)
  return {
    noMain: !composition.main,
    unfilled: composition.unfilled ?? [],
    orphans: (composition.orphans ?? []).filter((o) => o.from === location),
    unclosed: own.flatMap((f) => f.unclosed ?? []),
  }
}

export const hasProblems = (composition, location) => {
  const { noMain, unfilled, orphans, unclosed } = problemsOf(composition, location)
  return noMain || unfilled.length > 0 || orphans.length > 0 || unclosed.length > 0
}

export const fillable = (composition) => (composition.main ? composition.points.filter((p) => p.providers.length === 0 && !p.elsewhere?.length) : [])

export const compositionOf = (compositions, location, path) => {
  if (!path || !cipKindOf(path)) return null
  const own = compositions.find((c) => c.main?.from === location && c.main.path === path)
    ?? compositions.find((c) => c.fragments.some((f) => f.from === location && f.path === path))
  return own ?? compositions.find((c) => c.target === targetOf(path)) ?? null
}

export const membersOf = (composition, location) => {
  if (!composition) return []
  const main = composition.main ? [{ kind: 'main', from: composition.main.from, path: composition.main.path, text: composition.main.text, own: composition.main.from === location, outside: Boolean(composition.main.outside) }] : []
  const fragments = composition.fragments.map((f) => ({ kind: 'fragment', from: f.from, path: f.path, text: f.text, own: f.from === location, outside: Boolean(f.outside) }))
  return [...main, ...fragments]
}

export const memberKey = (member) => `${member.from}|${member.path}`

export const TIP_NAME = /^[A-Za-z_$][\w$-]*$/

const splitLines = (text) => ({ eol: text.includes('\r\n') ? '\r\n' : '\n', lines: text.split(/\r?\n/) })

export const tipNamesIn = (text, delimiters) => [...new Set([...String(text ?? '').matchAll(markerPattern(delimiters))].map((m) => markerName(m[0], delimiters)))]

export const nextTipName = (location, taken) => {
  const words = shortName(location).replace(/-component$/, '').split(/[^A-Za-z0-9]+/).filter(Boolean)
  const base = `tip_${words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('')}`
  const used = new Set(taken)
  let n = 1
  while (used.has(`${base}_${n}`)) n++
  return `${base}_${n}`
}

export const insertTip = (text, { line, name, delimiters }) => {
  const { eol, lines } = splitLines(text)
  const indent = /^\s*/.exec(lines[line - 1] ?? '')[0]
  lines.splice(line - 1, 0, `${indent}${delimiters.start} ${name} ${delimiters.end}`)
  return lines.join(eol)
}

export const wrapTip = (text, { startLine, endLine, name, delimiters }) => {
  const { eol, lines } = splitLines(text)
  if (endLine === lines.length && endLine > startLine && lines[endLine - 1] === '') endLine--
  const marker = `${delimiters.start} ${name} ${delimiters.end}`
  lines.splice(endLine, 0, marker)
  lines.splice(startLine - 1, 0, marker)
  return lines.join(eol)
}

export const tipAtLine = (text, line, delimiters) => {
  const { lines } = splitLines(text)
  const match = [...String(lines[line - 1] ?? '').matchAll(markerPattern(delimiters))][0]
  return match ? markerName(match[0], delimiters) : null
}

export const removeTip = (text, { line, delimiters, pair }) => {
  const { eol, lines } = splitLines(text)
  const name = tipAtLine(text, line, delimiters)
  if (!name) return null
  const strip = (index) => {
    const rest = lines[index].replace(markerPattern(delimiters), (m) => (markerName(m, delimiters) === name ? '' : m))
    lines[index] = rest.trim() === '' ? null : rest
  }
  if (pair) {
    const at = lines.map((l, i) => (tipAtLine(l, 1, delimiters) === name ? i : -1)).filter((i) => i >= 0)
    const index = at.indexOf(line - 1)
    const mate = index < 0 ? -1 : index % 2 === 0 ? at[index + 1] : at[index - 1]
    if (mate !== undefined && mate >= 0) strip(mate)
  }
  strip(line - 1)
  return { text: lines.filter((l) => l !== null).join(eol), name }
}
