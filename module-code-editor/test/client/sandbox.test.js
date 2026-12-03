import { describe, it, expect } from 'vitest'
import { evaluate } from '../../client/sandbox.js'

const transformation = `module.exports = function (input) {
  return { features: input.features, data: { statics: (input.models && input.models.statics) || [], name: shout(input.basicData.name) } }
}
function shout(s) { return s.toUpperCase() }`

describe('the conditions of the annotations, as the engine works them out', () => {
  it('runs the transformation and reads feature and data, with the helpers', () => {
    const result = evaluate({
      transformation,
      extraJs: 'function hasPage(data, id) { return data.statics.some(function (s) { return s.id === id }) }',
      spec: { basicData: { name: 'trial' }, features: ['GUI_StaticPages', 'Group.Leaf'], models: { statics: [{ id: 'Home' }] } },
      conditions: ["!feature.GUI_StaticPages || data.statics.find(s => s.id == 'Home') == undefined", "hasPage(data, 'About')", 'feature.Group.Leaf', 'data.name === "TRIAL"', 'entity.abstract'],
    })
    expect(result.ok).toBe(true)
    expect(result.values).toEqual({
      "!feature.GUI_StaticPages || data.statics.find(s => s.id == 'Home') == undefined": false,
      "hasPage(data, 'About')": false,
      'feature.Group.Leaf': true,
      'data.name === "TRIAL"': true,
      'entity.abstract': null,
    })
  })

  it('says why when the transformation fails', () => {
    const result = evaluate({ transformation: 'module.exports = function () { throw new Error("broken") }', spec: { features: [] }, conditions: ['true'] })
    expect(result).toMatchObject({ ok: false, error: 'broken' })
  })
})
