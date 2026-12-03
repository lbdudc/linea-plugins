import { describe, it, expect } from 'vitest'
import { deriveAll, isTemplate } from '../../client/fullDerive.js'

const D = ['/*%', '%*/']
const texts = {
  'src/platform/code/a.js': 'plain',
  'src/platform/code/b.js': '/*% if (feature.X) { %*/b/*% } %*/',
  'src/platform/code/c.js': '/*% boom() %*/',
  'src/platform/code/logo.png': null,
}
const base = (over = {}) => ({
  paths: Object.keys(texts),
  read: async (path) => texts[path],
  delimitersOf: () => D,
  targetOf: (path) => path.replace('src/platform/code/', ''),
  run: async (input) => (input.text.includes('boom')
    ? { ok: false, error: { phase: 'run', message: 'boom is not defined', line: 1 } }
    : { ok: true, outputs: [{ path: input.fileName, empty: false }] }),
  ...over,
})

describe('deriving every file of the product', () => {
  it('knows a template by its delimiters', () => {
    expect(isTemplate('a /*% x %*/', D)).toBe(true)
    expect(isTemplate('plain', D)).toBe(false)
    expect(isTemplate(null, D)).toBe(false)
  })

  it('runs only the templates and counts the files the rest copy', async () => {
    const ran = []
    const result = await deriveAll(base({ run: async (input) => { ran.push(input.fileName); return { ok: true, outputs: [{ empty: false }] } } }))
    expect(ran.sort()).toEqual(['b.js', 'c.js'])
    expect(result).toMatchObject({ ok: true, files: 4, templates: 2, errors: [] })
  })

  it('says which files fail and why', async () => {
    const result = await deriveAll(base())
    expect(result.ok).toBe(false)
    expect(result.errors).toEqual([{ path: 'src/platform/code/c.js', phase: 'run', message: 'boom is not defined', hint: '', line: 1 }])
  })

  it('gives the folder and the name of what it runs', async () => {
    let seen
    await deriveAll(base({ paths: ['src/platform/code/x/y/b.js'], read: async () => texts['src/platform/code/b.js'], run: async (input) => { seen = input; return { ok: true, outputs: [] } } }))
    expect(seen).toMatchObject({ fileName: 'b.js', basePath: 'x/y', debug: false })
  })

  it('copies images and fonts without reading them', async () => {
    const asked = []
    const result = await deriveAll(base({ read: async (path) => { asked.push(path); return texts[path] } }))
    expect(asked).not.toContain('src/platform/code/logo.png')
    expect(result.files).toBe(3)
  })

  it('stops when asked', async () => {
    let stop = false
    const result = await deriveAll(base({ onProgress: ({ phase }) => { if (phase === 'run') stop = true }, stopped: () => stop }))
    expect(result).toEqual({ cancelled: true })
  })
})
