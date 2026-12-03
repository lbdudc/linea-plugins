import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import messages from '../../client/messages.js'
import ChartsView from '../../client/ChartsView.vue'

const i18n = createI18n({ legacy: true, globalInjection: true, locale: 'en', messages })
const UVL = `features
    Root
        mandatory
            A
                optional
                    A1
        optional
            B
constraints
    A => B
`
const results = { coreFeatures: ['Root', 'A'], leafFeatures: ['A1', 'B'], deadFeatures: ['B'], featureInclusionProb: { Root: 1, A: 1, A1: 0.5, B: 0 }, configDistribution: [0, 1, 2] }
const make = (props = { results, uvl: UVL }) => mount(ChartsView, { props, global: { plugins: [i18n] } })
const chip = (w, text) => w.findAll('.gc__chip').find((c) => c.text() === text)
const slot = (w, i) => w.findAll('.gc__slot')[i]

beforeEach(() => localStorage.clear())

describe('the general chart', () => {
  it('is one chart: the groups stacked in its columns and the lines across them, not charts one over another', () => {
    const w = make()
    expect(w.findAll('.gc')).toHaveLength(1)
    expect(w.findAll('.gc__plot')).toHaveLength(1)
    // a column for each level (0, 1, 2), with a stacked segment for each kind of group that has features there
    expect(w.findAll('.gc__col')).toHaveLength(3)
    expect(w.findAll('.gc__col')[1].findAll('.gc__seg').length).toBe(2)
    expect(w.findAll('.gc__lines polyline')).toHaveLength(1)
  })

  it('has a chip for each series, and takes one out of the chart and puts it back', async () => {
    const w = make()
    expect(chip(w, 'Dead').attributes('aria-pressed')).toBe('false')
    await chip(w, 'Dead').trigger('click')
    expect(w.findAll('.gc__lines polyline')).toHaveLength(2)
    await chip(w, 'Mandatory').trigger('click')
    expect(w.findAll('.gc__col')[1].findAll('.gc__seg').length).toBe(1)
    await chip(w, 'Dead').trigger('click')
    expect(w.findAll('.gc__lines polyline')).toHaveLength(1)
  })

  it('remembers the series and the cut that were chosen', async () => {
    const w = make()
    await chip(w, 'Core').trigger('click')
    await w.findAll('.general__axis button')[1].trigger('click')
    const fresh = make()
    expect(chip(fresh, 'Core').attributes('aria-pressed')).toBe('true')
    expect(fresh.findAll('.general__axis button')[1].attributes('aria-pressed')).toBe('true')
  })

  it('cuts by children or by the chance of being in a configuration instead of by level', async () => {
    const w = make()
    await w.findAll('.general__axis button')[1].trigger('click')
    // features have 0, 1 or 2 children: three columns
    expect(w.findAll('.gc__col')).toHaveLength(3)
    await w.findAll('.general__axis button')[2].trigger('click')
    // chances run from 0% to 90% in tenths
    expect(w.findAll('.gc__col')).toHaveLength(10)
  })

  it('has no cut by chance when the analysis gave none', () => {
    const w = make({ results: {}, uvl: UVL })
    expect(w.findAll('.general__axis button')).toHaveLength(2)
  })

  it('opens the features of a column when it is clicked, and shows them to the diagram', async () => {
    const w = make()
    await slot(w, 1).trigger('click')
    expect(w.find('.dd__title').text()).toBe('Level · Level 1')
    expect(w.findAll('.dd__name').map((n) => n.text()).sort()).toEqual(['A', 'B'])
    await w.findAll('.dd__name')[0].trigger('click')
    expect(w.emitted('reveal')[0][0]).toMatch(/^[AB]$/)
    await slot(w, 1).trigger('click')
    expect(w.find('.dd').exists()).toBe(false)
  })

  it('narrows the features opened by role and by group', async () => {
    const w = make()
    await slot(w, 1).trigger('click')
    await w.findAll('.dd__chip').find((c) => c.text().startsWith('Dead')).trigger('click')
    expect(w.findAll('.dd__name').map((n) => n.text())).toEqual(['B'])
    await w.findAll('.dd__chip').find((c) => c.text().startsWith('Mandatory')).trigger('click')
    expect(w.find('.dd__none').exists()).toBe(true)
  })

  it('gives every series in the tooltip of a column, and the same numbers as a table', async () => {
    const w = make()
    await slot(w, 1).trigger('mouseenter')
    expect(w.find('.gc__tip').text()).toContain('Mandatory')
    expect(w.find('.gc__tip').text()).toContain('All features')
    expect(w.findAll('.gc__table tbody tr')).toHaveLength(3)
  })

  it('lists what the constraints name most', () => {
    const w = make()
    expect(w.findAll('.bl__row').map((r) => r.find('.bl__name').text()).sort()).toEqual(['A', 'B'])
  })

  it('says what to do when no series is chosen', async () => {
    const w = make()
    await w.findAll('.general__link')[1].trigger('click')
    expect(w.find('.gc__empty').text()).toBe('Choose a chart to add')
  })
})
