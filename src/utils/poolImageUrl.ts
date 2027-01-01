/**
 * Images that arrive with provider data (token logos, curator pictures) load from the provider's own
 * domains only: any other host would learn the address of every visitor and could swap the picture.
 * Measured 2027-01-01: cdn.morpho.org and images.aave.com.
 */
const IMAGE_DOMAINS = ['morpho.org', 'aave.com']

export function poolImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  try {
    const url = new URL(raw.trim())
    const trusted = IMAGE_DOMAINS.some((domain) => url.hostname === domain || url.hostname.endsWith('.' + domain))
    return url.protocol === 'https:' && !url.port && !url.username && trusted ? url.toString() : null
  } catch {
    return null
  }
}
