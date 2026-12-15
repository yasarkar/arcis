import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getMainnetSwapTokensForChain } from '../../mainnetSwapService'
import { DE1_ARC_ROUTER, UNISWAP_ARC_ROUTER, UNISWAP_PERMIT2, type ExternalSwapQuote } from '../arcSwapComparison'

const { mockReadContract, mockSignTypedData } = vi.hoisted(() => ({
  mockReadContract: vi.fn(),
  mockSignTypedData: vi.fn(),
}))

vi.mock('viem', async (importOriginal) => {
  const actual = await importOriginal<typeof import('viem')>()
  return {
    ...actual,
    createWalletClient: vi.fn(() => ({ signTypedData: mockSignTypedData })),
  }
})

vi.mock('../../rpc', () => ({
  getResilientPublicClient: vi.fn(() => ({})),
  resilientReadContract: mockReadContract,
}))

import { buildArcComparisonTransaction, fetchArcComparisonQuote } from '../arcSwapComparisonClient'

const SENDER = '0x5f8f4cC0403332fC9c22a23222DDb9B267BF2E70' as const
const ATTACKER = '0x1111111111111111111111111111111111111111' as const
const [ARC_USDC, ARC_EURC] = getMainnetSwapTokensForChain('Arc')

function makeUniQuote(permitOverrides: Partial<NonNullable<ExternalSwapQuote['external']['permit']>> = {}): ExternalSwapQuote {
  const futureSec = String(Math.floor(Date.now() / 1000) + 300)
  return {
    chainId: 5042,
    chainKey: 'Arc',
    fromToken: ARC_USDC,
    toToken: ARC_EURC,
    fromAmount: '5',
    fromAmountBaseUnits: '5000000',
    toAmount: '4650000',
    toAmountFormatted: '4.65',
    toAmountMin: '4626750',
    toAmountMinFormatted: '4.62675',
    approvalAddress: UNISWAP_PERMIT2,
    toolName: 'Uniswap',
    executionDurationSec: 0,
    gasCostUsd: 0.01,
    fromAmountUsd: 0,
    toAmountUsd: 0,
    external: {
      quoteId: 'q1',
      quotedAt: Date.now(),
      expiresAt: Date.now() + 30_000,
      expected: '4650000',
      minimum: '4626750',
      gasUsdc: '0.01',
      steps: ['Uniswap v3'],
      routeKey: '[]',
      ticket: 'payload.sig',
      request: {
        source: 'uniswap',
        tokenIn: ARC_USDC.address,
        tokenOut: ARC_EURC.address,
        sender: SENDER,
        recipient: SENDER,
        amount: '5000000',
        slippageBps: 50,
      },
      permit: {
        spender: UNISWAP_ARC_ROUTER,
        sigDeadline: futureSec,
        details: {
          token: ARC_USDC.address,
          amount: '5000000',
          expiration: futureSec,
          nonce: '0',
        },
        ...permitOverrides,
      },
    },
  }
}

describe('arcSwapComparisonClient MSW-05 client-side guards', () => {
  const provider = {
    request: vi.fn(async ({ method }: { method: string }) =>
      method === 'eth_chainId' ? '0x13b2' : [SENDER]),
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockReadContract.mockResolvedValue([0n, 0, 0])
    mockSignTypedData.mockResolvedValue(`0x${'ab'.repeat(65)}`)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('blocks Permit2 signing when spender, token, or amount is tampered', async () => {
    const futureSec = String(Math.floor(Date.now() / 1000) + 300)
    const tampered = [
      makeUniQuote({ spender: ATTACKER }),
      makeUniQuote({ details: { token: ARC_EURC.address, amount: '5000000', expiration: futureSec, nonce: '0' } }),
      makeUniQuote({ details: { token: ARC_USDC.address, amount: '9000000', expiration: futureSec, nonce: '0' } }),
    ]
    for (const quote of tampered) {
      await expect(buildArcComparisonTransaction(quote, provider)).rejects.toThrow(/Permit2 approval does not match/i)
    }
    expect(mockSignTypedData).not.toHaveBeenCalled()
  })

  it('rejects tampered router or msg.value returned by build or de1 quote', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json({
        success: true,
        transaction: { to: ATTACKER, data: '0x3593564c00000000', value: '0' },
      }))
      .mockResolvedValueOnce(Response.json({
        success: true,
        transaction: { to: UNISWAP_ARC_ROUTER, data: '0x3593564c00000000', value: '1' },
      })))
    await expect(buildArcComparisonTransaction(makeUniQuote(), provider)).rejects.toThrow(/verified router or value/i)
    await expect(buildArcComparisonTransaction(makeUniQuote(), provider)).rejects.toThrow(/verified router or value/i)

    const de1Quote: ExternalSwapQuote = {
      ...makeUniQuote(),
      approvalAddress: DE1_ARC_ROUTER,
      external: {
        ...makeUniQuote().external,
        permit: undefined,
        ticket: undefined,
        request: { ...makeUniQuote().external.request, source: 'de1' },
        transaction: { to: ATTACKER, data: '0x90411a3200000000', value: '0' },
      },
    }
    await expect(buildArcComparisonTransaction(de1Quote, provider)).rejects.toThrow(/verified router or value/i)
  })

  it('rejects a server quote response whose transaction target or request terms do not match', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({
      success: true,
      quote: {
        ...makeUniQuote().external,
        request: { ...makeUniQuote().external.request, source: 'de1' },
        transaction: { to: ATTACKER, data: '0x90411a3200000000', value: '0' },
      },
    })))
    await expect(fetchArcComparisonQuote({
      source: 'de1', fromToken: ARC_USDC, toToken: ARC_EURC, amount: '5', sender: SENDER, recipient: SENDER, slippageBps: 50,
    })).rejects.toThrow(/does not match the requested swap/i)
  })
})
