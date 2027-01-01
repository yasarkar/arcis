import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatUnits, parseUnits, type Address } from 'viem'
import { ARCIS_POOLS, poolMinOut } from '../../../config/poolsConfig'
import type { PoolExecutionContext } from '../poolTypes'

const { mockReadContract, mockWriteContract } = vi.hoisted(() => ({ mockReadContract: vi.fn(), mockWriteContract: vi.fn() }))
vi.mock('../../rpc', () => ({ resilientReadContract: mockReadContract, resilientWriteContract: mockWriteContract }))
vi.mock('../../modularWalletService', () => ({ getActiveSmartAccount: () => null, sendModularUserOperation: vi.fn() }))

import { executeZapIn } from '../poolDepositService'
import { executeSwapInPool } from '../poolSwapService'
import { approvedPoolMinOut, expectedPoolSwapOut } from '../poolUtils'
import { executeWithdrawFromPool } from '../poolWithdrawService'

const WALLET = `0x${'11'.repeat(20)}` as Address
const pool = ARCIS_POOLS.find((item) => item.id === 'usdc-weth-pool')!
const usdc = (value: string) => parseUnits(value, 6)
const weth = (value: string) => parseUnits(value, 18)

let reserves = { a: 0n, b: 0n }
let counterBalance = 0n
const approveToken = vi.fn()

function context(): PoolExecutionContext {
  return {
    walletAddress: WALLET,
    authSource: 'evm',
    publicClient: {
      estimateContractGas: vi.fn().mockResolvedValue(150_000n),
      readContract: (params: unknown) => mockReadContract(undefined, params),
    },
    queryClient: new QueryClient(),
    getWalletClient: vi.fn().mockResolvedValue({ getAddresses: async () => [WALLET] }),
    approveToken,
    waitForReceiptSafe: vi.fn().mockResolvedValue({ status: 'success', logs: [] }),
    invalidatePoolCaches: vi.fn().mockResolvedValue(undefined),
    livePrices: { btc: 50_000, eurc: 1.05, weth: 1_600 },
    userPoolPositions: {
      [pool.id]: {
        poolId: pool.id, stakedAmount: '200', stakedUsd: 200, earnedRewards: '0', earnedUsd: 0,
        lastUpdatedTimestamp: 0, isLpPosition: true, lpTokenBalance: '10', poolSharePct: 10, priceUnavailable: false,
      },
    },
    onchainPoolState: { [pool.contractAddress]: { totalLp: '100', reserveA: '3000', reserveB: '1' } },
    poolsWithUserStats: [],
  }
}

const writes = () => mockWriteContract.mock.calls.map(([, call]) => call)

beforeEach(() => {
  vi.clearAllMocks()
  reserves = { a: usdc('3000'), b: weth('1') }
  counterBalance = 0n
  mockWriteContract.mockResolvedValue(`0x${'ab'.repeat(32)}`)
  mockReadContract.mockImplementation(async (_client: unknown, { address, functionName }: { address: string; functionName: string }) => {
    if (functionName === 'reserveA') return reserves.a
    if (functionName === 'reserveB') return reserves.b
    if (functionName === 'totalLp') return weth('100')
    if (functionName === 'balanceOf') return address === pool.contractAddress ? weth('10') : counterBalance
    return 0n
  })
})

describe('approvedPoolMinOut', () => {
  it('never goes below the approved minimum and follows a better pool up', () => {
    expect(approvedPoolMinOut(1_000n, 1_000n, 50)).toBe(1_000n)
    expect(approvedPoolMinOut(2_000n, 1_000n, 50)).toBe(1_990n)
    expect(() => approvedPoolMinOut(999n, 1_000n, 50)).toThrow('approved minimum')
    expect(() => approvedPoolMinOut(999n, 0n, 50)).toThrow('missing')
  })
})

describe('pool swap', () => {
  it('asks for no approval or signature when the live output is one unit below the approved minimum', async () => {
    const live = expectedPoolSwapOut(pool, usdc('30'), reserves.a, reserves.b)
    await expect(executeSwapInPool(context(), pool.id, 'USDC', 'WETH', '30', formatUnits(live + 1n, 18))).rejects.toThrow('approved minimum')
    expect(approveToken).not.toHaveBeenCalled()
    expect(mockWriteContract).not.toHaveBeenCalled()
  })

  it('tightens a stale minimum to the live pool, in both directions', async () => {
    await executeSwapInPool(context(), pool.id, 'USDC', 'WETH', '30', '0.001', false, 0.5)
    await executeSwapInPool(context(), pool.id, 'WETH', 'USDC', '0.01', '1', false, 0.5)
    expect(writes()[0].args).toContain(poolMinOut(expectedPoolSwapOut(pool, usdc('30'), reserves.a, reserves.b), 50))
    expect(writes()[1].args).toContain(poolMinOut(expectedPoolSwapOut(pool, weth('0.01'), reserves.b, reserves.a), 50))
  })
})

describe('1-click zap', () => {
  const shown = { tokenA: 3000, tokenB: 1 }

  it('asks for no signature when the pool moved away from the displayed price', async () => {
    reserves = { a: usdc('3100'), b: weth('0.97') }
    await expect(executeZapIn(context(), pool.id, 'USDC', '60', 0.5, shown)).rejects.toThrow('approved minimum')
    expect(approveToken).not.toHaveBeenCalled()
    expect(mockWriteContract).not.toHaveBeenCalled()
  })

  it('refuses a zap that has no displayed quote', async () => {
    await expect(executeZapIn(context(), pool.id, 'USDC', '60', 0.5)).rejects.toThrow('quote is missing')
    expect(mockWriteContract).not.toHaveBeenCalled()
  })

  it('signs the displayed price for the funded amount', async () => {
    mockWriteContract.mockImplementation(async () => { counterBalance += weth('0.0098'); return `0x${'ab'.repeat(32)}` })
    await executeZapIn(context(), pool.id, 'USDC', '60', 0.5, shown)
    expect(writes()[0].args).toContain(poolMinOut(expectedPoolSwapOut(pool, usdc('30'), reserves.a, reserves.b), 50))
  })
})

describe('USDC payout after a removal', () => {
  const withdraw = async (after: { a: bigint; b: bigint }) => {
    mockWriteContract.mockImplementation(async (_wallet: unknown, call: { functionName: string }) => {
      if (call.functionName === 'removeLiquidity') { reserves = after; counterBalance = weth('0.1') }
      return `0x${'ab'.repeat(32)}`
    })
    return executeWithdrawFromPool(context(), pool.id, '200', 'usdc', undefined, 0.5)
  }

  it('swaps the counter token at the price the user saw', async () => {
    const result = await withdraw({ a: usdc('2700'), b: weth('0.9') })
    expect(result.autoSwapFailed).toBe(false)
    expect(writes()).toHaveLength(2)
  })

  it('keeps the counter token when the pool price moved in between', async () => {
    const result = await withdraw({ a: usdc('2500'), b: weth('0.975') })
    expect(result).toMatchObject({ autoSwapFailed: true, counterTokenSymbol: 'WETH', counterAmount: '0.1' })
    expect(writes().map((call) => call.functionName)).toEqual(['removeLiquidity'])
  })
})
