// src/services/borrowService.ts
// Circle App Kit Borrow integration for Arc Mainnet (Morpho credit markets).
// Market discovery, loan listing, and collateral previews route through /api/borrow;
// borrow, repay, addCollateral, and closeLoan sign non-custodially via the connected EVM wallet.

import { AppKit } from '@circle-fin/app-kit'
import { erc20Abi, formatUnits, type Address } from 'viem'
import { createViemAdapter } from './sendService'
import { getResilientPublicClient } from './rpc'
import { getExplorerTxUrl } from '../config/networks/networkRegistry'

export interface BorrowTokenInfo {
  symbol: string
  address: string
  decimals: number
  logoUri?: string | null
  priceUsd?: number | null
}

export interface BorrowTrustedCurator {
  name: string
  imageUrl: string | null
  verified: boolean
  vaultCount: number
  allocatedAmount: number | null
}

export interface BorrowCollateralOption extends BorrowTokenInfo {
  reserveId?: string | null
  canSupply?: boolean
  collateralFactor?: number | null
}

export interface BorrowMarket {
  marketId: string
  aaveReserveId?: string | null
  protocol: string
  chain: string
  spokeName?: string | null
  spokeAddress?: string | null
  collateralAsset: BorrowTokenInfo
  collateralAssets?: BorrowCollateralOption[]
  loanAsset: BorrowTokenInfo
  lltv: number
  borrowApy: number
  utilization: number
  liquidityAmount: number
  liquidityFormatted: string
  totalBorrowedAmount: number
  refreshedAt: string | null
  totalLiquidityAmount?: number | null
  reallocatableLiquidityAmount?: number | null
  totalCollateralAmount?: number | null
  totalCollateralUsd?: number | null
  borrowRate6h?: number | null
  borrowRate24h?: number | null
  borrowRate7d?: number | null
  borrowRate30d?: number | null
  lendRate6h?: number | null
  lendRate24h?: number | null
  lendRate7d?: number | null
  lendRate30d?: number | null
  trustedBy?: BorrowTrustedCurator[]
  oracleAddress?: string | null
  creationTimestamp?: number | null
}

export interface BorrowLoan {
  loanId: string
  wallet: string
  chain: string
  marketId: string
  dataStatus: string
  status: 'active' | 'closed'
  collateralSymbol: string
  collateralAmount: string
  collateralNumber: number
  borrowedSymbol: string
  borrowedAmount: string
  borrowedNumber: number
  accruedInterestAmount: string | null
  borrowApy: number | null
  ltv: number | null
  healthFactor: number | null
  healthFactorBand: string | null
  liquidationPrice: string | null
  liquidationPriceSymbol: string | null
}

export interface BorrowCollateralPreview {
  requiredCollateralAmount: string
  requiredCollateralSymbol: string
  resultingHealthFactor: number | null
  liquidationPrice: string | null
}

export interface BorrowMaxQuote {
  maxBorrowAmount: string
  maxBorrowNumber: number
  maxBorrowSymbol: string
  resultingHealthFactor: number | null
  liquidationPrice: number | null
}

export interface BorrowWriteResult {
  txHash: string
  explorerUrl: string
  loanId?: string
  amount: string
  status: string
}

export type HealthFactorTier = 'safe' | 'caution' | 'danger' | 'neutral'

export function classifyHealthFactor(hf: number | null | undefined): HealthFactorTier {
  if (hf === null || hf === undefined || !Number.isFinite(hf)) return 'neutral'
  if (hf >= 1.5) return 'safe'
  if (hf >= 1.15) return 'caution'
  return 'danger'
}

let browserKit: AppKit | null = null

function getBrowserKit(): AppKit {
  if (!browserKit) {
    browserKit = new AppKit()
  }
  return browserKit
}

function toFinite(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''))
  return Number.isFinite(n) ? n : fallback
}

function toNullableFinite(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : Number.parseFloat(String(value))
  return Number.isFinite(n) ? n : null
}

/** Normalizes raw App Kit exploreMarkets payloads into clean BorrowMarket records. */
export function normalizeBorrowMarkets(rawList: unknown[]): BorrowMarket[] {
  const out: BorrowMarket[] = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const m = item as Record<string, any>
    const marketId = String(m.marketId || '').trim()
    if (!marketId) continue

    const loanSymbol = String(m.loanAsset?.symbol || m.liquidity?.token || 'USDC')
    const collateralSymbol = String(m.collateralAsset?.symbol || 'COLLATERAL')
    const liquidityFormatted = String(m.liquidity?.amount ?? '0')
    const liquidityAmount = toFinite(liquidityFormatted, 0)

    const trustedBy: BorrowTrustedCurator[] = Array.isArray(m.trustedBy)
      ? m.trustedBy
          .filter((c: any) => c && typeof c === 'object' && typeof c.name === 'string' && c.name.trim())
          .map((c: any) => ({
            name: String(c.name).trim(),
            imageUrl: typeof c.imageUrl === 'string' && c.imageUrl.startsWith('https://') ? c.imageUrl : null,
            verified: Boolean(c.verified),
            vaultCount: toFinite(c.vaultCount, 1),
            allocatedAmount: toNullableFinite(c.allocatedAmount),
          }))
      : []

    out.push({
      marketId,
      aaveReserveId: typeof m.aaveReserveId === 'string' && m.aaveReserveId.trim() ? m.aaveReserveId.trim() : null,
      protocol: String(m.protocol || 'morpho').toUpperCase(),
      chain: String(m.chain || 'Arc'),
      spokeName: typeof m.spokeName === 'string' && m.spokeName.trim() ? m.spokeName.trim() : null,
      spokeAddress: typeof m.spokeAddress === 'string' && m.spokeAddress.trim() ? m.spokeAddress.trim() : null,
      collateralAsset: {
        symbol: collateralSymbol,
        address: String(m.collateralAsset?.address || ''),
        decimals: toFinite(m.collateralAsset?.decimals, 18),
        logoUri: typeof m.collateralAsset?.logoUri === 'string' && m.collateralAsset.logoUri.startsWith('https://')
          ? m.collateralAsset.logoUri
          : null,
        priceUsd: toNullableFinite(m.collateralAsset?.priceUsd),
      },
      collateralAssets: Array.isArray(m.collateralAssets)
        ? m.collateralAssets
            .filter((c: any) => c && typeof c === 'object' && typeof c.symbol === 'string' && c.symbol.trim())
            .map((c: any) => ({
              reserveId: typeof c.reserveId === 'string' && c.reserveId.trim() ? c.reserveId.trim() : null,
              canSupply: typeof c.canSupply === 'boolean' ? c.canSupply : true,
              symbol: String(c.symbol).trim(),
              address: String(c.address || ''),
              decimals: toFinite(c.decimals, 18),
              logoUri: typeof c.logoUri === 'string' && c.logoUri.startsWith('https://') ? c.logoUri : null,
              priceUsd: toNullableFinite(c.priceUsd),
              collateralFactor: toNullableFinite(c.collateralFactor),
            }))
        : undefined,
      loanAsset: {
        symbol: loanSymbol,
        address: String(m.loanAsset?.address || m.liquidity?.tokenAddress || ''),
        decimals: toFinite(m.loanAsset?.decimals, 6),
        logoUri: typeof m.loanAsset?.logoUri === 'string' && m.loanAsset.logoUri.startsWith('https://')
          ? m.loanAsset.logoUri
          : null,
        priceUsd: toNullableFinite(m.loanAsset?.priceUsd),
      },
      lltv: toFinite(m.lltv, 0),
      borrowApy: toFinite(m.borrowApy, 0),
      utilization: toFinite(m.utilization, 0),
      liquidityAmount,
      liquidityFormatted,
      totalBorrowedAmount: toFinite(m.borrowAssets?.amount, 0),
      refreshedAt: m.refreshedAt ? String(m.refreshedAt) : null,
      totalLiquidityAmount: toNullableFinite(m.totalLiquidityAmount),
      reallocatableLiquidityAmount: toNullableFinite(m.reallocatableLiquidityAmount),
      totalCollateralAmount: toNullableFinite(m.totalCollateralAmount),
      totalCollateralUsd: toNullableFinite(m.totalCollateralUsd),
      borrowRate6h: toNullableFinite(m.borrowRate6h),
      borrowRate24h: toNullableFinite(m.borrowRate24h),
      borrowRate7d: toNullableFinite(m.borrowRate7d),
      borrowRate30d: toNullableFinite(m.borrowRate30d),
      lendRate6h: toNullableFinite(m.lendRate6h),
      lendRate24h: toNullableFinite(m.lendRate24h),
      lendRate7d: toNullableFinite(m.lendRate7d),
      lendRate30d: toNullableFinite(m.lendRate30d),
      trustedBy,
      oracleAddress: typeof m.oracleAddress === 'string' && m.oracleAddress.trim() ? m.oracleAddress.trim() : null,
      creationTimestamp: (() => {
        const ts = toNullableFinite(m.creationTimestamp)
        return ts !== null && ts > 0 ? Math.floor(ts) : null
      })(),
    })
  }
  return out
}

/** Normalizes raw App Kit getLoans payloads into UI-ready BorrowLoan records. */
export function normalizeBorrowLoans(rawList: unknown[]): BorrowLoan[] {
  const out: BorrowLoan[] = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const l = item as Record<string, any>
    const loanId = String(l.loanId || '').trim()
    if (!loanId) continue

    const collateralAmount = String(l.collateral?.amount ?? '0')
    const borrowedAmount = String(l.borrowed?.amount ?? '0')
    const status = String(l.status || 'active').toLowerCase() === 'closed' ? 'closed' : 'active'

    out.push({
      loanId,
      wallet: String(l.wallet || ''),
      chain: String(l.chain || 'Arc'),
      marketId: String(l.marketId || ''),
      dataStatus: String(l.dataStatus || 'READY'),
      status,
      collateralSymbol: String(l.collateral?.token || 'COLLATERAL'),
      collateralAmount,
      collateralNumber: toFinite(collateralAmount, 0),
      borrowedSymbol: String(l.borrowed?.token || 'USDC'),
      borrowedAmount,
      borrowedNumber: toFinite(borrowedAmount, 0),
      accruedInterestAmount:
        l.accruedInterest?.amount !== undefined &&
        l.accruedInterest?.amount !== null &&
        String(l.accruedInterest.amount).trim() !== ''
          ? String(l.accruedInterest.amount).trim()
          : null,
      borrowApy: toNullableFinite(l.borrowApy),
      ltv: toNullableFinite(l.ltv),
      healthFactor: toNullableFinite(l.healthFactor),
      healthFactorBand: l.healthFactorBand ? String(l.healthFactorBand) : null,
      liquidationPrice: l.liquidationPrice?.amount ? String(l.liquidationPrice.amount) : null,
      liquidationPriceSymbol: l.liquidationPrice?.token ? String(l.liquidationPrice.token) : null,
    })
  }
  return out
}

/** Fetches live Arc Mainnet Morpho borrow markets via /api/borrow (with direct AppKit fallback). */
export async function fetchBorrowMarkets(chain: 'Arc' = 'Arc', forceRefresh = false): Promise<BorrowMarket[]> {
  try {
    const params = new URLSearchParams({ action: 'markets', chain })
    if (forceRefresh) params.set('refresh', 'true')
    const res = await fetch(`/api/borrow?${params.toString()}`, {
      signal: AbortSignal.timeout(10_000),
      ...(forceRefresh ? { cache: 'no-store' } : {}),
    })
    if (res.ok) {
      const json = await res.json()
      if (json?.success && Array.isArray(json.markets)) {
        return normalizeBorrowMarkets(json.markets)
      }
    }
  } catch {
    // Fall back to direct browser SDK call.
  }

  const kit = getBrowserKit()
  const res = await kit.borrow.exploreMarkets({ chain: chain as any })
  return normalizeBorrowMarkets(Array.isArray(res?.markets) ? res.markets : [])
}

/** Fetches active & closed Borrow loans for a wallet on Arc Mainnet. */
export async function fetchBorrowLoans(walletAddress: string, chain: 'Arc' = 'Arc'): Promise<BorrowLoan[]> {
  if (!walletAddress || !/^0x[a-fA-F0-9]{40}$/.test(walletAddress)) return []

  try {
    const params = new URLSearchParams({ action: 'loans', chain, wallet: walletAddress })
    const res = await fetch(`/api/borrow?${params.toString()}`, { signal: AbortSignal.timeout(10_000) })
    if (res.ok) {
      const json = await res.json()
      if (json?.success && Array.isArray(json.loans)) {
        return normalizeBorrowLoans(json.loans)
      }
    }
  } catch {
    // Fall back to direct browser SDK call.
  }

  const kit = getBrowserKit()
  const res = await kit.borrow.getLoans({ walletAddress, chain: chain as any })
  return normalizeBorrowLoans(Array.isArray((res as any)?.loans) ? (res as any).loans : [])
}

/** Previews required collateral & liquidation price for a target health factor. */
export async function previewRequiredCollateral(params: {
  marketId: string
  borrowAmount: string
  targetHealthFactor: number
  chain?: 'Arc'
}): Promise<BorrowCollateralPreview | null> {
  const { marketId, borrowAmount, targetHealthFactor, chain = 'Arc' } = params
  if (!marketId || !borrowAmount || Number.parseFloat(borrowAmount) <= 0 || targetHealthFactor <= 1) {
    return null
  }

  const parseQuote = (q: any): BorrowCollateralPreview | null => {
    if (!q?.requiredCollateral) return null
    return {
      requiredCollateralAmount: String(q.requiredCollateral.amount ?? '0'),
      requiredCollateralSymbol: String(q.requiredCollateral.token ?? ''),
      resultingHealthFactor: toNullableFinite(q.resultingHealthFactor),
      liquidationPrice: q.liquidationPrice?.amount ? String(q.liquidationPrice.amount) : null,
    }
  }

  try {
    const qs = new URLSearchParams({
      action: 'required-collateral',
      chain,
      marketId,
      borrowAmount,
      targetHealthFactor: String(targetHealthFactor),
    })
    const res = await fetch(`/api/borrow?${qs.toString()}`, { signal: AbortSignal.timeout(8_000) })
    if (res.ok) {
      const json = await res.json()
      if (json?.success && json.quote) return parseQuote(json.quote)
    }
  } catch {
    // Fall back to direct SDK preview.
  }

  try {
    const kit = getBrowserKit()
    const quote = await kit.borrow.getRequiredCollateral({
      chain: chain as any,
      marketId,
      borrowAmount,
      targetHealthFactor,
    })
    return parseQuote(quote)
  } catch {
    return null
  }
}

/** Previews maximum borrowable amount & liquidation price for a given collateral amount on Arc Mainnet. */
export async function previewMaxBorrow(params: {
  marketId: string
  collateralAmount: string
  chain?: 'Arc'
}): Promise<BorrowMaxQuote | null> {
  const { marketId, collateralAmount, chain = 'Arc' } = params
  if (!marketId || !collateralAmount || Number.parseFloat(collateralAmount) <= 0) {
    return null
  }

  const parseQuote = (q: any): BorrowMaxQuote | null => {
    if (!q?.maxBorrowAmount) return null
    const maxBorrowAmount = String(q.maxBorrowAmount.amount ?? '0')
    const maxBorrowNumber = toFinite(maxBorrowAmount, 0)
    if (maxBorrowNumber <= 0) return null
    return {
      maxBorrowAmount,
      maxBorrowNumber,
      maxBorrowSymbol: String(q.maxBorrowAmount.token ?? ''),
      resultingHealthFactor: toNullableFinite(q.resultingHealthFactor),
      liquidationPrice: toNullableFinite(q.liquidationPrice?.amount),
    }
  }

  try {
    const qs = new URLSearchParams({
      action: 'max-borrow',
      chain,
      marketId,
      collateralAmount,
    })
    const res = await fetch(`/api/borrow?${qs.toString()}`, { signal: AbortSignal.timeout(8_000) })
    if (res.ok) {
      const json = await res.json()
      if (json?.success && json.quote) return parseQuote(json.quote)
    }
  } catch {
    // Fall back to direct SDK preview.
  }

  try {
    const kit = getBrowserKit()
    const quote = await kit.borrow.getMaxBorrow({
      chain: chain as any,
      marketId,
      collateralAmount,
    })
    return parseQuote(quote)
  } catch {
    return null
  }
}

/** Reads the connected wallet's on-chain ERC-20 balance for any Arc Mainnet collateral token. */
export async function fetchArcTokenBalance(
  walletAddress: string,
  tokenAddress: string,
  decimals: number
): Promise<number | null> {
  if (
    !walletAddress ||
    !/^0x[a-fA-F0-9]{40}$/.test(walletAddress) ||
    !tokenAddress ||
    !/^0x[a-fA-F0-9]{40}$/.test(tokenAddress)
  ) {
    return null
  }
  try {
    const client = getResilientPublicClient('Arc')
    const raw = await client.readContract({
      address: tokenAddress as Address,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [walletAddress as Address],
    })
    const parsed = Number.parseFloat(formatUnits(raw, decimals))
    return Number.isFinite(parsed) ? parsed : null
  } catch {
    return null
  }
}

function extractBorrowWriteResult(raw: any, fallbackAmount: string, chain: 'Arc'): BorrowWriteResult {
  const txHash = String(raw?.txHash || raw?.transactionHash || '')
  const explorerUrl = raw?.explorerUrl || (txHash ? getExplorerTxUrl(chain, txHash, 'mainnet') : '')
  return {
    txHash,
    explorerUrl,
    loanId: raw?.loanId ? String(raw.loanId) : undefined,
    amount: String(
      raw?.amountBorrowed?.amount ||
        raw?.amountRepaid?.amount ||
        raw?.collateralAdded?.amount ||
        fallbackAmount
    ),
    status: String(raw?.status || 'confirmed'),
  }
}

/** Opens a new Morpho loan or borrows more against an existing loan on Arc Mainnet. */
export async function executeBorrow(params: {
  provider: unknown
  marketId?: string
  loanId?: string
  borrowAmount: string
  slippageBps?: number
  chain?: 'Arc'
}): Promise<BorrowWriteResult> {
  const { provider, marketId, loanId, borrowAmount, slippageBps = 300, chain = 'Arc' } = params
  if (!provider) throw new Error('Connect an EVM browser wallet to borrow on Arc Mainnet.')
  if (!borrowAmount.trim() || Number.parseFloat(borrowAmount) <= 0) {
    throw new Error('Borrow amount must be greater than zero.')
  }

  const adapter = await createViemAdapter(provider)
  const kit = getBrowserKit()
  const res = loanId
    ? await kit.borrow.borrow({
        from: { adapter, chain: chain as any },
        loanId,
        borrowAmount: borrowAmount.trim(),
        slippageBps,
      })
    : await kit.borrow.borrow({
        from: { adapter, chain: chain as any },
        marketId: marketId!,
        borrowAmount: borrowAmount.trim(),
        slippageBps,
      })

  return extractBorrowWriteResult(res, borrowAmount.trim(), chain)
}

/** Repays debt on an active Morpho loan on Arc Mainnet. */
export async function executeRepay(params: {
  provider: unknown
  loanId: string
  repayAmount: string
  chain?: 'Arc'
}): Promise<BorrowWriteResult> {
  const { provider, loanId, repayAmount, chain = 'Arc' } = params
  if (!provider) throw new Error('Connect an EVM browser wallet to repay your loan.')
  if (!repayAmount.trim() || Number.parseFloat(repayAmount) <= 0) {
    throw new Error('Repayment amount must be greater than zero.')
  }

  const adapter = await createViemAdapter(provider)
  const kit = getBrowserKit()
  const res = await kit.borrow.repay({
    from: { adapter, chain: chain as any },
    loanId,
    repayAmount: repayAmount.trim(),
  })
  return extractBorrowWriteResult(res, repayAmount.trim(), chain)
}

/** Supplies additional collateral to an active Morpho loan on Arc Mainnet. */
export async function executeAddCollateral(params: {
  provider: unknown
  loanId: string
  collateralAmount: string
  chain?: 'Arc'
}): Promise<BorrowWriteResult> {
  const { provider, loanId, collateralAmount, chain = 'Arc' } = params
  if (!provider) throw new Error('Connect an EVM browser wallet to add collateral.')
  if (!collateralAmount.trim() || Number.parseFloat(collateralAmount) <= 0) {
    throw new Error('Collateral amount must be greater than zero.')
  }

  const adapter = await createViemAdapter(provider)
  const kit = getBrowserKit()
  const res = await kit.borrow.addCollateral({
    from: { adapter, chain: chain as any },
    loanId,
    collateralAmount: collateralAmount.trim(),
  })
  return extractBorrowWriteResult(res, collateralAmount.trim(), chain)
}

/** Atomically repays all remaining debt and withdraws all collateral on an active Morpho loan. */
export async function executeCloseLoan(params: {
  provider: unknown
  loanId: string
  chain?: 'Arc'
}): Promise<BorrowWriteResult> {
  const { provider, loanId, chain = 'Arc' } = params
  if (!provider) throw new Error('Connect an EVM browser wallet to close this loan.')

  const adapter = await createViemAdapter(provider)
  const kit = getBrowserKit()
  const res = await kit.borrow.closeLoan({
    from: { adapter, chain: chain as any },
    loanId,
  })
  return extractBorrowWriteResult(res, '0', chain)
}
