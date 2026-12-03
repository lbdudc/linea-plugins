const normal = (text) => String(text ?? '').replace(/\r\n/g, '\n')

export const sameText = (a, b) => normal(a) === normal(b)

export const sameSet = (a, b) => a.size === b.size && [...a].every((name) => b.has(name))

export const sameEdits = (a = {}, b = {}, seed = {}) => {
  const names = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...names].every((name) => sameText(a[name] ?? seed[name] ?? '', b[name] ?? seed[name] ?? ''))
}

export const configKey = ({ features = [], models = {}, data = '', useTransformation = true, ref = '', files = '' } = {}) => JSON.stringify([
  [...features].sort(),
  Object.entries(models).sort(([a], [b]) => a.localeCompare(b)).map(([name, text]) => [name, normal(text)]),
  normal(data),
  Boolean(useTransformation),
  ref,
  files,
])
