import { describe, it, expect } from 'vitest'
import { brokenConstraints, completeTree, dropHidden, featuresUsedIn, fillHidden, groupProblems, neededNames, treeFrom } from '../../client/featureModel.js'

const MODEL = {
  name: 'Shop',
  root: {
    name: 'Shop',
    groups: [
      { kind: 'mandatory', features: [{ name: 'Catalog', groups: [] }] },
      { kind: 'optional', features: [{ name: 'Payments', groups: [{ kind: 'alternative', features: [{ name: 'Card', groups: [] }, { name: 'Cash', groups: [] }] }] }, { name: 'Search', groups: [] }] },
      { kind: 'cardinality', min: 1, features: [{ name: 'Web', groups: [] }, { name: 'Mobile', groups: [] }] },
    ],
  },
  constraints: [{ operator: '=>', left: { feature: 'Search' }, right: { feature: 'Web' } }],
}

describe('the feature model of a module', () => {
  const tree = treeFrom(MODEL)

  it('is read from what the server gives, or not at all', () => {
    expect(tree.byName.get('Card').parent.name).toBe('Payments')
    expect(tree.root.groups[2]).toMatchObject({ kind: null, min: 1, unbounded: true })
    expect(treeFrom(null)).toBeNull()
    expect(treeFrom({})).toBeNull()
  })

  it('completes a selection with the root, the parents, the mandatory ones and what the constraints imply', () => {
    expect([...completeTree(tree, ['Card', 'Search'])].sort()).toEqual(['Card', 'Catalog', 'Payments', 'Search', 'Shop', 'Web'])
  })

  it('tells which choices are still to make and which constraints are not met', () => {
    const selected = completeTree(tree, ['Payments'])
    expect(groupProblems(tree, selected).map((p) => p.parent).sort()).toEqual(['Payments', 'Shop'])
    expect([...neededNames(tree, selected)].sort()).toEqual(['Card', 'Cash', 'Mobile', 'Web'])
    expect(brokenConstraints(tree, new Set(['Shop', 'Search']))).toHaveLength(1)
    expect(groupProblems(tree, completeTree(tree, ['Card', 'Mobile']))).toEqual([])
  })

  it('finds the features a file uses', () => {
    expect(featuresUsedIn('/*% if (feature.Search && !feature.Web) { %*/ x /*% } %*/ feature.Search')).toEqual(['Search', 'Web'])
  })
})

describe('choosing the features of one file', () => {
  const tree = treeFrom({
    name: 'm',
    root: { name: 'Root', groups: [{ kind: 'optional', features: [
      { name: 'Maps', groups: [{ kind: 'alternative', features: [{ name: 'Leaflet' }, { name: 'OpenLayers' }] }] },
      { name: 'Export', groups: [{ kind: 'or', features: [{ name: 'Csv' }, { name: 'Pdf', groups: [{ kind: 'alternative', features: [{ name: 'A4' }, { name: 'Letter' }] }] }] }] },
    ] }] },
  })

  it('picks a child that is not shown when a group needs one, and nothing when one is shown', () => {
    expect([...fillHidden(tree, new Set(['Maps']), new Set(['Maps']))]).toEqual(['Maps', 'Leaflet'])
    expect([...fillHidden(tree, new Set(['Maps']), new Set(['Maps', 'OpenLayers']))]).toEqual(['Maps'])
    expect([...fillHidden(tree, new Set(['Maps', 'OpenLayers']), new Set(['Maps']))]).toEqual(['Maps', 'OpenLayers'])
  })

  it('goes down as far as the groups need it, and leaves a valid selection', () => {
    const shown = new Set(['Export'])
    const chosen = fillHidden(tree, new Set(['Export']), shown)
    expect([...chosen]).toEqual(['Export', 'Csv'])
    expect(groupProblems(tree, completeTree(tree, chosen))).toEqual([])
    const deeper = fillHidden(tree, new Set(['Export', 'Pdf']), new Set(['Export', 'Pdf']))
    expect([...deeper]).toEqual(['Export', 'Pdf', 'A4'])
  })

  it('takes back the hidden children of a feature that is unticked', () => {
    expect([...dropHidden(tree, new Set(['Export', 'Pdf', 'A4', 'Maps']), 'Export', new Set(['Export', 'Maps']))]).toEqual(['Export', 'Maps'])
  })
})
