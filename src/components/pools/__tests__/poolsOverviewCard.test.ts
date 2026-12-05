import { readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import PoolsOverviewCard from '../PoolsOverviewCard'
import PoolTableRow from '../PoolTableRow'
import { resolvePoolsPricing } from '../../../hooks/usePoolsData'
import { POOL_CONTRACTS, type PoolConfig } from '../../../config/poolsConfig'

const makePool = (overrides: Partial<PoolConfig>): PoolConfig =>
  ({
    id: 'pool-1',
    name: 'Pool 1',
    subtitle: 'Sub',
    description: 'Desc',
    category: 'liquidity',
    tokens: [],
    apy: 10,
    apyType: 'APY',
    apyBadge: '10%',
    tvlUsd: 1000,
    volume24hUsd: 1000,
    lockPeriod: 'No Lock',
    riskLevel: 'Safe',
    feeShare: '0.12%',
    contractAddress: '0x0000000000000000000000000000000000000001',
    depositTokenSymbol: 'USDC',
    rewardTokenSymbol: 'USDC',
    isLiveOnChain: true,
    executionMode: 'onchain_verified',
    tags: [],
    yieldOrigin: 'Swap Fees',
    yieldOriginDetails: 'Fees',
    isLpPool: true,
    feeTierPercent: 0.12,
    paused: false,
    ...overrides,
  }) as PoolConfig

describe('PoolsOverviewCard — live pool filtering and on-chain fee calculation', () => {
  it('counts only active live AMM liquidity pools (excludes vaults, paused, preview, and zero-address pools)', () => {
    const pools: PoolConfig[] = [
      makePool({ id: 'live-1', feeTierPercent: 0.12, volume24hUsd: 1000 }), // $1.20 fee
      makePool({ id: 'live-2', feeTierPercent: 0.30, volume24hUsd: 2000 }), // $6.00 fee
      makePool({ id: 'vault', category: 'vault', isLpPool: false, feeTierPercent: undefined, volume24hUsd: 500 }), // excluded from count, 0% fee
      makePool({ id: 'paused-pool', paused: true, volume24hUsd: 10000, feeTierPercent: 0.30 }), // excluded
      makePool({ id: 'preview-pool', isLiveOnChain: false, executionMode: 'preview', volume24hUsd: 10000 }), // excluded
      makePool({
        id: 'zero-addr-pool',
        contractAddress: '0x0000000000000000000000000000000000000000',
        volume24hUsd: 10000,
      }), // excluded
    ]

    const html = renderToStaticMarkup(
      React.createElement(PoolsOverviewCard, {
        totalTvlUsd: 5000,
        pools,
        totalPoolTxCount: 42,
        userTotalDepositedUsd: 0,
        userTotalClaimableRewardsUsd: 0,
        dailyYieldGeneratedUsd: 0,
        walletConnected: false,
        onClaimAll: () => {},
      })
    )

    // Pools count = 2 (live-1 and live-2 only)
    expect(html).toContain('>2<')
    // 24h Volume = 1000 + 2000 + 500 = $3.50K
    expect(html).toContain('$3.50K')
    // 24h Fees = 1.20 + 6.00 + 0 (vault has no feeTierPercent, must NOT fallback to 0.25%) = $7.20
    expect(html).toContain('$7.20')
    expect(html).toContain('>42<')
  })

  it('propagates on-chain swapFeeBps, paused status, and priceFeedStatus without Math.floor truncation', () => {
    const usePoolsSource = readFileSync(new URL('../../../hooks/usePoolsData.ts', import.meta.url), 'utf8')
    const poolQueriesSource = readFileSync(
      new URL('../../../services/pools/poolQueries.ts', import.meta.url),
      'utf8'
    )

    expect(poolQueriesSource).toContain("functionName: 'paused'")
    expect(usePoolsSource).toContain('resolveOnchainFeePct')
    expect(usePoolsSource).toContain('stateEntry?.swapFeeBps')
    expect(usePoolsSource).toContain('feeTierPercent,')
    expect(usePoolsSource).toContain('paused,')
    expect(usePoolsSource).toContain('priceFeedStatus,')
    expect(usePoolsSource).not.toMatch(/Math\.floor\(reserveUsd\)/)
    expect(usePoolsSource).not.toMatch(/Math\.floor\(assetsUsd\)/)
  })

  it('derives prices from on-chain USDC pools when oracle and snapshot are unavailable', () => {
    const onchainState = {
      [POOL_CONTRACTS.STABLE_SWAP_POOL]: { reserveA: '1100', reserveB: '1000' }, // EURC = 1.10
      [POOL_CONTRACTS.CONSTANT_PRODUCT_POOL]: { reserveA: '85000', reserveB: '1' }, // cirBTC = 85000
      [POOL_CONTRACTS.WETH_POOL]: { reserveA: '3200', reserveB: '1' }, // WETH = 3200
    }

    const res = resolvePoolsPricing(undefined, onchainState, { source: 'static_fallback' })
    expect(res.eurcPrice).toBeCloseTo(1.1, 4)
    expect(res.btcPrice).toBeCloseTo(85000, 4)
    expect(res.wethPrice).toBeCloseTo(3200, 4)
    expect(res.priceFeedStatus.source).toBe('onchain_spot')
  })

  it('shows an English info badge and tooltip only when oracle is not live', () => {
    const baseProps = {
      totalTvlUsd: 5000,
      pools: [makePool({ id: 'live-1' })],
      totalPoolTxCount: 10,
      userTotalDepositedUsd: 0,
      userTotalClaimableRewardsUsd: 0,
      dailyYieldGeneratedUsd: 0,
      walletConnected: false,
      onClaimAll: () => {},
    }

    const liveHtml = renderToStaticMarkup(
      React.createElement(PoolsOverviewCard, {
        ...baseProps,
        priceFeedStatus: { source: 'live_oracle', provider: 'CoinGecko' },
      })
    )
    expect(liveHtml).not.toContain('Cached Oracle')
    expect(liveHtml).not.toContain('On-Chain Spot')
    expect(liveHtml).not.toContain('Fallback Price')

    const snapshotHtml = renderToStaticMarkup(
      React.createElement(PoolsOverviewCard, {
        ...baseProps,
        priceFeedStatus: {
          source: 'redis_snapshot',
          snapshotUpdatedAt: Date.now() - 5 * 60_000,
        },
      })
    )
    expect(snapshotHtml).toContain('Cached Oracle')
    expect(snapshotHtml).toContain('Live price oracle is temporarily unavailable.')

    const spotHtml = renderToStaticMarkup(
      React.createElement(PoolsOverviewCard, {
        ...baseProps,
        priceFeedStatus: { source: 'onchain_spot' },
      })
    )
    expect(spotHtml).toContain('On-Chain Spot')
    expect(spotHtml).toContain('estimated from live on-chain Arc USDC pool reserves')

    const fallbackHtml = renderToStaticMarkup(
      React.createElement(PoolsOverviewCard, {
        ...baseProps,
        priceFeedStatus: { source: 'static_fallback' },
      })
    )
    expect(fallbackHtml).toContain('Fallback Price')
    expect(fallbackHtml).toContain('static fallback prices')
  })

  it('formats 24h Volume with 2 decimals in both PoolsOverviewCard and PoolTableRow (e.g. $24.80)', () => {
    const pool = makePool({
      id: 'usdc-eurc-stable-pool',
      volume24hUsd: 24.8,
      feeTierPercent: 0.12,
      tvlUsd: 1500,
    })

    const overviewHtml = renderToStaticMarkup(
      React.createElement(PoolsOverviewCard, {
        totalTvlUsd: 1500,
        pools: [pool],
        totalPoolTxCount: 1,
        userTotalDepositedUsd: 0,
        userTotalClaimableRewardsUsd: 0,
        dailyYieldGeneratedUsd: 0,
        walletConnected: false,
        onClaimAll: () => {},
      })
    )
    const rowHtml = renderToStaticMarkup(
      React.createElement(
        'table',
        null,
        React.createElement(
          'tbody',
          null,
          React.createElement(PoolTableRow, {
            pool,
            onSelect: () => {},
            walletConnected: false,
          })
        )
      )
    )

    expect(overviewHtml).toContain('$24.80')
    expect(rowHtml).toContain('$24.80')
    expect(rowHtml).not.toContain('>$25<')
  })

  it('keeps invalidatePoolCaches non-blocking and clears claimable rewards optimistically on harvest', () => {
    const usePoolsSource = readFileSync(new URL('../../../hooks/usePoolsData.ts', import.meta.url), 'utf8')
    const claimServiceSource = readFileSync(
      new URL('../../../services/pools/poolClaimService.ts', import.meta.url),
      'utf8'
    )

    // invalidatePoolCaches must not await query refetches or TOTAL_POOL_TX_COUNT_QUERY_KEY on the tx path
    const invStart = usePoolsSource.indexOf('const invalidatePoolCaches')
    const invEnd = usePoolsSource.indexOf('const debounceInvalidateTimerRef')
    const invSection = usePoolsSource.slice(invStart, invEnd)
    expect(invSection).not.toContain('await Promise.all')
    expect(invSection).not.toContain('TOTAL_POOL_TX_COUNT_QUERY_KEY')

    // executeClaimPoolRewards zeroes earnedUsd optimistically and does not block on invalidatePoolCaches
    expect(claimServiceSource).toContain('userPoolPositionsQueryKey(targetAccount)')
    expect(claimServiceSource).toContain('earnedUsd: 0')
    expect(claimServiceSource).toContain('void invalidatePoolCaches()')
  })
})
