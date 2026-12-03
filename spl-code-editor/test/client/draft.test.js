import { describe, it, expect } from 'vitest'
import { configKey, sameEdits, sameSet, sameText } from '../../client/draft.js'

describe('the configuration being edited before it is saved', () => {
  it('does not take a change of line endings for an edit', () => {
    expect(sameText('a\r\nb\r\n', 'a\nb\n')).toBe(true)
    expect(sameText('a\nb', 'a\nc')).toBe(false)
  })

  it('compares the features ticked whatever their order', () => {
    expect(sameSet(new Set(['A', 'B']), new Set(['B', 'A']))).toBe(true)
    expect(sameSet(new Set(['A']), new Set(['A', 'B']))).toBe(false)
  })

  it('compares the models against the smallest ones when one side has not touched them', () => {
    const seed = { basic: 'basic m\n', gui: 'gui g\n' }
    expect(sameEdits({ basic: 'basic m\r\n' }, {}, seed)).toBe(true)
    expect(sameEdits({ basic: 'basic other\n' }, {}, seed)).toBe(false)
  })

  it('gives the same key to the same configuration, and another to any change', () => {
    const base = { features: ['B', 'A'], models: { gui: 'g\r\n' }, data: '{}', useTransformation: true, ref: 'main' }
    expect(configKey(base)).toBe(configKey({ ...base, features: ['A', 'B'], models: { gui: 'g\n' } }))
    expect(configKey(base)).not.toBe(configKey({ ...base, data: '{"a":1}' }))
    expect(configKey(base)).not.toBe(configKey({ ...base, useTransformation: false }))
  })
})
