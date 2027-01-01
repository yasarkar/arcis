// api/__tests__/trustedIp.test.ts
// ARC-007: forwarding headers are caller-controlled text unless a sanitizing edge replaced them.
// These pin the three postures — internal signature, sanitizing edge, and nothing — so a future
// refactor cannot quietly hand rate-limit buckets to a spoofed header.

import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  UNRESOLVED_CLIENT_IP,
  expressTrustProxy,
  extractTrustedClientIp,
  readTrustedProtocol,
  signInternalClientIpHeaders,
  trustedProxyHops,
} from '../_utils/trustedIp'

function requestWith(headers: Record<string, string>): Request {
  return new Request('http://localhost/api/faucet', { headers })
}

function signedRequest(clientIp: string, extra: Record<string, string> = {}): Request {
  const headers: Record<string, string> = { ...extra }
  signInternalClientIpHeaders(headers, clientIp)
  return requestWith(headers)
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('internal signature', () => {
  it('returns the adapter-observed IP and ignores any caller-supplied chain', () => {
    const ip = extractTrustedClientIp(signedRequest('203.0.113.9', { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }))
    expect(ip).toBe('203.0.113.9')
  })

  it('rejects a signed header whose value is not an IP literal', () => {
    const ip = extractTrustedClientIp(signedRequest('not-an-ip'))
    expect(ip).toBe(UNRESOLVED_CLIENT_IP)
  })
})

describe('signed protocol (ARC-020)', () => {
  it('strips a caller-supplied x-forwarded-proto and signs the observed scheme instead', () => {
    const headers: Record<string, string> = { 'x-forwarded-proto': 'https' }
    signInternalClientIpHeaders(headers, '203.0.113.9', 'http')

    expect(headers['x-forwarded-proto']).toBeUndefined()
    expect(readTrustedProtocol(requestWith(headers))).toBe('http')
  })

  it('reports https only when the adapter observed https', () => {
    const headers: Record<string, string> = {}
    signInternalClientIpHeaders(headers, '203.0.113.9', 'https')
    expect(readTrustedProtocol(requestWith(headers))).toBe('https')
  })

  it('never trusts an unsigned forwarding header', () => {
    expect(readTrustedProtocol(requestWith({ 'x-forwarded-proto': 'https' }))).toBeNull()
    expect(readTrustedProtocol(requestWith({ 'x-arcis-proto': 'https' }))).toBeNull()
  })

  it('accepts a single-value header from a sanitizing edge and rejects an ambiguous chain', () => {
    vi.stubEnv('VERCEL', '1')
    expect(readTrustedProtocol(requestWith({ 'x-forwarded-proto': 'https' }))).toBe('https')
    expect(readTrustedProtocol(requestWith({ 'x-forwarded-proto': 'https, http' }))).toBeNull()
    expect(readTrustedProtocol(requestWith({ 'x-forwarded-proto': 'gopher' }))).toBeNull()
  })
})

describe('no sanitizing edge', () => {
  it('never returns a caller-chosen address', () => {
    expect(extractTrustedClientIp(requestWith({ 'x-forwarded-for': '1.2.3.4' }))).toBe(UNRESOLVED_CLIENT_IP)
    expect(extractTrustedClientIp(requestWith({ 'x-real-ip': '1.2.3.4' }))).toBe(UNRESOLVED_CLIENT_IP)
    expect(extractTrustedClientIp(requestWith({ 'cf-connecting-ip': '1.2.3.4' }))).toBe(UNRESOLVED_CLIENT_IP)
    expect(extractTrustedClientIp(requestWith({ 'true-client-ip': '1.2.3.4' }))).toBe(UNRESOLVED_CLIENT_IP)
  })

  it('collapses every spoofed chain into one bucket', () => {
    const first = extractTrustedClientIp(requestWith({ 'x-forwarded-for': '10.0.0.1' }))
    const second = extractTrustedClientIp(requestWith({ 'x-forwarded-for': '10.0.0.2, 10.0.0.3' }))
    expect(first).toBe(second)
    expect(first).toBe(UNRESOLVED_CLIENT_IP)
  })

  it('does not treat a look-alike env value as a trusted edge', () => {
    vi.stubEnv('VERCEL', '0')
    vi.stubEnv('TRUST_PROXY_HEADERS', 'yes')
    expect(extractTrustedClientIp(requestWith({ 'x-forwarded-for': '1.2.3.4' }))).toBe(UNRESOLVED_CLIENT_IP)
  })
})

describe('sanitizing edge', () => {
  it('reads the hop its own edge appended, not caller-prepended entries (Vercel)', () => {
    vi.stubEnv('VERCEL', '1')
    expect(extractTrustedClientIp(requestWith({ 'x-forwarded-for': '6.6.6.6, 198.51.100.7' }))).toBe('198.51.100.7')
    // The same client behind a different spoofed prefix keeps the same bucket.
    expect(extractTrustedClientIp(requestWith({ 'x-forwarded-for': '7.7.7.7, 198.51.100.7' }))).toBe('198.51.100.7')
  })

  it('honors an operator-declared hop count', () => {
    vi.stubEnv('TRUST_PROXY_HEADERS', 'true')
    vi.stubEnv('TRUSTED_PROXY_HOPS', '2')
    expect(trustedProxyHops()).toBe(2)
    expect(extractTrustedClientIp(requestWith({ 'x-forwarded-for': '198.51.100.7, 10.0.0.1, 10.0.0.2' }))).toBe('10.0.0.1')
  })

  it('falls back to edge-provided single-value headers when no chain is present', () => {
    vi.stubEnv('VERCEL', '1')
    expect(extractTrustedClientIp(requestWith({ 'x-real-ip': '198.51.100.8' }))).toBe('198.51.100.8')
    expect(extractTrustedClientIp(requestWith({ 'cf-connecting-ip': '198.51.100.9' }))).toBe('198.51.100.9')
    expect(extractTrustedClientIp(requestWith({ 'true-client-ip': '198.51.100.10' }))).toBe('198.51.100.10')
  })

  it('ignores a junk hop instead of turning it into a bucket key', () => {
    vi.stubEnv('VERCEL', '1')
    expect(extractTrustedClientIp(requestWith({ 'x-forwarded-for': 'evil-value' }))).toBe(UNRESOLVED_CLIENT_IP)
    expect(extractTrustedClientIp(requestWith({ 'x-forwarded-for': 'evil-value', 'x-real-ip': '198.51.100.11' }))).toBe('198.51.100.11')
  })

  it('normalizes ports and accepts IPv6 literals', () => {
    vi.stubEnv('VERCEL', '1')
    expect(extractTrustedClientIp(requestWith({ 'x-forwarded-for': '198.51.100.12:4711' }))).toBe('198.51.100.12')
    expect(extractTrustedClientIp(requestWith({ 'x-forwarded-for': '[2001:db8::1]:4711' }))).toBe('2001:db8:0:0::/64')
    expect(extractTrustedClientIp(requestWith({ 'x-forwarded-for': '::1' }))).toBe('0:0:0:0::/64')
  })
})

describe('IPv6 clients', () => {
  const ip = (value: string) => extractTrustedClientIp(signedRequest(value))

  it('counts a whole /64 as one client, however the address is written', () => {
    const key = ip('2001:db8:1:2::1')
    expect(key).toBe('2001:db8:1:2::/64')
    for (const same of ['2001:db8:1:2:ffff:ffff:ffff:ffff', '2001:0DB8:0001:0002:0:0:0:9', '2001:db8:1:2::10.0.0.1']) expect(ip(same)).toBe(key)
    expect(ip('2001:db8:1:3::1')).not.toBe(key)
    expect(ip('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
  })

  it('reads an IPv4-mapped address as the IPv4 client', () => {
    for (const mapped of ['::ffff:203.0.113.9', '::FFFF:cb00:7109', '0:0:0:0:0:ffff:203.0.113.9']) expect(ip(mapped)).toBe('203.0.113.9')
  })
})

describe('Express trust proxy', () => {
  async function seen(headers: Record<string, string>) {
    const app = express()
    app.set('trust proxy', expressTrustProxy())
    app.get('/', (req, res) => { res.json({ ip: req.ip, protocol: req.protocol }) })
    const server = app.listen(0, '127.0.0.1')
    try {
      await once(server, 'listening')
      return await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, { headers })).json()
    } finally {
      server.close()
    }
  }
  const headers = { 'x-forwarded-for': '6.6.6.6, 198.51.100.7', 'x-forwarded-proto': 'https' }

  it('ignores forwarding headers unless the operator declared a proxy', async () => {
    vi.stubEnv('VERCEL', '')
    vi.stubEnv('TRUST_PROXY_HEADERS', 'false')
    expect(expressTrustProxy()).toBe(false)
    expect(await seen(headers)).toEqual({ ip: '127.0.0.1', protocol: 'http' })
  })

  it('takes the entry the declared proxy wrote, not the one the caller prepended', async () => {
    vi.stubEnv('TRUST_PROXY_HEADERS', 'true')
    vi.stubEnv('TRUSTED_PROXY_HOPS', '1')
    expect(await seen(headers)).toEqual({ ip: '198.51.100.7', protocol: 'https' })
  })
})
