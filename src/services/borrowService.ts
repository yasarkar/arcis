import { currentUsd, readPoolCatalog } from './poolCatalog'
// src/services/borrowService.ts
// Circle App Kit Borrow integration for Arc Mainnet (Morpho credit markets).
// Market discovery, loan listing, and collateral previews route through /api/borrow;
// borrow, repay, addCollateral, and closeLoan sign non-custodially via the connected EVM wallet.

import { isCircleLoanId } from './loanIdentity'
import { AppKit } from '@circle-fin/app-kit'
import { erc20Abi, formatUnits, parseUnits, type Address } from 'viem'
import { createViemAdapter } from './sendService'
import { amountUnits } from './poolAmounts'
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
  hubAddress?: string | null
  collateralAsset: BorrowTokenInfo
  collateralAssets?: BorrowCollateralOption[]
  loanAsset: BorrowTokenInfo
  lltv: number | null
  reserveSupplyAmount?: number | null
  reserveSupplyUsd?: number | null
  canBorrow?: boolean
  borrowApy: number
  lendApy?: number | null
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
  /** Whether Morpho lists the market. Null or absent: the list could not be read completely. */
  listed?: boolean | null
  oracleAddress?: string | null
  creationTimestamp?: number | null
}

export interface PendingLoanNotice {
  loanId: string
  marketId: string
  lastIndexedBlock: string | null
  registeredAt?: string | null
}

export interface BorrowLoan {
  positionKey?: string
  loanId: string
  wallet: string
  chain: string
  marketId: string
  dataStatus: string
  status: 'active' | 'closed'
  collateralSymbol: string
  collateralAmount: string
  collateralNumber: number | null
  borrowedSymbol: string
  borrowedAmount: string
  borrowedNumber: number | null
  netBorrowCost?: string | null
  lastIndexedBlock?: string | null
  loanAssetAddress?: string | null
  collateralAssetAddress?: string | null
  loanPriceUsd?: number | null
  collateralPriceUsd?: number | null
  lltv?: number | null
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
  batchId?: string
  closed?: boolean
  residual?: string
  error?: unknown
  fees?: readonly unknown[]
  net?: string
  fee?: string
  collateral?: { amount: string; symbol: string }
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
    const liquidityFormatted = String(m.liquidity?.amount ?? '')
    const liquidityAmount = toNullableFinite(liquidityFormatted) ?? NaN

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
      hubAddress: typeof m.hubAddress === 'string' ? m.hubAddress : null,
      protocol: String(m.protocol || 'morpho').toUpperCase(),
      chain: String(m.chain || 'Arc'),
      spokeName: typeof m.spokeName === 'string' && m.spokeName.trim() ? m.spokeName.trim() : null,
      spokeAddress: typeof m.spokeAddress === 'string' && m.spokeAddress.trim() ? m.spokeAddress.trim() : null,
      collateralAsset: {
        symbol: collateralSymbol,
        address: String(m.collateralAsset?.address || ''),
        decimals: toNullableFinite(m.collateralAsset?.decimals) ?? -1,
        logoUri: typeof m.collateralAsset?.logoUri === 'string' && m.collateralAsset.logoUri.startsWith('https://')
          ? m.collateralAsset.logoUri
          : null,
        priceUsd: currentUsd(toNullableFinite(m.collateralAsset?.priceUsd), m.collateralAsset?.priceExpiresAt),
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
              priceUsd: currentUsd(toNullableFinite(c.priceUsd), c.priceExpiresAt),
              collateralFactor: toNullableFinite(c.collateralFactor),
            }))
        : undefined,
      loanAsset: {
        symbol: loanSymbol,
        address: String(m.loanAsset?.address || m.liquidity?.tokenAddress || ''),
        decimals: toNullableFinite(m.loanAsset?.decimals) ?? -1,
        logoUri: typeof m.loanAsset?.logoUri === 'string' && m.loanAsset.logoUri.startsWith('https://')
          ? m.loanAsset.logoUri
          : null,
        priceUsd: currentUsd(toNullableFinite(m.loanAsset?.priceUsd), m.loanAsset?.priceExpiresAt),
      },
      lltv: toNullableFinite(m.lltv),
      reserveSupplyAmount: toNullableFinite(m.reserveSupplyAmount),
      reserveSupplyUsd: currentUsd(toNullableFinite(m.reserveSupplyUsd), m.priceExpiresAt),
      canBorrow: m.canBorrow !== false,
      borrowApy: toNullableFinite(m.borrowApy) ?? NaN,
      lendApy: toNullableFinite(m.lendApy),
      utilization: toNullableFinite(m.utilization) ?? NaN,
      liquidityAmount,
      liquidityFormatted,
      totalBorrowedAmount: toNullableFinite(m.borrowAssets?.amount) ?? NaN,
      refreshedAt: m.refreshedAt ? String(m.refreshedAt) : null,
      totalLiquidityAmount: toNullableFinite(m.totalLiquidityAmount),
      reallocatableLiquidityAmount: toNullableFinite(m.reallocatableLiquidityAmount),
      totalCollateralAmount: toNullableFinite(m.totalCollateralAmount),
      totalCollateralUsd: currentUsd(
        toNullableFinite(m.totalCollateralUsd),
        m.collateralAsset?.priceExpiresAt ?? m.priceExpiresAt
      ),
      borrowRate6h: toNullableFinite(m.borrowRate6h),
      borrowRate24h: toNullableFinite(m.borrowRate24h),
      borrowRate7d: toNullableFinite(m.borrowRate7d),
      borrowRate30d: toNullableFinite(m.borrowRate30d),
      lendRate6h: toNullableFinite(m.lendRate6h),
      lendRate24h: toNullableFinite(m.lendRate24h),
      lendRate7d: toNullableFinite(m.lendRate7d),
      lendRate30d: toNullableFinite(m.lendRate30d),
      trustedBy,
      listed: typeof m.listed === 'boolean' ? m.listed : null,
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
    if (!loanId && !l.positionKey) continue

    const pending = l.dataStatus === 'PENDING'
    const collateralAmount = pending ? '' : String(l.collateral?.amount ?? '').trim()
    const borrowedAmount = pending ? '' : String(l.borrowed?.amount ?? '').trim()
    const status = String(l.status || 'active').toLowerCase() === 'closed' ? 'closed' : 'active'

    out.push({
      loanId,
      positionKey: l.positionKey || loanId,
      wallet: String(l.walletAddress || l.wallet || ''),
      chain: String(l.chain || 'Arc'),
      marketId: String(l.marketId || ''),
      dataStatus: String(l.dataStatus || 'READY'),
      status,
      collateralSymbol: String(l.collateral?.token || '—'),
      collateralAmount,
      collateralNumber: toNullableFinite(collateralAmount),
      borrowedSymbol: String(l.borrowed?.token || '—'),
      borrowedAmount,
      borrowedNumber: toNullableFinite(borrowedAmount),
      netBorrowCost: l.netBorrowCost?.amount != null ? String(l.netBorrowCost.amount) : null,
      lastIndexedBlock: l.lastIndexedBlock != null ? String(l.lastIndexedBlock) : null,
      loanAssetAddress: typeof l.loanAssetAddress === 'string' && l.loanAssetAddress ? l.loanAssetAddress : null,
      collateralAssetAddress:
        typeof l.collateralAssetAddress === 'string' && l.collateralAssetAddress ? l.collateralAssetAddress : null,
      loanPriceUsd: currentUsd(toNullableFinite(l.loanPriceUsd), l.loanPriceExpiresAt),
      collateralPriceUsd: currentUsd(toNullableFinite(l.collateralPriceUsd), l.collateralPriceExpiresAt),
      lltv: toNullableFinite(l.lltv),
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

/** Fetches live Arc Mainnet Morpho borrow markets via /api/borrow. */
export async function fetchBorrowMarkets(
  chain: 'Arc' = 'Arc', forceRefresh = false, stage: 'base' | 'details' = 'details', signal?: AbortSignal
) {
  return readPoolCatalog('markets', chain, forceRefresh, stage, normalizeBorrowMarkets, signal)
}

/** Fetches active & closed Borrow loans for a wallet on Arc Mainnet. */
export async function fetchBorrowLoans(
  walletAddress: string,
  chain: 'Arc' = 'Arc'
): Promise<BorrowLoan[] & { partial?: boolean; pendingVerification?: PendingLoanNotice[] }> {
  if (!walletAddress || !/^0x[a-fA-F0-9]{40}$/.test(walletAddress)) return []

  const params = new URLSearchParams({ action: 'loans', chain, wallet: walletAddress })
  const res = await fetch(`/api/borrow?${params.toString()}`, { signal: AbortSignal.timeout(15000), cache: 'no-store' })
  if (!res.ok) throw new Error('Loan data unavailable.')
  const json = await res.json()
  if (!json?.success || !Array.isArray(json.loans)) throw new Error('Invalid loan response.')
  const loans = normalizeBorrowLoans(json.loans)
  // Keep `partial` strictly source-level so one PENDING/PARTIAL row never locks healthy sibling loans.
  const partial = Boolean(json.partial) || !json.sources?.morpho || !json.sources?.circle
  const pendingVerification: PendingLoanNotice[] = Array.isArray(json.pendingVerification)
    ? json.pendingVerification
        .filter((item: unknown): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item: Record<string, unknown>) => ({
          loanId: String(item.loanId ?? ''),
          marketId: String(item.marketId ?? ''),
          lastIndexedBlock: item.lastIndexedBlock != null ? String(item.lastIndexedBlock) : null,
          registeredAt: typeof item.registeredAt === 'string' ? item.registeredAt : null,
        }))
        .filter((item: PendingLoanNotice) => Boolean(item.loanId && item.marketId))
    : []
  return Object.assign(loans, { partial, pendingVerification })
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

export function extractBorrowWriteResult(raw: any, chain: 'Arc'): BorrowWriteResult {
  const txHash = raw.txHash ?? ''
  const borrowed = raw.amountBorrowed
  const collateral = raw.collateralWithdrawn ?? (borrowed ? raw.collateralAdded : undefined)
  const gross = borrowed ? amountUnits(borrowed.amount, borrowed.decimals) : null
  const fees = Array.isArray(raw.fees) && borrowed ? raw.fees.map((f: any) =>
    f.amount?.tokenAddress?.toLowerCase() === borrowed.tokenAddress?.toLowerCase()
      ? amountUnits(f.amount.amount, borrowed.decimals) : null) : null
  const fee: bigint | null = fees?.every((value: bigint | null) => value !== null)
    ? fees.reduce((sum: bigint, value: bigint) => sum + value, 0n) : null
  return {
    txHash, explorerUrl: txHash ? getExplorerTxUrl(chain, txHash, 'mainnet') : '',
    loanId: raw.loanId, batchId: raw.batchId, status: raw.status, error: raw.error, fees: raw.fees,
    closed: raw.closed,
    collateral: collateral ? { amount: collateral.amount, symbol: collateral.token } : undefined,
    fee: fee != null ? formatUnits(fee, borrowed.decimals) : undefined,
    net: fee != null && gross != null && fee <= gross ? formatUnits(gross - fee, borrowed.decimals) : undefined,
    residual: raw.position ? [raw.position.borrowed, raw.position.collateral]
      .map(a => a.amount + ' ' + a.token).join(' debt, ') + ' collateral' : undefined,
    amount: raw.amountBorrowed?.amount ?? raw.amountRepaid?.amount ?? raw.collateralAdded?.amount ?? '',
  }
}

export function isConfirmedBorrow(result: BorrowWriteResult, closing: boolean) {
  return result.status === 'confirmed' && /^0x[0-9a-f]{64}$/i.test(result.txHash) &&
    /^\d+(?:\.\d+)?$/.test(result.amount) && (!closing || result.closed === true)
}

export async function checkBatch(provider: any, id: string) {
  const result = await provider.request({ method: 'wallet_getCallsStatus', params: [id] })
  if (Number(result.chainId) !== 5042) return 'pending'
  if (result.status === 200 && result.receipts?.length &&
      result.receipts.every((r: any) => Number(r.status) === 1)) return 'confirmed'
  if (result.status === 400 || result.status === 500) return 'failed'
  return 'pending'
}

export function currentReview<T>(review: { key: string; until: number; data: T } | null, key: string) {
  return review?.key === key && review.until > Date.now() ? review : null
}

export async function reviewBorrow(walletAddress: string, market: BorrowMarket, borrowAmount: string,
  collateralLimit: string, targetHf: number) {
  const quote = await getBrowserKit().borrow.getBorrowQuote({
    walletAddress, marketId: market.marketId, chain: 'Arc', borrowAmount, slippageBps: 0,
  })
  const gross = quote.loanAssetAmount
  const col = quote.collateralAmount
  const units = (value: string) => {
    const raw = amountUnits(value, market.loanAsset.decimals)
    if (raw === null) throw new Error('Unexpected borrow precision.')
    return raw
  }
  if (gross.tokenAddress.toLowerCase() !== market.loanAsset.address.toLowerCase() ||
      col.tokenAddress.toLowerCase() !== market.collateralAsset.address.toLowerCase() ||
      gross.decimals !== market.loanAsset.decimals || col.decimals !== market.collateralAsset.decimals ||
      quote.chain !== 'Arc' || gross.token.toLowerCase() !== market.loanAsset.symbol.toLowerCase() ||
      col.token.toLowerCase() !== market.collateralAsset.symbol.toLowerCase() ||
      units(gross.amount) !== units(borrowAmount) ||
      quote.fees.some(f => f.amount.tokenAddress.toLowerCase() !== gross.tokenAddress.toLowerCase())) throw new Error('Unexpected quote asset or amount.')
  const fee = quote.fees.reduce((sum, f) => sum + units(f.amount.amount), 0n)
  const net = units(gross.amount) - fee
  const allowed = net > 0n && Number.isFinite(quote.resultingHealthFactor) &&
    Number(quote.resultingHealthFactor) >= targetHf &&
    (amountUnits(col.amount, market.collateralAsset.decimals) ?? -1n) > 0n &&
    (amountUnits(col.amount, market.collateralAsset.decimals) ?? 0n) <= (amountUnits(collateralLimit, market.collateralAsset.decimals) ?? 0n)
  return {
    allowed, collateral: col.amount, gross: gross.amount, health: quote.resultingHealthFactor,
    fee: formatUnits(fee, market.loanAsset.decimals), net: formatUnits(net, market.loanAsset.decimals),
    ltv: quote.resultingLtv, liquidation: quote.liquidationPrice,
  }
}

/** Opens a new Morpho loan or borrows more against an existing loan on Arc Mainnet. */
export async function executeBorrow(params: {
  provider: unknown
  marketId?: string
  loanId?: string
  borrowAmount: string
  slippageBps?: number
  idempotencyKey?: string
  chain?: 'Arc'
}): Promise<BorrowWriteResult> {
  const { provider, marketId, loanId, borrowAmount, slippageBps = 0, idempotencyKey, chain = 'Arc' } = params
  if (loanId !== undefined && !isCircleLoanId(loanId)) throw new Error('Circle loan ID unavailable.')
  if (!provider) throw new Error('Connect an EVM browser wallet to borrow on Arc Mainnet.')
  if (!borrowAmount.trim() || Number.parseFloat(borrowAmount) <= 0) {
    throw new Error('Borrow amount must be greater than zero.')
  }

  const adapter = await createViemAdapter(provider)
  const kit = getBrowserKit()
  const keyField = idempotencyKey ? { idempotencyKey } : {}
  const res = loanId
    ? await kit.borrow.borrow({
        from: { adapter, chain: chain as any },
        loanId,
        borrowAmount: borrowAmount.trim(),
        slippageBps,
        ...keyField,
      })
    : await kit.borrow.borrow({
        from: { adapter, chain: chain as any },
        marketId: marketId!,
        borrowAmount: borrowAmount.trim(),
        slippageBps,
        ...keyField,
      })

  return extractBorrowWriteResult(res, chain)
}

/** Repays debt on an active Morpho loan on Arc Mainnet. */
export async function executeRepay(params: {
  provider: unknown
  loanId: string
  repayAmount: string
  chain?: 'Arc'
}): Promise<BorrowWriteResult> {
  const { provider, loanId, repayAmount, chain = 'Arc' } = params
  if (!isCircleLoanId(loanId)) throw new Error('Circle loan ID unavailable.')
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
  return extractBorrowWriteResult(res, chain)
}

/** Supplies additional collateral to an active Morpho loan on Arc Mainnet. */
export async function executeAddCollateral(params: {
  provider: unknown
  loanId: string
  collateralAmount: string
  chain?: 'Arc'
}): Promise<BorrowWriteResult> {
  const { provider, loanId, collateralAmount, chain = 'Arc' } = params
  if (!isCircleLoanId(loanId)) throw new Error('Circle loan ID unavailable.')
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
  return extractBorrowWriteResult(res, chain)
}

/** Atomically repays all remaining debt and withdraws all collateral on an active Morpho loan. */
export async function closeQuoteLimit(loanId: string, market: BorrowMarket) {
  const quote = await getBrowserKit().borrow.getCloseLoanQuote({ loanId, chain: 'Arc' })
  const limit = quote.bundledRepayment
  if (limit.tokenAddress.toLowerCase() !== market.loanAsset.address.toLowerCase() ||
      limit.decimals !== market.loanAsset.decimals || !amountUnits(limit.amount, limit.decimals)) {
    throw new Error('Unexpected close quote.')
  }
  return limit.amount
}

export async function executeCloseLoan(params: {
  provider: unknown
  loanId: string
  chain?: 'Arc'
}): Promise<BorrowWriteResult> {
  const { provider, loanId, chain = 'Arc' } = params
  if (!isCircleLoanId(loanId)) throw new Error('Circle loan ID unavailable.')
  if (!provider) throw new Error('Connect an EVM browser wallet to close this loan.')

  const adapter = await createViemAdapter(provider)
  const kit = getBrowserKit()
  const res = await kit.borrow.closeLoan({
    from: { adapter, chain: chain as any },
    loanId,
  })
  return extractBorrowWriteResult(res, chain)
}
