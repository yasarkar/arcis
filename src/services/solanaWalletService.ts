// Solana Browser Wallet Adapter Service for Phantom, Solflare, Backpack, and OKX
import type { SolanaWalletProvider } from '../types/multiChainWallet'
import {
  MAINNET_NETWORKS,
  TESTNET_NETWORKS,
  type NetworkMode,
} from '../config/networks/networkRegistry'
export type { SolanaWalletProvider }

import {
  SOLANA_STORAGE_KEYS,
  SOLANA_WALLET_INSTALL_URLS,
  getStoredSolanaWallet,
  saveStoredSolanaWallet,
  clearStoredSolanaWallet,
} from './solanaWalletStorage'

export {
  SOLANA_STORAGE_KEYS,
  SOLANA_WALLET_INSTALL_URLS,
  getStoredSolanaWallet,
  saveStoredSolanaWallet,
  clearStoredSolanaWallet,
}

export function getSolanaProvider(providerType: SolanaWalletProvider): any | null {
  if (typeof window === 'undefined') return null

  const win = window as any

  switch (providerType) {
    case 'phantom':
      if (win.phantom?.solana?.isPhantom) return win.phantom.solana
      if (win.solana?.isPhantom) return win.solana
      return null

    case 'solflare':
      if (win.solflare?.isSolflare) return win.solflare
      return null

    case 'backpack':
      if (win.backpack?.solana) return win.backpack.solana
      if (win.backpack?.isBackpack) return win.backpack
      if (win.solana?.isBackpack) return win.solana
      return win.backpack || null

    case 'okx':
      if (win.okxwallet?.solana) return win.okxwallet.solana
      return null

    case 'coinbase':
      if (win.coinbaseSolana) return win.coinbaseSolana
      if (win.coinbaseWalletExtension?.solana) return win.coinbaseWalletExtension.solana
      return null

    case 'trust':
      if (win.trustwallet?.solana) return win.trustwallet.solana
      return null

    case 'unknown':
    default:
      if (win.phantom?.solana) return win.phantom.solana
      if (win.solflare) return win.solflare
      if (win.backpack) return win.backpack
      if (win.solana) return win.solana
      return null
  }
}

export function isSolanaWalletInstalled(providerType: SolanaWalletProvider): boolean {
  return Boolean(getSolanaProvider(providerType))
}

export async function connectSolanaWallet(
  providerType: SolanaWalletProvider = 'phantom',
  onlyIfTrusted = false
): Promise<{ success: boolean; address?: string; error?: string }> {
  try {
    const provider = getSolanaProvider(providerType)
    if (!provider) {
      return {
        success: false,
        error: `${providerType.toUpperCase()} cüzdanı tarayıcınızda bulunamadı. Lütfen eklentiyi yükleyin.`,
      }
    }

    const response = await provider.connect(onlyIfTrusted ? { onlyIfTrusted: true } : undefined)
    const pubKey = response?.publicKey || provider.publicKey

    if (!pubKey) {
      throw new Error('Solana cüzdan adresi alınamadı.')
    }

    const address = pubKey.toString ? pubKey.toString() : String(pubKey)
    saveStoredSolanaWallet(address, providerType)

    return { success: true, address }
  } catch (err: any) {
    if (onlyIfTrusted) {
      // Silent fail during auto-reconnect
      return { success: false, error: 'Auto-reconnect trusted session not found.' }
    }
    console.error('[SolanaWallet] Connection error:', err)
    let msg = err?.message
    if (err?.code === 4001 || msg.includes('User canceled')) {
      msg = 'Bağlantı isteği kullanıcı tarafından reddedildi.'
    }
    return { success: false, error: msg }
  }
}

export async function disconnectSolanaWallet(providerType: SolanaWalletProvider = 'phantom'): Promise<void> {
  try {
    const provider = getSolanaProvider(providerType)
    if (provider && typeof provider.disconnect === 'function') {
      await provider.disconnect()
    }
  } catch (err) {
    console.warn('[SolanaWallet] Disconnect notice:', err)
  } finally {
    clearStoredSolanaWallet()
  }
}

// ── Solana Web3.js RPC, Balance & Circle Gateway Integration ─────────────────
export const SOLANA_DEVNET_RPC = TESTNET_NETWORKS.Solana_Devnet.rpcUrls.primary
export const SOLANA_DEVNET_USDC_MINT = TESTNET_NETWORKS.Solana_Devnet.tokens.USDC as string
export const SOLANA_MAINNET_RPC = MAINNET_NETWORKS.Solana.rpcUrls.primary
export const SOLANA_MAINNET_USDC_MINT = MAINNET_NETWORKS.Solana.tokens.USDC as string

/** Official Circle GatewayWallet Solana program IDs (verified against live /v1/info & on-chain IDL). */
export const SOLANA_GATEWAY_WALLET_PROGRAMS = {
  mainnet: 'GATEwy4YxeiEbRJLwB6dXgg7q61e6zBPrMzYj5h1pRXQ',
  testnet: 'GATEwdfmYNELfp5wDmmR6noSr2vHnAfBPMm2PvCzX5vu',
} as const

export const SPL_TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const SPL_ASSOCIATED_TOKEN_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'

export function getSolanaConfigForMode(mode: NetworkMode = 'testnet') {
  const net = mode === 'mainnet' ? MAINNET_NETWORKS.Solana : TESTNET_NETWORKS.Solana_Devnet
  const rpcUrls = Array.from(
    new Set([net.rpcUrls.primary, ...(net.rpcUrls.fallbacks || [])].filter(Boolean))
  )
  return {
    chainKey: net.key,
    rpcUrl: rpcUrls[0],
    rpcUrls,
    usdcMint: net.tokens.USDC as string,
    gatewayWalletProgramId: SOLANA_GATEWAY_WALLET_PROGRAMS[mode],
  }
}

export async function withSolanaRpcFailover<T>(
  rpcUrls: readonly string[],
  operation: (connection: any, rpcUrl: string) => Promise<T>
): Promise<T> {
  const urls = rpcUrls.filter(Boolean)
  if (urls.length === 0) {
    throw new Error('No Solana RPC endpoints configured.')
  }
  let lastError: unknown
  for (const url of urls) {
    try {
      const connection = await getSolanaConnection(url)
      return await operation(connection, url)
    } catch (err) {
      lastError = err
      console.warn(`[SolanaWallet] RPC ${url} failed, trying fallback:`, err)
    }
  }
  throw lastError instanceof Error ? lastError : new Error('All Solana RPC endpoints failed.')
}

export interface SolanaBalances {
  sol: string
  usdc: string
}

const connectionPool = new Map<string, any>()

export async function getSolanaConnection(rpcUrl = SOLANA_DEVNET_RPC) {
  if (!connectionPool.has(rpcUrl)) {
    const { Connection } = await import('@solana/web3.js')
    connectionPool.set(rpcUrl, new Connection(rpcUrl, 'confirmed'))
  }
  return connectionPool.get(rpcUrl)
}

/**
 * Fetches native SOL and SPL USDC balances for a Solana address in the active environment.
 * Accepts either a `NetworkMode` ('mainnet' | 'testnet') or an explicit RPC URL for legacy callers.
 */
export async function fetchSolanaBalances(
  address: string,
  modeOrRpcUrl: NetworkMode | string = 'testnet'
): Promise<SolanaBalances> {
  if (!address) return { sol: '0.0000', usdc: '0.00' }
  const isMode = modeOrRpcUrl === 'mainnet' || modeOrRpcUrl === 'testnet'
  const cfg = getSolanaConfigForMode(isMode ? modeOrRpcUrl : 'testnet')
  const rpcUrls = isMode ? cfg.rpcUrls : [modeOrRpcUrl]
  const usdcMintAddress = isMode ? cfg.usdcMint : SOLANA_DEVNET_USDC_MINT

  try {
    const { PublicKey, LAMPORTS_PER_SOL } = await import('@solana/web3.js')
    const pubKey = new PublicKey(address)
    const usdcMint = new PublicKey(usdcMintAddress)
    const tokenProgramId = new PublicKey(SPL_TOKEN_PROGRAM_ID)
    const ataProgramId = new PublicKey(SPL_ASSOCIATED_TOKEN_PROGRAM_ID)
    // Read the canonical USDC ATA so UI available balance matches the exact account debited by Gateway deposit.
    const [ownerUsdcAta] = PublicKey.findProgramAddressSync(
      [pubKey.toBuffer(), tokenProgramId.toBuffer(), usdcMint.toBuffer()],
      ataProgramId
    )

    return await withSolanaRpcFailover(rpcUrls, async (connection) => {
      const lamports = await connection.getBalance(pubKey)
      const sol = (lamports / LAMPORTS_PER_SOL).toFixed(4)

      let usdc = '0.00'
      try {
        const ataBal = await connection.getTokenAccountBalance(ownerUsdcAta)
        const uiAmount = Number(ataBal?.value?.uiAmount ?? ataBal?.value?.uiAmountString ?? 0)
        if (Number.isFinite(uiAmount) && uiAmount > 0) {
          usdc = (Math.floor(uiAmount * 100) / 100).toFixed(2)
        }
      } catch (tokenErr: any) {
        const msg = String(tokenErr?.message || '')
        // Missing ATA means 0 USDC on the depositable account; rethrow transport/403 errors so failover retries.
        if (!msg.includes('could not find account') && !msg.includes('Invalid param')) {
          throw tokenErr
        }
      }

      return { sol, usdc }
    })
  } catch (err) {
    console.warn('[SolanaWallet] Failed to fetch Solana balances:', err)
    return { sol: '0.0000', usdc: '0.00' }
  }
}

/**
 * Parses a decimal USDC string (up to 6 decimal places) into u64 base subunits.
 */
export function parseSolanaUsdcAmount(amount: string): bigint {
  const trimmed = amount.trim()
  if (!/^\d+(?:\.\d{1,6})?$/.test(trimmed)) {
    throw new Error('Solana Gateway deposit amount must be greater than zero with at most 6 decimal places.')
  }
  const [whole, frac = ''] = trimmed.split('.')
  const units = BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, '0'))
  if (units <= 0n) {
    throw new Error('Solana Gateway deposit amount must be greater than zero.')
  }
  return units
}

/**
 * Builds the exact Circle GatewayWallet `deposit` TransactionInstruction on Solana
 * (Mainnet or Devnet), matching the live on-chain Anchor IDL:
 * - Discriminator: [22, 0] + u64 LE amount (10 bytes)
 * - 11 ordered accounts: payer, owner, gateway_wallet, owner_token_account,
 *   custody_token_account, deposit, depositor_denylist, token_program,
 *   system_program, event_authority, program.
 */
export async function buildSolanaGatewayDepositInstruction(params: {
  ownerAddress: string
  amount: string
  mode: NetworkMode
}) {
  const { ownerAddress, amount, mode } = params
  const amountUnits = parseSolanaUsdcAmount(amount)
  const cfg = getSolanaConfigForMode(mode)

  const { PublicKey, SystemProgram, TransactionInstruction } = await import('@solana/web3.js')
  const owner = new PublicKey(ownerAddress)
  const usdcMint = new PublicKey(cfg.usdcMint)
  const programId = new PublicKey(cfg.gatewayWalletProgramId)
  const tokenProgramId = new PublicKey(SPL_TOKEN_PROGRAM_ID)
  const ataProgramId = new PublicKey(SPL_ASSOCIATED_TOKEN_PROGRAM_ID)

  const enc = new TextEncoder()
  const [gatewayWalletPda] = PublicKey.findProgramAddressSync(
    [enc.encode('gateway_wallet')],
    programId
  )
  const [ownerTokenAccount] = PublicKey.findProgramAddressSync(
    [owner.toBuffer(), tokenProgramId.toBuffer(), usdcMint.toBuffer()],
    ataProgramId
  )
  const [custodyTokenAccount] = PublicKey.findProgramAddressSync(
    [enc.encode('gateway_wallet_custody'), usdcMint.toBuffer()],
    programId
  )
  const [depositPda] = PublicKey.findProgramAddressSync(
    [enc.encode('gateway_deposit'), usdcMint.toBuffer(), owner.toBuffer()],
    programId
  )
  const [depositorDenylistPda] = PublicKey.findProgramAddressSync(
    [enc.encode('denylist'), owner.toBuffer()],
    programId
  )
  const [eventAuthorityPda] = PublicKey.findProgramAddressSync(
    [enc.encode('__event_authority')],
    programId
  )

  const data = new Uint8Array(10)
  data[0] = 22
  data[1] = 0
  new DataView(data.buffer).setBigUint64(2, amountUnits, true)

  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: owner, isSigner: true, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
      { pubkey: gatewayWalletPda, isSigner: false, isWritable: false },
      { pubkey: ownerTokenAccount, isSigner: false, isWritable: true },
      { pubkey: custodyTokenAccount, isSigner: false, isWritable: true },
      { pubkey: depositPda, isSigner: false, isWritable: true },
      { pubkey: depositorDenylistPda, isSigner: false, isWritable: false },
      { pubkey: tokenProgramId, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: eventAuthorityPda, isSigner: false, isWritable: false },
      { pubkey: programId, isSigner: false, isWritable: false },
    ],
    data: data as any,
  })
}

/**
 * Executes a Circle Gateway USDC deposit from a connected Solana browser wallet
 * (Phantom, Solflare, Backpack, OKX, Coinbase, Trust) on Mainnet or Devnet.
 */
export async function depositSolanaToGateway(params: {
  providerType: SolanaWalletProvider
  ownerAddress: string
  amount: string
  mode: NetworkMode
}): Promise<{ signature: string; chainKey: string }> {
  const cfg = getSolanaConfigForMode(params.mode)
  const ix = await buildSolanaGatewayDepositInstruction({
    ownerAddress: params.ownerAddress,
    amount: params.amount,
    mode: params.mode,
  })
  const res = await signAndSendSolanaTransaction(
    params.providerType,
    [ix],
    cfg.rpcUrls,
    params.ownerAddress
  )
  if (!res.success || !res.signature) {
    throw new Error(res.error || 'Solana Gateway deposit failed.')
  }
  return { signature: res.signature, chainKey: cfg.chainKey }
}

/**
 * Prepares and signs/sends a Solana transaction with the connected browser wallet.
 * Supports RPC failover across primary + fallback endpoints and verifies wallet publicKey match.
 */
export async function signAndSendSolanaTransaction(
  providerType: SolanaWalletProvider,
  instructions: any[],
  rpcUrlOrUrls: string | readonly string[] = SOLANA_DEVNET_RPC,
  expectedOwnerAddress?: string
): Promise<{ success: boolean; signature?: string; error?: string }> {
  try {
    const provider = getSolanaProvider(providerType)
    if (!provider) throw new Error('Solana provider not found')
    if (!provider.publicKey) {
      throw new Error('Solana wallet is not connected. Please reconnect your wallet and try again.')
    }
    const activePubkey = provider.publicKey.toString ? provider.publicKey.toString() : String(provider.publicKey)
    if (expectedOwnerAddress && activePubkey !== expectedOwnerAddress) {
      throw new Error('Connected Solana wallet account changed. Please reconnect and verify your address.')
    }

    const { Transaction } = await import('@solana/web3.js')
    const rpcUrls = typeof rpcUrlOrUrls === 'string' ? [rpcUrlOrUrls] : rpcUrlOrUrls
    const { connection, blockhash, lastValidBlockHeight } = await withSolanaRpcFailover(
      rpcUrls,
      async (conn) => {
        const latest = await conn.getLatestBlockhash()
        return { connection: conn, ...latest }
      }
    )

    const transaction = new Transaction().add(...instructions)
    transaction.recentBlockhash = blockhash
    transaction.feePayer = provider.publicKey

    if (typeof provider.signAndSendTransaction === 'function') {
      const res = await provider.signAndSendTransaction(transaction)
      const signature = res?.signature || res
      await connection.confirmTransaction({
        signature,
        blockhash,
        lastValidBlockHeight,
      })
      return { success: true, signature }
    } else if (typeof provider.signTransaction === 'function') {
      const signed = await provider.signTransaction(transaction)
      const rawTx = signed.serialize()
      const signature = await connection.sendRawTransaction(rawTx)
      await connection.confirmTransaction({
        signature,
        blockhash,
        lastValidBlockHeight,
      })
      return { success: true, signature }
    } else {
      throw new Error('Wallet does not support signing Solana transactions.')
    }
  } catch (err: any) {
    console.error('[SolanaWallet] Transaction send error:', err)
    return { success: false, error: err?.message || 'Transaction failed.' }
  }
}
