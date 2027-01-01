import { currentUsd, readPoolCatalog } from './poolCatalog'
// src/services/earnService.ts
// Circle App Kit Earn integration for Arc Mainnet (Morpho & Veda institutional vaults).
// Read discovery runs via /api/earn (network-specific server-side Circle API key + cache);
// deposit/withdraw/claim run strictly non-custodially via the user's connected browser wallet.

import { AppKit } from '@circle-fin/app-kit'
import { formatUnits, type Address } from 'viem'
import { amountUnits } from './poolAmounts'
import { createViemAdapter } from './sendService'
import { getResilientPublicClient, resilientMulticall } from './rpc'
import { getExplorerTxUrl } from '../config/networks/networkRegistry'
import { isHiddenEarnVault } from '../config/earnVaultBlacklist'

export type EarnProtocol = 'MORPHO' | 'VEDA' | 'AAVE' | string

export interface EarnVaultCollateral {
  asset: string
  assetAddress: string
  lltv: number
  supplyUsd: number
  allocationPct: number | null
  allocatedAmount?: number | null
  logoUri?: string | null
}

export interface EarnVault {
  id?: string
  vaultAddress: `0x${string}`
  chain: string
  name: string
  protocol: EarnProtocol
  asset: 'USDC' | 'EURC' | string
  assetAddress: string
  assetDecimals: number
  assetLogoUri?: string | null
  assetPriceUsd?: number | null
  aaveReserveId?: string | null
  canSupply?: boolean
  canWithdraw?: boolean
  spokeName?: string | null
  spokeAddress?: string | null
  currentApy: number
  nativeApy?: number | null
  rewardShare?: number | null
  apySource?: string | null
  totalDepositsExact?: string
  liquidityExact?: string
  apy7d: number | null
  apy30d: number | null
  totalDeposits: number
  availableLiquidity: number
  liquidityStatus: string
  performanceFee: number | null
  managementFee: number | null
  curatorName: string
  curatorImage: string | null
  curatorVerified: boolean
  circleGuarded: boolean
  circleSentinel: boolean
  warnings: string[]
  collateral: EarnVaultCollateral[]
  status: string
  asOf: string | null
  creationTimestamp: number | null
  idleAssets: number | null
  idleAllocationPct: number | null
}

export interface EarnVaultPosition {
  vaultAddress: `0x${string}`
  sharesRaw: bigint
  sharesFormatted: string
  assetsFormatted: string
  assetsNumber: number | null
  accruedRewards: Array<{ symbol: string; amount: string }>
}

export interface EarnActionResult {
  txHash: string
  explorerUrl: string
  vaultAddress: string
  amount: string
}

export interface MorphoPositionPerformance {
  vaultAddress: string
  netEarningsAssets: string | null
  returnOnCapital: number | null
  accountingMethod: string | null
  lastIndexedBlock: string | null
  fetchedAt?: number
  stale?: boolean
}

/** Fetches realized + unrealized net earnings from Morpho Core REST via /api/earn. */
export async function fetchMorphoPositionPerformances(
  walletAddress: string,
  vaultAddresses: readonly string[],
  forceRefresh = false
): Promise<Record<string, MorphoPositionPerformance | null>> {
  const validWallet = walletAddress.trim().toLowerCase()
  const uniqueVaults = Array.from(
    new Set(
      vaultAddresses
        .map((addr) => addr.trim().toLowerCase())
        .filter((addr) => /^0x[a-f0-9]{40}$/.test(addr))
    )
  )

  if (!/^0x[a-f0-9]{40}$/.test(validWallet) || uniqueVaults.length === 0) {
    return {}
  }

  const performances: Record<string, MorphoPositionPerformance | null> = {}
  for (let start = 0; start < uniqueVaults.length; start += 20) {
    const batch = uniqueVaults.slice(start, start + 20)
    const params = new URLSearchParams({
      action: 'morpho-performance', chain: 'Arc', wallet: validWallet, vaults: batch.join(','),
    })
    if (forceRefresh) params.set('refresh', 'true')
    try {
      const res = await fetch('/api/earn?' + params, { signal: AbortSignal.timeout(10000), cache: 'no-store' })
      if (!res.ok) throw new Error('Morpho performance unavailable.')
      const json = await res.json()
      if (!json?.success || !json.performances) throw new Error('Incomplete Morpho performance.')
      for (const address of batch) performances[address] = json.performances[address] ?? null
    } catch {
      for (const address of batch) performances[address] = null
    }
  }
  return performances
}

const ERC4626_READ_ABI = [
  {
    name: 'balanceOf',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    name: 'convertToAssets',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'shares', type: 'uint256' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
] as const

let browserKit: AppKit | null = null

function getBrowserKit(): AppKit {
  if (!browserKit) {
    browserKit = new AppKit()
  }
  return browserKit
}

function toFiniteNumber(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number.parseFloat(String(val ?? ''))
  return Number.isFinite(n) ? n : fallback
}

function toNullableFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null
  const n = typeof val === 'number' ? val : Number.parseFloat(String(val))
  return Number.isFinite(n) ? n : null
}

/** Normalizes raw App Kit exploreVaults payloads into clean, UI-ready EarnVault records. */
export function normalizeEarnVaults(rawList: unknown[]): EarnVault[] {
  const out: EarnVault[] = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const v = item as Record<string, any>
    const addr = String(v.vaultAddress || v.address || '').trim()
    if (!/^0x[a-fA-F0-9]{40}$/.test(addr)) continue

    const name = String(v.name || 'Unnamed Vault').trim()
    const totalDeposits = toFiniteNumber(v.totalDeposits ?? v.liquidityProfile?.totalDeposits, NaN)
    const assetPriceUsd = currentUsd(toNullableFiniteNumber(v.assetPriceUsd), v.priceExpiresAt)
    if (isHiddenEarnVault(addr, name, totalDeposits, assetPriceUsd)) continue

    const asset = String(v.asset || 'USDC').toUpperCase()
    const currentApy = toFiniteNumber(v.apyProfile?.current ?? v.currentApy, NaN)
    const apy7d = toNullableFiniteNumber(v.apyProfile?.d7)
    const apy30d = toNullableFiniteNumber(v.apyProfile?.d30)
    const availableLiquidity = toFiniteNumber(v.liquidityProfile?.available ?? v.liquidity, NaN)
    const liquidityStatus = String(v.liquidityProfile?.status || v.status || 'active')

    const collateral: EarnVaultCollateral[] = Array.isArray(v.collateral)
      ? v.collateral
          .filter((c: any) => c && typeof c === 'object')
          .map((c: any) => ({
            asset: String(c.asset || 'Unknown'),
            assetAddress: String(c.assetAddress || ''),
            lltv: toFiniteNumber(c.lltv, 0),
            supplyUsd: toFiniteNumber(c.supplyUsd, 0),
            allocationPct: toNullableFiniteNumber(c.allocationPct),
            allocatedAmount: toNullableFiniteNumber(c.allocatedAmount),
            logoUri: typeof c.logoUri === 'string' && c.logoUri.startsWith('https://') ? c.logoUri : null,
          }))
      : []

    const warnings: string[] = [
      ...(Array.isArray(v.riskSignals?.warnings) ? v.riskSignals.warnings : []),
      ...(Array.isArray(v.riskSignals?.earnKitWarnings) ? v.riskSignals.earnKitWarnings : []),
    ].map(w => {
      if (typeof w === 'string') return w
      return [w?.level, w?.type, w?.description ?? w?.message].filter(Boolean).join(' · ')
    }).filter(Boolean)

    out.push({
      ...(typeof v.id === 'string' && v.id.trim() ? { id: v.id.trim() } : {}),
      vaultAddress: addr as `0x${string}`,
      chain: String(v.chain || 'Arc'),
      name,
      protocol: String(v.protocol || 'MORPHO').toUpperCase(),
      asset,
      assetAddress: String(v.assetAddress || ''),
      assetDecimals:
        typeof v.assetDecimals === 'number' && Number.isInteger(v.assetDecimals) && v.assetDecimals >= 0
          ? v.assetDecimals
          : ['USDC', 'EURC'].includes(asset) ? 6 : -1,
      assetLogoUri:
        typeof v.assetLogoUri === 'string' && v.assetLogoUri.startsWith('https://') ? v.assetLogoUri : null,
      assetPriceUsd,
      aaveReserveId: typeof v.aaveReserveId === 'string' && v.aaveReserveId.trim() ? v.aaveReserveId.trim() : null,
      spokeName: typeof v.spokeName === 'string' && v.spokeName.trim() ? v.spokeName.trim() : null,
      spokeAddress: typeof v.spokeAddress === 'string' && v.spokeAddress.trim() ? v.spokeAddress.trim() : null,
      currentApy,
      nativeApy: toNullableFiniteNumber(v.apyProfile?.native ?? v.nativeApy),
      rewardShare: toNullableFiniteNumber(v.apyProfile?.rewardShare),
      apySource: v.apyProfile?.source ?? null,
      totalDepositsExact: String(v.totalDeposits ?? v.liquidityProfile?.totalDeposits ?? ''),
      liquidityExact: String(v.liquidityProfile?.available ?? v.liquidity ?? ''),
      apy7d,
      apy30d,
      totalDeposits,
      availableLiquidity,
      liquidityStatus,
      performanceFee: toNullableFiniteNumber(v.fee?.performance ?? v.vaultFee),
      managementFee: toNullableFiniteNumber(v.fee?.management),
      curatorName: String(
        v.curatorDisplayName ||
          v.manager?.name ||
          (String(v.protocol).toUpperCase() === 'VEDA' ? 'Veda Curator' : 'Morpho Curator')
      ),
      curatorImage:
        typeof v.curatorImage === 'string' && v.curatorImage.startsWith('https://') ? v.curatorImage : null,
      curatorVerified: Boolean(v.curatorVerified),
      circleGuarded: Boolean(v.circleGuarded),
      circleSentinel: Boolean(v.riskSignals?.circleSentinel ?? v.circleGuarded),
      warnings,
      collateral,
      status: String(v.status || 'active'),
      asOf: v.apyProfile?.asOf ?? v.asOf ?? null,
      creationTimestamp: (() => {
        const ts = toNullableFiniteNumber(v.creationTimestamp)
        return ts !== null && ts > 0 ? Math.floor(ts) : null
      })(),
      idleAssets: toNullableFiniteNumber(v.idleAssets),
      idleAllocationPct: toNullableFiniteNumber(v.idleAllocationPct),
    })
  }
  return out
}

/** Fetches live Arc Mainnet Earn vaults through /api/earn. */
export async function fetchEarnVaults(
  chain: 'Arc' = 'Arc', forceRefresh = false, stage: 'base' | 'details' = 'details', signal?: AbortSignal
) {
  return readPoolCatalog('vaults', chain, forceRefresh, stage, normalizeEarnVaults, signal)
}

/**
 * Reads the user's positions across all Arc Mainnet Earn vaults in at most two batched
 * Multicall3 requests (balanceOf + convertToAssets) with zero wallet prompts.
 */
export async function fetchEarnPositionsOnchain(
  walletAddress: string,
  vaults: readonly EarnVault[],
  provider?: unknown
): Promise<Record<string, EarnVaultPosition> & { failedVaults?: string[] }> {
  const result: Record<string, EarnVaultPosition> = {}
  const shareVaults = vaults.filter((v) => v.protocol.toUpperCase() !== 'AAVE')
  if (!walletAddress || !/^0x[a-fA-F0-9]{40}$/.test(walletAddress) || shareVaults.length === 0) {
    return result
  }

  const client = getResilientPublicClient('Arc')
  const owner = walletAddress as Address

  const shareCalls = shareVaults.map((vault) => ({
    address: vault.vaultAddress as Address,
    abi: ERC4626_READ_ABI,
    functionName: 'balanceOf' as const,
    args: [owner] as const,
  }))

  const shareResults = await resilientMulticall<bigint>(client, shareCalls, { allowFailure: true })

  const failedVaults = shareVaults.filter((_, i) =>
    shareResults[i]?.status !== 'success' || typeof shareResults[i].result !== 'bigint'
  ).map(vault => vault.vaultAddress.toLowerCase())
  const nonZeroIndices: number[] = []
  const nonZeroShares: bigint[] = []

  shareResults.forEach((entry, idx) => {
    if (entry.status === 'success' && typeof entry.result === 'bigint' && entry.result > 0n) {
      nonZeroIndices.push(idx)
      nonZeroShares.push(entry.result)
    }
  })

  if (nonZeroIndices.length === 0) return Object.assign(result, { failedVaults })

  const convertible = nonZeroIndices.filter(idx => shareVaults[idx].protocol.toUpperCase() === 'MORPHO')
  const assetCalls = convertible.map((vaultIdx) => ({
    address: shareVaults[vaultIdx].vaultAddress as Address,
    abi: ERC4626_READ_ABI,
    functionName: 'convertToAssets' as const,
    args: [nonZeroShares[nonZeroIndices.indexOf(vaultIdx)]] as const,
  }))

  const assetResults = !assetCalls.length ? [] : await resilientMulticall<bigint>(client, assetCalls, { allowFailure: true })

  await Promise.all(nonZeroIndices.map(async (vaultIdx, i) => {
    const vault = shareVaults[vaultIdx]
    const sharesRaw = nonZeroShares[i]
    const assetRes = assetResults[convertible.indexOf(vaultIdx)]
    const converted = vault.assetDecimals >= 0 && assetRes?.status === 'success' && typeof assetRes.result === 'bigint'
      ? formatUnits(assetRes.result, vault.assetDecimals) : null
    const detail = converted === null && provider
      ? await fetchDetailedEarnPosition(provider, vault.vaultAddress, 'Arc', walletAddress) : null
    const assetsFormatted = converted ?? detail?.assetsFormatted ?? ''
    const assetsNumber = assetsFormatted ? Number(assetsFormatted) : null

    if (assetsNumber === null) failedVaults.push(vault.vaultAddress.toLowerCase())
    result[vault.vaultAddress.toLowerCase()] = {
      vaultAddress: vault.vaultAddress,
      sharesRaw,
      sharesFormatted: detail?.sharesFormatted ?? sharesRaw.toString() + ' raw units',
      assetsFormatted,
      assetsNumber,
      accruedRewards: detail?.accruedRewards ?? [],
    }
  }))

  return Object.assign(result, { failedVaults })
}

/** Fetches SDK-level position details (including accrued rewards) for a single vault via connected wallet adapter. */
export async function fetchDetailedEarnPosition(
  provider: unknown,
  vaultAddress: `0x${string}`,
  chain: 'Arc' = 'Arc',
  wallet?: string
): Promise<EarnVaultPosition | null> {
  if (!provider) return null
  try {
    const adapter = await createViemAdapter(provider, 'earn')
    const kit = getBrowserKit()
    const matches = async () => !wallet || (await (provider as any).request({ method: 'eth_accounts' }))?.[0]?.toLowerCase() === wallet.toLowerCase()
    if (!(await matches())) return null
    const pos = await kit.earn.getPosition({
      from: { adapter, chain: chain as any },
      vaultAddress,
    })
    if (!(await matches())) return null
    if (!/^\d+(\.\d+)?$/.test(pos.currentBalance) || !Number.isFinite(Number(pos.currentBalance))) return null
    const assetsFormatted = pos.currentBalance
    const sharesFormatted = String(pos.shares || '0')
    const accruedRewards = Array.isArray(pos.accruedRewards)
      ? pos.accruedRewards
          .map((r: any) => ({
            symbol: String(r.symbol || r.token || 'REWARD'),
            amount: String(r.amount || '0'),
          }))
          .filter((r) => Number.parseFloat(r.amount) > 0)
      : []

    return {
      vaultAddress,
      sharesRaw: 0n,
      sharesFormatted,
      assetsFormatted,
      assetsNumber: Number.parseFloat(assetsFormatted) || 0,
      accruedRewards,
    }
  } catch {
    return null
  }
}

/** Executes a non-custodial Earn deposit on Arc Mainnet via the user's connected EVM wallet. */
export async function executeEarnDeposit(params: {
  provider: unknown
  vaultAddress: `0x${string}`
  amount: string
  decimals?: number
  assetAddress?: string
  assetSymbol?: string
  chain?: 'Arc'
}): Promise<EarnActionResult> {
  const { provider, vaultAddress, amount, chain = 'Arc' } = params
  if (!provider) throw new Error('Connect an EVM browser wallet (MetaMask / Rabby / Coinbase) to deposit on Arc Mainnet.')
  if (!(amountUnits(amount.trim(), params.decimals ?? 6) ?? 0n)) {
    throw new Error('Deposit amount must be positive and fit the asset precision.')
  }

  const adapter = await createViemAdapter(provider, 'earn')
  const kit = getBrowserKit()
  const outcome = await kit.earn.deposit({
    from: { adapter, chain: chain as any },
    vaultAddress,
    amount: amount.trim(),
  })

  const txHash = 'txHash' in outcome ? String(outcome.txHash || '') : ''
  const explorerUrl =
    ('explorerUrl' in outcome && outcome.explorerUrl) ||
    (txHash ? getExplorerTxUrl(chain, txHash, 'mainnet') : '')

  return {
    txHash,
    explorerUrl,
    vaultAddress,
    amount: outcome.amount,
  }
}

/** Executes a non-custodial Earn withdrawal on Arc Mainnet via the user's connected EVM wallet. */
export async function executeEarnWithdraw(params: {
  provider: unknown
  vaultAddress: `0x${string}`
  amount: string
  decimals?: number
  assetAddress?: string
  assetSymbol?: string
  chain?: 'Arc'
}): Promise<EarnActionResult> {
  const { provider, vaultAddress, amount, chain = 'Arc' } = params
  if (!provider) throw new Error('Connect an EVM browser wallet to withdraw from Arc Mainnet vaults.')
  if (!(amountUnits(amount.trim(), params.decimals ?? 6) ?? 0n)) {
    throw new Error('Withdrawal amount must be positive and fit the asset precision.')
  }

  const adapter = await createViemAdapter(provider, 'earn')
  const kit = getBrowserKit()
  if (params.assetAddress && params.assetSymbol) {
    const quote = await kit.earn.getWithdrawalQuote({ from: { adapter, chain }, vaultAddress, amount })
    const max = quote.maxWithdrawable
    if ((max.address && max.address.toLowerCase() !== params.assetAddress.toLowerCase()) ||
        max.symbol.toLowerCase() !== params.assetSymbol.toLowerCase() ||
        (amountUnits(max.amount, params.decimals ?? 6) ?? 0n) < (amountUnits(amount, params.decimals ?? 6) ?? 0n)) {
      throw new Error('Withdrawal quote changed. Refresh the available amount.')
    }
  }
  const outcome = await kit.earn.withdraw({
    from: { adapter, chain: chain as any },
    vaultAddress,
    amount: amount.trim(),
  })

  const txHash = String(outcome?.txHash || '')
  const explorerUrl =
    outcome?.explorerUrl || (txHash ? getExplorerTxUrl(chain, txHash, 'mainnet') : '')

  return {
    txHash,
    explorerUrl,
    vaultAddress,
    amount: outcome.amount,
  }
}

/** Claims accrued rewards for an Earn vault on Arc Mainnet via the user's connected EVM wallet. */
const activeClaims = new Set<string>()

export async function executeEarnClaimRewards(params: {
  provider: unknown
  vaultAddress: `0x${string}`
  chain?: 'Arc'
}) {
  const { provider, vaultAddress, chain = 'Arc' } = params
  if (!provider) throw new Error('Connect an EVM browser wallet to claim Earn rewards.')

  const adapter = await createViemAdapter(provider, 'earn')
  const kit = getBrowserKit()
  const key = vaultAddress.toLowerCase()
  if (activeClaims.has(key)) throw new Error('Claim already in progress.')
  activeClaims.add(key)
  try {
    const outcome = await kit.earn.claimRewards({ from: { adapter, chain }, vaultAddress })
    if (outcome.status === 'claimed' && (!/^0x[0-9a-f]{64}$/i.test(outcome.txHash) || !outcome.rewards.length)) {
      throw new Error('Missing claim receipt. Check your wallet before retrying.')
    }
    return outcome
  } finally {
    activeClaims.delete(key)
  }
}
