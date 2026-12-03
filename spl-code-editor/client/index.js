import LineCodeEditor from './LineCodeEditor.vue'
import { setApi, setSettings } from './api'
import messages from './messages.js'

export default {
  register(ui) {
    setApi(ui.api)
    setSettings(ui.settings)
    ui.addI18n(messages)
    ui.addSlot('line.tabs', LineCodeEditor, {
      id: 'spl-code-editor',
      label: { en: 'Code', es: 'Código', gl: 'Código' },
      order: 40,
      when: ({ kind }) => kind === 'plain' || kind === 'project',
    })
  },
}
