// api/__tests__/x402LedgerRemote.test.ts
// What the ledger helpers make of the answers of a shared store, also of a lost one.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  kvConfirmPendingProviderSettlement,
  kvListOpenSettlements,
  kvUpdateProviderLedger,
} from '../_utils/redisStorage'

const PROVIDER = `0x${'4'.repeat(40)}`
const KEY = `arcis:x402:provider:{${PROVIDER}}`
const ledger = { totalCallsServed: 1, totalUsdcEarned: 0.02, unclaimedEarningsUsdc: 0.015, pendingUsdc: 0, withdrawnUsdc: 0.005 }

/** Answers the store's requests in order; `null` is a lost answer. */
function stubStore(answers: unknown[]) {
  const store = vi.fn(async () => {
    const answer = answers.shift()
    if (answer === null) throw new Error('connection reset')
    return Response.json({ result: answer })
  })
  vi.stubGlobal('fetch', store)
  return store
}

describe('the ledger on a shared store', () => {
  beforeEach(() => {
    vi.stubEnv('KV_REST_API_URL', 'https://store.test')
    vi.stubEnv('KV_REST_API_TOKEN', 'test-token')
    vi.stubEnv('REDIS_URL', '')
    vi.stubEnv('KV_URL', '')
    vi.stubEnv('NODE_ENV', 'production')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  const withdrawal = () => ({ withdrawMicros: 5000, idempotencyKey: `arcis:x402:ledger-op:{${PROVIDER}}:withdraw:${crypto.randomUUID()}` })

  it('reads a duplicate on the repeat as proof that the lost first request was applied', async () => {
    const store = stubStore([null, JSON.stringify({ status: 'duplicate', ledger })])
    expect(await kvUpdateProviderLedger(KEY, withdrawal())).toEqual({ status: 'updated', ledger })
    expect(store).toHaveBeenCalledTimes(2)
  })

  it('claims nothing when both answers are lost, and never repeats a change without an id', async () => {
    stubStore([null, null])
    expect(await kvUpdateProviderLedger(KEY, withdrawal())).toEqual({ status: 'unavailable' })
    const store = stubStore([null])
    expect(await kvUpdateProviderLedger(KEY, { withdrawMicros: 5000 })).toEqual({ status: 'unavailable' })
    expect(store).toHaveBeenCalledTimes(1)
  })

  it('refuses an operation id that belongs to another provider', async () => {
    const store = stubStore([])
    const foreign = `arcis:x402:ledger-op:{0x${'5'.repeat(40)}}:withdraw:${crypto.randomUUID()}`
    expect(await kvUpdateProviderLedger(KEY, { withdrawMicros: 5000, idempotencyKey: foreign })).toEqual({ status: 'unavailable' })
    expect(store).not.toHaveBeenCalled()
  })

  it('reports a transfer that another payment already used', async () => {
    stubStore(['transfer_used'])
    const pendingKey = `arcis:x402:pending:{${PROVIDER}}:0x${'6'.repeat(64)}`
    expect(await kvConfirmPendingProviderSettlement(KEY, pendingKey, crypto.randomUUID(), undefined)).toBe('transfer_used')
  })

  it('says so when the open payments cannot be read, instead of finding none', async () => {
    stubStore([null])
    await expect(kvListOpenSettlements(50)).rejects.toThrow('could not be read')
  })
})
