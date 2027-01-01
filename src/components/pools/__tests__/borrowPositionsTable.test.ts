import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { normalizeBorrowLoans } from '../../../services/borrowService'
import BorrowPositionsTable from '../mainnet/BorrowPositionsTable'
import {
  sortBorrowPositionRows,
  summarizeBorrowPositions,
  type BorrowPositionRow,
} from '../mainnet/borrowTableConfig'

function makeRow(overrides: Partial<BorrowPositionRow> = {}): BorrowPositionRow {
  return {
    rowKey: 'loan-1',
    protocol: 'MORPHO',
    chain: 'Arc',
    marketId: '0x2f192dcd77943c7771aea0aedacb957844cf53a4a5218da4b04037bd2c759b75',
    loanSymbol: 'USDC',
    loanAmount: 0.05,
    loanFormatted: '0.050000',
    loanUsd: 0.049,
    collateralSymbol: 'WETH',
    collateralAmount: 0.0001,
    collateralFormatted: '0.0001',
    collateralUsd: 0.15,
    isSpokeCollateral: false,
    rateApy: 0.0075,
    healthFactor: 2.629,
    ltv: 0.33,
    lltv: 0.86,
    liquidationPrice: '1000',
    liquidationPriceSymbol: 'USDC',
    utilization: 0.3309,
    accruedInterestAmount: 0.0002,
    accruedInterestFormatted: '0.0002',
    accruedInterestUsd: 0.0002,
    ...overrides,
  }
}

describe('normalizeBorrowLoans accruedInterest null handling', () => {
  it('keeps missing accruedInterest as null instead of coercing to zero', () => {
    const [missing, zero] = normalizeBorrowLoans([
      {
        loanId: 'l1',
        marketId: 'm1',
        collateral: { symbol: 'WETH', amount: '1' },
        borrowed: { symbol: 'USDC', amount: '100' },
      },
      {
        loanId: 'l2',
        marketId: 'm2',
        collateral: { symbol: 'WETH', amount: '1' },
        borrowed: { symbol: 'USDC', amount: '100' },
        accruedInterest: { amount: '0' },
      },
    ])
    expect(missing.accruedInterestAmount).toBeNull()
    expect(zero.accruedInterestAmount).toBe('0')
  })
})

describe('sortBorrowPositionRows', () => {
  it('always sorts null metrics to the bottom in both asc and desc directions', () => {
    const complete = makeRow({ rowKey: 'a', loanSymbol: 'USDC', healthFactor: 2.629, utilization: 0.3309, accruedInterestUsd: 0.05 })
    const missing = makeRow({
      rowKey: 'b',
      loanSymbol: 'EURC',
      healthFactor: null,
      utilization: null,
      accruedInterestAmount: null,
      accruedInterestFormatted: null,
      accruedInterestUsd: null,
    })

    expect(sortBorrowPositionRows([missing, complete], { field: 'health', direction: 'desc' }).map((r) => r.rowKey)).toEqual(['a', 'b'])
    expect(sortBorrowPositionRows([missing, complete], { field: 'health', direction: 'asc' }).map((r) => r.rowKey)).toEqual(['a', 'b'])
    expect(sortBorrowPositionRows([missing, complete], { field: 'utilization', direction: 'asc' }).map((r) => r.rowKey)).toEqual(['a', 'b'])
    expect(sortBorrowPositionRows([missing, complete], { field: 'accruedInterest', direction: 'desc' }).map((r) => r.rowKey)).toEqual(['a', 'b'])
  })

  it('never mixes USD values with raw token amounts when sorting unpriced rows', () => {
    const priced = makeRow({ rowKey: 'priced', loanUsd: 50, loanAmount: 50, collateralUsd: 100, collateralAmount: 1 })
    const unpriced = makeRow({ rowKey: 'unpriced', loanUsd: null, loanAmount: 10_000, collateralUsd: null, collateralAmount: 10_000 })

    expect(sortBorrowPositionRows([unpriced, priced], { field: 'loan', direction: 'desc' }).map((r) => r.rowKey)).toEqual(['priced', 'unpriced'])
    expect(sortBorrowPositionRows([unpriced, priced], { field: 'loan', direction: 'asc' }).map((r) => r.rowKey)).toEqual(['priced', 'unpriced'])
    expect(sortBorrowPositionRows([unpriced, priced], { field: 'collateral', direction: 'desc' }).map((r) => r.rowKey)).toEqual(['priced', 'unpriced'])
  })
})

describe('summarizeBorrowPositions', () => {
  it('deduplicates shared Aave spoke collateral and tracks partial/unpriced counts', () => {
    const sharedSpoke = '0x1111111111111111111111111111111111111111'
    const aave1 = makeRow({
      rowKey: 'a1',
      protocol: 'AAVE',
      isSpokeCollateral: true,
      loanUsd: 50,
      collateralUsd: 250,
      healthFactor: 1.8,
      aaveBorrow: {
        id: 'a1', reserveId: 'r1', marketId: 'm1', spokeName: 'Main', spokeAddress: sharedSpoke,
        symbol: 'USDC', assetAddress: '0x2222222222222222222222222222222222222222', decimals: 6,
        debt: 50, debtFormatted: '50', debtUsd: 50, principal: 50, interest: 0, borrowApy: 0.03,
      },
    })
    const aave2 = makeRow({
      rowKey: 'a2',
      protocol: 'AAVE',
      isSpokeCollateral: true,
      loanUsd: 30,
      collateralUsd: 250,
      healthFactor: 1.8,
      aaveBorrow: {
        id: 'a2', reserveId: 'r2', marketId: 'm2', spokeName: 'Main', spokeAddress: sharedSpoke,
        symbol: 'EURC', assetAddress: '0x3333333333333333333333333333333333333333', decimals: 6,
        debt: 30, debtFormatted: '30', debtUsd: 30, principal: 30, interest: 0, borrowApy: 0.03,
      },
    })
    const morpho = makeRow({
      rowKey: 'm1',
      protocol: 'MORPHO',
      isSpokeCollateral: false,
      loanUsd: null,
      collateralUsd: 100,
      healthFactor: 1.25,
    })

    const summary = summarizeBorrowPositions([aave1, aave2, morpho])
    expect(summary.totalDebtUsd).toBe(80)
    expect(summary.missingDebtCount).toBe(1)
    expect(summary.totalCollateralUsd).toBe(350) // 250 (deduped) + 100
    expect(summary.missingCollateralCount).toBe(0)
    expect(summary.lowestHealthFactor).toBe(1.25)
    expect(summary.sharedSpokeCounts[sharedSpoke.toLowerCase()]).toBe(2)
  })
})

describe('BorrowPositionsTable SSR markup', () => {
  it('renders nothing when wallet is disconnected or there are no active loans', () => {
    expect(
      renderToStaticMarkup(
        React.createElement(BorrowPositionsTable, {
          rows: [makeRow()],
          walletConnected: false,
          onSelectRow: vi.fn(),
        })
      )
    ).toBe('')
    expect(
      renderToStaticMarkup(
        React.createElement(BorrowPositionsTable, {
          rows: [],
          walletConnected: true,
          onSelectRow: vi.fn(),
        })
      )
    ).toBe('')
  })

  it('renders collapsible header, all 8 Morpho-aligned columns, stacked USD badges, and Aave spoke collateral', () => {
    const morphoRow = makeRow()
    const aaveRow = makeRow({
      rowKey: 'aave-1',
      protocol: 'AAVE',
      loanSymbol: 'EURC',
      loanAmount: 50,
      loanFormatted: '50',
      loanUsd: 54,
      collateralSymbol: null,
      collateralAmount: null,
      collateralFormatted: null,
      collateralUsd: 250,
      isSpokeCollateral: true,
      aaveBorrow: {
        id: 'aave-1',
        reserveId: 'r1',
        marketId: 'm1',
        spokeName: 'Main',
        spokeAddress: '0x1111111111111111111111111111111111111111',
        symbol: 'EURC',
        assetAddress: '0x2222222222222222222222222222222222222222',
        decimals: 6,
        debt: 50,
        debtFormatted: '50',
        debtUsd: 54,
        principal: 49.9,
        interest: 0.1,
        borrowApy: 0.032,
      },
      healthFactor: 1.42,
      liquidationPrice: null,
      liquidationPriceSymbol: null,
      utilization: 0.612,
      accruedInterestAmount: null,
      accruedInterestFormatted: null,
      accruedInterestUsd: null,
    })

    const html = renderToStaticMarkup(
      React.createElement(BorrowPositionsTable, {
        rows: [morphoRow, aaveRow],
        walletConnected: true,
        onSelectRow: vi.fn(),
      })
    )

    expect(html).toContain('data-testid="borrow-positions-toggle"')
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('aria-controls="borrow-positions-panel"')
    expect(html).toContain('Your Loans')
    expect(html).toContain('aria-label="Sort by Network"')
    expect(html).toContain('aria-label="Sort by Loan"')
    expect(html).toContain('aria-label="Sort by Collateral"')
    expect(html).toContain('aria-label="Sort by Rate"')
    expect(html).toContain('aria-label="Sort by Health"')
    expect(html).toContain('aria-label="Sort by Utilization"')
    expect(html).toContain('aria-label="Sort by Interest / Net Borrow Cost to Date"')
    expect(html).toContain('aria-label="Manage your position"')
    expect(html).toContain('0.05 USDC')
    expect(html).toContain('0.0001 WETH')
    expect(html).toContain('0.75%')
    expect(html).toContain('2.63')
    expect(html).toContain('Safe')
    expect(html).toContain('Caution')
    expect(html).toContain('Liq. 1000 USDC')
    expect(html).toContain('LTV 33.00%')
    expect(html).toContain('Morpho')
    expect(html).toContain('Aave V4')
    expect(html).toContain('aria-label="Repay USDC loan"')
    expect(html).toContain('33.09%')
    expect(html).toContain('0.0002 USDC')
    expect(html).toContain('Spoke · Main')
    expect(html).toContain('Accrued interest is currently unavailable')
    expect(html).not.toContain('$0.00')
    // Ensure USD badge is stacked beneath coin amount inside a block wrapper (not inline-flex siblings).
    expect(html).toContain('<div><div class="inline-flex items-center gap-2 whitespace-nowrap">')
    expect(html).toContain('block w-fit mt-0.5 px-1.5 py-px rounded-full text-[10px]')
  })

  it('shows a pulse skeleton for accrued interest while loading', () => {
    const html = renderToStaticMarkup(
      React.createElement(BorrowPositionsTable, {
        rows: [
          makeRow({
            accruedInterestAmount: null,
            accruedInterestFormatted: null,
            accruedInterestUsd: null,
          }),
        ],
        walletConnected: true,
        isLoadingAccrued: true,
        onSelectRow: vi.fn(),
      })
    )
    expect(html).toContain('data-testid="accrued-interest-skeleton"')
    expect(html).toContain('animate-pulse')
  })

  it('renders summary KPI strip, indexing badge, shared spoke label, and formats tiny interest', () => {
    const sharedSpoke = '0x1111111111111111111111111111111111111111'
    const row1 = makeRow({
      rowKey: 's1',
      protocol: 'AAVE',
      marketId: 'mkt-a',
      isSpokeCollateral: true,
      loanUsd: 100,
      collateralUsd: 500,
      healthFactor: 1.4,
      liquidationPrice: null,
      liquidationPriceSymbol: null,
      accruedInterestAmount: 1e-8,
      accruedInterestFormatted: '0.00000001',
      accruedInterestUsd: 1e-8,
      aaveBorrow: {
        id: 's1', reserveId: 'r1', marketId: 'mkt-a', spokeName: 'Main', spokeAddress: sharedSpoke,
        symbol: 'USDC', assetAddress: '0x2222222222222222222222222222222222222222', decimals: 6,
        debt: 100, debtFormatted: '100', debtUsd: 100, principal: 100, interest: 1e-8, borrowApy: 0.03,
      },
    })
    const row2 = makeRow({
      rowKey: 's2',
      protocol: 'AAVE',
      marketId: 'mkt-b',
      isSpokeCollateral: true,
      loanUsd: 50,
      collateralUsd: 500,
      healthFactor: 1.4,
      liquidationPrice: null,
      liquidationPriceSymbol: null,
      accruedInterestAmount: null,
      accruedInterestFormatted: null,
      accruedInterestUsd: null,
      aaveBorrow: {
        id: 's2', reserveId: 'r2', marketId: 'mkt-b', spokeName: 'Main', spokeAddress: sharedSpoke,
        symbol: 'EURC', assetAddress: '0x3333333333333333333333333333333333333333', decimals: 6,
        debt: 50, debtFormatted: '50', debtUsd: 50, principal: 50, interest: 0, borrowApy: 0.03,
      },
    })

    const html = renderToStaticMarkup(
      React.createElement(BorrowPositionsTable, {
        rows: [row1, row2],
        walletConnected: true,
        pendingMarketIds: ['mkt-a'],
        onSelectRow: vi.fn(),
      })
    )
    expect(html).toContain('data-testid="borrow-positions-summary"')
    expect(html).toContain('$150.00')
    expect(html).toContain('$500.00')
    expect(html).toContain('1.40 Caution')
    expect(html).toContain('data-testid="borrow-positions-indexing"')
    expect(html).toContain('Indexing…')
    expect(html).toContain('Syncing')
    expect(html).toContain('Shared (2)')
    expect(html).toContain('&lt;0.000001 USDC')
    expect(html).not.toContain('1e-8')
  })

  it('guards NaN metrics, separates Aave read-only links, and shows error/partial status banners', () => {
    const aaveReadOnly = makeRow({
      rowKey: 'aave-ro',
      protocol: 'AAVE',
      market: undefined,
      healthFactor: Number.NaN,
      utilization: Number.NaN,
      ltv: Number.NaN,
      lltv: Number.NaN,
      liquidationPrice: null,
      liquidationPriceSymbol: null,
      aaveBorrow: {
        id: 'aave-ro', reserveId: 'r1', marketId: 'm-ro', spokeName: 'Main',
        spokeAddress: '0x1111111111111111111111111111111111111111',
        symbol: 'USDC', assetAddress: '0x2222222222222222222222222222222222222222', decimals: 6,
        canRepay: false, debt: 10, debtFormatted: '10', debtUsd: 10, principal: 10, interest: 0, borrowApy: Number.NaN,
      },
    })

    const html = renderToStaticMarkup(
      React.createElement(BorrowPositionsTable, {
        rows: [aaveReadOnly],
        walletConnected: true,
        status: { morpho: 'unavailable', aave: 'ready', onRetry: vi.fn() },
        onSelectRow: vi.fn(),
      })
    )
    expect(html).not.toContain('NaN')
    expect(html).toContain('Read only · Explorer')
    expect(html).not.toContain('Open Morpho')
    expect(html).not.toContain('Review on Morpho')
    expect(html).toContain('cursor-default')
    expect(html).toContain('data-testid="borrow-positions-status-alert"')
    expect(html).toContain('Morpho positions unavailable')
    expect(html).toContain('Retry')

    // Even when rows is empty, unavailable status must remain visible (never pretend user has zero loans).
    const emptyErrHtml = renderToStaticMarkup(
      React.createElement(BorrowPositionsTable, {
        rows: [],
        walletConnected: true,
        status: { morpho: 'ready', aave: 'unavailable', onRetry: vi.fn() },
        onSelectRow: vi.fn(),
      })
    )
    expect(emptyErrHtml).toContain('Your Loans')
    expect(emptyErrHtml).toContain('Aave V4 positions unavailable')
    expect(emptyErrHtml).not.toContain('data-testid="borrow-positions-table"')
  })

  it('disables row actions when its protocol source is stale or partial', () => {
    const morphoRow = makeRow({ rowKey: 'm-stale' })
    const html = renderToStaticMarkup(
      React.createElement(BorrowPositionsTable, {
        rows: [morphoRow],
        walletConnected: true,
        status: { morpho: 'stale', aave: 'ready', onRetry: vi.fn() },
        onSelectRow: vi.fn(),
      })
    )
    expect(html).toContain('Morpho positions stale (cached)')
    expect(html).toContain('disabled=""')
    expect(html).toContain('cursor-default')
  })

  it('shows row-level Pending/Partial badges and Morpho-zero pending exclusion notice without locking healthy rows', () => {
    const healthy = makeRow({ rowKey: 'm-live', loan: {
      loanId: 'c94df102-6d34-4a28-aca8-c9d4dbe68285', wallet: '0x1', chain: 'Arc', marketId: 'm1',
      dataStatus: 'LIVE', status: 'active', collateralSymbol: 'WETH', collateralAmount: '1', collateralNumber: 1,
      borrowedSymbol: 'USDC', borrowedAmount: '10', borrowedNumber: 10, accruedInterestAmount: '0',
      borrowApy: 0.01, ltv: 0.2, healthFactor: 2.5, healthFactorBand: 'SAFE', liquidationPrice: null, liquidationPriceSymbol: null,
    } })
    const pendingRow = makeRow({
      rowKey: 'm-pending',
      marketId: '0x' + 'c'.repeat(64),
      loanAmount: null,
      loanFormatted: '',
      loanUsd: null,
      loan: {
        loanId: '43692487-6346-5cca-9c12-7375eca905f1', wallet: '0x1', chain: 'Arc', marketId: '0x' + 'c'.repeat(64),
        dataStatus: 'PENDING', status: 'active', collateralSymbol: '—', collateralAmount: '', collateralNumber: null,
        borrowedSymbol: '—', borrowedAmount: '', borrowedNumber: null, accruedInterestAmount: null,
        borrowApy: null, ltv: null, healthFactor: null, healthFactorBand: null, liquidationPrice: null, liquidationPriceSymbol: null,
      },
    })
    const html = renderToStaticMarkup(
      React.createElement(BorrowPositionsTable, {
        rows: [healthy, pendingRow],
        walletConnected: true,
        pendingVerification: [{ loanId: '43692487-6346-5cca-9c12-7375eca905f1', marketId: '0x' + 'c'.repeat(64), lastIndexedBlock: '39116962' }],
        status: { morpho: 'ready', aave: 'ready' },
        onSelectRow: vi.fn(),
      })
    )
    expect(html).toContain('aria-label="Repay USDC loan"')
    expect(html).not.toContain('disabled=""')
    expect(html).toContain('Pending · Open Morpho')
    expect(html).not.toContain('— —')
    expect(html).toContain('data-testid="borrow-positions-pending-note"')
    expect(html).toContain('Confirming recent borrow…')
    expect(html).not.toContain('Circle record')

    const emptyHtml = renderToStaticMarkup(
      React.createElement(BorrowPositionsTable, {
        rows: [],
        walletConnected: true,
        pendingVerification: [],
        status: { morpho: 'ready', aave: 'ready' },
        onSelectRow: vi.fn(),
      })
    )
    expect(emptyHtml).toBe('')

    const morphoReadOnly = makeRow({
      rowKey: 'm-no-circle-id',
      loan: {
        ...healthy.loan!,
        loanId: '',
        dataStatus: 'PARTIAL',
      },
    })
    const readOnlyHtml = renderToStaticMarkup(
      React.createElement(BorrowPositionsTable, {
        rows: [morphoReadOnly],
        walletConnected: true,
        status: { morpho: 'ready', aave: 'ready' },
        onSelectRow: vi.fn(),
      })
    )
    expect(readOnlyHtml).toContain('Review on Morpho')
    expect(readOnlyHtml).toContain('morpho-review-chevron')
    expect(readOnlyHtml).not.toContain('Read only · Open Morpho')
  })

  it('shows Aave spoke collateral symbols alongside USD and spoke label when items are present', () => {
    const aaveMultiCol = makeRow({
      rowKey: 'aave-col-items',
      protocol: 'AAVE',
      isSpokeCollateral: true,
      collateralSymbol: null,
      collateralAmount: null,
      collateralFormatted: null,
      collateralUsd: 60_000,
      spokeCollateralItems: [
        { reserveId: 'r1', symbol: 'cirBTC', amount: 0.5, usd: 42_500 },
        { reserveId: 'r2', symbol: 'WETH', amount: 5, usd: 17_500 },
      ],
      aaveBorrow: {
        id: 'aave-col-items',
        reserveId: 'r-loan',
        marketId: 'm1',
        spokeName: 'Main',
        spokeAddress: '0x1111111111111111111111111111111111111111',
        symbol: 'USDC',
        assetAddress: '0x2222222222222222222222222222222222222222',
        decimals: 6,
        debt: 10_000,
        debtFormatted: '10000',
        debtUsd: 10_000,
        principal: 10_000,
        interest: 0,
        borrowApy: 0.03,
      },
    })
    const html = renderToStaticMarkup(
      React.createElement(BorrowPositionsTable, {
        rows: [aaveMultiCol],
        walletConnected: true,
        onSelectRow: vi.fn(),
      })
    )
    expect(html).toContain('cirBTC · WETH')
    expect(html).toContain('$60.00K')
    expect(html).toContain('Spoke · Main')
  })
})
