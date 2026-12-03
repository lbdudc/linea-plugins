import { test, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import FeatureTreeView from '../../client/FeatureTreeView.vue'
import { readTree } from '../../client/featureTree.js'
import messages from '../../client/messages.js'

const MODEL = `featuremodel Shop
feature Shop {
  optional {
    feature Users {
      or { feature ByEmail feature ByAdmin }
    }
  }
  mandatory { feature Catalog }
}
`

const i18n = () => createI18n({ legacy: false, locale: 'es', messages })

const mountTree = (initial = []) => {
  const chosen = ref(new Set(initial))
  const Host = defineComponent({
    setup: () => () => h(FeatureTreeView, {
      tree: readTree(MODEL),
      chosen: chosen.value,
      here: ['Users'],
      onToggle: (name) => {
        const next = new Set(chosen.value)
        if (next.has(name)) next.delete(name); else next.add(name)
        chosen.value = next
      },
    }),
  })
  return { wrapper: mount(Host, { global: { plugins: [i18n()] } }), chosen }
}

const box = (wrapper, name) => wrapper.findAll('[data-test="ft-row"]').find((row) => row.text().includes(name)).find('input')

test('clicking a feature ticks it, and clicking it again unticks it', async () => {
  const { wrapper, chosen } = mountTree()
  expect(box(wrapper, 'Users').element.checked).toBe(false)

  await box(wrapper, 'Users').setValue(true)
  await new Promise((resolve) => setTimeout(resolve))
  expect([...chosen.value]).toEqual(['Users'])
  expect(box(wrapper, 'Users').element.checked).toBe(true)

  await box(wrapper, 'Users').setValue(false)
  await new Promise((resolve) => setTimeout(resolve))
  expect([...chosen.value]).toEqual([])
  expect(box(wrapper, 'Users').element.checked).toBe(false)
})

test('a feature the selection implies stays ticked when it is clicked, and becomes chosen', async () => {
  const { wrapper, chosen } = mountTree(['ByEmail'])
  expect(box(wrapper, 'Users').element.checked).toBe(true)
  expect(wrapper.text()).toContain('implícita')

  await box(wrapper, 'Users').setValue(false)
  await new Promise((resolve) => setTimeout(resolve))
  expect([...chosen.value].sort()).toEqual(['ByEmail', 'Users'])
  expect(box(wrapper, 'Users').element.checked).toBe(true)
})

test('the features the open file uses carry the chip, and the groups say what they ask for', () => {
  const { wrapper } = mountTree(['Users'])
  const users = wrapper.findAll('[data-test="ft-row"]').find((row) => row.text().includes('Users'))
  expect(users.text()).toContain('aquí')
  expect(wrapper.text()).toContain('or · al menos una')
  expect(wrapper.find('[data-test="ft-problems"]').text()).toContain('Users: elige al menos una (0 elegidas)')
})

test('another file opens the groups that hold the features it uses', async () => {
  const here = ref([])
  const Host = defineComponent({ setup: () => () => h(FeatureTreeView, { tree: readTree(MODEL), chosen: new Set(), here: here.value }) })
  const wrapper = mount(Host, { global: { plugins: [i18n()] } })
  await wrapper.findAll('[data-test="ft-row"]').find((row) => row.find('.ftv__name').text() === 'Users').find('.ftv__toggle').trigger('click')
  expect(wrapper.text()).not.toContain('ByAdmin')
  here.value = ['ByAdmin']
  await new Promise((resolve) => setTimeout(resolve))
  expect(wrapper.text()).toContain('ByAdmin')
  expect(wrapper.findAll('[data-test="ft-row"]').find((row) => row.text().includes('ByAdmin')).text()).toContain('aquí')
})

test('the features a choice is waiting for are shown in red with the chip, and opened', async () => {
  const Host = defineComponent({ setup: () => () => h(FeatureTreeView, { tree: readTree(MODEL), chosen: new Set(['Users']), here: [] }) })
  const wrapper = mount(Host, { global: { plugins: [i18n()] } })
  await new Promise((resolve) => setTimeout(resolve))
  const needed = wrapper.findAll('.ftv__row--needed').map((row) => row.text())
  expect(needed).toHaveLength(2)
  expect(needed[0]).toContain('ByEmail')
  expect(needed[1]).toContain('ByAdmin')
  expect(wrapper.findAll('[data-test="ft-needed"]')).toHaveLength(2)
})

test('what LINEA says is missing is shown the same way', async () => {
  const Host = defineComponent({ setup: () => () => h(FeatureTreeView, { tree: readTree(MODEL), chosen: new Set(), here: [], needed: ['Users'] }) })
  const wrapper = mount(Host, { global: { plugins: [i18n()] } })
  await new Promise((resolve) => setTimeout(resolve))
  expect(wrapper.findAll('.ftv__row--needed').map((row) => row.find('.ftv__name').text())).toEqual(['Users'])
  expect(wrapper.find('.ftv__row--needed [data-test="ft-needed"]').text()).toBe('elige')
})

test('a feature the model makes mandatory is marked required and cannot be unticked', async () => {
  const { wrapper, chosen } = mountTree()
  const catalog = wrapper.findAll('[data-test="ft-row"]').find((row) => row.find('.ftv__name').text() === 'Catalog')
  expect(catalog.find('[data-test="ft-forced"]').text()).toBe('obligatoria')
  expect(catalog.find('input').element.checked).toBe(true)
  expect(catalog.find('input').attributes('disabled')).toBeDefined()
  expect(catalog.find('label').attributes('title')).toContain('todos los productos')
  expect([...chosen.value]).toEqual([])
})

test('an implied feature says which ticked features bring it in', () => {
  const { wrapper } = mountTree(['ByEmail', 'ByAdmin'])
  const users = wrapper.findAll('[data-test="ft-row"]').find((row) => row.find('.ftv__name').text() === 'Users')
  expect(users.find('[data-test="ft-implied"]').text()).toBe('implícita por ByEmail, ByAdmin')
  expect(users.find('label').attributes('title')).toContain('ByEmail, ByAdmin')
  expect(users.find('input').attributes('disabled')).toBeUndefined()
})

test('a feature that cannot be changed carries no chip, although the open file uses it', () => {
  const Host = defineComponent({ setup: () => () => h(FeatureTreeView, { tree: readTree(MODEL), chosen: new Set(), here: ['Shop', 'Catalog', 'Users'] }) })
  const wrapper = mount(Host, { global: { plugins: [i18n()] } })
  const row = (name) => wrapper.findAll('[data-test="ft-row"]').find((r) => r.find('.ftv__name').text() === name)
  expect(row('Catalog').find('.ftv__here').exists()).toBe(false)
  expect(row('Shop').find('.ftv__here').exists()).toBe(false)
  expect(row('Users').find('.ftv__here').text()).toBe('aquí')
})
