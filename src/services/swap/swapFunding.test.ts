import { describe, expect, it, vi } from 'vitest'
import { parseEther } from 'viem'
import { Blockchain } from '@circle-fin/app-kit'
import type { MainnetSwapQuote } from '../mainnetSwapService'
import type { CircleQuote } from './circleSwapClient'
import { arcErc20GasInputNativeUnits, estimateMainnetSwapFunding, verifyMainnetSwapTransactionFunding } from './mainnetSwapFunding'
import { assertSwapFunding, evaluateSwapBalance, floorSwapUnits, resolveSwapMaxAmount, swapSpendableUnits, type SwapFunding } from './swapFunding'

const rpc = vi.hoisted(() => ({
  balance: vi.fn(),
  read: vi.fn(),
  estimateGas: vi.fn(),
  l1Fee: vi.fn(),
}))

vi.mock('../rpc', () => ({
  getResilientPublicClient: () => ({
    getBlock: async () => ({ baseFeePerGas: 5_000_000n }),
    estimateGas: rpc.estimateGas,
  }),
  resilientGetBalance: rpc.balance,
  resilientReadContract: rpc.read,
}))
vi.mock('viem/op-stack', async (importOriginal) => ({
  ...(await importOriginal<typeof import('viem/op-stack')>()),
  estimateL1Fee: rpc.l1Fee,
}))
vi.mock('./mainnetSwapPriority', () => ({
  estimateMainnetSwapPriorityTiers: async () => ({
    standard: { maxFeePerGas: 15_000_000n, maxPriorityFeePerGas: 2_000_000n },
    turbo: { maxFeePerGas: 21_000_000n, maxPriorityFeePerGas: 3_000_000n },
  }),
}))

const owner = '0x0000000000000000000000000000000000000001'
const router = '0x0000000000000000000000000000000000000002'
const quote: MainnetSwapQuote = {
  chainId: 8453, chainKey: 'Base',
  fromToken: { symbol: 'ETH', name: 'Ether', address: '0x0000000000000000000000000000000000000000', decimals: 18, isNative: true },
  toToken: { symbol: 'USDC', name: 'USD Coin', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6, isNative: false },
  fromAmount: '0.004', fromAmountBaseUnits: parseEther('0.004').toString(),
  toAmount: '7000000', toAmountFormatted: '7', toAmountMin: '6900000', toAmountMinFormatted: '6.9',
  approvalAddress: router, toolName: 'LI.FI', executionDurationSec: 1,
  gasCostUsd: 0, fromAmountUsd: 0, toAmountUsd: 0,
  transactionRequest: { to: router, data: '0xabcd', value: parseEther('0.004').toString(), gasLimit: '220000' },
}

describe('dynamic swap funding', () => {
  it('uses Base execution gas, L1 data and operator fees to fill the balance without a fixed ETH reserve', async () => {
    rpc.balance.mockResolvedValue(parseEther('0.004388255808287009'))
    rpc.estimateGas.mockResolvedValue(200_000n)
    rpc.l1Fee.mockResolvedValue(2_000_000_000_000n)
    rpc.read.mockResolvedValue(400_000_000_000n)
    const funding = await estimateMainnetSwapFunding(quote, { chain: 'Base', owner, tier: 'standard' })
    expect(funding.reserve).toBe(6_200_000_000_000n)
    expect(rpc.read).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      functionName: 'getOperatorFee', args: [220_000n],
    }))
    const result = await resolveSwapMaxAmount({
      balance: '0.004388255808287009', decimals: 18, places: 18, percentage: 100, paysGas: true,
      estimate: vi.fn().mockResolvedValue(funding),
    })
    expect(result.amount).toBe('0.004382055808287009')
  })

  it('reprices the final amount when the route becomes more expensive', async () => {
    const initial: SwapFunding = { nativeBalance: 10000n, nativeDecimals: 2, nativeSymbol: 'USDC', reserve: 10n }
    const higher = { ...initial, reserve: 30n }
    const estimate = vi.fn().mockResolvedValueOnce(initial).mockResolvedValue(higher)
    const result = await resolveSwapMaxAmount({
      balance: '100', decimals: 2, places: 2, percentage: 100, paysGas: true, estimate,
    })
    expect(estimate.mock.calls).toEqual([['50'], ['99.9'], ['99.7']])
    expect(result.amount).toBe('99.7')
    expect(() => assertSwapFunding(higher, 9990n, 2, true)).toThrow('updated network fee')
  })

  it('reserves extra gas for Max and retains the unmodified estimate for funding checks', async () => {
    const balance = '0.004388255808287009'
    const funding: SwapFunding = {
      nativeBalance: parseEther(balance), nativeDecimals: 18, nativeSymbol: 'ETH',
      reserve: parseEther('0.000013000000000001'),
    }
    const estimate = vi.fn().mockResolvedValue(funding)
    const result = await resolveSwapMaxAmount({
      balance, decimals: 18, places: 18, percentage: 100, paysGas: true, reserveMarginPercent: 15n, estimate,
    })
    expect(result.amount).toBe('0.004373305808287007')
    expect(estimate).toHaveBeenLastCalledWith(result.amount)
    expect(result.funding).toBe(funding)

    const amount = parseEther(result.amount)
    expect(() => assertSwapFunding({ ...funding, reserve: parseEther('0.000014') }, amount, 18, true)).not.toThrow()
    expect(() => assertSwapFunding({ ...funding, reserve: parseEther('0.000015') }, amount, 18, true))
      .toThrow('updated network fee')
  })

  it('rounds Arc native gas up to the transferable USDC unit and keeps other-token balances separate', () => {
    const funding: SwapFunding = { nativeBalance: parseEther('1'), nativeDecimals: 18, nativeSymbol: 'USDC', reserve: 1n }
    expect(swapSpendableUnits(1_000_000n, 6, true, funding)).toBe(999_999n)
    expect(swapSpendableUnits(1_000_000n, 6, false, funding)).toBe(1_000_000n)
    expect(() => assertSwapFunding({ ...funding, nativeBalance: 0n }, 1_000_000n, 6, false))
      .toThrow('updated network fee')
  })

  it('reserves 2x reset approval gas for Ethereum Mainnet USDT when a non-zero allowance exists (MSW-07)', async () => {
    const ETH_USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7' as const
    const usdtQuote: MainnetSwapQuote = {
      ...quote,
      chainId: 1,
      chainKey: 'Ethereum',
      fromToken: { symbol: 'USDT', name: 'Tether USD', address: ETH_USDT, decimals: 6, isNative: false },
      fromAmount: '10',
      fromAmountBaseUnits: '10000000',
      transactionRequest: { to: router, data: '0xabcdef12', value: '0', gasLimit: '200000' },
    }
    rpc.balance.mockResolvedValue(parseEther('1'))
    rpc.read.mockResolvedValueOnce(5_000_000n) // non-zero allowance < 10_000_000n
    rpc.estimateGas
      .mockResolvedValueOnce(40_000n) // approve(0n) -> +25% margin = 50_000n * 15_000_000n = 750_000_000_000n; 2x = 1_500_000_000_000n
      .mockResolvedValueOnce(150_000n) // swap -> gasLimit 200_000n * 15_000_000n = 3_000_000_000_000n

    const funding = await estimateMainnetSwapFunding(usdtQuote, { chain: 'Ethereum', owner, tier: 'standard' })
    expect(funding.breakdown?.approvalGas).toBe(1_500_000_000_000n)
    expect(funding.reserve).toBe(4_500_000_000_000n)
  })

  it('accounts for Arc Mainnet ERC-20 USDC input alongside native USDC gas in verifyMainnetSwapTransactionFunding (MSW-08)', async () => {
    const arcUsdcToken = { symbol: 'USDC', isNative: false, decimals: 6 }
    const arcEurcToken = { symbol: 'EURC', isNative: false, decimals: 6 }
    // 100 USDC (6 dec) -> 100e18 native gas units on Arc; non-USDC or non-Arc -> 0n
    expect(arcErc20GasInputNativeUnits('Arc', arcUsdcToken, 100_000_000n)).toBe(parseEther('100'))
    expect(arcErc20GasInputNativeUnits('Arc', arcEurcToken, 100_000_000n)).toBe(0n)
    expect(arcErc20GasInputNativeUnits('Base', arcUsdcToken, 100_000_000n)).toBe(0n)

    const extraNativeSpend = arcErc20GasInputNativeUnits('Arc', arcUsdcToken, 100_000_000n)
    rpc.estimateGas.mockResolvedValue(100_000n) // +25% = 125_000n * 15_000_000n = 1_875_000_000_000n (~0.000001875 USDC)

    // User has exactly 100 USDC and tries to swap 100 USDC (tx.value = 0n) -> MUST fail funding check!
    rpc.balance.mockResolvedValueOnce(parseEther('100'))
    await expect(verifyMainnetSwapTransactionFunding(
      { chain: 'Arc', owner, tier: 'standard', extraNativeSpend },
      { to: router, data: '0xabcdef12', value: 0n },
    )).rejects.toThrow(/not enough USDC/i)

    // User has 100.01 USDC -> covers 100 USDC swap input + gas reserve -> passes
    rpc.balance.mockResolvedValueOnce(parseEther('100.01'))
    await expect(verifyMainnetSwapTransactionFunding(
      { chain: 'Arc', owner, tier: 'standard', extraNativeSpend },
      { to: router, data: '0xabcdef12', value: 0n },
    )).resolves.toBeUndefined()
  })

  it('floors Arc 18-dec native USDC dust to 6-dec units and compares amounts in exact BigInt (MSW-12)', () => {
    // 10.0000009 USDC in 18-dec native units must floor to 10_000_000n (never round up to 10_000_001n)
    expect(floorSwapUnits(10_000_000_900_000_000_000n, 18, 6)).toBe(10_000_000n)

    const arcFunding: SwapFunding = {
      nativeBalance: 10_000_000_900_000_000_000n,
      nativeDecimals: 18,
      nativeSymbol: 'USDC',
      reserve: 100_000_000_000n, // 0.0000001 USDC (< 1 micro-USDC, but rounds up to 1 micro-USDC reserve)
    }
    // Spendable = 10_000_000n - 1n = 9_999_999n (9.999999 USDC)
    const exact10 = evaluateSwapBalance({
      connected: true, amountIn: '10', tokenBalance: '10', decimals: 6, paysGas: true, funding: arcFunding,
    })
    expect(exact10.maxSpendableUnits).toBe(9_999_999n)
    expect(exact10.isInsufficient).toBe(true)
    expect(exact10.isShortOnlyByGasBuffer).toBe(true)

    // 18-decimal precision check without 1e-12 float tolerance bypass
    const ethFunding: SwapFunding = {
      nativeBalance: parseEther('1'),
      nativeDecimals: 18,
      nativeSymbol: 'ETH',
      reserve: 0n,
    }
    const overByOneWei = evaluateSwapBalance({
      connected: true, amountIn: '1.000000000000000001', tokenBalance: '1', decimals: 18, paysGas: true, funding: ethFunding,
    })
    expect(overByOneWei.isInsufficient).toBe(true)
    expect(overByOneWei.isShortOnlyByGasBuffer).toBe(false)
  })

  it('includes ERC-20 approval gas reserve for Circle quotes when allowance is insufficient and skips it when approved (MSW-13)', async () => {
    const ARC_USDC = '0x3600000000000000000000000000000000000000' as const
    const ARC_EURC = '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1' as const
    const circleQuote: CircleQuote = {
      chainId: 5042,
      chainKey: 'Arc',
      fromToken: { symbol: 'USDC', name: 'USD Coin', address: ARC_USDC, decimals: 6, isNative: false },
      toToken: { symbol: 'EURC', name: 'Euro Coin', address: ARC_EURC, decimals: 6, isNative: false },
      fromAmount: '10',
      fromAmountBaseUnits: '10000000',
      toAmount: '9200000',
      toAmountFormatted: '9.2',
      toAmountMin: '9150000',
      toAmountMinFormatted: '9.15',
      toolName: 'Circle',
      executionDurationSec: 0,
      gasCostUsd: 0,
      fromAmountUsd: 0,
      toAmountUsd: 0,
      request: {
        chain: 'Arc',
        destination: 'Arc',
        from: owner,
        recipient: owner,
        tokenIn: ARC_USDC,
        tokenOut: ARC_EURC,
        amount: '10',
        slippageBps: 50,
        allowanceStrategy: 'approve',
      },
      estimate: {
        tokenIn: 'USDC',
        tokenOut: 'EURC',
        amountIn: '10',
        chain: Blockchain.Arc,
        chainIn: Blockchain.Arc,
        chainOut: Blockchain.Arc,
        fromAddress: owner,
        toAddress: owner,
        stopLimit: { token: 'EURC', amount: '9.15' },
        estimatedOutput: { token: 'EURC', amount: '9.2' },
        fees: [{ type: 'gas', token: 'USDC', amount: '0.01' }],
      },
    }

    rpc.balance.mockResolvedValue(parseEther('100'))
    // 1. Zero allowance -> includes live approval gas reserve
    rpc.read.mockResolvedValueOnce(0n)
    rpc.estimateGas.mockResolvedValueOnce(50_000n) // +25% = 62_500n * 15_000_000n = 937_500_000_000n
    const unapproved = await estimateMainnetSwapFunding(circleQuote, { chain: 'Arc', owner, tier: 'standard' })
    expect(unapproved.breakdown?.approvalGas).toBe(937_500_000_000n)
    expect(unapproved.reserve).toBeGreaterThan(unapproved.breakdown!.swapExecutionGas)

    // 2. Sufficient allowance -> approvalGas is 0n
    rpc.read.mockResolvedValueOnce(10_000_000n)
    const approved = await estimateMainnetSwapFunding(circleQuote, { chain: 'Arc', owner, tier: 'standard' })
    expect(approved.breakdown?.approvalGas).toBe(0n)
    expect(approved.reserve).toBe(approved.breakdown!.swapExecutionGas)
  })

  it('falls back to standard fee tier when priority tier is unavailable and parses scientific gas fees', async () => {
    const arbEthQuote: CircleQuote = {
      chainId: 42161,
      chainKey: 'Arbitrum',
      fromToken: { symbol: 'ETH', name: 'Ether', address: '0x0000000000000000000000000000000000000000', decimals: 18, isNative: true },
      toToken: { symbol: 'USDC', name: 'USD Coin', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6, isNative: false },
      fromAmount: '0.01',
      fromAmountBaseUnits: parseEther('0.01').toString(),
      toAmount: '25000000',
      toAmountFormatted: '25',
      toAmountMin: '24800000',
      toAmountMinFormatted: '24.8',
      toolName: 'Circle',
      executionDurationSec: 0,
      gasCostUsd: 0,
      fromAmountUsd: 0,
      toAmountUsd: 0,
      request: {
        chain: 'Arbitrum',
        destination: 'Base',
        from: owner,
        recipient: owner,
        tokenIn: 'NATIVE',
        tokenOut: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
        amount: '0.01',
        slippageBps: 50,
        allowanceStrategy: 'approve',
      },
      estimate: {
        tokenIn: 'NATIVE',
        tokenOut: 'USDC',
        amountIn: '0.01',
        chain: Blockchain.Arbitrum,
        chainIn: Blockchain.Arbitrum,
        chainOut: Blockchain.Base,
        fromAddress: owner,
        toAddress: owner,
        stopLimit: { token: 'USDC', amount: '24.8' },
        estimatedOutput: { token: 'USDC', amount: '25' },
        fees: [{ type: 'gas', token: 'ETH', amount: '3.15e-6' }],
      },
    }

    rpc.balance.mockResolvedValueOnce(parseEther('0.05'))
    // Mock omits `fast` (simulating Arbitrum returning maxPriorityFeePerGas = 0n) -> falls back to `standard`
    const funding = await estimateMainnetSwapFunding(arbEthQuote, { chain: 'Arbitrum', owner, tier: 'fast' })
    expect(funding.reserve).toBeGreaterThan(0n)
    expect(funding.breakdown?.source).toBe('quoted_fallback')
  })
})
