import { describe, it, expect } from 'vitest'
import { compareRuns, countByStatus, derivedOf } from '../../client/result.js'

describe('comparing two runs', () => {
  it('a first run has nothing to compare with', () => {
    expect(compareRuns(null, { files: ['a'], contents: { a: 'x' } })).toEqual([{ path: 'a', status: 'same' }])
  })

  it('tells what was added, changed, removed and left as it was', () => {
    const before = { files: ['same', 'changed', 'gone'], contents: { same: '1', changed: 'old', gone: 'x' } }
    const after = { files: ['same', 'changed', 'new'], contents: { same: '1', changed: 'new', new: 'y' } }

    const rows = compareRuns(before, after)

    expect(rows).toEqual([
      { path: 'changed', status: 'changed' },
      { path: 'gone', status: 'removed' },
      { path: 'new', status: 'added' },
      { path: 'same', status: 'same' },
    ])
    expect(countByStatus(rows)).toEqual({ added: 1, changed: 1, removed: 1, same: 1 })
  })

  it('a file whose text did not come back is not said to have changed', () => {
    expect(compareRuns({ files: ['logo.png'], contents: {} }, { files: ['logo.png'], contents: {} })).toEqual([{ path: 'logo.png', status: 'same' }])
  })
})

describe('the result of a source file', () => {
  const files = ['client/package.json', 'client/src/router.js', 'README.md']

  it('takes off the folder of the code, the marks of a code insertion point and the underscore of a template', () => {
    expect(derivedOf('code/client/src/router.cipmain.js', files)).toBe('client/src/router.js')
    expect(derivedOf('code/client/src/router.cip.js', files)).toBe('client/src/router.js')
    expect(derivedOf('code/client/_package.cipmain.json', files)).toBe('client/package.json')
    expect(derivedOf('code/README.md', files)).toBe('README.md')
  })

  it('has none when the product does not have it, or the file is not code', () => {
    expect(derivedOf('code/client/none.js', files)).toBeNull()
    expect(derivedOf('.linea/module.json', files)).toBeNull()
  })
})
