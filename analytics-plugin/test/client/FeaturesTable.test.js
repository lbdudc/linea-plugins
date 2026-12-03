import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import messages from '../../client/messages.js'
import FeaturesTable from '../../client/FeaturesTable.vue'

const i18n = createI18n({ legacy: true, globalInjection: true, locale: 'en', messages })

const results = {
  coreFeatures: ['Root', 'Screen'],
  leafFeatures: ['Lcd', 'Oled', 'Gps'],
  deadFeatures: ['Oled'],
  falseOptionalFeatures: ['Gps'],
  variantFeatures: ['Lcd'],
  uniqueFeatures: [],
  featureInclusionProb: { Root: 1, Screen: 1, Lcd: 0.5, Oled: 0, Gps: 0.25 },
}

const make = (r = results) => mount(FeaturesTable, { props: { results: r }, global: { plugins: [i18n] } })
const names = (w) => w.findAll('.ft__name').map((n) => n.text())

describe('the features table of the analysis', () => {
  it('has a row per feature, sorted by name, with the flags it has and its probability', () => {
    const w = make()
    expect(names(w)).toEqual(['Gps', 'Lcd', 'Oled', 'Root', 'Screen'])
    const gps = w.findAll('tbody tr').find((r) => r.text().includes('Gps'))
    expect(gps.text()).toContain('Leaf')
    expect(gps.text()).toContain('False optional')
    expect(gps.text()).toContain('25%')
  })

  it('narrows by what was typed and by the kinds chosen (all of them must hold)', async () => {
    const w = make()
    await w.find('input').setValue('l')
    expect(names(w)).toEqual(['Lcd', 'Oled', 'Screen'].filter((n) => n.toLowerCase().includes('l')))
    await w.find('input').setValue('')
    await w.findAll('.ft__chip').find((c) => c.text().startsWith('Leaf')).trigger('click')
    expect(names(w)).toEqual(['Gps', 'Lcd', 'Oled'])
    await w.findAll('.ft__chip').find((c) => c.text().startsWith('Dead')).trigger('click')
    expect(names(w)).toEqual(['Oled'])
    expect(w.find('.ft__summary').text()).toBe('1 of 1 features')
  })

  it('has no chip to choose for a kind nothing is', () => {
    const w = make()
    expect(w.findAll('.ft__chip').find((c) => c.text().startsWith('Unique')).attributes('disabled')).toBeDefined()
  })

  it('orders by probability, highest first, and back', async () => {
    const w = make()
    await w.findAll('th button')[1].trigger('click')
    expect(names(w).slice(0, 2).sort()).toEqual(['Root', 'Screen'])
    await w.findAll('th button')[1].trigger('click')
    expect(names(w)[0]).toBe('Oled')
  })

  it('says which feature was clicked, to show it in the diagram', async () => {
    const w = make()
    await w.findAll('.ft__name').find((n) => n.text() === 'Lcd').trigger('click')
    expect(w.emitted('reveal')).toEqual([['Lcd']])
  })

  it('shows a long model by pages', async () => {
    const many = { coreFeatures: Array.from({ length: 250 }, (_, i) => `F${String(i).padStart(3, '0')}`) }
    const w = make(many)
    expect(w.findAll('.ft__name')).toHaveLength(100)
    await w.find('.ft__more').trigger('click')
    expect(w.findAll('.ft__name')).toHaveLength(200)
    await w.find('.ft__more').trigger('click')
    expect(w.findAll('.ft__name')).toHaveLength(250)
    expect(w.find('.ft__more').exists()).toBe(false)
  })

  it('leaves out the probability column when the analysis has none', () => {
    const w = make({ coreFeatures: ['A'] })
    // the name and the roles: no chance column
    expect(w.findAll('th')).toHaveLength(2)
  })
})
