import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { normalizeBorrowLoans } from '../../../services/borrowService'
import BorrowPositionsTable from '../mainnet/BorrowPositionsTable'
import { sortBorrowPositionRows, type BorrowPositionRow } from '../mainnet/borrowTableConfig'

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
    expect(html).toContain('aria-label="Sort by Accrued Interest"')
    expect(html).toContain('aria-label="Manage your position"')
    expect(html).toContain('0.050 USDC')
    expect(html).toContain('0.0001 WETH')
    expect(html).toContain('0.75%')
    expect(html).toContain('2.629')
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
})
