import { test, expect } from 'vitest'
import { allFeatures, brokenConstraints, completeTree, formulaText, groupProblems, readTree, visibleFor } from '../../client/featureTree.js'

const MODEL = `featuremodel Shop
feature Shop {
  mandatory {
    feature Catalog
    abstract feature Payment {
      alternative { feature Card feature Cash }
    }
  }
  optional {
    feature Search
    feature Users {
      or { feature Local feature "Single sign-on" }
      [1..2] { feature A feature B feature C }
    }
  }
}
constraints {
  Search => Catalog & Users
  !Cash | (Card & Search)
}
`

test('a feature model read as a tree, with its groups and constraints', () => {
  const tree = readTree(MODEL)
  expect(tree.name).toBe('Shop')
  expect(tree.root.name).toBe('Shop')
  expect(tree.root.groups.map((g) => g.kind)).toEqual(['mandatory', 'optional'])
  expect(tree.byName.get('Payment')).toMatchObject({ abstract: true })
  expect(tree.byName.get('Card').group.kind).toBe('alternative')
  expect(tree.byName.get('Single sign-on').parent.name).toBe('Users')
  expect(tree.byName.get('Users').groups[1]).toMatchObject({ kind: null, min: 1, max: 2 })
  expect(allFeatures(tree).map((f) => f.name)).toEqual(['Shop', 'Catalog', 'Payment', 'Card', 'Cash', 'Search', 'Users', 'Local', 'Single sign-on', 'A', 'B', 'C'])
  expect(tree.constraints.map(formulaText)).toEqual(['Search => Catalog & Users', '!Cash | Card & Search'])
})

test('what a selection implies: the root, the parents, what is mandatory and what the constraints need', () => {
  const tree = readTree(MODEL)
  expect([...completeTree(tree, [])].sort()).toEqual(['Catalog', 'Payment', 'Shop'])
  expect([...completeTree(tree, ['Search'])].sort()).toEqual(['Catalog', 'Payment', 'Search', 'Shop', 'Users'])
  expect([...completeTree(tree, ['Local'])].sort()).toEqual(['Catalog', 'Local', 'Payment', 'Shop', 'Users'])
})

test('the groups a selection leaves wrong, and the constraints it breaks', () => {
  const tree = readTree(MODEL)
  const none = completeTree(tree, [])
  expect(groupProblems(tree, none).map((p) => [p.parent, p.options])).toEqual([['Payment', ['Card', 'Cash']]])
  const users = completeTree(tree, ['Card', 'Users', 'A', 'B', 'C'])
  expect(groupProblems(tree, users).map((p) => [p.parent, p.on])).toEqual([['Users', []], ['Users', ['A', 'B', 'C']]])
  expect(brokenConstraints(tree, completeTree(tree, ['Cash'])).map(formulaText)).toEqual(['!Cash | Card & Search'])
})

test('a filter keeps the path to what it finds', () => {
  const tree = readTree(MODEL)
  expect([...visibleFor(tree, (f) => f.name === 'B')].sort()).toEqual(['B', 'Shop', 'Users'])
})

test('a text that is not a feature model is no tree', () => {
  expect(readTree('')).toBeNull()
  expect(readTree('featuremodel X feature X { nonsense { feature Y } }')).toBeNull()
})
