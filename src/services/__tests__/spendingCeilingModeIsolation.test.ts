import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getAllSpendingCeilings,
  getSpendingCeiling,
  getSpendingCeilingStorageKey,
  resetSpendingCeiling,
  setSpendingCeiling,
} from '../spendingCeilingService'

const WALLET = '0xAbCd000000000000000000000000000000001234'

function makeMemoryStorage() {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
    removeItem: (k: string) => {
      map.delete(k)
    },
    clear: () => map.clear(),
  }
}

describe('spendingCeilingService Testnet / Mainnet isolation', () => {
  beforeEach(() => {
    const localStorage = makeMemoryStorage()
    vi.stubGlobal('window', {
      localStorage,
      dispatchEvent: vi.fn(),
    })
    vi.stubGlobal('localStorage', localStorage)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('uses explicit arcis_spending_ceiling_v1_mainnet_ and _testnet_ key prefixes', () => {
    expect(getSpendingCeilingStorageKey(WALLET, 'USDC', 'mainnet')).toBe(
      `arcis_spending_ceiling_v1_mainnet_${WALLET.toLowerCase()}_USDC`
    )
    expect(getSpendingCeilingStorageKey(WALLET, 'USDC', 'testnet')).toBe(
      `arcis_spending_ceiling_v1_testnet_${WALLET.toLowerCase()}_USDC`
    )
  })

  it('isolates mainnet and testnet records so neither overwrites or resets the other', () => {
    setSpendingCeiling(WALLET, 'USDC', 500, '0xtesttx', 'testnet')
    setSpendingCeiling(WALLET, 'USDC', 25, '0xmaintx', 'mainnet')

    expect(getSpendingCeiling(WALLET, 'USDC', 'testnet')).toBe(500)
    expect(getSpendingCeiling(WALLET, 'USDC', 'mainnet')).toBe(25)
    expect(getAllSpendingCeilings(WALLET, 'testnet')).toEqual({ USDC: 500 })
    expect(getAllSpendingCeilings(WALLET, 'mainnet')).toEqual({ USDC: 25 })

    resetSpendingCeiling(WALLET, 'USDC', 'testnet')
    expect(getSpendingCeiling(WALLET, 'USDC', 'testnet')).toBe(0)
    expect(getSpendingCeiling(WALLET, 'USDC', 'mainnet')).toBe(25)
  })
})
