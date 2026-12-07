import { ALL_NETWORKS } from '../config/networks/networkRegistry.js'

export interface NativeTokenInfo {
  symbol: string
  name: string
  decimals: number
}

/** Native gas token metadata derived from the Master Network Registry */
export const CHAIN_NATIVE_MAP: Record<string, NativeTokenInfo> = {
  ...Object.fromEntries(
    Object.entries(ALL_NETWORKS).map(([key, net]) => [
      key,
      {
        symbol: net.nativeCurrency.symbol,
        name: net.nativeCurrency.name,
        decimals: net.nativeCurrency.decimals,
      },
    ])
  ),
  // Legacy alias for X Layer Testnet
  ...(ALL_NETWORKS.X_Layer_Testnet
    ? {
        OKB_Testnet: {
          symbol: ALL_NETWORKS.X_Layer_Testnet.nativeCurrency.symbol,
          name: ALL_NETWORKS.X_Layer_Testnet.nativeCurrency.name,
          decimals: ALL_NETWORKS.X_Layer_Testnet.nativeCurrency.decimals,
        },
      }
    : {}),
}

// Returns the symbol to be shown in the UI based on the chain name and token.
export function getDisplayTokenSymbol(chain: string, token: string): string {
  if (token === 'NATIVE') {
    return CHAIN_NATIVE_MAP[chain]?.symbol || 'NATIVE'
  }
  return token
}

/**
 * Returns a human-friendly standard name for native gas tokens (e.g. 'Ethereum', 'Avalanche', 'Polygon').
 */
export function getCleanNativeTokenName(symbol: string): string {
  switch (symbol.toUpperCase()) {
    case 'ETH':
      return 'Ethereum'
    case 'AVAX':
      return 'Avalanche'
    case 'POL':
    case 'MATIC':
      return 'Polygon'
    case 'SOL':
      return 'Solana'
    case 'S':
      return 'Sonic'
    case 'SEI':
      return 'Sei'
    case 'CRO':
      return 'Cronos'
    case 'XDC':
      return 'XDC Network'
    case 'MON':
      return 'Monad'
    case 'INJ':
      return 'Injective'
    case 'OKB':
    case 'XLAYER':
    case 'X_LAYER':
      return 'OKB'
    case 'XPL':
      return 'Plasma'
    case 'HYPE':
      return 'HyperEVM'
    case 'PHRS':
      return 'Pharos'
    case 'USDC':
      return 'USD Coin'
    default:
      return 'Native Gas Token'
  }
}

/**
 * Formats a numeric fee value to at most `maxDecimals` (default 6) meaningful digits,
 * stripping floating-point inaccuracies (e.g. 0.15421200000000002 -> 0.154212).
 */
export function formatFeeDecimals(val: number | string | null | undefined, maxDecimals = 6): string {
  if (val === null || val === undefined || val === '') return '0.00'
  const num = typeof val === 'number' ? val : parseFloat(val)
  if (isNaN(num)) return '0.00'
  if (num === 0) return '0.00'

  // Eliminate IEEE-754 precision artifacts by rounding to maxDecimals
  const fixed = Number(num.toFixed(maxDecimals))
  const parts = fixed.toString().split('.')
  if (parts.length === 1) return `${parts[0]}.00`
  if (parts[1].length === 1) return `${parts[0]}.${parts[1]}0`
  return fixed.toString()
}
