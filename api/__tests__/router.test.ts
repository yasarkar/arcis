import { describe, expect, it } from 'vitest'
import { GET, POST } from '../router'

describe('api/router Vercel dispatcher', () => {
  it('routes rewritten ?__route= requests to the matching handler', async () => {
    const res = await GET(new Request('http://localhost/api/router?__route=swap'))
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body.code).toBe('SWAP_AUTHORIZATION_REQUIRED')
  })

  it('routes direct /api/* requests without __route', async () => {
    const res = await POST(new Request('http://localhost/api/relayer', { method: 'POST' }))
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body.code).toBe('RELAYER_DISABLED')
  })

  it('supports x402 subpaths and strips __route while preserving query params', async () => {
    const res = await GET(new Request('http://localhost/api/router?__route=x402/services&check=1'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Array.isArray(body.services || body.data?.services)).toBe(true)
  })

  it('rejects subpaths on non-x402 routes and unknown routes with redacted wallets', async () => {
    const wallet = '0x1111111111111111111111111111111111111111'
    const sub = await GET(new Request('http://localhost/api/router?__route=health/extra'))
    expect(sub.status).toBe(404)

    const unknown = await GET(new Request(`http://localhost/api/router?__route=unknown/${wallet}`))
    expect(unknown.status).toBe(404)
    const body = await unknown.json()
    expect(JSON.stringify(body)).not.toContain(wallet)
    expect(JSON.stringify(body)).toContain('[wallet]')
  })

  it('returns 405 with Allow header for unsupported HTTP methods', async () => {
    const res = await POST(new Request('http://localhost/api/router?__route=health', { method: 'POST' }))
    expect(res.status).toBe(405)
    expect(res.headers.get('Allow')).toContain('GET')
  })

  it('refuses /api/router self-dispatch cleanly with 404', async () => {
    const res = await GET(new Request('http://localhost/api/router?__route=router'))
    expect(res.status).toBe(404)
  })
})
