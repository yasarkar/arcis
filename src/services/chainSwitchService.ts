/**
 * Centralized Chain Switching Service for Arcis Protocol.
 * 
 * Provides unified, resilient network switching and addition logic:
 * - Handles EIP-1193 wallet_switchEthereumChain
 * - Handles EIP-3085 wallet_addEthereumChain fallback on error code 4902
 * - Gracefully handles user rejections (code 4001) without crashing or false error popups
 * - Resolves chain parameters dynamically from the Master Network Registry
 * - Supports both active environment Arc L1 (testnet/mainnet) and multi-chain ecosystem
 */
import type { Chain } from 'viem'
import {
  arcActiveChain,
  getNetwork,
  getNetworkByChainId,
  resolveChain,
  type NetworkConfig,
} from '../config/networks/networkRegistry.js'
import { normalizeAppError } from '../utils/errorNormalizer.js'
import { watchArcToken } from './tokenAssetService.js'
import { logger } from '../utils/logger.js'

/** Scoped logger: failed probes and fire-and-forget token watches must still be observable. */
const log = logger.createScope('chainSwitchService')

export { resolveChain }

export interface AddEthereumChainParameter {
  chainId: `0x${string}`
  chainName: string
  nativeCurrency: {
    name: string
    symbol: string
    decimals: number
  }
  rpcUrls: string[]
  blockExplorerUrls?: string[]
}

export interface ChainSwitchResult {
  success: boolean
  chainId?: number
  error?: string
  isCanceled?: boolean
}

export interface WalletRpcHealthResult {
  success: boolean
  healthy: boolean
  repaired?: boolean
  error?: string
  isCanceled?: boolean
}

/**
 * Resolves an EIP-1193 compatible provider from parameter or window.ethereum.
 */
export function resolveProvider(customProvider?: any): any {
  if (customProvider && typeof customProvider.request === 'function') {
    return customProvider
  }
  if (typeof window !== 'undefined' && (window as any).ethereum) {
    return (window as any).ethereum
  }
  return undefined
}

/**
 * Builds an EIP-3085 compliant parameter object for wallet_addEthereumChain.
 * Derives RPCs, block explorers, and currency decimals dynamically from networkRegistry.
 */
export function buildAddEthereumChainParameter(
  target: string | number | Chain
): AddEthereumChainParameter {
  let viemChain: Chain | undefined
  let netConfig: NetworkConfig | undefined

  if (typeof target === 'object' && 'id' in target && 'name' in target) {
    viemChain = target
    netConfig = getNetworkByChainId(target.id)
  } else if (typeof target === 'number') {
    netConfig = getNetworkByChainId(target)
    viemChain = resolveChain(target)
  } else {
    netConfig = getNetwork(target)
    viemChain = netConfig?.viemChain || resolveChain(target)
  }

  if (!viemChain) {
    throw new Error(`Cannot build add chain parameters: unknown network "${String(target)}"`)
  }

  const hexId = `0x${viemChain.id.toString(16)}` as `0x${string}`

  // Primary + fallback RPCs without duplicates
  const rpcList: string[] = netConfig
    ? [netConfig.rpcUrls.primary, ...netConfig.rpcUrls.fallbacks].filter(
        (url, idx, arr) => arr.indexOf(url) === idx
      )
    : [...viemChain.rpcUrls.default.http]

  // Explorers
  const explorerList: string[] = []
  if (netConfig?.blockExplorers?.url) {
    explorerList.push(netConfig.blockExplorers.url)
  } else if (viemChain.blockExplorers?.default?.url) {
    explorerList.push(viemChain.blockExplorers.default.url)
  }

  return {
    chainId: hexId,
    chainName: viemChain.name,
    nativeCurrency: {
      name: viemChain.nativeCurrency.name,
      symbol: viemChain.nativeCurrency.symbol,
      decimals: viemChain.nativeCurrency.decimals,
    },
    rpcUrls: rpcList,
    blockExplorerUrls: explorerList.length > 0 ? explorerList : undefined,
  }
}

/**
 * Checks if the wallet is currently connected to the target chain.
 */
export async function isCurrentNetwork(
  target: string | number | Chain,
  customProvider?: any
): Promise<boolean> {
  const provider = resolveProvider(customProvider)
  if (!provider) return false

  const chain = resolveChain(target)
  if (!chain) return false

  try {
    const currentHex = await provider.request({ method: 'eth_chainId' })
    if (!currentHex) return false
    return parseInt(String(currentHex), 16) === chain.id
  } catch {
    return false
  }
}

// Global Mutex to prevent multiple concurrent wallet_switchEthereumChain requests
let activeSwitchPromise: Promise<ChainSwitchResult> | null = null
let activeSwitchTargetChainId: number | null = null

/**
 * Ensures the wallet is switched to the target network.
 * Automatically attempts wallet_addEthereumChain if the network has not yet been registered in the wallet.
 * Uses an in-flight mutex to prevent duplicate concurrent switch requests.
 */
export async function ensureNetwork(
  target: string | number | Chain,
  customProvider?: any
): Promise<ChainSwitchResult> {
  const provider = resolveProvider(customProvider)
  if (!provider) {
    return {
      success: false,
      error: 'No active Ethereum wallet provider found. Please connect your wallet.',
    }
  }

  const chain = resolveChain(target)
  if (!chain) {
    return {
      success: false,
      error: `Unrecognized network: "${String(target)}".`,
    }
  }

  // 1. Quick check if already active on the target chain
  try {
    const currentHex = await provider.request({ method: 'eth_chainId' })
    if (currentHex && parseInt(String(currentHex), 16) === chain.id) {
      return { success: true, chainId: chain.id }
    }
  } catch {
    // Ignore verification failure and proceed to switch request
  }

  // 2. Concurrency Guard: If a switch to the EXACT SAME chain is already in flight, reuse that promise
  if (activeSwitchPromise && activeSwitchTargetChainId === chain.id) {
    return activeSwitchPromise
  }

  // If a switch to a different chain is currently in flight, await it first
  if (activeSwitchPromise) {
    try {
      await activeSwitchPromise
    } catch {
      // ignore
    }
  }

  const executeSwitch = async (): Promise<ChainSwitchResult> => {
    const targetHex = `0x${chain.id.toString(16)}`

    // Re-check chainId right before requesting
    try {
      const currentHex = await provider.request({ method: 'eth_chainId' })
      if (currentHex && parseInt(String(currentHex), 16) === chain.id) {
        return { success: true, chainId: chain.id }
      }
    } catch (err) {
      // Best-effort probe: not knowing the current chain only skips the short-circuit, and the
      // wallet_switchEthereumChain call below still decides the outcome.
      log.debug('Pre-switch chain probe failed; requesting the switch anyway.', err)
    }

    // Request switch
    try {
      await provider.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: targetHex }],
      })

      // Brief settling pause to ensure wallet provider state updates
      await new Promise((r) => setTimeout(r, 200))

      if (chain.id === arcActiveChain.id || chain.name.toLowerCase().includes('arc')) {
        const arcMode = chain.testnet ? 'testnet' : 'mainnet'
        setTimeout(() => {
          // Fire-and-forget: the subscription only adds a token to the wallet's list, so a failure
          // must not affect the successful switch result already being returned.
          watchArcToken('USDC', provider, false, arcMode).catch((err) => log.debug('Arc USDC token watch could not be registered after a successful switch.', err))
        }, 700)
      }
      return { success: true, chainId: chain.id }
    } catch (switchErr: any) {
      const code = switchErr?.code ?? switchErr?.cause?.code
      const msg = String(switchErr?.message || '')

      // -32002: Request already pending in wallet
      if (code === -32002 || msg.includes('already pending')) {
        // Poll for up to 10 seconds to see if the user approves the pending prompt
        for (let i = 0; i < 10; i++) {
          await new Promise((r) => setTimeout(r, 1000))
          try {
            const activeHex = await provider.request({ method: 'eth_chainId' })
            if (activeHex && parseInt(String(activeHex), 16) === chain.id) {
              return { success: true, chainId: chain.id }
            }
          } catch (err) {
            // Best-effort poll: a failed read keeps waiting for the remaining attempts, and the
            // caller still receives the explicit "switch already pending" result afterwards.
            log.debug('Chain probe failed while waiting for a pending wallet switch; still polling.', err)
          }
        }
        return {
          success: false,
          error: 'A network switch request is already open in your wallet. Please check your MetaMask extension to approve or cancel it.',
        }
      }

      // 4001: User rejected the request
      if (
        code === 4001 ||
        msg.includes('rejected') ||
        msg.includes('canceled') ||
        msg.includes('User rejected') ||
        msg.includes('User canceled')
      ) {
        return {
          success: false,
          isCanceled: true,
          error: 'The network switch request was canceled in the wallet.',
        }
      }

      // 4902 or unrecognized chain: Attempt to add chain to wallet
      if (
        code === 4902 ||
        code === -32603 ||
        msg.includes('Unrecognized chain') ||
        msg.includes('wallet_addEthereumChain') ||
        msg.includes('not added') ||
        msg.includes('unknown chain')
      ) {
        try {
          const addParams = buildAddEthereumChainParameter(chain)
          await provider.request({
            method: 'wallet_addEthereumChain',
            params: [addParams],
          })

          await new Promise((r) => setTimeout(r, 200))

          if (chain.id === arcActiveChain.id || chain.name.toLowerCase().includes('arc')) {
            const arcMode = chain.testnet ? 'testnet' : 'mainnet'
            setTimeout(() => {
              // Fire-and-forget: the subscription only adds a token to the wallet's list, so a failure
              // must not affect the successful switch result already being returned.
              watchArcToken('USDC', provider, false, arcMode).catch((err) => log.debug('Arc USDC token watch could not be registered after a successful switch.', err))
            }, 700)
          }
          return { success: true, chainId: chain.id }
        } catch (addErr: any) {
          const addCode = addErr?.code ?? addErr?.cause?.code
          const addMsg = String(addErr?.message || '')

          if (addCode === -32002 || addMsg.includes('already pending')) {
            return {
              success: false,
              error: 'A network request is already open in your wallet. Please check MetaMask.',
            }
          }

          if (
            addCode === 4001 ||
            addMsg.includes('rejected') ||
            addMsg.includes('canceled') ||
            addMsg.includes('User rejected')
          ) {
            return {
              success: false,
              isCanceled: true,
              error: 'The network addition was canceled in the wallet.',
            }
          }
          const normalized = normalizeAppError(addErr)
          return {
            success: false,
            error: normalized.message || `Failed to add ${chain.name} to wallet.`,
          }
        }
      }

      const normalized = normalizeAppError(switchErr)
      return {
        success: false,
        error: normalized.message || `Failed to switch to ${chain.name}.`,
      }
    }
  }

  activeSwitchTargetChainId = chain.id
  activeSwitchPromise = executeSwitch().finally(() => {
    activeSwitchPromise = null
    activeSwitchTargetChainId = null
  })

  return activeSwitchPromise
}

/**
 * Asserts that the wallet is on the specified network, throwing an Error if switching fails
 * or if verification fails.
 */
export async function assertNetwork(
  target: string | number | Chain,
  customProvider?: any
): Promise<void> {
  const chain = resolveChain(target)
  const res = await ensureNetwork(target, customProvider)
  if (!res.success) {
    const err: any = new Error(res.error || `Wallet is not connected to target network.`)
    if (res.isCanceled) {
      err.isCanceled = true
      err.code = 4001
      err.name = 'UserRejectedRequestError'
      err.isNetworkSwitchCanceled = true
    }
    throw err
  }

  // Double check active chain
  const provider = resolveProvider(customProvider)
  if (provider && chain) {
    try {
      const activeHex = await provider.request({ method: 'eth_chainId' })
      if (activeHex && parseInt(String(activeHex), 16) !== chain.id) {
        throw new Error(
          `Your wallet is not connected to ${chain.name} (Chain ID: ${chain.id}). Please switch the network in your wallet.`
        )
      }
    } catch (verifyErr: any) {
      if (verifyErr?.message?.includes('not connected to')) {
        throw verifyErr
      }
      // Verification ignored if provider doesn't support immediate eth_chainId check
    }
  }
}

/**
 * Ensures wallet is switched to the active Arc L1 network (Testnet or Mainnet according to environment).
 */
export async function ensureArcNetwork(customProvider?: any): Promise<ChainSwitchResult> {
  return ensureNetwork(arcActiveChain, customProvider)
}

/**
 * Backward compatible ensureChain function for existing callers (e.g. gatewayService, BridgeModal).
 */
export async function ensureChain(provider: any, chain: Chain): Promise<void> {
  await assertNetwork(chain, provider)
}

/**
 * Proactively verifies whether the connected wallet's active RPC for the target network
 * is alive and responsive. If the wallet's configured RPC fails (e.g. rate-limit, 503,
 * or circuit-breaker timeout), it transparently prompts the wallet via EIP-3085
 * (wallet_addEthereumChain) with Arcis's verified primary and fallback RPC endpoints.
 */
export async function ensureHealthyWalletRpc(
  target: string | number | Chain,
  customProvider?: any,
  timeoutMs: number = 2000
): Promise<WalletRpcHealthResult> {
  const provider = resolveProvider(customProvider)
  if (!provider) {
    return { success: false, healthy: false, error: 'No active Ethereum wallet provider found.' }
  }

  const chain = resolveChain(target)
  if (!chain) {
    return { success: false, healthy: false, error: `Unrecognized network: "${String(target)}".` }
  }

  // 1. Pre-flight probe: test both block number and gas pricing, as broken wallet RPCs
  // often return block numbers but fail on eth_gasPrice with HTTP client errors.
  let isAlive = false
  try {
    const probePromise = Promise.all([
      provider.request({ method: 'eth_blockNumber' }),
      provider.request({ method: 'eth_gasPrice' }),
    ])
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('RPC_PROBE_TIMEOUT')), timeoutMs)
    )
    const result = await Promise.race([probePromise, timeoutPromise])
    if (result && Array.isArray(result) && result[0] !== undefined && result[1] !== undefined) {
      isAlive = true
    }
  } catch (probeErr: any) {
    log.warn(`Wallet RPC probe failed on ${chain.name}; prompting wallet to update with verified RPCs...`, probeErr)
    isAlive = false
  }

  // If the wallet's RPC is responsive, return immediately without any user friction
  if (isAlive) {
    return { success: true, healthy: true }
  }

  // 2. RPC failed or timed out: prompt wallet via wallet_addEthereumChain with verified RPC list
  try {
    const addParams = buildAddEthereumChainParameter(chain)
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [addParams],
    })

    // Brief settling pause for wallet extension to bind new endpoint
    await new Promise((r) => setTimeout(r, 200))
    return { success: true, healthy: true, repaired: true }
  } catch (err: any) {
    const code = err?.code ?? err?.cause?.code
    const msg = String(err?.message || '')

    if (code === 4001 || msg.includes('rejected') || msg.includes('canceled') || msg.includes('User rejected')) {
      return {
        success: false,
        healthy: false,
        isCanceled: true,
        error: `RPC update for ${chain.name} was canceled in your wallet.`,
      }
    }

    if (code === -32002 || msg.includes('already pending')) {
      return {
        success: false,
        healthy: false,
        error: 'A network update request is already pending in your wallet. Please check MetaMask.',
      }
    }

    const normalized = normalizeAppError(err)
    return {
      success: false,
      healthy: false,
      error: normalized.message || `Failed to update RPC for ${chain.name}.`,
    }
  }
}

