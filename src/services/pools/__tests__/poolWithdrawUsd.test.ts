import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseUnits, type Address } from 'viem'
import { ARCIS_POOLS } from '../../../config/poolsConfig'
import type { PoolExecutionContext, UserPoolPosition } from '../poolTypes'

const { mockReadContract, mockWriteContract } = vi.hoisted(() => ({
  mockReadContract: vi.fn(),
  mockWriteContract: vi.fn(),
}))

vi.mock('../../rpc', () => ({
  resilientReadContract: mockReadContract,
  resilientWriteContract: mockWriteContract,
}))

vi.mock('../../modularWalletService', () => ({
  getActiveSmartAccount: () => null,
  sendModularUserOperation: vi.fn(),
}))

import { executeWithdrawFromPool, resolveLpWithdrawShares } from '../poolWithdrawService'

describe('resolveLpWithdrawShares — explicit USD withdrawal', () => {
  it('computes proportional LP shares when 1 LP > $1 (never mistakes USD input for raw LP count)', () => {
    // 100 LP worth $200 USD (1 LP = $2). Withdrawing $100 USD must burn 50 LP, not all 100 LP.
    const userLpRaw = parseUnits('100', 18)
    const shares = resolveLpWithdrawShares({
      withdrawAmountUsd: 100,
      userPos: { stakedUsd: 200, priceUnavailable: false },
      userLpRaw,
    })
    expect(shares).toBe(parseUnits('50', 18))
  })

  it('computes proportional LP shares when 1 LP < $1 (never under-withdraws)', () => {
    // 500 LP worth $50 USD (1 LP = $0.10). Withdrawing $25 USD must burn 250 LP, not 25 LP.
    const userLpRaw = parseUnits('500', 18)
    const shares = resolveLpWithdrawShares({
      withdrawAmountUsd: 25,
      userPos: { stakedUsd: 50, priceUnavailable: false },
      userLpRaw,
    })
    expect(shares).toBe(parseUnits('250', 18))
  })

  it('burns full balance at >= 99.9% of stakedUsd', () => {
    const userLpRaw = parseUnits('123.456789', 18)
    expect(
      resolveLpWithdrawShares({
        withdrawAmountUsd: 199.85,
        userPos: { stakedUsd: 200, priceUnavailable: false },
        userLpRaw,
      })
    ).toBe(userLpRaw)
  })

  it('refuses withdrawal when priceUnavailable is true even if USD input <= LP count', () => {
    expect(() =>
      resolveLpWithdrawShares({
        withdrawAmountUsd: 10,
        userPos: { stakedUsd: 200, priceUnavailable: true },
        userLpRaw: parseUnits('100', 18),
      })
    ).toThrow(/price feed unverified/i)
  })

  it('refuses withdrawal when userStakedUsd <= 0 or amount <= 0', () => {
    expect(() =>
      resolveLpWithdrawShares({
        withdrawAmountUsd: 10,
        userPos: { stakedUsd: 0, priceUnavailable: false },
        userLpRaw: parseUnits('100', 18),
      })
    ).toThrow(/price feed unverified/i)

    expect(() =>
      resolveLpWithdrawShares({
        withdrawAmountUsd: 0,
        userPos: { stakedUsd: 100, priceUnavailable: false },
        userLpRaw: parseUnits('100', 18),
      })
    ).toThrow(/greater than 0/i)
  })
})

describe('executeWithdrawFromPool — LP USD lock & optimistic state', () => {
  const walletAddress = `0x${'11'.repeat(20)}` as Address
  const pool = ARCIS_POOLS.find((p) => p.id === 'usdc-eurc-stable-pool')!

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('passes USD-proportional LP shares to removeLiquidity and updates lpTokenBalance with remaining shares', async () => {
    const userLpRaw = parseUnits('100', 18)
    const queryClient = new QueryClient()
    const initialPosition: UserPoolPosition = {
      poolId: pool.id,
      stakedAmount: '200.00',
      stakedUsd: 200,
      earnedRewards: '0.0000',
      earnedUsd: 0,
      lastUpdatedTimestamp: Date.now(),
      isLpPosition: true,
      lpTokenBalance: '100',
      poolSharePct: 50,
      priceUnavailable: false,
    }
    queryClient.setQueryData(['userPoolPositions', walletAddress], {
      [pool.id]: initialPosition,
    })

    mockReadContract.mockResolvedValue(userLpRaw)
    mockWriteContract.mockResolvedValue(`0x${'ab'.repeat(32)}`)

    const ctx: PoolExecutionContext = {
      walletAddress,
      authSource: 'evm',
      publicClient: {
        estimateContractGas: vi.fn().mockResolvedValue(150_000n),
      },
      queryClient,
      getWalletClient: vi.fn().mockResolvedValue({
        getAddresses: vi.fn().mockResolvedValue([walletAddress]),
      }),
      approveToken: vi.fn(),
      waitForReceiptSafe: vi.fn().mockResolvedValue({ status: 'success' }),
      invalidatePoolCaches: vi.fn().mockResolvedValue(undefined),
      livePrices: { btc: 68000, eurc: 1.08, weth: 2600 },
      userPoolPositions: { [pool.id]: initialPosition },
      onchainPoolState: {
        [pool.contractAddress]: {
          totalLp: '200',
          reserveA: '200',
          reserveB: '185.185185',
        },
      },
      poolsWithUserStats: [],
    }

    const result = await executeWithdrawFromPool(ctx, pool.id, '100', 'dual', undefined, 0.5)

    expect(mockWriteContract).toHaveBeenCalledTimes(1)
    const writeArgs = mockWriteContract.mock.calls[0][1]
    expect(writeArgs.functionName).toBe('removeLiquidity')
    // $100 out of $200 on 100 LP -> 50 LP (NOT 100 LP)
    expect(writeArgs.args[0]).toBe(parseUnits('50', 18))
    expect(result.lpBurned).toBe('50')

    const updated = queryClient.getQueryData<Record<string, UserPoolPosition>>([
      'userPoolPositions',
      walletAddress,
    ])?.[pool.id]
    expect(updated?.stakedUsd).toBe(100)
    expect(updated?.stakedAmount).toBe('100.00')
    expect(updated?.lpTokenBalance).toBe('50')
  })
})
