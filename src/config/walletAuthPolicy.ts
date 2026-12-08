// src/config/walletAuthPolicy.ts
// Single source of truth for dual-mode wallet auth eligibility (EVM vs Circle UCW vs Passkey MSCA)
// and server-side Circle API key <-> blockchain environment matching.

import { getNetworkByCircleBlockchain, type NetworkMode } from './networks/networkRegistry.js'

export type WalletAuthSource = 'passkey' | 'ucw' | 'evm'

/**
 * Determines whether a wallet auth source is eligible to act as the active signer in a network mode.
 * Circle UCW and Passkey MSCA sessions are currently provisioned against Arc Testnet credentials,
 * so Mainnet restricts active EVM/Arc signing to browser EVM wallets (MetaMask, Rabby, Coinbase, etc.).
 */
export function isAuthSourceAllowedInMode(
  source: WalletAuthSource | null | undefined,
  mode: NetworkMode
): boolean {
  if (!source) return false
  if (mode === 'mainnet') return source === 'evm'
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
}

/**
 * Resolves the effective active auth source for the current runtime network mode.
 * On Mainnet, Testnet-only Circle UCW/Passkey sessions are paused (not disconnected) so
 * switching back to Testnet restores them immediately without leaking Testnet addresses into Mainnet.
 */
export function resolveActiveAuthSource(input: ResolveAuthSourceInput): WalletAuthSource | null {
  const hasEvm = Boolean(input.isEvmConnected && input.evmAddress)
  const hasUcw = Boolean(input.isUcwConnected && input.ucwAddress)
  const hasPasskey = Boolean(input.isPasskeyConnected && input.mscaAddress)

  if (input.mode === 'mainnet') {
    return hasEvm ? 'evm' : null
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
 * Validates that a requested Circle blockchain identifier matches the configured CIRCLE_API_KEY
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
