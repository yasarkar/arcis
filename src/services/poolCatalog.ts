export interface CatalogSource {
  name: string
  attemptedAt: number
  fetchedAt: number | null
  missing: string[]
}

export function currentUsd(value: number | null, expiresAt?: number) {
  return expiresAt == null || Date.now() < expiresAt ? value : null
}

export type CatalogRows<T> = T[] & { sources: CatalogSource[] }

export async function readPoolCatalog<T>(
  field: 'vaults' | 'markets',
  chain: 'Arc',
  refresh: boolean,
  stage: 'base' | 'details',
  normalize: (rows: unknown[]) => T[],
  signal?: AbortSignal
): Promise<CatalogRows<T>> {
  const params = new URLSearchParams({ chain, action: field, stage })
  if (refresh) params.set('refresh', 'true')
  const route = field === 'vaults' ? 'earn' : 'borrow'
  const timeout = AbortSignal.timeout(13000)
  const res = await fetch(`/api/${route}?${params}`, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    ...(refresh ? { cache: 'no-store' } : {}),
  })
  if (!res.ok) throw new Error(`${field} unavailable.`)
  const json = await res.json()
  if (!json?.success || !Array.isArray(json[field])) throw new Error('Incomplete catalog.')
  const sources: CatalogSource[] = Array.isArray(json.sources) ? json.sources : []
  return Object.assign(normalize(json[field]), { sources })
}
