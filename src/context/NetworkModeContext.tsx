import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { APP_ENV, type NetworkMode } from '../config/networks/networkRegistry'
import { clearAllAppInputs } from '../utils/inputClearer'

export type { NetworkMode }

export const NETWORK_MODE_STORAGE_KEY = 'arcis_network_mode'

export interface NetworkModeContextValue {
  mode: NetworkMode
  isTestnet: boolean
  isMainnet: boolean
  setMode: (next: NetworkMode) => void
}

function readInitialNetworkMode(): NetworkMode {
  if (typeof window === 'undefined') return APP_ENV
  try {
    const stored = window.localStorage.getItem(NETWORK_MODE_STORAGE_KEY)
    if (stored === 'testnet' || stored === 'mainnet') return stored
  } catch {
    // Storage access can fail in restricted browser contexts; fall back to env default.
  }
  return APP_ENV
}

const DEFAULT_CONTEXT: NetworkModeContextValue = {
  mode: APP_ENV,
  isTestnet: APP_ENV === 'testnet',
  isMainnet: APP_ENV === 'mainnet',
  setMode: () => {},
}

const NetworkModeContext = createContext<NetworkModeContextValue>(DEFAULT_CONTEXT)

export function NetworkModeProvider({
  children,
  initialMode,
}: {
  children?: ReactNode
  initialMode?: NetworkMode
}) {
  const [mode, setModeState] = useState<NetworkMode>(() => initialMode ?? readInitialNetworkMode())

  const setMode = useCallback((next: NetworkMode) => {
    setModeState((prev) => {
      if (prev === next) return prev
      try {
        window.localStorage.setItem(NETWORK_MODE_STORAGE_KEY, next)
      } catch {
        // Ignore storage write errors so switching still works in memory.
      }
      clearAllAppInputs()
      return next
    })
  }, [])

  const value = useMemo<NetworkModeContextValue>(
    () => ({
      mode,
      isTestnet: mode === 'testnet',
      isMainnet: mode === 'mainnet',
      setMode,
    }),
    [mode, setMode]
  )

  return <NetworkModeContext.Provider value={value}>{children}</NetworkModeContext.Provider>
}

export function useNetworkMode(): NetworkModeContextValue {
  return useContext(NetworkModeContext)
}
