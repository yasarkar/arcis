import { formatUnits } from 'viem'
import { createAdapterFromProvider } from '@circle-fin/adapter-viem-v2'
import { CHAIN_NATIVE_MAP, formatFeeDecimals } from '../../utils/tokenUtils'
import { formatDynamicAmount } from '../../utils/formatNumber'
import { fetchCctpFastFeeBps, fetchCctpForwardQuote } from '../bridgeUcwService'
import { getResilientPublicClient } from '../rpc'
import { getDynamicArcGasOptions } from '../arcGasService'
import { getNetwork } from '../../config/networks/networkRegistry'
import { ESTIMATED_CCTP_BURN_GAS } from '../../config/constants'
import type { SpeedTier } from '../../config/feeTiers'

/** Nominal gas for wrapping native ETH -> WETH via `WETH.deposit()`. */
export const ESTIMATED_ETH_WRAP_GAS = 45_000

const READ_ONLY_FALLBACK_ADDRESS = '0x000000000000000000000000000000000000dEaD'

/**
 * Creates a read-only Viem adapter for App Kit `estimateBridge` when no
 * injected EIP-1193 provider is available (e.g. UCW wallets or disconnected
 * quote previews). Never signs or broadcasts.
 */
export async function createReadOnlyEstimateAdapter(
  sourceChain: string,
  accountAddress?: string
): Promise<any | null> {
  const net = getNetwork(sourceChain)
  if (!net?.viemChain) return null
  const publicClient = getResilientPublicClient(net.viemChain)
  const address =
    accountAddress && /^0x[0-9a-fA-F]{40}$/.test(accountAddress)
      ? accountAddress
      : READ_ONLY_FALLBACK_ADDRESS
  const chainIdHex = `0x${Number(net.viemChain.id).toString(16)}`

  const readOnlyProvider = {
    request: async ({ method }: { method: string }) => {
      if (method === 'eth_chainId') return chainIdHex
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [address]
      if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') return null
      throw new Error(`Read-only estimate adapter does not support wallet method: ${method}`)
    },
  }

  return createAdapterFromProvider({
    provider: readOnlyProvider as any,
    getPublicClient: () => publicClient,
  })
}

/**
 * Direct CCTP fee quote (both EVM fallback and UCW): Direct CCTP always runs
 * with Circle's Forwarding Service (`useForwarder: true`), so even Standard
 * (SLOW, finalityThreshold 2000) transfers deduct the destination forwarding
 * fee even though the Fast protocol fee is 0 bps.
 *
 * Quotes Circle's live `?forward=true` endpoint first. Returns `null` when no
 * live quote can be obtained instead of fabricating a static fee number.
 */
export async function quoteDirectCctpFee(
  speedTier: SpeedTier,
  sourceChain: string,
  destChain: string,
  amount?: string,
  tokenSymbol: string = 'USDC'
): Promise<string | null> {
  const threshold = speedTier === 'standard' ? 2000 : 1000
  try {
    const quote = await fetchCctpForwardQuote(sourceChain, destChain, threshold, {
      tokenSymbol,
      allowZeroForwardFee: true,
    })
    if (quote) {
      const protocolFee = (parseFloat(amount || '0') * quote.minimumFeeBps) / 10000
      const forwardFee = Number(quote.forwardFeeSubunits) / 1_000_000
      return formatFeeDecimals(protocolFee + forwardFee)
    }
  } catch {
    // Forwarding quote unavailable → fall back below.
  }

  if (tokenSymbol.trim().toUpperCase() !== 'USDC') return null
  if (speedTier === 'standard') return null
  try {
    const feeBps = await fetchCctpFastFeeBps(sourceChain, destChain, { tokenSymbol })
    if (feeBps !== null) {
      return formatFeeDecimals((parseFloat(amount || '0') * feeBps) / 10000)
    }
  } catch {
    // Live quote unavailable — return null so UI displays '—' rather than a guessed fee.
  }
  return null
}

/**
 * UCW direct CCTP transfers use the same Circle Forwarding Service quote
 * (protocol fee + live destination forwarding fee) as Direct CCTP.
 */
export async function quoteUcwDirectBridgeFee(
  speedTier: SpeedTier,
  sourceChain: string,
  destChain: string,
  amount?: string,
  tokenSymbol: string = 'USDC'
): Promise<string | null> {
  return quoteDirectCctpFee(speedTier, sourceChain, destChain, amount, tokenSymbol)
}

export function formatSourceGasAmount(value: number, symbol: string): string {
  if (!Number.isFinite(value) || value <= 0) return `< 0.0001 ${symbol}`
  return value < 0.0001
    ? `< 0.0001 ${symbol}`
    : `~${formatDynamicAmount(value, { maxDecimals: 5 })} ${symbol}`
}

const SOURCE_GAS_CACHE_TTL_MS = 15_000
const sourceGasCache = new Map<string, { value: number; expiresAt: number }>()

/**
 * Live RPC source-chain gas estimate for a Direct CCTP burn (plus optional
 * extra gas such as ETH -> WETH auto-wrap). Used for UCW wallets (which never
 * call `estimateBridgeCost`) and as a live fallback when App Kit omits `gasFees`.
 */
export async function estimateLiveSourceGasFee(params: {
  sourceChain: string
  speedTier: SpeedTier
  extraGasUnits?: number
}): Promise<number | null> {
  const { sourceChain, speedTier, extraGasUnits = 0 } = params
  const net = getNetwork(sourceChain)
  if (!net?.viemChain) return null

  const totalGasUnits = BigInt(ESTIMATED_CCTP_BURN_GAS + Math.max(0, Math.round(extraGasUnits)))
  const cacheKey = `${sourceChain}:${speedTier}:${totalGasUnits.toString()}`
  const cached = sourceGasCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value
  }

  try {
    const client = getResilientPublicClient(net.viemChain)
    const isArc = sourceChain === 'Arc' || sourceChain === 'Arc_Testnet'
    const nativeDecimals = CHAIN_NATIVE_MAP[sourceChain]?.decimals ?? 18

    let weiCost: bigint
    if (isArc) {
      const arcGas = await getDynamicArcGasOptions(client, speedTier, totalGasUnits)
      weiCost = arcGas.maxFeePerGas * totalGasUnits
    } else {
      const gasPrice = await client.getGasPrice()
      weiCost = gasPrice * totalGasUnits
    }

    const value = Number(formatUnits(weiCost, nativeDecimals))
    if (!Number.isFinite(value) || value <= 0) return null
    sourceGasCache.set(cacheKey, { value, expiresAt: Date.now() + SOURCE_GAS_CACHE_TTL_MS })
    return value
  } catch {
    return null
  }
}

export interface BridgeEtaPayload {
  source: 'live_route' | 'live_source' | 'baseline'
  label: string
  p50Sec: number
  p85Sec: number
  sampleCount: number
  updatedAt: number | null
}

const ETA_CLIENT_CACHE_TTL_MS = 60_000
const etaClientCache = new Map<string, { value: BridgeEtaPayload; expiresAt: number }>()

/**
 * Queries `/api/bridge?eta=1` for Layer 2 live route/source delivery ETA.
 * Caches responses in memory for 60s and returns `null` on failure so callers
 * seamlessly keep the Layer 1 baseline without UI flicker.
 */
export async function fetchBridgeEta(params: {
  mode: 'direct' | 'gateway'
  speed: 'FAST' | 'SLOW'
  sourceChain: string
  destChain: string
  signal?: AbortSignal
}): Promise<BridgeEtaPayload | null> {
  if (typeof fetch !== 'function' || !params.sourceChain || !params.destChain) return null
  if (params.sourceChain === params.destChain) return null

  const effectiveSpeed = params.mode === 'gateway' ? 'FAST' : params.speed
  const cacheKey = `${params.mode}:${effectiveSpeed}:${params.sourceChain}:${params.destChain}`
  const cached = etaClientCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value
  }

  try {
    const query = new URLSearchParams({
      eta: '1',
      mode: params.mode,
      speed: effectiveSpeed,
      sourceChain: params.sourceChain,
      destChain: params.destChain,
    })
    const res = await fetch(`/api/bridge?${query.toString()}`, { signal: params.signal })
    if (!res.ok) return null
    const payload: any = await res.json().catch(() => null)
    const eta = payload?.eta as BridgeEtaPayload | undefined
    if (!eta || typeof eta.label !== 'string') return null
    etaClientCache.set(cacheKey, { value: eta, expiresAt: Date.now() + ETA_CLIENT_CACHE_TTL_MS })
    return eta
  } catch {
    return null
  }
}
