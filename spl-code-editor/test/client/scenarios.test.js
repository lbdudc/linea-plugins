import { describe as group, it, expect } from 'vitest'
import { canBack, canForward, describe, MAX_RECENT, read, record, remove, same, save, snapshot, step } from '../../client/scenarios.js'

const a = { features: ['B', 'A'], models: { gui: 'g\r\n' }, alongside: ['m2', 'm1'] }
const b = { features: ['A'], models: { gui: 'g\n' }, alongside: [] }

group('earlier scenarios of a module', () => {
  it('takes the same features, models and modules in another order or line ending for the same scenario', () => {
    expect(same(a, { features: ['A', 'B'], models: { gui: 'g\n' }, alongside: ['m1', 'm2'] })).toBe(true)
    expect(same(a, b)).toBe(false)
  })

  it('keeps the newest first and does not repeat the one being looked at', () => {
    let h = record({}, a)
    h = record(h, a)
    expect(h.recent).toHaveLength(1)
    h = record(h, b)
    expect(h.recent.map((s) => s.features.length)).toEqual([1, 2])
    expect(h.cursor).toBe(0)
  })

  it('walks back and forth, and drops what was ahead when a new scenario comes from an older one', () => {
    let h = record(record({}, a), b)
    expect(canBack(h)).toBe(true)
    expect(canForward(h)).toBe(false)
    h = { ...h, cursor: step(h, 1) }
    expect(canForward(h)).toBe(true)
    expect(step(h, 1)).toBe(1)
    h = record(h, { features: ['C'], models: {}, alongside: [] })
    expect(h.recent.map((s) => s.features)).toEqual([['C'], ['A', 'B']])
  })

  it('keeps no more than the last ones', () => {
    let h = {}
    for (let i = 0; i < MAX_RECENT + 5; i += 1) h = record(h, { features: [`F${i}`], models: {}, alongside: [] })
    expect(h.recent).toHaveLength(MAX_RECENT)
  })

  it('names scenarios, replacing one with the same name, and removes them', () => {
    let saved = save([], '  demo ', a)
    saved = save(saved, 'demo', b)
    expect(saved).toHaveLength(1)
    expect(saved[0].snap).toEqual(snapshot(b))
    expect(save(saved, '   ', a)).toBe(saved)
    expect(remove(saved, 'demo')).toEqual([])
  })

  it('reads what was kept safely', () => {
    expect(read('not json')).toEqual({ recent: [], cursor: 0, saved: [] })
    const kept = read(JSON.stringify({ recent: [a, { nope: 1 }], saved: [{ name: 'x', snap: b }, { name: 2 }] }))
    expect(kept.recent).toEqual([snapshot(a)])
    expect(kept.saved.map((s) => s.name)).toEqual(['x'])
  })

  it('says a scenario in a few words', () => {
    const words = { features: (n) => `${n} f`, models: (n) => `${n} m`, modules: (n) => `${n} mod`, edited: (models) => Object.keys(models).length }
    expect(describe(snapshot(a), words)).toBe('2 f · 1 m · 2 mod')
    expect(describe(snapshot({ features: [] }), words)).toBe('0 f')
  })
})
