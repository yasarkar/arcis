import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SWAP_PREVIEW_ACCOUNT } from '../../src/services/swap/circleSwap'
import { getMainnetSwapTokensForChain } from '../../src/services/mainnetSwapService'
import { GET } from '../circle-swap'

const mocks = vi.hoisted(() => ({ estimate: vi.fn(), status: vi.fn(), wait: vi.fn() }))
vi.mock('../_utils/rateLimiter.js', () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true })) }))
vi.mock('../../src/services/swap/circleSwap.js', async (original) => ({
  ...await original<typeof import('../../src/services/swap/circleSwap')>(),
  circleSwapKit: { estimateSwap: mocks.estimate, getSwapStatus: mocks.status, waitForSwap: mocks.wait },
  createCircleSwapAdapter: vi.fn(async () => ({})),
}))

function estimateRequest() {
  const [usdc, eurc] = getMainnetSwapTokensForChain('Arc')
  return new Request('http://localhost/api/circle-swap?' + new URLSearchParams({
    action: 'estimate', chain: 'Arc', destination: 'Arc', from: SWAP_PREVIEW_ACCOUNT,
    recipient: SWAP_PREVIEW_ACCOUNT, tokenIn: usdc.address, tokenOut: eurc.address,
    amount: '1', slippageBps: '50', allowanceStrategy: 'approve',
  }))
}

describe('Circle mainnet swap API', () => {
  beforeEach(() => vi.stubEnv('VITE_CIRCLE_MAINNET_SWAP_ENABLED', 'true'))
  afterEach(() => {
    vi.resetAllMocks()
    vi.unstubAllEnvs()
  })

  it('reads estimate credentials server-side while keeping Arcis fees disabled by default', async () => {
    vi.stubEnv('CIRCLE_MAINNET_SWAP_API_KEY', 'secret-server-test-key')
    vi.stubEnv('CIRCLE_MAINNET_SWAP_FEE_ENABLED', 'false')
    const estimate = { estimatedOutput: { amount: '0.9', token: 'EURC' } }
    mocks.estimate.mockResolvedValue(estimate)
    const response = await GET(estimateRequest())
    const body = await response.json()
    expect(body.estimate).toEqual(estimate)
    expect(body).not.toHaveProperty('customFee')
    expect(JSON.stringify(body)).not.toContain('secret-server-test-key')
    expect(mocks.estimate).toHaveBeenCalledWith(expect.objectContaining({
      config: expect.objectContaining({ apiKey: 'secret-server-test-key', allowanceStrategy: 'approve' }),
    }))
  })

  it('distinguishes a missing route from price limits and temporary service errors', async () => {
    mocks.estimate.mockRejectedValueOnce({ code: 1003 }).mockRejectedValueOnce({ code: 1009 })
      .mockRejectedValueOnce(new Error('upstream is unavailable'))
    expect(await (await GET(estimateRequest())).json()).toMatchObject({ code: 'NO_ROUTE' })
    expect(await (await GET(estimateRequest())).json()).toMatchObject({ code: 'MINIMUM_NOT_MET' })
    expect(await (await GET(estimateRequest())).json()).toMatchObject({ code: 'CIRCLE_UNAVAILABLE' })
  })

  it('keeps the SDK rate limit distinct from no-route responses', async () => {
    mocks.estimate.mockRejectedValue({ code: 7001 })
    const response = await GET(estimateRequest())
    expect(response.status).toBe(429)
    expect(await response.json()).toMatchObject({ code: 'RATE_LIMITED' })
  })

  it('resumes destination status by source hash and both chain identifiers', async () => {
    vi.stubEnv('VITE_CIRCLE_MAINNET_SWAP_ENABLED', 'false')
    const hash = '0x' + 'a'.repeat(64)
    mocks.status.mockResolvedValue({ progress: { status: 'NOT_FOUND' } })
    const response = await GET(new Request('http://localhost/api/circle-swap?action=status&chain=Arc&destination=Base&txHash=' + hash))
    expect(await response.json()).toMatchObject({ status: { progress: { status: 'NOT_FOUND' } } })
    expect(mocks.status).toHaveBeenCalledWith(expect.objectContaining({ chainIn: 'Arc', chainOut: 'Base', txHash: hash }))
  })

  it('rejects new quotes while the rollout flag is off', async () => {
    vi.stubEnv('VITE_CIRCLE_MAINNET_SWAP_ENABLED', 'false')
    expect(await (await GET(estimateRequest())).json()).toMatchObject({ code: 'SWAP_DISABLED' })
    expect(mocks.estimate).not.toHaveBeenCalled()
  })
})
