// src/utils/address.ts
// Canonical address helpers shared by query cache keys and RPC reads.

/**
 * Canonical, case-insensitive form of a wallet address.
 *
 * Checksummed and lowercase spellings of the same address must always resolve to one cache
 * entry; otherwise a prefetch and its consumer would each fetch the same data.
 */
export function normalizeWalletAddress(address: string | null | undefined): string {
  return (address ?? '').trim().toLowerCase()
}

export const SOLANA_BASE58_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
export const SOLANA_TX_SIGNATURE_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/
export const INJECTIVE_BECH32_PATTERN = /^inj1[02-9ac-hj-np-z]{38,}$/
export const INJECTIVE_COSMOS_TX_PATTERN = /^[a-fA-F0-9]{64}$/

export function isValidSolanaAddress(addr: string): boolean {
  return SOLANA_BASE58_PATTERN.test(addr.trim())
}

export function isValidInjectiveAddress(addr: string): boolean {
  return INJECTIVE_BECH32_PATTERN.test(addr.trim())
}

export function isValidSolanaTxSignature(sig: string): boolean {
  return SOLANA_TX_SIGNATURE_PATTERN.test(sig.trim())
}

export function isValidInjectiveCosmosTxHash(hash: string): boolean {
  return INJECTIVE_COSMOS_TX_PATTERN.test(hash.trim())
}

/**
 * Formats a wallet address for display as `0x1234...5678` (first 6 chars, `...`, last 4 chars).
 * Consistent display format across all login methods (Google/UCW, Passkey/MSCA, EVM).
 */
export function formatDisplayAddress(address: string | null | undefined): string {
  if (!address) return ''
  const trimmed = address.trim()
  if (trimmed.length <= 10) return trimmed
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`
}

