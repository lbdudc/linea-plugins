// LINEA's own API as the person asking: the plugin has no git host and no token of its own, it forwards the request's authorization.

export const CALL_TIMEOUT_MS = 180_000;

export const createCore = ({ baseUrl, fetchImpl = globalThis.fetch, timeoutMs = CALL_TIMEOUT_MS }) => {
  const call = async (auth, method, path, body) => {
    let response;
    try {
      response = await fetchImpl(`${baseUrl()}/api${path}`, {
        method,
        headers: { Authorization: auth, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw Object.assign(new Error(`LINEA did not answer within ${Math.round(timeoutMs / 1000)} s`), { status: 504 });
      throw error;
    }
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!response.ok) throw Object.assign(new Error(data?.error ?? data?.message ?? `LINEA answered ${response.status}`), { status: response.status, body: data });
    return data;
  };
  return { get: (auth, path) => call(auth, 'GET', path), post: (auth, path, body) => call(auth, 'POST', path, body) };
};

export const queryOf = (params) => `?${new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')).toString()}`;
