import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import ColumnChart from '../../client/ColumnChart.vue'
import ShareBar from '../../client/ShareBar.vue'

const items = [{ label: '0', value: 1 }, { label: '1', value: 6, note: 'Level 1' }, { label: '2', value: 4 }]

describe('the column chart', () => {
  it('draws a column per value, as tall as it is, and writes the value of the tallest only', () => {
    const w = mount(ColumnChart, { props: { title: 'Features per level', items, unit: 'features' } })
    const cols = w.findAll('.cc__col')
    expect(cols).toHaveLength(3)
    // the axis goes to 10 (the next round number over 6)
    expect(cols[1].attributes('style')).toContain('block-size: 60%')
    expect(w.findAll('.cc__val')).toHaveLength(1)
    expect(w.find('.cc__val').text()).toBe('6')
    expect(w.find('.cc__title').text()).toBe('Features per level')
  })

  it('shows a tooltip on the column the pointer is on, or that has focus, and not otherwise', async () => {
    const w = mount(ColumnChart, { props: { title: 't', items, unit: 'features' } })
    expect(w.find('.cc__tip').exists()).toBe(false)
    await w.findAll('.cc__slot')[1].trigger('mouseenter')
    expect(w.find('.cc__tip').text()).toContain('6 features')
    expect(w.find('.cc__tip').text()).toContain('Level 1')
    await w.find('.cc__cols').trigger('mouseleave')
    expect(w.find('.cc__tip').exists()).toBe(false)
    await w.findAll('.cc__slot')[2].trigger('focus')
    expect(w.find('.cc__tip').text()).toContain('4 features')
  })

  it('has the same numbers as a table, and every column is named for a screen reader', () => {
    const w = mount(ColumnChart, { props: { title: 't', items, unit: 'features', labelHeading: 'Level' } })
    expect(w.findAll('tbody tr').map((r) => r.text())).toEqual(['01', '16', '24'])
    expect(w.findAll('.cc__slot')[1].attributes('aria-label')).toBe('1: 6 features')
  })

  it('labels every nth column when there are many, and has nothing to draw for nothing', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ label: String(i), value: i + 1 }))
    const w = mount(ColumnChart, { props: { title: 't', items: many } })
    expect(w.findAll('.cc__x').filter((x) => x.text()).length).toBe(10)
    expect(mount(ColumnChart, { props: { title: 't', items: [{ label: 'a', value: 0 }] } }).find('.cc__empty').exists()).toBe(true)
  })
})

describe('the share bar', () => {
  const parts = [{ label: 'Mandatory', value: 6, color: 'red' }, { label: 'Optional', value: 2, color: 'blue' }, { label: 'Or', value: 0, color: 'green' }]

  it('draws the parts that have something, in the order given, and a legend with all of them', () => {
    const w = mount(ShareBar, { props: { title: 'Groups', parts, unit: 'features' } })
    expect(w.findAll('.sb__part')).toHaveLength(2)
    expect(w.findAll('.sb__part')[0].attributes('style')).toContain('flex-grow: 6')
    expect(w.findAll('.sb__legend li')).toHaveLength(3)
    expect(w.findAll('.sb__legend li')[0].text()).toContain('75%')
    expect(w.findAll('.sb__legend li')[2].classes()).toContain('sb__none')
  })

  it('has nothing to draw when everything is 0', () => {
    expect(mount(ShareBar, { props: { title: 'Groups', parts: [{ label: 'a', value: 0, color: 'red' }] } }).find('.sb__empty').exists()).toBe(true)
  })
})
