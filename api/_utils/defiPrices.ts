import { MAINNET_NETWORKS } from '../../src/config/networks/mainnetNetworks.js'
import { defiFetch, forced, sharedRead } from './defiRead.js'

const MAX_AGE = 300_000
const RETENTION = 86_400_000

export async function tokenPrice(chainId: number, address: string, refresh = forced()) {
  const id = `${chainId}:${address.toLowerCase()}`
  const record = await sharedRead(`arcis:token_prices:v1:${id}`, refresh, async () => {
    const res = await defiFetch(`https://api.morpho.org/v0/tokens/${id}/price`)
    if (!res.ok) throw new Error('Price unavailable.')
    const { data } = await res.json()
    const timestamp = Number(data?.timestamp) * 1000
    const age = Date.now() - timestamp
    if (data?.chain_id !== chainId || data.address?.toLowerCase() !== address.toLowerCase() ||
        !Number.isFinite(data.price) || data.price <= 0 || !Number.isFinite(age) || age < 0 || age > RETENTION ||
        typeof data.provider !== 'string' || !data.provider.trim()) {
      throw new Error('Unverified price.')
    }
    return { chainId, address, price: data.price, timestamp, source: 'Morpho / ' + data.provider }
  }, { budget: 3000, retain: RETENTION })
  const ageMs = Date.now() - record.data.timestamp
  const fresh = ageMs >= 0 && ageMs <= MAX_AGE && !record.missing.length
  return { ...record.data, ageMs, fresh, attemptedAt: record.attemptedAt, fetchedAt: record.fetchedAt }
}

export async function arcPrices(refresh: boolean) {
  const tokens = Object.entries(MAINNET_NETWORKS.Arc.tokens).filter((entry): entry is [string, string] => Boolean(entry[1]))
  const results = await Promise.allSettled(tokens.map(([, address]) => tokenPrice(5042, address, refresh)))
  const data: Record<string, number> = {}
  const prices = results.map((result, i) => {
    const [symbol, address] = tokens[i]
    if (result.status === 'rejected') return { symbol, address, chainId: 5042, fresh: false, price: null }
    if (result.value.fresh) data[symbol.toUpperCase()] = result.value.price
    return { symbol, ...result.value }
  })
  return { data, prices }
}
