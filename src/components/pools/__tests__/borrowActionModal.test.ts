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
  useLiveTokenPrices: () => ({ data: { USDC: 1, CIRBTC: 45278 } }),
}))

import BorrowActionModal from '../mainnet/BorrowActionModal'
import type { BorrowMarket } from '../../../services/borrowService'

beforeAll(() => {
  vi.stubGlobal('document', { body: {} })
})

afterAll(() => {
  vi.unstubAllGlobals()
})

const TEST_MARKET: BorrowMarket = {
  marketId: '0xc2db905f174e5defcce01d321b09f15f78856a36a21b90cc7e1abbc29225815d',
  protocol: 'MORPHO',
  chain: 'Arc',
  collateralAsset: {
    symbol: 'cirBTC',
    address: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0',
    decimals: 8,
    logoUri: 'https://cdn.morpho.org/assets/logos/cirbtc.svg',
    priceUsd: 45278,
  },
  loanAsset: {
    symbol: 'USDC',
    address: '0x3600000000000000000000000000000000000000',
    decimals: 6,
    logoUri: 'https://cdn.morpho.org/assets/logos/usdc.svg',
    priceUsd: 1,
  },
  lltv: 0.86,
  borrowApy: 0.0058,
  utilization: 0.4873,
  liquidityAmount: 78_660_000,
  liquidityFormatted: '78660000',
  totalBorrowedAmount: 74_760_000,
  refreshedAt: '2026-12-22T10:00:00Z',
  totalLiquidityAmount: 169_740_000,
  reallocatableLiquidityAmount: 91_080_000,
  totalCollateralAmount: 2910.42,
  totalCollateralUsd: 131_778_573,
  borrowRate6h: 0.006,
  lendRate6h: 0.0029,
  trustedBy: [
    { name: 'Galaxy', imageUrl: 'https://cdn.morpho.org/v2/assets/images/galaxy.png', verified: true, vaultCount: 1, allocatedAmount: 10_000_000 },
    { name: 'Gauntlet', imageUrl: null, verified: true, vaultCount: 2, allocatedAmount: 8_000_000 },
    { name: 'Keyrock', imageUrl: null, verified: true, vaultCount: 1, allocatedAmount: 5_000_000 },
  ],
  oracleAddress: '0x6B585b7217E29F11A3b743A6a7bB84754cbA6727',
  creationTimestamp: 1781222400,
}

describe('BorrowActionModal minimal 2-column Morpho layout', () => {
  it('renders header pills, trusted curators, 2x2 KPIs, Overview/Rates/Risk tabs, dual boxes, and live logoUri icons', () => {
    const html = renderToStaticMarkup(
      React.createElement(BorrowActionModal, {
        target: { kind: 'market', market: TEST_MARKET },
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )

    expect(html).not.toContain('>USDC backed by cirBTC<')
    expect(html).toContain('<powered-by-morpho theme="light" placement="center"></powered-by-morpho>')
    expect(html.indexOf('Enter cirBTC Collateral')).toBeLessThan(html.indexOf('<powered-by-morpho'))
    expect(html).not.toContain('title="Liquidation LTV (LLTV)"')
    expect(html).toContain('0xc2db…815d')
    expect(html).toContain('web3icons')
    expect(html.indexOf('0xc2db…815d')).toBeLessThan(html.indexOf('Overview'))
    expect(html).not.toContain('>Market ID<')
    expect(html).not.toContain('>Network<')
    expect(html).toContain('>LLTV<')
    expect(html).toContain('86.00%')
    expect(html.indexOf('Overview')).toBeLessThan(html.indexOf('>LLTV<'))
    expect(html.indexOf('>LLTV<')).toBeLessThan(html.indexOf('>Utilization<'))
    expect(html.indexOf('>Utilization<')).toBeLessThan(html.indexOf('>Market Liquidity<'))
    expect(html.indexOf('>Market Liquidity<')).toBeLessThan(html.indexOf('>Reallocatable Liquidity<'))
    expect(html.indexOf('>Reallocatable Liquidity<')).toBeLessThan(html.indexOf('>Total Collateral<'))
    expect(html.indexOf('>Total Collateral<')).toBeLessThan(html.indexOf('>Oracle Contract<'))
    expect(html).toContain('2.91K cirBTC ($131.78M)')
    expect(html.indexOf('>Oracle Contract<')).toBeLessThan(html.indexOf('>Created On<'))
    expect(html).not.toContain('Trusted by')
    expect(html).not.toContain('title="Galaxy"')
    expect(html).not.toContain('+1')
    expect(html).toContain('Outstanding Loans')
    expect(html).toContain('$74.76M')
    expect(html).toContain('Total Liquidity')
    expect(html).toContain('$169.74M')
    expect(html).toContain('Borrow Rate (6h)')
    expect(html).toContain('0.60%')
    expect(html).toContain('Lend Rate (6h)')
    expect(html).toContain('0.29%')
    expect(html).toContain('Overview')
    expect(html).toContain('Rates')
    expect(html).toContain('Risk')
    expect(html).toContain('48.73%')
    expect(html).toContain('Jun 12, 2026')
    expect(html).toContain('Supply Collateral')
    expect(html).toContain('Enter cirBTC Collateral')
    expect(html).toContain('Safe 2.0x')
    expect(html).toContain('Balanced 1.5x')
    expect(html).toContain('Risk 1.25x')
    expect(html).toMatch(/data-visible="false"[^>]*aria-pressed="true"[^>]*>Balanced 1\.5x/)
    expect(html.indexOf('>Borrow<')).toBeLessThan(html.indexOf('Safe 2.0x'))
    expect(html).not.toContain('Target HF:')
    expect(html).toContain('Est. LTV / Liq. LTV')
    expect(html).toContain('https://cdn.morpho.org/assets/logos/cirbtc.svg')
    expect(html).toContain('https://cdn.morpho.org/assets/logos/usdc.svg')
    expect(html.indexOf('Supply Collateral')).toBeLessThan(html.indexOf('Auto') === -1 ? html.indexOf('Safe 2.0x') : html.indexOf('Safe 2.0x'))
    expect(html).not.toContain('Auto-sized by SDK')
  })

  it('renders Active Loan switcher and HF badge in loan management mode', () => {
    const html = renderToStaticMarkup(
      React.createElement(BorrowActionModal, {
        target: {
          kind: 'loan',
          market: TEST_MARKET,
          loan: {
            loanId: 'loan-active-12345',
            wallet: '0xAbCd000000000000000000000000000000001234',
            chain: 'Arc',
            marketId: TEST_MARKET.marketId,
            dataStatus: 'READY',
            status: 'active',
            collateralSymbol: 'cirBTC',
            collateralAmount: '0.5',
            collateralNumber: 0.5,
            borrowedSymbol: 'USDC',
            borrowedAmount: '15000',
            borrowedNumber: 15000,
            accruedInterestAmount: '12.5',
            borrowApy: 0.0058,
            ltv: 0.66,
            healthFactor: 2.45,
            healthFactorBand: 'SAFE',
            liquidationPrice: '34883.72',
            liquidationPriceSymbol: 'USDC',
          },
        },
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )

    expect(html).toContain('HF: 2.45')
    expect(html).not.toContain('HF: 2.45x')
    expect(html).toContain('Repay')
    expect(html).toContain('Add Collateral')
    expect(html).toContain('Close Loan')
    expect(html).toContain('66.00%')
    expect(html).toContain('34883.72 USDC')
    expect(html).not.toContain('<span>Collateral (cirBTC)</span>')
    expect(html).not.toContain('<span>Loan (USDC)</span>')
  })

  it('renders Aave V4 markets in the same uniform 2-column Morpho layout with Spoke details and Aave badge', () => {
    const aaveMarket: BorrowMarket = {
      ...TEST_MARKET,
      marketId: 'aave:5042:reserve-usdc-main',
      aaveReserveId: 'reserve-usdc-main',
      protocol: 'AAVE',
      spokeName: 'Main',
      spokeAddress: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d',
      oracleAddress: null,
      creationTimestamp: 1781222400,
      reallocatableLiquidityAmount: null,
      trustedBy: [],
      lltv: 0.83,
      collateralAssets: [
        { symbol: 'cirBTC', address: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0', decimals: 8, logoUri: 'https://assets.aave.com/cirbtc.svg', priceUsd: 90_000, collateralFactor: 0.78 },
        { symbol: 'WETH', address: '0x128cc466b61f542da60c70e3aa11c10e19b84edb', decimals: 18, logoUri: 'https://assets.aave.com/weth.svg', priceUsd: 3_000, collateralFactor: 0.83 },
      ],
    }

    const html = renderToStaticMarkup(
      React.createElement(BorrowActionModal, {
        target: { kind: 'market', market: aaveMarket },
        aaveBorrowPosition: {
          id: 'b-1',
          reserveId: 'reserve-usdc-main',
          marketId: aaveMarket.marketId,
          spokeName: 'Main',
          spokeAddress: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d',
          symbol: 'USDC',
          assetAddress: aaveMarket.loanAsset.address,
          decimals: 6,
          debt: 500,
          debtFormatted: '500',
          debtUsd: 500,
          principal: 495,
          interest: 5,
          borrowApy: 0.02,
        },
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )

    expect(html).toContain('0xB843…134d')
    expect(html).not.toContain('>Main Spoke</span>')
    expect(html).not.toContain('Main · 0xB843…134d')
    expect(html).toContain('cirBTC · WETH')
    expect(html).toContain('Outstanding Loans')
    expect(html).toContain('Hub liquidity')
    expect(html).toContain('Borrow Rate (6h)')
    expect(html).toContain('Lend Rate (6h)')
    expect(html).toContain('Overview')
    expect(html).toContain('Rates')
    expect(html).toContain('Risk')
    expect(html).toContain('Collateral Factor')
    expect(html).toContain('78.00% – 83.00%')
    expect(html).not.toContain('Weighted CF')
    expect(html).toContain('Spoke Contract')
    expect(html).toContain('Jun 12, 2026')
    expect(html).toContain('decoration-dotted')
    expect(html).toContain('Supply Collateral')
    expect(html).toContain('Collateral Asset')
    expect(html).toContain('Safe 2.0x')
    expect(html).toContain('Reserve borrowable')
    expect((html.match(/Reserve borrowable/g) ?? []).length).toBe(1)
    expect(html).toContain('Enter cirBTC Collateral')
    expect(html).toContain('aria-label="Powered by Aave V4"')
    expect(html).not.toContain('<powered-by-morpho')

    const repayHtml = renderToStaticMarkup(
      React.createElement(BorrowActionModal, {
        target: { kind: 'market', market: aaveMarket, initialAction: 'repay' },
        aaveBorrowPosition: {
          id: 'b-1',
          reserveId: 'reserve-usdc-main',
          marketId: aaveMarket.marketId,
          spokeName: 'Main',
          spokeAddress: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d',
          symbol: 'USDC',
          assetAddress: aaveMarket.loanAsset.address,
          decimals: 6,
          debt: 500,
          debtFormatted: '500',
          debtUsd: 500,
          principal: 495,
          interest: 5,
          borrowApy: 0.02,
        },
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )
    expect(repayHtml).toContain('Your Debt')
    expect(repayHtml).toContain('500.00 USDC')
    expect(repayHtml).not.toContain('<span>Weighted Collateral Factor</span>')
  })

  it('places HF presets on the Borrow label row, selects Balanced by default, and reveals them when borrow > 0', () => {
    const emptyHtml = renderToStaticMarkup(
      React.createElement(BorrowActionModal, {
        target: { kind: 'market', market: TEST_MARKET },
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )
    expect(emptyHtml.indexOf('>Borrow<')).toBeLessThan(emptyHtml.indexOf('Safe 2.0x'))
    expect(emptyHtml).not.toContain('Target HF:')
    expect(emptyHtml).toMatch(/data-visible="false"[^>]*aria-pressed="true"[^>]*>Balanced 1\.5x/)
    expect(emptyHtml).toMatch(/data-visible="false"[^>]*aria-pressed="false"[^>]*>Safe 2\.0x/)
    expect(emptyHtml).toMatch(/data-visible="false"[^>]*aria-pressed="false"[^>]*>Risk 1\.25x/)
    expect(emptyHtml).toContain('<span>Collateral (cirBTC)</span><span class="v2-tabular font-semibold text-[var(--v2-ink)]">0.00</span>')
    expect(emptyHtml).toContain('<span>Loan (USDC)</span><span class="v2-tabular font-semibold text-[var(--v2-ink)]">0.00</span>')

    const aaveMarket: BorrowMarket = {
      ...TEST_MARKET,
      marketId: 'aave:5042:reserve-usdc-main',
      aaveReserveId: 'reserve-usdc-main',
      protocol: 'AAVE',
      spokeName: 'Main',
      spokeAddress: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d',
      canBorrow: true,
    }
    const quotedHtml = renderToStaticMarkup(
      React.createElement(BorrowActionModal, {
        target: { kind: 'market', market: aaveMarket },
        aaveUserReserveState: {
          borrowable: 100,
          suppliable: 1000,
          balance: 1000,
        },
        aaveSpokePosition: {
          spokeAddress: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d',
          spokeName: 'Main',
          totalCollateralUsd: 500,
          totalDebtUsd: 0,
          maxBorrowingPowerUsd: 350,
          remainingBorrowingPowerUsd: 350,
          healthFactor: null,
          averageCollateralFactor: 0.7,
        },
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )
    expect(quotedHtml).toMatch(/data-visible="true"[^>]*aria-pressed="true"[^>]*>Balanced 1\.5x/)
    expect(quotedHtml).toContain('Weighted CF')
    expect(quotedHtml).toContain('70.00%')
    expect(quotedHtml).toContain('<span>Collateral (cirBTC)</span><span class="v2-tabular font-semibold text-[var(--v2-ink)]">0.00</span>')
    expect(quotedHtml).toContain('<span>Loan (USDC)</span><span class="v2-tabular font-semibold text-[var(--v2-ink)]">100</span>')
  })

  it('falls back to CF range/single value on Aave V4 when no Spoke position exists and — when no positive CF exists', () => {
    const baseAave: BorrowMarket = {
      ...TEST_MARKET,
      marketId: 'aave:5042:reserve-usdc-main',
      aaveReserveId: 'reserve-usdc-main',
      protocol: 'AAVE',
      spokeName: 'Main',
      spokeAddress: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d',
    }
    const render = (collateralAssets: BorrowMarket['collateralAssets']) =>
      renderToStaticMarkup(
        React.createElement(BorrowActionModal, {
          target: { kind: 'market', market: { ...baseAave, collateralAssets } },
          walletAddress: '0xAbCd000000000000000000000000000000001234',
          walletConnected: true,
          authSource: 'evm',
          provider: {},
          onClose: vi.fn(),
          onSuccess: vi.fn(),
        })
      )

    const single = render([
      { symbol: 'cirBTC', address: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0', decimals: 8, collateralFactor: 0.78 },
    ])
    expect(single).toContain('Collateral Factor')
    expect(single).toContain('78.00%')

    const mixedWithZero = render([
      { symbol: 'cirBTC', address: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0', decimals: 8, collateralFactor: 0.78 },
      { symbol: 'WETH', address: '0x128cc466b61f542da60c70e3aa11c10e19b84edb', decimals: 18, collateralFactor: 0.83 },
      { symbol: 'USDC', address: '0x3600000000000000000000000000000000000000', decimals: 6, collateralFactor: 0 },
    ])
    expect(mixedWithZero).toContain('78.00% – 83.00%')

    const none = render([
      { symbol: 'USDC', address: '0x3600000000000000000000000000000000000000', decimals: 6, collateralFactor: 0 },
    ])
    expect(none).toContain('Collateral Factor</span><span class="v2-tabular font-semibold text-[var(--v2-accent-hover)]">—</span>')
  })

  it('filters disabled Aave collaterals, avoids 6h fallback mislabeling, shows market liquidity & dash on missing quote, and aligns Aave active loan risk UI', () => {
    const aaveMarket: BorrowMarket = {
      ...TEST_MARKET,
      marketId: 'aave:5042:reserve-usdc-main',
      aaveReserveId: 'reserve-usdc-main',
      protocol: 'AAVE',
      spokeName: 'Main',
      spokeAddress: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d',
      borrowRate6h: null,
      lendApy: 0.0185,
      liquidityAmount: 78_660_000,
      canBorrow: true,
      collateralAssets: [
        { symbol: 'DISABLED', address: '0x9999', decimals: 18, reserveId: 'r-dis', canSupply: false, collateralFactor: 0.9 },
        { symbol: 'cirBTC', address: '0x171a4217b86a807a64eb94757db6849fb4bdbaa0', decimals: 8, reserveId: 'r-btc', canSupply: true, priceUsd: null, collateralFactor: 0.785 },
        { symbol: 'WETH', address: '0x128cc466b61f542da60c70e3aa11c10e19b84edb', decimals: 18, reserveId: 'r-eth', canSupply: true, priceUsd: 3_000, collateralFactor: 0.83 },
      ],
    }

    // 1) Borrow mode with missing collateral price -> Borrow box shows "—", balance shows market liquidity (78.66M USDC), DISABLED filtered out, KPI says Instant.
    const borrowHtml = renderToStaticMarkup(
      React.createElement(BorrowActionModal, {
        target: { kind: 'market', market: aaveMarket },
        initialAmount: '1',
        aaveUserReserveState: { borrowable: 0, suppliable: 1000, balance: 0 },
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )
    expect(borrowHtml).not.toContain('DISABLED')
    expect(borrowHtml).toContain('Borrow Rate (Instant)')
    expect(borrowHtml).toContain('6h avg: —')
    expect(borrowHtml).toContain('value="—"')
    expect(borrowHtml).toContain('78.66M USDC')

    // 2) Aave active repay mode with low HF (< 1.35) -> Your Debt KPI, HF badge, Current Spoke HF, Low HF ShieldAlert, and clean Wallet Balance "—".
    const repayLowHfHtml = renderToStaticMarkup(
      React.createElement(BorrowActionModal, {
        target: { kind: 'market', market: aaveMarket, initialAction: 'repay' },
        aaveBorrowPosition: {
          id: 'b-low',
          reserveId: 'reserve-usdc-main',
          marketId: aaveMarket.marketId,
          spokeName: 'Main',
          spokeAddress: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d',
          symbol: 'USDC',
          assetAddress: aaveMarket.loanAsset.address,
          decimals: 6,
          debt: 500,
          debtFormatted: '500',
          debtUsd: 500,
          principal: 495,
          interest: 5,
          borrowApy: 0.02,
        },
        aaveSpokePosition: {
          spokeAddress: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d',
          spokeName: 'Main',
          totalCollateralUsd: 700,
          totalDebtUsd: 500,
          maxBorrowingPowerUsd: 600,
          remainingBorrowingPowerUsd: 100,
          healthFactor: 1.2,
          averageCollateralFactor: 0.785,
        },
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )
    expect(repayLowHfHtml).toContain('HF: 1.20')
    expect(repayLowHfHtml).toContain('Current Spoke HF')
    expect(repayLowHfHtml).toContain('Low health factor carries elevated liquidation risk')
    expect(repayLowHfHtml).toContain('≈ $500.00')
    expect(repayLowHfHtml).not.toContain('— USDC')

    // 3) Aave borrow using existing collateral only -> shows Est. LTV / Weighted CF (70.00%).
    const existingColHtml = renderToStaticMarkup(
      React.createElement(BorrowActionModal, {
        target: { kind: 'market', market: { ...aaveMarket, collateralAssets: [{ ...aaveMarket.collateralAssets![2] }] } },
        aaveUserReserveState: { borrowable: 100, suppliable: 1000, balance: 1000 },
        aaveSpokePosition: {
          spokeAddress: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d',
          spokeName: 'Main',
          totalCollateralUsd: 500,
          totalDebtUsd: 0,
          maxBorrowingPowerUsd: 350,
          remainingBorrowingPowerUsd: 350,
          healthFactor: null,
          averageCollateralFactor: 0.7,
        },
        walletAddress: '0xAbCd000000000000000000000000000000001234',
        walletConnected: true,
        authSource: 'evm',
        provider: {},
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      })
    )
    expect(existingColHtml).toContain('Est. LTV / Weighted CF')
    expect(existingColHtml).toContain('70.00%')
  })
})
