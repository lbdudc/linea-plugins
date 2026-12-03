// Where a template runs: a frame with no way into the page. The templates of a repository are code somebody else may have written, so
// they never run in the page itself: the frame has an opaque origin (no session, no storage, no access to LINEA), no network, and it is
// thrown away when it takes too long.
import { execute } from './sandbox.js'

const FRAME_CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'"
const failure = (phase, message) => ({ ok: false, outputs: [], marks: {}, trace: [], error: { phase, message } })
const tooLong = (timeout) => failure('timeout', `the template took more than ${Math.round(timeout / 1000)} s (an endless loop?)`)

const frameDoc = () => `<!doctype html><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}"><script>
const execute = ${execute.toString()};
addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'run') return;
  const id = event.data.id;
  try { parent.postMessage({ type: 'result', id, result: JSON.parse(JSON.stringify(execute(event.data.input))) }, '*'); }
  catch (error) { parent.postMessage({ type: 'failed', id, message: String(error && error.message || error) }, '*'); }
});
parent.postMessage({ type: 'ready' }, '*');
<\/script>`

const makeFrame = () => {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.display = 'none'
  frame.srcdoc = frameDoc()
  return frame
}

/** A frame kept for several runs (`run(input)`), made again when one takes over `timeout` ms; `close()` throws it away. */
export const openSandbox = () => {
  let frame = null
  let ready = null
  let waiting = null
  let seq = 0
  const onMessage = (event) => {
    if (!frame || event.source !== frame.contentWindow) return
    const msg = event.data ?? {}
    if (msg.type === 'ready') ready?.resolve()
    else if (waiting && msg.id === waiting.id) {
      const done = waiting
      waiting = null
      clearTimeout(done.timer)
      done.resolve(msg.type === 'result' ? msg.result : failure('run', msg.message))
    }
  }
  const drop = () => { frame?.remove(); frame = null; ready = null }
  const start = () => {
    let resolve
    ready = { promise: new Promise((r) => { resolve = r }), resolve: () => resolve() }
    frame = makeFrame()
    document.body.appendChild(frame)
  }
  window.addEventListener('message', onMessage)
  return {
    run: async (input, timeout = 8000) => {
      if (!frame) start()
      await ready.promise
      return new Promise((resolve) => {
        const id = ++seq
        const timer = setTimeout(() => { waiting = null; drop(); resolve(tooLong(timeout)) }, timeout)
        waiting = { id, resolve, timer }
        try { frame.contentWindow.postMessage({ type: 'run', id, input: JSON.parse(JSON.stringify(input)) }, '*') } catch (error) { clearTimeout(timer); waiting = null; resolve(failure('run', String(error.message ?? error))) }
      })
    },
    close: () => {
      if (waiting) { clearTimeout(waiting.timer); waiting.resolve(failure('run', 'cancelled')); waiting = null }
      drop()
      window.removeEventListener('message', onMessage)
    },
  }
}

/** Runs `execute(input)` in a sandboxed frame; answers its result, or `{ ok: false, error: { phase: 'timeout' } }` when it takes over `timeout` ms. */
export const runSandboxed = async (input, timeout = 8000) => {
  const sandbox = openSandbox()
  try { return await sandbox.run(input, timeout) } finally { sandbox.close() }
}
