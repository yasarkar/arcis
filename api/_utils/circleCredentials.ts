import type { NetworkMode } from '../../src/config/networks/shared.js'

export function circleApiKeyName(mode: NetworkMode) {
  return mode === 'mainnet' ? 'CIRCLE_MAINNET_API_KEY' : 'CIRCLE_TESTNET_API_KEY'
}

export function getCircleApiKey(mode: NetworkMode): string {
  return globalThis.process?.env?.[circleApiKeyName(mode)]?.trim() ?? ''
}
