import { describe, it, expect } from 'vitest'
import { annotateRange, cleanExpression, linesOfSelection, removeAnnotation } from '../../client/annotations.js'
import { insertTip, nextTipName, removeTip, tipAtLine, tipNamesIn, wrapTip } from '../../client/cip.js'

const D = { start: '/*→', end: '←*/' }

describe('annotating code with a feature', () => {
  it('wraps the lines chosen in a region, with the indent of the first', () => {
    const text = 'a\n  b\n  c\nd\n'
    expect(annotateRange(text, { startLine: 2, endLine: 3, feature: 'Users && !Maps' })).toBe('a\n  /*% if (feature.Users && !feature.Maps) { %*/\n  b\n  c\n  /*% } %*/\nd\n')
    expect(annotateRange(text, { startLine: 1, endLine: 1, feature: 'X', delimiters: ['<!--%', '%-->'] })).toBe('<!--% if (feature.X) { %-->\na\n<!--% } %-->\n  b\n  c\nd\n')
  })

  it('takes a feature or an expression of features, and nothing else', () => {
    expect(cleanExpression('feature.A ||  B')).toBe('A || B')
    expect(cleanExpression('data.x > 1')).toBeNull()
    expect(cleanExpression('(A')).toBeNull()
    expect(() => annotateRange('a', { startLine: 1, endLine: 1, feature: '' })).toThrow()
  })

  it('reads the lines of a selection, leaving out a last line with nothing selected', () => {
    expect(linesOfSelection({ startLineNumber: 2, endLineNumber: 4, endColumn: 1 })).toEqual({ startLine: 2, endLine: 3 })
    expect(linesOfSelection({ startLineNumber: 2, endLineNumber: 2, endColumn: 5 })).toEqual({ startLine: 2, endLine: 2 })
  })

  it('takes away the region the cursor is in, leaving its code', () => {
    const text = 'a\n/*% if (feature.A) { %*/\nb\n/*% if (feature.B) { %*/\nc\n/*% } %*/\n/*% } %*/\n'
    expect(removeAnnotation(text, { line: 5 }).text).toBe('a\n/*% if (feature.A) { %*/\nb\nc\n/*% } %*/\n')
    expect(removeAnnotation(text, { line: 3 }).text).toBe('a\nb\n/*% if (feature.B) { %*/\nc\n/*% } %*/\n')
    expect(() => removeAnnotation('a\n', { line: 1 })).toThrow()
  })
})

describe('code insertion points', () => {
  it('gives a new name in the style of the module', () => {
    expect(nextTipName('gitlab:linea/modules/user-management-component', ['tip_userManagement_1'])).toBe('tip_userManagement_2')
  })

  it('puts a point in a main file and fills it from a fragment', () => {
    expect(insertTip('a\n  b\n', { line: 2, name: 'tip_x_1', delimiters: D })).toBe('a\n  /*→ tip_x_1 ←*/\n  b\n')
    const fragment = wrapTip('x\ny\n', { startLine: 1, endLine: 2, name: 'tip_x_1', delimiters: D })
    expect(fragment).toBe('/*→ tip_x_1 ←*/\nx\ny\n/*→ tip_x_1 ←*/\n')
    expect(tipNamesIn(fragment, D)).toEqual(['tip_x_1'])
    expect(tipAtLine(fragment, 4, D)).toBe('tip_x_1')
  })

  it('takes a point away, and a block of a fragment with both its markers', () => {
    expect(removeTip('a\n/*→ tip_x_1 ←*/\nb\n', { line: 2, delimiters: D }).text).toBe('a\nb\n')
    expect(removeTip('/*→ t ←*/\nx\n/*→ t ←*/\n/*→ t ←*/\ny\n/*→ t ←*/\n', { line: 4, delimiters: D, pair: true }).text).toBe('/*→ t ←*/\nx\n/*→ t ←*/\ny\n')
    expect(removeTip('a\n', { line: 1, delimiters: D })).toBeNull()
  })
})
