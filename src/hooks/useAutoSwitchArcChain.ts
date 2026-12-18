// src/hooks/useAutoSwitchArcChain.ts
/**
 * Auto-switch hook for Arc L1.
 * Automatically prompts the user to switch their wallet to the active Arc network
 * upon initial connection, if on another chain.
 * Backed by the centralized chainSwitchService.
 */

import { useEffect, useRef, useCallback } from 'react'
import { useAccount } from 'wagmi'
import { arcTestnet, arcMainnet, arcActiveChain, getActiveArcChain } from '../config/networks/networkRegistry'
import { useNetworkMode } from '../context/NetworkModeContext'
import {
  ensureNetwork,
  buildAddEthereumChainParameter,
} from '../services/chainSwitchService'
import { watchArcToken } from '../services/tokenAssetService'
import { useChainSwitch } from './useChainSwitch'

export const ARC_ACTIVE_CHAIN_ID = arcActiveChain.id
export const ARC_TESTNET_CHAIN_ID = arcTestnet.id
export const ARC_MAINNET_CHAIN_ID = arcMainnet.id
export const ARC_TESTNET_HEX_ID = `0x${arcTestnet.id.toString(16)}` as const
export const ARC_ACTIVE_HEX_ID = `0x${arcActiveChain.id.toString(16)}` as const

export const ARC_TESTNET_ADD_ETHEREUM_CHAIN_PARAMS = buildAddEthereumChainParameter(arcTestnet)
export const ARC_ACTIVE_ADD_ETHEREUM_CHAIN_PARAMS = buildAddEthereumChainParameter(arcActiveChain)

// Module-level flag to pause auto-switching during cross-chain flows
let isAutoSwitchPausedGlobally = false

export function setAutoSwitchPaused(paused: boolean) {
  isAutoSwitchPausedGlobally = paused
}

export function isAutoSwitchPaused(): boolean {
  return isAutoSwitchPausedGlobally
}

export function useAutoSwitchArcChain() {
  const { mode } = useNetworkMode()
  const targetArcChain = getActiveArcChain(mode)
  const { isConnected, address, chainId, connector } = useAccount()
  const { switchToChain } = useChainSwitch()
  const prevAddressRef = useRef<string | undefined>(undefined)
  const hasAttemptedThisSession = useRef<boolean>(false)
  const hasAttemptedTokenWatch = useRef<boolean>(false)

  // Reset switch attempt when a new wallet address connects
  useEffect(() => {
    if (address && address !== prevAddressRef.current) {
      prevAddressRef.current = address
      hasAttemptedThisSession.current = false
      hasAttemptedTokenWatch.current = false
    }
  }, [address])

  // Trigger function to switch or add Arc network
  const handleSwitchToArc = useCallback(async (): Promise<{ success: boolean; error?: string }> => {
    if (!isConnected) {
      return { success: false, error: 'Wallet is not connected.' }
    }

    try {
      const provider = typeof (connector as any)?.getProvider === 'function'
        ? ((await (connector as any).getProvider()) as any)
        : ((window as any)?.ethereum ?? null)
      const res = await ensureNetwork(targetArcChain, provider)
      return { success: res.success, error: res.error }
    } catch (err: any) {
      console.error('[useAutoSwitchArcChain] Switch error:', err)
      return { success: false, error: err?.message || 'Arc network switch failed.' }
    }
  }, [isConnected, connector, targetArcChain])

  // 1. Automatic one-shot trigger to switch network on initial wallet connection ONLY
  useEffect(() => {
    if (!isConnected) return

    // If connected on active Arc network already upon initial load, mark session check as fulfilled
    // so we don't later ambush the user when they deliberately switch to a cross-chain network
    if (chainId === targetArcChain.id) {
      hasAttemptedThisSession.current = true
      return
    }

    // Prevent repeated prompts in the current session
    if (hasAttemptedThisSession.current) return

    // Check if auto-switch is paused (e.g. cross-chain flow or modal active)
    if (isAutoSwitchPausedGlobally || sessionStorage.getItem('arcis_cross_chain_active') === 'true') {
      return
    }

    // Check if user already declined in this browser session
    const alreadyDeclined = sessionStorage.getItem('arcis_auto_switch_declined')
    if (alreadyDeclined === 'true') return

    hasAttemptedThisSession.current = true

    // Small delay to let wallet connection UI settle
    const timer = setTimeout(async () => {
      try {
        if (isAutoSwitchPausedGlobally || sessionStorage.getItem('arcis_cross_chain_active') === 'true') {
          return
        }
        const res = await switchToChain(targetArcChain)
        if (!res.success && res.isCanceled) {
          sessionStorage.setItem('arcis_auto_switch_declined', 'true')
        }
      } catch (e) {
        console.warn('[useAutoSwitchArcChain] Auto-switch notice:', e)
      }
    }, 600)

    return () => clearTimeout(timer)
  }, [isConnected, chainId, switchToChain, targetArcChain])

  // 2. Automatic zero-UI token registration when connected on active Arc Network
  useEffect(() => {
    if (!isConnected || chainId !== targetArcChain.id) return
    if (hasAttemptedTokenWatch.current) return

    // 1000ms delay to let wallet connection settle before prompting token registration
    const tokenTimer = setTimeout(async () => {
      try {
        const provider = typeof (connector as any)?.getProvider === 'function'
          ? ((await (connector as any).getProvider()) as any)
          : ((window as any)?.ethereum ?? null)
        await watchArcToken('USDC', provider, false, targetArcChain.testnet ? 'testnet' : 'mainnet')
        hasAttemptedTokenWatch.current = true
      } catch (err) {
        console.debug('[useAutoSwitchArcChain] Auto-watch USDC skipped:', err)
      }
    }, 1000)

    return () => clearTimeout(tokenTimer)
  }, [isConnected, chainId, connector])

  return {
    isWrongNetwork: Boolean(isConnected && chainId && chainId !== targetArcChain.id),
    currentChainId: chainId,
    targetChainId: targetArcChain.id,
    switchToArc: handleSwitchToArc,
    switchToArcTestnet: handleSwitchToArc, // Backward compatibility alias
  }
}
