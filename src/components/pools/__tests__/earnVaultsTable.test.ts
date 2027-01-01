import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { EarnVault } from '../../../services/earnService'
import { isHiddenEarnVault } from '../../../config/earnVaultBlacklist'
import { resolveTokenIcon } from '../../../config/tokenIdentity'
import EarnVaultsTable from '../mainnet/EarnVaultsTable'
import {
  EMPTY_EARN_FILTERS,
  filterAndSortEarnVaults,
  formatCreationDate,
  loadEarnVisibleColumns,
} from '../mainnet/earnTableConfig'

function makeVault(overrides: Partial<EarnVault>): EarnVault {
  return {
    vaultAddress: '0x0000000000000000000000000000000000000001',
    chain: 'Arc',
    name: 'Test Vault',
    protocol: 'MORPHO',
    asset: 'USDC', assetPriceUsd: 1,
    assetAddress: '0x3600000000000000000000000000000000000000',
    assetDecimals: 6,
    currentApy: 0.04,
    apy7d: 0.035,
    apy30d: 0.032,
    totalDeposits: 1_000_000,
    availableLiquidity: 500_000,
    liquidityStatus: 'active',
    performanceFee: 0,
    managementFee: 0,
    curatorName: 'Galaxy Curation',
    curatorImage: null,
    curatorVerified: false,
    circleGuarded: false,
    circleSentinel: false,
    warnings: [],
    collateral: [{ asset: 'cirBTC', assetAddress: '0x1', lltv: 0.86, supplyUsd: 1000, allocationPct: 1 }],
    status: 'active',
    asOf: '2026-10-01T00:00:00Z',
    creationTimestamp: 1789344000, // 2026-09-14 UTC
    idleAssets: null,
    idleAllocationPct: null,
    ...overrides,
  }
}

describe('earnTableConfig — filtering, sorting, and formatting', () => {
  const v1 = makeVault({
    vaultAddress: '0x0000000000000000000000000000000000000001',
    name: 'Galaxy USDC',
    protocol: 'MORPHO',
    asset: 'USDC', assetPriceUsd: 1,
    curatorName: 'Galaxy Curation',
    totalDeposits: 105_000_000,
    availableLiquidity: 90_000_000,
    apy7d: 0.018,
    performanceFee: null,
    managementFee: 0,
    circleSentinel: true,
    creationTimestamp: 1781222400, // 2026-06-12
    collateral: [{ asset: 'cirBTC', assetAddress: '0x1', lltv: 0.86, supplyUsd: 1000, allocationPct: 1 }],
  })
  const v2 = makeVault({
    vaultAddress: '0x0000000000000000000000000000000000000002',
    name: 'Galaxy EURC',
    protocol: 'MORPHO',
    asset: 'EURC', assetAddress: '0x0000000000000000000000000000000000000003', assetPriceUsd: 1.1,
    curatorName: 'Galaxy Curation',
    totalDeposits: 500_000,
    availableLiquidity: 297_000,
    apy7d: 0.0065,
    performanceFee: 0.05,
    managementFee: null,
    circleSentinel: false,
    creationTimestamp: 1789344000, // 2026-09-14
    collateral: [{ asset: 'syrupUSDC', assetAddress: '0x2', lltv: 0.92, supplyUsd: 500, allocationPct: 1 }],
  })
  const v3 = makeVault({
    vaultAddress: '0x0000000000000000000000000000000000000003',
    name: 'Arc Earn',
    protocol: 'VEDA',
    asset: 'USDC', assetPriceUsd: 1,
    curatorName: 'Veda Curator',
    totalDeposits: 12_000_000,
    availableLiquidity: 5_000_000,
    apy7d: null,
    performanceFee: 0.1,
    managementFee: 0.01,
    circleSentinel: false,
    creationTimestamp: null,
    collateral: [],
  })
  const all = [v1, v2, v3]

  it('filters by Arc contract address even for same-symbol assets', () => {
    const other = { ...v1, assetAddress: v2.assetAddress }
    const testnet = { ...v1, chain: 'Arc_Testnet' }
    const matches = filterAndSortEarnVaults([v1, other, testnet], { ...EMPTY_EARN_FILTERS, inWalletOnly: true },
      { field: 'deposits', direction: 'desc' }, { [v1.assetAddress]: 1 })
    expect(matches).toEqual([v1])
  })

  it('filters by protocol, asset, curator, collateral, guarded, thresholds, inWallet, and search', () => {
    const eurc = makeVault({ asset: 'EURC', totalDeposits: 1000, assetPriceUsd: 1.1 })
    expect(filterAndSortEarnVaults([eurc], { ...EMPTY_EARN_FILTERS, minDeposits: '1050' },
      { field: 'deposits', direction: 'desc' })).toEqual([eurc])
    expect(filterAndSortEarnVaults([{ ...eurc, assetPriceUsd: null }], { ...EMPTY_EARN_FILTERS, minDeposits: '1' },
      { field: 'deposits', direction: 'desc' })).toEqual([])
    expect(filterAndSortEarnVaults(all, { ...EMPTY_EARN_FILTERS, protocols: ['VEDA'] }, { field: 'deposits', direction: 'desc' }).map((v) => v.name)).toEqual(['Arc Earn'])
    expect(filterAndSortEarnVaults(all, { ...EMPTY_EARN_FILTERS, assets: ['EURC'] }, { field: 'deposits', direction: 'desc' }).map((v) => v.name)).toEqual(['Galaxy EURC'])
    expect(filterAndSortEarnVaults(all, { ...EMPTY_EARN_FILTERS, curators: ['Galaxy Curation'], minDeposits: '1000000' }, { field: 'deposits', direction: 'desc' }).map((v) => v.name)).toEqual(['Galaxy USDC'])
    expect(filterAndSortEarnVaults(all, { ...EMPTY_EARN_FILTERS, collaterals: ['syrupUSDC'] }, { field: 'deposits', direction: 'desc' }).map((v) => v.name)).toEqual(['Galaxy EURC'])
    expect(filterAndSortEarnVaults(all, { ...EMPTY_EARN_FILTERS, guardedOnly: true }, { field: 'deposits', direction: 'desc' }).map((v) => v.name)).toEqual(['Galaxy USDC'])
    expect(filterAndSortEarnVaults(all, { ...EMPTY_EARN_FILTERS, minLiquidity: '10000000' }, { field: 'deposits', direction: 'desc' }).map((v) => v.name)).toEqual(['Galaxy USDC'])
    expect(filterAndSortEarnVaults(all, { ...EMPTY_EARN_FILTERS, inWalletOnly: true }, { field: 'deposits', direction: 'desc' }, { [v1.assetAddress]: 0, [v2.assetAddress]: 25 }).map((v) => v.name)).toEqual(['Galaxy EURC'])
    expect(filterAndSortEarnVaults(all, { ...EMPTY_EARN_FILTERS, search: 'cirbtc' }, { field: 'deposits', direction: 'desc' }).map((v) => v.name)).toEqual(['Galaxy USDC'])
    expect(filterAndSortEarnVaults(all, { ...EMPTY_EARN_FILTERS, excludedCollaterals: ['cirBTC'] }, { field: 'deposits', direction: 'desc' }).map((v) => v.name)).toEqual(['Arc Earn', 'Galaxy EURC'])
    expect(filterAndSortEarnVaults(all, { ...EMPTY_EARN_FILTERS, maxDeposits: '15000000' }, { field: 'deposits', direction: 'desc' }).map((v) => v.name)).toEqual(['Arc Earn', 'Galaxy EURC'])
    expect(filterAndSortEarnVaults(all, { ...EMPTY_EARN_FILTERS, maxLiquidity: '1000000' }, { field: 'deposits', direction: 'desc' }).map((v) => v.name)).toEqual(['Galaxy EURC'])
    expect(filterAndSortEarnVaults(all, { ...EMPTY_EARN_FILTERS, minApy: '5' }, { field: 'deposits', direction: 'desc' })).toEqual([])
    expect(filterAndSortEarnVaults(all, { ...EMPTY_EARN_FILTERS, maxApy: '5' }, { field: 'deposits', direction: 'desc' }).map((v) => v.name)).toEqual(['Galaxy USDC', 'Arc Earn', 'Galaxy EURC'])
  })

  it('always sorts null metrics to the bottom in both ascending and descending directions', () => {
    const apyDesc = filterAndSortEarnVaults(all, EMPTY_EARN_FILTERS, { field: 'apy7d', direction: 'desc' }).map((v) => v.name)
    const apyAsc = filterAndSortEarnVaults(all, EMPTY_EARN_FILTERS, { field: 'apy7d', direction: 'asc' }).map((v) => v.name)
    expect(apyDesc).toEqual(['Galaxy USDC', 'Galaxy EURC', 'Arc Earn'])
    expect(apyAsc).toEqual(['Galaxy EURC', 'Galaxy USDC', 'Arc Earn'])

    const dateDesc = filterAndSortEarnVaults(all, EMPTY_EARN_FILTERS, { field: 'creationDate', direction: 'desc' }).map((v) => v.name)
    const dateAsc = filterAndSortEarnVaults(all, EMPTY_EARN_FILTERS, { field: 'creationDate', direction: 'asc' }).map((v) => v.name)
    expect(dateDesc).toEqual(['Galaxy EURC', 'Galaxy USDC', 'Arc Earn'])
    expect(dateAsc).toEqual(['Galaxy USDC', 'Galaxy EURC', 'Arc Earn'])

    const perfAsc = filterAndSortEarnVaults(all, EMPTY_EARN_FILTERS, { field: 'performanceFee', direction: 'asc' }).map((v) => v.name)
    expect(perfAsc).toEqual(['Galaxy EURC', 'Arc Earn', 'Galaxy USDC'])
  })

  it('rejects NaN APY values from APY range filters and sorts NaN metrics to the bottom', () => {
    const nanVault = makeVault({
      vaultAddress: '0x0000000000000000000000000000000000000099',
      name: 'Unknown APY Vault',
      currentApy: Number.NaN,
      apy7d: Number.NaN,
    })
    expect(
      filterAndSortEarnVaults([v1, nanVault], { ...EMPTY_EARN_FILTERS, minApy: '1' }, { field: 'deposits', direction: 'desc' }).map(
        (v) => v.name
      )
    ).toEqual(['Galaxy USDC'])
    expect(
      filterAndSortEarnVaults([v1, nanVault], { ...EMPTY_EARN_FILTERS, maxApy: '10' }, { field: 'deposits', direction: 'desc' }).map(
        (v) => v.name
      )
    ).toEqual(['Galaxy USDC'])
    expect(
      filterAndSortEarnVaults([nanVault, v1], EMPTY_EARN_FILTERS, { field: 'apy7d', direction: 'desc' }).map((v) => v.name)
    ).toEqual(['Galaxy USDC', 'Unknown APY Vault'])
    expect(
      filterAndSortEarnVaults([nanVault, v1], EMPTY_EARN_FILTERS, { field: 'apy7d', direction: 'asc' }).map((v) => v.name)
    ).toEqual(['Galaxy USDC', 'Unknown APY Vault'])
  })

  it('formats UTC creation timestamps and returns dash for null', () => {
    expect(formatCreationDate(1789344000)).toBe('Sep 14, 2026')
    expect(formatCreationDate(null)).toBe('—')
  })

  it('keeps defaults when window.localStorage is unavailable', () => {
    const cols = loadEarnVisibleColumns()
    expect(cols.vault).toBe(true)
    expect(cols.creationDate).toBe(true)
  })
})

describe('EarnVaultsTable SSR markup', () => {
  it('renders Morpho-style toolbar controls, sortable headers, creation dates, and live USD badges', () => {
    const html = renderToStaticMarkup(
      React.createElement(EarnVaultsTable, {
        vaults: [
          makeVault({
            name: 'Galaxy USDC',
            asset: 'USDC', assetPriceUsd: 1,
            totalDeposits: 105_150_000,
            availableLiquidity: 105_150_000,
            creationTimestamp: 1781222400, // 2026-06-12
            curatorImage: 'https://cdn.morpho.org/v2/assets/images/galaxy.png',
            curatorVerified: true,
            collateral: [
              {
                asset: 'syrupUSDC',
                assetAddress: '0x0dc6b79f3c3854e4d74514fd4d29be6c96beee39',
                lltv: 0.92,
                supplyUsd: 1000,
                allocationPct: 1,
                logoUri: 'https://cdn.morpho.org/assets/logos/syrupusdc.svg',
              },
            ],
            warnings: ['Low historical depth'],
          }),
        ],
        positions: {},
        walletConnected: false,
        walletAssetBalances: {},
        tokenPrices: { USDC: 1 },
        isLoading: false,
        onSelectVault: vi.fn(),
      })
    )

    expect(html).toContain('data-testid="filter-trigger-protocol"')
    expect(html).toContain('data-testid="filter-trigger-asset"')
    expect(html).toContain('data-testid="filter-trigger-curator"')
    expect(html).toContain('data-testid="master-filter-trigger"')
    expect(html).toContain('data-testid="in-wallet-filter-switch"')
    expect(html).toContain('data-testid="table-search"')
    expect(html).toContain('data-testid="table-properties-trigger"')
    expect(html).not.toContain('aria-label="Browse in full screen"')
    expect(html).toContain('aria-label="Sort by Creation Date"')
    expect(html).toContain('Jun 12, 2026')
    expect(html).toContain('$105.15M')
    expect(html).toContain('https://cdn.morpho.org/v2/assets/images/galaxy.png')
    expect(html).toContain('aria-label="Verified curator"')
    expect(html).toContain('https://cdn.morpho.org/assets/logos/syrupusdc.svg')
    expect(html).toContain('aria-label="Vault warning"')
  })

  it('renders Veda creation date and keeps exposure dash with help cursor when allocations are absent', () => {
    const html = renderToStaticMarkup(
      React.createElement(EarnVaultsTable, {
        vaults: [
          makeVault({
            vaultAddress: '0x99b24641fcde7a1914e801c64306c0a7e9e68117',
            name: 'Arc Earn',
            protocol: 'VEDA',
            asset: 'USDC', assetPriceUsd: 1,
            collateral: [],
            creationTimestamp: 1793037116, // 2026-10-26 UTC
          }),
        ],
        positions: {},
        walletConnected: false,
        walletAssetBalances: {},
        tokenPrices: { USDC: 1 },
        isLoading: false,
        onSelectVault: vi.fn(),
      })
    )

    expect(html).toContain('Oct 26, 2026')
    expect(html).toContain('cursor-help')
  })
})

describe('earnVaultBlacklist', () => {
  it('hides blacklisted addresses regardless of name or TVL, and low-TVL Test stubs', () => {
    expect(isHiddenEarnVault('0x090BB43BD8DC8E6E4DC2B5570857614EC1FA3ADD', 'Renamed Vault', 50_000)).toBe(true)
    expect(isHiddenEarnVault('0x1111111111111111111111111111111111111111', 'Test Arc USDC', 2.39)).toBe(true)
    expect(isHiddenEarnVault('0x1111111111111111111111111111111111111111', 'Test Prod Vault', 5_000)).toBe(false)
    expect(isHiddenEarnVault('0x99b24641fcde7a1914e801c64306c0a7e9e68117', 'Arc Earn', 42_000_000)).toBe(false)
    // Uses USD value when price is available so high-unit-price assets (e.g. cirBTC) are not falsely hidden.
    expect(isHiddenEarnVault('0x1111111111111111111111111111111111111111', 'Test cirBTC Vault', 0.5, 85_000)).toBe(false)
    expect(isHiddenEarnVault('0x1111111111111111111111111111111111111111', 'Test cirBTC Stub', 0.001, 85_000)).toBe(true)
    // Unknown/NaN TVL must not be coerced to 0 across server/client.
    expect(isHiddenEarnVault('0x1111111111111111111111111111111111111111', 'Test Unknown TVL', Number.NaN)).toBe(false)
  })

  it('resolves non-USDC/EURC curator tooltip icons using logoUri or token icon registry', () => {
    const usdcIcon = resolveTokenIcon({ symbol: 'USDC', address: '0x3600000000000000000000000000000000000000' })
    const cirBtcIcon = resolveTokenIcon({ symbol: 'cirBTC', address: '0x171A4217b86A807A64eB94757Db6849fb4bDbAA0' })
    expect(cirBtcIcon).not.toBe(usdcIcon)
    expect(resolveTokenIcon({ symbol: 'cirBTC', address: '0x171A4217b86A807A64eB94757Db6849fb4bDbAA0', logoUri: 'https://cdn.example.com/cirbtc.svg' })).toBe('https://cdn.example.com/cirbtc.svg')
  })
})
