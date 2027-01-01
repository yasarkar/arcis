// api/__tests__/x402PaidCallChecks.test.ts
// What must hold before a paid service runs, and who may hold which id in the service registry.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { getAddress, type Hex } from 'viem'
import { GET, POST } from '../_routes/x402'
import { kvGet, kvSet, kvUpdateProviderLedger } from '../_utils/redisStorage'
import * as storage from '../_utils/redisStorage'
import { __resetPlatformStatsForTests, readPlatformStats } from '../_utils/x402Stats'
import { X402_AUTHORIZATION_DOMAIN, PROVIDER_LEDGER_TYPES, SERVICE_REGISTRATION_TYPES, hashServiceManifest } from '../../src/config/x402/authorization'
import { gatewayIndexerManifest } from '../../src/config/x402/manifests/gatewayIndexer'
import { slippageOptimizerManifest } from '../../src/config/x402/manifests/slippageOptimizer'
import { usdcToBaseUnits } from '../../src/config/x402/pricing'
import { CIRCLE_BATCHING_METADATA, EIP3009_TRANSFER_WITH_AUTHORIZATION_TYPES, GATEWAY_BATCHED_DOMAIN } from '../../src/config/x402/schemes'
import { generateLiveServiceData } from '../../src/services/aiServicesDataProvider'
import type { ServiceManifest } from '../../src/types/x402'

const circle = vi.hoisted(() => ({ settle: vi.fn(), verify: vi.fn() }))
vi.mock('@circle-fin/x402-batching/server', () => ({
  BatchFacilitatorClient: vi.fn(function () { return circle }),
}))
const payout = vi.hoisted(() => ({ sendProviderPayout: vi.fn() }))
vi.mock('../_utils/x402Payout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../_utils/x402Payout')>()),
  sendProviderPayout: payout.sendProviderPayout,
}))
vi.mock('../../src/services/aiServicesDataProvider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/services/aiServicesDataProvider')>()),
  generateLiveServiceData: vi.fn(),
}))

const BASE = 'http://localhost:3000/api/x402'
const treasuryKey = generatePrivateKey()
const treasury = privateKeyToAccount(treasuryKey).address
const newHex = () => generatePrivateKey() as Hex
let payer = privateKeyToAccount(generatePrivateKey())
let balance: string | null = '1.000000'
let clientCount = 0
let clientIp = ''

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  POST(new Request(`${BASE}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': clientIp, ...headers }, body: JSON.stringify(body) }))

/** Signs one Gateway authorization and sends it to a service. */
async function pay(manifest: ServiceManifest, nonce = newHex(), validForSeconds = CIRCLE_BATCHING_METADATA.MAX_TIMEOUT_SECONDS + 10) {
  const challenge = await (await GET(new Request(`${BASE}/${manifest.id}`))).json()
  const value = usdcToBaseUnits(manifest.pricing.priceUsdc)
  const validBefore = BigInt(Math.floor(Date.now() / 1000) + validForSeconds)
  const authorization = { from: payer.address, to: treasury, value: BigInt(value), validAfter: 0n, validBefore, nonce }
  const signature = await payer.signTypedData({
    domain: { ...GATEWAY_BATCHED_DOMAIN, verifyingContract: getAddress(GATEWAY_BATCHED_DOMAIN.verifyingContract) },
    types: EIP3009_TRANSFER_WITH_AUTHORIZATION_TYPES,
    primaryType: 'TransferWithAuthorization',
    message: authorization,
  })
  const header = Buffer.from(JSON.stringify({
    x402Version: 2,
    payload: { signature, authorization: { ...authorization, value, validAfter: '0', validBefore: validBefore.toString() } },
    accepted: challenge.requirements.accepts[0],
    resource: challenge.resource,
  })).toString('base64')
  return post(manifest.id, { payload: manifest.examples.request }, { 'Payment-Signature': header })
}

beforeEach(() => {
  vi.clearAllMocks()
  __resetPlatformStatsForTests()
  payer = privateKeyToAccount(generatePrivateKey())
  balance = '1.000000'
  // Every test is its own client, so the limits of one do not reach another.
  clientIp = `203.0.113.${(clientCount += 1)}`
  vi.stubEnv('TRUST_PROXY_HEADERS', 'true')
  circle.verify.mockResolvedValue({ isValid: true })
  circle.settle.mockImplementation(async () => ({ success: true, payer: payer.address, transaction: 'circle-ref', network: 'eip155:5042002' }))
  vi.mocked(generateLiveServiceData).mockResolvedValue({ data: { status: 'LIVE' } } as any)
  vi.stubGlobal('fetch', vi.fn(async () =>
    balance === null
      ? new Response('down', { status: 502 })
      : Response.json({ balances: [{ domain: 26, depositor: payer.address, balance }] })
  ))
  vi.stubEnv('GATEWAY_TESTNET_SETTLE_ENABLED', 'true')
  vi.stubEnv('X402_TESTNET_TREASURY_ADDRESS', treasury)
  vi.stubEnv('X402_TESTNET_TREASURY_PRIVATE_KEY', treasuryKey)
  vi.stubEnv('X402_TESTNET_PAYOUT_ADDRESSES_CONFIRMED', 'true')
  vi.stubEnv('X402_TESTNET_UPSTREAM_HOST_ALLOWLIST', 'api.example.com')
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('a paid call', () => {
  it('accepts one payment for one call, whichever provider serves it', async () => {
    const nonce = newHex()
    expect((await pay(gatewayIndexerManifest, nonce)).status).toBe(200)
    const second = await pay(slippageOptimizerManifest, nonce)
    expect(second.status).toBe(409)
    expect(generateLiveServiceData).toHaveBeenCalledTimes(1)
    expect(circle.settle).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['Circle refuses the authorization', () => circle.verify.mockResolvedValue({ isValid: false, invalidReason: 'invalid_signature' }), 'invalid_signature'],
    ['the balance is too low', () => { balance = '0.002999' }, 'insufficient_balance'],
    ['the balance cannot be read', () => { balance = null }, 'could not be checked'],
  ])('runs no service and counts no service failure when %s', async (_name, arrange, reason) => {
    arrange()
    const nonce = newHex()
    const refused = await pay(gatewayIndexerManifest, nonce)
    expect(refused.status).toBeGreaterThanOrEqual(400)
    expect(await refused.text()).toContain(reason)
    expect(generateLiveServiceData).not.toHaveBeenCalled()
    expect(circle.settle).not.toHaveBeenCalled()
    expect((await readPlatformStats()).byService).toEqual([])

    // Nothing was used, so the same authorization works once the cause is gone.
    circle.verify.mockResolvedValue({ isValid: true })
    balance = '0.003'
    expect((await pay(gatewayIndexerManifest, nonce)).status).toBe(200)
  })

  it('does not count an impossible request as a service failure', async () => {
    vi.mocked(generateLiveServiceData).mockResolvedValue({ data: { status: 'UNAVAILABLE', inputRejected: true, reason: 'Unsupported pair' } } as any)
    expect((await pay(slippageOptimizerManifest)).status).toBe(503)
    expect((await readPlatformStats()).byService).toEqual([])
  })

  it('refuses an authorization that outlives its reservation', async () => {
    expect((await pay(gatewayIndexerManifest, newHex(), 31 * 24 * 60 * 60)).status).toBe(402)
    expect(generateLiveServiceData).not.toHaveBeenCalled()
  })

  it('limits the attempts of one payer', async () => {
    balance = '0'
    const statuses: number[] = []
    for (let attempt = 0; attempt < 31; attempt += 1) statuses.push((await pay(gatewayIndexerManifest)).status)
    expect(statuses.slice(0, 30)).not.toContain(429)
    expect(statuses[30]).toBe(429)
  })
})

describe('the service registry', () => {
  const KEY = 'arcis:x402:custom_manifests'

  function community(id: string, owner: string) {
    return {
      id, version: '1.0.0', name: 'Community service', tagline: 'A community test service', category: 'Arbitrage' as const, engine: 'proxy' as const,
      description: 'Community service used by the registry test.',
      listing: { kind: 'community' as const, ownerAddress: owner, createdAt: Date.now() },
      provider: { name: 'Community Provider', address: owner },
      pricing: { model: 'per_call' as const, priceUsdc: 0.005, maxAmountUsdc: 0.005, protocolFeeBps: 0 },
      accepts: [{ ...gatewayIndexerManifest.accepts[0], payTo: owner, amount: '5000' }],
      serve: { method: 'POST' as const, path: `/api/x402/${id}` },
      upstream: { url: 'https://api.example.com/compute', method: 'POST' as const },
      requestSchema: { type: 'object', additionalProperties: false, required: ['query'], properties: { query: { type: 'string' } } },
      ui: { form: [{ name: 'query', label: 'Query', type: 'string' as const, description: 'Input query', required: true }] },
      examples: { request: { query: 'sample' }, response: { result: 'sample' } },
      healthcheckUrl: '/api/x402/health', tags: ['Community'],
    }
  }

  async function register(id: string, account = payer) {
    const manifest = community(id, account.address)
    const nonce = newHex()
    const deadline = Math.floor(Date.now() / 1000) + 300
    const signature = await account.signTypedData({
      domain: X402_AUTHORIZATION_DOMAIN, types: SERVICE_REGISTRATION_TYPES, primaryType: 'ServiceRegistration',
      message: { owner: account.address, manifestHash: hashServiceManifest(manifest as any), nonce, deadline: BigInt(deadline) },
    })
    return post('services', { manifest, owner: account.address, nonce, deadline, signature })
  }

  beforeEach(async () => {
    await kvSet(KEY, '[]')
  })

  it.each(['constructor', '__proto__', 'services', 'withdraw'])('refuses the id %s', async (id) => {
    expect((await register(id)).status).toBe(400)
    expect(JSON.parse((await kvGet(KEY)) || '[]')).toEqual([])
  })

  it('never publishes the address of a provider\'s own endpoint', async () => {
    const created = await register('hidden-upstream')
    expect(created.status).toBe(201)
    const catalog = await GET(new Request(`${BASE}/services`))
    const text = (await created.text()) + (await catalog.text())
    expect(text).toContain('hidden-upstream')
    expect(text).not.toContain('api.example.com')
    expect(await kvGet(KEY)).toContain('api.example.com')
  })

  it('writes nothing when the stored list cannot be read', async () => {
    await kvSet(KEY, '{broken')
    expect((await register('unread-registry')).status).toBe(503)
    expect(await kvGet(KEY)).toBe('{broken')
  })

  it('keeps entries that are not valid today, and their ids', async () => {
    const owner = privateKeyToAccount(generatePrivateKey())
    const parked = { ...community('parked-service', owner.address), upstream: { url: 'https://removed.example/x', method: 'POST' } }
    await kvSet(KEY, JSON.stringify([parked]))
    expect((await register('parked-service')).status).toBe(409)
    expect((await register('another-service')).status).toBe(201)
    expect(JSON.parse((await kvGet(KEY)) || '[]').map((item: any) => item.id)).toEqual(['another-service', 'parked-service'])
  })

  it('limits the services of one provider and the whole list', async () => {
    const stored = (count: number, owner: string) => JSON.stringify(Array.from({ length: count }, (_, i) => community(`stored-${i}`, owner)))
    await kvSet(KEY, stored(10, payer.address))
    expect((await register('eleventh-service')).status).toBe(409)
    expect((await register('stored-3')).status).toBe(201)
    await kvSet(KEY, stored(200, privateKeyToAccount(generatePrivateKey()).address))
    expect((await register('one-too-many')).status).toBe(409)
  })
})

it('limits registrations per client and hour', async () => {
  const statuses: number[] = []
  for (let attempt = 0; attempt < 21; attempt += 1) statuses.push((await post('services', { manifest: {} })).status)
  expect(statuses.slice(0, 20)).not.toContain(429)
  expect(statuses[20]).toBe(429)
})

describe('a withdrawal whose payout failed', () => {
  async function withdraw(provider: ReturnType<typeof privateKeyToAccount>, nonce: Hex) {
    const deadline = Math.floor(Date.now() / 1000) + 300
    const signature = await provider.signTypedData({
      domain: X402_AUTHORIZATION_DOMAIN, types: PROVIDER_LEDGER_TYPES, primaryType: 'ProviderLedgerAuthorization',
      message: { providerAddress: provider.address, amountMicros: 5000n, nonce, deadline: BigInt(deadline) },
    })
    return post('withdraw', { providerAddress: provider.address, amountUsdc: 0.005, signature, nonce, deadline })
  }

  it('says refunded only when storage confirmed it, and keeps the authorization used otherwise', async () => {
    const provider = privateKeyToAccount(generatePrivateKey())
    const ledgerKey = `arcis:x402:provider:{${provider.address.toLowerCase()}}`
    await kvUpdateProviderLedger(ledgerKey, { calls: 1, earnedMicros: 20_000 })
    payout.sendProviderPayout.mockResolvedValue({ status: 'unconfigured', reason: 'No key.' })
    const original = storage.kvUpdateProviderLedger
    const spy = vi.spyOn(storage, 'kvUpdateProviderLedger').mockImplementation(async (key, change: any) =>
      change.refundWithdrawMicros ? ({ status: 'unavailable' } as any) : original(key, change)
    )
    const nonce = newHex()
    const failed = await withdraw(provider, nonce)
    expect(spy).toHaveBeenCalled()
    expect((await failed.json()).refunded).toBe(false)
    expect((await withdraw(provider, nonce)).status).toBe(409)
  })

  it('applies one ledger operation once, also when it is sent twice', async () => {
    const provider = privateKeyToAccount(generatePrivateKey()).address.toLowerCase()
    const key = `arcis:x402:provider:{${provider}}`
    await kvUpdateProviderLedger(key, { calls: 1, earnedMicros: 20_000 })
    const change = { withdrawMicros: 5000, idempotencyKey: `arcis:x402:ledger-op:{${provider}}:withdraw:${crypto.randomUUID()}` }
    expect((await kvUpdateProviderLedger(key, change)).status).toBe('updated')
    expect((await kvUpdateProviderLedger(key, change)).status).toBe('duplicate')
    expect(JSON.parse((await kvGet(key)) || '{}').unclaimedEarningsUsdc).toBe(0.015)
  })
})
