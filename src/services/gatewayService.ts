// Circle Gateway service layer — deposit, balance query, and transfer.
// Gateway provides a unified USDC balance across multiple blockchains with
// instant (<500ms) crosschain transfers.
import {
  createWalletClient,
  custom,
  decodeEventLog,
  erc20Abi,
  getContract,
  parseUnits,
  formatUnits,
  zeroAddress,
  type Chain,
  type TransactionReceipt,
} from 'viem'
import { getResilientPublicClient, resilientReadContract, resilientWaitForReceipt } from './rpc/index.js'
import { estimateDynamicArcGasReserveUnits } from './arcGasService.js'
import { setSpendingCeiling } from './spendingCeilingService.js'
import { exactApprovalAmount } from '../utils/approvalUtils.js'
import { logger } from '../utils/logger.js'

/** Scoped logger: gateway diagnostics must not be raw console output in production. */
const gatewayLog = logger.createScope('gatewayService')
import {
  GATEWAY_API,
  GATEWAY_EIP712_DOMAIN,
  GATEWAY_EIP712_TYPES,
  GATEWAY_GAS_LIMITS,
  GATEWAY_MINTER_ABI,
  GATEWAY_WALLET_ABI,
  getGatewayApiUrl,
  getGatewayContractsForMode,
  getGatewayDomainsForMode,
  getUsdcAddressesForMode,
} from '../config/gatewayConfig.js'
import { getNetwork, type NetworkMode } from '../config/networks/networkRegistry.js'

// ── Types ────────────────────────────────────────────────────────────────────

export interface GatewayBalanceItem {
  domain: number
  depositor: string
  balance: string
}

export interface GatewayBalanceResponse {
  token: string
  balances: GatewayBalanceItem[]
}

export interface GatewayDepositResult {
  approveTxHash: string
  depositTxHash: string
  amount: string
  chain: string
  /** REAL fee paid by the deposit tx, resolved from its receipt. */
  depositFee?: PaidNetworkFee
  /** REAL fee paid by the ERC-20 approval tx, when one was submitted. */
  approvalFee?: PaidNetworkFee
}

export interface GatewayTransferResult {
  burnIntent: any
  signature: string
  attestation: string
  mintSignature: string
  mintTxHash: string
  amount: string
  effectiveAmount?: string
  sourceChain: string
  destinationChain: string
  recipient: string
  /** Exact fee returned by Circle `/v1/transfer` (`fees.total`), or signed `≤ maxFee` ceiling. */
  gatewayFee?: string
}

export interface GatewayTransferParams {
  provider: any // EIP-1193 provider
  sourceChain: string
  destinationChain: string
  amount: string
  recipient?: string
  sourceChainDef: Chain
  destinationChainDef: Chain
  /** Runtime network mode; inferred from sourceChainDef.testnet when omitted. */
  mode?: NetworkMode
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function toBytes32(address: `0x${string}`): `0x${string}` {
  return `0x${address.toLowerCase().replace(/^0x/, '').padStart(64, '0')}` as const
}

function randomHex32(): `0x${string}` {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}` as const
}

const ERC20_TRANSFER_EVENT_ABI = [{
  type: 'event', name: 'Transfer',
  inputs: [
    { type: 'address', indexed: true, name: 'from' },
    { type: 'address', indexed: true, name: 'to' },
    { type: 'uint256', indexed: false, name: 'value' },
  ],
}] as const

/**
 * Slip margin for delivery verification, sized at Circle's 0.005% transfer fee,
 * rounded up and expressed in 6-decimal USDC subunits.
 *
 * Circle charges its Gateway cost from the unified Gateway balance at burn time
 * and mints the full principal, so a Gateway mint is expected to deliver the
 * exact amount. This ceiling stays as a small tolerance so a delivery one unit
 * short can never be mistaken for a failed transfer.
 */
export function gatewayTransferFeeCeiling(amount: string): bigint {
  let units: bigint
  try {
    units = parseUnits(amount, 6)
  } catch {
    return 0n
  }
  if (units <= 0n) return 0n
  return (units * 5n + 99_999n) / 100_000n
}

/**
 * Exact USDC a Gateway mint delivered to `recipient`, in 6-decimal subunits.
 *
 * This proves what the recipient RECEIVED, which is the full bridged principal:
 * Circle debits its Gateway cost from the unified Gateway balance at burn time
 * instead of deducting it here (a live mint receipt holds exactly one USDC mint
 * and no fee movement). Returns `null` when the mint cannot be proven (malformed
 * input, failed transaction, different recipient, RPC failure) so callers omit
 * the amount instead of guessing.
 */
export async function resolveDestinationUsdcMintAmount(
  chainKey: string,
  txHash: string,
  recipient: string,
  mode?: NetworkMode
): Promise<bigint | null> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash) || !/^0x[0-9a-fA-F]{40}$/.test(recipient)) return null
  const network = getNetwork(chainKey)
  const effectiveMode: NetworkMode = mode ?? (network?.testnet === false ? 'mainnet' : 'testnet')
  const tokenAddress = getUsdcAddressesForMode(effectiveMode)[chainKey]
  if (!network?.viemChain || !tokenAddress) return null

  try {
    const publicClient = getResilientPublicClient(network.viemChain)
    const receipt = await publicClient.getTransactionReceipt({ hash: txHash as `0x${string}` })
    if (receipt.status !== 'success' || receipt.transactionHash.toLowerCase() !== txHash.toLowerCase()) return null
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== tokenAddress.toLowerCase()) continue
      try {
        const decoded = decodeEventLog({ abi: ERC20_TRANSFER_EVENT_ABI, data: log.data, topics: log.topics })
        const from = String((decoded.args as any).from).toLowerCase()
        const to = String((decoded.args as any).to).toLowerCase()
        if (from === '0x0000000000000000000000000000000000000000' && to === recipient.toLowerCase()) {
          return BigInt((decoded.args as any).value)
        }
      } catch {
        continue
      }
    }
    return null
  } catch {
    return null
  }
}

/**
 * USDC (6 decimals) a proven mint delivered to the recipient. This is the whole
 * principal the transfer was signed for: Circle never deducts its fee from the
 * minted amount, so this equals the bridged amount whenever the mint proves the
 * full delivery.
 */
export function gatewayDeliveredUsdc(mintedSubunits: bigint): string | null {
  if (mintedSubunits < 0n) return null
  return formatUnits(mintedSubunits, 6)
}

/**
 * Verify a destination-chain receipt contains the exact native USDC mint/transfer.
 *
 * `feeTolerance` widens the acceptance floor to `amount − feeTolerance` as a
 * slip margin, so a delivery one unit short is not misreported as a failed
 * transfer. Callers pass `gatewayTransferFeeCeiling(amount)`; the default of 0
 * keeps the strict exact-amount check.
 */
export async function verifyDestinationUsdcMint(
  chainKey: string,
  txHash: string,
  recipient: string,
  amount: string,
  feeTolerance: bigint = 0n,
  mode?: NetworkMode
): Promise<boolean> {
  if (!/^\d+(?:\.\d{1,6})?$/.test(amount)) return false
  const minted = await resolveDestinationUsdcMintAmount(chainKey, txHash, recipient, mode)
  if (minted === null) return false
  const expectedAmount = parseUnits(amount, 6)
  const minReceived = expectedAmount > feeTolerance ? expectedAmount - feeTolerance : 0n
  return minted >= minReceived
}

import { assertNetwork } from './chainSwitchService.js'

export async function ensureChain(provider: any, chain: Chain): Promise<void> {
  await assertNetwork(chain, provider)
}

// ── Balance Query ────────────────────────────────────────────────────────────

// ── HTTP resilience ─────────────────────────────────────────────────────────
/** Per-attempt timeout for Circle Gateway REST reads. */
export const GATEWAY_HTTP_TIMEOUT_MS = 8_000
/** Total attempts (initial + retries) for transient Circle Gateway failures. */
export const GATEWAY_HTTP_MAX_ATTEMPTS = 3
/** Linear backoff base between retries: attempt 1 → 600ms, attempt 2 → 1200ms. */
export const GATEWAY_HTTP_RETRY_BASE_DELAY_MS = 600

export interface GatewayFetchRetryOptions {
  attempts?: number
  timeoutMs?: number
  baseDelayMs?: number
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * fetch() wrapper for Circle Gateway REST **read** endpoints. Every attempt is bounded by a
 * timeout so a hung socket can never stall the 10s balance poll, and transient failures
 * (network errors, timeouts, HTTP 429/5xx) are retried with a linear backoff. Non-retryable
 * 4xx responses fail immediately, and only ok Responses are returned to the caller.
 *
 * Do NOT use this for state-changing Gateway endpoints (deposit/transfer): retrying those
 * could double-submit a transaction.
 */
export async function fetchGatewayWithRetry(
  url: string,
  init: RequestInit,
  options: GatewayFetchRetryOptions = {}
): Promise<Response> {
  const attempts = options.attempts ?? GATEWAY_HTTP_MAX_ATTEMPTS
  const timeoutMs = options.timeoutMs ?? GATEWAY_HTTP_TIMEOUT_MS
  const baseDelayMs = options.baseDelayMs ?? GATEWAY_HTTP_RETRY_BASE_DELAY_MS

  let lastError: Error = new Error('Gateway request failed')

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let retryable = true
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
      if (response.ok) return response

      const errorBody = await response.text().catch(() => '')
      lastError = new Error(`Gateway API error: ${response.status} - ${errorBody}`)
      retryable = response.status === 429 || response.status >= 500
    } catch (err) {
      // Network failures and per-attempt timeouts are always worth one more try.
      lastError = err instanceof Error ? err : new Error(String(err))
    }

    if (!retryable || attempt === attempts) break
    gatewayLog.warn(`[GatewayAPI] ↻ attempt ${attempt}/${attempts} failed (${lastError.message}), retrying...`)
    await sleep(baseDelayMs * attempt)
  }

  gatewayLog.error('[GatewayAPI] ✗ Request failed:', lastError.message)
  throw lastError
}

/**
 * Query the Gateway unified balance for a wallet address across all supported
 * testnet chains. Returns the total confirmed balance and per-chain breakdown.
 */
export async function getGatewayBalances(
  address: string,
  network: 'testnet' | 'mainnet' = 'testnet'
): Promise<GatewayBalanceResponse> {
  const url = `${GATEWAY_API[network]}/balances`
  const isEvmAddress = address.startsWith('0x') && address.length === 42
  const isSolanaAddress = !address.startsWith('0x') && address.length >= 32 && address.length <= 44

  // Only include domains compatible with the address format:
  // - EVM addresses (0x...) → include all domains EXCEPT Solana (5)
  // - Solana addresses (base58) → include only Solana domain (5)
  const domains = getGatewayDomainsForMode(network)
  const sources = Object.entries(domains)
    .filter(([_, domain]) => {
      if (isEvmAddress && domain === 5) return false // Skip Solana for EVM wallets
      if (isSolanaAddress && domain !== 5) return false // Only Solana for Solana wallets
      return true
    })
    .map(([_, domain]) => ({
      domain,
      depositor: address,
    }))

  gatewayLog.debug(`[GatewayAPI] → POST ${url}`)
  gatewayLog.debug(`[GatewayAPI]   Address type: ${isEvmAddress ? 'EVM' : isSolanaAddress ? 'Solana' : 'unknown'}`)
  gatewayLog.debug(`[GatewayAPI]   Body:`, JSON.stringify({ token: 'USDC', sources }))

  const response = await fetchGatewayWithRetry(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: 'USDC',
      sources,
    }),
  })

  gatewayLog.debug(`[GatewayAPI] ← Status: ${response.status} ${response.statusText}`)

  const data = (await response.json()) as GatewayBalanceResponse
  gatewayLog.debug(`[GatewayAPI] ✓ Success response:`, data)
  return data
}

/**
 * Get the total confirmed Gateway balance for a wallet address.
 */
export async function getGatewayTotalBalance(
  address: string,
  network: 'testnet' | 'mainnet' = 'testnet'
): Promise<string> {
  const data = await getGatewayBalances(address, network)
  const total = (data.balances || []).reduce(
    (sum, item) => sum + parseFloat(item.balance),
    0
  )
  gatewayLog.debug(`[GatewayAPI] Total balance for ${address}: ${total.toFixed(6)} USDC`)
  return total.toFixed(6)
}

// ── Deposit ──────────────────────────────────────────────────────────────────

/**
 * Deposit USDC into the Gateway unified balance from a browser wallet.
 *
 * Flow:
 * 1. Approve the Gateway Wallet contract to spend USDC
 * 2. Call `deposit(token, value)` on the Gateway Wallet contract
 */
export async function depositToGateway(
  provider: any,
  chainKey: string,
  amount: string,
  chainDef: Chain,
  tokenSymbol: 'USDC',
  mode?: NetworkMode
): Promise<GatewayDepositResult> {
  const account = (await provider.request({
    method: 'eth_requestAccounts',
  })) as string[]

  if (!account?.[0]) {
    throw new Error('No wallet account returned')
  }

  const address = account[0] as `0x${string}`
  await ensureChain(provider, chainDef)

  const walletClient = createWalletClient({
    account: address,
    chain: chainDef,
    transport: custom(provider),
  })

  // Use centralized resilient RPC client with multi-endpoint fallback
  const publicClient = getResilientPublicClient(chainDef)

  const effectiveMode: NetworkMode = mode ?? (chainDef.testnet ? 'testnet' : 'mainnet')
  const tokenAddress = getUsdcAddressesForMode(effectiveMode)[chainKey]
  if (!tokenAddress) {
    throw new Error(`No ${tokenSymbol} address configured for ${chainKey}`)
  }

  const gatewayWallet = getGatewayContractsForMode(effectiveMode).gatewayWallet
  if (!/^\d+(?:\.\d{1,6})?$/.test(amount) || parseUnits(amount, 6) <= 0n) {
    throw new Error('Gateway deposit amount must be greater than zero and have at most 6 decimal places.')
  }
  const amountBaseUnits = parseUnits(amount, 6)

  // Pre-flight Step 0: Check token balance and enforce Arc Testnet native gas reserve
  try {
    const userBalance = await resilientReadContract(publicClient, {
      address: tokenAddress,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [address],
    })

    // On Arc (testnet & mainnet), USDC is the native gas token.
    // Reserve live dynamic Arc L1 gas (approve + deposit) instead of a hardcoded 0.05 USDC floor.
    const isArcChain = chainKey === 'Arc_Testnet' || chainKey === 'Arc'
    let gasReserve = 0n
    if (isArcChain && tokenSymbol === 'USDC') {
      const { reserveUnits } = await estimateDynamicArcGasReserveUnits({
        client: publicClient,
        gasLimit: GATEWAY_GAS_LIMITS.approve + GATEWAY_GAS_LIMITS.deposit,
      })
      gasReserve = reserveUnits
    }
    const requiredBalance = amountBaseUnits + gasReserve

    if (userBalance < requiredBalance) {
      if (isArcChain && tokenSymbol === 'USDC') {
        throw new Error(
          `Insufficient USDC balance on ${chainDef.name} for deposit + gas. ` +
          `Your balance is ${(Number(userBalance) / 1e6).toFixed(6)} USDC, but depositing ${amount} USDC requires at least ${(Number(requiredBalance) / 1e6).toFixed(6)} USDC (reserving ${formatUnits(gasReserve, 6)} USDC for gas).`
        )
      } else {
        throw new Error(
          `Insufficient ${tokenSymbol} balance. You have ${(Number(userBalance) / 1e6).toFixed(6)} ${tokenSymbol}, but requested ${amount}.`
        )
      }
    }
  } catch (balanceErr: any) {
    if (balanceErr.message?.includes('Insufficient')) throw balanceErr
    throw new Error(`Could not verify ${tokenSymbol} balance before Gateway deposit; refusing to approve or submit: ${balanceErr?.message || 'balance read failed'}`)
  }

  // Step 1 (Circle Official Spec): Check allowance and approve Gateway Wallet if needed
  let approveTxHash = ''
  let approvalFee: PaidNetworkFee | undefined
  let currentAllowance = 0n
  try {
    currentAllowance = await resilientReadContract(publicClient, {
      address: tokenAddress,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [address, gatewayWallet],
    })
    gatewayLog.debug(`[Gateway Deposit] Current allowance for ${gatewayWallet}: ${(Number(currentAllowance) / 1e6).toFixed(6)} ${tokenSymbol}`)
  } catch (allowanceErr) {
    gatewayLog.warn(`[Gateway Deposit] Could not read allowance, will attempt approve:`, allowanceErr)
  }

  const requiresApprove = currentAllowance < amountBaseUnits

  if (requiresApprove) {
    // Exact-amount approval (audit #6/#11): the Gateway Wallet is authorized for
    // precisely this deposit and nothing more, so no allowance is left standing for a
    // future (or compromised) call to reuse. USDC has 6 decimals everywhere Gateway
    // deposits are supported (also asserted above).
    const approvalAmount = exactApprovalAmount(amountBaseUnits)

    gatewayLog.debug(
      `[Gateway Deposit] Step 1/2: Approving exactly ${amount} ${tokenSymbol} on ${chainKey} (allowance ${approvalAmount.toString()} units)...`
    )

    // Calculate safe gas limit for approve
    let gasLimit: bigint = GATEWAY_GAS_LIMITS.approve
    try {
      const estimatedGas = await publicClient.estimateContractGas({
        address: tokenAddress,
        abi: erc20Abi,
        functionName: 'approve',
        args: [gatewayWallet, approvalAmount],
        account: address,
      })
      gasLimit = (estimatedGas * 130n) / 100n // +30% buffer
    } catch (gasErr) {
      gatewayLog.warn(`[Gateway Deposit] Approve gas estimate fallback to 100_000:`, gasErr)
      gasLimit = 100_000n
    }

    try {
      approveTxHash = await walletClient.writeContract({
        address: tokenAddress,
        abi: erc20Abi,
        functionName: 'approve',
        args: [gatewayWallet, approvalAmount],
        chain: chainDef,
        account: address,
        gas: gasLimit,
      })
      gatewayLog.debug(`[Gateway Deposit] Approve tx submitted: ${approveTxHash}`)
      const approveRes = await resilientWaitForReceipt(
        publicClient,
        approveTxHash as `0x${string}`,
        'Gateway Deposit Approve',
        120_000
      )
      if (approveRes.status !== 'success' || !approveRes.receipt || approveRes.receipt.transactionHash.toLowerCase() !== approveTxHash.toLowerCase()) {
        throw new Error(approveRes.status === 'reverted' ? 'Token approval reverted on-chain.' : 'Token approval receipt is not confirmed; deposit was not submitted.')
      }
      approvalFee = paidNetworkFeeFromReceipt(approveRes.receipt, chainKey)
      setSpendingCeiling(address, tokenSymbol, Number(amount), approveTxHash, effectiveMode)
      gatewayLog.debug(`[Gateway Deposit] Approve confirmed in block ${approveRes.blockNumber}, approved amount recorded: ${amount} ${tokenSymbol}`)
    } catch (err: any) {
      gatewayLog.error(`[Gateway Deposit] Approve failed:`, err)
      throw err
    }
  } else {
    gatewayLog.debug(
      `[Gateway Deposit] Step 1/2 skipped: Allowance already sufficient on-chain (${(Number(currentAllowance) / 1e6).toFixed(2)} >= ${amount} ${tokenSymbol})`
    )
  }

  // Step 2 (Circle Official Spec): Call deposit on the Gateway Wallet contract
  let depositGasLimit: bigint = GATEWAY_GAS_LIMITS.deposit
  try {
    const estimatedGas = await publicClient.estimateContractGas({
      address: gatewayWallet,
      abi: GATEWAY_WALLET_ABI,
      functionName: 'deposit',
      args: [tokenAddress, amountBaseUnits],
      account: address,
    })
    depositGasLimit = (estimatedGas * 130n) / 100n
  } catch (gasErr) {
    gatewayLog.warn(`[Gateway Deposit] Deposit gas estimate fallback to 150_000:`, gasErr)
    depositGasLimit = 150_000n
  }

  gatewayLog.debug(`[Gateway Deposit] Step 2/2: Depositing ${amount} ${tokenSymbol} into Gateway...`)
  const depositTxHash = await walletClient.writeContract({
    address: gatewayWallet,
    abi: GATEWAY_WALLET_ABI,
    functionName: 'deposit',
    args: [tokenAddress, amountBaseUnits],
    chain: chainDef,
    account: address,
    gas: depositGasLimit,
  })
  gatewayLog.debug(`[Gateway Deposit] Deposit tx submitted: ${depositTxHash}`)
  const depositRes = await resilientWaitForReceipt(
    publicClient,
    depositTxHash as `0x${string}`,
    'Gateway Deposit',
    120_000
  )
  if (depositRes.status !== 'success' || !depositRes.receipt || depositRes.receipt.transactionHash.toLowerCase() !== depositTxHash.toLowerCase()) {
    throw new Error(depositRes.status === 'reverted' ? 'Gateway deposit transaction reverted on-chain.' : 'Gateway deposit receipt is not confirmed; balance remains pending.')
  }
  const depositFee = paidNetworkFeeFromReceipt(depositRes.receipt, chainKey)
  gatewayLog.debug(`[Gateway Deposit] Deposit confirmed in block ${depositRes.blockNumber}`)
  gatewayLog.debug(`[Gateway Deposit] Deposit tx: ${depositTxHash}`)
  if (depositFee) {
    gatewayLog.debug(`[Gateway Deposit] Network fee paid: ${depositFee.amount} ${depositFee.symbol}`)
  }

  return {
    approveTxHash,
    depositTxHash,
    amount,
    chain: chainKey,
    depositFee,
    approvalFee,
  }
}

// ── Paid fee resolution ─────────────────────────────────────────────────────

/** Exact fee a confirmed transaction charged, in the chain's native currency. */
export interface PaidNetworkFee {
  /** Fee amount formatted from the receipt's gasUsed × effectiveGasPrice. */
  amount: string
  /** Native currency the fee was charged in (USDC on Arc, ETH on Base Sepolia, ...). */
  symbol: string
}

/** Upper bound for the post-deposit receipt read so the success card never hangs. */
const PAID_FEE_READ_TIMEOUT_MS = 6_000

/**
 * Formats the REAL paid fee from an already-fetched receipt (gasUsed × effectiveGasPrice).
 * Returns undefined when the receipt or its gas fields are missing, so callers never
 * present an estimate in place of a paid amount.
 */
export function paidNetworkFeeFromReceipt(
  receipt: TransactionReceipt | undefined,
  chainKey: string
): PaidNetworkFee | undefined {
  if (!receipt || receipt.status !== 'success') return undefined
  const gasUsed = receipt.gasUsed
  const effectiveGasPrice = (receipt as any).effectiveGasPrice ?? (receipt as any).gasPrice
  if (gasUsed == null || effectiveGasPrice == null) return undefined
  const feeWei = gasUsed * effectiveGasPrice
  if (feeWei < 0n) return undefined
  const network = getNetwork(chainKey)
  const decimals = network?.nativeCurrency?.decimals ?? 18
  const symbol = network?.nativeCurrency?.symbol || 'ETH'
  // formatUnits is exact and already drops trailing zeros; the paid value is never rounded.
  return { amount: formatUnits(feeWei, decimals), symbol }
}

/**
 * Reads the REAL network fee a mined transaction paid straight from its receipt
 * (gasUsed × effectiveGasPrice) — the same number the block explorer shows. Never
 * substitutes an estimate: when the receipt or its gas fields cannot be read, it
 * resolves to undefined so callers omit the fee row entirely.
 */
export async function resolvePaidNetworkFee(
  chainKey: string,
  txHash?: string | null
): Promise<PaidNetworkFee | undefined> {
  if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) return undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const network = getNetwork(chainKey)
    const client = getResilientPublicClient(network?.viemChain || chainKey)
    const receipt = await Promise.race([
      client.getTransactionReceipt({ hash: txHash as `0x${string}` }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Network fee read timed out')), PAID_FEE_READ_TIMEOUT_MS)
      }),
    ])
    return paidNetworkFeeFromReceipt(receipt, chainKey)
  } catch {
    return undefined
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// ── Transfer (Burn + Mint) ───────────────────────────────────────────────────

/**
 * Transfer USDC from the Gateway unified balance to a destination chain.
 *
 * Flow:
 * 1. Build a Gateway burn intent (EIP-712 typed data)
 * 2. Sign it with the source wallet
 * 3. Submit to the Gateway `/transfer` API
 * 4. Switch to the destination chain
 * 5. Call `gatewayMint` on the destination chain
 */
// ── Canonical Gateway burn-intent fee ─────────────────────────────────────────
// Circle's Gateway `/estimate` endpoint is the source of truth for `maxFee`.
// The UCW path already signs only quoted values; `transferFromGateway` uses the
// same quote so both flows escalate together when Circle's real fee exceeds the
// local approximation.

/**
 * Dynamic safety buffer added on top of Circle's live `/v1/estimate` quote so
 * gas spikes between quote and submission do not reject the burn intent.
 * Chain-agnostic: scales proportionally (+5%, minimum +0.002 USDC) with no
 * hardcoded per-chain fee table.
 */
const GATEWAY_FEE_BUFFER_BPS = 500n // +5%
const GATEWAY_FEE_BUFFER_DENOMINATOR = 10_000n
const GATEWAY_FEE_MIN_BUFFER_UNITS = 2_000n // +0.002 USDC

/** Probe address used by read-only UI fee quotes before a wallet/recipient is provided. */
const GATEWAY_QUOTE_PROBE_ADDRESS = '0x000000000000000000000000000000000000dEaD' as const

/** Probe amount (0.01 USDC) used to quote chain gas when the user has not typed an amount yet. */
const GATEWAY_QUOTE_PROBE_UNITS = 10_000n

/** Never-expiring burn-intent block-height ceiling (2^256 − 1). */
export const MAX_BLOCK_HEIGHT = 2n ** 256n - 1n

export interface GatewayTransferSpecPayload {
  version: number
  sourceDomain: number
  destinationDomain: number
  sourceContract: string
  destinationContract: string
  sourceToken: string
  destinationToken: string
  sourceDepositor: string
  destinationRecipient: string
  sourceSigner: string
  destinationCaller: string
  value: bigint
  salt: string
  hookData: string
}

export interface GatewayFeeQuote {
  /** Exact `maxFee` returned by Circle `/v1/estimate` (6-decimal USDC subunits). */
  rawMaxFeeUnits: bigint
  /** Buffered `maxFee` ceiling (`+5%`, min `+0.002 USDC`) for traffic-spike resilience. */
  maxFeeUnits: bigint
  /** Minimum fee required by execution (`maxFeeUnits` for UCW forwarder, `rawMaxFeeUnits` for EVM). */
  minRequiredFeeUnits: bigint
  /** `maxFeeUnits` as a decimal USDC number (for UI breakdown and MAX reserves). */
  maxFeeUsdc: number
  /** `minRequiredFeeUnits` as a decimal USDC number. */
  minRequiredFeeUsdc: number
  maxBlockHeight: bigint
}

/** Formats the Gateway fee for receipts: exact Circle `fees.total` when returned, else `≤ maxFee`. */
export function formatGatewayTransferFee(
  apiFeesTotal: string | number | undefined,
  signedMaxFeeUnits: bigint
): string {
  if (apiFeesTotal !== undefined && apiFeesTotal !== null) {
    const num = typeof apiFeesTotal === 'number' ? apiFeesTotal : parseFloat(String(apiFeesTotal))
    if (Number.isFinite(num) && num > 0) {
      return `${num.toFixed(6).replace(/\.?0+$/, '') || '0'} USDC`
    }
  }
  const ceiling = formatUnits(signedMaxFeeUnits, 6).replace(/\.?0+$/, '') || '0'
  return `≤ ${ceiling} USDC`
}
export function applyGatewayFeeBuffer(rawMaxFeeUnits: bigint): bigint {
  if (rawMaxFeeUnits <= 0n) return 0n
  const percentBuffer = (rawMaxFeeUnits * GATEWAY_FEE_BUFFER_BPS) / GATEWAY_FEE_BUFFER_DENOMINATOR
  const buffer =
    percentBuffer > GATEWAY_FEE_MIN_BUFFER_UNITS ? percentBuffer : GATEWAY_FEE_MIN_BUFFER_UNITS
  return rawMaxFeeUnits + buffer
}

/**
 * Picks the burn-intent `maxFee` given a live quote and the confirmed source balance:
 * - Uses the full buffered ceiling when `balance >= amount + bufferedMaxFee`.
 * - On tight balances (`amount + rawMaxFee <= balance < amount + bufferedMaxFee`),
 *   clamps the safety margin to available headroom (`balance - amount`, still `>= rawMaxFee`).
 * - Returns `null` when `balance < amount + rawMaxFee` (genuinely insufficient).
 */
export function resolveBoundedGatewayMaxFee(
  rawMaxFeeUnits: bigint,
  bufferedMaxFeeUnits: bigint,
  burnValueUnits: bigint,
  availableBalanceUnits: bigint
): bigint | null {
  if (availableBalanceUnits < burnValueUnits + rawMaxFeeUnits) return null
  if (availableBalanceUnits >= burnValueUnits + bufferedMaxFeeUnits) return bufferedMaxFeeUnits
  return availableBalanceUnits - burnValueUnits
}

/**
 * Asks Circle's Gateway `/estimate` endpoint for the canonical `maxFee` and
 * `maxBlockHeight` that must be encoded in the burn intent.
 *
 * With `useForwarder = true` the returned `maxFee` already includes the dynamic
 * safety buffer (Circle's forwarding quote can move by a few subunits before
 * submission). `rawMaxFee` preserves the unbuffered value returned by Circle.
 *
 * Returns `null` when the endpoint is unreachable so callers fail closed
 * instead of signing an intent with a guessed fee.
 */
export async function estimateGatewayMaxFee(
  spec: GatewayTransferSpecPayload,
  useForwarder: boolean = false,
  mode?: NetworkMode,
  signal?: AbortSignal
): Promise<{ rawMaxFee: bigint; maxFee: bigint; maxBlockHeight: bigint } | null> {
  try {
    const gatewayApiUrl = getGatewayApiUrl(mode)
    const response = await fetch(
      `${gatewayApiUrl}/estimate?enableForwarder=${useForwarder ? 'true' : 'false'}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify([{ spec }], (_key, value) =>
          typeof value === 'bigint' ? value.toString() : value
        ),
      }
    )

    if (!response.ok) {
      gatewayLog.warn(
        `[estimateGatewayMaxFee] /estimate returned HTTP ${response.status}; no fee quote available.`
      )
      return null
    }

    const payload: any = await response.json()
    const item = Array.isArray(payload) ? payload[0] : payload?.body?.[0]
    const burnIntent = item?.burnIntent
    if (!burnIntent?.maxFee) {
      gatewayLog.warn('[estimateGatewayMaxFee] /estimate response did not contain maxFee; no fee quote available.')
      return null
    }

    const rawMaxFee = BigInt(burnIntent.maxFee)
    const maxBlockHeight = burnIntent.maxBlockHeight ? BigInt(burnIntent.maxBlockHeight) : MAX_BLOCK_HEIGHT
    if (rawMaxFee <= 0n || maxBlockHeight <= 0n) return null
    const maxFee = useForwarder ? applyGatewayFeeBuffer(rawMaxFee) : rawMaxFee

    return {
      rawMaxFee,
      maxFee,
      maxBlockHeight,
    }
  } catch (err: any) {
    if (err?.name !== 'AbortError') {
      gatewayLog.warn('[estimateGatewayMaxFee] /estimate request failed; no fee quote available:', err)
    }
    return null
  }
}

/**
 * High-level live Gateway fee quote helper for UI surfaces (`BridgeModal`, `SendModal`,
 * `PoolsTab`, `gatewayRouteScout`). Uses Circle `/v1/estimate` directly with no hardcoded
 * per-chain fee table; returns `null` when the route cannot be quoted or the API is down.
 */
export async function quoteGatewayBridgeFee(params: {
  sourceChain: string
  destinationChain: string
  amount?: string | number
  account?: string
  recipient?: string
  useForwarder: boolean
  mode?: NetworkMode
  signal?: AbortSignal
}): Promise<GatewayFeeQuote | null> {
  const sourceNet = getNetwork(params.sourceChain)
  const effectiveMode: NetworkMode =
    params.mode ?? (sourceNet?.testnet === false ? 'mainnet' : 'testnet')
  const gatewayDomains = getGatewayDomainsForMode(effectiveMode)
  const usdcAddresses = getUsdcAddressesForMode(effectiveMode)
  const gatewayContracts = getGatewayContractsForMode(effectiveMode)

  const sourceDomain = gatewayDomains[params.sourceChain]
  const destinationDomain = gatewayDomains[params.destinationChain]
  const sourceUsdc = usdcAddresses[params.sourceChain]
  const destUsdc = usdcAddresses[params.destinationChain]
  if (
    sourceDomain === undefined ||
    destinationDomain === undefined ||
    !sourceUsdc ||
    !destUsdc
  ) {
    return null
  }

  let valueUnits = GATEWAY_QUOTE_PROBE_UNITS
  const rawAmt = typeof params.amount === 'number'
    ? (Number.isFinite(params.amount) && params.amount > 0 ? params.amount.toFixed(6) : '')
    : String(params.amount ?? '').trim()
  if (/^\d+(?:\.\d{1,6})?$/.test(rawAmt)) {
    const parsed = parseUnits(rawAmt, 6)
    if (parsed > 0n) valueUnits = parsed
  }

  const acct = (params.account && /^0x[0-9a-fA-F]{40}$/.test(params.account)
    ? params.account
    : GATEWAY_QUOTE_PROBE_ADDRESS) as `0x${string}`
  const rcpt = (params.recipient && /^0x[0-9a-fA-F]{40}$/.test(params.recipient)
    ? params.recipient
    : acct) as `0x${string}`

  const spec: GatewayTransferSpecPayload = {
    version: 1,
    sourceDomain,
    destinationDomain,
    sourceContract: toBytes32(gatewayContracts.gatewayWallet),
    destinationContract: toBytes32(gatewayContracts.gatewayMinter),
    sourceToken: toBytes32(sourceUsdc),
    destinationToken: toBytes32(destUsdc),
    sourceDepositor: toBytes32(acct),
    destinationRecipient: toBytes32(rcpt),
    sourceSigner: toBytes32(acct),
    destinationCaller: toBytes32(zeroAddress),
    value: valueUnits,
    salt: randomHex32(),
    hookData: '0x',
  }

  const estimate = await estimateGatewayMaxFee(
    spec,
    params.useForwarder,
    effectiveMode,
    params.signal
  )
  if (!estimate) return null

  const maxFeeUnits = params.useForwarder
    ? estimate.maxFee
    : applyGatewayFeeBuffer(estimate.rawMaxFee)
  const minRequiredFeeUnits = params.useForwarder ? maxFeeUnits : estimate.rawMaxFee

  return {
    rawMaxFeeUnits: estimate.rawMaxFee,
    maxFeeUnits,
    minRequiredFeeUnits,
    maxFeeUsdc: Number(formatUnits(maxFeeUnits, 6)),
    minRequiredFeeUsdc: Number(formatUnits(minRequiredFeeUnits, 6)),
    maxBlockHeight: estimate.maxBlockHeight,
  }
}

export async function transferFromGateway(
  params: GatewayTransferParams
): Promise<GatewayTransferResult> {
  const {
    provider,
    sourceChain,
    destinationChain,
    amount,
    recipient,
    sourceChainDef,
    destinationChainDef,
    mode,
  } = params

  const accounts = (await provider.request({
    method: 'eth_requestAccounts',
  })) as string[]

  if (!accounts?.[0]) {
    throw new Error('No wallet account returned')
  }

  const account = accounts[0] as `0x${string}`
  const destRecipient = (recipient || account) as `0x${string}`

  if (!/^\d+(?:\.\d{1,6})?$/.test(amount) || parseUnits(amount, 6) <= 0n) {
    throw new Error('Gateway transfer amount must be greater than zero and have at most 6 decimal places.')
  }

  const effectiveMode: NetworkMode = mode ?? (sourceChainDef?.testnet === false ? 'mainnet' : 'testnet')
  const gatewayDomains = getGatewayDomainsForMode(effectiveMode)
  const usdcAddresses = getUsdcAddressesForMode(effectiveMode)
  const gatewayContracts = getGatewayContractsForMode(effectiveMode)
  const gatewayApiUrl = getGatewayApiUrl(effectiveMode)

  const sourceDomain = gatewayDomains[sourceChain]
  const destinationDomain = gatewayDomains[destinationChain]
  if (sourceDomain === undefined || destinationDomain === undefined) {
    throw new Error(`Unsupported ${effectiveMode} chain: ${sourceChain} or ${destinationChain}`)
  }

  const sourceUsdc = usdcAddresses[sourceChain]
  const destUsdc = usdcAddresses[destinationChain]
  if (!sourceUsdc || !destUsdc) {
    throw new Error(`No USDC address configured for ${sourceChain} or ${destinationChain} (${effectiveMode})`)
  }

  const gatewayWallet = gatewayContracts.gatewayWallet
  const gatewayMinter = gatewayContracts.gatewayMinter

  // Step 1: Switch to source chain and sign the burn intent
  await ensureChain(provider, sourceChainDef)

  const sourceWalletClient = createWalletClient({
    account,
    chain: sourceChainDef,
    transport: custom(provider),
  })

  const burnValue = parseUnits(amount, 6)

  // The burn-intent spec is built once so the fee estimate and the signed intent
  // share the exact same payload (including the salt), mirroring the UCW path.
  // Deliberately not annotated: inference preserves the `0x${string}` literal
  // types the burn-intent signature requires (the structurally wider interface
  // still accepts this object for the fee estimate).
  const spec = {
    version: 1,
    sourceDomain,
    destinationDomain,
    sourceContract: toBytes32(gatewayWallet),
    destinationContract: toBytes32(gatewayMinter),
    sourceToken: toBytes32(sourceUsdc),
    destinationToken: toBytes32(destUsdc),
    sourceDepositor: toBytes32(account),
    destinationRecipient: toBytes32(destRecipient),
    sourceSigner: toBytes32(account),
    destinationCaller: toBytes32(zeroAddress),
    value: burnValue,
    salt: randomHex32(),
    hookData: '0x' as const,
  }

  // Circle's `/estimate` is the single source of truth for both cross-chain and
  // same-domain transfers (same-domain still incurs source-chain burn gas).
  // Fail closed when the quote is unavailable instead of signing with a static floor.
  const quote = await estimateGatewayMaxFee(spec, false, effectiveMode)
  if (!quote) {
    throw new Error(
      'Circle Gateway fee estimate is unavailable. Transfer was not signed; retry when the fee quote is available.'
    )
  }

  const bufferedMaxFee = applyGatewayFeeBuffer(quote.rawMaxFee)
  let maxFee = bufferedMaxFee
  const maxBlockHeight = quote.maxBlockHeight

  // Pre-flight check: Ensure user balance on source domain covers burnValue + rawMaxFee,
  // and clamp the dynamic traffic buffer to available headroom on tight balances.
  try {
    const balancesResp = await getGatewayBalances(account, effectiveMode)
    const sourceItem = balancesResp.balances?.find((b) => b.domain === sourceDomain)
    if (!sourceItem) {
      throw new Error(`No confirmed Gateway balance was found for ${sourceChain}; transfer was not signed.`)
    }
    const sourceBalanceUnits = parseUnits(sourceItem.balance || '0', 6)
    if (sourceBalanceUnits < quote.rawMaxFee) {
      throw new Error(
        `Insufficient Gateway balance on ${sourceChain}. ` +
        `Available: ${sourceItem.balance} USDC, which is less than the required Gateway routing fee (${formatUnits(quote.rawMaxFee, 6)} USDC).`
      )
    }
    const boundedMaxFee = resolveBoundedGatewayMaxFee(
      quote.rawMaxFee,
      bufferedMaxFee,
      burnValue,
      sourceBalanceUnits
    )
    if (boundedMaxFee === null) {
      throw new Error(
        `Insufficient Gateway balance on ${sourceChain}. Requested ${amount} USDC plus ${formatUnits(quote.rawMaxFee, 6)} USDC fee exceeds available ${sourceItem.balance} USDC. Reduce the transfer amount explicitly before retrying.`
      )
    }
    maxFee = boundedMaxFee
  } catch (checkErr: any) {
    if (checkErr.message?.includes('Insufficient Gateway balance')) {
      throw checkErr
    }
    throw new Error(`Could not verify Gateway balance before transfer: ${checkErr?.message || 'balance service unavailable'}`)
  }

  const burnIntent = {
    maxBlockHeight,
    maxFee,
    spec,
  }

  const signature = await sourceWalletClient.signTypedData({
    domain: GATEWAY_EIP712_DOMAIN,
    types: GATEWAY_EIP712_TYPES,
    primaryType: 'BurnIntent',
    message: burnIntent,
  })

  // Step 2: Submit to the Gateway API
  const apiResponse = await fetch(`${gatewayApiUrl}/transfer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      [{ burnIntent, signature }],
      (_key, value) => (typeof value === 'bigint' ? value.toString() : value)
    ),
  })

  if (!apiResponse.ok) {
    let errorDetail = ''
    try {
      const errJson = await apiResponse.json()
      errorDetail = errJson.message || errJson.error || JSON.stringify(errJson)
    } catch {
      errorDetail = await apiResponse.text().catch(() => '')
    }

    if (errorDetail?.toLowerCase().includes('unauthorized') || apiResponse.status === 400) {
      throw new Error(
        `Circle Gateway could not process withdrawal: ${errorDetail || 'Unauthorized'}. ` +
        `Please ensure your Gateway balance is confirmed and sufficient to cover ${amount} USDC.`
      )
    }

    throw new Error(`Gateway API request failed (${apiResponse.status}): ${errorDetail}`)
  }

  const transferPayload = (await apiResponse.json()) as {
    attestation: `0x${string}`
    signature: `0x${string}`
    fees?: { total?: string | number }
  }
  const { attestation, signature: mintSignature } = transferPayload
  const gatewayFee = formatGatewayTransferFee(transferPayload?.fees?.total, maxFee)

  // Step 3: Switch to destination chain and mint
  await ensureChain(provider, destinationChainDef)

  const destinationWalletClient = createWalletClient({
    account,
    chain: destinationChainDef,
    transport: custom(provider),
  })

  // Centralized resilient client for destination chain
  const destinationPublicClient = getResilientPublicClient(destinationChainDef)

  const gatewayMinterContract = getContract({
    address: gatewayMinter,
    abi: GATEWAY_MINTER_ABI,
    client: destinationWalletClient,
  })

  let mintGasLimit: bigint = GATEWAY_GAS_LIMITS.mint
  try {
    const estimatedGas = await destinationPublicClient.estimateContractGas({
      address: gatewayMinter,
      abi: GATEWAY_MINTER_ABI,
      functionName: 'gatewayMint',
      args: [attestation, mintSignature],
      account,
    })
    mintGasLimit = (estimatedGas * 130n) / 100n
  } catch (gasErr) {
    gatewayLog.warn('[transferFromGateway] Mint gas estimate fallback to 250_000:', gasErr)
    mintGasLimit = 250_000n
  }

  const mintTxHash = await gatewayMinterContract.write.gatewayMint(
    [attestation, mintSignature],
    { account, gas: mintGasLimit }
  )
  const mintRes = await resilientWaitForReceipt(destinationPublicClient, mintTxHash as `0x${string}`, 'Gateway Mint')
  if (mintRes.status !== 'success' || !mintRes.receipt || mintRes.receipt.transactionHash.toLowerCase() !== mintTxHash.toLowerCase()) {
    throw new Error(mintRes.status === 'reverted' ? 'Gateway mint transaction reverted on-chain.' : 'Gateway mint receipt is not confirmed; destination delivery remains pending.')
  }
  const deliveryFeeTolerance = sourceDomain === destinationDomain ? 0n : gatewayTransferFeeCeiling(amount)
  if (!await verifyDestinationUsdcMint(destinationChain, mintTxHash, destRecipient, formatUnits(burnValue, 6), deliveryFeeTolerance, effectiveMode)) {
    throw new Error('Gateway mint receipt did not prove the exact USDC delivery to the requested recipient.')
  }

  return {
    burnIntent,
    signature,
    attestation,
    mintSignature,
    mintTxHash,
    amount,
    effectiveAmount: formatUnits(burnValue, 6),
    sourceChain,
    destinationChain,
    recipient: destRecipient,
    gatewayFee,
  }
}

