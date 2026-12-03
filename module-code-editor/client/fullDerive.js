export const COPIED = /\.(png|jpe?g|gif|ico|webp|bmp|svgz|woff2?|ttf|otf|eot|pdf|zip|gz|jar|war|class|exe|dll|so|mp3|mp4|wav|ogg|webm|mov)$/i

export const isTemplate = (text, delimiters) => typeof text === 'string' && text.includes(delimiters[0])

export const deriveAll = async ({ paths: all, read, delimitersOf, targetOf, run, base = {}, onProgress = () => {}, stopped = () => false, readers = 6 }) => {
  const paths = all.filter((path) => !COPIED.test(path))
  const texts = new Map()
  let next = 0
  let readCount = 0
  const reader = async () => {
    while (next < paths.length && !stopped()) {
      const path = paths[next++]
      let text = null
      try { text = await read(path) } catch { text = null }
      texts.set(path, text)
      readCount++
      onProgress({ phase: 'read', done: readCount, total: paths.length })
    }
  }
  await Promise.all(Array.from({ length: Math.min(readers, paths.length) }, reader))
  if (stopped()) return { cancelled: true }
  const templates = paths.filter((path) => isTemplate(texts.get(path), delimitersOf(path)))
  let files = all.length - templates.length
  const errors = []
  for (let i = 0; i < templates.length; i++) {
    if (stopped()) return { cancelled: true }
    const path = templates[i]
    const target = targetOf(path)
    const slash = target.lastIndexOf('/')
    let result
    try {
      result = await run({ ...base, text: texts.get(path), fileName: target.slice(slash + 1), basePath: slash < 0 ? '' : target.slice(0, slash), delimiters: delimitersOf(path), debug: false })
    } catch (error) {
      result = { ok: false, error: { phase: 'run', message: String(error?.message ?? error) } }
    }
    if (result?.ok) files += (result.outputs ?? []).filter((o) => !o.empty).length
    else errors.push({ path, phase: result?.error?.phase ?? 'run', message: result?.error?.message ?? '', hint: result?.error?.hint ?? '', line: result?.error?.line ?? null })
    onProgress({ phase: 'run', done: i + 1, total: templates.length })
  }
  return { ok: errors.length === 0, files, errors, templates: templates.length }
}
