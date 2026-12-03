import ModuleCodeEditor from './ModuleCodeEditor.vue'
import { setApi, setRouter, setSettings } from './api.js'
import messages from './messages.js'

export default {
  register(ui) {
    setApi(ui.api)
    setRouter(ui.router)
    setSettings(ui.settings)
    ui.addI18n(messages)
    ui.addSlot('package.tabs', ModuleCodeEditor, {
      id: 'module-code-editor',
      label: { en: 'Code', es: 'Código', gl: 'Código' },
      order: 40,
      when: ({ kind }) => kind === 'module',
    })
  },
}
