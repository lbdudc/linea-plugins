import { test, expect, afterEach } from 'vitest'
import { mount, enableAutoUnmount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import FileTree from '../../client/FileTree.vue'
import { buildTree } from '../../client/tree.js'
import messages from '../../client/messages.js'

const nodes = buildTree(['src/platform/config.json', 'src/platform/code/a.java', 'README.md'])
enableAutoUnmount(afterEach)

const plugins = [createI18n({ legacy: false, locale: 'es', messages })]

test('a click on a folder chooses it as the place for new files, and a click on a file opens it', async () => {
  const wrapper = mount(FileTree, { props: { nodes }, global: { plugins } })
  await wrapper.findAll('[data-test="tree-folder"]')[0].trigger('click')
  expect(wrapper.emitted('select-folder')).toEqual([['src']])
  await wrapper.findAll('[data-test="tree-file"]').find((row) => row.text().includes('README.md')).trigger('click')
  expect(wrapper.emitted('open')).toEqual([['README.md']])
})

test('the chosen folder is marked, also deep in the tree', async () => {
  const wrapper = mount(FileTree, { props: { nodes, selectedFolder: 'src/platform/code' }, global: { plugins } })
  const marked = wrapper.findAll('.tree__row--folder-selected')
  expect(marked).toHaveLength(1)
  expect(marked[0].text()).toContain('code')
  const nested = wrapper.findAll('[data-test="tree-folder"]').find((row) => row.text().includes('platform'))
  await nested.trigger('click')
  expect(wrapper.emitted('select-folder')).toEqual([['src/platform']])
})
