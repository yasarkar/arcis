import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('react-dom', async () => {
  const actual = await vi.importActual<typeof import('react-dom')>('react-dom')
  return { ...actual, createPortal: (node: React.ReactNode) => node }
})

vi.mock('../../BroadcastNotification', () => ({
  useBroadcast: () => ({ addBroadcast: vi.fn(), updateBroadcast: vi.fn() }),
}))

vi.mock('../../../hooks/useLiveTokenPrices', () => ({
  useLiveTokenPrices: () => ({ data: { USDC: 1, EURC: 1.08 } }),
}))

const mockArcBalance = vi.hoisted(() => ({
  usdc: '1250.5',
  eurc: '0',
  exactTokenBalances: undefined as Partial<Record<string, string>> | undefined,
}))

vi.mock('../../../hooks/usePoolBalance', () => ({
  usePoolBalance: () => ({ data: { balance: 59000n, spendable: 9000n, gasShort: false, paysGasFromAsset: true, reserve: 50000000000000000n } }),
}))
vi.mock('../../../hooks/useWalletTestnetBalances', () => ({
  useWalletTestnetBalances: () => ({
    walletBalances: { Arc: mockArcBalance },
    refetch: vi.fn(),
  }),
}))

import EarnActionModal from '../mainnet/EarnActionModal'
import type { AaveUserSupply } from '../../../services/aaveV4Service'
import type { EarnVault, EarnVaultPosition } from '../../../services/earnService'

beforeAll(() => {
  vi.stubGlobal('document', { body: {} })
})

afterAll(() => {
  vi.unstubAllGlobals()
})

const MORPHO_VAULT: EarnVault = {
  vaultAddress: '0x8e357432cc12ff425c36432f312968aeb16112af',
  chain: 'Arc',
  name: 'Galaxy USDC',
  protocol: 'MORPHO',
  asset: 'USDC',
  assetAddress: '0x3600000000000000000000000000000000000000',
  assetDecimals: 6,
  currentApy: 0.042,
  apy7d: 0.041,
  apy30d: 0.039,
  totalDeposits: 105_160_640.21,
  availableLiquidity: 42_500_000,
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
      assetAddress: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0',
      lltv: 0.86,
      supplyUsd: 50_000_000,
      allocationPct: 0.48,
      allocatedAmount: 50_000_000,
      logoUri: 'https://cdn.morpho.org/assets/logos/cirbtc.svg',
    },
  ],
  status: 'active',
  asOf: '2026-12-22T10:00:00Z',
  creationTimestamp: 1781222400,
  idleAssets: 5_200_000,
  idleAllocationPct: 0.05,
}

const VEDA_VAULT: EarnVault = {
  vaultAddress: '0x99b24641fcde7a1914e801c64306c0a7e9e68117',
  chain: 'Arc',
  name: 'Arc Earn',
  protocol: 'VEDA',
  asset: 'USDC',
  assetAddress: '0x3600000000000000000000000000000000000000',
  assetDecimals: 6,
  currentApy: 0.051,
  apy7d: null,
  apy30d: null,
  totalDeposits: 12_500_000,
  availableLiquidity: 5_000_000,
  liquidityStatus: 'active',
  performanceFee: 0.085,
  managementFee: null,
  curatorName: 'Veda Curator',
  curatorImage: null,
  curatorVerified: false,
  circleGuarded: false,
  circleSentinel: false,
  warnings: [],
  collateral: [],
  status: 'active',
  asOf: null,
  creationTimestamp: null,
  idleAssets: null,
  idleAllocationPct: null,
}

const TEST_POSITION: EarnVaultPosition = {
  vaultAddress: MORPHO_VAULT.vaultAddress,
  sharesRaw: 1_000_000_000n,
  sharesFormatted: '1000',
  assetsFormatted: '1000',
  assetsNumber: 1000,
  accruedRewards: [{ symbol: 'MORPHO', amount: '12.5' }],
}

const AAVE_VAULT: EarnVault = {
  id: 'aave:5042:hub-cirbtc',
  vaultAddress: '0x111111111111111111111111111111111111aaaa',
  chain: 'Arc',
  name: 'Arc Hub cirBTC',
  protocol: 'AAVE',
  asset: 'cirBTC',
  assetAddress: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0',
  assetDecimals: 8,
  assetLogoUri: 'https://assets.aave.com/cirbtc.svg',
  assetPriceUsd: 90_000,
  aaveReserveId: 'reserve-cirbtc-main',
  spokeName: 'Main',
  spokeAddress: '0x222222222222222222222222222222222222bbbb',
  currentApy: 0.025,
  apy7d: 0.024,
  apy30d: null,
  totalDeposits: 10,
  availableLiquidity: 6,
  liquidityStatus: 'active',
  performanceFee: 0.1,
  managementFee: 0,
  curatorName: 'Aave DAO',
  curatorImage: null,
  curatorVerified: true,
  circleGuarded: false,
  circleSentinel: false,
  warnings: [],
  collateral: [
    {
      asset: 'USDC',
      assetAddress: '0x3600000000000000000000000000000000000000',
      lltv: 0,
      supplyUsd: 500_000,
      allocationPct: 0.55,
      allocatedAmount: null,
      logoUri: 'https://assets.aave.com/usdc.svg',
    },
  ],
  status: 'active',
  asOf: null,
  creationTimestamp: 1781222400,
  idleAssets: null,
  idleAllocationPct: null,
}

const AAVE_SUPPLY_POSITION: AaveUserSupply = {
  id: 'sup-1',
  reserveId: 'reserve-cirbtc-main',
  spokeName: 'Main',
  spokeAddress: '0x222222222222222222222222222222222222bbbb',
  symbol: 'cirBTC',
  assetAddress: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0',
  decimals: 8,
  isCollateral: true,
  balance: 0.5,
  balanceFormatted: '0.5',
  balanceUsd: 45_000,
  withdrawable: 0.25,
  withdrawableFormatted: '0.25',
}

describe('EarnActionModal minimal 2-column Morpho layout', () => {
  it('renders minimal header, 2x2 KPIs, ordered Overview/Exposure/Risk tabs, rewards strip, and Morpho badge for MORPHO vaults', () => {
    const html = renderToStaticMarkup(
      React.createElement(EarnActionModal, {
        vault: MORPHO_VAULT,
        position: TEST_POSITION,
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )

    // Minimal hero header (no old "Curated by" subtitle)
    expect(html).not.toContain('Curated by')
    expect(html).toContain('USDC')
    expect(html).toContain('Galaxy USDC')
    expect(html).toContain('Circle Sentinel')
    expect(html).toContain('0x8e35…12af')
    expect(html).toContain('web3icons')
    expect(html.indexOf('0x8e35…12af')).toBeLessThan(html.indexOf('Overview'))

    // 2x2 KPI grid
    expect(html).toContain('Total Deposits')
    expect(html).toContain('$105.16M')
    expect(html).toContain('Available Liquidity')
    expect(html).toContain('$42.50M')
    expect(html).toContain('Variable APY · Current')
    expect(html).toContain('4.20%')
    expect(html).toContain('Your Position')
    expect(html).toContain('1.00K USDC')

    // 3 segmented info tabs + logical Overview order
    expect(html).toContain('Overview')
    expect(html).toContain('Exposure')
    expect(html).toContain('Risk')
    expect(html.indexOf('Overview')).toBeLessThan(html.indexOf('>Performance Fee<'))
    expect(html.indexOf('>Performance Fee<')).toBeLessThan(html.indexOf('>Management Fee<'))
    expect(html.indexOf('>Management Fee<')).toBeLessThan(html.indexOf('>APY (7d)<'))
    expect(html.indexOf('>APY (7d)<')).toBeLessThan(html.indexOf('>Idle Liquidity<'))
    expect(html).not.toContain('>APY (30d)<')
    expect(html.indexOf('>Idle Liquidity<')).toBeLessThan(html.indexOf('>Created On<'))
    expect(html).not.toContain('>Vault Status<')
    expect(html).not.toContain('>Vault Contract<')
    expect(html).toContain('10%')
    expect(html).toContain('5.20M USDC (5%)')
    expect(html).toContain('Jun 12, 2026')
    expect(html).toContain('Dec 22, 2026, 10:00 UTC')
    expect(html).not.toContain('2026-12-22T10:00:00Z')

    // Right column form, rewards strip, and Morpho badge below CTA
    expect(html).toContain('deposit')
    expect(html).toContain('withdraw')
    expect(html).toContain('>Max</button>')
    expect(html).toContain('Claimable: 12.5 MORPHO')
    expect(html).toContain('Claim')
    expect(html).toContain('<powered-by-morpho theme="light" placement="center"></powered-by-morpho>')
    expect(html.indexOf('Deposit USDC')).toBeLessThan(html.indexOf('<powered-by-morpho'))
  })

  it('shows Veda disclosure, preserves fractional fees, falls back cleanly, and omits Morpho badge for VEDA vaults', () => {
    const html = renderToStaticMarkup(
      React.createElement(EarnActionModal, {
        vault: VEDA_VAULT,
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )

    expect(html).toContain('Arc Earn')
    expect(html).not.toContain('Circle Sentinel')
    expect(html).toContain('0x99b2…8117')
    expect(html).toContain('8.5%')
    expect(html).toContain('Veda vaults require an EIP-712 deposit intent signature')
    expect(html).not.toContain('<powered-by-morpho')
    expect(html).toContain('aria-label="Powered by Veda"')
    expect(html).toContain('https://veda.tech/')
    expect(html).not.toContain('Claimable:')
    expect(html).not.toContain('Idle Liquidity')
  })

  it('disables the action button and shows Vault is not active when status is inactive', () => {
    const html = renderToStaticMarkup(
      React.createElement(EarnActionModal, {
        vault: { ...MORPHO_VAULT, status: 'paused', liquidityStatus: 'paused' },
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )

    expect(html).toContain('Vault is not active')
    expect(html).toContain('disabled=""')
  })

  it('renders Aave V4 vaults using the same uniform 2-column layout with assetPriceUsd, Liquidity Fee, and Aave supply position', () => {
    const html = renderToStaticMarkup(
      React.createElement(EarnActionModal, {
        vault: AAVE_VAULT,
        aaveSupplyPosition: AAVE_SUPPLY_POSITION,
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )

    expect(html).toContain('Arc Hub cirBTC')
    expect(html).toContain('0x1111…aaaa')
    expect(html).toContain('https://assets.aave.com/cirbtc.svg')
    expect(html).toContain('$900.00K')
    expect(html).toContain('$540.00K')
    expect(html).toContain('2.50%')
    expect(html).toContain('0.5 cirBTC')
    expect(html).toContain('≈ $45.00K')
    expect(html).toContain('Liquidity Fee')
    expect(html).not.toContain('Performance Fee')
    expect(html).toContain('Overview')
    expect(html).toContain('Exposure')
    expect(html).toContain('Risk')
    expect(html).not.toContain('Circle Sentinel')
    expect(html).not.toContain('Veda vaults require an EIP-712')
    expect(html).not.toContain('<powered-by-morpho')
    expect(html).toContain('aria-label="Powered by Aave V4"')
    expect(html).toContain('https://aave.com/legal')
    expect(html).not.toContain('1.25K') // must not fall back to Arc USDC balance for cirBTC
    expect(html).toContain('Deposit cirBTC')
    expect(html).not.toContain('Idle Liquidity')
    expect(html).not.toContain('Native APY')
    expect(html).not.toContain('Reward share')
    expect(html).not.toContain('30d average')
  })

  it('does not duplicate KPI or Overview metrics inside the action summary box', () => {
    const countMatches = (html: string, pattern: RegExp) => (html.match(pattern) ?? []).length

    const morphoHtml = renderToStaticMarkup(
      React.createElement(EarnActionModal, {
        vault: MORPHO_VAULT,
        position: TEST_POSITION,
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )
    expect(countMatches(morphoHtml, /Variable APY · Current/g)).toBe(1)
    expect(countMatches(morphoHtml, /Management [Ff]ee/g)).toBe(1)
    expect(countMatches(morphoHtml, /Performance Fee/g)).toBe(1)
    expect(countMatches(morphoHtml, /Your Position/g)).toBe(1)
    expect(morphoHtml).not.toContain('7d average')
    expect(morphoHtml).not.toContain('30d average')

    const unknownBalanceHtml = renderToStaticMarkup(
      React.createElement(EarnActionModal, {
        vault: MORPHO_VAULT,
        position: { ...TEST_POSITION, assetsNumber: null },
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )
    expect(countMatches(unknownBalanceHtml, /Available Liquidity/g)).toBe(1)
    expect(unknownBalanceHtml).toContain('Asset value unavailable')
    expect(countMatches(unknownBalanceHtml, /Your Position/g)).toBe(2) // KPI + unavailable-balance warning

    const aaveDisconnectedHtml = renderToStaticMarkup(
      React.createElement(EarnActionModal, {
        vault: AAVE_VAULT,
        walletAddress: '',
        walletConnected: false,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )
    expect(countMatches(aaveDisconnectedHtml, /Variable APY · Current/g)).toBe(1)
    expect(countMatches(aaveDisconnectedHtml, /Management [Ff]ee/g)).toBe(1)
    expect(countMatches(aaveDisconnectedHtml, /Liquidity Fee/g)).toBe(1)
    expect(aaveDisconnectedHtml).not.toContain('Supply limit')
    expect(aaveDisconnectedHtml).not.toContain('rounded-xl p-3.5 space-y-2')
  })

  it('disables Aave V4 vaults when aaveReserveId is missing', () => {
    const html = renderToStaticMarkup(
      React.createElement(EarnActionModal, {
        vault: { ...AAVE_VAULT, aaveReserveId: null },
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )

    expect(html).toContain('Market Unavailable')
    expect(html).toContain('disabled=""')
  })

  it('shows the raw-unit spendable cap from the selected ERC-20 and gas balance', () => {
    const prev = { ...mockArcBalance }
    mockArcBalance.usdc = '0.05'
    mockArcBalance.exactTokenBalances = { USDC: '0.059' }
    try {
      const html = renderToStaticMarkup(
        React.createElement(EarnActionModal, {
          vault: { ...VEDA_VAULT, asset: 'usdc' },
          walletAddress: '0xAbCd000000000000000000000000000000001234',
          walletConnected: true,
          authSource: 'evm',
          provider: {},
          onClose: vi.fn(),
          onSuccess: vi.fn(),
        })
      )

      expect(html).toContain('0.009 usdc')
      expect(html).not.toContain('0.05 USDC reserved automatically for gas')
    } finally {
      mockArcBalance.usdc = prev.usdc
      mockArcBalance.exactTokenBalances = prev.exactTokenBalances
    }
  })

  it('enforces 4-state Your Position KPI, unknown balance input dash, negative APY danger color, and variable yield fallback', () => {
    // 1) Connected with zero deposit -> "0 USDC" + "No active deposit" (never "≈ $0.00").
    const zeroPosHtml = renderToStaticMarkup(
      React.createElement(EarnActionModal, {
        vault: MORPHO_VAULT,
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )
    expect(zeroPosHtml).toContain('0 USDC')
    expect(zeroPosHtml).toContain('No active deposit')
    expect(zeroPosHtml).not.toContain('≈ $0.00</div>')
    expect(zeroPosHtml).not.toContain('Native APY')
    expect(zeroPosHtml).not.toContain('Reward share')

    // 2) Active deposit on unpriced asset -> shows amount + "USD price unavailable" (never "No active deposit").
    const unpricedHtml = renderToStaticMarkup(
      React.createElement(EarnActionModal, {
        vault: { ...MORPHO_VAULT, asset: 'MYSTERY', assetAddress: '0x9999999999999999999999999999999999999999', assetPriceUsd: null },
        position: TEST_POSITION,
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )
    expect(unpricedHtml).toContain('1.00K MYSTERY')
    expect(unpricedHtml).toContain('USD price unavailable')
    expect(unpricedHtml).not.toContain('No active deposit')

    // 3) Unknown balance in withdraw mode -> KPI "—" + input balance "—" (never "0 USDC").
    const unknownWithdrawHtml = renderToStaticMarkup(
      React.createElement(EarnActionModal, {
        vault: MORPHO_VAULT,
        initialAction: 'withdraw',
        position: { ...TEST_POSITION, assetsNumber: null, assetsFormatted: '' },
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )
    expect(unknownWithdrawHtml).not.toContain('0 USDC')
    expect(unknownWithdrawHtml).toContain('Asset value unavailable')
    expect(unknownWithdrawHtml).toContain('>—</button>')

    // 4) Negative APYs render in danger red; missing Aave reserve state renders input balance "—" + dotted tooltips.
    const negAaveHtml = renderToStaticMarkup(
      React.createElement(EarnActionModal, {
        vault: { ...AAVE_VAULT, currentApy: -0.015, apy7d: -0.02 },
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )
    expect(negAaveHtml).toContain('-1.50%')
    expect(negAaveHtml).toContain('-2.00%')
    expect((negAaveHtml.match(/color:var\(--v2-danger\)/g) ?? []).length).toBeGreaterThanOrEqual(2)
    expect(negAaveHtml).toContain('>—</button>')
    expect((negAaveHtml.match(/decoration-dotted/g) ?? []).length).toBeGreaterThanOrEqual(3)

    // 5) Missing nativeApy falls back to variable currentApy for Est. yearly yield when deposit amount is entered.
    const varYieldHtml = renderToStaticMarkup(
      React.createElement(EarnActionModal, {
        vault: { ...VEDA_VAULT, nativeApy: null, currentApy: 0.05 },
        initialAmount: '100',
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )
    expect(varYieldHtml).toContain('Est. yearly yield (variable)')
    expect(varYieldHtml).toContain('5.00 USDC')
  })
})
