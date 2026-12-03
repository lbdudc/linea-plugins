import { test, expect } from 'vitest'
import { changedModels, editableMetamodels, errorCount, modelFile, offsetOf, otherProblems, parseEdits, problemsOf, withModels } from '../../client/models.js'

const DATAMODEL = { name: 'datamodel', extension: 'datamodel' }
const BASIC = { name: 'basic', extension: 'basic' }

test('the feature selection is not edited as a model: the features of the scenario make it', () => {
  expect(editableMetamodels([BASIC, { name: 'featureselection', extension: 'featureselection' }, DATAMODEL]).map((m) => m.name)).toEqual(['basic', 'datamodel'])
  expect(modelFile(DATAMODEL)).toBe('.linea/models/datamodel.datamodel')
})

test('the problems bango finds in a model, with their line and column', () => {
  const diagnostics = [
    { severity: 'error', package: 'product', file: '.linea/models/datamodel.datamodel', message: '3:16 unexpected character' },
    { severity: 'warning', package: 'product', file: '.linea/models/datamodel.datamodel', message: 'no position here' },
    { severity: 'error', package: 'product', file: '.linea/models/basic.basic', message: '1:1 Expecting ID' },
    { severity: 'error', package: 'product', message: 'the whole does not build' },
  ]
  expect(problemsOf(diagnostics, DATAMODEL)).toEqual([
    { severity: 'error', line: 3, column: 16, message: 'unexpected character' },
    { severity: 'warning', line: null, column: null, message: 'no position here' },
  ])
  expect(errorCount(diagnostics, DATAMODEL)).toBe(1)
  expect(errorCount(diagnostics, BASIC)).toBe(1)
  expect(otherProblems(diagnostics, [DATAMODEL, BASIC])).toEqual([{ severity: 'error', line: null, column: null, message: 'the whole does not build', file: null }])
})

test('only the models changed from the smallest valid one are sent, and never the selection', () => {
  const seed = { basic: 'basic x\n', datamodel: 'datamodel\n' }
  expect(changedModels(seed, { basic: 'basic x\n', datamodel: 'datamodel shop\n', featureselection: 'selection of X {}' })).toEqual({ datamodel: 'datamodel shop\n' })
  expect(changedModels(seed, {})).toEqual({})
})

test('what the browser kept is read with care', () => {
  expect(parseEdits('{"datamodel":"x","bad":3}')).toEqual({ datamodel: 'x' })
  expect(parseEdits('[1]')).toEqual({})
  expect(parseEdits('{')).toEqual({})
  expect(parseEdits(null)).toEqual({})
})

test('a line and column of a model are a place in its text', () => {
  const text = 'ab\ncdef\ng'
  expect(offsetOf(text, 1, 1)).toBe(0)
  expect(offsetOf(text, 2, 3)).toBe(5)
  expect(offsetOf(text, 3, 9)).toBe(9)
  expect(offsetOf(text, 99, 1)).toBe(8)
})

test('the templates see the models merged when bango finds them valid', () => {
  const check = { ok: true, spec: { features: ['A'], data: { datamodel: {} } }, modelsByMetamodel: { datamodel: {} } }
  expect(withModels({ basicData: { name: 'demo' } }, check)).toEqual({ basicData: { name: 'demo' }, models: check.spec, modelsByMetamodel: check.modelsByMetamodel })
  expect(withModels({ basicData: {} }, { ok: false, spec: null })).toEqual({ basicData: {} })
  expect(withModels(undefined, null)).toBeUndefined()
})

test('the browser derives from the spec LINEA completes, as LINEA does', () => {
  const trialSpec = { basicData: { name: 'demo', version: '1.0.0' }, dataModel: { cells: [] }, statics: [], features: ['A'], models: { features: ['A'] }, modelsByMetamodel: {} }
  const check = { ok: true, spec: { features: ['A'] }, modelsByMetamodel: {}, trialSpec }
  expect(withModels({ basicData: { name: 'demo' } }, check)).toEqual(trialSpec)
  expect(withModels({ basicData: { name: 'demo' }, data: { x: 1 } }, check).data).toEqual({ x: 1 })
})

test('a scenario that is not valid still derives in the browser from the spec LINEA completes, without the models', () => {
  const trialSpec = { basicData: { name: 'demo', version: '1.0.0' }, dataModel: { cells: [] }, statics: [], features: ['A'] }
  expect(withModels({ basicData: { name: 'demo' } }, { ok: false, spec: null, trialSpec })).toEqual(trialSpec)
})
