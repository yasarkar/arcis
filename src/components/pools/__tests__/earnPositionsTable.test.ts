import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { EarnVault } from '../../../services/earnService'
import EarnPositionsTable from '../mainnet/EarnPositionsTable'
import {
  formatPositionAmount,
  formatSignedUsdBadge,
  resolveUsdValue,
  sortEarnPositionRows,
  type EarnPositionRow,
} from '../mainnet/earnTableConfig'

function makeVault(overrides: Partial<EarnVault> = {}): EarnVault {
  return {
    vaultAddress: '0x8e357432cc12ff425c36432f312968aeb16112af',
    chain: 'Arc',
    name: 'Galaxy USDC',
    protocol: 'MORPHO',
    asset: 'USDC',
    assetAddress: '0x3600000000000000000000000000000000000000',
    assetDecimals: 6,
    currentApy: 0.042,
    apy7d: 0.018,
    apy30d: 0.025,
    totalDeposits: 105_000_000,
    availableLiquidity: 90_000_000,
    liquidityStatus: 'active',
    performanceFee: 0.1,
    managementFee: 0,
    curatorName: 'Galaxy Curation',
    curatorImage: 'https://cdn.morpho.org/v2/assets/images/galaxy.png',
    curatorVerified: true,
    circleGuarded: true,
    circleSentinel: true,
    warnings: [],
    collateral: [
      {
        asset: 'cirBTC',
        assetAddress: '0x1',
        lltv: 0.86,
        supplyUsd: 1000,
        allocationPct: 1,
      },
    ],
    status: 'active',
    asOf: '2026-10-01T00:00:00Z',
    creationTimestamp: 1781222400,
    idleAssets: null,
    idleAllocationPct: null,
    ...overrides,
  }
}

function makeRow(overrides: Partial<EarnPositionRow> = {}): EarnPositionRow {
  const vault = overrides.vault ?? makeVault()
  return {
    rowKey: vault.id ?? vault.vaultAddress,
    vault,
    depositedAmount: 100,
    depositedFormatted: '100',
    depositedUsd: 100,
    earnedAmount: 1.25,
    earnedFormatted: '1.25',
    earnedUsd: 1.25,
    earnedSource: 'morpho-rest',
    earnedLastIndexedBlock: '123456',
    accruedRewards: [],
    ...overrides,
  }
}

describe('EarnPositionsTable helpers', () => {
  it('never rounds nonzero small balances down to 0.00', () => {
    expect(formatPositionAmount(0.000412)).toBe('0.000412')
    expect(formatPositionAmount(0.99)).toBe('0.99')
    expect(formatPositionAmount(0)).toBe('0.00')
    expect(formatSignedUsdBadge(0.002)).toBe('<$0.01')
    expect(formatSignedUsdBadge(-0.002)).toBe('-<$0.01')
    expect(formatSignedUsdBadge(null)).toBeNull()
  })

  it('resolves USD for USDC and EURC without turning missing prices into zero', () => {
    expect(resolveUsdValue(10, '0x3600000000000000000000000000000000000000', null)).toBeNull()
    expect(resolveUsdValue(10, '0x3600000000000000000000000000000000000000', { USDC: 1 })).toBe(10)
    expect(resolveUsdValue(10, '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1', { EURC: 1.08 })).toBeCloseTo(10.8)
    expect(resolveUsdValue(10, '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1', null)).toBeNull()
    expect(resolveUsdValue(0, '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1', null)).toBe(0)
  })

  it('always sorts null metrics to the bottom in both asc and desc directions', () => {
    const morpho = makeRow({
      rowKey: 'm',
      vault: makeVault({ name: 'Galaxy USDC', apy7d: 0.018 }),
      depositedUsd: 100,
      earnedAmount: 1.25,
      earnedUsd: 1.25,
    })
    const veda = makeRow({
      rowKey: 'v',
      vault: makeVault({
        vaultAddress: '0x99b24641fcde7a1914e801c64306c0a7e9e68117',
        name: 'Arc Earn',
        protocol: 'VEDA',
        apy7d: 0.032,
      }),
      depositedUsd: 500,
      earnedAmount: null,
      earnedFormatted: null,
      earnedUsd: null,
      earnedSource: 'unavailable',
      earnedLastIndexedBlock: null,
    })

    const earnedDesc = sortEarnPositionRows([veda, morpho], { field: 'earnedInterest', direction: 'desc' })
    const earnedAsc = sortEarnPositionRows([veda, morpho], { field: 'earnedInterest', direction: 'asc' })
    expect(earnedDesc.map((r) => r.vault.name)).toEqual(['Galaxy USDC', 'Arc Earn'])
    expect(earnedAsc.map((r) => r.vault.name)).toEqual(['Galaxy USDC', 'Arc Earn'])
  })
})

describe('EarnPositionsTable SSR markup', () => {
  it('renders nothing when wallet is disconnected or there are no active deposits', () => {
    const disconnected = renderToStaticMarkup(
      React.createElement(EarnPositionsTable, {
        rows: [makeRow()],
        allVaults: [makeVault()],
        walletConnected: false,
        onSelectVault: vi.fn(),
      })
    )
    const empty = renderToStaticMarkup(
      React.createElement(EarnPositionsTable, {
        rows: [],
        allVaults: [makeVault()],
        walletConnected: true,
        onSelectVault: vi.fn(),
      })
    )
    expect(disconnected).toBe('')
    expect(empty).toBe('')
  })

  it('renders collapsible header, all 8 Morpho-aligned columns, and honest dash for unavailable earned interest', () => {
    const morphoVault = makeVault()
    const vedaVault = makeVault({
      vaultAddress: '0x99b24641fcde7a1914e801c64306c0a7e9e68117',
      name: 'Arc Earn',
      protocol: 'VEDA',
      curatorName: 'Veda Curator',
      curatorImage: null,
      curatorVerified: false,
      collateral: [],
      apy7d: null,
    })

    const html = renderToStaticMarkup(
      React.createElement(EarnPositionsTable, {
        rows: [
          makeRow({
            vault: morphoVault,
            depositedAmount: 1,
            depositedFormatted: '1.000000',
            depositedUsd: 0.99,
            earnedAmount: 0.000412,
            earnedFormatted: '0.000412',
            earnedUsd: 0.000412,
            earnedSource: 'morpho-rest',
          }),
          makeRow({
            rowKey: vedaVault.vaultAddress,
            vault: vedaVault,
            depositedAmount: 250,
            depositedFormatted: '250.00',
            depositedUsd: 250,
            earnedAmount: null,
            earnedFormatted: null,
            earnedUsd: null,
            earnedSource: 'unavailable',
            earnedLastIndexedBlock: null,
          }),
        ],
        allVaults: [morphoVault, vedaVault],
        walletConnected: true,
        tokenPrices: { USDC: 1 },
        onSelectVault: vi.fn(),
      })
    )

    expect(html).toContain('data-testid="earn-positions-toggle"')
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('aria-controls="earn-positions-panel"')
    expect(html).toContain('Your Deposits')
    expect(html).toContain('aria-label="Sort by Network"')
    expect(html).toContain('aria-label="Sort by Vault"')
    expect(html).toContain('aria-label="Sort by Deposits"')
    expect(html).toContain('Curator')
    expect(html).toContain('Exposure')
    expect(html).toContain('aria-label="Sort by APY (7d)"')
    expect(html).toContain('aria-label="Sort by Earned Interest"')
    expect(html).toContain('aria-label="Manage your position"')
    expect(html).toContain('0.000412 USDC')
    // Both Deposits and Earned Interest stack the USD badge beneath the coin amount inside a block wrapper.
    expect(html).toContain('<div><div class="text-sm font-medium text-[var(--v2-ink)] whitespace-nowrap">1.00 USDC</div><span class="inline-block mt-0.5 px-1.5 py-px rounded-full text-[10px]"')
    expect(html).toContain('Galaxy USDC')
    expect(html).toContain('Arc Earn')
    // Unknown Veda earned interest must show dash, never fake $0.00.
    expect(html).not.toContain('$0.00')
    expect(html).toContain('Veda does not expose historical net earnings on this endpoint.')
  })

  it('shows position count in header and dash for a position lacking USD price', () => {
    const eurcVault = makeVault({
      vaultAddress: '0x2222222222222222222222222222222222222222',
      name: 'Galaxy EURC',
      asset: 'EURC',
    })
    const html = renderToStaticMarkup(
      React.createElement(EarnPositionsTable, {
        rows: [
          makeRow({ vault: makeVault(), depositedUsd: 100 }),
          makeRow({ rowKey: eurcVault.vaultAddress, vault: eurcVault, depositedUsd: null }),
        ],
        allVaults: [makeVault(), eurcVault],
        walletConnected: true,
        tokenPrices: { USDC: 1 },
        onSelectVault: vi.fn(),
      })
    )
    expect(html).toContain('data-testid="earn-positions-count"')
    expect(html).toContain('title="USD price unavailable"')
  })

  it('shows a pulse skeleton for Morpho earned interest while performance is loading', () => {
    const html = renderToStaticMarkup(
      React.createElement(EarnPositionsTable, {
        rows: [
          makeRow({
            earnedAmount: null,
            earnedFormatted: null,
            earnedUsd: null,
            earnedSource: 'unavailable',
            earnedLastIndexedBlock: null,
          }),
        ],
        allVaults: [makeVault()],
        walletConnected: true,
        isLoadingPerformance: true,
        onSelectVault: vi.fn(),
        onClaimRewards: vi.fn(),
      })
    )
    expect(html).toContain('data-testid="earned-interest-skeleton"')
    expect(html).toContain('animate-pulse')
  })

  it('renders status alerts, unreadable share notices, indexing badges, and blocks stale row actions', () => {
    const morphoVault = makeVault()
    const vedaVault = makeVault({
      vaultAddress: '0x99b24641fcde7a1914e801c64306c0a7e9e68117',
      name: 'Arc Earn',
      protocol: 'VEDA',
    })
    const html = renderToStaticMarkup(
      React.createElement(EarnPositionsTable, {
        rows: [makeRow({ vault: morphoVault })],
        allVaults: [morphoVault, vedaVault],
        walletConnected: true,
        pendingVaultAddresses: [morphoVault.vaultAddress],
        unreadablePositions: [{ vault: vedaVault, sharesRaw: 123456n }],
        status: { vaults: 'partial', aave: 'ready', onRetry: vi.fn() },
        onSelectVault: vi.fn(),
      })
    )
    expect(html).toContain('data-testid="earn-positions-indexing"')
    expect(html).toContain('Indexing…')
    expect(html).toContain('Syncing')
    expect(html).toContain('data-testid="earn-positions-status-alert"')
    expect(html).toContain('Morpho &amp; Veda positions incomplete')
    expect(html).toContain('disabled=""')
    expect(html).toContain('data-testid="earn-positions-unreadable-note"')
    expect(html).toContain('123456 raw share units')
    expect(html).not.toContain('Total excludes this position')

    // Keep Your Deposits visible even when rows is empty if a provider failed.
    const emptyErrHtml = renderToStaticMarkup(
      React.createElement(EarnPositionsTable, {
        rows: [],
        allVaults: [morphoVault],
        walletConnected: true,
        status: { vaults: 'ready', aave: 'unavailable', onRetry: vi.fn() },
        onSelectVault: vi.fn(),
      })
    )
    expect(emptyErrHtml).toContain('Your Deposits')
    expect(emptyErrHtml).toContain('Aave V4 positions unavailable')
    expect(emptyErrHtml).not.toContain('data-testid="earn-positions-table"')
  })
})
