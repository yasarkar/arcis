// src/services/modularWalletService.ts
// Circle Modular Wallets (ERC-4337 & ERC-6900) Engine with WebAuthn Passkey Authentication
// Supports Arc Testnet (5042002), Gas Station Paymaster, and REAL UserOps via Circle Bundler

import {
  createPublicClient,
  encodeFunctionData,
  parseAbi,
  type Hex,
  type Transport,
  parseUnits,
} from 'viem'
import {
  type P256Credential,
  type SmartAccount,
  createBundlerClient,
  toWebAuthnAccount,
} from 'viem/account-abstraction'

const loadModularSdk = () => import('@circle-fin/modular-wallets-core')
const ERC20_TRANSFER_ABI = parseAbi(['function transfer(address to, uint256 amount) returns (bool)'])

import { arcTestnet, ARC_TOKENS } from '../config/arcChain.js'
import { checkPasskeySupport, parsePasskeyError, type ParsedPasskeyError } from '../utils/passkeyErrorUtils.js'
import { logger } from '../utils/logger.js'

/** Scoped logger: a lost passkey credential is user-visible (re-authentication), never silent. */
const log = logger.createScope('modularWalletService')

// ─────────────────────────────────────────────────────────────
// 1. CHAIN CONFIGURATION & CONSTANTS
// ─────────────────────────────────────────────────────────────
export const arcTestnetChain = arcTestnet
export const ARC_TESTNET_USDC = ARC_TOKENS.USDC as Hex

const STORAGE_KEYS = {
  CREDENTIAL: 'arcis_modular_passkey_credential_v1',
  USERNAME: 'arcis_modular_passkey_username_v1',
  MSCA_ADDRESS: 'arcis_modular_msca_address_v1',
}


function getClientCredentials() {
  const key = (import.meta.env.VITE_CIRCLE_TESTNET_CLIENT_KEY as string)
  const url = (import.meta.env.VITE_CIRCLE_TESTNET_CLIENT_URL as string)
  return { key, url }
}

// ─────────────────────────────────────────────────────────────
// 2. CIRCLE MODULAR TRANSPORTS (Bundler + Paymaster + Passkey)
// ─────────────────────────────────────────────────────────────
let _cachedModularTransport: Transport | null = null
let _cachedPasskeyTransport: Transport | null = null

async function getModularTransport(): Promise<Transport> {
  if (!_cachedModularTransport) {
    const { toModularTransport } = await loadModularSdk()
    const { key, url } = getClientCredentials()
    _cachedModularTransport = toModularTransport(`${url}/arcTestnet`, key) as unknown as Transport
  }
  return _cachedModularTransport
}

async function getPasskeyTransport(): Promise<Transport> {
  if (!_cachedPasskeyTransport) {
    const { toPasskeyTransport } = await loadModularSdk()
    const { key, url } = getClientCredentials()
    _cachedPasskeyTransport = toPasskeyTransport(url, key) as unknown as Transport
  }
  return _cachedPasskeyTransport
}

let _cachedModularPublicClient: any = null
let _cachedModularBundlerClient: any = null

export async function getModularPublicClient() {
  if (!_cachedModularPublicClient) {
    _cachedModularPublicClient = createPublicClient({
      chain: arcTestnetChain,
      transport: await getModularTransport(),
    })
  }
  return _cachedModularPublicClient
}

/**
 * Creates a bundler client using Circle's modular transport (Bundler + Paymaster).
 * Pass account per-call in sendUserOperation, NOT here.
 */
export async function getModularBundlerClient() {
  if (!_cachedModularBundlerClient) {
    _cachedModularBundlerClient = createBundlerClient({
      chain: arcTestnetChain,
      transport: await getModularTransport(),
    })
  }
  return _cachedModularBundlerClient
}

// Cached active smart account instance
let cachedSmartAccount: SmartAccount | null = null

// ─────────────────────────────────────────────────────────────
// 3. CREDENTIAL STORAGE HELPERS (memory-cache + localStorage)
// ─────────────────────────────────────────────────────────────
const credentialStore = new Map<string, string>()

function getStorageItem(key: string): string | null {
  const val = credentialStore.get(key)
  if (val) return val
  try {
    const item = localStorage.getItem(key)
    if (item) return item
    return null
  } catch (err) {
    // Best-effort read: the in-memory credentialStore is checked first, so storage being blocked
    // only means a wallet linked in an earlier session must be re-linked in this one.
    log.debug('Credential store could not be read from localStorage; using the in-memory cache only.', err)
    return null
  }
}

function setStorageItem(key: string, value: string): void {
  credentialStore.set(key, value)
  try {
    localStorage.setItem(key, value)
  } catch (err) {
    // Persistence failed (quota or private mode): the passkey credential/MSCA address survives only
    // in memory, so after a reload the user must restore the wallet again. Never log the value.
    log.warn(`Passkey credential could not be persisted under "${key}"; it is kept in memory for this session only.`, err)
  }
}

function removeStorageItem(key: string): void {
  credentialStore.delete(key)
  try {
    localStorage.removeItem(key)
  } catch (err) {
    // Best-effort cleanup: the in-memory store was already cleared, so a failed removal only leaves
    // a stale entry behind that the next successful write overwrites.
    log.debug(`Stale credential entry "${key}" could not be removed from localStorage.`, err)
  }
}

export function getStoredCredential(): P256Credential | null {
  try {
    const raw = getStorageItem(STORAGE_KEYS.CREDENTIAL)
    return raw ? JSON.parse(raw) : null
  } catch (err) {
    // A stored credential that no longer parses is corruption, not a cache miss: the wallet is
    // reported as unlinked and the user is asked to sign in with the passkey again.
    log.warn('Stored passkey credential is unreadable; treating the wallet as unlinked.', err)
    return null
  }
}

export function getStoredMscaAddress(): string {
  return getStorageItem(STORAGE_KEYS.MSCA_ADDRESS) || ''
}

export function getStoredUsername(): string {
  return getStorageItem(STORAGE_KEYS.USERNAME) || ''
}

export function clearStoredCredential() {
  removeStorageItem(STORAGE_KEYS.CREDENTIAL)
  removeStorageItem(STORAGE_KEYS.USERNAME)
  removeStorageItem(STORAGE_KEYS.MSCA_ADDRESS)
  cachedSmartAccount = null
}
// ─────────────────────────────────────────────────────────────
// 4. PASSKEY REGISTRATION / LOGIN VIA CIRCLE SDK + SMART ACCOUNT
// ─────────────────────────────────────────────────────────────

async function buildSmartAccount(credential: P256Credential) {
  const [{ toCircleSmartAccount }, client] = await Promise.all([
    loadModularSdk(),
    getModularPublicClient(),
  ])
  const ownerAccount = toWebAuthnAccount({ credential })
  const account = await toCircleSmartAccount({
    client: client as any,
    owner: ownerAccount as any,
    name: getStoredUsername() || undefined,
  })
  cachedSmartAccount = account as unknown as SmartAccount
  return account as unknown as SmartAccount
}

export async function registerPasskey(username: string): Promise<{
  success: boolean; smartAccountAddress?: string; credential?: P256Credential; error?: string; parsedError?: ParsedPasskeyError
}> {
  try {
    // 0. Environment inspection
    const envSupport = checkPasskeySupport()
    if (!envSupport.isSupported) {
      return { success: false, error: envSupport.reason }
    }

    const safeUsername = username.trim() || `arcis_user_${Math.floor(Math.random() * 10000)}`
    const [{ toWebAuthnCredential, WebAuthnMode }, passkeyTransport] = await Promise.all([
      loadModularSdk(),
      getPasskeyTransport(),
    ])
    const credential = await toWebAuthnCredential({
      transport: passkeyTransport as any, mode: WebAuthnMode.Register, username: safeUsername,
    })
    if (!credential) throw new Error('Biyometrik doğrulama oluşturulamadı.')
    setStorageItem(STORAGE_KEYS.CREDENTIAL, JSON.stringify(credential))
    setStorageItem(STORAGE_KEYS.USERNAME, safeUsername)
    const account = await buildSmartAccount(credential)
    if (account?.address) {
      setStorageItem(STORAGE_KEYS.MSCA_ADDRESS, account.address)
      return { success: true, smartAccountAddress: account.address, credential }
    }
    return { success: false, error: 'Smart account adresi alınamadı.' }
  } catch (err: any) {
    console.error('[ModularWallet] Registration error:', err)
    const parsed = parsePasskeyError(err)
    return { success: false, error: parsed.message, parsedError: parsed }
  }
}

export async function loginPasskey(): Promise<{
  success: boolean; smartAccountAddress?: string; credential?: P256Credential; error?: string; parsedError?: ParsedPasskeyError
}> {
  try {
    // 0. Environment inspection
    const envSupport = checkPasskeySupport()
    if (!envSupport.isSupported) {
      return { success: false, error: envSupport.reason }
    }

    let credential = getStoredCredential()
    const existingUsername = getStoredUsername() || 'Arcis Passkey User'
    if (!credential) {
      try {
        const [{ toWebAuthnCredential, WebAuthnMode }, passkeyTransport] = await Promise.all([
          loadModularSdk(),
          getPasskeyTransport(),
        ])
        credential = await toWebAuthnCredential({ transport: passkeyTransport as any, mode: WebAuthnMode.Login })
      } catch (authErr: any) {
        const raw = authErr?.message || String(authErr)
        if (raw.includes('Bad request for the Webauthn protocol') || raw.includes('Webauthn protocol') || raw.includes('No credential')) {
            return {
              success: false,
              error: 'No registered Passkey found on this device. Please click "Create New Passkey" to create your first wallet.',
              parsedError: {
                category: 'PASSKEY_AUTH',
                code: 'NO_STORED_PASSKEY',
                title: 'No Registered Passkey Found',
                message: 'No registered passkey on this device. Click "Create New Passkey" to register.',
                isCanceled: false,
                isRetryable: true,
                isActionable: true,
              },
            }
        }
        throw authErr
      }
    }
    if (!credential) throw new Error('Kayıtlı Passkey bulunamadı. Önce "Yeni Passkey Aç"a tıklayın.')
    setStorageItem(STORAGE_KEYS.CREDENTIAL, JSON.stringify(credential))
    setStorageItem(STORAGE_KEYS.USERNAME, existingUsername)
    const account = await buildSmartAccount(credential)
    if (account?.address) {
      setStorageItem(STORAGE_KEYS.MSCA_ADDRESS, account.address)
      return { success: true, smartAccountAddress: account.address, credential }
    }
    return { success: false, error: 'Smart account adresi kurtarılamadı.' }
  } catch (err: any) {
    console.error('[ModularWallet] Login error:', err)
    const parsed = parsePasskeyError(err)
    return { success: false, error: parsed.message, parsedError: parsed }
  }
}

export async function restoreSmartAccount(): Promise<SmartAccount | null> {
  if (cachedSmartAccount) return cachedSmartAccount
  const credential = getStoredCredential()
  if (!credential) return null
  try { return await buildSmartAccount(credential) }
  catch (err) { console.error('[ModularWallet] restoreSmartAccount error:', err); return null }
}

export function getActiveSmartAccount() { return cachedSmartAccount }
// ─────────────────────────────────────────────────────────────
// 5. USER OPERATION DISPATCHER (REAL Bundler + Paymaster)
// ─────────────────────────────────────────────────────────────

export interface UserOpCall {
  to: Hex
  data?: Hex
  value?: bigint
}

async function getOrRestoreSmartAccount() {
  if (cachedSmartAccount) return cachedSmartAccount
  return restoreSmartAccount()
}

/**
 * Sends a REAL ERC-4337 UserOperation via Circle's bundler + paymaster.
 * Signs with the passkey owner (WebAuthn). Gas sponsored via Gas Station.
 */
export async function sendModularUserOperation(params: {
  calls: UserOpCall[]
  paymaster?: boolean
}): Promise<{ success: boolean; txHash?: string; userOpHash?: string; error?: string; failed?: boolean }> {
  try {
    const smartAccount = await getOrRestoreSmartAccount()
    if (!smartAccount) {
      return { success: false, error: 'Smart account bulunamadı. Passkey ile giriş yapın.' }
    }

    const bundlerClient = await getModularBundlerClient()

    // Submit via Circle Bundler — paymaster: true sponsors gas via Gas Station
    const userOpHash = await bundlerClient.sendUserOperation({
      account: smartAccount,
      calls: params.calls as any[],
      paymaster: params.paymaster !== false,
    } as any)

    let transactionHash: string | undefined
    let failed = false
    try {
      // Wait for inclusion with 45s timeout to tolerate network/bundler latency
      const receipt = await bundlerClient.waitForUserOperationReceipt({
        hash: userOpHash,
        timeout: 45_000,
        pollingInterval: 3000,
      } as any)
      const receiptResult = receipt as any
      const transactionStatus = receiptResult.receipt?.status
      const receiptSucceeded = receiptResult.success === true &&
        (transactionStatus === 'success' || transactionStatus === 1 || transactionStatus === '0x1')
      failed = receiptResult.success === false ||
        transactionStatus === 'reverted' || transactionStatus === 0 || transactionStatus === '0x0'
      const resolvedHash = receiptResult.receipt?.transactionHash
      if (receiptSucceeded && typeof resolvedHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(resolvedHash)) {
        transactionHash = resolvedHash
      }
    } catch (receiptErr) {
      console.warn('[ModularWallet] UserOp receipt polling notice (userOp was broadcast):', userOpHash, receiptErr)
    }

    // A userOpHash is not an on-chain transaction receipt. Keep it for diagnostics, but expose
    // success/txHash only once the bundler returns the included transaction hash.
    return transactionHash
      ? { success: true, txHash: transactionHash, userOpHash }
      : {
          success: false,
          userOpHash,
          failed,
          error: failed
            ? 'UserOperation was included but reverted on-chain.'
            : 'UserOperation was broadcast, but its transaction receipt is still pending.',
        }
  } catch (err: any) {
    console.error('[ModularWallet] sendModularUserOperation error:', err)
    const parsed = parsePasskeyError(err)
    return { success: false, error: parsed.message }
  }
}

/**
 * Prepares an ERC-20 USDC transfer call using viem ABI encoding.
 */
export function createModularUsdcTransferCall(recipient: Hex, amountUsdc: number): UserOpCall {
  const parsedAmount = parseUnits(amountUsdc.toString(), 6)
  const data = encodeFunctionData({
    abi: ERC20_TRANSFER_ABI,
    functionName: 'transfer',
    args: [recipient, parsedAmount],
  })
  return { to: ARC_TESTNET_USDC, data }
}