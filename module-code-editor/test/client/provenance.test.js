import { describe, it, expect } from 'vitest'
import { lineMap, lineRanges, originsOf, spliceWithOrigins } from '../../client/provenance.js'

const main = { from: 'm:main', path: 'code/router.cipmain.js', text: 'import A\n/*→ tip_x ←*/\nexport default A\n' }
const users = { from: 'm:users', path: 'code/router.cip.js', text: '/*→ tip_x ←*/\nimport Users\n/*→ tip_x ←*/\n' }
const maps = { from: 'm:maps', path: 'code/router.cip.js', text: '/*→ tip_x ←*/\nimport Maps\n/*→ tip_x ←*/\n/*→ tip_other ←*/\nlost\n/*→ tip_other ←*/\n' }

describe('where each part of a composition comes from', () => {
  it('splices as the engine does and tells the file of every part', () => {
    const { text, segments } = spliceWithOrigins({ main, fragments: [users, maps] })

    expect(text).toBe('import A\nimport Users\nimport Maps\nexport default A\n')
    expect(segments.map((s) => [s.from, text.slice(s.start, s.end)])).toEqual([
      ['m:main', 'import A\n'],
      ['m:users', 'import Users\n'],
      ['m:maps', 'import Maps\n'],
      ['m:main', 'export default A\n'],
    ])
  })

  it('says, for every line of the composition, the file and line it comes from', () => {
    const { text, pieces } = spliceWithOrigins({ main, fragments: [users, maps] })

    expect(lineMap(text, pieces).slice(1, 5).map((o) => [o.from, o.line])).toEqual([
      ['m:main', 1], ['m:users', 2], ['m:maps', 2], ['m:main', 3],
    ])
  })

  it('gives the lines of each part', () => {
    const { text, segments } = spliceWithOrigins({ main, fragments: [users, maps] })

    expect(lineRanges(text, segments).map((r) => [r.from, r.startLine, r.endLine])).toEqual([
      ['m:main', 1, 1], ['m:users', 2, 2], ['m:maps', 3, 3], ['m:main', 4, 4],
    ])
  })

  it('says nothing when it does not match what the server spliced, or there is no main file', () => {
    expect(originsOf({ main, fragments: [users], spliced: 'something else' })).toBeNull()
    expect(originsOf({ main, fragments: [users], spliced: 'import A\nimport Users\nexport default A\n' })).toHaveLength(3)
    expect(originsOf({ fragments: [users] })).toBeNull()
  })
})
