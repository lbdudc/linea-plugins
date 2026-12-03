import tls from 'node:tls';

/**
 * Trusts the certificates the operating system trusts, besides Node's own list. Where something between this service and the AI API
 * re-signs HTTPS (an antivirus that scans it, a company proxy), the system trusts that signer and Node does not, and every call to the
 * model fails with "Connection error." (SELF_SIGNED_CERT_IN_CHAIN), though `curl` works. Imported first by index.js.
 *
 * Node 22.19+/24 can do it in place; on an older Node nothing changes (start it with NODE_USE_SYSTEM_CA=1 there, or set
 * NODE_EXTRA_CA_CERTS). AGENTS_SYSTEM_CA=off leaves Node's own list alone.
 */
if ((process.env.AGENTS_SYSTEM_CA ?? '').trim().toLowerCase() !== 'off'
  && typeof tls.setDefaultCACertificates === 'function' && typeof tls.getCACertificates === 'function') {
  try {
    tls.setDefaultCACertificates([...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])]);
  } catch (error) {
    console.warn('[agents] could not add the system certificates:', error?.message ?? error);
  }
}
