import { defiFetch, incomplete } from './defiRead.js'

export async function collectPages<T>(
  source: string,
  load: (cursor: string | undefined, page: number) => Promise<{ rows: readonly T[]; next: unknown }>,
  limit = 10
) {
  const rows: T[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  for (let page = 1; page <= limit; page++) {
    const result = await load(cursor, page)
    if (!Array.isArray(result.rows)) throw new Error('Invalid provider page.')
    rows.push(...result.rows)
    const next = result.next
    if (next == null || next === false || next === '') return { rows, complete: true }
    if (typeof next !== 'string' || !next.trim() || seen.has(next)) break
    seen.add(next)
    cursor = next
  }
  incomplete(source + ' pagination')
  return { rows, complete: false }
}

export async function morphoPages<T>(path: string, params: Record<string, string>) {
  return collectPages<T>('Morpho', async cursor => {
    const query = new URLSearchParams(params)
    if (cursor) query.set('cursor', cursor)
    const response = await defiFetch('https://api.morpho.org' + path + '?' + query, {
      signal: AbortSignal.timeout(4000),
    })
    if (!response.ok) throw new Error('Morpho page unavailable.')
    const json = await response.json()
    return { rows: json.data, next: json.cursor }
  })
}
