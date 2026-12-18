// src/config/walletAuthPolicy.ts
// Single source of truth for dual-mode wallet auth eligibility (EVM vs Circle UCW vs Passkey MSCA)
// and server-side Circle API key <-> blockchain environment matching.

import { getNetworkByCircleBlockchain, type NetworkMode } from './networks/networkRegistry.js'
import type { SolanaWalletProvider } from '../types/multiChainWallet.js'

export type WalletAuthSource = 'passkey' | 'ucw' | 'evm'

/**
 * Solana wallets verified to support Circle Gateway's 0xff-prefixed raw Ed25519
 * burn-intent signing on Mainnet. Phantom and most other extensions reject it.
 */
export const MAINNET_SOLANA_WALLET_PROVIDERS: readonly SolanaWalletProvider[] = ['solflare'] as const

/**
 * Determines whether a Solana browser wallet provider is allowed in the active network mode.
 * Mainnet restricts Solana to Solflare so users never deposit funds they cannot spend via Gateway.
 */
export function isSolanaProviderAllowedInMode(
  provider: SolanaWalletProvider | null | undefined,
  mode: NetworkMode
): boolean {
  if (!provider) return false
  if (mode === 'mainnet') return MAINNET_SOLANA_WALLET_PROVIDERS.includes(provider)
  return true
}

export interface ActiveSolanaSessionResult {
  address: string
  providerName?: SolanaWalletProvider
  isPausedForMode: boolean
}

/**
 * Resolves the effective Solana wallet session for the active network mode.
 * On Mainnet, non-Solflare sessions (e.g. Phantom connected on Testnet) are paused
 * rather than disconnected so switching back to Testnet restores them seamlessly.
 */
export function resolveActiveSolanaSession(
  solana:
    | {
        isConnected?: boolean
        address?: string
        providerName?: SolanaWalletProvider
      }
    | null
    | undefined,
  mode: NetworkMode
): ActiveSolanaSessionResult {
  const rawAddress = solana?.isConnected && solana.address ? solana.address.trim() : ''
  if (!rawAddress) {
    return { address: '', providerName: undefined, isPausedForMode: false }
  }
  if (!isSolanaProviderAllowedInMode(solana?.providerName, mode)) {
    return { address: '', providerName: solana?.providerName, isPausedForMode: true }
  }
  return {
    address: rawAddress,
    providerName: solana?.providerName,
    isPausedForMode: false,
  }
}

let serverUcwMainnetConfigured: boolean | null = null
let inFlightServerCheck: Promise<boolean> | null = null

/** Updates the cached server-side CIRCLE_MAINNET_API_KEY availability flag (null resets to unknown). */
export function setServerUcwMainnetConfigured(value: boolean | null): void {
  serverUcwMainnetConfigured = value
  if (value === null) inFlightServerCheck = null
}

/**
 * True when the frontend has a Circle Mainnet App ID configured (`VITE_CIRCLE_MAINNET_APP_ID`)
 * and the server has not reported `CIRCLE_MAINNET_API_KEY` as missing.
 * Without both, Circle UCW remains safely paused on Mainnet so Testnet credentials never leak.
 */
export function isUcwMainnetConfigured(appIdOverride?: string | null): boolean {
  if (appIdOverride !== undefined) {
    return Boolean(String(appIdOverride || '').trim())
  }
  const viteVal =
    typeof import.meta !== 'undefined' && (import.meta as any).env
      ? (import.meta as any).env.VITE_CIRCLE_MAINNET_APP_ID
      : undefined
  const procVal =
    typeof process !== 'undefined' && process.env
      ? process.env.VITE_CIRCLE_MAINNET_APP_ID
      : undefined
  const hasAppId = Boolean(String(procVal ?? viteVal ?? '').trim())
  return hasAppId && serverUcwMainnetConfigured !== false
}

/**
 * Queries `/api/ucw?action=budgetStatus` once to verify that the server also has
 * `CIRCLE_MAINNET_API_KEY` configured. Fails open to the client App ID check on
 * transient network errors so a momentary blip never hides a valid wallet.
 */
export async function fetchUcwMainnetServerConfigured(): Promise<boolean> {
  if (!isUcwMainnetConfigured()) return false
  if (serverUcwMainnetConfigured !== null) return serverUcwMainnetConfigured
  if (inFlightServerCheck) return inFlightServerCheck

  inFlightServerCheck = (async () => {
    try {
      const res = await fetch('/api/ucw?action=budgetStatus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ networkMode: 'mainnet' }),
      })
      if (!res.ok) return true
      const data = await res.json().catch(() => null)
      if (typeof data?.mainnetConfigured === 'boolean') {
        serverUcwMainnetConfigured = data.mainnetConfigured
        return data.mainnetConfigured
      }
      return true
    } catch {
      return true
    } finally {
      inFlightServerCheck = null
    }
  })()

  return inFlightServerCheck
}

/**
 * Determines whether a wallet auth source is eligible to act as the active signer in a network mode.
 * - Passkey MSCA remains Testnet-only because Circle Gateway burn intents require EOA ECDSA signatures.
 * - Circle UCW (EOA) is eligible on Mainnet once `VITE_CIRCLE_MAINNET_APP_ID` is configured.
 */
export function isAuthSourceAllowedInMode(
  source: WalletAuthSource | null | undefined,
  mode: NetworkMode,
  options?: { ucwMainnetConfigured?: boolean }
): boolean {
  if (!source) return false
  if (mode === 'mainnet') {
    if (source === 'evm') return true
    if (source === 'ucw') return options?.ucwMainnetConfigured ?? isUcwMainnetConfigured()
    return false
  }
  return true
}

export interface ResolveAuthSourceInput {
  mode: NetworkMode
  preferredAuthSource: WalletAuthSource | null
  isEvmConnected: boolean
  evmAddress?: string | null
  isUcwConnected: boolean
  ucwAddress?: string | null
  isPasskeyConnected: boolean
  mscaAddress?: string | null
  /** Optional test override for `isUcwMainnetConfigured()`. */
  ucwMainnetConfigured?: boolean
}

/**
 * Resolves the effective active auth source for the current runtime network mode.
 * On Mainnet, Passkey (and unconfigured UCW) sessions are paused (not disconnected) so
 * switching back to Testnet restores them immediately without leaking Testnet addresses into Mainnet.
 */
export function resolveActiveAuthSource(input: ResolveAuthSourceInput): WalletAuthSource | null {
  const hasEvm = Boolean(input.isEvmConnected && input.evmAddress)
  const hasUcw = Boolean(input.isUcwConnected && input.ucwAddress)
  const hasPasskey = Boolean(input.isPasskeyConnected && input.mscaAddress)

  if (input.mode === 'mainnet') {
    const ucwAllowed = input.ucwMainnetConfigured ?? isUcwMainnetConfigured()
    if (ucwAllowed && input.preferredAuthSource === 'ucw' && hasUcw) return 'ucw'
    if (hasEvm) return 'evm'
    if (ucwAllowed && hasUcw) return 'ucw'
    return null
  }

  if (input.preferredAuthSource === 'passkey' && hasPasskey) return 'passkey'
  if (input.preferredAuthSource === 'ucw' && hasUcw) return 'ucw'
  if (input.preferredAuthSource === 'evm' && hasEvm) return 'evm'

  // Default Testnet priority: Passkey MSCA (gasless) -> Circle UCW -> Wagmi EOA
  if (hasPasskey) return 'passkey'
  if (hasUcw) return 'ucw'
  if (hasEvm) return 'evm'
  return null
}

/**
 * Validates that a requested Circle blockchain identifier matches the Circle API key for the requested network
 * environment prefix (`TEST_API_KEY:` for Testnet vs `LIVE_API_KEY:` for Mainnet).
 */
export function validateCircleBlockchainForApiKey(
  blockchain: string | undefined | null,
  apiKey: string | undefined | null
): { allowed: boolean; reason?: string } {
  const key = String(apiKey || '').trim()
  const chain = String(blockchain || '').trim()
  if (!chain || !key) return { allowed: true }

  const isTestnetKey = key.startsWith('TEST_API_KEY:')
  const isLiveKey = key.startsWith('LIVE_API_KEY:')
  if (!isTestnetKey && !isLiveKey) return { allowed: true }

  const net = getNetworkByCircleBlockchain(chain)
  if (!net) return { allowed: true }

  if (isTestnetKey && !net.testnet) {
    return {
      allowed: false,
      reason: `Mainnet blockchain "${chain}" cannot be used with a Circle Testnet API key.`,
    }
  }
  if (isLiveKey && net.testnet) {
    return {
      allowed: false,
      reason: `Testnet blockchain "${chain}" cannot be used with a Circle Mainnet API key.`,
    }
  }
  return { allowed: true }
}
