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
import { getStorageDriver, kvGet, kvIncr, kvSet, kvSetIfAbsent } from './redisStorage.js'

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

export interface MainnetMawGuardResult {
  allowed: boolean
  alreadyActive: boolean
  snapshot: UcwMawBudgetSnapshot
  storageDriver: 'upstash-rest' | 'ioredis' | 'memory'
}

export interface MainnetMawGuardOptions {
  cap?: number
  monthKey?: string
  /** When true, only checks whether capacity remains without recording a new MAW. */
  dryRun?: boolean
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
 * Checks whether a Mainnet UCW wallet operation is within the monthly free-tier MAW cap
 * and records the wallet as active for the current UTC month when allowed.
 *
 * - Already active wallets in the current month always pass (`alreadyActive: true`) and never consume extra quota.
 * - New wallets (or pre-creation checks with no walletKey yet) are blocked once `activeWallets >= cap`.
 */
export async function checkAndRecordMainnetMaw(
  walletKey?: string | null,
  options: MainnetMawGuardOptions = {}
): Promise<MainnetMawGuardResult> {
  const monthKey = options.monthKey || getCurrentUtcMonthKey()
  const cap = readConfiguredCap(options.cap)
  const storageDriver = getStorageDriver()
  const normalized = normalizeWalletKey(walletKey)

  const cKey = countStorageKey(monthKey)

  if (normalized) {
    const existing = await kvGet(memberStorageKey(monthKey, normalized))
    if (existing) {
      const rawCount = await kvGet(cKey)
      const activeWallets = Number.parseInt(rawCount || '0', 10) || 0
      return {
        allowed: true,
        alreadyActive: true,
        snapshot: evaluateUcwMawBudget(activeWallets, cap, monthKey),
        storageDriver,
      }
    }
  }

  const rawCount = await kvGet(cKey)
  const currentCount = Number.parseInt(rawCount || '0', 10) || 0
  if (currentCount >= cap) {
    return {
      allowed: false,
      alreadyActive: false,
      snapshot: evaluateUcwMawBudget(currentCount, cap, monthKey),
      storageDriver,
    }
  }

  if (options.dryRun || !normalized) {
    return {
      allowed: true,
      alreadyActive: false,
      snapshot: evaluateUcwMawBudget(currentCount, cap, monthKey),
      storageDriver,
    }
  }

  const claimed = await kvSetIfAbsent(memberStorageKey(monthKey, normalized), '1', MAW_TTL_SECONDS)
  let nextCount = currentCount
  if (claimed) {
    const inc = await kvIncr(cKey, MAW_TTL_SECONDS)
    nextCount = inc.current
    // In memory fallback mode, kvIncr writes to memoryCounters while kvGet reads memoryStore.
    if (getStorageDriver() === 'memory') {
      await kvSet(cKey, String(nextCount), MAW_TTL_SECONDS)
    }
  }

  return {
    allowed: true,
    alreadyActive: !claimed,
    snapshot: evaluateUcwMawBudget(nextCount, cap, monthKey),
    storageDriver,
  }
}
