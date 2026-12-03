export function evaluate(input) {
  let names = Array.isArray(input.spec && input.spec.features) ? input.spec.features : []
  let data = {}
  try {
    const mod = { exports: {} }
    new Function('module', 'exports', input.transformation || '')(mod, mod.exports)
    if (typeof mod.exports === 'function') {
      const product = mod.exports(Object.assign({}, input.spec || {}, { features: names })) || {}
      data = product.data || {}
      if (Array.isArray(product.features)) names = product.features
    }
  } catch (error) {
    return { ok: false, values: {}, error: String(error && error.message ? error.message : error) }
  }
  const features = {}
  for (const name of names) {
    const keys = String(name).split('.')
    let at = features
    keys.forEach((key, i) => {
      if (i === keys.length - 1) at[key] = true
      else {
        if (!at[key] || at[key] === true) at[key] = {}
        at = at[key]
      }
    })
  }
  const conditions = (input.conditions || []).filter((c) => typeof c === 'string')
  let results
  try {
    const run = new Function('feature', 'data', '__conditions', `${input.extraJs || ''}\nreturn __conditions.map(function (__c) { try { return Boolean(eval('(' + __c + ')')) } catch (__e) { return null } })`)
    results = run(features, data, conditions)
  } catch (error) {
    return { ok: false, values: {}, error: String(error && error.message ? error.message : error) }
  }
  const values = {}
  conditions.forEach((condition, i) => { values[condition] = results[i] })
  return { ok: true, values }
}

const FRAME_CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'"

const inFrame = (fn, input, timeout, failed) => new Promise((resolve) => {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.display = 'none'
  let settled = false
  let timer = null
  const finish = (result) => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    window.removeEventListener('message', onMessage)
    frame.remove()
    resolve(result)
  }
  const onMessage = (event) => {
    if (event.source !== frame.contentWindow) return
    const message = event.data ?? {}
    if (message.type === 'ready') {
      try {
        frame.contentWindow.postMessage({ type: 'run', input: JSON.parse(JSON.stringify(input)) }, '*')
      } catch (error) {
        finish(failed('run', String(error?.message ?? error)))
      }
    } else if (message.type === 'result') finish(message.result)
    else if (message.type === 'failed') finish(failed('run', message.message))
  }
  window.addEventListener('message', onMessage)
  timer = setTimeout(() => finish(failed('timeout', `${Math.round(timeout / 1000)} s`)), timeout)
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}"><script>
const run = ${fn.toString()};
addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'run') return;
  try { parent.postMessage({ type: 'result', result: JSON.parse(JSON.stringify(run(event.data.input))) }, '*'); }
  catch (error) { parent.postMessage({ type: 'failed', message: String(error && error.message || error) }, '*'); }
});
parent.postMessage({ type: 'ready' }, '*');
<\/script>`
  document.body.appendChild(frame)
})

export const runSandboxed = (input, timeout = 8000) => inFrame(evaluate, input, timeout, (phase, message) => ({ ok: false, values: {}, error: message, phase }))

export const runTemplate = (input, timeout = 8000) => import('./engine.js').then(({ execute }) => inFrame(execute, input, timeout, (phase, message) => ({ ok: false, outputs: [], marks: {}, trace: [], error: { phase, message } })))

export const openTemplateSandbox = () => {
  const failed = (phase, message) => ({ ok: false, outputs: [], marks: {}, trace: [], error: { phase, message } })
  let frame = null
  let ready = null
  let waiting = null
  let seq = 0
  let source = null
  const onMessage = (event) => {
    if (!frame || event.source !== frame.contentWindow) return
    const message = event.data ?? {}
    if (message.type === 'ready') ready?.resolve()
    else if (waiting && message.id === waiting.id) {
      const done = waiting
      waiting = null
      clearTimeout(done.timer)
      done.resolve(message.type === 'result' ? message.result : failed('run', message.message))
    }
  }
  const drop = () => { frame?.remove(); frame = null; ready = null }
  const start = () => {
    let resolve
    ready = { promise: new Promise((r) => { resolve = r }), resolve: () => resolve() }
    frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.setAttribute('aria-hidden', 'true')
    frame.style.display = 'none'
    frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}"><script>
const run = ${source};
addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'run') return;
  const id = event.data.id;
  try { parent.postMessage({ type: 'result', id, result: JSON.parse(JSON.stringify(run(event.data.input))) }, '*'); }
  catch (error) { parent.postMessage({ type: 'failed', id, message: String(error && error.message || error) }, '*'); }
});
parent.postMessage({ type: 'ready' }, '*');
<\/script>`
    document.body.appendChild(frame)
  }
  window.addEventListener('message', onMessage)
  return {
    run: async (input, timeout = 8000) => {
      if (!source) source = (await import('./engine.js')).execute.toString()
      if (!frame) start()
      await ready.promise
      return new Promise((resolve) => {
        const id = ++seq
        const timer = setTimeout(() => { waiting = null; drop(); resolve(failed('timeout', `${Math.round(timeout / 1000)} s`)) }, timeout)
        waiting = { id, resolve, timer }
        try { frame.contentWindow.postMessage({ type: 'run', id, input: JSON.parse(JSON.stringify(input)) }, '*') } catch (error) { clearTimeout(timer); waiting = null; resolve(failed('run', String(error?.message ?? error))) }
      })
    },
    close: () => {
      if (waiting) { clearTimeout(waiting.timer); waiting.resolve(failed('run', 'cancelled')); waiting = null }
      drop()
      window.removeEventListener('message', onMessage)
    },
  }
}
