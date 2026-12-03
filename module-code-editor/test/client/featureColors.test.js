import { describe, it, expect } from 'vitest'
import { delimiterTable, delimitersFor, parseAnnotations } from '../../client/annotations.js'
import { colorMap, decorationRuns, evalExpression, inactiveSpans, regionStates } from '../../client/featureColors.js'

const TEXT = 'a\n/*% if (feature.Users && !feature.Maps) { %*/\nlogin\n/*% } else { %*/\nguest\n/*% } %*/\nz\n'

describe('the code of each feature', () => {
  it('finds the regions of the annotations, with the else of an if', () => {
    expect(parseAnnotations(TEXT).map((r) => [r.startLine, r.endLine, r.expression, r.features, r.elseOf])).toEqual([
      [2, 4, 'Users && !Maps', ['Users', 'Maps'], undefined],
      [4, 6, '!(Users && !Maps)', ['Users', 'Maps'], 'Users && !Maps'],
    ])
  })

  it('takes the delimiters of a file type from the configuration', () => {
    const table = delimiterTable(JSON.stringify({ delimiters: [{ extension: ['vue'], start: '<!--%', end: '%-->' }] }))
    expect(delimitersFor('code/App.vue', table)).toEqual(['<!--%', '%-->'])
    expect(delimitersFor('code/router.js', table)).toEqual(['/*%', '%*/'])
    expect(delimiterTable('not json')).toEqual({})
  })

  it('reads a condition of names without running any code', () => {
    expect(evalExpression('Users && !(Maps || Gis)', new Set(['Users']))).toBe(true)
    expect(evalExpression('Users && Maps', new Set(['Users']))).toBe(false)
    expect(evalExpression('data.x > 1', new Set())).toBeNull()
    expect(evalExpression('Users &&', new Set(['Users']))).toBeNull()
  })

  it('tells what the chosen features leave out', () => {
    const regions = parseAnnotations(TEXT)
    const off = (enabled) => inactiveSpans(regions, new Set(enabled)).map((s) => TEXT.slice(s.from, s.to).trim())
    expect(off(['Users'])).toEqual(['guest'])
    expect(off([])).toEqual(['login'])
  })

  it('tells whether the condition of each region holds with the chosen features', () => {
    const regions = parseAnnotations(TEXT)
    const states = (enabled) => regions.map((r) => regionStates(regions, new Set(enabled)).get(r))
    expect(states(['Users'])).toEqual([true, false])
    expect(states([])).toEqual([false, true])
  })

  it('says false for code left out because the region that holds it is left out', () => {
    const nested = 'a\n/*% if (feature.Users) { %*/\n/*% if (data.x > 1) { %*/\nx\n/*% } %*/\n/*% if (feature.Maps) { %*/\ny\n/*% } %*/\n/*% } %*/\n'
    const regions = parseAnnotations(nested)
    const states = (enabled) => regions.map((r) => regionStates(regions, new Set(enabled)).get(r))
    expect(states([])).toEqual([false, false, false])
    expect(states(['Users'])).toEqual([true, null, false])
    expect(states(['Users', 'Maps'])).toEqual([true, null, true])
  })

  it('uses the value worked out for a condition that reads data', () => {
    const text = 'a\n/*% if (data.x > 1) { %*/\nx\n/*% } else { %*/\ny\n/*% } %*/\n'
    const regions = parseAnnotations(text)
    expect(regions[0].condition).toBe('data.x > 1')
    const states = (known) => regions.map((r) => regionStates(regions, new Set(), known).get(r))
    expect(states(undefined)).toEqual([null, null])
    expect(states(new Map([['data.x > 1', false]]))).toEqual([false, true])
    expect(states(new Map([['data.x > 1', true]]))).toEqual([true, false])
  })

  it('gives every feature its own colour, always the same, and paints the lines by runs', () => {
    const colors = colorMap(['Users', 'Maps', 'Users'])
    expect(Object.keys(colors)).toEqual(['Users', 'Maps'])
    expect(colors.Users).not.toBe(colors.Maps)
    expect(decorationRuns(parseAnnotations(TEXT), 7).map((r) => [r.from, r.to])).toEqual([[2, 2], [3, 3], [4, 4], [5, 5], [6, 6]])
  })
})
