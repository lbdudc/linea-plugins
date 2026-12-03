export const compareRuns = (before, after) => {
  if (!before) return after.files.map((path) => ({ path, status: 'same' }))
  const previous = new Set(before.files)
  const current = new Set(after.files)
  const rows = after.files.map((path) => {
    if (!previous.has(path)) return { path, status: 'added' }
    const was = before.contents?.[path]
    const now = after.contents?.[path]
    return { path, status: was !== undefined && now !== undefined && was !== now ? 'changed' : 'same' }
  })
  for (const path of before.files) if (!current.has(path)) rows.push({ path, status: 'removed' })
  return rows.sort((a, b) => a.path.localeCompare(b.path))
}

export const countByStatus = (rows) => {
  const counts = { added: 0, changed: 0, removed: 0, same: 0 }
  for (const { status } of rows) counts[status] += 1
  return counts
}

export const derivedOf = (path, files) => {
  if (!path.startsWith('code/')) return null
  const plain = path.slice('code/'.length).replace('.cipmain.', '.').replace('.cip.', '.')
  const slash = plain.lastIndexOf('/')
  const folder = plain.slice(0, slash + 1)
  const name = plain.slice(slash + 1)
  const candidates = [plain, `${folder}${name.replace(/^_/, '')}`]
  return candidates.find((candidate) => files.includes(candidate)) ?? null
}
