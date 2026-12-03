import { describe, it, expect } from 'vitest'
import { modelStats, histogram, niceMax, parseFeatures, featureTree, squarify, constraintGraph, coSelection, ownerName, featureIndex } from '../../client/modelStats'

const UVL = `features
    Phones
        mandatory
            Screen {abstract}
                alternative
                    Lcd
                    Oled
            Battery
        optional
            Camera
                or
                    Front
                    Rear
            Gps
        [1..2]
            Nfc
            Wifi

constraints
    Gps => Oled
    Front => Camera
`

describe('the shape of a feature model', () => {
  it('reads each feature with its depth, parent and group', () => {
    const { features, constraints } = parseFeatures(UVL)
    expect(features.map((f) => f.name)).toEqual(['Phones', 'Screen', 'Lcd', 'Oled', 'Battery', 'Camera', 'Front', 'Rear', 'Gps', 'Nfc', 'Wifi'])
    expect(features.find((f) => f.name === 'Oled')).toMatchObject({ depth: 2, group: 'alternative' })
    expect(features.find((f) => f.name === 'Front').parent.name).toBe('Camera')
    expect(features.find((f) => f.name === 'Nfc').group).toBe('cardinality')
    expect(constraints).toBe(2)
  })

  it('counts features, abstract ones, leaves, constraints and how they group', () => {
    const s = modelStats(UVL)
    expect(s).toMatchObject({ features: 11, abstract: 1, constraints: 2, leaves: 8 })
    expect(s.groups).toEqual({ mandatory: 2, optional: 2, or: 2, alternative: 2, cardinality: 2 })
  })

  it('gives the number of features at each level and the number with each count of children', () => {
    const s = modelStats(UVL)
    expect(s.depthProfile).toEqual([1, 6, 4])
    expect(s.depthProfile.reduce((a, b) => a + b, 0)).toBe(11)
    expect(s.childrenHistogram.reduce((a, b) => a + b, 0)).toBe(11)
    expect(s.maxChildren).toBe(6)
    expect(s.averageChildren).toBeCloseTo((6 + 2 + 2) / 3)
  })

  it('copes with nothing, with tabs, and with quotes', () => {
    expect(modelStats('')).toMatchObject({ features: 0, constraints: 0, depthProfile: [], maxChildren: 0 })
    expect(parseFeatures('features\n\t"My Feature"\n').features[0].name).toBe('My Feature')
  })
})

describe('histogram and niceMax', () => {
  it('counts values 0 to 1 into equal parts, 1 in the last', () => {
    expect(histogram([0, 0.05, 0.1, 0.55, 0.99, 1], 10)).toEqual([2, 1, 0, 0, 0, 1, 0, 0, 0, 2])
    expect(histogram([NaN, undefined], 4)).toEqual([0, 0, 0, 0])
  })
  it('rounds an axis top up to 1, 2, 5 or 10 times a power of ten', () => {
    expect([0, 1, 7, 12, 130, 4.2].map(niceMax)).toEqual([1, 1, 10, 20, 200, 5])
  })
})

describe('going from a figure to its features', () => {
  it('lists who is at each level, with each count of children, and in each kind of group', () => {
    const { members } = modelStats(UVL)
    expect(members.depth[2].sort()).toEqual(['Front', 'Lcd', 'Oled', 'Rear'])
    expect(members.children[0].length).toBe(8)
    expect(members.group.alternative.sort()).toEqual(['Lcd', 'Oled'])
    expect(members.group.cardinality.sort()).toEqual(['Nfc', 'Wifi'])
  })

  it('makes the tree, each node knowing how many features it holds', () => {
    const root = featureTree(UVL)
    expect(root.name).toBe('Phones')
    expect(root.size).toBe(11)
    expect(root.children.map((c) => [c.name, c.size])).toEqual([['Screen', 3], ['Battery', 1], ['Camera', 3], ['Gps', 1], ['Nfc', 1], ['Wifi', 1]])
    expect(featureTree('')).toBeNull()
  })
})

describe('squarify', () => {
  const rect = { x: 0, y: 0, w: 2, h: 1 }
  const boxes = squarify([{ value: 6 }, { value: 3 }, { value: 2 }, { value: 1 }], rect)

  it('gives each value an area in proportion to it, filling the rectangle', () => {
    const area = (b) => b.w * b.h
    expect(boxes.reduce((n, b) => n + area(b), 0)).toBeCloseTo(2)
    expect(area(boxes[0]) / area(boxes[3])).toBeCloseTo(6)
  })

  it('keeps every box inside, and never lets two overlap', () => {
    for (const b of boxes) {
      expect(b.x).toBeGreaterThanOrEqual(-1e-9); expect(b.y).toBeGreaterThanOrEqual(-1e-9)
      expect(b.x + b.w).toBeLessThanOrEqual(2 + 1e-9); expect(b.y + b.h).toBeLessThanOrEqual(1 + 1e-9)
    }
    for (const a of boxes) for (const b of boxes) if (a !== b) {
      const apart = a.x + a.w <= b.x + 1e-9 || b.x + b.w <= a.x + 1e-9 || a.y + a.h <= b.y + 1e-9 || b.y + b.h <= a.y + 1e-9
      expect(apart).toBe(true)
    }
  })

  it('leaves out what is worth nothing, and copes with nothing', () => {
    expect(squarify([{ value: 0 }, { value: 4 }], rect)).toHaveLength(1)
    expect(squarify([], rect)).toEqual([])
  })
})

describe('constraints as a graph', () => {
  const UVL2 = `features
    Root
        mandatory
            A
            B
        optional
            C
            D
constraints
    A => B
    A & C => !D
`
  it('has a node for each feature a constraint names, with how many name it', () => {
    const g = constraintGraph(UVL2)
    expect(Object.fromEntries(g.nodes.map((n) => [n.name, n.degree]))).toEqual({ A: 2, B: 1, C: 1, D: 1 })
    expect(g.nodes[0].name).toBe('A')
  })

  it('has a link for every two features one constraint names, counted when several do', () => {
    const g = constraintGraph(UVL2)
    expect(g.links).toHaveLength(1 + 3)
    expect(g.links.find((l) => l.a === 'A' && l.b === 'B').texts).toEqual(['A => B'])
    expect(g.links.find((l) => l.a === 'C' && l.b === 'D').weight).toBe(1)
  })

  it('has nothing without constraints', () => {
    expect(constraintGraph('features\n    Root\n')).toEqual({ nodes: [], links: [] })
  })
})

describe('what goes together in the configurations', () => {
  const configs = [['Root', 'A', 'B'], ['Root', 'A', 'B'], ['Root', 'C'], ['Root', 'C'], ['Root', 'A', 'B', 'C']]

  it('gives the correlation of two features: 1 always together, -1 never', () => {
    const { features, cells } = coSelection(configs)
    expect(features).not.toContain('Root')
    const get = (a, b) => cells[features.indexOf(a)][features.indexOf(b)]
    expect(get('A', 'B').phi).toBeCloseTo(1)
    expect(get('A', 'C').phi).toBeLessThan(0)
    expect(get('A', 'A').phi).toBeCloseTo(1)
    expect(get('A', 'B').both).toBe(3)
  })

  it('has nothing to say about too few configurations', () => {
    expect(coSelection([['A']]).features).toEqual([])
  })

  it('takes the configurations as sets or as objects keyed by feature', () => {
    expect(coSelection(configs.map((c) => Object.fromEntries(c.map((f) => [f, true])))).features.sort()).toEqual(['A', 'B', 'C'])
  })
})

describe('owners and usage', () => {
  it('shortens the name of a module', () => {
    expect(ownerName('gitlab:registry/modules/map-viewer')).toBe('map-viewer')
    expect(ownerName('spl')).toBe('spl')
    expect(ownerName(null)).toBe('')
  })

  it('puts who declares a feature, and how many products choose it, in the index', () => {
    const idx = featureIndex(UVL, {}, { owners: { Screen: 'mod-a' }, usage: { products: 3, features: { Screen: 2 } } })
    expect(idx.Screen).toMatchObject({ owner: 'mod-a', used: 2 })
    expect(idx.Gps.used).toBe(0)
    expect(featureIndex(UVL, {}, {}).Screen.used).toBeNull()
  })
})
