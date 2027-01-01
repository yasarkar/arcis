import { type Hex, parseUnits, formatUnits, decodeEventLog } from 'viem'
import {
  canonicalCopilotTokenSymbol,
  COPILOT_SEND_DECIMALS,
  hasNativeEth,
} from '../../config/copilotTokens'
import { ARC_TOKENS } from '../../config/arcChain'
import { numberToExactDecimal } from '../../utils/copilotAmount'
import { getResilientPublicClient } from '../rpc'
import { getLiveTokenPrices, normalizeTokenSymbol, DEFAULT_TOKEN_PRICES } from '../tokenPriceService'
import { getActiveArcKey, getNetwork, IS_TESTNET, type NetworkMode } from '../../config/networks/networkRegistry'
import type { CopilotActionPayload } from '../../types/marketplace'
import type { InlineExecutionReceipt, ExecutionProgressState, SessionActionType } from '../../types/sessionKey'
import { ERC20_ABI } from '../../config/poolsConfig'
import type { UcwTypedDataChallenge } from '../x402/ucwPaymentSigner'

export interface CopilotUcwHandlers {
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  executeUcwTransfer?: (params: {
    destinationAddress: string
    amount: string
    tokenAddress?: string
    tokenSymbol?: string
    blockchain?: string
  }) => Promise<{ success: boolean; txHash?: string; error?: string }>
  executeUcwContract?: (params: {
    contractAddress: string
    abiFunctionSignature?: string
    abiParameters?: any[]
    callData?: string
    amount?: string
    blockchain?: string
  }) => Promise<{ success: boolean; txHash?: string; error?: string }>
  pollChallengeTx?: (challengeId?: string, blockchain?: string) => Promise<string | undefined>
  /**
   * Circle typed-data challenge signer. Present only for a UCW EOA wallet, and required
   * for the copilot's paid x402 calls when the active signer is not an injected EOA.
   */
  signTypedData?: UcwTypedDataChallenge
}

export interface CopilotActionContext {
  actionPayload: CopilotActionPayload
  activeWallet: string
  activeMsca?: string | null
  provider?: any
  onProgress?: (state: ExecutionProgressState) => void
  ucwHandlers?: CopilotUcwHandlers
  budgetManaged?: boolean
  networkMode?: NetworkMode
  onSubmission?: (evidence: { txHash?: string; userOpHash?: string; phase: 'approval' | 'spend' }) => void
  startTime: number
}

/**
 * The USD value a spending limit counts. It reads the same aliases as the action that spends
 * ("Ethereum" is WETH), and a token without a price throws: it must not count as 1 USD.
 */
export async function valueTokenAmountUsd(tokenSymbol: string, amount: number): Promise<number> {
  if (!Number.isFinite(amount) || amount <= 0) return 0
  const norm = normalizeTokenSymbol(resolveCopilotToken(tokenSymbol, 'USDC') ?? tokenSymbol)
  if (norm === 'USDC') return amount
  const livePrices = await getLiveTokenPrices().catch((): Record<string, number> => ({}))
  const price = livePrices[norm] || DEFAULT_TOKEN_PRICES[norm]
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error(`No price is known for ${tokenSymbol}, so your spending limit cannot be checked. Nothing was sent.`)
  }
  return Number((amount * price).toFixed(4))
}

export function isTransactionHash(value: unknown): value is Hex {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(value)
}

export function isPositiveTokenAmount(value: unknown, decimals: number): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return false
  try {
    const units = parseUnits(numberToExactDecimal(value)!, decimals)
    return units > 0n && Number(formatUnits(units, decimals)) === value
  } catch {
    return false
  }
}

export const knownCopilotTokenAliases = new Set([
  'usdc', 'usdcoin', 'native', 'eurc', 'eur', 'euro', 'weth', 'eth', 'ethereum',
  'cirbtc', 'circlebtc', 'circlebitcoin', 'circlewrappedbitcoin', 'btc', 'wbtc', 'bitcoin', 'wrappedbitcoin',
  'afusdc', 'vault',
])

export function resolveCopilotToken(raw: unknown, fallback: string): string | null {
  if (raw == null || String(raw).trim() === '') return fallback
  const input = String(raw).trim().toLowerCase().replace(/[\s_-]/g, '')
  if (!knownCopilotTokenAliases.has(input)) return null
  return canonicalCopilotTokenSymbol(String(raw))
}

import { isCopilotActionAllowedInMode } from '../../utils/copilotIntent'
export { isCopilotActionAllowedInMode }

export function resolveCopilotArcKey(networkMode?: NetworkMode): 'Arc' | 'Arc_Testnet' {
  return getActiveArcKey(networkMode ?? (IS_TESTNET ? 'testnet' : 'mainnet'))
}

export async function readArcSendBalance(
  tokenSymbol: string,
  wallet: string,
  chainKey: string = 'Arc_Testnet'
): Promise<bigint> {
  const client = getResilientPublicClient(chainKey)
  if (tokenSymbol === 'ETH' && hasNativeEth(chainKey)) return client.getBalance({ address: wallet as `0x${string}` })
  const netToken = getNetwork(chainKey)?.tokens?.[tokenSymbol]
  const tokenAddress = netToken || (chainKey === 'Arc_Testnet' ? ARC_TOKENS[tokenSymbol as keyof typeof ARC_TOKENS] : undefined)
  if (!tokenAddress) throw new Error(`No ${chainKey} token address is configured for ${tokenSymbol}.`)
  return client.readContract({
    address: tokenAddress as `0x${string}`,
    abi: ERC20_ABI,
    functionName: 'balanceOf',
    args: [wallet as `0x${string}`],
  })
}

export function tokenUnits(amount: number, tokenSymbol: string): bigint {
  return parseUnits(numberToExactDecimal(amount)!, COPILOT_SEND_DECIMALS[tokenSymbol] ?? 6)
}

export async function getVerifiedArcReceipt(hash: Hex, _description: string, chainKey: string = 'Arc_Testnet') {
  try {
    const client = getResilientPublicClient(chainKey)
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 20_000 })
    return receipt.transactionHash.toLowerCase() === hash.toLowerCase() ? receipt : null
  } catch {
    return null
  }
}

export const ERC20_TRANSFER_EVENT_ABI = [{
  type: 'event',
  name: 'Transfer',
  inputs: [
    { type: 'address', indexed: true, name: 'from' },
    { type: 'address', indexed: true, name: 'to' },
    { type: 'uint256', indexed: false, name: 'value' },
  ],
}] as const

export function verifyArcTokenTransferReceipt(
  receipt: any,
  tokenAddress: string,
  recipient: string,
  amount: number,
  decimals: number,
  sender?: string
): boolean {
  const expectedAmount = parseUnits(amount.toFixed(decimals), decimals)
  return receipt.logs.some((log: any) => {
    if (log.address.toLowerCase() !== tokenAddress.toLowerCase()) return false
    try {
      const decoded = decodeEventLog({ abi: ERC20_TRANSFER_EVENT_ABI, data: log.data, topics: log.topics })
      const args = decoded.args as any
      return String(args.to).toLowerCase() === recipient.toLowerCase() &&
        (!sender || String(args.from).toLowerCase() === sender.toLowerCase()) &&
        BigInt(args.value) === expectedAmount
    } catch {
      return false
    }
  })
}

/**
 * A native coin leaves no Transfer event, so the mined transaction itself must be the payment: this sender, this
 * recipient, this amount. Undefined when the transaction cannot be read, which proves nothing either way.
 */
export async function verifyNativeTransfer(
  hash: Hex,
  recipient: string,
  amount: number,
  sender: string,
  chainKey: string
): Promise<boolean | undefined> {
  try {
    const tx = await getResilientPublicClient(chainKey).getTransaction({ hash })
    return tx.from.toLowerCase() === sender.toLowerCase() &&
      tx.to?.toLowerCase() === recipient.toLowerCase() &&
      tx.value === parseUnits(numberToExactDecimal(amount)!, 18)
  } catch (error) {
    console.warn(`[copilotCommon] The transaction on ${chainKey} could not be read back:`, error)
    return undefined
  }
}

export function failedActionReceipt(
  actionType: InlineExecutionReceipt['actionType'],
  title: string,
  errorMessage: string,
  startTime: number
): InlineExecutionReceipt {
  return {
    id: `rcpt_err_${Date.now()}`,
    actionType,
    title,
    status: 'FAILED',
    txHash: '',
    gasUsdc: 0,
    settlementLatencyMs: Date.now() - startTime,
    timestamp: Date.now(),
    errorMessage,
  }
}

export function budgetActionType(payload: CopilotActionPayload): SessionActionType | undefined {
  if (['interactive_swap', 'trade'].includes(payload.type)) return 'swap'
  if (['interactive_deposit', 'interactive_lp_deposit', 'view_pool'].includes(payload.type)) return 'deposit'
  if (['interactive_bridge', 'bridge'].includes(payload.type)) return 'bridge'
  if (['interactive_send', 'send'].includes(payload.type)) return 'send'
  return undefined
}

/**
 * True only when the active wallet is genuinely the connected Passkey/MSCA smart account.
 * A stale cached MSCA address in localStorage must never hijack an injected EVM EOA or Circle UCW session.
 */
export function isPasskeyWalletContext(
  context: Pick<CopilotActionContext, 'activeWallet' | 'activeMsca' | 'ucwHandlers'>
): boolean {
  const authSource = context.ucwHandlers?.authSource
  if (authSource && authSource !== 'passkey') return false
  return Boolean(
    context.activeMsca &&
    context.activeWallet &&
    context.activeWallet.toLowerCase() === context.activeMsca.toLowerCase()
  )
}
