import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET, POST } from '../bridge.js'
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
})
