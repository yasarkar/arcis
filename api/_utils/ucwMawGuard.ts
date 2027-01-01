// api/_utils/ucwMawGuard.ts
// Monthly Active Wallet (MAW) hard-cap guard for Circle UCW Mainnet backed by redisStorage.
// Guarantees existing active wallets for the current UTC month keep working uninterrupted
// while blocking new activations once the configured free-tier cap (default 950 MAW) is reached.

import {
  evaluateUcwMawBudget,
  getCurrentUtcMonthKey,
  resolveUcwMainnetMawCap,
  type UcwMawBudgetSnapshot,
} from '../../src/config/ucwBudget.js'
import { getStorageDriver, kvClaimQuotaMember, kvGet, kvReleaseQuotaMember } from './redisStorage.js'

const MAW_KEY_PREFIX = 'arcis:ucw:mainnet:maw:v1'
/** Keep monthly keys for 35 days so full calendar months never expire prematurely. */
const MAW_TTL_SECONDS = 35 * 24 * 60 * 60

function readConfiguredCap(overrideCap?: number): number {
  if (overrideCap !== undefined) return resolveUcwMainnetMawCap(overrideCap)
  const globalEnv = (typeof globalThis !== 'undefined' && (globalThis as any).process?.env) || {}
  const raw =
    globalEnv.UCW_MAINNET_MONTHLY_MAW_CAP ??
    (typeof process !== 'undefined' ? process.env?.UCW_MAINNET_MONTHLY_MAW_CAP : undefined)
  return resolveUcwMainnetMawCap(raw)
}

function normalizeWalletKey(walletKey?: string | null): string {
  return String(walletKey || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:_-]/g, '')
    .slice(0, 128)
}

function countStorageKey(monthKey: string): string {
  return `${MAW_KEY_PREFIX}:${monthKey}:count`
}

function memberStorageKey(monthKey: string, normalizedWalletKey: string): string {
  return `${MAW_KEY_PREFIX}:${monthKey}:w:${normalizedWalletKey}`
}

/** Member key for a user whose wallet address does not exist yet. */
const reservationMember = (userId: string) => `user:${userId}`

export interface MainnetMawGuardResult {
  allowed: boolean
  alreadyActive: boolean
  /** False when no durable store could count the wallet; the caller decides what that means. */
  counted: boolean
  snapshot: UcwMawBudgetSnapshot
  storageDriver: 'upstash-rest' | 'ioredis' | 'memory'
}

export interface MainnetMawGuardOptions {
  cap?: number
  monthKey?: string
  /** Circle user id of the wallet's owner: a reservation made at creation becomes this wallet's entry. */
  userId?: string
}

/** Reads the current UTC month's Mainnet UCW MAW usage snapshot without mutating state. */
export async function getMainnetMawStatus(
  options: Pick<MainnetMawGuardOptions, 'cap' | 'monthKey'> = {}
): Promise<UcwMawBudgetSnapshot & { storageDriver: 'upstash-rest' | 'ioredis' | 'memory' }> {
  const monthKey = options.monthKey || getCurrentUtcMonthKey()
  const cap = readConfiguredCap(options.cap)
  const rawCount = await kvGet(countStorageKey(monthKey))
  const activeWallets = Number.parseInt(rawCount || '0', 10) || 0
  return {
    ...evaluateUcwMawBudget(activeWallets, cap, monthKey),
    storageDriver: getStorageDriver(),
  }
}

/**
 * Records a wallet as active for the current UTC month and says whether it is within the cap.
 *
 * - A wallet already active this month always passes and never consumes extra quota.
 * - A new wallet is refused once the cap is reached.
 *
 * `walletKey` must come from Circle, never from the request: whoever chooses it can spend the quota.
 */
export async function checkAndRecordMainnetMaw(
  walletKey: string,
  options: MainnetMawGuardOptions = {}
): Promise<MainnetMawGuardResult> {
  const monthKey = options.monthKey || getCurrentUtcMonthKey()
  const cap = readConfiguredCap(options.cap)
  const normalized = normalizeWalletKey(walletKey)
  if (!normalized) throw new Error('A wallet key is required to record a monthly active wallet.')
  const userKey = normalizeWalletKey(options.userId)

  const claim = await kvClaimQuotaMember({
    memberKey: memberStorageKey(monthKey, normalized),
    countKey: countStorageKey(monthKey),
    reservedKey: userKey ? memberStorageKey(monthKey, reservationMember(userKey)) : undefined,
    cap,
    ttlSeconds: MAW_TTL_SECONDS,
  })
  if (claim.status === 'unavailable') console.warn('[ucwMawGuard] No durable store; a monthly active wallet was not counted.')
  return {
    allowed: claim.status !== 'full',
    alreadyActive: claim.status === 'exists',
    counted: claim.status !== 'unavailable',
    snapshot: evaluateUcwMawBudget(claim.status === 'unavailable' ? 0 : claim.count, cap, monthKey),
    storageDriver: getStorageDriver(),
  }
}

/** Takes a place for a wallet that Circle is about to create. `release` gives a new place back. */
export async function reserveMainnetMaw(
  userId: string,
  options: Pick<MainnetMawGuardOptions, 'cap' | 'monthKey'> = {}
): Promise<MainnetMawGuardResult & { release: () => Promise<void> }> {
  const monthKey = options.monthKey || getCurrentUtcMonthKey()
  const member = reservationMember(normalizeWalletKey(userId))
  const result = await checkAndRecordMainnetMaw(member, { ...options, monthKey })
  const isNew = result.allowed && result.counted && !result.alreadyActive
  return {
    ...result,
    release: async () => {
      if (isNew) await kvReleaseQuotaMember(memberStorageKey(monthKey, member), countStorageKey(monthKey))
    },
  }
}
