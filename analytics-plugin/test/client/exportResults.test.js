import { describe, it, expect } from 'vitest'
import { featureRows, toCsv, toJson } from '../../client/exportResults'

const results = {
  coreFeatures: ['Root', 'Screen'],
  leafFeatures: ['Lcd', 'Oled'],
  deadFeatures: ['Oled'],
  falseOptionalFeatures: [],
  variantFeatures: ['Lcd'],
  uniqueFeatures: [],
  featureInclusionProb: { Root: 1, Lcd: 0.5, 'Odd "name", here': 0.25 },
  configurations: [['Root', 'Lcd']],
  maxDepth: 2,
}

describe('exporting an analysis', () => {
  it('has one row per feature that anything mentions, sorted, with what was found of it', () => {
    const rows = featureRows(results)
    expect(rows.map((r) => r.feature)).toEqual(['Lcd', 'Oled', 'Odd "name", here', 'Root', 'Screen'].sort((a, b) => a.localeCompare(b)))
    expect(rows.find((r) => r.feature === 'Oled')).toMatchObject({ dead: true, leaf: true, core: false, inclusionProbability: null })
    expect(rows.find((r) => r.feature === 'Lcd')).toMatchObject({ variant: true, inclusionProbability: 0.5 })
  })

  it('writes a CSV that quotes what needs it', () => {
    const lines = toCsv(results).trim().split('\n')
    expect(lines[0]).toBe('feature,core,leaf,dead,falseOptional,variant,unique,inclusionProbability')
    expect(lines).toContain('"Odd ""name"", here",false,false,false,false,false,false,0.25')
    expect(lines).toContain('Root,true,false,false,false,false,false,1')
  })

  it('writes the JSON without the (long) configurations unless asked', () => {
    expect(JSON.parse(toJson(results))).not.toHaveProperty('configurations')
    expect(JSON.parse(toJson(results)).maxDepth).toBe(2)
    expect(JSON.parse(toJson(results, { configurations: true }))).toHaveProperty('configurations')
  })

  it('copes with no results', () => {
    expect(featureRows()).toEqual([])
    expect(toCsv({}).trim()).toBe('feature,core,leaf,dead,falseOptional,variant,unique,inclusionProbability')
  })
})
