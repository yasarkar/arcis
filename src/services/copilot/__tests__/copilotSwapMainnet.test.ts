import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { Hex } from 'viem'

const WALLET = '0x1111111111111111111111111111111111111111'
const TX_HASH = `0x${'d'.repeat(64)}` as Hex
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as `0x${string}`
const BASE_ETH = '0x0000000000000000000000000000000000000000' as `0x${string}`

const mocks = vi.hoisted(() => ({
  fetchMainnetSwapQuote: vi.fn(),
  executeMainnetSwap: vi.fn(),
  addTransaction: vi.fn(),
}))

vi.mock('../../mainnetSwapService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../mainnetSwapService')>()
  return {
    ...actual,
    fetchMainnetSwapQuote: mocks.fetchMainnetSwapQuote,
    executeMainnetSwap: mocks.executeMainnetSwap,
  }
})

vi.mock('../../../utils/history', () => ({
  addTransaction: mocks.addTransaction,
}))

vi.mock('../../walletSettingsService', () => ({
  walletSettingsService: {
    getCopilotSpeedTier: () => 'fast',
    getCopilotSlippage: () => 0.5,
  },
}))

vi.mock('../../sessionEnclaveService', () => ({
  getEphemeralSessionAccount: vi.fn(() => null),
  fetchEnclaveUsdcBalance: vi.fn(),
}))

vi.mock('../../modularWalletService', () => ({
  sendModularUserOperation: vi.fn(),
  getStoredMscaAddress: () => null,
}))

import { isCopilotActionAllowedInMode } from '../../../utils/copilotIntent'
import { executeCopilotSwapAction } from '../copilotSwapAction'
import { parseLocalIntentFallback } from '../../llmService'

const sampleBaseQuote = {
  chainId: 8453,
  chainKey: 'Base',
  fromToken: { symbol: 'USDC', name: 'USD Coin', address: BASE_USDC, decimals: 6, isNative: false },
  toToken: { symbol: 'ETH', name: 'Ethereum', address: BASE_ETH, decimals: 18, isNative: true },
  fromAmount: '100',
  fromAmountBaseUnits: '100000000',
  toAmount: '40000000000000000',
  toAmountFormatted: '0.04',
  toAmountMin: '39800000000000000',
  toAmountMinFormatted: '0.0398',
  approvalAddress: '0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae' as `0x${string}`,
  toolName: '1inch',
  executionDurationSec: 15,
  gasCostUsd: 0.03,
  fromAmountUsd: 100,
  toAmountUsd: 100,
  transactionRequest: {
    to: '0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae' as `0x${string}`,
    data: '0x1234' as Hex,
    value: '0x0',
  },
}

describe('Phase 3 Ask Arco Mainnet Swap (LI.FI / mainnetSwapService)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.fetchMainnetSwapQuote.mockResolvedValue(sampleBaseQuote)
    mocks.executeMainnetSwap.mockResolvedValue({
      status: 'success',
      txHash: TX_HASH,
      explorerUrl: `https://basescan.org/tx/${TX_HASH}`,
      amountIn: '100',
      amountOut: '0.04',
      tokenIn: 'USDC',
      tokenOut: 'ETH',
      feeAmount: '0.000012',
      feeSymbol: 'ETH',
    })
  })

  it('allows swap on Mainnet while keeping Vault/LP/Claim/Batch Send blocked', () => {
    expect(isCopilotActionAllowedInMode('interactive_swap', 'mainnet')).toBe(true)
    expect(isCopilotActionAllowedInMode('swap', 'mainnet')).toBe(true)
    expect(isCopilotActionAllowedInMode('trade', 'mainnet')).toBe(true)
    expect(isCopilotActionAllowedInMode('interactive_bridge', 'mainnet')).toBe(true)
    expect(isCopilotActionAllowedInMode('interactive_send', 'mainnet')).toBe(true)

    expect(isCopilotActionAllowedInMode('interactive_deposit', 'mainnet')).toBe(false)
    expect(isCopilotActionAllowedInMode('interactive_lp_deposit', 'mainnet')).toBe(false)
    expect(isCopilotActionAllowedInMode('interactive_lp_remove', 'mainnet')).toBe(false)
    expect(isCopilotActionAllowedInMode('interactive_claim_fees', 'mainnet')).toBe(false)
    expect(isCopilotActionAllowedInMode('interactive_batch_send', 'mainnet')).toBe(false)
  })

  it('blocks UCW, Passkey, and Testnet chains on Mainnet swap', async () => {
    const ucwRes = await executeCopilotSwapAction(
      {
        actionPayload: {
          type: 'interactive_swap',
          title: 'Swap',
          data: { fromToken: 'USDC', toToken: 'ETH', amount: 100, chain: 'Base', networkMode: 'mainnet' },
        },
        activeWallet: WALLET,
        provider: {},
        ucwHandlers: { authSource: 'ucw' },
        networkMode: 'mainnet',
        startTime: Date.now(),
      },
      { isActive: false }
    )
    expect(ucwRes.status).toBe('FAILED')
    expect(ucwRes.title).toBe('Browser Wallet Required')
    expect(mocks.executeMainnetSwap).not.toHaveBeenCalled()

    const testnetRes = await executeCopilotSwapAction(
      {
        actionPayload: {
          type: 'interactive_swap',
          title: 'Swap',
          data: { fromToken: 'USDC', toToken: 'ETH', amount: 100, chain: 'Base_Sepolia', networkMode: 'mainnet' },
        },
        activeWallet: WALLET,
        provider: {},
        networkMode: 'mainnet',
        startTime: Date.now(),
      },
      { isActive: false }
    )
    expect(testnetRes.status).toBe('FAILED')
    expect(testnetRes.title).toBe('Unsupported Swap Network')
    expect(mocks.executeMainnetSwap).not.toHaveBeenCalled()
  })

  it('marks an output that is only quoted, so a next step never spends it', async () => {
    const swap = () => executeCopilotSwapAction(
      {
        actionPayload: { type: 'interactive_swap', title: 'Swap', data: { fromToken: 'USDC', toToken: 'ETH', amount: 100, chain: 'Base', minReceived: '0.0398', networkMode: 'mainnet' } },
        activeWallet: WALLET,
        provider: {},
        networkMode: 'mainnet',
        startTime: Date.now(),
      },
      { isActive: false }
    )
    const measured = await swap()
    expect(measured).toMatchObject({ status: 'SUCCESS', amountOut: 0.04 })
    expect(measured).not.toHaveProperty('isAmountOutQuoted')
    mocks.executeMainnetSwap.mockResolvedValueOnce({ status: 'success', txHash: TX_HASH, explorerUrl: '', amountIn: '100', amountOut: '0.04', isAmountOutQuoted: true, tokenIn: 'USDC', tokenOut: 'ETH' })
    expect(await swap()).toMatchObject({ status: 'SUCCESS', amountOut: 0.04, isAmountOutQuoted: true })
  })

  it('refuses to sign when live quote drops below the approved minimum output', async () => {
    mocks.fetchMainnetSwapQuote.mockResolvedValueOnce({
      ...sampleBaseQuote,
      toAmount: '39000000000000000', // below approved 0.0398 ETH
      toAmountMin: '38805000000000000',
    })

    const res = await executeCopilotSwapAction(
      {
        actionPayload: {
          type: 'interactive_swap',
          title: 'Swap',
          data: {
            fromToken: 'USDC',
            toToken: 'ETH',
            amount: 100,
            chain: 'Base',
            toAmountMin: '39800000000000000',
            minReceived: '0.0398',
            networkMode: 'mainnet',
          },
        },
        activeWallet: WALLET,
        provider: {},
        networkMode: 'mainnet',
        startTime: Date.now(),
      },
      { isActive: false }
    )
    expect(res.status).toBe('FAILED')
    expect(res.title).toBe('Quote Moved Below Minimum')
    expect(mocks.executeMainnetSwap).not.toHaveBeenCalled()
  })

  const confirm = (data: Record<string, unknown>) => executeCopilotSwapAction(
    {
      actionPayload: { type: 'interactive_swap', title: 'Swap', data: { fromToken: 'USDC', toToken: 'ETH', amount: 100, chain: 'Base', slippageBps: 50, networkMode: 'mainnet', ...data } },
      activeWallet: WALLET, provider: {}, networkMode: 'mainnet', startTime: Date.now(),
    },
    { isActive: false }
  )

  it('asks for no signature when the guaranteed minimum is one unit below the approved one', async () => {
    mocks.fetchMainnetSwapQuote.mockResolvedValue({ ...sampleBaseQuote, toAmountMin: '39799999999999999' })
    const res = await confirm({ toAmountMin: '39800000000000000' })
    expect(res.title).toBe('Quote Moved Below Minimum')
    expect(mocks.executeMainnetSwap).not.toHaveBeenCalled()
    expect((await confirm({})).title).toBe('Quote Requires Confirmation')
    expect(mocks.executeMainnetSwap).not.toHaveBeenCalled()
  })

  it('spends the remaining slippage after a small price drop and keeps the approved minimum as the floor', async () => {
    mocks.fetchMainnetSwapQuote
      .mockResolvedValueOnce({ ...sampleBaseQuote, toAmount: '39900000000000000', toAmountMin: '39700500000000000' })
      .mockResolvedValueOnce({ ...sampleBaseQuote, toAmount: '39900000000000000', toAmountMin: '39800250000000000' })
    expect((await confirm({ toAmountMin: '39800000000000000' })).status).toBe('SUCCESS')
    expect(mocks.fetchMainnetSwapQuote.mock.calls.map(([request]) => request.slippageBps)).toEqual([50, 25])
    const { quote, prepareTransaction } = mocks.executeMainnetSwap.mock.calls[0][0]
    expect(quote.toAmountMin).toBe('39800000000000000')
    mocks.fetchMainnetSwapQuote.mockResolvedValue({ ...sampleBaseQuote, toAmountMin: '39799999999999999' })
    await expect(prepareTransaction(true)).rejects.toThrow('approved minimum')
  })

  it('executes a Base Mainnet USDC -> ETH swap via mainnetSwapService and records explorer metadata', async () => {
    const res = await executeCopilotSwapAction(
      {
        actionPayload: {
          type: 'interactive_swap',
          title: 'Swap 100 USDC',
          data: {
            fromToken: 'USDC',
            toToken: 'ETH',
            amount: 100,
            chain: 'Base',
            toAmountMin: '39800000000000000',
            minReceived: '0.0398',
            slippageBps: 50,
            networkMode: 'mainnet',
          },
        },
        activeWallet: WALLET,
        provider: {},
        networkMode: 'mainnet',
        startTime: Date.now(),
      },
      { isActive: false }
    )

    expect(res.status).toBe('SUCCESS')
    expect(res.networkMode).toBe('mainnet')
    expect(res.fromChain).toBe('Base')
    expect(res.explorerUrl).toBe(`https://basescan.org/tx/${TX_HASH}`)
    expect(res.amountOut).toBe(0.04)
    expect(res.actualGasUsdc).toBeNull()
    expect(mocks.executeMainnetSwap).toHaveBeenCalledTimes(1)
    expect(mocks.addTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'swap',
        sourceChain: 'Base',
        networkMode: 'mainnet',
        tokenIn: 'USDC',
        tokenOut: 'ETH',
      })
    )
  })

  it('parses Mainnet swap intents with chain selection and rejects explicit testnet chains', () => {
    const baseSwap = parseLocalIntentFallback(
      'swap 100 USDC to ETH on Base',
      WALLET,
      undefined,
      undefined,
      undefined,
      undefined,
      'mainnet'
    )
    expect(baseSwap.actionPayload?.data?.fromToken).toBe('USDC')
    expect(baseSwap.actionPayload?.data?.toToken).toBe('ETH')
    expect(baseSwap.actionPayload?.data?.chain).toBe('Base')
    expect(baseSwap.actionPayload?.data?.networkMode).toBe('mainnet')

    const sepoliaSwap = parseLocalIntentFallback(
      'swap 100 USDC to ETH on Sepolia',
      WALLET,
      undefined,
      undefined,
      undefined,
      undefined,
      'mainnet'
    )
    expect(sepoliaSwap.actionPayload).toBeUndefined()
    expect(sepoliaSwap.message).toContain('Unsupported Mainnet swap chain')
  })
})
