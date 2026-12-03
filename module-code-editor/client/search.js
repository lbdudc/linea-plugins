const BINARY = /\.(png|jpe?g|gif|ico|webp|bmp|tiff?|avif|woff2?|ttf|otf|eot|pdf|zip|gz|tgz|tar|rar|7z|jar|war|class|exe|dll|so|dylib|bin|mp[34]|wav|ogg|webm|mov|avi|psd|ai|sketch|xlsx?|docx?|pptx?)$/i

export const searchable = (path) => !BINARY.test(path)

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const patternOf = (query, { caseSensitive = false } = {}) => (query ? new RegExp(escape(query), caseSensitive ? 'g' : 'gi') : null)

export const findMatches = (text, query, { caseSensitive = false, limit = 200 } = {}) => {
  const pattern = patternOf(query, { caseSensitive })
  if (!pattern) return { matches: [], total: 0 }
  const matches = []
  let total = 0
  const lines = String(text ?? '').split(/\r?\n/)
  lines.forEach((line, i) => {
    for (const m of line.matchAll(pattern)) {
      total++
      if (matches.length < limit) matches.push({ line: i + 1, column: m.index + 1, length: m[0].length, text: line })
    }
  })
  return { matches, total }
}

export const replaceAllIn = (text, query, replacement, { caseSensitive = false } = {}) => {
  const pattern = patternOf(query, { caseSensitive })
  if (!pattern) return { text, count: 0 }
  let count = 0
  const next = String(text ?? '').replace(pattern, () => {
    count++
    return replacement
  })
  return { text: next, count }
}

export const previewOf = (match, room = 60) => {
  const { text, column, length } = match
  const at = column - 1
  const lead = text.slice(0, at).replace(/^\s+/, '')
  const cut = lead.length > room / 2 ? lead.length - Math.floor(room / 2) : 0
  return {
    before: (cut ? '…' : '') + lead.slice(cut),
    hit: text.slice(at, at + length),
    after: text.slice(at + length, at + length + room),
  }
}
