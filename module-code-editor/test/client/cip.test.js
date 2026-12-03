import { describe, it, expect } from 'vitest'
import { blockOf, cipKindOf, compositionOf, compositionsOf, memberKey, membersOf, fillable, fragmentPathOf, hasProblems, markerPattern, problemsOf, shortName, targetOf, withBlock, blocksOf, markerName } from '../../client/cip.js'

const delimiters = { start: '/*→', end: '←*/' }
const HERE = 'gitlab:group/modules/here'
const OTHER = 'gitlab:group/modules/other'

describe('the files of a code insertion point', () => {
  it('tells a main file, a fragment and any other file', () => {
    expect(cipKindOf('code/a/_x.cipmain.vue')).toBe('main')
    expect(cipKindOf('code/a/_x.cip.vue')).toBe('fragment')
    expect(cipKindOf('code/a/x.vue')).toBeNull()
    expect(cipKindOf('code/a.cip/x.vue')).toBeNull()
  })

  it('finds the file they make, and the fragment of a main file', () => {
    expect(targetOf('code/a/_x.cipmain.vue')).toBe('code/a/_x.vue')
    expect(targetOf('code/a/_x.cip.vue')).toBe('code/a/_x.vue')
    expect(fragmentPathOf('code/a/_x.cipmain.vue')).toBe('code/a/_x.cip.vue')
  })

  it('names a module by the end of its location', () => {
    expect(shortName(OTHER)).toBe('other')
    expect(shortName('file:modules/main-component')).toBe('main-component')
  })
})

describe('filling a marker', () => {
  it('writes a block with the marker twice', () => {
    expect(blockOf('head', delimiters)).toBe('/*→ head ←*/\n\n/*→ head ←*/\n')
  })

  it('adds it to what the fragment already has, on a line of its own', () => {
    expect(withBlock('', 'head', delimiters)).toBe('/*→ head ←*/\n\n/*→ head ←*/\n')
    expect(withBlock('x', 'head', delimiters)).toBe('x\n/*→ head ←*/\n\n/*→ head ←*/\n')
    expect(withBlock('x\n', 'head', delimiters)).toBe('x\n/*→ head ←*/\n\n/*→ head ←*/\n')
  })

  it('finds the markers of a text, with the delimiters given', () => {
    expect('a /*→ one ←*/ b /*→ two ←*/'.match(markerPattern(delimiters))).toEqual(['/*→ one ←*/', '/*→ two ←*/'])
    expect('a [[ one ]] (b)'.match(markerPattern({ start: '[[', end: ']]' }))).toEqual(['[[ one ]]'])
  })
})

describe('what a module has to do with a composition', () => {
  const mine = { target: 'a', main: { from: HERE }, fragments: [], points: [{ name: 'p', providers: [OTHER] }, { name: 'q', providers: [] }, { name: 'r', providers: [], elsewhere: [OTHER] }], unfilled: ['q'], orphans: [] }
  const filled = { target: 'b', main: { from: OTHER }, fragments: [{ from: HERE, unclosed: [] }], points: [{ name: 'p', providers: [HERE] }], unfilled: [], orphans: [] }
  const unrelated = { target: 'c', main: { from: OTHER }, fragments: [{ from: OTHER, unclosed: ['z'] }], points: [], unfilled: [], orphans: [{ name: 'z', from: OTHER }] }
  const orphaned = { target: 'd', fragments: [{ from: HERE, unclosed: ['open'] }], points: [], unfilled: [], orphans: [] }

  it('keeps those where it has a main file or a fragment', () => {
    expect(compositionsOf([mine, filled, unrelated, orphaned], HERE).map((c) => c.target)).toEqual(['a', 'b', 'd'])
  })

  it('sees the problems that are its own, not those of another module', () => {
    expect(hasProblems(filled, HERE)).toBe(false)
    expect(hasProblems(mine, HERE)).toBe(true)
    expect(problemsOf(unrelated, HERE)).toMatchObject({ orphans: [], unclosed: [], noMain: false })
    expect(problemsOf(orphaned, HERE)).toMatchObject({ noMain: true, unclosed: ['open'] })
  })

  it('offers to fill only the markers no module fills, and only when there is a main file', () => {
    expect(fillable(mine, HERE).map((p) => p.name)).toEqual(['q'])
    expect(fillable(filled, HERE)).toEqual([])
    expect(fillable(orphaned, HERE)).toEqual([])
  })
})

describe('the files that join in the same main file', () => {
  const composition = {
    target: 'code/a/_x.vue',
    main: { from: OTHER, path: 'code/a/_x.cipmain.vue', text: 'main' },
    fragments: [{ from: HERE, path: 'code/a/_x.cip.vue', text: 'mine' }, { from: 'gitlab:group/modules/third', path: 'code/a/_x.cip.vue', text: 'theirs' }],
    points: [], unfilled: [], orphans: [],
  }
  const unrelated = { target: 'code/b/_y.vue', fragments: [{ from: HERE, path: 'code/b/_y.cip.vue', text: '' }], points: [], unfilled: [], orphans: [] }

  it('finds the composition of the open file, by its own fragment or by the file it makes', () => {
    expect(compositionOf([unrelated, composition], HERE, 'code/a/_x.cip.vue')).toBe(composition)
    expect(compositionOf([unrelated, composition], HERE, 'code/a/_x.cipmain.vue')).toBe(composition)
    expect(compositionOf([unrelated, composition], HERE, 'code/a/x.vue')).toBeNull()
    expect(compositionOf([unrelated], HERE, 'code/a/_x.cip.vue')).toBeNull()
  })

  it('lists the main file first and every fragment, saying which ones are of this module', () => {
    const members = membersOf(composition, HERE)
    expect(members.map((m) => [m.kind, shortName(m.from), m.own])).toEqual([['main', 'other', false], ['fragment', 'here', true], ['fragment', 'third', false]])
    expect(new Set(members.map(memberKey)).size).toBe(3)
    expect(membersOf(null, HERE)).toEqual([])
  })
})

describe('the code a code insertion point gets', () => {
  const delimiters = { start: '/*→', end: '←*/' }

  it('names a marker and takes the blocks a fragment gives it', () => {
    const fragment = '/*→ items ←*/\n<li>one</li>\n/*→ items ←*/\n/*→ other ←*/\nx\n/*→ other ←*/\n/*→ items ←*/\n<li>two</li>\n/*→ items ←*/\n'
    expect(markerName('/*→  tip_users_1 ←*/', delimiters)).toBe('tip_users_1')
    expect(blocksOf(fragment, 'items', delimiters)).toEqual(['<li>one</li>', '<li>two</li>'])
    expect(blocksOf(fragment, 'nobody', delimiters)).toEqual([])
  })
})
