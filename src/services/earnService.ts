// src/services/earnService.ts
// Circle App Kit Earn integration for Arc Mainnet (Morpho & Veda institutional vaults).
// Read discovery runs via /api/earn (network-specific server-side Circle API key + cache);
// deposit/withdraw/claim run strictly non-custodially via the user's connected browser wallet.

import { AppKit } from '@circle-fin/app-kit'
import { formatUnits, type Address } from 'viem'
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
  allocationPct: number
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
  spokeName?: string | null
  spokeAddress?: string | null
  currentApy: number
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
  assetsNumber: number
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
  ).slice(0, 20)

  if (!/^0x[a-f0-9]{40}$/.test(validWallet) || uniqueVaults.length === 0) {
    return {}
  }

  const params = new URLSearchParams({
    action: 'morpho-performance',
    chain: 'Arc',
    wallet: validWallet,
    vaults: uniqueVaults.join(','),
  })
  if (forceRefresh) params.set('refresh', 'true')

  const res = await fetch(`/api/earn?${params.toString()}`, {
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  })
  if (!res.ok) return {}
  const json = await res.json()
  return json?.success && json?.performances && typeof json.performances === 'object'
    ? (json.performances as Record<string, MorphoPositionPerformance | null>)
    : {}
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
    const totalDeposits = toFiniteNumber(v.totalDeposits ?? v.liquidityProfile?.totalDeposits, 0)
    if (isHiddenEarnVault(addr, name, totalDeposits)) continue

    const asset = String(v.asset || 'USDC').toUpperCase()
    const currentApy = toFiniteNumber(v.apyProfile?.current ?? v.currentApy, 0)
    const apy7d = toNullableFiniteNumber(v.apyProfile?.d7)
    const apy30d = toNullableFiniteNumber(v.apyProfile?.d30)
    const availableLiquidity = toFiniteNumber(v.liquidityProfile?.available ?? v.liquidity, 0)
    const liquidityStatus = String(v.liquidityProfile?.status || v.status || 'active')

    const collateral: EarnVaultCollateral[] = Array.isArray(v.collateral)
      ? v.collateral
          .filter((c: any) => c && typeof c === 'object')
          .map((c: any) => ({
            asset: String(c.asset || 'Unknown'),
            assetAddress: String(c.assetAddress || ''),
            lltv: toFiniteNumber(c.lltv, 0),
            supplyUsd: toFiniteNumber(c.supplyUsd, 0),
            allocationPct: toFiniteNumber(c.allocationPct, 0),
            allocatedAmount: toNullableFiniteNumber(c.allocatedAmount),
            logoUri: typeof c.logoUri === 'string' && c.logoUri.startsWith('https://') ? c.logoUri : null,
          }))
      : []

    const warnings: string[] = [
      ...(Array.isArray(v.riskSignals?.warnings) ? v.riskSignals.warnings : []),
      ...(Array.isArray(v.riskSignals?.earnKitWarnings) ? v.riskSignals.earnKitWarnings : []),
    ].map((w) => String(w))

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
          : 6, // USDC and EURC on Arc both use 6 ERC-20 decimals
      assetLogoUri:
        typeof v.assetLogoUri === 'string' && v.assetLogoUri.startsWith('https://') ? v.assetLogoUri : null,
      assetPriceUsd: toNullableFiniteNumber(v.assetPriceUsd),
      aaveReserveId: typeof v.aaveReserveId === 'string' && v.aaveReserveId.trim() ? v.aaveReserveId.trim() : null,
      spokeName: typeof v.spokeName === 'string' && v.spokeName.trim() ? v.spokeName.trim() : null,
      spokeAddress: typeof v.spokeAddress === 'string' && v.spokeAddress.trim() ? v.spokeAddress.trim() : null,
      currentApy,
      apy7d,
      apy30d,
      totalDeposits,
      availableLiquidity,
      liquidityStatus,
      performanceFee: toNullableFiniteNumber(v.fee?.performance ?? v.vaultFee),
      managementFee: toNullableFiniteNumber(v.fee?.management),
      curatorName: String(
        v.manager?.name ||
          v.curatorDisplayName ||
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
      asOf: v.asOf ? String(v.asOf) : null,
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

/** Fetches live Arc Mainnet Earn vaults through /api/earn (with direct AppKit fallback). */
export async function fetchEarnVaults(chain: 'Arc' = 'Arc', forceRefresh = false): Promise<EarnVault[]> {
  try {
    const params = new URLSearchParams({ chain, sortBy: 'tvl' })
    if (forceRefresh) params.set('refresh', 'true')
    const res = await fetch(`/api/earn?${params.toString()}`, {
      signal: AbortSignal.timeout(10_000),
      ...(forceRefresh ? { cache: 'no-store' } : {}),
    })
    if (res.ok) {
      const json = await res.json()
      if (json?.success && Array.isArray(json.vaults)) {
        return normalizeEarnVaults(json.vaults)
      }
    }
  } catch {
    // Fall through to direct browser SDK call (works without API key under shared rate limits).
  }

  const kit = getBrowserKit()
  const result = await kit.earn.exploreVaults({ chain: chain as any, sortBy: 'tvl' })
  return normalizeEarnVaults(Array.isArray(result?.vaults) ? result.vaults : [])
}

/**
 * Reads the user's positions across all Arc Mainnet Earn vaults in at most two batched
 * Multicall3 requests (balanceOf + convertToAssets) with zero wallet prompts.
 */
export async function fetchEarnPositionsOnchain(
  walletAddress: string,
  vaults: readonly EarnVault[]
): Promise<Record<string, EarnVaultPosition>> {
  const result: Record<string, EarnVaultPosition> = {}
  const erc4626Vaults = vaults.filter((v) => v.protocol.toUpperCase() !== 'AAVE')
  if (!walletAddress || !/^0x[a-fA-F0-9]{40}$/.test(walletAddress) || erc4626Vaults.length === 0) {
    return result
  }

  const client = getResilientPublicClient('Arc')
  const owner = walletAddress as Address

  const shareCalls = erc4626Vaults.map((vault) => ({
    address: vault.vaultAddress as Address,
    abi: ERC4626_READ_ABI,
    functionName: 'balanceOf' as const,
    args: [owner] as const,
  }))

  const shareResults = await resilientMulticall<bigint>(client, shareCalls, { allowFailure: true })

  const nonZeroIndices: number[] = []
  const nonZeroShares: bigint[] = []

  shareResults.forEach((entry, idx) => {
    if (entry.status === 'success' && typeof entry.result === 'bigint' && entry.result > 0n) {
      nonZeroIndices.push(idx)
      nonZeroShares.push(entry.result)
    }
  })

  if (nonZeroIndices.length === 0) return result

  const assetCalls = nonZeroIndices.map((vaultIdx, i) => ({
    address: erc4626Vaults[vaultIdx].vaultAddress as Address,
    abi: ERC4626_READ_ABI,
    functionName: 'convertToAssets' as const,
    args: [nonZeroShares[i]] as const,
  }))

  const assetResults = await resilientMulticall<bigint>(client, assetCalls, { allowFailure: true })

  nonZeroIndices.forEach((vaultIdx, i) => {
    const vault = erc4626Vaults[vaultIdx]
    const sharesRaw = nonZeroShares[i]
    const assetRes = assetResults[i]
    const assetsRaw =
      assetRes.status === 'success' && typeof assetRes.result === 'bigint' ? assetRes.result : null
    const assetsFormatted =
      assetsRaw !== null ? formatUnits(assetsRaw, vault.assetDecimals) : formatUnits(sharesRaw, 18)
    const assetsNumber = Number.parseFloat(assetsFormatted) || 0

    result[vault.vaultAddress.toLowerCase()] = {
      vaultAddress: vault.vaultAddress,
      sharesRaw,
      sharesFormatted: formatUnits(sharesRaw, 18),
      assetsFormatted,
      assetsNumber,
      accruedRewards: [],
    }
  })

  return result
}

/** Fetches SDK-level position details (including accrued rewards) for a single vault via connected wallet adapter. */
export async function fetchDetailedEarnPosition(
  provider: unknown,
  vaultAddress: `0x${string}`,
  chain: 'Arc' = 'Arc'
): Promise<EarnVaultPosition | null> {
  if (!provider) return null
  try {
    const adapter = await createViemAdapter(provider)
    const kit = getBrowserKit()
    const pos = await kit.earn.getPosition({
      from: { adapter, chain: chain as any },
      vaultAddress,
    })
    const assetsFormatted = String(pos.currentBalance || '0')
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
  chain?: 'Arc'
}): Promise<EarnActionResult> {
  const { provider, vaultAddress, amount, chain = 'Arc' } = params
  if (!provider) throw new Error('Connect an EVM browser wallet (MetaMask / Rabby / Coinbase) to deposit on Arc Mainnet.')
  if (!/^\d+(?:\.\d{1,6})?$/.test(amount.trim()) || Number.parseFloat(amount) <= 0) {
    throw new Error('Deposit amount must be greater than zero with up to 6 decimals.')
  }

  const adapter = await createViemAdapter(provider)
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
    amount: amount.trim(),
  }
}

/** Executes a non-custodial Earn withdrawal on Arc Mainnet via the user's connected EVM wallet. */
export async function executeEarnWithdraw(params: {
  provider: unknown
  vaultAddress: `0x${string}`
  amount: string
  chain?: 'Arc'
}): Promise<EarnActionResult> {
  const { provider, vaultAddress, amount, chain = 'Arc' } = params
  if (!provider) throw new Error('Connect an EVM browser wallet to withdraw from Arc Mainnet vaults.')
  if (!/^\d+(?:\.\d{1,6})?$/.test(amount.trim()) || Number.parseFloat(amount) <= 0) {
    throw new Error('Withdrawal amount must be greater than zero with up to 6 decimals.')
  }

  const adapter = await createViemAdapter(provider)
  const kit = getBrowserKit()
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
    amount: amount.trim(),
  }
}

/** Claims accrued rewards for an Earn vault on Arc Mainnet via the user's connected EVM wallet. */
export async function executeEarnClaimRewards(params: {
  provider: unknown
  vaultAddress: `0x${string}`
  chain?: 'Arc'
}): Promise<EarnActionResult> {
  const { provider, vaultAddress, chain = 'Arc' } = params
  if (!provider) throw new Error('Connect an EVM browser wallet to claim Earn rewards.')

  const adapter = await createViemAdapter(provider)
  const kit = getBrowserKit()
  const outcome = await kit.earn.claimRewards({
    from: { adapter, chain: chain as any },
    vaultAddress,
  })

  const txHash = String((outcome as any)?.txHash || '')
  const explorerUrl =
    (outcome as any)?.explorerUrl || (txHash ? getExplorerTxUrl(chain, txHash, 'mainnet') : '')

  return {
    txHash,
    explorerUrl,
    vaultAddress,
    amount: '0',
  }
}
