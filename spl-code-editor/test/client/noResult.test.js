import { describe, it, expect } from 'vitest'
import { execute } from '../../client/sandbox.js'
import { ignoredBy, whyNoResult } from '../../client/noResult.js'

const D = ['/*%', '%*/']
const run = (text, features) => execute({ text, fileName: 'f.js', delimiters: D, features, data: {}, debug: true })
const why = (text, features) => whyNoResult({ path: 'code/f.js', result: run(text, features), templateText: text, delimiters: D, active: new Set(features) })

describe('why a file comes out with no result', () => {
  it('says when the header asks for no file, with the features it reads', () => {
    const text = '/*%@ return feature.Maps ? [{ fileName }] : [] %*/\nconst map = 1\n'
    expect(why(text, [])).toEqual({ kind: 'header', line: 1, code: 'return feature.Maps ? [{ fileName }] : []', features: [{ name: 'Maps', on: false }] })
    expect(why(text, ['Maps'])).toBeNull()
  })

  it('names the outermost conditions that left everything out', () => {
    const text = ['/*% if (feature.Maps) { %*/', '/*% if (feature.Layers) { %*/', 'layers', '/*% } %*/', '/*% } %*/', ''].join('\n')
    const answer = why(text, ['Layers'])
    expect(answer.kind).toBe('conditions')
    expect(answer.blocks).toEqual([{ kind: 'if', condition: 'feature.Maps', line: 1, features: [{ name: 'Maps', on: false }], previous: null }])
  })

  it('tells an else that did not run because the condition before it was true', () => {
    const text = ['/*% if (feature.A) { %*/', '', '/*% } else { %*/', 'b', '/*% } %*/', ''].join('\n')
    const answer = why(text, ['A'])
    expect(answer.kind).toBe('conditions')
    expect(answer.blocks.map((b) => [b.kind, b.line, b.previous])).toEqual([['else', 3, 1]])
  })

  it('says when the template has nothing to write and when the file is ignored', () => {
    expect(why('   \n', [])).toEqual({ kind: 'blank' })
    expect(ignoredBy('code/node_modules/x.js', ['node_modules'])).toBe('node_modules')
    expect(whyNoResult({ path: 'code/tmp/a.js', ignore: ['tmp'], result: null })).toEqual({ kind: 'ignored', pattern: 'tmp' })
  })

  it('gives nothing when the file does have a result', () => {
    expect(why('hello\n', [])).toBeNull()
  })
})
