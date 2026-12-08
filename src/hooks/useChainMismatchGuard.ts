import { useCallback, useMemo, useState } from 'react'
import type { Chain } from 'viem'
import { useAccount } from 'wagmi'
import { ensureNetwork, resolveChain, type ChainSwitchResult } from '../services/chainSwitchService'

export interface ChainMismatchEvaluation {
  targetChain: Chain | null
  isWrongChain: boolean
}

/**
 * Pure predicate deciding whether an EVM wallet must switch before executing
 * an action targeting `targetChain`. Returns false when disabled (e.g. Circle
 * UCW/Passkey), disconnected, or targeting a non-EVM chain.
 */
export function evaluateChainMismatch(opts: {
  targetChain: string | number | Chain | null | undefined
  currentChainId?: number
  isConnected: boolean
  enabled?: boolean
}): ChainMismatchEvaluation {
  const { targetChain, currentChainId, isConnected, enabled = true } = opts
  if (targetChain === null || targetChain === undefined || targetChain === '') {
    return { targetChain: null, isWrongChain: false }
  }
  if (typeof targetChain === 'string') {
    const lower = targetChain.toLowerCase()
    if (lower.includes('solana') || lower.includes('injective')) {
      return { targetChain: null, isWrongChain: false }
    }
  }
  const resolved = resolveChain(targetChain) ?? null
  const isWrongChain = Boolean(
    enabled &&
      isConnected &&
      currentChainId &&
      resolved &&
      currentChainId !== resolved.id
  )
  return { targetChain: resolved, isWrongChain }
}

export interface UseChainMismatchGuardOptions {
  targetChain: string | number | Chain | null | undefined
  enabled?: boolean
}

export interface ChainMismatchGuard {
  targetChain: Chain | null
  currentChainId: number | undefined
  isWrongChain: boolean
  isSwitching: boolean
  switchError: string | null
  clearSwitchError: () => void
  triggerSwitch: () => Promise<ChainSwitchResult>
}

/**
 * Shared guard for action surfaces (Bridge, Send, Swap, Pools) to detect
 * EVM chain mismatch and switch on CTA click without duplicating wallet logic.
 */
export function useChainMismatchGuard({
  targetChain,
  enabled = true,
}: UseChainMismatchGuardOptions): ChainMismatchGuard {
  const { isConnected, chainId: currentChainId, connector } = useAccount()
  const [isSwitching, setIsSwitching] = useState(false)
  const [switchError, setSwitchError] = useState<string | null>(null)

  const { targetChain: resolvedTarget, isWrongChain } = useMemo(
    () =>
      evaluateChainMismatch({
        targetChain,
        currentChainId,
        isConnected,
        enabled,
      }),
    [targetChain, currentChainId, isConnected, enabled]
  )

  const clearSwitchError = useCallback(() => setSwitchError(null), [])

  const triggerSwitch = useCallback(async (): Promise<ChainSwitchResult> => {
    if (!isConnected) {
      return { success: false, error: 'Wallet is not connected.' }
    }
    if (!resolvedTarget) {
      return { success: false, error: 'Target network could not be resolved.' }
    }
    setIsSwitching(true)
    setSwitchError(null)
    try {
      const provider = typeof (connector as any)?.getProvider === 'function'
        ? ((await (connector as any).getProvider()) as any)
        : (typeof window !== 'undefined' ? (window as any).ethereum : null)
      const res = await ensureNetwork(resolvedTarget, provider)
      if (!res.success && !res.isCanceled) {
        setSwitchError(res.error || `Failed to switch to ${resolvedTarget.name}.`)
      }
      return res
    } catch (err: any) {
      const message = err?.message || `Failed to switch to ${resolvedTarget.name}.`
      setSwitchError(message)
      return { success: false, error: message }
    } finally {
      setIsSwitching(false)
    }
  }, [isConnected, resolvedTarget, connector])

  return {
    targetChain: resolvedTarget,
    currentChainId,
    isWrongChain,
    isSwitching,
    switchError,
    clearSwitchError,
    triggerSwitch,
  }
}
