// api/__tests__/copilot.test.ts
// Adversarial coverage for the /api/copilot proxy: credential handling and per-IP rate limiting.
// The exported Web-standard handler is invoked directly — exactly the entry point that both the
// Express adapter (server.ts) and the Vercel serverless runtime call.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { POST } from '../_routes/copilot'

function makeRequest(ip: string, auth?: string): Request {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-forwarded-for': ip,
  }
  if (auth) headers.Authorization = auth
  return new Request('http://localhost/api/copilot', {
    method: 'POST',
    headers,
    body: JSON.stringify({ userPrompt: 'hi' }),
  })
}

beforeEach(() => {
  // Make the suite independent of any ambient provider key, so "no usable key" is deterministic
  // and no test can reach a real provider.
  vi.stubEnv('OPENROUTER_API_KEY', '')
  // ARC-007: a per-IP bucket now requires a sanitizing edge. Vercel (the production runtime for
  // these handlers) overwrites x-forwarded-for, so the suite reproduces that runtime here and the
  // dedicated test below still covers the un-sanitized deployment.
  vi.stubEnv('VERCEL', '1')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('POST /api/copilot — credential handling', () => {
  it('rejects a request with no usable key', async () => {
    const res = await POST(makeRequest('10.1.0.1'))
    const body = await res.json()
    expect(res.status).toBe(401)
    expect(body.code).toBe('MISSING_AI_KEY')
  })

  it('ignores a malformed Authorization header instead of forwarding it upstream', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    const res = await POST(makeRequest('10.1.0.2', 'Bearer not-a-real-key'))

    expect(res.status).toBe(401)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('honors a well-formed BYOK key and forwards exactly that key upstream', async () => {
    const fetchSpy = vi.fn(async () => new Response('unauthorized', { status: 401 }))
    vi.stubGlobal('fetch', fetchSpy)

    const res = await POST(makeRequest('10.1.0.3', 'Bearer sk-or-v1-testsecret0123456789abcdef'))

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, any]
    // The copilot is OpenRouter-only: the same endpoint serves a server key and a BYOK key.
    expect(String(url)).toContain('openrouter.ai')
    expect(init.headers.Authorization).toBe('Bearer sk-or-v1-testsecret0123456789abcdef')
    // The upstream rejection is surfaced to the caller as a provider failure.
    expect(res.status).toBe(502)
  })

  it.each(['sk-testsecret0123456789abcdef', 'sk-proj-testsecret0123456789abcdef', 'sk-ant-testsecret0123456789abcdef'])(
    'never forwards the key of another provider (33): %s', async (key) => {
      const fetchSpy = vi.fn(async () => new Response('unauthorized', { status: 401 }))
      vi.stubGlobal('fetch', fetchSpy)
      expect((await POST(makeRequest('10.1.0.5', `Bearer ${key}`))).status).toBe(401)
      expect(fetchSpy).not.toHaveBeenCalled()

      vi.stubEnv('OPENROUTER_API_KEY', 'sk-or-v1-testserverkey0123456789')
      await POST(makeRequest('10.1.0.5', `Bearer ${key}`))
      const [, init] = fetchSpy.mock.calls[0] as unknown as [string, any]
      expect(init.headers.Authorization).toBe('Bearer sk-or-v1-testserverkey0123456789')
    }
  )

  it('never writes the BYOK key to the console', async () => {
    const fetchSpy = vi.fn(async () => new Response('unauthorized', { status: 401 }))
    vi.stubGlobal('fetch', fetchSpy)

    const logged: string[] = []
    const capture = (...args: any[]) => {
      logged.push(args.map((arg) => String(arg)).join(' '))
    }
    const spies = [
      vi.spyOn(console, 'log').mockImplementation(capture),
      vi.spyOn(console, 'error').mockImplementation(capture),
      vi.spyOn(console, 'warn').mockImplementation(capture),
    ]

    try {
      await POST(makeRequest('10.1.0.4', 'Bearer sk-or-v1-testsecret0123456789abcdef'))
    } finally {
      spies.forEach((spy) => spy.mockRestore())
    }

    expect(logged.join('\n')).not.toContain('testsecret0123456789abcdef')
  })
})

describe('POST /api/copilot — per-IP rate limiting', () => {
  it('ignores spoofed x-forwarded-for when no sanitizing edge is present (ARC-007)', async () => {
    vi.stubEnv('VERCEL', '')

    const codes: number[] = []
    for (let i = 0; i < 21; i++) {
      // A different address on every request is exactly what an attacker would send.
      codes.push((await POST(makeRequest(`192.0.2.${i}`))).status)
    }

    // All of them share the single conservative bucket, so the budget is global, not spoofable.
    expect(codes.slice(0, 20).every((code) => code === 401)).toBe(true)
    expect(codes[20]).toBe(429)
  })

  it('allows 20 requests and returns 429 on the 21st', async () => {
    const codes: number[] = []
    for (let i = 0; i < 21; i++) {
      codes.push((await POST(makeRequest('10.2.0.0'))).status)
    }

    expect(codes.slice(0, 20).every((code) => code === 401)).toBe(true)
    expect(codes[20]).toBe(429)
  })

  it('does not share the bucket across distinct client IPs', async () => {
    expect((await POST(makeRequest('10.3.0.9'))).status).toBe(401)
  })

  it('buckets by the hop the sanitizing edge appended, not by caller-prepended entries', async () => {
    for (let i = 0; i < 20; i++) {
      await POST(makeRequest('10.9.0.1, 10.9.0.2'))
    }

    // Prepending a fresh spoofed address must not buy a new bucket: the rightmost entry (the one
    // the edge wrote) is the same client.
    expect((await POST(makeRequest('10.9.0.9, 10.9.0.2'))).status).toBe(429)
  })

  it('rate limits before parsing the body, so malformed payloads cannot bypass it', async () => {
    const ip = '10.4.0.0'
    for (let i = 0; i < 20; i++) {
      await POST(makeRequest(ip))
    }

    const malformed = new Request('http://localhost/api/copilot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
      body: '{not valid json',
    })

    expect((await POST(malformed)).status).toBe(429)
  })

  it('advertises a retry delay on the 429 response', async () => {
    const ip = '10.5.0.0'
    for (let i = 0; i < 20; i++) {
      await POST(makeRequest(ip))
    }

    const res = await POST(makeRequest(ip))
    const body = await res.json()

    expect(res.status).toBe(429)
    expect(body.code).toBe('RATE_LIMIT_EXCEEDED')
    expect(typeof body.retryAfter).toBe('number')
    expect(body.retryAfter).toBeGreaterThan(0)
  })
})

describe('POST /api/copilot — resilience, bounds & sanitization (ARCO-10)', () => {
  it('rejects oversized userPrompt before contacting upstream provider', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'sk-or-v1-testserverkey0123456789')
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    const res = await POST(
      new Request('http://localhost/api/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.88.0.1' },
        body: JSON.stringify({ userPrompt: 'a'.repeat(2_001) }),
      })
    )
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.code).toBe('PROMPT_TOO_LONG')
    expect(body.fallbackToLocal).toBe(true)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('clamps chatHistory item length, sends AbortSignal timeout, and honors configurable max_tokens', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'sk-or-v1-testserverkey0123456789')
    vi.stubEnv('COPILOT_MAX_OUTPUT_TOKENS', '1600')
    const fetchSpy = vi.fn(
      async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    )
    vi.stubGlobal('fetch', fetchSpy)

    const res = await POST(
      new Request('http://localhost/api/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.88.0.2' },
        body: JSON.stringify({
          userPrompt: 'hi',
          chatHistory: [{ role: 'user', content: 'x'.repeat(2_500) }],
        }),
      })
    )

    expect(res.status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit]
    expect(init.signal).toBeInstanceOf(AbortSignal)
    const sentBody = JSON.parse(String(init.body))
    expect(sentBody.max_tokens).toBe(1600)
    expect(sentBody.messages[1].content).toHaveLength(1_200)
  })

  it('sanitizes raw upstream error text and maps timeout failures to 504 UPSTREAM_TIMEOUT', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'sk-or-v1-testserverkey0123456789')

    // 1. Raw upstream error payload must never be echoed back to the browser
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('INTERNAL_TRACE_SECRET_STACK_999', { status: 500 }))
    )
    const errRes = await POST(
      new Request('http://localhost/api/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.88.0.3' },
        body: JSON.stringify({ userPrompt: 'hi' }),
      })
    )
    const errBody = await errRes.json()
    expect(errRes.status).toBe(502)
    expect(errBody.error).not.toContain('INTERNAL_TRACE_SECRET_STACK_999')
    expect(errBody.fallbackToLocal).toBe(true)

    // 2. Upstream timeout yields 504 UPSTREAM_TIMEOUT
    const timeoutErr = new Error('The operation was aborted due to timeout')
    timeoutErr.name = 'TimeoutError'
    vi.stubGlobal('fetch', vi.fn(async () => { throw timeoutErr }))
    const toRes = await POST(
      new Request('http://localhost/api/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.88.0.4' },
        body: JSON.stringify({ userPrompt: 'hi' }),
      })
    )
    const toBody = await toRes.json()
    expect(toRes.status).toBe(504)
    expect(toBody.code).toBe('UPSTREAM_TIMEOUT')
    expect(toBody.fallbackToLocal).toBe(true)
  })
})
