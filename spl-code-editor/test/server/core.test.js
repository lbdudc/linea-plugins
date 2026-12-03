import { test, expect } from 'vitest'
import { createCore } from '../../server/core.js'

test('a call LINEA does not answer in time is a 504 that says so', async () => {
  const fetchImpl = (url, { signal }) => new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason)) })
  const core = createCore({ baseUrl: () => 'http://linea', fetchImpl, timeoutMs: 20 })
  await expect(core.post('Bearer x', '/lines/1/derive-trial', {})).rejects.toMatchObject({ status: 504, message: 'LINEA did not answer within 0 s' })
})

test('the answer and the errors of LINEA come back as they are', async () => {
  const fetchImpl = async (url, init) => ({ ok: url.endsWith('/ok'), status: url.endsWith('/ok') ? 200 : 409, text: async () => JSON.stringify(url.endsWith('/ok') ? { auth: init.headers.Authorization } : { error: 'nope' }) })
  const core = createCore({ baseUrl: () => 'http://linea', fetchImpl })
  expect(await core.get('Bearer x', '/ok')).toEqual({ auth: 'Bearer x' })
  await expect(core.get('Bearer x', '/bad')).rejects.toMatchObject({ status: 409, message: 'nope' })
})
