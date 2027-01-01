import { describe, expect, it } from 'vitest'
import {
  computeApyAverages,
  fetchAaveExecutionPlan,
  mapAaveHubAssetsToEarnVaults,
  mapAaveReservesToBorrowMarkets,
  normalizeAaveExecutionPlan,
  previewWithdrawal,
  type AaveHubAssetRaw,
  type AaveReserveRaw,
} from '../_utils/aaveV4'
import { normalizeEarnVaults } from '../../src/services/earnService'
import { normalizeBorrowMarkets } from '../../src/services/borrowService'
import { vi } from 'vitest'
import { fetchAaveUserPositions } from '../_utils/aaveV4'
import { morphoRisk } from '../_routes/borrow'
import { computeAaveBorrowQuote } from '../../src/components/pools/mainnet/BorrowActionModal'

describe('aaveV4 adapter', () => {
  it('surfaces HealthFactorError reason from Aave V4 withdrawal preview', async () => {
    vi.stubGlobal('fetch', async () => Response.json({
      data: {
        preview: {
          healthFactor: { __typename: 'HealthFactorError', reason: 'Withdrawing this amount would reduce the health factor below 1' },
          riskPremium: { current: { value: '0' }, after: { value: '0' } },
        },
      },
    }))
    try {
      await expect(previewWithdrawal('reserve-id', '0x' + '1'.repeat(40), '1', false)).resolves.toMatchObject({
        before: null,
        after: null,
        errorReason: 'Withdrawing this amount would reduce the health factor below 1',
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('rejects partial GraphQL responses instead of treating missing debt as zero', async () => {
    vi.stubGlobal('fetch', async () => Response.json({
      data: { supplies: [], borrows: [], positions: [], reserveStates: [] },
      errors: [{ message: 'userBorrows failed' }],
    }))
    try {
      await expect(fetchAaveUserPositions('0x' + '1'.repeat(40))).rejects.toThrow('userBorrows failed')
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('uses raw oracle units for risk and keeps small liquidation prices without scientific notation', () => {
    const result = morphoRisk(1000000n, 10n ** 21n, 2n * 10n ** 21n, 8n * 10n ** 17n, 6, 18, 1)
    expect(result).toMatchObject({ ltv: 0.5, healthFactor: 1.6, liquidationPrice: { amount: '0.00125' } })
    const tiny = morphoRisk(100n, 10n ** 21n, 2n * 10n ** 21n, 8n * 10n ** 17n, 6, 18, 1)
    expect(tiny.liquidationPrice).toEqual({ amount: '0.000000125', token: 'USD (est.)' })
    expect(morphoRisk(1n, 1n, null, 8n * 10n ** 17n).healthFactor).toBeNull()
    expect(morphoRisk(null, 1n, 10n ** 36n, 8n * 10n ** 17n).ltv).toBeNull()
  })
  it('computes 6h and 7d rolling averages from bi-hourly APY samples', () => {
    const samples = [
      { date: '2026-12-20T00:00:00Z', avgRate: { value: '0.01' } },
      { date: '2026-12-23T02:00:00Z', avgRate: { value: '0.02' } },
      { date: '2026-12-23T04:00:00Z', avgRate: { value: '0.03' } },
      { date: '2026-12-23T08:00:00Z', avgRate: { value: '0.05' } },
    ]
    const res = computeApyAverages(samples)
    expect(res.avg7d).toBeCloseTo(0.0275, 6)
    // Latest timestamp is 08:00Z -> cutoff 02:00Z includes 02:00, 04:00, 08:00
    expect(res.avg6h).toBeCloseTo((0.02 + 0.03 + 0.05) / 3, 6)
    expect(computeApyAverages([])).toEqual({ avg6h: null, avg7d: null })
  })

  it('maps Hub assets to EarnVaults leaving managementFee and creationTimestamp null', () => {
    const raw: AaveHubAssetRaw[] = [
      {
        id: 'hub-asset-usdc',
        hub: { name: 'Core', address: '0x17288dfc86205301064577b98B02b81017e6F79C' },
        underlying: {
          address: '0x3600000000000000000000000000000000000000',
          info: { symbol: 'USDC', decimals: 6, icon: 'https://images.aave.com/usdc.png' },
        },
        summary: {
          supplied: { amount: { value: '1000' }, exchange: { value: '1000' } },
          availableLiquidity: { amount: { value: '600' }, exchange: { value: '600' } },
          supplyApy: { value: '0.02' },
          trailingSupplyApy: { value: '0.018' },
        },
        settings: { liquidityFee: { value: '0.2' } },
        collateralExposure: {
          byAsset: [
            {
              asset: { underlying: { address: '0x1', info: { symbol: 'cirBTC', icon: 'https://images.aave.com/btc.png' } } },
              value: { value: '500' },
              share: { value: '0.6' },
            },
          ],
        },
      },
    ]

    const creationTsMap = new Map([['hub-asset-usdc', 1788134400]]) // 2026-08-31 UTC
    const mapped = mapAaveHubAssetsToEarnVaults(raw, 'Arc', undefined, creationTsMap)
    const [vault] = normalizeEarnVaults(mapped)
    expect(vault).toMatchObject({
      id: 'aave:5042:hub-asset-usdc',
      name: 'Core USDC',
      protocol: 'AAVE',
      asset: 'USDC',
      assetDecimals: 6,
      assetPriceUsd: 1,
      totalDeposits: 1000,
      availableLiquidity: 600,
      currentApy: 0.02,
      apy7d: 0.018,
      apy30d: null,
      performanceFee: 0.2,
      managementFee: 0,
      creationTimestamp: 1788134400,
      curatorName: 'Aave DAO',
    })
    expect(vault.collateral).toHaveLength(1)
    expect(vault.collateral[0]).toMatchObject({ asset: 'cirBTC', allocationPct: 0.6, supplyUsd: 500 })
  })

  it('maps Spoke reserves to BorrowMarkets with pooled collateralAssets and empty trustedBy', () => {
    const reserves: AaveReserveRaw[] = [
      {
        id: 'res-btc',
        spoke: { id: 'spoke-main', name: 'Main', displayName: 'Main', address: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d' },
        asset: {
          id: 'ha-btc',
          hub: { id: 'h-core', name: 'Core', address: '0x17288dfc86205301064577b98B02b81017e6F79C' },
          underlying: { address: '0x171A4217b86A807A64eB94757Db6849fb4bDbAA0', info: { symbol: 'cirBTC', decimals: 8 } },
          summary: { supplied: { amount: { value: '100' }, exchange: { value: '5000000' } }, utilizationRate: { value: '0.1' } },
        },
        canBorrow: false,
        canSupply: true,
        canUseAsCollateral: true,
        status: { active: true, paused: false, frozen: false },
        summary: { supplied: { amount: { value: '100' }, exchange: { value: '5000000' } } },
        settings: { collateralFactor: { value: '0.78' } },
      },
      {
        id: 'res-usdc',
        spoke: { id: 'spoke-main', name: 'Main', displayName: 'Main', address: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d' },
        asset: {
          id: 'ha-usdc',
          hub: { id: 'h-core', name: 'Core', address: '0x17288dfc86205301064577b98B02b81017e6F79C' },
          underlying: { address: '0x3600000000000000000000000000000000000000', info: { symbol: 'USDC', decimals: 6 } },
          summary: { availableLiquidity: { amount: { value: '75000' } }, supplied: { amount: { value: '120000' }, exchange: { value: '120000' } }, utilizationRate: { value: '0.45' } },
        },
        canBorrow: true,
        canSupply: true,
        canUseAsCollateral: false,
        status: { active: true, paused: false, frozen: false },
        summary: {
          supplied: { amount: { value: '100000' }, exchange: { value: '100000' } },
          borrowed: { amount: { value: '45000' }, exchange: { value: '45000' } },
          borrowable: { amount: { value: '55000' }, exchange: { value: '55000' } },
          borrowApy: { value: '0.025' },
        },
        settings: { collateralFactor: { value: '0' } },
      },
    ]

    const rates = new Map([
      ['res-usdc', { borrowRate6h: 0.024, borrowRate7d: 0.022, lendRate6h: 0.015, lendRate7d: 0.014 }],
    ])
    const creationTs = new Map([['ha-usdc', 1781222400]])
    const mapped = mapAaveReservesToBorrowMarkets(reserves, rates, 'Arc', creationTs)
    expect(mapped).toHaveLength(1)
    const [market] = normalizeBorrowMarkets(mapped)
    expect(market).toMatchObject({
      marketId: 'aave:5042:res-usdc',
      protocol: 'AAVE',
      spokeName: 'Main',
      lltv: null,
      borrowApy: 0.025,
      utilization: 0.45,
      liquidityAmount: 55000,
      totalBorrowedAmount: 45000,
      totalLiquidityAmount: 75000,
      reserveSupplyAmount: 100000,
      reserveSupplyUsd: 100000,
      borrowRate6h: 0.024,
      borrowRate7d: 0.022,
      lendRate6h: 0.015,
      trustedBy: [],
      creationTimestamp: 1781222400,
    })
    const [withoutCreation] = normalizeBorrowMarkets(mapAaveReservesToBorrowMarkets(reserves, rates, 'Arc'))
    expect(withoutCreation.creationTimestamp).toBeNull()
    expect(market.collateralAssets?.map((c) => c.symbol)).toEqual(['cirBTC'])
    expect(market.collateralAssets?.[0]).toMatchObject({ reserveId: 'res-btc', canSupply: true, collateralFactor: 0.78 })
  })

  it('computes conservative Aave V4 borrow quotes from collateral + existing borrowable', () => {
    // 1 cirBTC ($50k, CF 0.78) => $39,000 max borrow => Safe 2.0x = $19,500 USDC
    expect(
      computeAaveBorrowQuote({
        collateralAmount: 1,
        collateralPriceUsd: 50_000,
        collateralFactor: 0.78,
        loanPriceUsd: 1,
        loanDecimals: 6,
        debtUsd: 0,
        weightedUsd: 0,
        existingBorrowableTokens: 0,
        marketLiquidityTokens: 338_000,
        targetHf: 2.0,
      })
    ).toMatchObject({
      borrowNum: 19_500,
      borrowStr: '19500',
      cappedByLiquidity: false,
      usesExistingOnly: false,
      missingPrice: false,
    })

    // Zero new collateral + zero existing borrowable NEVER falls back to pool liquidity
    expect(
      computeAaveBorrowQuote({
        collateralAmount: 0,
        collateralPriceUsd: 1,
        collateralFactor: 0.92,
        loanPriceUsd: 1,
        loanDecimals: 6,
        debtUsd: 0,
        weightedUsd: 0,
        existingBorrowableTokens: 0,
        marketLiquidityTokens: 338_000,
        targetHf: 1.5,
      })
    ).toMatchObject({ borrowNum: 0, borrowStr: '', usesExistingOnly: false })

    // Existing borrowable only scales by targetHf and respects liquidity cap
    expect(
      computeAaveBorrowQuote({
        collateralAmount: 0,
        collateralPriceUsd: 1,
        collateralFactor: 0.92,
        loanPriceUsd: 1,
        loanDecimals: 6,
        debtUsd: 0,
        weightedUsd: 1_500,
        existingBorrowableTokens: 1_500,
        marketLiquidityTokens: 338_000,
        targetHf: 1.5,
      })
    ).toMatchObject({ borrowNum: 1_000, borrowStr: '1000', usesExistingOnly: true, cappedByLiquidity: false })

    // Caps at market liquidity
    expect(
      computeAaveBorrowQuote({
        collateralAmount: 100,
        collateralPriceUsd: 50_000,
        collateralFactor: 0.78,
        loanPriceUsd: 1,
        loanDecimals: 6,
        debtUsd: 0,
        weightedUsd: 0,
        existingBorrowableTokens: 0,
        marketLiquidityTokens: 100_000,
        targetHf: 1.25,
      })
    ).toMatchObject({ borrowNum: 100_000, borrowStr: '100000', cappedByLiquidity: true })

    // Missing price refuses quote rather than computing bogus zero/NaN
    expect(
      computeAaveBorrowQuote({
        collateralAmount: 1,
        collateralPriceUsd: null,
        collateralFactor: 0.78,
        loanPriceUsd: 1,
        loanDecimals: 6,
        debtUsd: 0,
        weightedUsd: 0,
        existingBorrowableTokens: 0,
        marketLiquidityTokens: 338_000,
        targetHf: 1.5,
      })
    ).toMatchObject({ borrowNum: 0, missingPrice: true })
  })

  it('normalizes Aave V4 ExecutionPlan unions and rejects wrong chainId', () => {
    const baseTx = {
      to: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d',
      from: '0x000000000000000000000000000000000000dEaD',
      data: '0x852a56a5',
      value: '0',
      chainId: 5042,
    }
    const approvalTx = {
      to: '0x3600000000000000000000000000000000000000',
      from: '0x000000000000000000000000000000000000dEaD',
      data: '0x095ea7b3',
      value: '0',
      chainId: 5042,
    }

    expect(normalizeAaveExecutionPlan({ __typename: 'TransactionRequest', ...baseTx })).toEqual({
      kind: 'ready',
      transactions: [baseTx],
    })

    expect(
      normalizeAaveExecutionPlan({
        __typename: 'Erc20ApprovalRequired',
        reason: 'Not enough approval',
        approvals: [{ byTransaction: approvalTx }],
        originalTransaction: baseTx,
      })
    ).toEqual({
      kind: 'approval_required',
      reason: 'Not enough approval',
      transactions: [approvalTx, baseTx],
    })

    expect(
      normalizeAaveExecutionPlan({
        __typename: 'InsufficientBalanceError',
        required: { value: '10' },
        available: { value: '2' },
      })
    ).toMatchObject({ kind: 'insufficient_balance', required: '10', available: '2' })

    expect(() =>
      normalizeAaveExecutionPlan({ __typename: 'TransactionRequest', ...baseTx, chainId: 1 })
    ).toThrow(/chainId 1/)
  })

  it('rejects invalid execution plan inputs before calling Aave API', async () => {
    await expect(
      fetchAaveExecutionPlan({
        chain: 'Arc',
        action: 'supply',
        reserveId: 'bad id with spaces',
        sender: '0x000000000000000000000000000000000000dEaD',
        amount: '1',
      })
    ).rejects.toThrow(/reserveId/)

    await expect(
      fetchAaveExecutionPlan({
        chain: 'Arc',
        action: 'borrow',
        reserveId: 'abc123',
        sender: '0x000000000000000000000000000000000000dEaD',
        amount: '0',
      })
    ).rejects.toThrow(/positive amount/)
  })

  it('preserves null/NaN for missing Aave vault, market, and borrow fields instead of coercing to zero', async () => {
    const now = Date.now()
    const rawVaults: AaveHubAssetRaw[] = [
      {
        id: 'ha-missing',
        hub: { name: 'Core', address: '0x17288dfc86205301064577b98B02b81017e6F79C' },
        underlying: { address: '0x3600000000000000000000000000000000000000', info: { symbol: 'USDC', decimals: 6 } },
        summary: {},
        collateralExposure: {
          byAsset: [
            { asset: { underlying: { address: '0x1', info: { symbol: 'cirBTC' } } }, value: { value: '100' }, share: null },
          ],
        },
      },
    ]
    const [vault] = normalizeEarnVaults(mapAaveHubAssetsToEarnVaults(rawVaults, 'Arc', undefined, undefined, now))
    expect(Number.isNaN(vault.totalDeposits)).toBe(true)
    expect(Number.isNaN(vault.availableLiquidity)).toBe(true)
    expect(Number.isNaN(vault.currentApy)).toBe(true)
    expect(vault.liquidityStatus).toBe('unknown')
    expect(vault.collateral[0].allocationPct).toBeNull()

    const reserves: AaveReserveRaw[] = [
      {
        id: 'res-col-empty-spoke',
        spoke: { id: 'spoke-2', name: 'Alt', address: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d' },
        asset: {
          id: 'ha-btc',
          hub: { id: 'h-core', name: 'Core', address: '0x17288dfc86205301064577b98B02b81017e6F79C' },
          underlying: { address: '0x171A4217b86A807A64eB94757Db6849fb4bDbAA0', info: { symbol: 'cirBTC', decimals: 8 } },
          summary: { supplied: { amount: { value: '10' }, exchange: { value: '800000' } } },
        },
        canBorrow: false,
        canSupply: true,
        canUseAsCollateral: true,
        status: { active: true, paused: false, frozen: false },
        summary: { supplied: { amount: { value: '0' }, exchange: { value: '0' } } },
        settings: { collateralFactor: { value: '0.75' } },
      },
      {
        id: 'res-loan-missing',
        spoke: { id: 'spoke-2', name: 'Alt', address: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d' },
        asset: {
          id: 'ha-usdc',
          hub: { id: 'h-core', name: 'Core', address: '0x17288dfc86205301064577b98B02b81017e6F79C' },
          underlying: { address: '0x3600000000000000000000000000000000000000', info: { symbol: 'USDC', decimals: 6 } },
          summary: { supplied: { amount: { value: '100' }, exchange: { value: '100' } } },
        },
        canBorrow: true,
        canSupply: true,
        canUseAsCollateral: false,
        status: { active: true, paused: false, frozen: false },
        summary: { supplyApy: { value: '0.031' } },
      },
    ]
    const [market] = normalizeBorrowMarkets(mapAaveReservesToBorrowMarkets(reserves, new Map(), 'Arc', undefined, now))
    expect(market.collateralAssets?.[0].priceUsd).toBe(80_000)
    expect(market.lendApy).toBe(0.031)
    expect(Number.isNaN(market.borrowApy)).toBe(true)
    expect(Number.isNaN(market.utilization)).toBe(true)
    expect(Number.isNaN(market.liquidityAmount)).toBe(true)
    expect(Number.isNaN(market.totalBorrowedAmount)).toBe(true)
    expect(market.liquidityFormatted).toBe('')

    vi.stubGlobal('fetch', async () => Response.json({
      data: {
        supplies: [],
        borrows: [{
          id: 'b1',
          reserve: {
            id: 'r1',
            canBorrow: true,
            status: { active: true, paused: false },
            spoke: { name: 'Main', address: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d' },
            asset: { underlying: { address: '0x3600000000000000000000000000000000000000', info: { symbol: 'USDC', decimals: 6 } } },
          },
          debt: { amount: { value: '10' }, exchange: { value: '10' } },
          principal: null,
          interest: null,
        }],
        reserveStates: [],
        positions: [{
          spoke: { address: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d', name: 'Main' },
          healthFactor: { current: '2.5' },
          totalCollateral: { current: { value: '100' } },
          totalDebt: { current: { value: '10' } },
          maxBorrowingPower: { value: '80' },
          remainingBorrowingPower: { value: '70' },
        }],
      },
    }))
    try {
      const pos = await fetchAaveUserPositions('0x' + '1'.repeat(40))
      expect(pos.borrows[0].principal).toBeNull()
      expect(pos.borrows[0].interest).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
