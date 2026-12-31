import { describe, expect, it, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  fetchEarnVaults: vi.fn(),
  fetchEarnPositionsOnchain: vi.fn(),
  fetchBorrowMarkets: vi.fn(),
  fetchBorrowLoans: vi.fn(),
  getLiveTokenPrices: vi.fn(),
}))

vi.mock('../../earnService', () => ({
  fetchEarnVaults: mocks.fetchEarnVaults,
  fetchEarnPositionsOnchain: mocks.fetchEarnPositionsOnchain,
}))

vi.mock('../../borrowService', () => ({
  fetchBorrowMarkets: mocks.fetchBorrowMarkets,
  fetchBorrowLoans: mocks.fetchBorrowLoans,
}))

vi.mock('../../tokenPriceService', () => ({
  getLiveTokenPrices: mocks.getLiveTokenPrices,
}))

import {
  attachMainnetPoolsPreview,
  enrichMainnetPortfolioSummary,
  selectBestBorrowMarket,
  selectBestEarnVault,
  selectEligibleEarnVaults,
} from '../copilotMainnetPoolsPreview'
import { isCopilotActionAllowedInMode } from '../../../utils/copilotIntent'
import { isActionOrStrategyIntent } from '../../../config/copilotTopics'
import { parseLocalIntentFallback } from '../../llmService'

const sampleVaults: any[] = [
  {
    id: 'vault-low',
    vaultAddress: '0x1111111111111111111111111111111111111111',
    name: 'Morpho USDC Standard',
    protocol: 'MORPHO',
    asset: 'USDC',
    currentApy: 0.052,
    totalDeposits: 1_000_000,
    availableLiquidity: 500_000,
    canSupply: true,
    status: 'ACTIVE',
  },
  {
    id: 'vault-high',
    vaultAddress: '0x2222222222222222222222222222222222222222',
    name: 'Veda USDC Prime',
    protocol: 'VEDA',
    asset: 'USDC',
    currentApy: 0.089, nativeApy: 0.071,
    totalDeposits: 2_500_000,
    availableLiquidity: 900_000,
    canSupply: true,
    status: 'ACTIVE',
  },
  {
    id: 'vault-paused',
    vaultAddress: '0x3333333333333333333333333333333333333333',
    name: 'Paused Vault',
    protocol: 'MORPHO',
    asset: 'USDC',
    currentApy: 0.25,
    totalDeposits: 100,
    availableLiquidity: 100,
    canSupply: false,
    status: 'PAUSED',
  },
]

const sampleMarkets: any[] = [
  {
    marketId: 'mkt-expensive',
    protocol: 'MORPHO',
    collateralAsset: { symbol: 'cirBTC' },
    loanAsset: { symbol: 'USDC' },
    borrowApy: 0.075,
    lltv: 0.86,
    liquidityFormatted: '120,000 USDC',
    canBorrow: true,
  },
  {
    marketId: 'mkt-cheap',
    protocol: 'AAVE',
    collateralAsset: { symbol: 'cirBTC' },
    loanAsset: { symbol: 'USDC' },
    borrowApy: 0.041,
    lltv: 0.8,
    liquidityFormatted: '450,000 USDC',
    canBorrow: true,
  },
]

describe('Phase 4 Ask Arco Mainnet Earn & Borrow Preview (Option A)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.fetchEarnVaults.mockResolvedValue(sampleVaults)
    mocks.fetchEarnPositionsOnchain.mockResolvedValue({})
    mocks.fetchBorrowMarkets.mockResolvedValue(sampleMarkets)
    mocks.fetchBorrowLoans.mockResolvedValue([])
    mocks.getLiveTokenPrices.mockResolvedValue({ USDC: 1, EURC: 1.08 })
  })

  it('keeps preview cards non-executable in the transactional allowlist', () => {
    expect(isCopilotActionAllowedInMode('interactive_earn_preview', 'mainnet')).toBe(false)
    expect(isCopilotActionAllowedInMode('interactive_borrow_preview', 'mainnet')).toBe(false)
  })

  it('matches a named Earn vault or curator from userPrompt instead of listing every vault', async () => {
    const steakhouseHigh = {
      ...sampleVaults[0],
      id: 'steakhouse-high',
      vaultAddress: '0x4444444444444444444444444444444444444444' as const,
      name: 'Steakhouse High Yield USDC',
      curatorName: 'Steakhouse',
      currentApy: 0.062,
    }
    const steakhousePrime = {
      ...sampleVaults[0],
      id: 'steakhouse-prime',
      vaultAddress: '0x5555555555555555555555555555555555555555' as const,
      name: 'Steakhouse Prime USDC',
      curatorName: 'Steakhouse',
      currentApy: 0.055,
    }
    const allVaults = [...sampleVaults, steakhouseHigh, steakhousePrime]
    mocks.fetchEarnVaults.mockResolvedValue(allVaults)

    const exact = await attachMainnetPoolsPreview(
      { type: 'interactive_earn_preview', title: 'Earn Preview', data: { asset: 'USDC', amount: 1, mode: 'deposit' } },
      undefined,
      'deposit 1 usdc to Steakhouse High Yield USDC'
    )
    expect(exact.ok).toBe(true)
    if (exact.ok) {
      expect(exact.actionPayload.data?.targetId).toBe('steakhouse-high')
      expect(exact.actionPayload.data?.vaultOptions).toBeUndefined()
      expect(exact.actionPayload.title).toBe('Earn Preview: Steakhouse High Yield USDC')
    }

    const withoutTicker = selectEligibleEarnVaults(allVaults, {
      asset: 'USDC',
      userPrompt: 'deposit 1 usdc to Steakhouse High Yield',
    })
    expect(withoutTicker.map((v) => v.id)).toEqual(['steakhouse-high'])

    const byCurator = selectEligibleEarnVaults(allVaults, {
      asset: 'USDC',
      userPrompt: 'deposit 1 usdc to steakhouse',
    })
    expect(byCurator.map((v) => v.id)).toEqual(['steakhouse-high', 'steakhouse-prime'])

    const generic = selectEligibleEarnVaults(allVaults, {
      asset: 'USDC',
      userPrompt: 'deposit 1 usdc',
    })
    expect(generic).toHaveLength(4)
  })

  it('selects highest-APY eligible Earn vault and lowest-APR Borrow market', () => {
    expect(selectBestEarnVault(sampleVaults, { asset: 'USDC' })?.id).toBe('vault-high')
    expect(selectBestEarnVault(sampleVaults, { asset: 'USDC', protocol: 'MORPHO' })?.id).toBe('vault-low')
    expect(selectBestBorrowMarket(sampleMarkets, { asset: 'USDC', collateral: 'cirBTC' })?.marketId).toBe('mkt-cheap')
    expect(selectBestBorrowMarket(sampleMarkets, { asset: 'USDC', protocol: 'MORPHO' })?.marketId).toBe('mkt-expensive')
  })

  it('enriches Earn and Borrow preview payloads with live server fields', async () => {
    const earnRes = await attachMainnetPoolsPreview({
      type: 'interactive_earn_preview',
      title: 'Earn Preview',
      data: { asset: 'USDC', amount: 1000, amountDecimal: '1000', mode: 'deposit' },
    })
    expect(earnRes.ok).toBe(true)
    if (earnRes.ok) {
      expect(earnRes.actionPayload.data?.targetId).toBe('vault-high')
      expect(earnRes.actionPayload.data?.protocol).toBe('VEDA')
      expect(earnRes.actionPayload.data?.apyPct).toBe(8.9)
      expect(earnRes.actionPayload.data?.estimatedYieldYearly).toBe(71)
      expect(earnRes.actionPayload.title).toBe('Choose USDC Earn Vault')
      expect(earnRes.actionPayload.data?.vaultOptions?.map((o: { targetId: string }) => o.targetId)).toEqual(['vault-high', 'vault-low'])
    }

    const borrowRes = await attachMainnetPoolsPreview({
      type: 'interactive_borrow_preview',
      title: 'Borrow Preview',
      data: { asset: 'USDC', collateral: 'cirBTC', amount: 500, amountDecimal: '500', mode: 'borrow' },
    })
    expect(borrowRes.ok).toBe(true)
    if (borrowRes.ok) {
      expect(borrowRes.actionPayload.data?.targetId).toBe('mkt-cheap')
      expect(borrowRes.actionPayload.data?.protocol).toBe('AAVE')
      expect(borrowRes.actionPayload.data?.borrowAprPct).toBe(4.1)
      expect(borrowRes.actionPayload.data?.lltvPct).toBe(80)
    }
  })

  it('routes Mainnet deposit/earn and borrow intents to preview cards instead of Testnet Vault', () => {
    const earnIntent = parseLocalIntentFallback(
      'deposit 250 USDC into yield vault',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'mainnet'
    )
    expect(earnIntent.actionPayload?.type).toBe('interactive_earn_preview')
    expect(earnIntent.actionPayload?.data?.asset).toBe('USDC')
    expect(earnIntent.actionPayload?.data?.amount).toBe(250)
    expect(earnIntent.actionPayload?.data?.amountDecimal).toBe('250')

    const borrowIntent = parseLocalIntentFallback(
      'borrow 500 USDC with cirBTC on Morpho',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'mainnet'
    )
    expect(borrowIntent.actionPayload?.type).toBe('interactive_borrow_preview')
    expect(borrowIntent.actionPayload?.data?.asset).toBe('USDC')
    expect(borrowIntent.actionPayload?.data?.collateral).toBe('cirBTC')
    expect(borrowIntent.actionPayload?.data?.protocol).toBe('MORPHO')
  })

  it('routes /earn and /borrow slash template prompts through action intent & Mainnet previews', () => {
    const earnPrompt = 'Find the best USDC earn vault on Arc'
    const borrowPrompt = 'Preview USDC borrow markets on Arc'
    expect(isActionOrStrategyIntent(earnPrompt)).toBe(true)
    expect(isActionOrStrategyIntent(borrowPrompt)).toBe(true)

    const earnRes = parseLocalIntentFallback(earnPrompt, undefined, undefined, undefined, undefined, undefined, 'mainnet')
    expect(earnRes.actionPayload?.type).toBe('interactive_earn_preview')
    expect(earnRes.actionPayload?.data?.asset).toBe('USDC')

    const borrowRes = parseLocalIntentFallback(borrowPrompt, undefined, undefined, undefined, undefined, undefined, 'mainnet')
    expect(borrowRes.actionPayload?.type).toBe('interactive_borrow_preview')
    expect(borrowRes.actionPayload?.data?.asset).toBe('USDC')
  })

  it('enriches Mainnet portfolio snapshots with Earn/Borrow totals and soft-fails on errors', async () => {
    const baseSnapshot: any = {
      walletAddress: '0x1111111111111111111111111111111111111111',
      networkMode: 'mainnet',
      liquidUsdc: 50,
      liquidEurc: 0,
      liquidWeth: 0,
      liquidCirBtc: 0,
      vaultStakedUsdc: 0,
      gatewayTotalUsdc: 0,
      gatewayBreakdown: [],
      totalNetWorthUsd: 50,
      idleCapitalUsdc: 50,
      healthScore: 65,
      sessionBudgetLeftUsdc: 0,
      hasActiveSession: false,
      recommendedVaultDeposit: 0,
      timestamp: Date.now(),
    }

    mocks.fetchEarnPositionsOnchain.mockResolvedValueOnce({
      '0x2222222222222222222222222222222222222222': { assetsNumber: 250.5 },
    })
    mocks.fetchBorrowLoans.mockResolvedValueOnce([
      { status: 'active', borrowedSymbol: 'USDC', borrowedNumber: 100, loanPriceUsd: 1, healthFactor: 1.85 },
      { status: 'closed', borrowedSymbol: 'USDC', borrowedNumber: 500, loanPriceUsd: 1, healthFactor: null },
    ])

    const enriched = await enrichMainnetPortfolioSummary(baseSnapshot)
    expect(enriched.mainnetEarnTotalUsd).toBe(250.5)
    expect(enriched.mainnetEarnPositionCount).toBe(1)
    expect(enriched.mainnetBorrowTotalUsd).toBe(100)
    expect(enriched.mainnetBorrowLoanCount).toBe(1)
    expect(enriched.mainnetLowestHealthFactor).toBe(1.85)

    mocks.fetchEarnVaults.mockRejectedValueOnce(new Error('earn unavailable'))
    mocks.fetchBorrowLoans.mockRejectedValueOnce(new Error('borrow unavailable'))
    const softFailed = await enrichMainnetPortfolioSummary(baseSnapshot)
    expect(softFailed.mainnetEarnPositionCount).toBeUndefined()
    expect(softFailed.mainnetBorrowLoanCount).toBeUndefined()
    expect(softFailed.totalNetWorthUsd).toBe(50)
  })
})
