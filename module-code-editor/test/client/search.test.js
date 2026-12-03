import { describe, it, expect } from 'vitest'
import { findMatches, previewOf, replaceAllIn, searchable } from '../../client/search.js'

describe('searching the files of a module', () => {
  it('leaves out files that are not text', () => {
    expect(searchable('code/client/public/img/icon.png')).toBe(false)
    expect(searchable('code/client/src/router.cipmain.js')).toBe(true)
    expect(searchable('code/client/public/logo.svg')).toBe(true)
  })

  it('finds every match with its line and column, ignoring case unless asked', () => {
    const text = 'import Vue\nconst vue = Vue()\n'
    expect(findMatches(text, 'vue').total).toBe(3)
    expect(findMatches(text, 'Vue', { caseSensitive: true }).matches.map((m) => [m.line, m.column])).toEqual([[1, 8], [2, 13]])
    expect(findMatches(text, '').total).toBe(0)
  })

  it('takes the text as it is, not as a pattern', () => {
    expect(findMatches('a.b axb (c)', 'a.b').total).toBe(1)
    expect(findMatches('a.b axb (c)', '(c)').total).toBe(1)
  })

  it('replaces every match and says how many', () => {
    expect(replaceAllIn('Vue vue VUE', 'vue', 'React')).toEqual({ text: 'React React React', count: 3 })
    expect(replaceAllIn('Vue vue', 'vue', '$&!', { caseSensitive: true })).toEqual({ text: 'Vue $&!', count: 1 })
  })

  it('shows the match in the middle of a short piece of its line', () => {
    expect(previewOf({ text: '    return foo(bar)', column: 12, length: 3 })).toEqual({ before: 'return ', hit: 'foo', after: '(bar)' })
  })
})
