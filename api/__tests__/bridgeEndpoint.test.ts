import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET, POST } from '../_routes/bridge.js'
import { saveBridgeDelivery } from '../_utils/bridgeTracking.js'

vi.mock('workflow/api', () => ({
  start: vi.fn(async () => ({ runId: 'wrun_test_123' })),
  getRun: vi.fn(() => ({ status: Promise.resolve('running') })),
}))

describe('/api/bridge durable tracking endpoint', () => {
  const wallet = '0x1111111111111111111111111111111111111111'
  const burnHash = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  const destHash = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('POST validates inputs and starts a workflow for a valid CCTP delivery', async () => {
    const badReq = new Request('http://localhost/api/bridge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'direct',
        sourceChain: 'Arc_Testnet',
        destChain: 'Ethereum_Sepolia',
        amount: '10',
        tokenSymbol: 'USDC',
        recipientAddress: 'invalid',
        burnTxHash: burnHash,
      }),
    })
    const badRes = await POST(badReq)
    expect(badRes.status).toBe(400)

    const okReq = new Request('http://localhost/api/bridge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'direct',
        sourceChain: 'Arc_Testnet',
        destChain: 'Ethereum_Sepolia',
        amount: '10',
        tokenSymbol: 'USDC',
        recipientAddress: wallet,
        userAddress: wallet,
        burnTxHash: burnHash,
      }),
    })
    const okRes = await POST(okReq)
    expect(okRes.status).toBe(200)
    const okJson = await okRes.json()
    expect(okJson.success).toBe(true)
    expect(okJson.started).toBe(true)
    expect(okJson.delivery.deliveryKey).toBe(`cctp:${burnHash}`)
    expect(okJson.delivery.runId).toBe('wrun_test_123')
    expect(okJson.delivery.status).toBe('pending')

    // Querying by wallet address returns the tracked delivery
    const listRes = await GET(new Request(`http://localhost/api/bridge?address=${wallet}`))
    expect(listRes.status).toBe(200)
    const listJson = await listRes.json()
    expect(listJson.deliveries.some((d: any) => d.deliveryKey === `cctp:${burnHash}`)).toBe(true)
  })

  it('GET ?stream=1 emits live SSE status frames and closes when confirmed', async () => {
    const key = `cctp:0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc`
    await saveBridgeDelivery({
      deliveryKey: key,
      mode: 'direct',
      sourceChain: 'Arc_Testnet',
      destChain: 'Base_Sepolia',
      amount: '5',
      tokenSymbol: 'USDC',
      recipientAddress: wallet,
      userAddress: wallet,
      burnTxHash: '0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      destTxHash: destHash,
      stage: 'confirmed',
      status: 'confirmed',
      attempts: 2,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })

    const sseRes = await GET(new Request(`http://localhost/api/bridge?key=${encodeURIComponent(key)}&stream=1`))
    expect(sseRes.status).toBe(200)
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream')
    const bodyText = await sseRes.text()
    expect(bodyText).toContain('event: status')
    expect(bodyText).toContain(destHash)
  })

  it('mounts GET/POST /api/bridge and streams text/event-stream in standalone server.ts', async () => {
    const { readFileSync } = await import('node:fs')
    const serverSrc = readFileSync(new URL('../../server.ts', import.meta.url), 'utf8')
    expect(serverSrc).toContain("app.get('/api/bridge', adapt(bridgeHandler.GET))")
    expect(serverSrc).toContain("app.post('/api/bridge', adapt(bridgeHandler.POST))")
    expect(serverSrc).toContain("contentType.includes('text/event-stream')")
    expect(serverSrc).toContain('abortCtrl.abort()')
  })

  it('rejects unknown chains, cross-environment routes, invalid amounts, and unsupported tokens', async () => {
    const basePayload = {
      mode: 'direct',
      sourceChain: 'Arc',
      destChain: 'Base',
      amount: '10',
      tokenSymbol: 'USDC',
      recipientAddress: wallet,
      burnTxHash: '0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
    }
    const post = (overrides: Record<string, unknown>) =>
      POST(
        new Request('http://localhost/api/bridge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...basePayload, ...overrides }),
        })
      )

    const unknownChain = await post({ destChain: 'Mars_Chain' })
    expect(unknownChain.status).toBe(400)
    expect((await unknownChain.json()).code).toBe('INVALID_CHAIN')

    const sameChain = await post({ destChain: 'Arc' })
    expect(sameChain.status).toBe(400)
    expect((await sameChain.json()).code).toBe('INVALID_CHAIN')

    const crossEnv = await post({ sourceChain: 'Arc', destChain: 'Base_Sepolia' })
    expect(crossEnv.status).toBe(400)
    expect((await crossEnv.json()).code).toBe('NETWORK_MODE_MISMATCH')

    const badMode = await post({ networkMode: 'testnet' })
    expect(badMode.status).toBe(400)
    expect((await badMode.json()).code).toBe('NETWORK_MODE_MISMATCH')

    const zeroAmount = await post({ amount: '0' })
    expect(zeroAmount.status).toBe(400)
    expect((await zeroAmount.json()).code).toBe('INVALID_AMOUNT')

    const badToken = await post({ tokenSymbol: 'SHIB' })
    expect(badToken.status).toBe(400)
    expect((await badToken.json()).code).toBe('INVALID_TOKEN')
  })

  it('persists networkMode and expectedMaxFeeUnits on valid Mainnet registration', async () => {
    const mainnetBurn = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
    const res = await POST(
      new Request('http://localhost/api/bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'direct',
          networkMode: 'mainnet',
          sourceChain: 'Arc',
          destChain: 'Base',
          amount: '25',
          tokenSymbol: 'USDC',
          expectedMaxFeeUnits: '2500000',
          recipientAddress: wallet,
          userAddress: wallet,
          burnTxHash: mainnetBurn,
        }),
      })
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.delivery.networkMode).toBe('mainnet')
    expect(json.delivery.expectedMaxFeeUnits).toBe('2500000')
  })

  it('rate-limits excessive POST /api/bridge calls with HTTP 429 and Retry-After', async () => {
    const { signInternalClientIpHeaders } = await import('../_utils/trustedIp')
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    signInternalClientIpHeaders(headers, '198.51.100.77', 'https')

    let lastRes: Response | null = null
    for (let i = 0; i < 31; i++) {
      lastRes = await POST(
        new Request('http://localhost/api/bridge', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            mode: 'direct',
            sourceChain: 'Arc',
            destChain: 'Base',
            amount: '1',
            tokenSymbol: 'USDC',
            recipientAddress: wallet,
            burnTxHash: `0x${i.toString(16).padStart(64, '0')}`,
          }),
        })
      )
    }

    expect(lastRes?.status).toBe(429)
    expect(lastRes?.headers.get('Retry-After')).toBeTruthy()
    expect((await lastRes!.json()).code).toBe('RATE_LIMITED')
  })

  it('GET ?stream=1 emits a paused event and closes when workflow tracking window elapsed (P2-6)', async () => {
    const pausedKey = 'cctp:0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'
    await saveBridgeDelivery({
      deliveryKey: pausedKey,
      mode: 'direct',
      networkMode: 'mainnet',
      sourceChain: 'Arc',
      destChain: 'Base',
      amount: '10',
      tokenSymbol: 'USDC',
      recipientAddress: wallet,
      userAddress: wallet,
      burnTxHash: '0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
      stage: 'attestation_pending',
      status: 'pending',
      error: 'Active tracking window elapsed; source transaction remains submitted.',
      attempts: 100,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })

    const sseRes = await GET(new Request(`http://localhost/api/bridge?key=${encodeURIComponent(pausedKey)}&stream=1`))
    expect(sseRes.status).toBe(200)
    const bodyText = await sseRes.text()
    expect(bodyText).toContain('event: status')
    expect(bodyText).toContain('event: paused')
    expect(bodyText).not.toContain('event: reconnect')
  })
})
