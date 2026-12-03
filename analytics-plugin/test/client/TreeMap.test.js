import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import messages from '../../client/messages.js'
import TreeMap from '../../client/TreeMap.vue'
import { featureTree } from '../../client/modelStats'

const i18n = createI18n({ legacy: true, globalInjection: true, locale: 'en', messages })
const UVL = `features
    Phones
        mandatory
            Screen
                alternative
                    Lcd
                    Oled
            Battery
        optional
            Camera
`
const make = (index = {}) => mount(TreeMap, { props: { tree: featureTree(UVL), index }, global: { plugins: [i18n] } })
const names = (w) => w.findAll('.tm__cell strong').map((n) => n.text())

describe('the map of the feature tree', () => {
  it('starts with the children of the root, a box each, the biggest first', () => {
    const w = make()
    expect(w.findAll('.tm__cell')).toHaveLength(3)
    expect(w.findAll('.tm__cell')[0].attributes('title')).toContain('Screen')
    expect(w.find('.tm__crumb').text()).toBe('Phones')
  })

  it('goes into a feature that has others under it, and back by the path', async () => {
    const w = make()
    await w.findAll('.tm__cell').find((c) => c.attributes('title').startsWith('Screen')).trigger('click')
    expect(w.findAll('.tm__cell').map((c) => c.attributes('title').split(' · ')[0]).sort()).toEqual(['Lcd', 'Oled'])
    expect(w.findAll('.tm__crumb').map((c) => c.text())).toEqual(['Phones', 'Screen'])
    await w.findAll('.tm__crumb')[0].trigger('click')
    expect(w.findAll('.tm__cell')).toHaveLength(3)
  })

  it('shows a feature with nothing under it in the diagram instead', async () => {
    const w = make()
    await w.findAll('.tm__cell').find((c) => c.attributes('title').startsWith('Battery')).trigger('click')
    expect(w.emitted('reveal')).toEqual([['Battery']])
  })

  it('can show the feature being looked at, and colours by chance when asked', async () => {
    const w = make({ Battery: { probability: 1 } })
    await w.find('.tm__reveal').trigger('click')
    expect(w.emitted('reveal')[0]).toEqual(['Phones'])
    await w.find('.tm__mode select').setValue('probability')
    const fills = w.findAll('.tm__cell .tm__fill').map((f) => f.attributes('style'))
    expect(fills.some((f) => f.includes('color-mix'))).toBe(true)
  })

  it('says there is nothing to show without a model', () => {
    const w = mount(TreeMap, { props: { tree: null }, global: { plugins: [i18n] } })
    expect(w.find('.tm__empty').exists()).toBe(true)
  })

  it('offers to colour by module and by use only when the line has them', () => {
    const plain = make()
    expect(plain.findAll('.tm__mode option').map((o) => o.attributes('value'))).toEqual(['group', 'role', 'probability'])
    const w = mount(TreeMap, {
      props: { tree: featureTree(UVL), products: 4, index: { Screen: { owner: 'file:registry/modules/screens', used: 4 }, Battery: { owner: 'spl', used: 0 }, Camera: { owner: 'file:registry/modules/cams', used: 1 } } },
      global: { plugins: [i18n] },
    })
    expect(w.findAll('.tm__mode option').map((o) => o.attributes('value'))).toEqual(['group', 'role', 'probability', 'owner', 'usage'])
  })

  it('colours a feature no product chooses differently, and says how many choose the others', async () => {
    const w = mount(TreeMap, { props: { tree: featureTree(UVL), products: 4, index: { Screen: { used: 4 }, Battery: { used: 0 } } }, global: { plugins: [i18n] }, })
    await w.find('.tm__mode select').setValue('usage')
    const fill = (name) => w.findAll('.tm__cell').find((c) => c.attributes('title').startsWith(name)).find('.tm__fill').attributes('style')
    expect(fill('Battery')).toContain('--status-warn')
    expect(fill('Screen')).toContain('--chart-3')
    expect(w.findAll('.tm__cell').find((c) => c.attributes('title').startsWith('Screen')).attributes('title')).toContain('in 4 of 4 products')
    expect(w.find('.tm__legend').text()).toContain('in no product')
  })
})
