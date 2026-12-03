import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import messages from '../../client/messages.js'
import RelationsView from '../../client/RelationsView.vue'
import ConstraintGraph from '../../client/ConstraintGraph.vue'
import CoSelection from '../../client/CoSelection.vue'
import { constraintGraph } from '../../client/modelStats'

const i18n = createI18n({ legacy: true, globalInjection: true, locale: 'en', messages })
const UVL = `features
    Root
        mandatory
            A
            B
        optional
            C
            D
constraints
    A => C
`
const owners = { Root: 'spl', A: 'file:registry/modules/one', B: 'file:registry/modules/one', C: 'file:registry/modules/two', D: 'file:registry/modules/two' }
const usage = { products: 4, features: { Root: 4, A: 4, B: 3, C: 1 } }
const make = (props = {}) => mount(RelationsView, { props: { results: {}, uvl: UVL, owners, usage, ...props }, global: { plugins: [i18n] } })

describe('the relations of the features', () => {
  it('counts the features no product chooses and the ones every product does, and opens them from the chart', async () => {
    const w = make()
    expect(w.find('.rv__line').text()).toContain('1')
    await w.findAll('.cc__slot')[0].trigger('click')
    expect(w.find('.dd__title').text()).toBe('in 0 of 4 products')
    expect(w.findAll('.dd__name').map((n) => n.text())).toEqual(['D'])
  })

  it('says there are no products when the line has none', () => {
    expect(make({ usage: { products: 0, features: {} } }).text()).toContain('The line has no products yet')
  })

  it('shows what each module brings, opens its features, and the constraints that tie two modules', async () => {
    const w = make()
    expect(w.findAll('.sb__legend li').map((l) => l.text())).toEqual(expect.arrayContaining([expect.stringContaining('one'), expect.stringContaining('two')]))
    await w.findAll('.sb__legend li').find((l) => l.text().startsWith('one')).trigger('click')
    expect(w.find('.dd__title').text()).toBe('one')
    expect(w.findAll('.dd__name').map((n) => n.text()).sort()).toEqual(['A', 'B'])
    // A (module one) => C (module two): one tie between them
    expect(w.findAll('.rv__mc').map((c) => c.text()).filter(Boolean)).toEqual(['1', '1'])
  })

  it('says so when the line is not made of modules', () => {
    expect(make({ owners: {} }).text()).toContain('This line is not made of modules')
  })
})

describe('the constraint graph', () => {
  const graph = constraintGraph(UVL)
  it('draws a node for each feature a constraint names and a curve for each tie', () => {
    const w = mount(ConstraintGraph, { props: { graph }, global: { plugins: [i18n] } })
    expect(w.findAll('.cg__node')).toHaveLength(2)
    expect(w.findAll('.cg__link')).toHaveLength(1)
  })

  it('lists the constraints that name a feature when it is clicked, and shows it in the diagram', async () => {
    const w = mount(ConstraintGraph, { props: { graph }, global: { plugins: [i18n] } })
    await w.findAll('.cg__node')[0].trigger('click')
    expect(w.find('.cg__texts').text()).toContain('A => C')
    expect(w.emitted('reveal')[0][0]).toBe('A')
  })

  it('says when there are no constraints', () => {
    expect(mount(ConstraintGraph, { props: { graph: { nodes: [], links: [] } }, global: { plugins: [i18n] } }).find('.cg__empty').exists()).toBe(true)
  })
})

describe('the co-selection matrix', () => {
  it('asks for configurations when there are too few', () => {
    expect(mount(CoSelection, { props: { configurations: [['A']] }, global: { plugins: [i18n] } }).find('.cs__empty').exists()).toBe(true)
  })

  it('draws a row and a column for each feature that varies, shaded by how they go together', () => {
    const configurations = [['A', 'B'], ['A', 'B'], ['C'], ['C'], ['A', 'B', 'C']]
    const w = mount(CoSelection, { props: { configurations }, global: { plugins: [i18n] } })
    expect(w.findAll('.cs__row')).toHaveLength(3)
    expect(w.findAll('.cs__cell')).toHaveLength(9)
    expect(w.findAll('.cs__cell').find((c) => c.attributes('title').startsWith('A + B')).attributes('style')).toContain('--chart-1')
  })
})
