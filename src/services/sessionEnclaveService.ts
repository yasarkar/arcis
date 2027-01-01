// src/services/sessionEnclaveService.ts
// Session accounts: short-lived Arc Testnet accounts that hold the user's session budget.
//
// A key belongs to one wallet and one scope and is found only under that wallet. At rest it is encrypted
// (sessionKeyVault); `unlockSessionKeys` opens the records once, and afterwards reads are synchronous.
// A key is never overwritten, and only a caller that has proved the account empty, or that has the
// user's consent to the loss, may delete one (see closeSession in sessionKeyService).

import { type Address, type Hex, createWalletClient, encodeFunctionData, formatUnits, http, isAddress } from 'viem'
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'
import { arcTestnet, ARC_TESTNET_TOKENS } from '../config/arcChain.js'
import { getNetwork } from '../config/networks/networkRegistry.js'
import { POOL_CONTRACTS, ERC20_ABI } from '../config/poolsConfig.js'
import { SESSION_KEY_STORAGE_PREFIX, SESSION_META_PREFIXES } from '../config/sessionStorageKeys.js'
import type { SessionScope } from '../types/sessionKey.js'
import { logger } from '../utils/logger.js'
import { getResilientPublicClient } from './rpc/index.js'
import { openSecret, sealSecret, type SealedSecret } from './sessionKeyVault.js'

const log = logger.createScope('sessionEnclaveService')

const PLAINTEXT_V2_PREFIX = 'arcis_enclave_key_v2_'
const PLAINTEXT_V1_PREFIX = 'arcis_enclave_key_v1_'

/** A key that was prepared but never became a session is settled after this time. */
const UNUSED_KEY_LIFETIME_MS = 24 * 3600 * 1000

interface KeyRecord {
  address: Address
  createdAt: number
  /** False until a session starts with this key; such a key may be used for the next session. */
  activated: boolean
  /** When the session of this key ends; 0 when unknown (an older key without a session). */
  endsAt: number
  /** The last time funds may have been sent to the account; such a transfer can arrive late. */
  fundedAt?: number
  /** The account was proved empty, and the key only waits for a late transfer. */
  isSettled?: boolean
}
type StoredKeyRecord = KeyRecord & SealedSecret & { v: 3 }
interface KeyEntry extends KeyRecord {
  wallet: string
  scope: SessionScope
  privateKey: Hex
  account: PrivateKeyAccount
}

/** Opened keys by storage key, which names scope, wallet and address. */
const openedKeys = new Map<string, KeyEntry>()

const walletKeyOf = (walletAddress?: string | null) => walletAddress?.trim().toLowerCase() || 'default'
const slotPrefix = (wallet: string, scope: SessionScope) => `${SESSION_KEY_STORAGE_PREFIX}${scope}_${wallet}_`
const slotOf = (wallet: string, scope: SessionScope, address: string) => slotPrefix(wallet, scope) + address.toLowerCase()
const hasStorage = () => typeof window !== 'undefined' && typeof localStorage !== 'undefined'

function storageKeys(storage: Storage, prefix: string): string[] {
  const keys: string[] = []
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (key?.startsWith(prefix)) keys.push(key)
  }
  return keys
}

function readRecord(slot: string): StoredKeyRecord | null {
  if (!hasStorage()) return null
  try {
    const record = JSON.parse(localStorage.getItem(slot) || 'null') as StoredKeyRecord | null
    return record?.v === 3 && isAddress(record.address) ? record : null
  } catch (err) {
    log.warn('A stored session key record is unreadable; it stays in storage.', err)
    return null
  }
}

function addEntry(wallet: string, scope: SessionScope, privateKey: Hex, record: Omit<KeyRecord, 'address'>): KeyEntry {
  const account = privateKeyToAccount(privateKey)
  const entry: KeyEntry = { ...record, wallet, scope, privateKey, account, address: account.address }
  openedKeys.set(slotOf(wallet, scope, account.address), entry)
  return entry
}

/** Writes the encrypted record and opens it again: funds may be sent only to a key that survives a reload. */
async function persistEntry(entry: KeyEntry): Promise<void> {
  if (!hasStorage()) return
  const slot = slotOf(entry.wallet, entry.scope, entry.address)
  const sealed = await sealSecret(entry.privateKey, slot)
  if (openedKeys.get(slot) !== entry) return // Deleted in the meantime.
  const record: StoredKeyRecord = {
    v: 3,
    address: entry.address,
    createdAt: entry.createdAt,
    activated: entry.activated,
    endsAt: entry.endsAt,
    fundedAt: entry.fundedAt,
    isSettled: entry.isSettled,
    ...sealed,
  }
  localStorage.setItem(slot, JSON.stringify(record))
  const stored = readRecord(slot)
  if (!stored || (await openSecret(stored, slot)) !== entry.privateKey) {
    throw new Error('The stored session key could not be read back.')
  }
}

/** The wallet whose own session record names this account, for keys that were stored without an owner. */
function ownerNamedBySession(scope: SessionScope, address: string): { wallet: string; expiresAt: number } | null {
  const prefix = SESSION_META_PREFIXES[scope]
  for (const key of storageKeys(localStorage, prefix)) {
    try {
      const session = JSON.parse(localStorage.getItem(key) || '{}')
      if (String(session.sessionPublicKey).toLowerCase() === address.toLowerCase()) {
        return { wallet: key.slice(prefix.length), expiresAt: Number(session.expiresAt) || 0 }
      }
    } catch (err) {
      log.debug('Skipped an unreadable session record.', err)
    }
  }
  return null
}

/** Moves keys that older versions stored in plain text into encrypted records. The plain copy goes last. */
async function encryptPlaintextKeys(): Promise<void> {
  const storages = [localStorage, typeof sessionStorage !== 'undefined' ? sessionStorage : null]
  for (const storage of storages) {
    if (!storage) continue
    for (const key of [...storageKeys(storage, PLAINTEXT_V2_PREFIX), ...storageKeys(storage, PLAINTEXT_V1_PREFIX)]) {
      const privateKey = storage.getItem(key)?.trim()
      if (!privateKey || !/^0x[0-9a-fA-F]{64}$/.test(privateKey)) continue
      const isV1 = key.startsWith(PLAINTEXT_V1_PREFIX)
      const name = key.slice(isV1 ? PLAINTEXT_V1_PREFIX.length : PLAINTEXT_V2_PREFIX.length)
      const scope: SessionScope = !isV1 && name.startsWith('marketplace_') ? 'marketplace' : 'copilot'
      const wallet = isV1 ? name : name.slice(scope.length + 1)
      try {
        const address = privateKeyToAccount(privateKey as Hex).address
        const named = ownerNamedBySession(scope, address)
        const owner = wallet === 'default' ? (named?.wallet ?? wallet) : wallet
        const slot = slotOf(owner, scope, address)
        if (!readRecord(slot)) {
          const entry = openedKeys.get(slot) ?? addEntry(owner, scope, privateKey as Hex, {
            createdAt: 0, activated: true, endsAt: named?.wallet === owner ? named.expiresAt : 0,
          })
          await persistEntry(entry)
        }
        storage.removeItem(key)
      } catch (err) {
        // The key may hold funds, so it stays where it is until this browser can encrypt it.
        log.warn('An older session key could not be encrypted yet.', err)
      }
    }
  }
}

async function openStoredKeys(): Promise<boolean> {
  if (!hasStorage()) return false
  const before = openedKeys.size
  await encryptPlaintextKeys()
  for (const slot of storageKeys(localStorage, SESSION_KEY_STORAGE_PREFIX)) {
    const record = readRecord(slot)
    if (!record || openedKeys.has(slot)) continue
    const [scope, wallet] = slot.slice(SESSION_KEY_STORAGE_PREFIX.length).split('_') as [SessionScope, string]
    try {
      const privateKey = (await openSecret(record, slot)) as Hex
      if (localStorage.getItem(slot)) {
        const { createdAt, activated, endsAt, fundedAt, isSettled } = record
        addEntry(wallet, scope, privateKey, { createdAt, activated, endsAt, fundedAt, isSettled })
      }
    } catch (err) {
      log.warn(`The key of session account ${record.address} could not be opened in this browser.`, err)
    }
  }
  return openedKeys.size > before
}

let unlocking: Promise<boolean> = Promise.resolve(false)

/** Opens the stored session keys of this browser; resolves to true when a key became available. */
export function unlockSessionKeys(): Promise<boolean> {
  unlocking = unlocking.catch(() => false).then(openStoredKeys)
  return unlocking
}

/** Another tab deleted this record: this tab must not sign with the key any more. */
export function dropOpenedSessionKey(storageKey: string): void {
  openedKeys.delete(storageKey)
}

function findEntry(walletAddress?: string, scope: SessionScope = 'copilot', address?: string): KeyEntry | null {
  const wallet = walletKeyOf(walletAddress)
  if (address) return openedKeys.get(slotOf(wallet, scope, address.trim())) ?? null
  let newest: KeyEntry | null = null
  for (const entry of openedKeys.values()) {
    if (entry.wallet === wallet && entry.scope === scope && (!newest || entry.createdAt >= newest.createdAt)) newest = entry
  }
  return newest
}

/** The opened session account of this wallet: the named one, else the newest. Never another wallet's. */
export function getEphemeralSessionAccount(
  walletAddress?: string,
  scope: SessionScope = 'copilot',
  targetPublicKey?: string
): PrivateKeyAccount | null {
  return findEntry(walletAddress, scope, targetPublicKey)?.account ?? null
}

/** The raw key, for adapters that take no account object (Circle Bridge Kit on Arc Testnet). */
export function getEphemeralSessionPrivateKey(
  walletAddress?: string,
  scope: SessionScope = 'copilot',
  targetPublicKey?: string
): Hex | null {
  return findEntry(walletAddress, scope, targetPublicKey)?.privateKey ?? null
}

/** Creates a key in memory only. Use prepareSessionKey for an account that will receive funds. */
export function generateEphemeralSessionAccount(
  walletAddress?: string,
  scope: SessionScope = 'copilot'
): { sessionPublicKey: Address; account: PrivateKeyAccount } {
  const createdAt = Date.now()
  const entry = addEntry(walletKeyOf(walletAddress), scope, generatePrivateKey(), {
    createdAt, activated: false, endsAt: createdAt + UNUSED_KEY_LIFETIME_MS,
  })
  return { sessionPublicKey: entry.address, account: entry.account }
}

/**
 * The account for a session that is about to be funded: the running session's own key, else one that was
 * prepared and never used, else a new one. It rejects when the key cannot be stored safely.
 */
export async function prepareSessionKey(
  walletAddress: string,
  scope: SessionScope,
  runningSessionAddress?: string
): Promise<PrivateKeyAccount> {
  if (!isAddress(walletAddress?.trim().toLowerCase() || '')) throw new Error('Connect a wallet before you start a session.')
  await unlockSessionKeys()
  const wallet = walletKeyOf(walletAddress)
  const running = runningSessionAddress ? findEntry(wallet, scope, runningSessionAddress) : null
  const prepared = [...openedKeys.values()].find((entry) =>
    entry.wallet === wallet && entry.scope === scope && !entry.activated && entry.endsAt > Date.now())
  const entry = running ?? prepared ?? findEntry(wallet, scope, generateEphemeralSessionAccount(wallet, scope).sessionPublicKey)!
  try {
    await persistEntry(entry)
  } catch (err) {
    log.warn('The session key could not be stored:', err)
    throw new Error('This browser cannot store a session key safely, for example because it is a private window. No funds were moved.')
  }
  return entry.account
}

/**
 * Records that funds may be on their way to this account, and when its session ends. Call it also when the
 * result of a funding transfer is unknown: the account then shows up as one whose funds can be returned.
 */
export function markSessionKeyActivated(walletAddress: string, scope: SessionScope, address: string, endsAt: number): void {
  updateRecord(walletAddress, scope, address, { activated: true, endsAt, fundedAt: Date.now(), isSettled: false })
}

/** Records whether the account was proved empty, and the time of its next check when it was. */
export function markSessionKeySettled(walletAddress: string, scope: SessionScope, address: string, nextCheckAt: number | null): void {
  updateRecord(walletAddress, scope, address, nextCheckAt === null ? { isSettled: false } : { isSettled: true, endsAt: nextCheckAt })
}

function updateRecord(walletAddress: string, scope: SessionScope, address: string, change: Partial<KeyRecord>): void {
  const entry = findEntry(walletAddress, scope, address)
  if (!entry) return
  Object.assign(entry, change)
  const slot = slotOf(entry.wallet, scope, address)
  const record = readRecord(slot)
  if (record) localStorage.setItem(slot, JSON.stringify({ ...record, ...change }))
}

export interface StoredSessionKey extends KeyRecord {
  /** False when the record exists but this browser cannot open it. */
  isOpen: boolean
}

/** Copies the public fields only; an entry also holds the private key. */
const describeKey = ({ address, createdAt, activated, endsAt, fundedAt, isSettled }: KeyRecord, isOpen: boolean): StoredSessionKey =>
  ({ address, createdAt, activated, endsAt, fundedAt, isSettled, isOpen })

/** Every key of this wallet and scope that is still in this browser, newest first. */
export function listSessionKeys(walletAddress: string | undefined, scope: SessionScope): StoredSessionKey[] {
  const wallet = walletKeyOf(walletAddress)
  const keys = new Map<string, StoredSessionKey>()
  if (hasStorage()) {
    for (const slot of storageKeys(localStorage, slotPrefix(wallet, scope))) {
      const record = readRecord(slot)
      if (record) keys.set(slot, describeKey(record, false))
    }
  }
  for (const [slot, entry] of openedKeys) {
    if (entry.wallet !== wallet || entry.scope !== scope) continue
    keys.set(slot, describeKey(entry, true))
  }
  return [...keys.values()].sort((a, b) => b.createdAt - a.createdAt)
}

/**
 * Deletes the named key, or every key of the wallet and scope. This cannot be undone: call it only for an
 * account that is proved empty, or after the user accepted the loss.
 */
export function clearEphemeralSessionAccount(
  walletAddress?: string,
  scope: SessionScope = 'copilot',
  targetPublicKey?: string
): void {
  const wallet = walletKeyOf(walletAddress)
  const slots = targetPublicKey
    ? [slotOf(wallet, scope, targetPublicKey.trim())]
    : listSessionKeys(wallet, scope).map((key) => slotOf(wallet, scope, key.address))
  for (const slot of slots) {
    openedKeys.delete(slot)
    if (hasStorage()) localStorage.removeItem(slot)
  }
}

// ── Balances and the way back to the owner ──

/** Left for the gas of the last transfer; what remains of it is too small to be moved. */
const GAS_RESERVE_MICROS = 2_000n
/** Too little in Circle Gateway to be worth a withdrawal. */
const GATEWAY_DUST_USDC = 0.002
/** Kept when another token could not be moved, so that the next attempt can still pay its gas. */
const RETRY_GAS_RESERVE_MICROS = 50_000n

/** What a session account can hold besides USDC: outputs of swaps, LP tokens and vault shares. */
const SESSION_TOKENS: { symbol: string; address: Address }[] = [
  { symbol: 'EURC', address: ARC_TESTNET_TOKENS.EURC },
  { symbol: 'cirBTC', address: ARC_TESTNET_TOKENS.cirBTC },
  { symbol: 'WETH', address: ARC_TESTNET_TOKENS.WETH },
  { symbol: 'vault shares', address: POOL_CONTRACTS.YIELD_VAULT },
  ...[
    POOL_CONTRACTS.STABLE_SWAP_POOL, POOL_CONTRACTS.CONSTANT_PRODUCT_POOL, POOL_CONTRACTS.WETH_POOL,
    POOL_CONTRACTS.EURC_WETH_POOL, POOL_CONTRACTS.EURC_CIRBTC_POOL, POOL_CONTRACTS.CIRBTC_WETH_POOL,
  ].map((address) => ({ symbol: 'LP tokens', address })),
].filter((token): token is { symbol: string; address: Address } => Boolean(token.address))

async function readTokenUnits(token: Address, holder: string): Promise<bigint> {
  const units = await getResilientPublicClient('Arc_Testnet').readContract({
    address: token, abi: ERC20_ABI, functionName: 'balanceOf', args: [holder as Address],
  })
  if (typeof units !== 'bigint') throw new Error('Unexpected balance response.')
  return units
}

/** The USDC of a session account. Rejects when it cannot be read: an unknown balance is not zero. */
export async function fetchEnclaveUsdcBalance(sessionPublicKey?: string): Promise<number> {
  if (!sessionPublicKey || !isAddress(sessionPublicKey)) return 0
  return Number(formatUnits(await readTokenUnits(ARC_TESTNET_TOKENS.USDC, sessionPublicKey), 6))
}

export interface SessionHoldings {
  usdcMicros: bigint
  tokens: { symbol: string; address: Address; units: bigint }[]
  gatewayUsdc: number
}

async function readGatewayUsdc(address: string): Promise<number> {
  const { getGatewayBalances } = await import('./gatewayService.js')
  const { balances } = await getGatewayBalances(address, 'testnet')
  const total = Array.isArray(balances) ? balances.reduce((sum, item) => sum + Number(item.balance), 0) : NaN
  if (!Number.isFinite(total)) throw new Error('The Gateway balance of the session account is unknown.')
  return total
}

/** Everything the account still holds. Rejects when any part cannot be read. */
export async function readSessionHoldings(address: string): Promise<SessionHoldings> {
  const [usdcMicros, units, gatewayUsdc] = await Promise.all([
    readTokenUnits(ARC_TESTNET_TOKENS.USDC, address),
    Promise.all(SESSION_TOKENS.map((token) => readTokenUnits(token.address, address))),
    readGatewayUsdc(address),
  ])
  return {
    usdcMicros,
    tokens: SESSION_TOKENS.map((token, index) => ({ ...token, units: units[index] })).filter((token) => token.units > 0n),
    gatewayUsdc,
  }
}

/** Names what is left, or returns an empty string when nothing but the gas reserve remains. */
export function describeHoldings({ usdcMicros, tokens, gatewayUsdc }: SessionHoldings): string {
  return [
    ...(usdcMicros > GAS_RESERVE_MICROS ? [`${formatUnits(usdcMicros, 6)} USDC`] : []),
    ...new Set(tokens.map((token) => token.symbol)),
    ...(gatewayUsdc > GATEWAY_DUST_USDC ? [`${gatewayUsdc} USDC in Circle Gateway`] : []),
  ].join(', ')
}

/** Sends every token and then the USDC of a session account to the wallet that owns it. Keeps the key. */
export async function sweepEnclaveUsdc(
  ownerAddress: string,
  walletAddress?: string,
  scope: SessionScope = 'copilot',
  targetPublicKey?: string
): Promise<{ success: boolean; sweptAmountUsdc: number; txHash?: string; error?: string }> {
  const owner = ownerAddress?.trim().toLowerCase()
  const refuse = (error: string) => ({ success: false, sweptAmountUsdc: 0, error })
  if (!owner || !isAddress(owner)) return refuse('Invalid owner address')
  if (owner !== walletKeyOf(walletAddress)) return refuse('A session account returns funds only to the wallet that opened it.')
  const account = getEphemeralSessionAccount(walletAddress, scope, targetPublicKey)
  if (!account) return refuse('The key of this session account is not in this browser.')

  const publicClient = getResilientPublicClient('Arc_Testnet')
  const walletClient = createWalletClient({ account, chain: arcTestnet, transport: http(getNetwork('Arc_Testnet')!.rpcUrls.primary) })
  const moveToOwner = async (token: Address, units: bigint): Promise<Hex> => {
    const hash = await walletClient.sendTransaction({
      to: token,
      data: encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [owner as Address, units] }),
    })
    const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 30_000 })
    if (receipt.status !== 'success') throw new Error(`The transfer was reverted (tx: ${hash}). The funds are still in the session account.`)
    return hash
  }

  const failed: string[] = []
  try {
    for (const token of SESSION_TOKENS) {
      try {
        const units = await readTokenUnits(token.address, account.address)
        if (units > 0n) await moveToOwner(token.address, units)
      } catch (err) {
        log.warn(`${token.symbol} could not be returned from session account ${account.address}:`, err)
        failed.push(token.symbol)
      }
    }
    const balance = await readTokenUnits(ARC_TESTNET_TOKENS.USDC, account.address)
    const reserve = failed.length ? RETRY_GAS_RESERVE_MICROS : GAS_RESERVE_MICROS
    const amount = balance > reserve ? balance - reserve : 0n
    const txHash = amount > 0n ? await moveToOwner(ARC_TESTNET_TOKENS.USDC, amount) : undefined
    return {
      success: failed.length === 0,
      sweptAmountUsdc: Number(formatUnits(amount, 6)),
      txHash,
      ...(failed.length ? { error: `${[...new Set(failed)].join(', ')} could not be returned to your wallet.` } : {}),
    }
  } catch (err: any) {
    log.error('Failed to return the session balance', err)
    return refuse(err?.shortMessage || err?.message || 'The transfer to your wallet failed.')
  }
}
