export const MODELS_DIR = '.linea/models/'
export const SELECTION = 'featureselection'

export const editableMetamodels = (metamodels = []) => metamodels.filter((m) => m.name !== SELECTION)

export const modelFile = (metamodel) => `${MODELS_DIR}${metamodel.name}.${metamodel.extension}`

const POSITION = /^(\d+):(\d+)\s+([\s\S]*)$/

export const problemOf = (diagnostic) => {
  const match = POSITION.exec(diagnostic.message ?? '')
  return {
    severity: diagnostic.severity === 'error' ? 'error' : 'warning',
    line: match ? Number(match[1]) : null,
    column: match ? Number(match[2]) : null,
    message: match ? match[3] : String(diagnostic.message ?? ''),
  }
}

export const problemsOf = (diagnostics = [], metamodel) => diagnostics.filter((d) => d.file === modelFile(metamodel)).map(problemOf)

export const otherProblems = (diagnostics = [], metamodels = []) => {
  const files = new Set(metamodels.map(modelFile))
  return diagnostics.filter((d) => !files.has(d.file)).map((d) => ({ ...problemOf(d), file: d.file ?? null }))
}

export const errorCount = (diagnostics = [], metamodel) => problemsOf(diagnostics, metamodel).filter((p) => p.severity === 'error').length

export const parseEdits = (raw) => {
  try {
    const value = JSON.parse(raw ?? '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter(([, text]) => typeof text === 'string'))
  } catch {
    return {}
  }
}

export const changedModels = (seed = {}, edits = {}) =>
  Object.fromEntries(Object.entries(edits).filter(([name, text]) => name !== SELECTION && typeof text === 'string' && seed[name] !== text))

export const offsetOf = (text, line, column = 1) => {
  const lines = String(text).split('\n')
  const row = Math.min(Math.max(1, line), lines.length)
  let offset = 0
  for (let i = 0; i < row - 1; i++) offset += lines[i].length + 1
  return offset + Math.min(Math.max(0, column - 1), lines[row - 1].length)
}

export const withModels = (spec, check) => {
  if (check?.trialSpec) return { ...check.trialSpec, ...(spec?.data === undefined ? {} : { data: spec.data }) }
  if (!check?.ok || !check.spec) return spec
  return { ...(spec ?? {}), models: check.spec, modelsByMetamodel: check.modelsByMetamodel ?? {} }
}
