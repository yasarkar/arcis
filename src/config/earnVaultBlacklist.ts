// src/config/earnVaultBlacklist.ts
// Centralized blocklist for hidden Earn vaults (e.g. internal test stubs on mainnet).
// Add checksummed or lowercase EVM addresses here to hide them across API & UI.

/** Low-TVL threshold below which vaults whose name starts with "Test " are hidden. */
export const TEST_VAULT_MAX_TVL_USD = 1_000

/** Explicitly blacklisted Earn vault contract addresses (normalized to lowercase). */
export const BLACKLISTED_EARN_VAULT_ADDRESSES: ReadonlySet<string> = new Set(
  [
    '0x090bb43bd8dc8e6e4dc2b5570857614ec1fa3add', // Veda "Test Arc USDC"
  ].map((addr) => addr.toLowerCase())
)

/** Returns true when a vault is explicitly blacklisted or is a low-TVL "Test ..." stub. */
export function isHiddenEarnVault(
  address: string,
  name: string,
  totalDeposits: number,
  assetPriceUsd?: number | null
): boolean {
  if (BLACKLISTED_EARN_VAULT_ADDRESSES.has(address.trim().toLowerCase())) return true
  if (!name.trim().toLowerCase().startsWith('test ')) return false
  if (!Number.isFinite(totalDeposits)) return false
  const tvl =
    typeof assetPriceUsd === 'number' && Number.isFinite(assetPriceUsd) && assetPriceUsd > 0
      ? totalDeposits * assetPriceUsd
      : totalDeposits
  return tvl < TEST_VAULT_MAX_TVL_USD
}
