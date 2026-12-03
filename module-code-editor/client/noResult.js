import { featuresOfCondition } from './productProvenance.js'

const featureState = (code, active) => featuresOfCondition(code).map((name) => ({ name, on: active.has(name) }))

export const ignoredBy = (path, ignore = []) => {
  const parts = String(path ?? '').split('/')
  return (Array.isArray(ignore) ? ignore : []).find((entry) => typeof entry === 'string' && parts.includes(entry)) ?? null
}

const headerCode = (text, start = '/*%', end = '%*/') => {
  const first = String(text ?? '').replace(/^﻿/, '')
  if (!first.startsWith(`${start}@`)) return null
  const close = first.indexOf(end, start.length + 1)
  return close < 0 ? null : first.slice(start.length + 1, close).trim()
}

const blocking = (block, blocks) => {
  if ((block.kind === 'if' || block.kind === 'elseif') && block.value === 'false') return true
  if (block.kind === 'else' || block.kind === 'elseif') {
    const previous = blocks.find((other) => other.marker === block.prev)
    if (previous?.value === 'true') return true
  }
  return block.hits === 0
}

export const whyNoResult = ({ path, result, templateText = '', delimiters = ['/*%', '%*/'], ignore = [], active = new Set() }) => {
  const pattern = ignoredBy(path, ignore)
  if (pattern) return { kind: 'ignored', pattern }
  if (!result) return null
  if (!result.ok) return { kind: 'error', phase: result.error?.phase, message: result.error?.message, line: result.error?.line }
  if (Array.isArray(result.made) && !result.made.length) {
    const code = headerCode(templateText, ...delimiters) ?? ''
    return { kind: 'header', line: 1, code, features: featureState(code, active) }
  }
  const output = (result.outputs ?? []).find((o) => o.empty) ?? null
  if (!output && (result.outputs ?? []).length) return null
  const blocks = output?.provenance?.blocks ?? []
  const stopped = blocks.filter((block) => blocking(block, blocks))
  const outermost = stopped.filter((block) => !stopped.some((other) => other !== block && other.startLine < block.startLine && block.endLine <= other.endLine))
  if (outermost.length) {
    return {
      kind: 'conditions',
      blocks: outermost.map((block) => ({
        kind: block.kind,
        condition: block.condition ?? null,
        line: block.startLine,
        features: featureState(block.condition, active),
        previous: block.kind === 'else' || block.kind === 'elseif' ? blocks.find((other) => other.marker === block.prev)?.startLine ?? null : null,
      })),
    }
  }
  return { kind: 'blank' }
}
