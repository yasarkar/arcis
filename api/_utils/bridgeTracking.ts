// api/_utils/bridgeTracking.ts
//
// Persistent Redis / KV state for background bridge destination tracking.
// Keys are scoped by stable delivery identity (`cctp:<burnTxHash>` or
// `gateway:<transferId>`) and indexed per user wallet so pending deliveries
// survive modal closes and browser reloads.

import { kvGet, kvMget, kvSet } from './redisStorage.js'

export type BridgeDeliveryMode = 'direct' | 'gateway'

export type BridgeDeliveryStage =
  | 'source_submitted'
  | 'attestation_pending'
  | 'attestation_ready'
  | 'confirmed'
  | 'failed'
  | 'expired'

export type BridgeDeliveryStatus = 'pending' | 'confirmed' | 'failed' | 'expired'

export interface BridgeDeliveryRecord {
  deliveryKey: string
  mode: BridgeDeliveryMode
  transferSpeed?: 'FAST' | 'SLOW'
  networkMode?: 'mainnet' | 'testnet'
  sourceChain: string
  destChain: string
  amount: string
  tokenSymbol: string
  expectedMaxFeeUnits?: string
  recipientAddress: string
  userAddress?: string
  burnTxHash?: string
  gatewayTransferId?: string
  mintTxHash?: string
  destTxHash?: string
  destExplorerUrl?: string
  receivedAmount?: string
  destFee?: string
  /** Hides amount and recipient from every public read, as `/api/history` does. */
  isPrivate?: boolean
  /** The chain proved sender, recipient, amount and networks. Only then is the record listed for a wallet. */
  partiesVerified?: boolean
  /** CCTP message of the source burn, taken from its receipt. */
  sourceMessage?: string
  stage: BridgeDeliveryStage
  status: BridgeDeliveryStatus
  lastScannedBlock?: string
  attempts: number
  runId?: string
  error?: string
  createdAt: number
  updatedAt: number
}

export const BRIDGE_DELIVERY_TTL_SECONDS = 86_400 // 24 hours
// v1 held records that nobody had checked against the chain.
const DELIVERY_KEY_PREFIX = 'arcis:bridge:delivery:v2:'
const USER_INDEX_PREFIX = 'arcis:bridge:user:v2:'
const MAX_USER_TRACKED_KEYS = 25

export const DELIVERY_KEY_RE = /^(?:cctp:0x[0-9a-f]{64}|gateway:[A-Za-z0-9_-]{1,160})$/

export function buildBridgeDeliveryKey(params: {
  mode: BridgeDeliveryMode
  gatewayTransferId?: string
  burnTxHash?: string
}): string | null {
  if (params.mode === 'gateway') {
    const clean = params.gatewayTransferId?.trim() ?? ''
    return /^[a-zA-Z0-9_-]{1,160}$/.test(clean) ? `gateway:${clean}` : null
  }
  if (params.burnTxHash && /^0x[0-9a-fA-F]{64}$/.test(params.burnTxHash.trim())) {
    return `cctp:${params.burnTxHash.trim().toLowerCase()}`
  }
  return null
}

function deliveryRedisKey(deliveryKey: string): string {
  return `${DELIVERY_KEY_PREFIX}${deliveryKey}`
}

function userIndexRedisKey(address: string): string {
  return `${USER_INDEX_PREFIX}${address.toLowerCase().trim()}`
}

function parseJson<T>(raw: string | null): T | null {
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

export async function getBridgeDelivery(
  deliveryKey: string
): Promise<BridgeDeliveryRecord | null> {
  const raw = await kvGet(deliveryRedisKey(deliveryKey))
  return parseJson<BridgeDeliveryRecord>(raw)
}

export async function saveBridgeDelivery(
  record: BridgeDeliveryRecord
): Promise<boolean> {
  const next: BridgeDeliveryRecord = {
    ...record,
    updatedAt: Date.now(),
  }
  const ok = await kvSet(
    deliveryRedisKey(next.deliveryKey),
    JSON.stringify(next),
    BRIDGE_DELIVERY_TTL_SECONDS
  )

  const addresses = new Set<string>()
  if (!next.partiesVerified) return ok
  if (next.userAddress && /^0x[0-9a-fA-F]{40}$/.test(next.userAddress)) {
    addresses.add(next.userAddress.toLowerCase())
  }
  if (next.recipientAddress && /^0x[0-9a-fA-F]{40}$/.test(next.recipientAddress)) {
    addresses.add(next.recipientAddress.toLowerCase())
  }

  if (addresses.size > 0) {
    await Promise.all(
      Array.from(addresses).map(async (addr) => {
        const idxKey = userIndexRedisKey(addr)
        const existing = parseJson<string[]>(await kvGet(idxKey)) ?? []
        const deduped = [
          next.deliveryKey,
          ...existing.filter((k) => k !== next.deliveryKey),
        ].slice(0, MAX_USER_TRACKED_KEYS)
        await kvSet(idxKey, JSON.stringify(deduped), BRIDGE_DELIVERY_TTL_SECONDS)
      })
    )
  }

  return ok
}

export async function listBridgeDeliveriesForUser(
  address: string
): Promise<BridgeDeliveryRecord[]> {
  if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address.trim())) return []
  const keys = parseJson<string[]>(await kvGet(userIndexRedisKey(address))) ?? []
  if (keys.length === 0) return []

  const raws = await kvMget(keys.map(deliveryRedisKey))
  const records: BridgeDeliveryRecord[] = []
  for (const raw of raws) {
    const parsed = parseJson<BridgeDeliveryRecord>(raw)
    if (parsed) records.push(parsed)
  }
  return records.sort((a, b) => b.updatedAt - a.updatedAt)
}

/** What a public read may show: no internal fields, and for a private bridge no amount and no recipient. */
export function publicBridgeDelivery(record: BridgeDeliveryRecord): BridgeDeliveryRecord {
  const shown = withoutSourceMessage(record)
  if (!record.isPrivate) return shown
  return { ...shown, amount: '', recipientAddress: '', receivedAmount: undefined, expectedMaxFeeUnits: undefined }
}

export function withoutSourceMessage(record: BridgeDeliveryRecord): BridgeDeliveryRecord {
  return { ...record, sourceMessage: undefined }
}

export function isTerminalBridgeStatus(status: BridgeDeliveryStatus): boolean {
  return status === 'confirmed' || status === 'failed' || status === 'expired'
}
