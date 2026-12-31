// src/config/wagmi.ts
// Frontend Pure Wagmi Configuration (Zero RainbowKit Dependency)
// Consumes Viem chain definitions from src/config/networks/networkRegistry.ts

import { createConfig } from 'wagmi'
import { injected, coinbaseWallet, walletConnect } from 'wagmi/connectors'
import type { Config } from 'wagmi'
import {
  ALL_NETWORKS,
  arcTestnet,
  createNetworkTransport,
  hyperEVMTestnet,
  seiTestnet,
  sonicTestnet,
  unichainSepolia,
  worldChainSepolia,
  ethereumSepolia,
} from './networks/networkRegistry'

// Re-export custom chains for backward compatibility
export {
  hyperEVMTestnet,
  seiTestnet,
  sonicTestnet,
  unichainSepolia,
  worldChainSepolia,
  ethereumSepolia,
}

function resolveWalletConnectProjectId(): { projectId: string; isConfigured: boolean } {
  const envId = (import.meta.env.VITE_WALLETCONNECT_PROJECT_ID as string || '').trim()

  const isValidFormat = Boolean(
    envId &&
      envId.length >= 8 &&
      !envId.startsWith('YOUR_') &&
      envId !== 'undefined' &&
      envId !== 'null'
  )

  if (!isValidFormat) {
    if (typeof window !== 'undefined') {
      console.warn(
        `%c[Arcis Wagmi Config] ⚠️ VITE_WALLETCONNECT_PROJECT_ID is not configured in .env!\n` +
          `• Direct browser extensions (MetaMask, Rabby, Coinbase) will continue to work normally.\n` +
          `• You can generate a free Project ID at: https://cloud.walletconnect.com`,
        'color: #f59e0b; font-weight: bold; font-size: 11px; padding: 2px;'
      )
    }
    return {
      projectId: '00000000000000000000000000000000',
      isConfigured: false,
    }
  }

  return {
    projectId: envId,
    isConfigured: true,
  }
}

const resolvedWc = resolveWalletConnectProjectId()
export const walletConnectProjectId = resolvedWc.projectId
export const isWalletConnectConfigured = resolvedWc.isConfigured

// Register both testnet and mainnet EVM chains so runtime mode switching never remounts WagmiProvider.
const seenChainIds = new Set<number>()
const evmNetworks = Object.values(ALL_NETWORKS).filter((net) => {
  if (net.ui.isSolana || seenChainIds.has(net.viemChain.id)) return false
  seenChainIds.add(net.viemChain.id)
  return true
})
const evmChains = evmNetworks.map((net) => net.viemChain)

const targetChains = (evmChains.length > 0 ? evmChains : [arcTestnet]) as any

const transports = Object.fromEntries(
  evmNetworks.length > 0
    ? evmNetworks.map((net) => [net.viemChain.id, createNetworkTransport(net.key)])
    : [[arcTestnet.id, createNetworkTransport()]]
)

function makeConfig(connectors: any[]): Config {
  return createConfig({
    chains: targetChains,
    connectors,
    transports,
    ssr: false,
    multiInjectedProviderDiscovery: true,
  })
}

function buildConnectors(): any[] {
  const list: any[] = [
    injected(),
    coinbaseWallet({ appName: 'Arcis' }),
  ]
  if (isWalletConnectConfigured) {
    list.push(
      walletConnect({
        projectId: walletConnectProjectId,
        showQrModal: true,
        qrModalOptions: {
          themeMode: 'light',
          themeVariables: {
            '--wcm-z-index': '100050',
          },
        },
      })
    )
  }
  return list
}

/** Complete Wagmi config initialized with all supported EVM connectors. */
export const config: Config = makeConfig(buildConnectors())

/**
 * Ensures full wallet config is active. Config is already initialized
 * with all connectors, returning immediately without triggering provider remounts.
 */
export async function ensureFullWalletConfig(): Promise<Config> {
  return config
}

/** True once the full (WalletConnect + Coinbase) config has been built. */
export function isFullWalletConfigLoaded(): boolean {
  return true
}
