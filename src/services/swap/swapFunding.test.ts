import { describe, expect, it, vi } from 'vitest'
import { parseEther } from 'viem'
import type { MainnetSwapQuote } from '../mainnetSwapService'
import { estimateMainnetSwapFunding } from './mainnetSwapFunding'
import { assertSwapFunding, resolveSwapMaxAmount, swapSpendableUnits, type SwapFunding } from './swapFunding'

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
vi.mock('viem/op-stack', () => ({ estimateL1Fee: rpc.l1Fee }))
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
})
