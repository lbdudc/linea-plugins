import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import messages from '../../client/messages.js'
import FeatureOutline from '../../client/FeatureOutline.vue'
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
const make = (index = {}) => mount(FeatureOutline, { props: { tree: featureTree(UVL), index }, global: { plugins: [i18n] } })
const names = (w) => w.findAll('.fo__name').map((n) => n.text())

describe('the outline of the feature tree', () => {
  it('starts with the root and its features open, indented under their parents', () => {
    const w = make()
    expect(names(w)).toEqual(['Phones', 'Screen', 'Lcd', 'Oled', 'Battery', 'Camera'])
    expect(w.findAll('.fo__row')[1].attributes('aria-level')).toBe('2')
    expect(w.findAll('.fo__row')[2].attributes('aria-level')).toBe('3')
  })

  it('closes and opens a feature, and all of them at once', async () => {
    const w = make()
    await w.findAll('.fo__row')[1].find('.fo__chev').trigger('click')
    expect(names(w)).toEqual(['Phones', 'Screen', 'Battery', 'Camera'])
    // collapse all leaves the root open, to its own features
    await w.findAll('.fo__link')[1].trigger('click')
    expect(names(w)).toEqual(['Phones', 'Screen', 'Battery', 'Camera'])
    await w.findAll('.fo__row')[0].find('.fo__chev').trigger('click')
    expect(names(w)).toEqual(['Phones'])
    await w.findAll('.fo__link')[0].trigger('click')
    expect(names(w)).toContain('Oled')
  })

  it('opens the way to what a search finds, and marks it', async () => {
    const w = make()
    await w.find('input').setValue('oled')
    expect(names(w)).toEqual(['Phones', 'Screen', 'Oled'])
    expect(w.find('.fo__name--hit').text()).toBe('Oled')
    await w.find('input').setValue('zzz')
    expect(w.find('.fo__empty').exists()).toBe(true)
  })

  it('says how many features are under one, what it is, and how likely it is', () => {
    const w = make({ Screen: { group: 'mandatory', roles: ['core'], probability: 1 }, Camera: { group: 'optional', roles: ['dead'], probability: 0.25 } })
    const row = (name) => w.findAll('.fo__row').find((r) => r.find('.fo__name').text() === name)
    expect(row('Screen').find('.fo__count').text()).toBe('2')
    expect(row('Screen').find('.fo__mark').attributes('title')).toBe('Core')
    expect(row('Camera').find('.fo__mark').attributes('title')).toBe('Dead')
    expect(row('Camera').text()).toContain('25%')
  })

  it('shows a feature in the diagram when its name is clicked', async () => {
    const w = make()
    await w.findAll('.fo__name')[4].trigger('click')
    expect(w.emitted('reveal')).toEqual([['Battery']])
  })
})
