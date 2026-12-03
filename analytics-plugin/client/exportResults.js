// The results of an analysis as files a person can keep: one row per feature (CSV), or everything the analysis said (JSON).

const FLAGS = [
  ['core', 'coreFeatures'],
  ['leaf', 'leafFeatures'],
  ['dead', 'deadFeatures'],
  ['falseOptional', 'falseOptionalFeatures'],
  ['variant', 'variantFeatures'],
  ['unique', 'uniqueFeatures'],
]

/** One row per feature that any list or the inclusion probabilities mention, with what the analysis found of it. */
export const featureRows = (results = {}) => {
  const names = new Set()
  for (const [, key] of FLAGS) for (const name of results[key] ?? []) names.add(name)
  const probabilities = results.featureInclusionProb ?? {}
  for (const name of Object.keys(probabilities)) names.add(name)
  return [...names].sort((a, b) => a.localeCompare(b)).map((feature) => ({
    feature,
    ...Object.fromEntries(FLAGS.map(([flag, key]) => [flag, (results[key] ?? []).includes(feature)])),
    inclusionProbability: probabilities[feature] ?? null,
  }))
}

const cell = (value) => {
  if (value === null || value === undefined) return ''
  const text = String(value)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export const toCsv = (results) => {
  const rows = featureRows(results)
  const head = ['feature', ...FLAGS.map(([flag]) => flag), 'inclusionProbability']
  return [head, ...rows.map((row) => head.map((column) => cell(row[column])))].map((line) => line.join(',')).join('\n') + '\n'
}

/** Everything the analysis said, without the configurations (there can be a great many) unless asked for. */
export const toJson = (results = {}, { configurations = false } = {}) => {
  const { configurations: all, ...rest } = results
  return JSON.stringify(configurations ? results : rest, null, 2) + '\n'
}

/** Gives the browser a file to save. */
export const download = (name, text, type) => {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type }))
  link.download = name
  link.click()
  URL.revokeObjectURL(link.href)
}
