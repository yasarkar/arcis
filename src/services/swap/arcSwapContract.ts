import type { Address, Hex } from 'viem'
import { LIFI_ARC_BASE_ROUTERS } from '../../config/networks/mainnetSwapRoutes.js'
export { LIFI_ARC_BASE_ROUTERS }

export const ARC_SWAP_CHAIN_ID = 5042
export const UNISWAP_ARC_ROUTER = '0x8702463e73f74d0b6765abceb314ef07acb92650'
export const UNISWAP_PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3'
export const DE1_ARC_ROUTER = '0x6352a56caadc4f1e25cd6c75970fa768a3304e64'

export const ARC_SWAP_SOURCES = ['circle', 'uniswap', 'de1'] as const
export const ARC_BASE_SWAP_SOURCES = ['circle', 'lifi'] as const
export type ArcSwapSource = typeof ARC_SWAP_SOURCES[number] | 'lifi'
export type ArcBaseChain = keyof typeof LIFI_ARC_BASE_ROUTERS
export type ExternalSwapSource = Exclude<ArcSwapSource, 'circle'>

export const ARC_SWAP_SOURCE_LABEL: Record<ArcSwapSource, string> = {
  circle: 'Swap router',
  uniswap: 'Uniswap',
  de1: 'De¹',
  lifi: 'LI.FI',
}

export interface ExternalSwapRequest {
  source: ExternalSwapSource
  chain?: ArcBaseChain
  destination?: ArcBaseChain
  tokenIn: Address
  tokenOut: Address
  sender: Address
  recipient: Address
  amount: string
  slippageBps: number
}

export type PermitDetails = {
  details: { token: Address; amount: string; expiration: string; nonce: string }
  spender: Address
  sigDeadline: string
}

export const PERMIT2_TYPES = {
  PermitDetails: [
    { name: 'token', type: 'address' },
    { name: 'amount', type: 'uint160' },
    { name: 'expiration', type: 'uint48' },
    { name: 'nonce', type: 'uint48' },
  ],
  PermitSingle: [
    { name: 'details', type: 'PermitDetails' },
    { name: 'spender', type: 'address' },
    { name: 'sigDeadline', type: 'uint256' },
  ],
} as const

export const PERMIT2_DOMAIN = {
  name: 'Permit2',
  chainId: ARC_SWAP_CHAIN_ID,
  verifyingContract: UNISWAP_PERMIT2,
} as const

export interface SwapRouteFee {
  name: string
  amount: string
  included?: boolean
}

export interface ExternalQuoteDetails {
  quoteId: string
  request: ExternalSwapRequest
  quotedAt: number
  expiresAt: number
  expected: string
  minimum: string
  gasUsdc: string | null
  steps: string[]
  routeKey: string
  tools?: string[]
  bridge?: string
  deliverySeconds?: number
  gasLabel?: string
  fees?: SwapRouteFee[]
  transaction?: { to: Address; data: Hex; value: string; gasLimit?: string }
  permit?: PermitDetails
  ticket?: string
}

export function isSwapSignature(value: unknown): value is Hex {
  return typeof value === 'string' && /^0x[0-9a-f]{130}$/i.test(value)
}
