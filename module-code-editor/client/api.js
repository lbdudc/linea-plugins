let http = null
export let router = null
export let settings = { maxFileKb: 512 }

export const setApi = (api) => { http = api }
export const setRouter = (value) => { router = value }
export const setSettings = (value) => { settings = { ...settings, ...(value ?? {}) } }

const base = (id) => `/packages/module/${encodeURIComponent(id)}`
const repo = (id) => `${base(id)}/repo`

export const decode = (b64 = '') => new TextDecoder('utf-8').decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))

export const moduleApi = {
  packages: () => http.get('/packages/module').then((r) => (Array.isArray(r.data) ? r.data : [])),
  info: (id) => http.get(repo(id)).then((r) => r.data),
  branches: (id) => http.get(`${repo(id)}/branches`).then((r) => r.data),
  createBranch: (id, branch, ref) => http.post(`${repo(id)}/branches`, { branch, ref }).then((r) => r.data),
  files: (id, ref) => http.get(`${repo(id)}/files`, { params: { ref } }).then((r) => r.data),
  file: (id, path, ref) => http.get(`${repo(id)}/file`, { params: { path, ref } }).then((r) => r.data),
  commit: (id, branch, message, actions) => http.post(`${repo(id)}/commits`, { branch, message, actions }).then((r) => r.data),
  trial: (id, body) => http.post(`${base(id)}/trial`, body).then((r) => r.data),
  derive: (id, body) => http.post(`${base(id)}/derive-trial`, body).then((r) => r.data),
  checkModels: (id, body) => http.post(`${base(id)}/check-trial`, body).then((r) => r.data),
}

export const messageOf = (error) => error?.response?.data?.error ?? error?.response?.data?.message ?? error?.message ?? String(error)
