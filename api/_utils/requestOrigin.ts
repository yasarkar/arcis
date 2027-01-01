// api/_utils/requestOrigin.ts
//
// Same-origin check for routes that set or read a session cookie. `SameSite=Strict` keeps the cookie
// out of cross-site requests, but it does not stop another site from making the browser STORE one
// that the response sets, so the route has to look at where the request came from.

function hostOf(value: string): string {
  try {
    return new URL(value).host.toLowerCase()
  } catch {
    return ''
  }
}

/** Explicitly trusted origins, the same allowlist that `server.ts` uses for CORS. */
function configuredOrigins(): string[] {
  const env = typeof process !== 'undefined' ? process.env?.CORS_ORIGIN : undefined
  return String(env || '').split(',').map((origin) => origin.trim().toLowerCase()).filter(Boolean)
}

/**
 * True when a browser request comes from the app itself. Browsers send `Origin` with every POST; a
 * request with neither `Origin` nor `Sec-Fetch-Site` has no browser, and so no victim, behind it.
 * Only the host is compared: behind a TLS-terminating proxy this process sees `http`.
 */
export function isSameOriginRequest(req: Request): boolean {
  const origin = (req.headers.get('origin') || '').trim().toLowerCase()
  if (origin) {
    const host = hostOf(origin)
    if (!host) return false
    return host === hostOf(req.url) ||
      host === (req.headers.get('host') || '').trim().toLowerCase() ||
      configuredOrigins().includes(origin)
  }
  const site = (req.headers.get('sec-fetch-site') || '').trim().toLowerCase()
  return !site || site === 'same-origin' || site === 'none'
}

export function hasJsonContentType(req: Request): boolean {
  return /^application\/json\s*(;|$)/i.test((req.headers.get('content-type') || '').trim())
}
