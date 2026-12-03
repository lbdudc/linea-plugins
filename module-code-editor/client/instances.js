const SELECTION = 'featureselection'

const keyOf = (id) => `module-code-editor:instances:${id}`

export const readStored = (id, storage = globalThis.localStorage) => {
  try {
    const parsed = JSON.parse(storage.getItem(keyOf(id)) ?? 'null')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export const writeStored = (id, { models, features, alongside = [] }, storage = globalThis.localStorage) => {
  try {
    storage.setItem(keyOf(id), JSON.stringify({ models, features, alongside }))
  } catch {
    return false
  }
  return true
}

export const modelFile = (metamodel) => `.linea/models/${metamodel.name}.${metamodel.extension}`

export const editableMetamodels = (metamodels) => metamodels.filter((m) => m.name !== SELECTION)

export const instancesFrom = (metamodels, stored = {}) => Object.fromEntries(
  editableMetamodels(metamodels).map(({ name, seed }) => [name, typeof stored[name] === 'string' ? stored[name] : seed]),
)

export const featuresFrom = (features, selected, stored) => {
  const known = new Set(features.map((f) => f.name))
  return Array.isArray(stored) ? stored.filter((name) => known.has(name)) : selected
}

export const changedFromSeed = (metamodels, instances) => editableMetamodels(metamodels).filter(({ name, seed }) => instances[name] !== seed).map(({ name }) => name)

export const errorsFor = (diagnostics, name) => (diagnostics ?? []).filter((d) => d.severity === 'error' && String(d.file ?? '').includes(`/${name}.`))
