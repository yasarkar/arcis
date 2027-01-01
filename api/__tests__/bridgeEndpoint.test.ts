import { describe, it, expect, vi, beforeEach } from 'vitest'
const mockReceipt = vi.hoisted(() => vi.fn())
vi.mock('viem', async (importOriginal) => ({
  ...(await importOriginal<typeof import('viem')>()),
  createPublicClient: vi.fn(() => ({ getTransactionReceipt: mockReceipt })),
}))

import { start } from 'workflow/api'
import { GET, POST } from '../_routes/bridge.js'
import { getBridgeDelivery, saveBridgeDelivery } from '../_utils/bridgeTracking.js'
import { signInternalClientIpHeaders } from '../_utils/trustedIp.js'
import { burnReceipt, type BurnSpec } from './helpers/bridgeFixtures.js'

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
    mockReceipt.mockReset()
  })

  const burned = (over: Partial<BurnSpec> = {}) =>
    mockReceipt.mockImplementation(async ({ hash }: { hash: string }) =>
      burnReceipt(hash, { from: 'Arc', to: 'Base', amount: 10_000_000n, recipient: wallet, sender: wallet, ...over }))
  const request = (ip: string, path = '', body?: Record<string, unknown>) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    signInternalClientIpHeaders(headers, ip, 'https')
    return new Request(`http://localhost/api/bridge${path}`, { headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })
  }
  const claim = (hash: string, over: Record<string, unknown> = {}) => ({
    mode: 'direct', sourceChain: 'Arc', destChain: 'Base', amount: '10', tokenSymbol: 'USDC',
    recipientAddress: wallet, userAddress: wallet, burnTxHash: hash, ...over,
  })
  const hashOf = (digits: string) => `0x${digits.padStart(64, '0')}`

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
    burned({ from: 'Arc_Testnet', to: 'Ethereum_Sepolia' })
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
    burned({ amount: 27_500_000n, maxFee: 2_500_000n })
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
    burned({ amount: 1_000_000n })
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

  const other = '0x2222222222222222222222222222222222222222'

  it('stores and starts nothing for a claim that the source receipt does not prove', async () => {
    burned()
    for (const over of [{ userAddress: other }, { recipientAddress: other }, { amount: '11' }, { destChain: 'Ethereum' }]) {
      const res = await POST(request('198.51.100.1', '', claim(hashOf('a1'), over)))
      expect([res.status, (await res.json()).code]).toEqual([422, 'SOURCE_MISMATCH'])
    }
    mockReceipt.mockRejectedValue(Object.assign(new Error('x'), { name: 'TransactionReceiptNotFoundError' }))
    expect((await POST(request('198.51.100.1', '', claim(hashOf('a1'))))).status).toBe(404)
    mockReceipt.mockRejectedValue(new Error('rpc down'))
    expect((await POST(request('198.51.100.1', '', claim(hashOf('a1'))))).status).toBe(503)
    expect(await getBridgeDelivery(`cctp:${hashOf('a1')}`)).toBeNull()
    expect(start).not.toHaveBeenCalled()
  })

  it('does not hand an existing record to a different claim', async () => {
    burned()
    const key = hashOf('a2')
    expect((await POST(request('198.51.100.2', '', claim(key)))).status).toBe(200)
    expect((await POST(request('198.51.100.3', '', claim(key, { userAddress: other })))).status).toBe(422)
    expect((await getBridgeDelivery(`cctp:${key}`))?.userAddress).toBe(wallet)
    const again = await POST(request('198.51.100.2', '', claim(key)))
    expect(await again.json()).toMatchObject({ alreadyTracked: true, started: false })
    expect(start).toHaveBeenCalledOnce()
  })

  it('keeps the proven wallet when a claim leaves it out, and adds it when it was missing', async () => {
    burned()
    const key = hashOf('a6')
    const owner = async () => (await getBridgeDelivery(`cctp:${key}`))?.userAddress
    await POST(request('198.51.100.10', '', claim(key, { userAddress: undefined })))
    expect(await owner()).toBeUndefined()
    await POST(request('198.51.100.11', '', claim(key)))
    expect(await owner()).toBe(wallet)
    await POST(request('198.51.100.10', '', claim(key, { userAddress: undefined })))
    expect(await owner()).toBe(wallet)
    expect(start).toHaveBeenCalledOnce()
  })

  it('hides amount and recipient of a private bridge in every public read, and keeps it private', async () => {
    burned()
    const key = hashOf('a3')
    const created = await (await POST(request('198.51.100.4', '', claim(key, { isPrivate: true })))).json()
    expect(created.delivery).toMatchObject({ amount: '10', recipientAddress: wallet, isPrivate: true })
    expect(created.delivery.sourceMessage).toBeUndefined()
    await POST(request('198.51.100.4', '', claim(key, { isPrivate: false })))
    const record = (await getBridgeDelivery(`cctp:${key}`))!
    await saveBridgeDelivery({ ...record, status: 'confirmed', stage: 'confirmed', receivedAmount: '9.9' })

    const one = (await (await GET(request('198.51.100.4', `?key=cctp:${key}`))).json()).delivery
    const list = (await (await GET(request('198.51.100.4', `?address=${wallet}`))).json()).deliveries.find((d: any) => d.deliveryKey === `cctp:${key}`)
    const stream = await (await GET(request('198.51.100.4', `?key=cctp:${key}&stream=1`))).text()
    const framed = JSON.parse(stream.match(/event: status\ndata: (.*)/)![1])
    for (const shown of [one, list, framed]) {
      expect(shown).toMatchObject({ amount: '', recipientAddress: '', isPrivate: true, status: 'confirmed' })
      expect(shown.receivedAmount).toBeUndefined()
      expect(shown.sourceMessage).toBeUndefined()
    }
  })

  it('refuses oversized or malformed identifiers and amounts', async () => {
    const gateway = { ...claim(hashOf('a4')), mode: 'gateway' }
    for (const body of [
      claim(hashOf('a4'), { amount: '9'.repeat(31) }),
      claim(hashOf('a4'), { sourceChain: 'A'.repeat(5000) }),
      { ...gateway, gatewayTransferId: 'x'.repeat(161) },
      { ...gateway, gatewayTransferId: '../transfers' },
      gateway,
    ]) expect((await POST(request('198.51.100.5', '', body))).status).toBe(400)
    expect((await GET(request('198.51.100.5', '?key=arcis:other'))).status).toBe(400)
  })

  it('accepts a Gateway transfer only when Circle knows it and the destination matches', async () => {
    const body = claim('', { mode: 'gateway', burnTxHash: undefined, gatewayTransferId: 'gw-1' })
    const answer = (status: number, json: unknown) =>
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(json), { status })))
    try {
      answer(404, { success: false })
      expect((await POST(request('198.51.100.6', '', body))).status).toBe(404)
      answer(200, { status: 'pending', destinationDomain: 0 })
      expect((await POST(request('198.51.100.6', '', body))).status).toBe(422)
      answer(200, { status: 'pending', destinationDomain: 6 })
      expect((await POST(request('198.51.100.6', '', body))).status).toBe(200)
      // Not listed for the wallet before the mint proves who paid.
      const list = await (await GET(request('198.51.100.6', `?address=${wallet}`))).json()
      expect(list.deliveries.some((d: any) => d.deliveryKey === 'gateway:gw-1')).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('limits reads and streams per client', async () => {
    const key = `cctp:${hashOf('a5')}`
    let last = 0
    for (let i = 0; i < 21; i++) {
      const res = await GET(request('198.51.100.7', `?key=${key}&stream=1`))
      last = res.status
      await res.body?.cancel()
    }
    expect(last).toBe(429)
    for (let i = 0; i < 121; i++) last = (await GET(request('198.51.100.8', `?key=${key}`))).status
    expect(last).toBe(429)
  })

  it('stops starting tracking runs for one client after 30 in an hour', async () => {
    burned()
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      let json: any
      for (let i = 0; i < 31; i++) {
        if (i === 16) vi.setSystemTime(Date.now() + 61_000)
        json = await (await POST(request('198.51.100.9', '', claim(hashOf(`b${i.toString().padStart(3, '0')}`))))).json()
      }
      expect(json).toMatchObject({ success: true, started: false })
      expect(start).toHaveBeenCalledTimes(30)
    } finally {
      vi.useRealTimers()
    }
  })
})
