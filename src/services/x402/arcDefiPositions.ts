// src/services/x402/arcDefiPositions.ts
// Shared on-chain Arc DeFi position reader used by both `arc-portfolio-risk-exposure`
// (Full Portfolio & DeFi Health Auditor) and `arc-vault-yield-tax-report` (Yield & Position Statement).
//
// Reads:
//   1. ERC-4626 USDC Yield Vault (`balanceOf`, `previewRedeem`, `pendingYield`)
//   2. All 6 deployed Arc V4 AMM pools (`balanceOf`, `pendingFees`, and when held: `totalLp`, `reserveA`, `reserveB`)
//
// Never invents a value: failed reads stay null and unpriced nonzero assets withhold USD totals.

import { formatUnits, type Address } from 'viem'
import {
  ARCIS_POOLS,
  POOL_CONTRACTS,
  STABLE_SWAP_ABI,
  VAULT_SHARE_DECIMALS,
  YIELD_VAULT_ABI,
  type PoolConfig,
} from '../../config/poolsConfig.js'
import { getArcPublicClient, resilientReadContract } from '../rpc/index.js'
import { normalizeTokenSymbol } from '../tokenPriceService.js'

const STABLE_SYMBOLS = new Set(['USDC', 'EURC'])

export interface ArcVaultPositionSummary {
  vaultAddress: string
  shares: string | null
  shareDecimals: number
  currentValueUsdc: number | null
  pendingYieldUsdc: number | null
  hasPosition: boolean
  readOk: boolean
}

export interface ArcLpPosition {
  poolId: string
  poolName: string
  contractAddress: string
  lpShares: string
  poolSharePct: number | null
  tokenA: string
  tokenB: string
  amountA: number | null
  amountB: number | null
  valueUsd: number | null
  pendingFeeA: number
  pendingFeeB: number
  pendingFeesUsd: number | null
  impermanentLossRisk: string
  isVolatile: boolean
}

export interface ArcDefiPositionsResult {
  vault: ArcVaultPositionSummary
  lpPositions: ArcLpPosition[]
  totalVaultUsd: number | null
  totalLpUsd: number | null
  totalPendingLpFeesUsd: number | null
  totalDefiUsd: number | null
  /** Underlying asset amounts across vault + active LP positions, for accurate portfolio composition. */
  underlyingAssets: Array<{ symbol: string; amount: number; valueUsd: number | null; stablecoin: boolean }>
  measuredReads: number
  expectedReads: number
  unavailable: string[]
  allReadsOk: boolean
}

const round6 = (value: number): number => Number(value.toFixed(6))
const roundTokenAmount = (value: number, decimals: number): number => {
  if (value === 0) return 0
  if (decimals >= 8 && Math.abs(value) < 0.001) return Number(value.toFixed(8))
  return round6(value)
}

function priceOf(prices: Record<string, number>, symbol: string): number | null {
  const candidates = [prices[symbol], prices[symbol.toUpperCase()], prices[normalizeTokenSymbol(symbol)]]
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0) {
      return candidate
    }
  }
  return null
}

function parsePendingFeesTuple(raw: unknown): [bigint, bigint] | null {
  if (Array.isArray(raw) && raw.length >= 2 && typeof raw[0] === 'bigint' && typeof raw[1] === 'bigint') {
    return [raw[0], raw[1]]
  }
  return null
}

interface LpReadOutcome {
  ok: boolean
  position: ArcLpPosition | null
  rawAmountA: number | null
  rawAmountB: number | null
  unavailableLabels: string[]
}

async function readSingleLpPosition(
  client: ReturnType<typeof getArcPublicClient>,
  pool: PoolConfig,
  address: Address,
  prices: Record<string, number>
): Promise<LpReadOutcome> {
  const addr = pool.contractAddress as Address
  const tokenA = pool.tokens[0]
  const tokenB = pool.tokens[1]

  const [lpRaw, pendingRaw] = await Promise.all([
    resilientReadContract(client, {
      address: addr,
      abi: STABLE_SWAP_ABI,
      functionName: 'balanceOf',
      args: [address],
    }).catch(() => null),
    resilientReadContract(client, {
      address: addr,
      abi: STABLE_SWAP_ABI,
      functionName: 'pendingFees',
      args: [address],
    }).catch(() => null),
  ])

  if (lpRaw === null) {
    return { ok: false, position: null, rawAmountA: null, rawAmountB: null, unavailableLabels: [`${pool.name} LP balance`] }
  }

  const lpUnits = lpRaw as bigint
  const parsedFees = parsePendingFeesTuple(pendingRaw)
  const pendingFeesReadOk = parsedFees !== null
  const unavailableLabels: string[] = []
  if (!pendingFeesReadOk) {
    unavailableLabels.push(`${pool.name} pending fees`)
  }

  const [feeARaw, feeBRaw] = parsedFees ?? [0n, 0n]
  const rawPendingFeeA = Number(formatUnits(feeARaw, tokenA.decimals))
  const rawPendingFeeB = Number(formatUnits(feeBRaw, tokenB.decimals))
  const pendingFeeA = roundTokenAmount(rawPendingFeeA, tokenA.decimals)
  const pendingFeeB = roundTokenAmount(rawPendingFeeB, tokenB.decimals)
  const hasPendingFees = feeARaw > 0n || feeBRaw > 0n

  if (lpUnits === 0n && !hasPendingFees) {
    return {
      ok: pendingFeesReadOk,
      position: null,
      rawAmountA: 0,
      rawAmountB: 0,
      unavailableLabels,
    }
  }

  const priceA = priceOf(prices, tokenA.symbol)
  const priceB = priceOf(prices, tokenB.symbol)

  const feeAUsd = !pendingFeesReadOk ? null : rawPendingFeeA === 0 ? 0 : priceA !== null ? rawPendingFeeA * priceA : null
  const feeBUsd = !pendingFeesReadOk ? null : rawPendingFeeB === 0 ? 0 : priceB !== null ? rawPendingFeeB * priceB : null
  const pendingFeesUsd = feeAUsd !== null && feeBUsd !== null ? round6(feeAUsd + feeBUsd) : null

  let rawAmountA: number | null = 0
  let rawAmountB: number | null = 0
  let amountA: number | null = 0
  let amountB: number | null = 0
  let poolSharePct: number | null = 0
  let valueUsd: number | null = 0
  let reservesReadOk = true

  if (lpUnits > 0n) {
    const [totalLpRaw, rARaw, rBRaw] = await Promise.all([
      resilientReadContract(client, { address: addr, abi: STABLE_SWAP_ABI, functionName: 'totalLp' }).catch(() => null),
      resilientReadContract(client, { address: addr, abi: STABLE_SWAP_ABI, functionName: 'reserveA' }).catch(() => null),
      resilientReadContract(client, { address: addr, abi: STABLE_SWAP_ABI, functionName: 'reserveB' }).catch(() => null),
    ])

    if (totalLpRaw === null || rARaw === null || rBRaw === null || (totalLpRaw as bigint) === 0n) {
      reservesReadOk = false
      rawAmountA = null
      rawAmountB = null
      amountA = null
      amountB = null
      poolSharePct = null
      valueUsd = null
      unavailableLabels.push(`${pool.name} LP reserves`)
    } else {
      const totalLp = totalLpRaw as bigint
      const rA = rARaw as bigint
      const rB = rBRaw as bigint
      const userUnitsA = (rA * lpUnits) / totalLp
      const userUnitsB = (rB * lpUnits) / totalLp
      rawAmountA = Number(formatUnits(userUnitsA, tokenA.decimals))
      rawAmountB = Number(formatUnits(userUnitsB, tokenB.decimals))
      amountA = roundTokenAmount(rawAmountA, tokenA.decimals)
      amountB = roundTokenAmount(rawAmountB, tokenB.decimals)
      poolSharePct = Number((lpUnits * 100_000_000n + totalLp / 2n) / totalLp) / 1_000_000

      const valA = rawAmountA === 0 ? 0 : priceA !== null ? rawAmountA * priceA : null
      const valB = rawAmountB === 0 ? 0 : priceB !== null ? rawAmountB * priceB : null
      if (rawAmountA > 0 && priceA === null) unavailableLabels.push(`${tokenA.symbol} USD price`)
      if (rawAmountB > 0 && priceB === null) unavailableLabels.push(`${tokenB.symbol} USD price`)
      valueUsd = valA !== null && valB !== null ? round6(valA + valB) : null
    }
  }

  return {
    ok: pendingFeesReadOk && reservesReadOk,
    rawAmountA,
    rawAmountB,
    unavailableLabels,
    position: {
      poolId: pool.id,
      poolName: pool.name,
      contractAddress: pool.contractAddress,
      lpShares: formatUnits(lpUnits, 18),
      poolSharePct,
      tokenA: tokenA.symbol,
      tokenB: tokenB.symbol,
      amountA,
      amountB,
      valueUsd,
      pendingFeeA,
      pendingFeeB,
      pendingFeesUsd,
      impermanentLossRisk: pool.impermanentLossRisk || 'Medium',
      isVolatile: pool.riskLevel !== 'Safe',
    },
  }
}

export async function readArcDefiPositions(
  address: Address,
  prices: Record<string, number>
): Promise<ArcDefiPositionsResult> {
  const client = getArcPublicClient()
  const vaultAddress = String(POOL_CONTRACTS.YIELD_VAULT)
  const livePools = ARCIS_POOLS.filter((p) => p.isLpPool && p.isLiveOnChain)
  const expectedReads = 1 + livePools.length
  const unavailable: string[] = []

  // 1. Vault balance + 2. All 6 LP pool balances in parallel
  const [vaultSharesRaw, poolResults] = await Promise.all([
    resilientReadContract(client, {
      address: vaultAddress as Address,
      abi: YIELD_VAULT_ABI,
      functionName: 'balanceOf',
      args: [address],
    }).catch(() => null),
    Promise.all(livePools.map((pool) => readSingleLpPosition(client, pool, address, prices))),
  ])

  let vault: ArcVaultPositionSummary
  let vaultReadOk = false

  if (vaultSharesRaw === null) {
    unavailable.push('USDC Yield Vault balance')
    vault = {
      vaultAddress,
      shares: null,
      shareDecimals: VAULT_SHARE_DECIMALS,
      currentValueUsdc: null,
      pendingYieldUsdc: null,
      hasPosition: false,
      readOk: false,
    }
  } else {
    vaultReadOk = true
    const sharesUnits = vaultSharesRaw as bigint
    if (sharesUnits === 0n) {
      vault = {
        vaultAddress,
        shares: '0',
        shareDecimals: VAULT_SHARE_DECIMALS,
        currentValueUsdc: 0,
        pendingYieldUsdc: 0,
        hasPosition: false,
        readOk: true,
      }
    } else {
      const [redeemRaw, pendingRaw, assetsRaw, supplyRaw] = await Promise.all([
        resilientReadContract(client, {
          address: vaultAddress as Address,
          abi: YIELD_VAULT_ABI,
          functionName: 'previewRedeem',
          args: [sharesUnits],
        }).catch(() => null),
        resilientReadContract(client, {
          address: vaultAddress as Address,
          abi: YIELD_VAULT_ABI,
          functionName: 'pendingYield',
          args: [address],
        }).catch(() => null),
        resilientReadContract(client, {
          address: vaultAddress as Address,
          abi: YIELD_VAULT_ABI,
          functionName: 'totalAssets',
        }).catch(() => null),
        resilientReadContract(client, {
          address: vaultAddress as Address,
          abi: YIELD_VAULT_ABI,
          functionName: 'totalSupply',
        }).catch(() => null),
      ])

      let currentValueUsdc: number | null = null
      if (redeemRaw !== null) {
        currentValueUsdc = round6(Number(formatUnits(redeemRaw as bigint, 6)))
      } else if (assetsRaw !== null && supplyRaw !== null && (supplyRaw as bigint) > 0n) {
        currentValueUsdc = round6(
          Number(formatUnits(((assetsRaw as bigint) * sharesUnits) / (supplyRaw as bigint), 6))
        )
      }

      const pendingYieldUsdc =
        pendingRaw !== null ? round6(Number(formatUnits(pendingRaw as bigint, 6))) : null

      if (currentValueUsdc === null) {
        vaultReadOk = false
        unavailable.push('USDC Yield Vault redemption value')
      }
      if (pendingRaw === null) {
        vaultReadOk = false
        unavailable.push('USDC Yield Vault pending yield')
      }

      vault = {
        vaultAddress,
        shares: formatUnits(sharesUnits, VAULT_SHARE_DECIMALS),
        shareDecimals: VAULT_SHARE_DECIMALS,
        currentValueUsdc,
        pendingYieldUsdc,
        hasPosition: true,
        readOk: vaultReadOk,
      }
    }
  }

  const lpPositions: ArcLpPosition[] = []
  const lpRawAmounts = new Map<string, { rawA: number | null; rawB: number | null }>()
  let lpReadsOk = 0
  for (const res of poolResults) {
    if (res.ok) {
      lpReadsOk += 1
    }
    if (res.position) {
      lpPositions.push(res.position)
      lpRawAmounts.set(res.position.poolId, { rawA: res.rawAmountA, rawB: res.rawAmountB })
    }
    for (const label of res.unavailableLabels) {
      if (!unavailable.includes(label)) unavailable.push(label)
    }
  }

  // Sort active LP positions by USD value descending
  lpPositions.sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1))

  const measuredReads = (vaultReadOk ? 1 : 0) + lpReadsOk
  const allReadsOk = vaultReadOk && lpReadsOk === livePools.length

  const usdcPrice = priceOf(prices, 'USDC')
  const totalVaultUsd =
    vault.currentValueUsdc === null
      ? null
      : vault.currentValueUsdc === 0
        ? 0
        : usdcPrice !== null
          ? round6(vault.currentValueUsdc * usdcPrice)
          : null
  if (vault.currentValueUsdc !== null && vault.currentValueUsdc > 0 && usdcPrice === null) {
    if (!unavailable.includes('USDC USD price')) unavailable.push('USDC USD price')
  }

  const allLpValued = lpPositions.every((p) => p.valueUsd !== null)
  const totalLpUsd = allLpValued
    ? round6(lpPositions.reduce((sum, p) => sum + (p.valueUsd ?? 0), 0))
    : null

  const allFeesValued = lpPositions.every((p) => p.pendingFeesUsd !== null)
  const totalPendingLpFeesUsd = allFeesValued
    ? round6(lpPositions.reduce((sum, p) => sum + (p.pendingFeesUsd ?? 0), 0))
    : null

  const totalDefiUsd =
    totalVaultUsd !== null && totalLpUsd !== null ? round6(totalVaultUsd + totalLpUsd) : null

  // Aggregate unrounded underlying token amounts across Vault + LP pools so portfolio composition stays exact
  const underlyingMap = new Map<string, number>()
  if (vault.currentValueUsdc !== null && vault.currentValueUsdc > 0) {
    underlyingMap.set('USDC', (underlyingMap.get('USDC') ?? 0) + vault.currentValueUsdc)
  }
  for (const lp of lpPositions) {
    const raw = lpRawAmounts.get(lp.poolId)
    const amtA = raw?.rawA ?? lp.amountA
    const amtB = raw?.rawB ?? lp.amountB
    if (amtA !== null && amtA > 0) {
      underlyingMap.set(lp.tokenA, (underlyingMap.get(lp.tokenA) ?? 0) + amtA)
    }
    if (amtB !== null && amtB > 0) {
      underlyingMap.set(lp.tokenB, (underlyingMap.get(lp.tokenB) ?? 0) + amtB)
    }
  }

  const underlyingAssets = Array.from(underlyingMap.entries()).map(([symbol, amount]) => {
    const p = priceOf(prices, symbol)
    return {
      symbol,
      amount,
      valueUsd: p !== null ? round6(amount * p) : null,
      stablecoin: STABLE_SYMBOLS.has(symbol.toUpperCase()),
    }
  })

  return {
    vault,
    lpPositions,
    totalVaultUsd,
    totalLpUsd,
    totalPendingLpFeesUsd,
    totalDefiUsd,
    underlyingAssets,
    measuredReads,
    expectedReads,
    unavailable,
    allReadsOk,
  }
}
