// Which token an Arc Mainnet contract address is. Anyone can deploy a token whose symbol reads "USDC",
// so icons, symbol prices and trust are decided by the address, never by the symbol a contract returns.
import { MAINNET_NETWORKS } from './networks/mainnetNetworks'
import { getTokenIcon } from './tokenIcons'

export interface TokenRef {
  symbol: string
  address?: string | null
  logoUri?: string | null
}

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

const SYMBOL_BY_ADDRESS = new Map(
  Object.entries(MAINNET_NETWORKS.Arc?.tokens ?? {})
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .map(([symbol, address]) => [address.toLowerCase(), symbol])
)
const foldSymbol = (symbol: string) => symbol.normalize('NFKC').replace(/[\p{C}\p{Z}\p{M}]/gu, '').toUpperCase()
const REGISTERED_SYMBOLS = new Set([...SYMBOL_BY_ADDRESS.values()].map(foldSymbol))

/** The registry's symbol for this address, or null when the address is not one of ours. */
export function registeredSymbol(address?: string | null): string | null {
  return SYMBOL_BY_ADDRESS.get(String(address ?? '').trim().toLowerCase()) ?? null
}

/** The token carries the name of a registered token at another address. */
export function impersonatesToken(token: TokenRef): boolean {
  return !registeredSymbol(token.address) && REGISTERED_SYMBOLS.has(foldSymbol(token.symbol))
}

/** Registered here, or listed with a logo by the provider, which looks it up by address. */
export function isVerifiedToken(token: TokenRef): boolean {
  if (registeredSymbol(token.address)) return true
  return Boolean(token.address && token.logoUri) && !impersonatesToken(token)
}

/** Undefined means: draw the neutral initials, never the icon of the token it is named after. */
export function resolveTokenIcon(token: TokenRef): string | undefined {
  if (!isVerifiedToken(token)) return undefined
  return token.logoUri || getTokenIcon(registeredSymbol(token.address) ?? undefined)
}

/** Live prices are keyed by symbol, so only a registered address may use them. */
export function registeredTokenPrice(
  address: string | null | undefined,
  prices?: Record<string, number | undefined> | null
): number | null {
  const symbol = registeredSymbol(address)
  if (!symbol || !prices) return null
  const price = prices[symbol] ?? prices[symbol.toUpperCase()] ?? (symbol === 'EURC' ? prices.EUR : undefined)
  return typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : null
}

/** Undeployed vault cash. It has no collateral address; a real collateral named "idle" has one. */
export function isIdleAllocation(entry: { asset: string; assetAddress?: string | null }): boolean {
  const address = String(entry.assetAddress ?? '').trim().toLowerCase()
  return entry.asset.trim().toLowerCase() === 'idle' && (!address || address === ZERO_ADDRESS)
}

/** One symbol can name several tokens: a verified one represents it in a filter list. */
export function preferVerifiedToken(current: TokenRef | undefined, next: TokenRef): TokenRef {
  return current && (isVerifiedToken(current) || !isVerifiedToken(next)) ? current : next
}

export function shortTokenAddress(address?: string | null): string {
  const value = String(address ?? '').trim()
  if (!value) return 'no address'
  return value.length < 12 ? value : `${value.slice(0, 6)}…${value.slice(-4)}`
}
