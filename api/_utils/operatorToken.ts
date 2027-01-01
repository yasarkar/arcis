// api/_utils/operatorToken.ts
//
// Shared-secret check for operator-only parts of public endpoints. Fail-closed: without a configured
// secret nobody passes, whatever the request carries.

import { createHash, timingSafeEqual } from 'node:crypto'

const digest = (value: string) => createHash('sha256').update(value).digest()

/** True when the request header carries the secret that `envName` holds. */
export function hasOperatorToken(req: Request, headerName: string, envName: string): boolean {
  const expected = String(process.env[envName] ?? '').trim()
  const provided = (req.headers.get(headerName) || '').trim()
  // Digests have one length, so the comparison reveals neither the content nor the length.
  return Boolean(expected && provided) && timingSafeEqual(digest(provided), digest(expected))
}
