const escape = (text) => String(text).replace(/[-/|\\{}()[\]^$+*?.]/g, '\\$&')

const markerPattern = (start, end) => new RegExp(
  `(([ \\r\\t])+|\\n|^)${escape(start)}([^=])(([^${escape(end[0])}]|\\\\${escape(end[0])})+?)${escape(end)}\\n|${escape(start)}(([^]|\\\\${escape(end[0])})+?)${escape(end)}`,
  'g',
)

const normalize = (text) => String(text ?? '').replace(/^﻿/, '').replace(/\r\n/g, '\n')

export const spliceWithOrigins = ({ main, fragments, start = '/*→', end = '←*/' }) => {
  const source = normalize(main.text)
  const parts = fragments.map((fragment) => ({ ...fragment, text: normalize(fragment.text) }))
  const nameOf = (marker) => marker.substring(marker.indexOf(start) + start.length, marker.indexOf(end)).trim()
  const regular = markerPattern(start, end)
  const segments = []
  const pieces = []
  let code = ''
  const push = (text, origin, sourceText, sourceOffset) => {
    if (!text) return
    pieces.push({ from: origin.from, path: origin.path, start: code.length, end: code.length + text.length, line: sourceText.slice(0, sourceOffset).split('\n').length })
    const last = segments[segments.length - 1]
    if (last && last.from === origin.from && last.path === origin.path) last.end += text.length
    else segments.push({ from: origin.from, path: origin.path, kind: origin.kind, start: code.length, end: code.length + text.length })
    code += text
  }
  let cursor = 0
  let match
  while ((match = regular.exec(source)) !== null) {
    push(`${source.slice(cursor, match.index)}\n`, { ...main, kind: 'main' }, source, cursor)
    const insertion = nameOf(match[0])
    for (const fragment of parts) {
      const inFragment = markerPattern(start, end)
      let isFirst = true
      let open = 0
      let length = 0
      let found
      while ((found = inFragment.exec(fragment.text)) !== null) {
        if (nameOf(found[0]) === insertion) {
          if (isFirst) {
            isFirst = false
            open = found.index
            length = found[0].length
            continue
          }
          push(`${fragment.text.slice(open + length, found.index)}\n`, { ...fragment, kind: 'fragment' }, fragment.text, open + length)
        } else {
          isFirst = true
        }
      }
    }
    cursor = match.index + match[0].length
    regular.lastIndex = cursor
  }
  push(source.slice(cursor), { ...main, kind: 'main' }, source, cursor)
  return { text: code, segments, pieces }
}

export const lineMap = (text, pieces) => {
  const map = [null]
  let line = 1
  let at = 0
  for (const piece of pieces) {
    while (at < piece.start) { if (text[at] === '\n') line++; at++ }
    let inside = 0
    for (let i = piece.start; i < piece.end; i++) {
      if (map[line] === undefined || map[line] === null) map[line] = { from: piece.from, path: piece.path, line: piece.line + inside }
      if (text[i] === '\n') { line++; inside++ }
    }
    at = piece.end
  }
  return map
}

export const originsOf = (composition, start, end) => {
  if (!composition?.main) return null
  const { text, segments } = spliceWithOrigins({ main: composition.main, fragments: composition.fragments ?? [], start, end })
  if (composition.spliced !== undefined && text !== composition.spliced) return null
  return segments
}

const lineAt = (text, offset) => {
  let line = 1
  for (let i = 0; i < offset && i < text.length; i += 1) if (text[i] === '\n') line += 1
  return line
}

export const lineRanges = (text, segments) => segments
  .map((segment) => {
    const trimmed = text.slice(segment.start, segment.end).replace(/\n+$/, '')
    if (!trimmed.trim()) return null
    return { ...segment, startLine: lineAt(text, segment.start), endLine: lineAt(text, segment.start + trimmed.length) }
  })
  .filter(Boolean)
