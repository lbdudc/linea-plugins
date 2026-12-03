import { describe, it, expect } from 'vitest'
import { changedFromSeed, editableMetamodels, errorsFor, featuresFrom, instancesFrom, readStored, writeStored } from '../../client/instances.js'

const METAMODELS = [{ name: 'basic', seed: 'basic x\n' }, { name: 'datamodel', seed: 'datamodel\n' }, { name: 'featureselection', seed: 'selection' }]

const memory = () => {
  const held = new Map()
  return { getItem: (key) => held.get(key) ?? null, setItem: (key, value) => held.set(key, value) }
}

describe('the instances of a module', () => {
  it('leaves the feature selection out: it is chosen with checkboxes', () => {
    expect(editableMetamodels(METAMODELS).map((m) => m.name)).toEqual(['basic', 'datamodel'])
  })

  it('starts each one from the smallest, or from what was left', () => {
    expect(instancesFrom(METAMODELS, { basic: 'edited', gone: 'old' })).toEqual({ basic: 'edited', datamodel: 'datamodel\n' })
  })

  it('tells which ones were edited', () => {
    expect(changedFromSeed(METAMODELS, { basic: 'edited', datamodel: 'datamodel\n' })).toEqual(['basic'])
  })

  it('remembers them per module', () => {
    const storage = memory()
    writeStored('7', { models: { basic: 'x' }, features: ['A'] }, storage)
    writeStored('9', { models: {}, features: [], alongside: ['gitlab:m/gui'] }, storage)

    expect(readStored('7', storage)).toEqual({ models: { basic: 'x' }, features: ['A'], alongside: [] })
    expect(readStored('9', storage).alongside).toEqual(['gitlab:m/gui'])
    expect(readStored('8', storage)).toEqual({})
  })

  it('goes on without a storage that fails or holds something else', () => {
    const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }

    expect(readStored('7', broken)).toEqual({})
    expect(writeStored('7', { models: {}, features: [] }, broken)).toBe(false)
    expect(readStored('7', { getItem: () => 'not json' })).toEqual({})
  })

  it('finds the errors of an instance among the diagnostics', () => {
    const diagnostics = [
      { severity: 'error', file: '.linea/models/basic.basic', message: 'bad' },
      { severity: 'warning', file: '.linea/models/basic.basic', message: 'meh' },
      { severity: 'error', message: 'elsewhere' },
    ]

    expect(errorsFor(diagnostics, 'basic').map((d) => d.message)).toEqual(['bad'])
    expect(errorsFor(diagnostics, 'datamodel')).toEqual([])
    expect(errorsFor(undefined, 'basic')).toEqual([])
  })
})

describe('the features chosen', () => {
  const features = [{ name: 'A' }, { name: 'B' }]

  it('are the ones of the smallest selection the first time', () => {
    expect(featuresFrom(features, ['A'], undefined)).toEqual(['A'])
  })

  it('are the ones left, without those that no longer exist', () => {
    expect(featuresFrom(features, ['A'], ['B', 'Gone'])).toEqual(['B'])
  })
})
