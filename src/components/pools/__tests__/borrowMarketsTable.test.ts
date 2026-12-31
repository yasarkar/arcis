import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { BorrowMarket } from '../../../services/borrowService'
import BorrowMarketsTable from '../mainnet/BorrowMarketsTable'
import {
  BORROW_TABLE_COLUMNS,
  EMPTY_BORROW_FILTERS,
  filterAndSortBorrowMarkets, stableLiquidity,
  loadBorrowVisibleColumns,
} from '../mainnet/borrowTableConfig'

function makeMarket(overrides: Partial<BorrowMarket>): BorrowMarket {
  return {
    marketId: '0x0000000000000000000000000000000000000000000000000000000000000001',
    protocol: 'MORPHO',
    chain: 'Arc',
    collateralAsset: { symbol: 'cirBTC', address: '0x1', decimals: 8 },
    loanAsset: { symbol: 'USDC', address: '0x2', decimals: 6, priceUsd: 1 },
    lltv: 0.86,
    borrowApy: 0.0058,
    utilization: 0.4873,
    liquidityAmount: 78_660_000,
    liquidityFormatted: '78660000',
    totalBorrowedAmount: 74_760_000,
    refreshedAt: '2026-09-14T12:00:00Z',
    totalLiquidityAmount: 169_740_000,
    reallocatableLiquidityAmount: 91_080_000,
    totalCollateralAmount: 2910.53,
    totalCollateralUsd: 131_970_000,
    borrowRate6h: 0.0059,
    borrowRate24h: 0.0061,
    borrowRate7d: 0.0073,
    borrowRate30d: 0.0085,
    lendRate6h: 0.0028,
    lendRate24h: 0.0029,
    lendRate7d: 0.0031,
    lendRate30d: 0.0034,
    trustedBy: [
      { name: 'Galaxy', imageUrl: 'https://cdn.morpho.org/v2/assets/images/galaxy.png', verified: true, vaultCount: 1, allocatedAmount: 10_000_000 },
      { name: 'Gauntlet', imageUrl: null, verified: true, vaultCount: 2, allocatedAmount: 8_000_000 },
      { name: 'Bitwise', imageUrl: null, verified: true, vaultCount: 1, allocatedAmount: 2_000_000 },
    ],
    oracleAddress: '0x6B585b7217E29F11A3b743A6a7bB84754cbA6727',
    creationTimestamp: 1789487123,
    ...overrides,
  }
}

describe('borrowTableConfig — Morpho 14-column filtering and sorting', () => {
  const m1 = makeMarket({
    marketId: '0x01',
    collateralAsset: { symbol: 'cirBTC', address: '0x1', decimals: 8 },
    loanAsset: { symbol: 'USDC', address: '0x2', decimals: 6, priceUsd: 1 },
    lltv: 0.86,
    borrowApy: 0.0058,
    borrowRate6h: 0.0059,
    borrowRate7d: 0.0073,
    lendRate6h: 0.0028,
    utilization: 0.4873,
    liquidityAmount: 78_660_000,
    totalBorrowedAmount: 74_760_000,
    totalLiquidityAmount: 169_740_000,
    totalCollateralUsd: 131_970_000,
  })
  const m2 = makeMarket({
    marketId: '0x02',
    collateralAsset: { symbol: 'WETH', address: '0x3', decimals: 18 },
    loanAsset: { symbol: 'EURC', address: '0x4', decimals: 6, priceUsd: 1.1 },
    lltv: 0.915,
    borrowApy: 0.0192,
    borrowRate6h: 0.0192,
    borrowRate7d: 0.0139,
    lendRate6h: 0.0175,
    utilization: 0.9152,
    liquidityAmount: 500_000,
    totalBorrowedAmount: 2_300_000,
    totalLiquidityAmount: 550_000,
    totalCollateralUsd: 4_000_000,
  })
  const m3 = makeMarket({
    marketId: '0x03',
    collateralAsset: { symbol: 'syrupUSDC', address: '0x5', decimals: 6 },
    loanAsset: { symbol: 'USDC', address: '0x2', decimals: 6, priceUsd: 1 },
    lltv: 0.77,
    borrowApy: 0.06,
    borrowRate6h: null,
    borrowRate7d: null,
    lendRate6h: null,
    utilization: 1,
    liquidityAmount: 0,
    totalBorrowedAmount: 100_000,
    totalLiquidityAmount: null,
    totalCollateralUsd: null,
    trustedBy: [],
  })
  const all = [m1, m2, m3]

  it('includes a market with only the second eligible collateral in the wallet', () => {
    const market = { ...m1, protocol: 'AAVE', collateralAssets: [
      { ...m1.collateralAsset, reserveId: 'one', canSupply: true },
      { ...m2.collateralAsset, reserveId: 'two', canSupply: true },
    ] }
    const filter = { ...EMPTY_BORROW_FILTERS, inWalletOnly: true }
    const sort = { field: 'outstandingLoans', direction: 'desc' } as const
    expect(filterAndSortBorrowMarkets([market], filter, sort, { '0x3': 1 })).toEqual([market])
    expect(filterAndSortBorrowMarkets([market], { ...filter, collaterals: ['cirBTC'] }, sort, { '0x3': 1 })).toEqual([])
    market.collateralAssets[1].canSupply = false
    expect(filterAndSortBorrowMarkets([market], filter, sort, { '0x3': 1 })).toEqual([])
  })
  const pair = (m: BorrowMarket) => `${m.collateralAsset.symbol}/${m.loanAsset.symbol}`

  it('defines the exact 14 Morpho Variable Rate Markets columns in order', () => {
    expect(BORROW_TABLE_COLUMNS.map((c) => c.label)).toEqual([
      'Network',
      'Loan',
      'Collateral',
      'CF / LLTV',
      'Trusted by',
      'Outstanding Loans',
      'Hub / Total Liquidity',
      'Borrow Rate (6h)',
      'Lend Rate (6h)',
      'Utilization',
      'Borrowable / Liquidity',
      'Supply / Collateral',
      'Instant Rate',
      '7D Rate',
    ])
  })

  it('filters by loan, collateral, exclusion, liquidity, Morpho enriched metrics, inWallet, and search', () => {
    expect(filterAndSortBorrowMarkets(all, { ...EMPTY_BORROW_FILTERS, loanAssets: ['EURC'] }, { field: 'outstandingLoans', direction: 'desc' }).map(pair)).toEqual(['WETH/EURC'])
    expect(filterAndSortBorrowMarkets(all, { ...EMPTY_BORROW_FILTERS, collaterals: ['cirBTC'] }, { field: 'outstandingLoans', direction: 'desc' }).map(pair)).toEqual(['cirBTC/USDC'])
    expect(filterAndSortBorrowMarkets(all, { ...EMPTY_BORROW_FILTERS, excludedCollaterals: ['syrupUSDC'] }, { field: 'outstandingLoans', direction: 'desc' }).map(pair)).toEqual(['cirBTC/USDC', 'WETH/EURC'])
    expect(filterAndSortBorrowMarkets(all, { ...EMPTY_BORROW_FILTERS, hasLiquidityOnly: true }, { field: 'outstandingLoans', direction: 'desc' }).map(pair)).toEqual(['cirBTC/USDC', 'WETH/EURC'])
    expect(filterAndSortBorrowMarkets(all, { ...EMPTY_BORROW_FILTERS, minTotalLiquidity: '10000000' }, { field: 'outstandingLoans', direction: 'desc' }).map(pair)).toEqual(['cirBTC/USDC'])
    expect(filterAndSortBorrowMarkets(all, { ...EMPTY_BORROW_FILTERS, minTotalCollateral: '1000000' }, { field: 'outstandingLoans', direction: 'desc' }).map(pair)).toEqual(['cirBTC/USDC', 'WETH/EURC'])
    expect(filterAndSortBorrowMarkets(all, { ...EMPTY_BORROW_FILTERS, minBorrowRate6h: '1' }, { field: 'outstandingLoans', direction: 'desc' }).map(pair)).toEqual(['WETH/EURC'])
    expect(filterAndSortBorrowMarkets(all, { ...EMPTY_BORROW_FILTERS, minLendRate6h: '1' }, { field: 'outstandingLoans', direction: 'desc' }).map(pair)).toEqual(['WETH/EURC'])
    expect(filterAndSortBorrowMarkets(all, { ...EMPTY_BORROW_FILTERS, minLltv: '90' }, { field: 'outstandingLoans', direction: 'desc' }).map(pair)).toEqual(['WETH/EURC'])
    expect(filterAndSortBorrowMarkets(all, { ...EMPTY_BORROW_FILTERS, minUtilization: '90', maxUtilization: '95' }, { field: 'outstandingLoans', direction: 'desc' }).map(pair)).toEqual(['WETH/EURC'])
    expect(filterAndSortBorrowMarkets(all, { ...EMPTY_BORROW_FILTERS, inWalletOnly: true }, { field: 'outstandingLoans', direction: 'desc' }, { '0x3': 1.5, '0x1': 0 }).map(pair)).toEqual(['WETH/EURC'])
    expect(filterAndSortBorrowMarkets(all, { ...EMPTY_BORROW_FILTERS, search: 'gauntlet' }, { field: 'outstandingLoans', direction: 'desc' }).map(pair)).toEqual(['cirBTC/USDC', 'WETH/EURC'])
  })

  it('prices each asset and counts a shared Aave Hub only once', () => {
    const [usdc, eurc] = all.map(m => ({ ...m, totalLiquidityAmount: 100, protocol: 'AAVE', hubAddress: '0x1' }))
    expect(stableLiquidity([usdc, eurc, { ...eurc, marketId: 'second-spoke' }]).total).toBeCloseTo(210)
    expect(stableLiquidity([{ ...eurc, loanAsset: { ...eurc.loanAsset, priceUsd: null } }])).toEqual({ total: null, missing: 1 })
  })
  it('always sorts null enriched metrics to the bottom in both directions', () => {
    const b6Desc = filterAndSortBorrowMarkets(all, EMPTY_BORROW_FILTERS, { field: 'borrowRate6h', direction: 'desc' }).map(pair)
    const b6Asc = filterAndSortBorrowMarkets(all, EMPTY_BORROW_FILTERS, { field: 'borrowRate6h', direction: 'asc' }).map(pair)
    expect(b6Desc).toEqual(['WETH/EURC', 'cirBTC/USDC', 'syrupUSDC/USDC'])
    expect(b6Asc).toEqual(['cirBTC/USDC', 'WETH/EURC', 'syrupUSDC/USDC'])

    const totLiqDesc = filterAndSortBorrowMarkets(all, EMPTY_BORROW_FILTERS, { field: 'totalLiquidity', direction: 'desc' }).map(pair)
    expect(totLiqDesc).toEqual(['cirBTC/USDC', 'WETH/EURC', 'syrupUSDC/USDC'])
  })

  it('keeps defaults when window.localStorage is unavailable', () => {
    const cols = loadBorrowVisibleColumns()
    expect(cols.loan).toBe(true)
    expect(cols.trustedBy).toBe(true)
    expect(cols.borrowRate7d).toBe(true)
  })
})

describe('BorrowMarketsTable SSR markup', () => {
  it('renders all 14 Morpho Variable Rate headers, Trusted by stack, USD badges, Active badge, and no fullscreen button', () => {
    const html = renderToStaticMarkup(
      React.createElement(BorrowMarketsTable, {
        markets: [
          makeMarket({
            marketId: '0xc2db905f00000000000000000000000000000000000000000000000000000001',
          }),
          makeMarket({
            marketId: '0x02',
            collateralAsset: { symbol: 'WETH', address: '0x3', decimals: 18 },
            loanAsset: { symbol: 'USDC', address: '0x2', decimals: 6, priceUsd: 1 },
            totalBorrowedAmount: 0.001,
            liquidityAmount: 0.002,
            totalLiquidityAmount: 0.002,
            totalCollateralAmount: 0.0001,
            totalCollateralUsd: 0.005,
            borrowRate6h: null,
            lendRate6h: null,
            borrowRate7d: null,
            trustedBy: [],
          }),
        ],
        activeLoanMarketIds: new Set(['0xc2db905f00000000000000000000000000000000000000000000000000000001']),
        walletConnected: true,
        walletAssetBalances: { CIRBTC: 0.5 },
        tokenPrices: { USDC: 1 },
        isLoading: false,
        onSelectMarket: vi.fn(),
      })
    )

    expect(html).toContain('data-testid="borrow-markets-table"')
    expect(html).toContain('data-testid="listing-filters"')
    expect(html).toContain('data-testid="filter-trigger-protocol"')
    expect(html).toContain('data-testid="filter-trigger-loan"')
    expect(html).toContain('data-testid="filter-trigger-collateral"')
    expect(html).toContain('data-testid="master-filter-trigger"')
    expect(html).toContain('data-testid="in-wallet-filter-switch"')
    expect(html).toContain('data-testid="table-search"')
    expect(html).toContain('data-testid="table-properties-trigger"')
    expect(html).not.toContain('aria-label="Browse in full screen"')

    for (const label of [
      'Network',
      'Loan',
      'Collateral',
      'CF / LLTV',
      'Trusted by',
      'Outstanding Loans',
      'Hub / Total Liquidity',
      'Borrow Rate (6h)',
      'Lend Rate (6h)',
      'Utilization',
      'Borrowable / Liquidity',
      'Supply / Collateral',
      'Instant Rate',
      '7D Rate',
    ]) {
      expect(html).toContain(label)
    }

    expect(html).toContain('Active')
    expect(html).toContain('86.00%')
    expect(html).toContain('48.73%')
    expect(html).toContain('+1') // 3 trusted curators -> 2 avatars + +1
    expect(html).toContain('https://cdn.morpho.org/v2/assets/images/galaxy.png')
    expect(html).toContain('$169.74M')
    expect(html).toContain('$131.97M')
    expect(html).toContain('&lt;$0.01')
  })
})
