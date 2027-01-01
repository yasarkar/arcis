// api/x402.ts
// Vite Dev Server SSR & Vercel Serverless Tollgate Endpoint for x402 AI Services & Nanopayments
// Implements F2 Tollgate Dispatcher, Invariant Guards, EIP-3009 ecrecover verification,
// Two-Phase Settlement (Commit vs Void), and F3 Provider Ledger & Withdrawal.
import { timingSafeEqual } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import {
  getAddress,
  isAddress,
  recoverTypedDataAddress,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem'
import { ARC_TESTNET_TOKENS, arcTestnet } from '../../src/config/arcChain.js'
import { CIRCLE_ENDPOINTS } from '../../src/config/networks/networkRegistry.js'
import {
  PROVIDER_LEDGER_TYPES,
  SERVICE_REGISTRATION_TYPES,
  X402_AUTHORIZATION_DOMAIN,
  hashServiceManifest,
} from '../../src/config/x402/authorization.js'
import { OFFICIAL_MANIFESTS } from '../../src/config/x402/manifests/index.js'
import { splitSettlementAmount, usdcToBaseUnits } from '../../src/config/x402/pricing.js'
import { resolveSettlementRoute, resolveX402TreasuryAddress } from '../../src/config/x402/treasury.js'
import {
  CIRCLE_BATCHING_METADATA,
  DEFAULT_X402_DOMAIN,
  EIP3009_TRANSFER_WITH_AUTHORIZATION_TYPES,
  GATEWAY_BATCHED_DOMAIN,
  GATEWAY_CONTRACTS,
  X402_NETWORKS,
  X402_SCHEMES,
} from '../../src/config/x402/schemes.js'
import { arePayoutAddressesConfirmed, auditManifestPayout } from '../../src/config/x402/payouts.js'
import { generateLiveServiceData } from '../../src/services/aiServicesDataProvider.js'
import { enrichManifestWithLiveStats } from '../../src/services/serviceStats.js'
import type {
  PaymentReceipt,
  ProviderLedger,
  ServiceManifest,
  X402ExecutionReceipt,
  X402PaymentRequirements,
} from '../../src/types/x402.js'
import { readGatewayAvailableMicros } from '../_utils/gatewayBalance.js'
import { createBoundedTtlMap, createBoundedTtlSet } from '../_utils/boundedStore.js'
import { checkRateLimit } from '../_utils/rateLimiter.js'
import { extractTrustedClientIp } from '../_utils/trustedIp.js'
import {
  getStorageDriver,
  kvCreateProviderSettlementIntent,
  kvDelIfValue,
  kvGet,
  kvGetPendingProviderSettlement,
  kvGetStrict,
  kvMarkProviderSettlementAccepted,
  kvRejectProviderSettlementIntent,
  kvSet,
  kvSetIfAbsent,
  kvUpdateProviderLedger,
} from '../_utils/redisStorage.js'
import { readLatencySnapshot } from '../_utils/x402Latency.js'
import { isX402PayoutConfigured, resolveX402TreasurySigner, sendProviderPayout } from '../_utils/x402Payout.js'
import { runReconcileSweep } from '../_utils/x402Reconciler.js'
import { reconcileSettlementByNonce } from '../_utils/x402Settlement.js'
import { readPlatformStats, recordPlatformCall, recordServiceHealthSample } from '../_utils/x402Stats.js'
import { upsertServerHistoryItem } from '../_utils/historyStore.js'

function getEnv(key: string): string {
  const localEnv = (typeof process !== 'undefined' && process.env) || {}
  const globalEnv = (typeof globalThis !== 'undefined' && (globalThis as any).process?.env) || {}
  const val = localEnv[key] || globalEnv[key] || ''
  return String(val).replace(/^["']|["']$/g, '').trim()
}

// In-memory fallback stores for non-KV / isolated environments (audit ARC-008).
// The durable KV reservation is the authoritative replay guard whenever a payment settles; these
// two sets only mirror it in-process, so they expire with the authorization's own validity window
// and drop the oldest writes once their entry budget is reached instead of growing forever.
const nonceStoreOptions = {
  maxEntries: 10_000,
  ttlMs: CIRCLE_BATCHING_METADATA.FULL_VALIDITY_SECONDS * 1000,
  onCapacityEviction: (name: string, evictedKey: string, size: number) => {
    console.warn(`[x402-tollgate] ${name} hit its entry budget and dropped the oldest entry (${evictedKey.slice(0, 80)}); ${size} entries retained. KV remains authoritative.`)
  },
}

const serverNonceStore = createBoundedTtlSet({ name: 'nonce-store', ...nonceStoreOptions })
const serverUsedAuthorizationNonces = createBoundedTtlSet({ name: 'used-authorization-nonce-store', ...nonceStoreOptions })

function providerLedgerKey(providerAddress: string): string {
  return `arcis:x402:provider:{${providerAddress.toLowerCase()}}`
}

// Provider ledger mirror: KV is authoritative, this is a capacity-bounded cache so a long-lived
// process cannot retain one entry per provider address forever (audit ARC-008).
const serverProviderStore = createBoundedTtlMap<{
  totalCallsServed: number
  totalUsdcEarned: number
  unclaimedEarningsUsdc: number
  pendingUsdc: number
  withdrawnUsdc: number
  services?: Record<string, { callsServed?: number; pendingMicros?: number; grossMicros?: number }>
}>({
  name: 'provider-ledger-store',
  maxEntries: 5_000,
  ttlMs: 30 * 24 * 60 * 60 * 1000,
  onCapacityEviction: (name: string, evictedKey: string, size: number) => {
    console.warn(`[x402-tollgate] ${name} hit its entry budget and dropped the oldest provider (${evictedKey}); ${size} entries retained. KV remains authoritative.`)
  },
})

function parseAuthorizationInteger(value: unknown): bigint {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') {
    throw new Error('Invalid authorization integer')
  }
  const text = String(value)
  if (!/^(0|[1-9][0-9]{0,77})$/.test(text)) throw new Error('Invalid authorization integer')
  return BigInt(text)
}

const CUSTOM_MANIFESTS_KEY = 'arcis:x402:custom_manifests'

/** Registry limits. The whole list is one stored value, so its size is bounded too. */
const REGISTRATIONS_PER_HOUR = 20
const MAX_SERVICES_PER_OWNER = 10
const MAX_COMMUNITY_SERVICES = 200
const MAX_REGISTRY_BYTES = 800_000

/** Paid-call attempts per minute, counted before any service or Circle work starts. */
const PAID_CALLS_PER_IP = 60
const PAID_CALLS_PER_PAYER = 30

/** A payment stays reserved as long as its settlement record, and may not be valid for longer. */
const RESERVATION_SECONDS = 30 * 24 * 60 * 60

/** Path segments this API uses itself, so no service can take one as its id. */
const RESERVED_SERVICE_IDS = new Set([
  'config', 'health', 'latency', 'manifests', 'provider', 'reconcile', 'register', 'services', 'stats', 'withdraw',
])

function jsonResponse(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
}

/** Counts one request and answers 429 above the limit, otherwise `null`. */
async function limitRequests(key: string, max: number, windowMs: number): Promise<Response | null> {
  const rate = await checkRateLimit(`x402:${key}`, max, windowMs)
  if (rate.allowed) return null
  return jsonResponse(
    429,
    { success: false, statusCode: 429, error: `Too many requests. Retry in ${rate.retryAfterSeconds}s. Nothing was charged.` },
    { 'Retry-After': String(rate.retryAfterSeconds) }
  )
}

/** The provider's own endpoint is not public: anyone who knows it could call it without paying. */
function withoutUpstream<T extends { upstream?: unknown }>(manifest: T): Omit<T, 'upstream'> {
  const { upstream: _upstream, ...rest } = manifest
  return rest
}

function isGatewayPaymentOption(option: unknown, expectedPayTo: string, amount: string): option is Record<string, any> {
  if (!isRecord(option) || !isRecord(option.extra)) return false
  return option.scheme === X402_SCHEMES.EXACT &&
    option.network === X402_NETWORKS.CAIP2_ARC_TESTNET &&
    typeof option.asset === 'string' && option.asset.toLowerCase() === ARC_TESTNET_TOKENS.USDC.toLowerCase() &&
    typeof option.payTo === 'string' && option.payTo.toLowerCase() === expectedPayTo.toLowerCase() &&
    String(option.amount) === amount &&
    option.maxTimeoutSeconds === CIRCLE_BATCHING_METADATA.MAX_TIMEOUT_SECONDS &&
    option.extra.name === CIRCLE_BATCHING_METADATA.NAME &&
    option.extra.version === CIRCLE_BATCHING_METADATA.VERSION &&
    typeof option.extra.verifyingContract === 'string' &&
    option.extra.verifyingContract.toLowerCase() === GATEWAY_CONTRACTS.testnet.gatewayWallet.toLowerCase()
}

function safeEqualSecret(received: string, expected: string): boolean {
  const receivedBytes = Buffer.from(received)
  const expectedBytes = Buffer.from(expected)
  return receivedBytes.length === expectedBytes.length && timingSafeEqual(receivedBytes, expectedBytes)
}

function pendingSettlementKey(providerAddress: string, nonce: string): string {
  return `arcis:x402:pending:{${providerAddress.toLowerCase()}}:${nonce.toLowerCase()}`
}

function safeChecksumAddress(addr: string): Address {
  try {
    return getAddress(addr.toLowerCase())
  } catch {
    return zeroAddress
  }
}

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasOnlyKeys(value: unknown, allowed: readonly string[]): value is Record<string, any> {
  return isRecord(value) && Object.keys(value).every((key) => allowed.includes(key))
}

function validateSchemaObject(value: unknown): boolean {
  if (!hasOnlyKeys(value, ['type', 'required', 'properties', 'additionalProperties', 'description', 'title'])) return false
  if (value.type !== 'object' || value.additionalProperties !== false) return false
  if (value.required !== undefined && (!Array.isArray(value.required) || value.required.length > 20 || value.required.some((key: unknown) => typeof key !== 'string'))) return false
  if (value.properties !== undefined) {
    if (!isRecord(value.properties) || Object.keys(value.properties).length > 20) return false
    for (const [key, property] of Object.entries(value.properties)) {
      if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key) || !hasOnlyKeys(property, ['type', 'enum', 'minimum', 'maximum', 'description', 'default'])) return false
      if (!['string', 'number', 'integer', 'boolean'].includes(property.type)) return false
      if (property.enum !== undefined && (!Array.isArray(property.enum) || property.enum.length > 50 || property.enum.some((item: unknown) => !['string', 'number', 'boolean'].includes(typeof item)))) return false
      if (property.minimum !== undefined && (typeof property.minimum !== 'number' || !Number.isFinite(property.minimum))) return false
      if (property.maximum !== undefined && (typeof property.maximum !== 'number' || !Number.isFinite(property.maximum))) return false
      if (property.minimum !== undefined && property.maximum !== undefined && property.minimum > property.maximum) return false
      if (property.description !== undefined && (typeof property.description !== 'string' || property.description.length > 500)) return false
    }
  }
  return true
}

function validateUiField(field: unknown, properties: Record<string, any>): boolean {
  if (!hasOnlyKeys(field, ['name', 'label', 'type', 'defaultValue', 'options', 'description', 'required'])) return false
  if (typeof field.name !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(field.name) || !Object.prototype.hasOwnProperty.call(properties, field.name)) return false
  if (typeof field.label !== 'string' || field.label.length > 100 || !['string', 'number', 'select', 'boolean'].includes(field.type)) return false
  if (typeof field.description !== 'string' || field.description.length > 500 || typeof field.required !== 'boolean') return false
  if (field.defaultValue !== undefined && !['string', 'number', 'boolean'].includes(typeof field.defaultValue)) return false
  if (field.options !== undefined) {
    if (!Array.isArray(field.options) || field.options.length === 0 || field.options.length > 50) return false
    if (!field.options.every((option: unknown) => hasOnlyKeys(option, ['label', 'value']) && typeof option.label === 'string' && ['string', 'number', 'boolean'].includes(typeof option.value))) return false
  }
  return true
}

function validateCommunityManifest(value: unknown): value is ServiceManifest {
  try {
    const manifest: any = value
    const topKeys = ['id', 'version', 'name', 'tagline', 'category', 'engine', 'description', 'listing', 'provider', 'pricing', 'accepts', 'serve', 'upstream', 'requestSchema', 'responseSchema', 'ui', 'examples', 'healthcheckUrl', 'agentPrompts', 'tags']
    if (!hasOnlyKeys(manifest, topKeys) || Object.keys(manifest).length < 17 || Object.keys(manifest).some((key) => manifest[key] === undefined)) return false
    if (!isRecord(manifest.listing) || !isRecord(manifest.provider) || !isRecord(manifest.pricing) || !isRecord(manifest.serve) || !isRecord(manifest.upstream) || !isRecord(manifest.ui) || !isRecord(manifest.examples)) return false
    if (!hasOnlyKeys(manifest.listing, ['kind', 'ownerAddress', 'createdAt']) || manifest.listing.kind !== 'community') return false
    if (!hasOnlyKeys(manifest.provider, ['name', 'address'])) return false
    if (!hasOnlyKeys(manifest.pricing, ['model', 'priceUsdc', 'maxAmountUsdc', 'protocolFeeBps']) || manifest.pricing.model !== 'per_call' || manifest.pricing.protocolFeeBps !== 0) return false
    if (!hasOnlyKeys(manifest.serve, ['method', 'path']) || !hasOnlyKeys(manifest.upstream, ['url', 'method'])) return false
    if (!hasOnlyKeys(manifest.ui, ['form']) || !Array.isArray(manifest.ui.form) || manifest.ui.form.length > 20) return false
    if (!Array.isArray(manifest.accepts) || manifest.accepts.length !== 1 || !isRecord(manifest.accepts[0])) return false
    const accepted = manifest.accepts[0]
    if (!hasOnlyKeys(accepted, ['scheme', 'network', 'asset', 'payTo', 'amount', 'maxTimeoutSeconds', 'extra', 'domain'])) return false
    if (!isRecord(accepted.extra) || !isRecord(accepted.domain)) return false
    if (!hasOnlyKeys(accepted.extra, ['name', 'version', 'verifyingContract']) || !hasOnlyKeys(accepted.domain, ['name', 'version', 'chainId', 'verifyingContract'])) return false
    if (typeof accepted.domain.name !== 'string' || typeof accepted.domain.version !== 'string' || typeof accepted.domain.chainId !== 'number' || typeof accepted.domain.verifyingContract !== 'string') return false
    if (typeof accepted.extra.name !== 'string' || typeof accepted.extra.version !== 'string' || typeof accepted.extra.verifyingContract !== 'string') return false
    if (!hasOnlyKeys(manifest.examples, ['request', 'response']) || !isRecord(manifest.examples.request) || !isRecord(manifest.examples.response)) return false
    if (Object.keys(manifest.examples.request).length > 50 || Object.keys(manifest.examples.response).length > 50) return false
    if (!hasOnlyKeys(manifest.ui.form[0] || {}, ['name', 'label', 'type', 'defaultValue', 'options', 'description', 'required']) && manifest.ui.form.length > 0) return false
    if (typeof manifest.id !== 'string' || !/^[a-z0-9][a-z0-9-]{2,63}$/.test(manifest.id)) return false
    // An id such as "constructor" is a property of every object and breaks lookups by id.
    if (manifest.id in Object.prototype || RESERVED_SERVICE_IDS.has(manifest.id)) return false
    if (typeof manifest.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(manifest.version)) return false
    if (typeof manifest.name !== 'string' || manifest.name.trim().length < 2 || manifest.name.length > 100 || manifest.name.includes('<')) return false
    if (typeof manifest.tagline !== 'string' || manifest.tagline.length > 160 || manifest.tagline.includes('<')) return false
    if (typeof manifest.description !== 'string' || manifest.description.length > 2000 || /javascript:/i.test(manifest.description)) return false
    if (!['Arbitrage', 'Liquidity & Routing', 'Yield & Flash-Loan', 'MEV & Security', 'Cross-Chain Gateway', 'Agent & Copilot', 'Automation', 'Risk & Compliance', 'Payments & Invoicing', 'Reporting & Tax', 'Data & Oracles'].includes(manifest.category)) return false
    if (!isAddress(manifest.provider.address) || !isAddress(manifest.listing.ownerAddress) || manifest.provider.address.toLowerCase() !== manifest.listing.ownerAddress.toLowerCase()) return false
    if (typeof manifest.provider.name !== 'string' || manifest.provider.name.trim().length < 2 || manifest.provider.name.length > 100) return false
    if (!Number.isSafeInteger(manifest.listing.createdAt) || manifest.listing.createdAt < 0 || manifest.listing.createdAt > Date.now()) return false
    if (typeof manifest.pricing.priceUsdc !== 'number' || !Number.isFinite(manifest.pricing.priceUsdc) || manifest.pricing.priceUsdc < 0.001 || manifest.pricing.priceUsdc > 1 || Math.round(manifest.pricing.priceUsdc * 1e6) / 1e6 !== manifest.pricing.priceUsdc) return false
    if (typeof manifest.pricing.maxAmountUsdc !== 'number' || !Number.isFinite(manifest.pricing.maxAmountUsdc) || manifest.pricing.maxAmountUsdc !== manifest.pricing.priceUsdc) return false
    if (manifest.engine !== 'proxy' || manifest.serve.method !== 'POST' || manifest.serve.path !== `/api/x402/${manifest.id}` || manifest.upstream.method !== 'POST' || typeof manifest.upstream.url !== 'string' || manifest.upstream.url.length > 2048 || manifest.upstream.url.includes('#') || manifest.upstream.url.includes('\\')) return false
    if (!isSafePublicHttpsUrl(manifest.upstream.url)) return false
    if (!hasOnlyKeys(manifest.requestSchema, ['type', 'required', 'properties', 'additionalProperties', 'description', 'title']) || !validateSchemaObject(manifest.requestSchema) || (manifest.responseSchema !== undefined && (!hasOnlyKeys(manifest.responseSchema, ['type', 'required', 'properties', 'additionalProperties', 'description', 'title']) || !validateSchemaObject(manifest.responseSchema)))) return false
    if ((manifest.requestSchema.required || []).some((key: string) => !Object.prototype.hasOwnProperty.call(manifest.requestSchema.properties || {}, key))) return false
    if (new Set(manifest.requestSchema.required || []).size !== (manifest.requestSchema.required || []).length) return false
    if (Object.keys(manifest.examples.request).some((key) => !Object.prototype.hasOwnProperty.call(manifest.requestSchema.properties || {}, key))) return false
    if (Object.keys(manifest.examples.response).length > 50) return false
    if (!manifest.ui.form.every((field: unknown) => validateUiField(field, manifest.requestSchema.properties || {}))) return false
    if (!Array.isArray(manifest.tags) || manifest.tags.length === 0 || manifest.tags.length > 20 || manifest.tags.some((tag: unknown) => typeof tag !== 'string' || tag.length === 0 || tag.length > 40 || /[\r\n<>]/.test(tag))) return false
    if (manifest.agentPrompts !== undefined && (!Array.isArray(manifest.agentPrompts) || manifest.agentPrompts.length > 20 || manifest.agentPrompts.some((prompt: unknown) => typeof prompt !== 'string' || prompt.length > 300))) return false
    if (manifest.healthcheckUrl !== undefined && (typeof manifest.healthcheckUrl !== 'string' || !/^\/api\/x402\/health(?:\/[a-z0-9-]+)?$/.test(manifest.healthcheckUrl) || manifest.healthcheckUrl.includes('..') || manifest.healthcheckUrl.length > 256)) return false
    if (accepted.scheme !== X402_SCHEMES.EXACT || (accepted.network !== X402_NETWORKS.CAIP2_ARC_TESTNET && accepted.network !== X402_NETWORKS.ARC_TESTNET) || (accepted.asset !== 'USDC' && accepted.asset.toLowerCase() !== ARC_TESTNET_TOKENS.USDC.toLowerCase()) || !isAddress(accepted.payTo) || accepted.payTo.toLowerCase() !== manifest.provider.address.toLowerCase()) return false
    if (accepted.domain.chainId !== arcTestnet.id || accepted.domain.name !== DEFAULT_X402_DOMAIN.name || accepted.domain.version !== DEFAULT_X402_DOMAIN.version || typeof accepted.domain.verifyingContract !== 'string' || accepted.domain.verifyingContract.toLowerCase() !== ARC_TESTNET_TOKENS.USDC.toLowerCase()) return false
    if (accepted.extra.name !== CIRCLE_BATCHING_METADATA.NAME || accepted.extra.version !== CIRCLE_BATCHING_METADATA.VERSION || typeof accepted.extra.verifyingContract !== 'string' || accepted.extra.verifyingContract.toLowerCase() !== GATEWAY_CONTRACTS.testnet.gatewayWallet.toLowerCase()) return false
    if (accepted.amount !== usdcToBaseUnits(manifest.pricing.priceUsdc) || accepted.maxTimeoutSeconds !== CIRCLE_BATCHING_METADATA.MAX_TIMEOUT_SECONDS) return false
    if (JSON.stringify(manifest).length > 50_000) return false
    return true
  } catch {
    return false
  }
}

/** Strips legacy self-declared SLA/verification fields from stored KV community manifests. */
function normalizeStoredCommunityManifest(value: unknown): ServiceManifest | null {
  if (!isRecord(value)) return null
  const { sla: _sla, provider, ...rest } = value
  const cleaned = isRecord(provider)
    ? {
        ...rest,
        provider: {
          ...(typeof provider.name === 'string' ? { name: provider.name } : {}),
          ...(typeof provider.address === 'string' ? { address: provider.address } : {}),
        },
      }
    : value
  return validateCommunityManifest(cleaned) ? cleaned : null
}

function parseStoredCommunityManifests(customList: unknown): ServiceManifest[] {
  if (!Array.isArray(customList)) return []
  return customList
    .map(normalizeStoredCommunityManifest)
    .filter((item): item is ServiceManifest => item !== null)
}

function isPublicIpAddress(address: string): boolean {
  const version = isIP(address)
  if (version === 4) {
    const [a, b, c] = address.split('.').map(Number)
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 0 || b === 168)) ||
      (a === 198 && (b === 18 || b === 19 || c === 51)) ||
      (a === 203 && b === 0 && c === 113) ||
      (a === 255 && b === 255 && c === 255)
    )
  }
  if (version === 6) {
    const normalized = address.toLowerCase().split('%')[0]
    const mappedIpv4 = normalized.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mappedIpv4) return isPublicIpAddress(mappedIpv4[1])
    return /^[23][0-9a-f]{3}:/i.test(normalized) && !normalized.startsWith('2001:db8:') && !normalized.startsWith('2001:0:') && !normalized.startsWith('2002:')
  }
  return false
}

function isSafePublicHttpsUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl)
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.test')) return false
    if (isIP(host) && !isPublicIpAddress(host)) return false
    const allowedHosts = getEnv('X402_TESTNET_UPSTREAM_HOST_ALLOWLIST').split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean)
    return allowedHosts.includes(host)
  } catch {
    return false
  }
}

async function fetchCommunityUpstreamJson(rawUrl: string, requestBody: unknown, headers: Record<string, string>) {
  const url = new URL(rawUrl)
  if (!isSafePublicHttpsUrl(rawUrl)) throw new Error('Community upstream is not allowlisted')
  const serializedBody = JSON.stringify(requestBody)
  return await new Promise<{ ok: boolean; status: number; data: unknown }>((resolve, reject) => {
    const req = httpsRequest(url, {
      method: 'POST',
      headers: { ...headers, 'Content-Length': Buffer.byteLength(serializedBody), 'Accept-Encoding': 'identity' },
      timeout: 10_000,
      lookup: (hostname: string, options: any, callback: (error: Error | null, address?: any, family?: number) => void) => {
        lookup(hostname, { all: true, verbatim: true }).then((addresses) => {
          if (!addresses.length || addresses.some(({ address }) => !isPublicIpAddress(address))) return callback(new Error('Upstream DNS resolved to a non-public address'))
          const chosen = addresses[0]
          if (options?.all) callback(null, [{ address: chosen.address, family: chosen.family }])
          else callback(null, chosen.address, chosen.family)
        }).catch(callback)
      },
    } as any, (res) => {
      const chunks: Buffer[] = []
      let totalBytes = 0
      res.on('data', (chunk: Buffer | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        totalBytes += buffer.length
        if (totalBytes > 1_000_000) return req.destroy(new Error('Upstream response exceeds 1 MB limit'))
        chunks.push(buffer)
      })
      res.on('end', () => {
        let data: unknown
        try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return reject(new Error('Upstream returned invalid JSON')) }
        const status = res.statusCode || 500
        resolve({ ok: status >= 200 && status < 300, status, data })
      })
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error('Community upstream request timed out')))
    req.on('error', reject)
    req.end(serializedBody)
  })
}

function createPaymentRequirements(manifest: ServiceManifest): X402PaymentRequirements {
  const amount = usdcToBaseUnits(manifest.pricing.priceUsdc)
  // A fee-bearing call settles to the protocol treasury; the provider is paid its net earnings on
  // withdrawal. `createSettlementUnavailableResponse` refuses the challenge when the route is null.
  const route = resolveSettlementRoute(manifest)
  const payTo = route?.payTo ?? safeChecksumAddress(manifest.provider.address)
  const verifyingContract = safeChecksumAddress((manifest.accepts[0]?.extra?.verifyingContract as string) || GATEWAY_CONTRACTS.testnet.gatewayWallet)
  return {
    x402Version: 2,
    accepts: [{
      scheme: X402_SCHEMES.EXACT,
      network: X402_NETWORKS.CAIP2_ARC_TESTNET,
      asset: ARC_TESTNET_TOKENS.USDC,
      payTo,
      amount,
      maxTimeoutSeconds: CIRCLE_BATCHING_METADATA.MAX_TIMEOUT_SECONDS,
      extra: { name: CIRCLE_BATCHING_METADATA.NAME, version: CIRCLE_BATCHING_METADATA.VERSION, verifyingContract },
    }],
  }
}

/**
 * Explains why a paid call produced no result. A `native`/`llm` service answers UNAVAILABLE
 * because an input could not be read or the model produced no narrative; without this the caller
 * only sees "no available result" and cannot tell a bad address from a misconfigured model.
 * Only known fields are copied, each bounded, so a service cannot smuggle arbitrary data out.
 */
function createServiceFailureDiagnostics(manifest: ServiceManifest, data: unknown) {
  const source = isRecord(data) ? (data as Record<string, unknown>) : {}
  const unavailable = Array.isArray(source.unavailable)
    ? source.unavailable
        .filter((item): item is string => typeof item === 'string')
        .slice(0, 10)
        .map((item) => item.slice(0, 160))
    : []
  const rawReason =
    typeof source.reason === 'string'
      ? source.reason
      : typeof source.error === 'string'
        ? source.error
        : null
  return {
    serviceId: manifest.id,
    engine: manifest.engine,
    resultStatus: typeof source.status === 'string' ? source.status.slice(0, 40) : null,
    unavailable,
    reason: rawReason ? rawReason.slice(0, 400) : null,
    charged: false,
  }
}

export function isX402ServiceResultAvailable(data: unknown): boolean {
  return Boolean(
    data &&
    typeof data === 'object' &&
    typeof (data as Record<string, unknown>).status === 'string' &&
    (data as Record<string, unknown>).status !== 'UNAVAILABLE'
  )
}

function createUnsettledPaymentResponse(params: {
  manifest: ServiceManifest
  payerAddress: Address
  signature: Hex
  nonce: Hex
  requirements: X402PaymentRequirements
  latencyMs: number
  /** The payee the authorization named (treasury for a fee-bearing service). */
  payTo: Address
  /** Optional sanitized rejection reason reported by Circle Gateway facilitator. */
  reason?: string
}): Response {
  const { manifest, payerAddress, signature, nonce, requirements, latencyMs, payTo, reason } = params
  const cleanReason = typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 240) : undefined
  const providerAddress = safeChecksumAddress(manifest.provider.address)
  const payment: PaymentReceipt = {
    id: `rcpt_${Date.now()}`,
    idempotencyKey: `${manifest.id}:${payerAddress.toLowerCase()}:${nonce}`,
    payer: payerAddress,
    payTo,
    payerAddress,
    providerAddress,
    serviceId: manifest.id,
    serviceVersion: manifest.version,
    amountUsdc: 0,
    authorizedMaxUsdc: manifest.pricing.priceUsdc,
    scheme: 'exact',
    network: arcTestnet.name,
    authorizationSignature: signature,
    protocolFeeUsdc: 0,
    providerEarnedUsdc: 0,
    latencyMs,
    status: 'authorized',
    engineMode: 'gateway_batched',
    gasSponsored: false,
    createdAt: Date.now(),
  }
  return new Response(JSON.stringify({
    statusCode: 503,
    success: false,
    error: cleanReason
      ? `Circle Gateway did not accept the payment (${cleanReason}). No service result or provider credit was recorded.`
      : 'Circle Gateway did not accept the payment. No service result or provider credit was recorded.',
    ...(cleanReason ? { gatewayReason: cleanReason } : {}),
    executionTimeMs: latencyMs,
    costUsdc: 0,
    protocolFeeUsdc: 0,
    providerEarnedUsdc: 0,
    payment,
    requirements,
  }), { status: 503, headers: { 'Content-Type': 'application/json' } })
}

async function findManifest(serviceId: string): Promise<ServiceManifest | null> {
  const official = OFFICIAL_MANIFESTS.find((manifest) => manifest.id === serviceId)
  if (official) return official
  try {
    const customListJson = await kvGet(CUSTOM_MANIFESTS_KEY)
    if (customListJson) {
      const customList: unknown = JSON.parse(customListJson)
      const parsed = parseStoredCommunityManifests(customList)
      const found = parsed.find((item) => item.id === serviceId)
      if (found) return found
    }
  } catch (err) {
    console.warn('[x402-tollgate] Failed to fetch custom manifests:', err)
  }
  return null
}

function create402ChallengeResponse(manifest: ServiceManifest, message = 'Payment Required'): Response {
  const nonceHex: Hex = `0x${Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('')}`
  const price = manifest.pricing.priceUsdc
  const baseUnits = usdcToBaseUnits(price)
  const requirements = createPaymentRequirements(manifest)
  const providerAddr = safeChecksumAddress(manifest.provider.address)
  const recipientAddr = requirements.accepts[0].payTo
  const responseBody = {
    x402Version: 2,
    resource: { url: manifest.serve.path, description: manifest.description, mimeType: 'application/json' },
    error: message,
    statusCode: 402,
    serviceId: manifest.id,
    serviceName: manifest.name,
    pricing: manifest.pricing,
    requirements,
    challenge: {
      statusCode: 402,
      paymentRequired: true,
      token: 'USDC',
      recipient: recipientAddr,
      amountUsdc: price,
      amountUnits: baseUnits.toString(),
      // The payee above is the treasury whenever this is non-zero; the provider earns the rest.
      protocolFeeBps: Math.max(0, Math.trunc(Number(manifest.pricing.protocolFeeBps) || 0)),
      providerAddress: providerAddr,
      feeUsdc: splitSettlementAmount(Number(baseUnits), Number(manifest.pricing.protocolFeeBps) || 0).feeMicros / 1_000_000,
      scheme: requirements.accepts[0].scheme,
      chainId: arcTestnet.id,
      nonce: nonceHex,
      validUntil: Date.now() + CIRCLE_BATCHING_METADATA.MAX_TIMEOUT_SECONDS * 1000,
    },
  }
  const paymentRequiredHeader = Buffer.from(JSON.stringify({
    x402Version: requirements.x402Version,
    resource: responseBody.resource,
    accepts: requirements.accepts,
  })).toString('base64')
  return new Response(JSON.stringify(responseBody), {
    status: 402,
    headers: {
      'Content-Type': 'application/json',
      'PAYMENT-REQUIRED': paymentRequiredHeader,
      'X-Payment-Required': 'true',
      'X-Payment-Token': 'USDC',
      'X-Payment-Amount': price.toString(),
      'X-Payment-Recipient': recipientAddr,
      'X-Payment-Scheme': requirements.accepts[0].scheme,
      'X-Payment-ChainId': arcTestnet.id.toString(),
      'X-Payment-Nonce': nonceHex,
    },
  })
}

function hasValidReconciliationSecret(req: Request): boolean {
  const expectedSecret = getEnv('X402_TESTNET_RECONCILIATION_SECRET')
  const suppliedSecret = req.headers.get('x-x402-reconciliation-secret') || ''
  const authorization = req.headers.get('authorization') || ''
  const providedSecret = suppliedSecret || (authorization.startsWith('Bearer ') ? authorization.slice(7) : '')
  return Boolean(expectedSecret && providedSecret && safeEqualSecret(providedSecret, expectedSecret))
}

async function reconcileGatewaySettlement(req: Request, match: RegExpMatchArray): Promise<Response> {
  if (!hasValidReconciliationSecret(req)) {
    return new Response(JSON.stringify({ success: false, error: 'Reconciliation is unavailable without valid internal authorization.' }), { status: 403, headers: { 'Content-Type': 'application/json' } })
  }
  const result = await reconcileSettlementByNonce(match[1], match[2])
  return new Response(JSON.stringify(result.body), { status: result.status, headers: { 'Content-Type': 'application/json' } })
}

/** Public, secret-free settlement configuration for the buyer readiness panel. */
function createX402ConfigResponse(): Response {
  const settlementEnabled = getEnv('GATEWAY_TESTNET_SETTLE_ENABLED').toLowerCase() === 'true'
  const storageDriver = getStorageDriver()
  const reconciliationConfigured = getEnv('X402_TESTNET_RECONCILIATION_SECRET').length >= 32
  const payoutsConfirmed = arePayoutAddressesConfirmed()
  const payoutIssues = OFFICIAL_MANIFESTS
    .map((manifest) => {
      const audit = auditManifestPayout(manifest)
      return audit.usable
        ? null
        : { serviceId: manifest.id, address: manifest.provider.address, reason: audit.reason || 'unusable payout address' }
    })
    .filter((issue): issue is { serviceId: string; address: string; reason: string } => issue !== null)
  const intervalMinutes = Math.max(
    1,
    Math.min(1440, parseInt(getEnv('X402_TESTNET_RECONCILE_INTERVAL_MINUTES') || '5', 10) || 5)
  )

  return new Response(
    JSON.stringify({
      success: true,
      protocol: 'x402-Gateway-V1',
      network: { name: arcTestnet.name, chainId: arcTestnet.id },
      chainId: arcTestnet.id,
      settlementEnabled,
      payoutsConfirmed,
      payoutsReady: payoutsConfirmed && payoutIssues.length === 0,
      payoutIssues,
      protocolFee: {
        bps: Math.max(0, ...OFFICIAL_MANIFESTS.map((manifest) => manifest.pricing.protocolFeeBps ?? 0)),
        treasuryAddress: resolveX402TreasuryAddress(),
        treasuryConfigured: resolveX402TreasuryAddress() !== null,
        treasuryPayoutsConfigured: isX402PayoutConfigured(),
      },
      storage: { driver: storageDriver, shared: storageDriver !== 'memory' },
      reconciliation: {
        configured: reconciliationConfigured,
        enabled: getEnv('X402_TESTNET_RECONCILE_ENABLED').toLowerCase() !== 'false',
        intervalMinutes,
      },
      facilitator: { network: 'testnet', host: new URL(CIRCLE_ENDPOINTS.gateway.testnet).host },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
  )
}

/**
 * Refuses to start a payment when configured settlement cannot safely complete.
 * Returns null while settlement is off (the existing 503-on-settle path stays authoritative).
 */
function createSettlementUnavailableResponse(manifest: ServiceManifest): Response | null {
  if (getEnv('GATEWAY_TESTNET_SETTLE_ENABLED').toLowerCase() !== 'true') return null

  // A fee-bearing call pays the treasury, so there must be a treasury (and a key able to pay
  // providers out of it). Without both, refuse before the payer signs anything.
  const route = resolveSettlementRoute(manifest)
  if (!route) {
    const feeBps = Math.max(0, Math.trunc(Number(manifest.pricing.protocolFeeBps) || 0))
    return new Response(
      JSON.stringify({
        success: false,
        statusCode: 503,
        status: 'treasury_unconfigured',
        error: `Settlement is unavailable for ${manifest.id}: it charges a ${feeBps / 100}% protocol fee but no usable treasury address is configured (X402_TESTNET_TREASURY_ADDRESS).`,
      }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    )
  }
  if (route.feeBps > 0 && !isX402PayoutConfigured()) {
    const signer = resolveX402TreasurySigner()
    return new Response(
      JSON.stringify({
        success: false,
        statusCode: 503,
        status: 'treasury_payout_unconfigured',
        error: `Settlement is unavailable for ${manifest.id}: provider payouts from the treasury cannot be signed. ${'reason' in signer ? signer.reason : ''}`.trim(),
      }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    )
  }

  const audit = auditManifestPayout(manifest)
  if (!audit.usable) {
    return new Response(
      JSON.stringify({
        success: false,
        statusCode: 503,
        status: 'payout_address_unusable',
        error: `Settlement is unavailable for ${manifest.id}: its provider payout address cannot receive funds (${audit.reason}).`,
      }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    )
  }

  if (!arePayoutAddressesConfirmed()) {
    return new Response(
      JSON.stringify({
        success: false,
        statusCode: 503,
        status: 'payout_addresses_unconfirmed',
        error: 'Settlement is paused until the operator confirms the provider payout addresses (X402_TESTNET_PAYOUT_ADDRESSES_CONFIRMED=true).',
      }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    )
  }

  return null
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const pathname = url.pathname
  const reconcileMatch = pathname.match(/\/provider\/([^/]+)\/reconcile\/([^/]+)/)
  if (reconcileMatch) return new Response(JSON.stringify({ success: false, error: 'Reconciliation requires an authorized POST request.' }), { status: 405, headers: { 'Content-Type': 'application/json' } })
  if (/\/x402\/config\/?$/.test(pathname)) return createX402ConfigResponse()
  // Protocol-wide paid-call totals. Public and identical for every caller, so it is edge-cached:
  // one invocation per cache window instead of one per visitor.
  if (/\/x402\/stats\/?$/.test(pathname)) {
    const snapshot = await readPlatformStats()
    const cacheable = snapshot.source !== 'unavailable'
    return new Response(JSON.stringify({ success: true, ...snapshot }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': cacheable
          ? 'public, max-age=0, s-maxage=15, stale-while-revalidate=45'
          : 'no-store',
      },
    })
  }
  // One shared latency reading for the AI Services hero card. Public and identical for every
  // caller, so it is edge-cached like the stats snapshot instead of being measured per visitor.
  if (/\/x402\/latency\/?$/.test(pathname)) {
    const snapshot = await readLatencySnapshot()
    const cacheable = snapshot.source !== 'unavailable'
    return new Response(JSON.stringify({ success: true, ...snapshot }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': cacheable
          ? 'public, max-age=0, s-maxage=15, stale-while-revalidate=45'
          : 'no-store',
      },
    })
  }
  if (pathname.endsWith('/services') || pathname.endsWith('/manifests')) {
    let allManifests = [...OFFICIAL_MANIFESTS]
    try {
      const customListJson = await kvGet(CUSTOM_MANIFESTS_KEY)
      if (customListJson) {
        const customList: unknown = JSON.parse(customListJson)
        if (Array.isArray(customList)) allManifests = [...allManifests, ...parseStoredCommunityManifests(customList)]
      }
    } catch (err) {
      // Best-effort read: an unreadable community-manifest list only means the catalog is served
      // with official services only, so it is logged and the request continues.
      console.warn('[x402-tollgate] Community manifest list could not be read; serving official services only:', err)
    }
    const stats = await readPlatformStats()
    const enrichedServices = allManifests.map((manifest) => withoutUpstream(enrichManifestWithLiveStats(manifest, stats)))
    return new Response(JSON.stringify({ success: true, protocol: 'x402-Gateway-V1', chainId: arcTestnet.id, gasToken: arcTestnet.nativeCurrency.symbol, count: enrichedServices.length, services: enrichedServices }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  if (pathname.endsWith('/health')) {
    return new Response(JSON.stringify({ status: 'healthy', protocol: 'x402-Gateway-V1', network: arcTestnet.name, chainId: arcTestnet.id, timestamp: Date.now() }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  // Per-service readiness. The manifest advertises `/api/x402/health/:id`; before this it
  // fell through to the 402 challenge, so a probe could never reveal a service that would
  // answer UNAVAILABLE (a paid `llm` service without its server credential, for example).
  const healthMatch = pathname.match(/\/x402\/health\/([a-z0-9-]+)\/?$/)
  if (healthMatch) {
    const manifest = await findManifest(healthMatch[1])
    if (!manifest) {
      return new Response(JSON.stringify({ success: false, error: `Service "${healthMatch[1]}" not found`, statusCode: 404 }), { status: 404, headers: { 'Content-Type': 'application/json' } })
    }
    const settlementEnabled = getEnv('GATEWAY_TESTNET_SETTLE_ENABLED').toLowerCase() === 'true'
    const settlementUnavailable = createSettlementUnavailableResponse(manifest)
    const payout = auditManifestPayout(manifest)
    const payoutConfirmed = arePayoutAddressesConfirmed()
    const checks = [
      { id: 'manifest', ok: true, detail: 'Service manifest is registered.' },
      { id: 'payout', ok: payout.usable, detail: payout.usable ? 'Provider payout address can receive USDC.' : payout.reason || 'Provider payout address is unusable.' },
      { id: 'payout-confirmation', ok: !settlementEnabled || payoutConfirmed, detail: payoutConfirmed ? 'Operator confirmed the provider payout addresses.' : settlementEnabled ? 'X402_TESTNET_PAYOUT_ADDRESSES_CONFIRMED is not set.' : 'Settlement is disabled; payout confirmation applies once enabled.' },
      ...(settlementEnabled
        ? [{ id: 'settlement-route', ok: !settlementUnavailable, detail: settlementUnavailable ? 'Treasury or payout signer is not configured for fee settlement.' : 'Settlement route is ready.' }]
        : []),
      ...(manifest.engine === 'llm'
        ? [{ id: 'llm-credentials', ok: Boolean(getEnv('OPENROUTER_API_KEY')), detail: getEnv('OPENROUTER_API_KEY') ? 'LLM credentials are configured.' : 'OPENROUTER_API_KEY is missing.' }]
        : []),
    ]
    const ready = checks.every((check) => check.ok)
    // These checks never reach a provider's own endpoint, so they say nothing about its uptime.
    if (manifest.engine !== 'proxy') await recordServiceHealthSample(manifest.id, ready)
    return new Response(
      JSON.stringify({
        success: true,
        serviceId: manifest.id,
        engine: manifest.engine,
        status: ready ? 'ready' : 'degraded',
        checks,
        settlementEnabled,
        timestamp: Date.now(),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
    )
  }
  const providerMatch = pathname.match(/\/provider\/([^/]+)/)
  if (providerMatch?.[1]) {
    const rawAddr = providerMatch[1]
    if (!isAddress(rawAddr)) return new Response(JSON.stringify({ error: 'Invalid provider address' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
    const providerAddr = safeChecksumAddress(rawAddr).toLowerCase()
    let stats = serverProviderStore.get(providerAddr)
    try {
      const kvData = await kvGet(providerLedgerKey(providerAddr))
      if (kvData) stats = JSON.parse(kvData)
    } catch (err) {
      // Best-effort read: the same provider stats were just read from the in-memory mirror, so a
      // missing/corrupt durable ledger degrades the response to those numbers instead of failing.
      console.warn('[x402-tollgate] Provider ledger could not be read from storage; using the in-memory mirror:', err)
    }
    // The atomic provider ledger carries a per-service dimension (`services`). Rows are reported
    // from that map only — never by copying the wallet-wide total onto every listed service.
    const serviceRows = Object.entries(stats?.services || {})
      .map(([serviceId, row]) => ({
        serviceId,
        callsServed: Math.max(0, Math.trunc(Number(row?.callsServed) || 0)),
        grossUsdc: Number(((Math.max(0, Math.trunc(Number(row?.grossMicros) || 0))) / 1_000_000).toFixed(6)),
        pendingUsdc: Number(((Math.max(0, Math.trunc(Number(row?.pendingMicros) || 0))) / 1_000_000).toFixed(6)),
      }))
      .filter((row) => /^[a-z0-9-]{1,100}$/.test(row.serviceId))
      .sort((a, b) => b.callsServed - a.callsServed || a.serviceId.localeCompare(b.serviceId))

    const ledger: ProviderLedger = {
      providerAddress: safeChecksumAddress(providerAddr),
      services: serviceRows,
      totalCallsServed: Number(stats?.totalCallsServed) || 0,
      totalUsdcEarned: Number(stats?.totalUsdcEarned) || 0,
      pendingUsdc: stats?.pendingUsdc || 0,
      availableUsdc: stats?.unclaimedEarningsUsdc || 0,
      withdrawnUsdc: stats?.withdrawnUsdc || 0,
    }
    return new Response(JSON.stringify({ success: true, ledger }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  const serviceId = pathname.split('/').filter(Boolean).pop()
  if (serviceId) {
    const manifest = await findManifest(serviceId)
    if (manifest) {
      // Refuse before a payer signs anything: a challenge for a service that cannot settle would
      // spend the payer's signature on a payment that is guaranteed to be rejected.
      const unavailable = createSettlementUnavailableResponse(manifest)
      if (unavailable) return unavailable
      return create402ChallengeResponse(manifest, 'Payment Required. Unpaid probe returned requirements.')
    }
  }
  return new Response(JSON.stringify({ error: 'Endpoint not found', statusCode: 404 }), { status: 404, headers: { 'Content-Type': 'application/json' } })
}

export async function POST(req: Request): Promise<Response> {
  const startTime = performance.now()
  const pathname = new URL(req.url).pathname
  const reconcileMatch = pathname.match(/\/provider\/([^/]+)\/reconcile\/([^/]+)/)
  if (reconcileMatch) return reconcileGatewaySettlement(req, reconcileMatch)

  // One sweep, for an external scheduler (Vercel Cron or any authorized caller).
  if (/\/x402\/reconcile\/?$/.test(pathname)) {
    if (!hasValidReconciliationSecret(req)) {
      return new Response(JSON.stringify({ success: false, error: 'Reconciliation is unavailable without valid internal authorization.' }), { status: 403, headers: { 'Content-Type': 'application/json' } })
    }
    const summary = await runReconcileSweep()
    return new Response(JSON.stringify({ success: true, summary }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
  }

  if (pathname.endsWith('/services') || pathname.endsWith('/register')) {
    try {
      const limited = await limitRequests(`register:${extractTrustedClientIp(req)}`, REGISTRATIONS_PER_HOUR, 60 * 60_000)
      if (limited) return limited
      const body: any = await req.json()
      if (!isRecord(body) || Object.keys(body).some((key) => !['manifest', 'owner', 'nonce', 'deadline', 'signature'].includes(key))) return new Response(JSON.stringify({ success: false, error: 'Unexpected registration fields are not allowed' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      const { manifest, owner: rawOwner, nonce: registrationNonce, deadline: rawDeadline, signature: registrationSignature } = body
      if (manifest !== undefined && !validateCommunityManifest(manifest)) return new Response(JSON.stringify({ success: false, error: 'Invalid or unsafe community manifest' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      if (manifest === undefined) return new Response(JSON.stringify({ success: false, error: 'Invalid or unsafe community manifest' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      if (!isAddress(rawOwner) || !registrationNonce || !/^0x[0-9a-fA-F]{64}$/.test(registrationNonce) || !/^0x[0-9a-fA-F]{130}$/.test(registrationSignature || '')) return new Response(JSON.stringify({ success: false, error: 'A valid provider registration signature is required' }), { status: 401, headers: { 'Content-Type': 'application/json' } })
      const owner = safeChecksumAddress(rawOwner)
      const deadline = Number(rawDeadline)
      if (!Number.isSafeInteger(deadline) || deadline <= Math.floor(Date.now() / 1000) || deadline > Math.floor(Date.now() / 1000) + 15 * 60) return new Response(JSON.stringify({ success: false, error: 'Registration signature has expired or has an invalid deadline' }), { status: 401, headers: { 'Content-Type': 'application/json' } })
      if (owner.toLowerCase() !== manifest.listing.ownerAddress.toLowerCase() || owner.toLowerCase() !== manifest.provider.address.toLowerCase()) return new Response(JSON.stringify({ success: false, error: 'Registration owner must match the service owner and provider address' }), { status: 401, headers: { 'Content-Type': 'application/json' } })
      let recoveredOwner: Address
      try {
        recoveredOwner = await recoverTypedDataAddress({ domain: X402_AUTHORIZATION_DOMAIN, types: SERVICE_REGISTRATION_TYPES, primaryType: 'ServiceRegistration', message: { owner, manifestHash: hashServiceManifest(manifest), nonce: registrationNonce, deadline: BigInt(deadline) }, signature: registrationSignature })
      } catch {
        return new Response(JSON.stringify({ success: false, error: 'Invalid registration signature' }), { status: 401, headers: { 'Content-Type': 'application/json' } })
      }
      if (recoveredOwner.toLowerCase() !== owner.toLowerCase()) return new Response(JSON.stringify({ success: false, error: 'Registration signer does not own this provider address' }), { status: 401, headers: { 'Content-Type': 'application/json' } })

      const lockKey = 'arcis:x402:custom-manifests:lock'
      const lockToken = `${owner.toLowerCase()}:${manifest.id}:${registrationNonce.toLowerCase()}`
      const lockResult = await kvSetIfAbsent(lockKey, lockToken, 60)
      if (lockResult !== 'acquired') return new Response(JSON.stringify({ success: false, error: lockResult === 'exists' ? 'Service registry is busy; retry shortly' : 'Shared registry storage is unavailable' }), { status: lockResult === 'exists' ? 409 : 503, headers: { 'Content-Type': 'application/json' } })
      const nonceKey = `arcis:x402:registration-nonce:${owner.toLowerCase()}:${registrationNonce.toLowerCase()}`
      try {
        if (OFFICIAL_MANIFESTS.some((item) => item.id === manifest.id)) return new Response(JSON.stringify({ success: false, error: 'Official service IDs cannot be registered as community services' }), { status: 409, headers: { 'Content-Type': 'application/json' } })
        // The stored list is written back whole, so it must be read for certain. Entries that are not
        // valid today (a host taken off the allowlist, for example) keep their place and their owner.
        let existing: unknown[] = []
        try {
          const savedJson = await kvGetStrict(CUSTOM_MANIFESTS_KEY)
          const parsed: unknown = savedJson ? JSON.parse(savedJson) : []
          if (!Array.isArray(parsed)) throw new Error('The stored registry is not a list')
          existing = parsed
        } catch (err) {
          console.error('[x402-tollgate] Service registry could not be read; registration refused:', err)
          return jsonResponse(503, { success: false, error: 'The service registry could not be read; nothing was registered. Retry shortly.' })
        }
        const ownerOf = (item: unknown) =>
          isRecord(item) && isRecord(item.listing) && typeof item.listing.ownerAddress === 'string' ? item.listing.ownerAddress.toLowerCase() : null
        const sameId = existing.filter((item) => isRecord(item) && item.id === manifest.id)
        if (sameId.some((item) => ownerOf(item) !== owner.toLowerCase())) return new Response(JSON.stringify({ success: false, error: 'This service ID belongs to another provider' }), { status: 409, headers: { 'Content-Type': 'application/json' } })
        const others = existing.filter((item) => !sameId.includes(item))
        const next = [manifest, ...others]
        const serialized = JSON.stringify(next)
        if (others.filter((item) => ownerOf(item) === owner.toLowerCase()).length >= MAX_SERVICES_PER_OWNER) {
          return jsonResponse(409, { success: false, error: `One provider can list at most ${MAX_SERVICES_PER_OWNER} services` })
        }
        if (next.length > MAX_COMMUNITY_SERVICES || Buffer.byteLength(serialized) > MAX_REGISTRY_BYTES) {
          return jsonResponse(409, { success: false, error: 'The service registry is full' })
        }
        const reserved = await kvSetIfAbsent(nonceKey, '1', Math.max(1, deadline - Math.floor(Date.now() / 1000)))
        if (reserved !== 'acquired') return new Response(JSON.stringify({ success: false, error: reserved === 'exists' ? 'Registration nonce was already used' : 'Shared nonce-protection storage is unavailable' }), { status: reserved === 'exists' ? 409 : 503, headers: { 'Content-Type': 'application/json' } })
        const driver = getStorageDriver()
        const persisted = await kvSet(CUSTOM_MANIFESTS_KEY, serialized)
        if (!persisted && driver !== 'memory') {
          await kvDelIfValue(nonceKey, '1')
          return new Response(JSON.stringify({ success: false, error: 'Shared manifest storage is unavailable; registration was not confirmed' }), { status: 503, headers: { 'Content-Type': 'application/json' } })
        }
        return new Response(JSON.stringify({ success: true, manifest: withoutUpstream(manifest), persisted, storageMode: persisted ? 'shared' : 'process-local-development' }), { status: 201, headers: { 'Content-Type': 'application/json' } })
      } finally {
        await kvDelIfValue(lockKey, lockToken)
      }
    } catch (err: any) {
      return new Response(JSON.stringify({ success: false, error: err.message || 'Service registration failed' }), { status: 500, headers: { 'Content-Type': 'application/json' } })
    }
  }

  if (pathname.endsWith('/withdraw')) {
    try {
      const body: any = await req.json()
      if (!isRecord(body) || Object.keys(body).some((key) => !['providerAddress', 'amountUsdc', 'signature', 'nonce', 'deadline'].includes(key))) return new Response(JSON.stringify({ success: false, error: 'Invalid withdrawal payload' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      const { providerAddress, amountUsdc, signature, nonce, deadline } = body
      if (!isAddress(providerAddress) || typeof amountUsdc !== 'number' || !Number.isFinite(amountUsdc) || amountUsdc <= 0 || amountUsdc > 1_000_000 || Math.round(amountUsdc * 1e6) / 1e6 !== amountUsdc) return new Response(JSON.stringify({ success: false, error: 'Invalid withdrawal payload. Amount must be positive and have at most 6 decimal places.' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      if (!signature || !/^0x[0-9a-fA-F]{130}$/.test(signature) || typeof nonce !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(nonce)) return new Response(JSON.stringify({ success: false, error: 'A valid provider ledger signature and nonce are required' }), { status: 401, headers: { 'Content-Type': 'application/json' } })
      const lower = safeChecksumAddress(providerAddress).toLowerCase()
      const resolvedDeadline = Number(deadline)
      if (!Number.isSafeInteger(resolvedDeadline) || resolvedDeadline <= Math.floor(Date.now() / 1000) || resolvedDeadline > Math.floor(Date.now() / 1000) + 15 * 60) return new Response(JSON.stringify({ success: false, error: 'Withdrawal authorization has expired or has an invalid deadline' }), { status: 401, headers: { 'Content-Type': 'application/json' } })
      const recovered = await recoverTypedDataAddress({ domain: X402_AUTHORIZATION_DOMAIN, types: PROVIDER_LEDGER_TYPES, primaryType: 'ProviderLedgerAuthorization', message: { providerAddress: lower as Address, amountMicros: BigInt(Math.round(amountUsdc * 1_000_000)), nonce: nonce as Hex, deadline: BigInt(resolvedDeadline) }, signature: signature as Hex })
      if (recovered.toLowerCase() !== lower) return new Response(JSON.stringify({ success: false, error: 'Withdrawal signer does not match the provider address' }), { status: 401, headers: { 'Content-Type': 'application/json' } })
      const nonceKey = `arcis:x402:withdrawal-nonce:${lower}:${nonce.toLowerCase()}`
      const reservation = await kvSetIfAbsent(nonceKey, '1', Math.max(1, resolvedDeadline - Math.floor(Date.now() / 1000)))
      if (reservation !== 'acquired') return new Response(JSON.stringify({ success: false, error: reservation === 'exists' ? 'Withdrawal nonce was already used' : 'Shared nonce-protection storage is unavailable' }), { status: reservation === 'exists' ? 409 : 503, headers: { 'Content-Type': 'application/json' } })
      // One id per attempt: the same authorization may be tried again after a refund.
      const operationId = crypto.randomUUID()
      const update = await kvUpdateProviderLedger(providerLedgerKey(lower), {
        withdrawMicros: Math.round(amountUsdc * 1_000_000),
        idempotencyKey: `arcis:x402:ledger-op:{${lower}}:withdraw:${operationId}`,
      })
      if (update.status === 'unavailable') {
        // The ledger update may have committed even if its response was lost; retain the nonce
        // reservation so a retry cannot withdraw twice. The id below finds the operation in storage.
        console.error('[x402-tollgate] Withdrawal reservation has no confirmed result; check the ledger', { provider: lower, amountUsdc, operationId })
        return new Response(JSON.stringify({ success: false, error: 'Shared atomic ledger storage is unavailable; authorization nonce remains reserved to prevent replay' }), { status: 503, headers: { 'Content-Type': 'application/json' } })
      }
      if (update.status === 'insufficient') return new Response(JSON.stringify({ success: false, error: 'Insufficient unclaimed earnings' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      if (update.status !== 'updated' || !update.ledger) {
        return new Response(JSON.stringify({ success: false, error: 'Ledger update was not confirmed' }), { status: 503, headers: { 'Content-Type': 'application/json' } })
      }
      serverProviderStore.set(lower, update.ledger)

      // The ledger reservation above only marks the earnings as claimed. Fee-bearing calls settled
      // to the treasury, so the money becomes real here: the treasury pays the provider on-chain.
      const amountMicros = Math.round(amountUsdc * 1_000_000)
      const payout = await sendProviderPayout({ provider: safeChecksumAddress(providerAddress), amountMicros })
      if (payout.status === 'paid') {
        return new Response(JSON.stringify({ success: true, providerAddress: safeChecksumAddress(providerAddress), amountUsdc, remainingBalanceUsdc: update.ledger.unclaimedEarningsUsdc, totalWithdrawnUsdc: update.ledger.withdrawnUsdc, settlementStatus: 'treasury_payout', txHash: payout.txHash, treasuryAddress: payout.treasuryAddress, message: 'Treasury paid the withdrawal on Arc Testnet.', timestamp: Date.now() }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }

      if (payout.status === 'unknown') {
        // The transfer may have landed. Keep both the ledger reservation and the nonce so nothing
        // can be paid twice; the provider must reconcile the tx before retrying.
        return new Response(JSON.stringify({
          success: false,
          error: 'Treasury payout was submitted but not confirmed on Arc Testnet. Do not retry this authorization; reconcile the payout transaction before withdrawing again.',
          statusCode: 503,
          settlementStatus: 'treasury_payout_unknown',
          txHash: payout.txHash,
          authorizationNonce: nonce.toLowerCase(),
        }), { status: 503, headers: { 'Content-Type': 'application/json' } })
      }

      // Nothing left the treasury: give the reserved earnings back and free the nonce so the
      // provider can retry once payouts are configured (or after a definitive on-chain failure).
      const refund = await kvUpdateProviderLedger(providerLedgerKey(lower), {
        refundWithdrawMicros: amountMicros,
        idempotencyKey: `arcis:x402:ledger-op:{${lower}}:refund:${operationId}`,
      })
      const refunded = refund.status === 'updated'
      const refundedLedger = refunded ? refund.ledger : update.ledger
      serverProviderStore.set(lower, refundedLedger)
      // Without a confirmed refund the balance may still be reserved, so the nonce stays used.
      if (refunded) await kvDelIfValue(nonceKey, '1')
      else console.error('[x402-tollgate] Withdrawal refund after a failed treasury payout has no confirmed result; check the ledger', { provider: lower, amountMicros, operationId, payoutStatus: payout.status })
      const reason = payout.status === 'unconfigured' ? payout.reason : payout.error
      return new Response(JSON.stringify({
        success: false,
        statusCode: 503,
        settlementStatus: payout.status === 'unconfigured' ? 'treasury_payout_unconfigured' : 'treasury_payout_failed',
        error: `No USDC left the treasury, so nothing was withdrawn. ${refunded ? '' : 'The reserved balance could not be confirmed as returned and needs an operator check. '}${reason}`.trim(),
        remainingBalanceUsdc: refundedLedger.unclaimedEarningsUsdc,
        refunded,
      }), { status: payout.status === 'unconfigured' ? 503 : 502, headers: { 'Content-Type': 'application/json' } })
    } catch (err: any) {
      return new Response(JSON.stringify({ success: false, error: err.message || 'Provider ledger operation failed' }), { status: 500, headers: { 'Content-Type': 'application/json' } })
    }
  }

  const serviceId = pathname.split('/').filter(Boolean).pop()
  if (!serviceId) return new Response(JSON.stringify({ error: 'Missing service ID', statusCode: 400 }), { status: 400, headers: { 'Content-Type': 'application/json' } })
  const manifest = await findManifest(serviceId)
  if (!manifest) return new Response(JSON.stringify({ error: `Service "${serviceId}" not found`, statusCode: 404 }), { status: 404, headers: { 'Content-Type': 'application/json' } })
  const settlementUnavailable = createSettlementUnavailableResponse(manifest)
  if (settlementUnavailable) return settlementUnavailable
  const requiredBaseUnits = usdcToBaseUnits(manifest.pricing.priceUsdc)
  const providerChecksum = safeChecksumAddress(manifest.provider.address)
  const verifyingContract = safeChecksumAddress((manifest.accepts[0]?.extra?.verifyingContract as string) || GATEWAY_CONTRACTS.testnet.gatewayWallet)
  const requirements = createPaymentRequirements(manifest)
  // The payee the payer signs for: the treasury on a fee-bearing service, the provider otherwise.
  const settlementRoute = resolveSettlementRoute(manifest)
  const settlementRecipient = settlementRoute?.payTo ?? safeChecksumAddress(manifest.provider.address)
  const amountMicros = Number(requiredBaseUnits)
  const feeSplit = splitSettlementAmount(amountMicros, settlementRoute?.feeBps ?? 0)
  const protocolFeeUsdc = feeSplit.feeMicros / 1_000_000
  const providerEarnedUsdc = feeSplit.providerMicros / 1_000_000
  const facilitatorRequirements = {
    scheme: X402_SCHEMES.EXACT,
    network: X402_NETWORKS.CAIP2_ARC_TESTNET,
    asset: ARC_TESTNET_TOKENS.USDC,
    payTo: settlementRecipient,
    amount: requiredBaseUnits,
    maxTimeoutSeconds: CIRCLE_BATCHING_METADATA.MAX_TIMEOUT_SECONDS,
    extra: { name: CIRCLE_BATCHING_METADATA.NAME, version: CIRCLE_BATCHING_METADATA.VERSION, verifyingContract },
  }

  let bodyJson: Record<string, any> = {}
  try {
    const parsed: unknown = await req.json()
    if (isRecord(parsed)) bodyJson = parsed
  } catch {
    // Best-effort: a non-JSON body leaves bodyJson empty and the schema check below rejects it with
    // a 400, so this is not a swallowed failure — the caller is told the payload is invalid.
  }
  const requestPayload = isRecord(bodyJson.payload) ? bodyJson.payload : bodyJson
  const payloadProperties = isRecord(manifest.requestSchema?.properties) ? manifest.requestSchema.properties : {}
  const payloadRequired = Array.isArray(manifest.requestSchema?.required) ? manifest.requestSchema.required : []
  if (!isRecord(requestPayload) || Object.keys(requestPayload).length > 50 || (manifest.requestSchema?.additionalProperties === false && Object.keys(requestPayload).some((key) => !Object.prototype.hasOwnProperty.call(payloadProperties, key))) || payloadRequired.some((key: string) => !Object.prototype.hasOwnProperty.call(requestPayload, key))) {
    return new Response(JSON.stringify({ success: false, error: 'Request payload does not match the service schema', statusCode: 400 }), { status: 400, headers: { 'Content-Type': 'application/json' } })
  }
  for (const [key, value] of Object.entries(requestPayload)) {
    const property = payloadProperties[key]
    if (!isRecord(property)) return new Response(JSON.stringify({ success: false, error: `Unknown request field: ${key}`, statusCode: 400 }), { status: 400, headers: { 'Content-Type': 'application/json' } })
    const validType = property.type === 'integer' ? Number.isSafeInteger(value) : property.type === 'number' ? typeof value === 'number' && Number.isFinite(value) : typeof value === property.type
    if (!validType || (property.enum && (!Array.isArray(property.enum) || !property.enum.includes(value))) || (typeof value === 'number' && ((typeof property.minimum === 'number' && value < property.minimum) || (typeof property.maximum === 'number' && value > property.maximum))) || (typeof value === 'string' && (value.length > 4096 || (typeof property.pattern === 'string' && !new RegExp(property.pattern).test(value))))) {
      return new Response(JSON.stringify({ success: false, error: `Request field does not match the service schema: ${key}`, statusCode: 400 }), { status: 400, headers: { 'Content-Type': 'application/json' } })
    }
  }
  const rawAuthHeader = req.headers.get('payment-signature') || req.headers.get('authorization')
  if (rawAuthHeader) {
    const limited = await limitRequests(`pay:ip:${extractTrustedClientIp(req)}`, PAID_CALLS_PER_IP, 60_000)
    if (limited) return limited
  }
  let signature: Hex | null = null
  let payerAddress: Address | null = null
  let nonce: Hex | null = null
  let explicitValidBefore: bigint | null = null
  let validBefore = 0n
  let validAfter: bigint | null = null
  let acceptedPaymentOption: Record<string, any> | undefined
  let paymentResource: Record<string, any> | undefined
  let authFieldsMalformed = false
  if (rawAuthHeader) {
    try {
      let headerStr = rawAuthHeader.trim()
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(headerStr) || headerStr.length % 4 === 1) throw new Error('Invalid base64 payment header')
      const decodedBytes = Buffer.from(headerStr, 'base64')
      if (decodedBytes.toString('base64').replace(/=+$/, '') !== headerStr.replace(/=+$/, '')) throw new Error('Non-canonical base64 payment header')
      headerStr = decodedBytes.toString('utf8')
      const parsed = JSON.parse(headerStr)
      const auth = parsed?.payload?.authorization
      if (!isRecord(parsed) || parsed.x402Version !== 2 || !isRecord(parsed.payload) || !isRecord(auth) || !hasOnlyKeys(parsed, ['x402Version', 'payload', 'accepted', 'resource']) || !hasOnlyKeys(parsed.payload, ['signature', 'authorization']) || !hasOnlyKeys(auth, ['from', 'to', 'value', 'validAfter', 'validBefore', 'nonce']) || typeof parsed.payload.signature !== 'string') throw new Error('Malformed x402 v2 payment payload')
      signature = parsed.payload.signature as Hex
      if (isAddress(auth.from)) payerAddress = safeChecksumAddress(auth.from)
      else throw new Error('Invalid payer address')
      nonce = typeof auth.nonce === 'string' ? auth.nonce as Hex : null
      validAfter = parseAuthorizationInteger(auth.validAfter)
      explicitValidBefore = parseAuthorizationInteger(auth.validBefore)
      if (auth.to?.toLowerCase() !== settlementRecipient.toLowerCase() || parseAuthorizationInteger(auth.value) !== BigInt(requiredBaseUnits)) throw new Error('Payment authorization does not match price/recipient')
      if (!isGatewayPaymentOption(parsed.accepted, settlementRecipient, requiredBaseUnits)) throw new Error('Accepted payment option does not match the Arc Testnet challenge')
      if (!isRecord(parsed.resource) || !hasOnlyKeys(parsed.resource, ['url', 'description', 'mimeType']) || parsed.resource.url !== manifest.serve.path || parsed.resource.description !== manifest.description || parsed.resource.mimeType !== 'application/json') throw new Error('Payment resource does not match this service')
      acceptedPaymentOption = parsed.accepted
      paymentResource = parsed.resource
    } catch {
      authFieldsMalformed = true
    }
  }
  if (explicitValidBefore !== null) validBefore = explicitValidBefore
  const now = BigInt(Math.floor(Date.now() / 1000))
  if (authFieldsMalformed || !signature || !/^0x[0-9a-fA-F]{130}$/.test(signature) || !payerAddress || !nonce || !/^0x[0-9a-fA-F]{64}$/.test(nonce) || validAfter === null || explicitValidBefore === null || validAfter < 0n || validAfter > now || explicitValidBefore <= now || explicitValidBefore <= validAfter || explicitValidBefore < now + BigInt(CIRCLE_BATCHING_METADATA.MIN_AUTH_VALIDITY_SECONDS) || explicitValidBefore > now + BigInt(RESERVATION_SECONDS)) return create402ChallengeResponse(manifest, 'A complete x402 v2 Gateway authorization with sufficient validity is required.')

  const resolvedNonce = nonce
  const candidateDomains = [
    { ...GATEWAY_BATCHED_DOMAIN, verifyingContract: safeChecksumAddress(GATEWAY_CONTRACTS.testnet.gatewayWallet) },
  ]
  let recoveredAddress: Address | null = null
  for (const domain of candidateDomains) {
    try {
      const recovered = await recoverTypedDataAddress({ domain, types: EIP3009_TRANSFER_WITH_AUTHORIZATION_TYPES, primaryType: 'TransferWithAuthorization', message: { from: payerAddress, to: settlementRecipient, value: BigInt(requiredBaseUnits), validAfter: validAfter!, validBefore: explicitValidBefore!, nonce: resolvedNonce }, signature })
      if (recovered.toLowerCase() === payerAddress.toLowerCase()) { recoveredAddress = recovered; break }
    } catch (err) {
      // A failed recovery attempt is expected for the wrong domain; the next candidate is tried and
      // the caller receives an explicit 402 when none recovers the payer.
      console.warn('[x402-tollgate] Signature recovery attempt failed for a candidate domain:', err)
    }
  }
  if (!recoveredAddress) return new Response(JSON.stringify({ error: 'Cryptographic verification failed: signature does not match payer authorization.', statusCode: 402 }), { status: 402, headers: { 'Content-Type': 'application/json' } })
  payerAddress = recoveredAddress

  const nonceIdentity = `${payerAddress.toLowerCase()}:${resolvedNonce.toLowerCase()}`
  const pendingKey = pendingSettlementKey(providerChecksum, resolvedNonce)
  const scopedNonceKey = `arcis:x402:nonce:{${providerChecksum.toLowerCase()}}:${resolvedNonce.toLowerCase()}`
  // One reservation per payer and nonce, for every provider: one authorization pays for one call.
  const reservationKey = `arcis:x402:auth:{${payerAddress.toLowerCase()}}:${resolvedNonce.toLowerCase()}`
  const reservationValue = `${manifest.id}:${providerChecksum.toLowerCase()}`
  const unsettledParams = { manifest, payerAddress, signature, nonce: resolvedNonce, requirements, payTo: settlementRecipient }
  if (!acceptedPaymentOption || !paymentResource) return create402ChallengeResponse(manifest, 'A complete Circle Gateway x402 payment payload is required.')
  if (serverNonceStore.has(nonceIdentity) || serverUsedAuthorizationNonces.has(nonceIdentity)) return new Response(JSON.stringify({ error: 'Nonce replay detected. Authorization signature has already been consumed.', statusCode: 409 }), { status: 409, headers: { 'Content-Type': 'application/json' } })
  if (getEnv('GATEWAY_TESTNET_SETTLE_ENABLED').toLowerCase() !== 'true') return createUnsettledPaymentResponse({ ...unsettledParams, latencyMs: Math.round(performance.now() - startTime), reason: 'gateway settlement is disabled on this server' })
  const limited = await limitRequests(`pay:payer:${payerAddress.toLowerCase()}`, PAID_CALLS_PER_PAYER, 60_000)
  if (limited) return limited
  const reservation = await kvSetIfAbsent(reservationKey, reservationValue, RESERVATION_SECONDS)
  if (reservation !== 'acquired') {
    if (reservation === 'exists') {
      let pending: Awaited<ReturnType<typeof kvGetPendingProviderSettlement>>
      try { pending = await kvGetPendingProviderSettlement(pendingKey) } catch { return new Response(JSON.stringify({ success: false, error: 'Shared settlement storage is unavailable; do not retry this authorization.' }), { status: 503, headers: { 'Content-Type': 'application/json' } }) }
      if (pending?.status === 'pending' && pending.payerAddress === payerAddress.toLowerCase() && pending.serviceId === manifest.id) {
        const pendingSplit = splitSettlementAmount(pending.amountMicros, settlementRoute?.feeBps ?? 0)
        const pendingEarned = pendingSplit.providerMicros / 1_000_000
        const pendingReceipt: PaymentReceipt = { id: `rcpt_${pending.createdAt}`, idempotencyKey: `${manifest.id}:${payerAddress.toLowerCase()}:${resolvedNonce}`, payer: payerAddress, payTo: settlementRecipient, payerAddress, providerAddress: providerChecksum, serviceId: manifest.id, serviceVersion: manifest.version, amountUsdc: pending.amountUsdc, authorizedMaxUsdc: pending.amountUsdc, scheme: 'exact', network: X402_NETWORKS.CAIP2_ARC_TESTNET, authorizationSignature: signature, settlementRef: pending.settlementRef, protocolFeeUsdc: pendingSplit.feeMicros / 1_000_000, providerEarnedUsdc: pendingEarned, latencyMs: 0, status: 'settlement_pending', engineMode: 'gateway_batched', gasSponsored: false, createdAt: pending.createdAt }
        return new Response(JSON.stringify({ statusCode: 200, success: true, error: 'Payment already accepted; Circle batch settlement remains pending. Do not retry.', costUsdc: pending.amountUsdc, protocolFeeUsdc: pendingSplit.feeMicros / 1_000_000, providerEarnedUsdc: pendingEarned, payment: pendingReceipt, requirements }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
    }
    return new Response(JSON.stringify({ error: reservation === 'exists' ? 'Nonce is already being processed, pending reconciliation, or consumed.' : 'Shared replay-protection storage is unavailable.', statusCode: reservation === 'exists' ? 409 : 503 }), { status: reservation === 'exists' ? 409 : 503, headers: { 'Content-Type': 'application/json' } })
  }

  const paymentPayload = {
    x402Version: 2,
    payload: { signature, authorization: { from: payerAddress, to: settlementRecipient, value: requiredBaseUnits, validAfter: validAfter!.toString(), validBefore: validBefore.toString(), nonce: resolvedNonce } },
    accepted: facilitatorRequirements,
    resource: paymentResource,
  }
  // Nothing runs for a payment that cannot settle. Circle's verify checks the authorization but not
  // the payer's balance (an unfunded wallet passed it, measured 2027-01-02), so that is read as well.
  let facilitator: { settle: (payload: any, requirements: any) => Promise<any> }
  try {
    const { BatchFacilitatorClient } = await import('@circle-fin/x402-batching/server')
    const client = new BatchFacilitatorClient({ url: getEnv('GATEWAY_TESTNET_FACILITATOR_URL') || CIRCLE_ENDPOINTS.gateway.testnet })
    facilitator = client
    const [verification, availableMicros] = await Promise.all([
      client.verify(paymentPayload as any, facilitatorRequirements as any),
      readGatewayAvailableMicros(payerAddress),
    ])
    const refusal = verification?.isValid !== true
      ? verification?.invalidReason || 'the authorization was not verified'
      : availableMicros < BigInt(requiredBaseUnits)
        ? 'insufficient_balance'
        : null
    if (refusal) {
      await kvDelIfValue(reservationKey, reservationValue)
      return createUnsettledPaymentResponse({ ...unsettledParams, latencyMs: Math.round(performance.now() - startTime), reason: String(refusal) })
    }
  } catch (error) {
    console.warn('[x402-tollgate] The payment could not be checked with Circle Gateway:', error)
    await kvDelIfValue(reservationKey, reservationValue)
    return createUnsettledPaymentResponse({ ...unsettledParams, latencyMs: Math.round(performance.now() - startTime), reason: 'the payment could not be checked, try again shortly' })
  }

  let serviceData: any = null
  let actionablePayload: any = null
  try {
    if (manifest.engine === 'proxy' && manifest.upstream?.url) {
      const upstreamRes = await fetchCommunityUpstreamJson(manifest.upstream.url, bodyJson.payload || bodyJson, { 'Content-Type': 'application/json', 'X-Payer-Address': payerAddress })
      if (!upstreamRes.ok) throw new Error(`Upstream engine error: HTTP ${upstreamRes.status}`)
      serviceData = upstreamRes.data
    } else {
      const computed = await generateLiveServiceData(manifest, bodyJson.payload || bodyJson)
      serviceData = computed.data
      actionablePayload = computed.actionablePayload
    }
  } catch (error: any) {
    await kvDelIfValue(reservationKey, reservationValue)
    await recordServiceHealthSample(manifest.id, false)
    await recordPlatformCall('failed', {
      providerAddress: providerChecksum,
      nonce: resolvedNonce,
      serviceId: manifest.id,
      latencyMs: Math.round(performance.now() - startTime),
    })
    return new Response(JSON.stringify({ statusCode: 500, success: false, error: `Service compute failed: ${error.message}. Payment authorization voided with 0 charge.`, costUsdc: 0, status: 'voided' }), { status: 500, headers: { 'Content-Type': 'application/json' } })
  }

  if (!isX402ServiceResultAvailable(serviceData)) {
    await kvDelIfValue(reservationKey, reservationValue)
    // A request the service cannot answer (no such pair, same token twice) is not a service fault.
    // Only this app's own services may say so; a community service cannot excuse its own failures.
    if (manifest.listing.kind !== 'official' || serviceData?.inputRejected !== true) {
      await recordServiceHealthSample(manifest.id, false)
      await recordPlatformCall('failed', {
        providerAddress: providerChecksum,
        nonce: resolvedNonce,
        serviceId: manifest.id,
        latencyMs: Math.round(performance.now() - startTime),
      })
    }
    return new Response(JSON.stringify({
      statusCode: 503,
      success: false,
      error: 'The service has no available result to return. The authorization was not settled or charged.',
      executionTimeMs: Math.round(performance.now() - startTime),
      costUsdc: 0,
      data: undefined,
      status: 'voided',
      diagnostics: createServiceFailureDiagnostics(manifest, serviceData),
    }), { status: 503, headers: { 'Content-Type': 'application/json' } })
  }

  const settlementIntent = {
    providerAddress: providerChecksum.toLowerCase(),
    payerAddress: payerAddress.toLowerCase(),
    serviceId: manifest.id,
    amountMicros: Number(requiredBaseUnits),
    amountUsdc: manifest.pricing.priceUsdc,
    // The treasury keeps this share of the gross amount; the provider is credited the remainder.
    feeMicros: feeSplit.feeMicros,
    recipientAddress: settlementRecipient.toLowerCase(),
    // Only a treasury-held share is withdrawable; a direct provider payment is already theirs.
    escrowed: settlementRecipient.toLowerCase() !== providerChecksum.toLowerCase(),
    nonce: resolvedNonce.toLowerCase(),
    status: 'settling' as const,
    createdAt: Date.now(),
  }
  const intentSaved = await kvCreateProviderSettlementIntent(providerLedgerKey(providerChecksum), pendingKey, scopedNonceKey, settlementIntent)
  if (intentSaved !== 'created') {
    if (intentSaved === 'unavailable') await kvDelIfValue(reservationKey, reservationValue)
    return new Response(JSON.stringify({ statusCode: intentSaved === 'duplicate' ? 409 : 503, success: false, error: intentSaved === 'duplicate' ? 'A durable settlement intent already exists for this nonce; do not retry.' : 'Durable settlement storage is unavailable; payment was not submitted to Circle.' }), { status: intentSaved === 'duplicate' ? 409 : 503, headers: { 'Content-Type': 'application/json' } })
  }

  let settlementRef: string | undefined
  let facilitatorAccepted = false
  let facilitatorResponse: any
  try {
    const settleResult = await facilitator.settle(paymentPayload, facilitatorRequirements)
    facilitatorResponse = settleResult
    settlementRef = typeof settleResult?.transaction === 'string' && settleResult.transaction.length > 0 && settleResult.transaction.length <= 256
      ? settleResult.transaction
      : undefined
    facilitatorAccepted = settleResult?.success === true &&
      settleResult?.network === X402_NETWORKS.CAIP2_ARC_TESTNET &&
      (settleResult?.payer === undefined || (typeof settleResult.payer === 'string' && settleResult.payer.toLowerCase() === payerAddress.toLowerCase())) &&
      Boolean(settlementRef)
    if (!facilitatorAccepted) settlementRef = undefined
  } catch (error) {
    console.warn('[x402-tollgate] Facilitator/receipt verification notice:', error)
  }
  if (facilitatorResponse?.success === false) {
    await kvRejectProviderSettlementIntent(pendingKey)
    await kvSet(reservationKey, 'settlement_failed', RESERVATION_SECONDS)
    const gatewayReason =
      typeof facilitatorResponse?.errorReason === 'string' && facilitatorResponse.errorReason.trim()
        ? facilitatorResponse.errorReason.trim()
        : typeof facilitatorResponse?.error === 'string' && facilitatorResponse.error.trim()
          ? facilitatorResponse.error.trim()
          : typeof facilitatorResponse?.message === 'string' && facilitatorResponse.message.trim()
            ? facilitatorResponse.message.trim()
            : undefined
    return createUnsettledPaymentResponse({ ...unsettledParams, latencyMs: Math.round(performance.now() - startTime), reason: gatewayReason })
  }
  if (!facilitatorAccepted || !settlementRef) {
    // Keep the durable nonce intent reserved: Circle may have accepted the transfer despite a
    // network/response failure. Reconciliation can recover it by nonce without a second settle.
    await kvSet(reservationKey, 'settlement_unknown', RESERVATION_SECONDS)
    await recordPlatformCall('failed', {
      providerAddress: providerChecksum,
      nonce: resolvedNonce,
      serviceId: manifest.id,
      latencyMs: Math.round(performance.now() - startTime),
    })
    const unknownReceipt: PaymentReceipt = { id: `rcpt_${Date.now()}`, idempotencyKey: `${manifest.id}:${payerAddress.toLowerCase()}:${resolvedNonce}`, payer: payerAddress, payTo: settlementRecipient, payerAddress, providerAddress: providerChecksum, serviceId: manifest.id, serviceVersion: manifest.version, amountUsdc: 0, authorizedMaxUsdc: manifest.pricing.priceUsdc, scheme: 'exact', network: X402_NETWORKS.CAIP2_ARC_TESTNET, authorizationSignature: signature, protocolFeeUsdc: 0, providerEarnedUsdc: 0, latencyMs: Math.round(performance.now() - startTime), status: 'settlement_pending', engineMode: 'gateway_batched', gasSponsored: false, createdAt: Date.now() }
    return new Response(JSON.stringify({ statusCode: 503, success: false, error: 'Gateway settlement outcome is unknown. Do not retry this authorization; reconcile it by nonce before any further action.', costUsdc: 0, payment: unknownReceipt, requirements }), { status: 503, headers: { 'Content-Type': 'application/json' } })
  }

  const pendingSaved = await kvMarkProviderSettlementAccepted(providerLedgerKey(providerChecksum), pendingKey, settlementRef)
  if (pendingSaved === 'unavailable') {
    await kvSet(reservationKey, `settlement_unknown:${settlementRef}`, RESERVATION_SECONDS)
    await recordPlatformCall('failed', {
      providerAddress: providerChecksum,
      nonce: resolvedNonce,
      serviceId: manifest.id,
      latencyMs: Math.round(performance.now() - startTime),
    })
    console.error('[x402-tollgate] Gateway accepted payment but pending ledger transition failed; reconcile by nonce', { provider: providerChecksum, nonce: resolvedNonce, settlementRef })
    return new Response(JSON.stringify({ statusCode: 503, success: false, error: 'Gateway accepted the payment but durable provider accounting is unavailable. Do not retry; reconcile by nonce before taking action.', settlementRef, costUsdc: 0, requirements }), { status: 503, headers: { 'Content-Type': 'application/json' } })
  }
  // The facilitator accepted this authorization, so it is a paid call. The counter's claim key makes
  // this exactly-once even when reconciliation later observes the same settlement.
  await recordServiceHealthSample(manifest.id, true)
  await recordPlatformCall('accepted', {
    providerAddress: providerChecksum,
    nonce: resolvedNonce,
    serviceId: manifest.id,
    amountMicros: Number(requiredBaseUnits),
    latencyMs: Math.round(performance.now() - startTime),
  })
  serverNonceStore.add(nonceIdentity)
  serverUsedAuthorizationNonces.add(nonceIdentity)
  await kvSet(reservationKey, `settlement_pending:${settlementRef}`, RESERVATION_SECONDS)
  const paymentReceipt: PaymentReceipt = { id: `rcpt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, idempotencyKey: `${manifest.id}:${payerAddress.toLowerCase()}:${resolvedNonce}`, payer: payerAddress, payTo: settlementRecipient, payerAddress, providerAddress: providerChecksum, serviceId: manifest.id, serviceVersion: manifest.version, amountUsdc: manifest.pricing.priceUsdc, authorizedMaxUsdc: manifest.pricing.priceUsdc, scheme: 'exact', network: X402_NETWORKS.CAIP2_ARC_TESTNET, authorizationSignature: signature, settlementRef, protocolFeeUsdc, providerEarnedUsdc, latencyMs: Math.round(performance.now() - startTime), status: 'settlement_pending', engineMode: 'gateway_batched', gasSponsored: false, createdAt: Date.now() }
  try {
    await upsertServerHistoryItem({
      id: paymentReceipt.id,
      type: 'ai_service',
      txHash: settlementRef,
      amount: String(manifest.pricing.priceUsdc),
      tokenSymbol: 'USDC',
      usdValueAtTx: Number(manifest.pricing.priceUsdc),
      feeAmount: '0',
      feeSymbol: 'USDC',
      feeUsdAtTx: 0,
      sourceChain: 'Arc_Testnet',
      userAddress: payerAddress.toLowerCase(),
      recipient: settlementRecipient.toLowerCase(),
      timestamp: paymentReceipt.createdAt,
      status: 'success',
      serviceId: manifest.id,
      serviceName: manifest.name,
      providerAddress: providerChecksum,
      latencyMs: paymentReceipt.latencyMs,
    })
  } catch (historyErr) {
    console.warn('[x402-tollgate] Failed to persist AI service call to history:', historyErr)
  }
  const executionReceipt: X402ExecutionReceipt = { statusCode: 200, success: true, data: serviceData, executionTimeMs: Math.round(performance.now() - startTime), costUsdc: manifest.pricing.priceUsdc, protocolFeeUsdc, providerEarnedUsdc, payment: paymentReceipt, actionablePayload, authProof: { signature, payerAddress, timestamp: Date.now() }, engineMode: 'gateway_batched', gasSponsored: false }
  return new Response(JSON.stringify(executionReceipt), { status: 200, headers: { 'Content-Type': 'application/json', 'PAYMENT-RESPONSE': Buffer.from(JSON.stringify(paymentReceipt)).toString('base64') } })
}
