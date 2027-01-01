// src/services/mainnetSwapService.ts
// Non-custodial Mainnet DEX Swap service backed by /api/swap-quote (LI.FI aggregator).
// Quotes and unsigned calldata are fetched via server proxy; approvals and swap execution
// are signed exclusively in the user's connected EVM browser wallet.

import {
  createWalletClient,
  custom,
  encodeFunctionData,
  erc20Abi,
  formatUnits,
  parseAbi,
  parseEventLogs,
  parseUnits,
  zeroAddress,
  type Address,
  type Hex,
  type TransactionReceipt,
} from 'viem'
import {
  MAINNET_NETWORKS,
  getExplorerTxUrl,
} from '../config/networks/networkRegistry'
import { ensureNetwork } from './chainSwitchService'
import { getResilientPublicClient, resilientGetBalance, resilientMulticall, resilientReadContract, resilientWaitForReceipt } from './rpc'
import { floorToPlaces } from '../utils/swapAmountUtils'
import {
  ARC_SWAP_CHAIN_ID,
  DE1_ARC_ROUTER,
  LIFI_ARC_BASE_ROUTERS,
  UNISWAP_ARC_ROUTER,
  UNISWAP_PERMIT2,
  type ArcBaseChain,
  type SwapRouteFee,
} from './swap/arcSwapContract'
import type { SpeedTier } from '../config/feeTiers'
import { getMainnetSwapPriorityFees } from './swap/mainnetSwapPriority'
import { arcErc20GasInputNativeUnits, verifyMainnetSwapTransactionFunding } from './swap/mainnetSwapFunding'
import { isMinimumWithinSlippage, verifySwapCalldata, type GuardedSwapProvider } from './swap/swapCalldataGuard'
import { LIFI_SAME_CHAIN_ROUTERS } from '../config/networks/mainnetSwapRoutes'

const MULTICALL3_ETH_BALANCE_ABI = parseAbi(['function getEthBalance(address) view returns (uint256)'])

/** Tokens that revert non-zero -> non-zero ERC-20 approve() calls and require resetting to 0 first. */
const ZERO_RESET_APPROVAL_TOKENS = new Set<string>([
  '1:0xdac17f958d2ee523a2206206994597c13d831ec7', // Ethereum Mainnet USDT
])

export function isZeroResetApprovalToken(chainId: number, tokenAddress: string): boolean {
  return ZERO_RESET_APPROVAL_TOKENS.has(`${chainId}:${tokenAddress.toLowerCase()}`)
}

function isSimulateCallsUnsupported(error: unknown): boolean {
  const err = error as { code?: unknown; shortMessage?: string; message?: string; details?: string }
  if (err?.code === -32601 || err?.code === -32600) return true
  const text = `${err?.shortMessage ?? ''} ${err?.message ?? ''} ${err?.details ?? ''}`.toLowerCase()
  return /method not found|not supported|unsupported|not implemented|eth_simulatev1|blockoverrides/i.test(text)
}

/** EVM Mainnet chains with live same-chain DEX aggregation via /api/swap-quote. */
export { MAINNET_SWAP_CHAIN_KEYS, type MainnetSwapChainKey } from '../config/networks/mainnetSwapRoutes'

/** Fallback non-zero address used strictly for read-only quote previews before wallet connection. */
const PREVIEW_QUOTE_ADDRESS = '0x000000000000000000000000000000000000dEaD'

export interface MainnetSwapToken {
  symbol: string
  name: string
  address: `0x${string}`
  decimals: number
  isNative: boolean
  isCustom?: boolean
}

export interface MainnetSwapQuote {
  chainId: number
  chainKey: string
  expiresAt?: number
  routeKey?: string
  sender?: string
  recipient?: string
  fromToken: MainnetSwapToken
  toToken: MainnetSwapToken
  fromAmount: string
  fromAmountBaseUnits: string
  toAmount: string
  toAmountFormatted: string
  toAmountMin: string
  toAmountMinFormatted: string
  approvalAddress: `0x${string}`
  toolName: string
  routeTools?: string[]
  routeSteps?: string[]
  executionDurationSec: number
  estimatedDurationSec?: number
  appliedSlippage?: number
  routeFees?: SwapRouteFee[]
  gasCostUsd: number
  gasLabel?: string
  fromAmountUsd: number
  toAmountUsd: number
  transactionRequest: {
    to: `0x${string}`
    data: Hex
    value: string
    gasLimit?: string
  }
}

export interface MainnetSwapExecutionResult {
  status: 'success' | 'pending'
  pendingStage?: 'approve' | 'swap'
  txHash: string
  approveTxHash?: string
  explorerUrl: string
  amountIn: string
  amountOut: string
  /** Set when `amountOut` is still the quote, because the receipt shows no matching transfer. */
  isAmountOutQuoted?: true
  tokenIn: string
  tokenOut: string
  /** Formatted on-chain network gas fee (e.g. "0.00042 ETH") read from the mined receipt. */
  networkFee?: string
  /** Numeric decimal network fee amount for transaction history persistence. */
  feeAmount?: string
  /** Native gas token symbol for transaction history persistence. */
  feeSymbol?: string
}

export interface MainnetSwapReceiptActuals {
  actualAmountOut?: string
  networkFeeAmount?: string
  networkFeeSymbol?: string
  networkFeeDisplay?: string
}

const MAINNET_REGISTRY_SWAP_SYMBOLS = [
  'USDC',
  'USDT',
  'EURC',
  'WETH',
  'WBTC',
  'cbBTC',
  'cirBTC',
  'PYUSD',
  'USDe',
  'DAI',
] as const

const TOKEN_NAMES: Record<string, string> = {
  USDC: 'USD Coin',
  USDT: 'Tether USD',
  EURC: 'Euro Coin',
  WETH: 'Wrapped Ether',
  WBTC: 'Wrapped Bitcoin',
  cbBTC: 'Coinbase Wrapped BTC',
  cirBTC: 'Circle Bitcoin',
  DAI: 'Dai Stablecoin',
  ETH: 'Ethereum',
  POL: 'Polygon',
  AVAX: 'Avalanche',
  S: 'Sonic',
  SEI: 'Sei',
  CRO: 'Cronos',
}

/** Returns selectable tokens (registry ERC-20 tokens + native gas token) for a Mainnet Swap chain. */
export function getMainnetSwapTokensForChain(chainKey: string): MainnetSwapToken[] {
  const net = MAINNET_NETWORKS[chainKey]
  if (!net) return []

  const list: MainnetSwapToken[] = []
  const seen = new Set<string>()

  // 1. Registry ERC-20 tokens (USDC, USDT, EURC, WETH, WBTC, cbBTC, DAI)
  for (const sym of MAINNET_REGISTRY_SWAP_SYMBOLS) {
    const addr = net.tokens[sym]
    if (!addr || !/^0x[a-fA-F0-9]{40}$/.test(addr)) continue
    list.push({
      symbol: sym,
      name: TOKEN_NAMES[sym] || sym,
      address: addr as `0x${string}`,
      decimals: net.tokenDecimals?.[sym] ?? (sym === 'WETH' || sym === 'DAI' || sym === 'USDe' ? 18 : sym === 'WBTC' || sym === 'cbBTC' || sym === 'cirBTC' ? 8 : 6),
      isNative: false,
    })
    seen.add(sym)
  }

  // 2. Chain native gas token (ETH, POL, AVAX, S, SEI, CRO)
  const nativeSym = net.nativeCurrency.symbol
  if (nativeSym && !seen.has(nativeSym)) {
    list.push({
      symbol: nativeSym,
      name: TOKEN_NAMES[nativeSym] || net.nativeCurrency.name,
      address: zeroAddress,
      decimals: net.nativeCurrency.decimals,
      isNative: true,
    })
  }

  return list
}

export function resolveMainnetSwapBalanceToken(
  sourceChain: string,
  targetChain: string,
  token: MainnetSwapToken,
): MainnetSwapToken | undefined {
  if (targetChain === sourceChain) return token
  if (token.isCustom) return undefined
  return getMainnetSwapTokensForChain(targetChain).find(
    (candidate) => candidate.symbol === token.symbol && candidate.isNative === token.isNative,
  )
}

/** Read the chosen token for a single network row, with null for an unavailable balance. */
export async function fetchMainnetSwapNetworkBalance(
  chainKey: string,
  walletAddress: string,
  token: MainnetSwapToken,
): Promise<string | null> {
  if (!/^0x[a-fA-F0-9]{40}$/.test(walletAddress)) return null
  if (!token.isNative) {
    const balances = await fetchMainnetSwapChainTokenBalances(chainKey, walletAddress, [token], true)
    return balances[token.address.toLowerCase()] ?? null
  }
  const network = MAINNET_NETWORKS[chainKey]
  if (!network) return null
  const client = getResilientPublicClient(network.viemChain)
  const raw = await resilientGetBalance(client, { address: walletAddress as Address })
  return formatUnits(raw, token.decimals)
}

/**
 * Fetches ERC-20 balances for ONLY the active Mainnet Swap chain in a single Multicall3 batch.
 * Keyed by lowercase token contract address so both expanded registry tokens (USDT/WBTC/cbBTC/DAI)
 * and user-imported custom ERC-20 tokens resolve cleanly without bloating the 13-chain sweep.
 */
export async function fetchMainnetSwapChainTokenBalances(
  chainKey: string,
  walletAddress: string,
  tokens: readonly MainnetSwapToken[],
  preservePrecision = false,
): Promise<Record<string, string>> {
  if (!walletAddress || !/^0x[a-fA-F0-9]{40}$/.test(walletAddress)) return {}
  const network = MAINNET_NETWORKS[chainKey]
  if (!network) return {}
  const erc20Tokens = tokens.filter((t) => !t.isNative && t.address !== zeroAddress)
  if (erc20Tokens.length === 0) return {}

  const client = getResilientPublicClient(network.viemChain)
  const contracts = erc20Tokens.map((t) => ({
    address: t.address,
    abi: erc20Abi,
    functionName: 'balanceOf' as const,
    args: [walletAddress as Address],
  }))

  const results = await resilientMulticall<bigint>(client, contracts, { allowFailure: true })
  const balances: Record<string, string> = {}

  erc20Tokens.forEach((token, idx) => {
    const res = results[idx]
    const places = token.decimals >= 18 ? 4 : token.decimals === 8 ? 5 : 2
    if (res && res.status === 'success' && typeof res.result === 'bigint') {
      const exact = formatUnits(res.result, token.decimals)
      balances[token.address.toLowerCase()] = preservePrecision
        ? exact
        : floorToPlaces(Number.parseFloat(exact), places).toFixed(places)
    }
  })

  return balances
}

/** Fetches a live non-custodial swap quote + unsigned calldata from /api/swap-quote. */
export async function fetchMainnetSwapQuote(params: {
  chainKey: string
  fromToken: MainnetSwapToken
  toToken: MainnetSwapToken
  amount: string
  fromAddress?: string
  recipientAddress?: string
  slippageBps: number
  signal?: AbortSignal
}): Promise<MainnetSwapQuote> {
  const { chainKey, fromToken, toToken, amount, fromAddress, slippageBps } = params
  const net = MAINNET_NETWORKS[chainKey]
  const router = net && LIFI_SAME_CHAIN_ROUTERS.get(net.chainId)
  if (!router) throw new Error(`Unsupported mainnet swap network: ${chainKey}`)

  const cleanAmount = amount.trim()
  if (!/^\d+(\.\d+)?$/.test(cleanAmount) || (cleanAmount.split('.')[1]?.length ?? 0) > fromToken.decimals) {
    throw new Error('Enter an amount within the token’s decimal precision.')
  }
  const baseUnits = parseUnits(cleanAmount, fromToken.decimals)
  if (baseUnits <= 0n) throw new Error('Swap amount must be greater than zero.')

  const effectiveAddress =
    fromAddress && /^0x[a-fA-F0-9]{40}$/.test(fromAddress)
      ? fromAddress
      : PREVIEW_QUOTE_ADDRESS

  const slippageDecimal = Math.min(Math.max(slippageBps / 10_000, 0.0005), 0.05)
  const qs = new URLSearchParams({
    chainId: String(net.chainId),
    fromToken: fromToken.address,
    toToken: toToken.address,
    fromAmount: baseUnits.toString(),
    fromAddress: effectiveAddress,
    toAddress: params.recipientAddress || effectiveAddress,
    slippage: String(slippageDecimal),
  })

  const timeout = AbortSignal.timeout(14_000)
  const res = await fetch(`/api/swap-quote?${qs.toString()}`, {
    signal: params.signal ? AbortSignal.any([params.signal, timeout]) : timeout,
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.success || !json?.transactionRequest) {
    throw new Error(json?.error || `Swap quote failed (${res.status}).`)
  }
  const recipient = params.recipientAddress || effectiveAddress
  if (json.chainId !== net.chainId || json.fromAmount !== baseUnits.toString() ||
      json.fromToken?.toLowerCase() !== fromToken.address.toLowerCase() ||
      json.toToken?.toLowerCase() !== toToken.address.toLowerCase() ||
      json.sender?.toLowerCase() !== effectiveAddress.toLowerCase() ||
      json.recipient?.toLowerCase() !== recipient.toLowerCase() || json.appliedSlippage !== slippageDecimal ||
      json.transactionRequest.to?.toLowerCase() !== router || json.approvalAddress?.toLowerCase() !== router) {
    throw new Error('The LI.FI quote does not match the requested swap.')
  }

  const toAmountRaw = BigInt(json.toAmount || '0')
  const toAmountMinRaw = BigInt(json.toAmountMin || '0')
  if (!isMinimumWithinSlippage(toAmountRaw, toAmountMinRaw, slippageDecimal)) {
    throw new Error('The LI.FI quote allows more slippage than you selected. Request a fresh quote.')
  }

  return {
    chainId: net.chainId,
    chainKey,
    expiresAt: json.expiresAt,
    routeKey: json.routeKey,
    sender: effectiveAddress,
    recipient,
    fromToken,
    toToken,
    fromAmount: cleanAmount,
    fromAmountBaseUnits: baseUnits.toString(),
    toAmount: toAmountRaw.toString(),
    toAmountFormatted: formatUnits(toAmountRaw, toToken.decimals),
    toAmountMin: toAmountMinRaw.toString(),
    toAmountMinFormatted: formatUnits(toAmountMinRaw, toToken.decimals),
    approvalAddress: (json.approvalAddress || json.transactionRequest.to) as `0x${string}`,
    toolName: String(json.toolName || 'DEX Aggregator'),
    routeTools: Array.isArray(json.routeTools) ? json.routeTools.filter((t: unknown): t is string => typeof t === 'string') : undefined,
    routeSteps: Array.isArray(json.routeSteps) ? json.routeSteps.filter((s: unknown): s is string => typeof s === 'string') : undefined,
    executionDurationSec: Number(json.executionDurationSec || 15),
    estimatedDurationSec: json.estimatedDurationSec,
    appliedSlippage: json.appliedSlippage,
    routeFees: json.routeFees,
    gasCostUsd: Number(json.gasCostUsd || 0),
    gasLabel: typeof json.gasLabel === 'string' && json.gasLabel.trim() ? json.gasLabel.trim() : undefined,
    fromAmountUsd: Number(json.fromAmountUsd || 0),
    toAmountUsd: Number(json.toAmountUsd || 0),
    transactionRequest: {
      to: json.transactionRequest.to as `0x${string}`,
      data: json.transactionRequest.data as Hex,
      value: String(json.transactionRequest.value || '0x0'),
      gasLimit: json.transactionRequest.gasLimit ? String(json.transactionRequest.gasLimit) : undefined,
    },
  }
}

/** Mainnet slippage bounds in basis points (0.05% – 5.0%), matching api/swap-quote.ts. */
export const MAINNET_MIN_SLIPPAGE_BPS = 5
export const MAINNET_MAX_SLIPPAGE_BPS = 500
export const MAINNET_DEFAULT_SLIPPAGE_BPS = 50

/**
 * Resolves a persisted wallet slippage setting (`'0.1' | '0.5' | '1.0' | '2.0' | 'custom'`)
 * into integer basis points clamped to Mainnet's safe 0.05% – 5.0% range.
 */
export function resolveMainnetSlippageBps(
  slippageType: '0.1' | '0.5' | '1.0' | '2.0' | 'custom',
  customSlippage?: string
): number {
  const raw =
    slippageType === 'custom'
      ? Number.parseFloat((customSlippage || '').replace(',', '.'))
      : Number.parseFloat(slippageType)

  if (!Number.isFinite(raw) || raw <= 0) {
    return MAINNET_DEFAULT_SLIPPAGE_BPS
  }

  const bps = Math.round(raw * 100)
  return Math.min(Math.max(bps, MAINNET_MIN_SLIPPAGE_BPS), MAINNET_MAX_SLIPPAGE_BPS)
}

/**
 * Verifies a freshly fetched quote still guarantees the minimum output the user
 * approved on screen before any wallet signature is requested. The expected output is no
 * guarantee: only `toAmountMin` is enforced by the calldata.
 */
export function isFreshQuoteWithinApprovedMinimum(
  approvedQuote: Pick<MainnetSwapQuote, 'toAmountMin'>,
  freshQuote: Pick<MainnetSwapQuote, 'toAmountMin'>
): boolean {
  try {
    const approvedMin = BigInt(approvedQuote.toAmountMin || '0')
    const freshMin = BigInt(freshQuote.toAmountMin || '0')
    return approvedMin > 0n && freshMin >= approvedMin
  } catch {
    return false
  }
}

/** Parses an optional hex or decimal gasLimit from aggregator transactionRequest. */
export function parseOptionalGasLimit(raw?: string): bigint | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  try {
    const parsed = BigInt(trimmed)
    return parsed > 0n ? parsed : undefined
  } catch {
    return undefined
  }
}

function parseOptionalReceiptWei(value: unknown): bigint | undefined {
  if (typeof value === 'bigint') return value >= 0n ? value : undefined
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    try {
      const parsed = BigInt(trimmed)
      return parsed >= 0n ? parsed : undefined
    } catch {
      return undefined
    }
  }
  return undefined
}

/**
 * Formats an exact on-chain wei fee into a plain decimal string without float
 * precision loss, scientific notation, or `< 0.00001` masking.
 */
export function formatMainnetOnchainFee(
  totalFeeWei: bigint,
  nativeDecimals: number,
  nativeSymbol: string,
): string {
  const exact = formatUnits(totalFeeWei, nativeDecimals)
  const dotIdx = exact.indexOf('.')
  if (dotIdx === -1) return `${exact} ${nativeSymbol}`

  const whole = exact.slice(0, dotIdx)
  const frac = exact.slice(dotIdx + 1)

  let keepDecimals = Math.min(nativeDecimals, 6)
  if (whole === '0') {
    const firstNonZero = frac.search(/[1-9]/)
    if (firstNonZero === -1) return `0 ${nativeSymbol}`
    keepDecimals = Math.min(nativeDecimals, Math.max(6, firstNonZero + 4))
  }

  if (frac.length <= keepDecimals) {
    const trimmed = frac.replace(/0+$/, '')
    return `${trimmed ? `${whole}.${trimmed}` : whole} ${nativeSymbol}`
  }

  const dropDecimals = nativeDecimals - keepDecimals
  const divisor = 10n ** BigInt(dropDecimals)
  const roundedScaled = (totalFeeWei + divisor / 2n) / divisor
  const roundedStr = formatUnits(roundedScaled, keepDecimals)
  const [rWhole, rFrac = ''] = roundedStr.split('.')
  const trimmed = rFrac.replace(/0+$/, '')
  return `${trimmed ? `${rWhole}.${trimmed}` : rWhole} ${nativeSymbol}`
}

/**
 * Extracts real on-chain received ERC-20 amount (sum of Transfer logs to recipient)
 * and exact gas cost (gasUsed * (effectiveGasPrice ?? gasPrice) + optional OP-Stack l1Fee + operatorFee)
 * from a mined receipt.
 */
export function extractMainnetSwapReceiptActuals(params: {
  receipt?: Pick<TransactionReceipt, 'gasUsed' | 'effectiveGasPrice' | 'logs'> & {
    gasPrice?: bigint | Hex
    l1Fee?: bigint | Hex | null
    operatorFee?: bigint | Hex | null
  }
  chainKey: string
  toToken: MainnetSwapToken
  recipientAddress: string
}): MainnetSwapReceiptActuals {
  const { receipt, chainKey, toToken, recipientAddress } = params
  if (!receipt) return {}

  const actuals: MainnetSwapReceiptActuals = {}
  const net = MAINNET_NETWORKS[chainKey]
  const nativeSymbol = net?.nativeCurrency.symbol || 'ETH'
  const nativeDecimals = net?.nativeCurrency.decimals ?? 18

  // 1. Exact gas cost from receipt (including OP-Stack L1 data & operator fees when present)
  const gasUsed = parseOptionalReceiptWei(receipt.gasUsed)
  const effectiveGasPrice =
    parseOptionalReceiptWei(receipt.effectiveGasPrice) ??
    parseOptionalReceiptWei(receipt.gasPrice)
  if (gasUsed !== undefined && effectiveGasPrice !== undefined) {
    const executionFeeWei = gasUsed * effectiveGasPrice
    const l1FeeWei = parseOptionalReceiptWei(receipt.l1Fee) ?? 0n
    const operatorFeeWei = parseOptionalReceiptWei(receipt.operatorFee) ?? 0n
    const totalFeeWei = executionFeeWei + l1FeeWei + operatorFeeWei
    if (totalFeeWei > 0n) {
      actuals.networkFeeAmount = formatUnits(totalFeeWei, nativeDecimals)
      actuals.networkFeeSymbol = nativeSymbol
      actuals.networkFeeDisplay = formatMainnetOnchainFee(totalFeeWei, nativeDecimals, nativeSymbol)
    }
  }

  // 2. Real ERC-20 amount received by summing Transfer logs to the recipient
  if (!toToken.isNative && toToken.address !== zeroAddress && Array.isArray(receipt.logs) && receipt.logs.length > 0) {
    try {
      const targetToken = toToken.address.toLowerCase()
      const targetRecipient = recipientAddress.toLowerCase()
      const transfers = parseEventLogs({
        abi: erc20Abi,
        eventName: 'Transfer',
        logs: receipt.logs,
        strict: false,
      })
      let totalReceived = 0n
      for (const log of transfers) {
        if (log.address.toLowerCase() !== targetToken) continue
        const to = (log.args as { to?: string; value?: bigint })?.to
        const value = (log.args as { to?: string; value?: bigint })?.value
        if (to && to.toLowerCase() === targetRecipient && typeof value === 'bigint' && value > 0n) {
          totalReceived += value
        }
      }
      if (totalReceived > 0n) {
        actuals.actualAmountOut = formatUnits(totalReceived, toToken.decimals)
      }
    } catch {
      // Fallback cleanly to quote.toAmountFormatted if logs cannot be decoded
    }
  }

  return actuals
}

/**
 * Executes a Mainnet DEX swap non-custodially via the user's connected EVM browser wallet.
 * Submits an exact-amount ERC-20 approve when required, then broadcasts the aggregator calldata.
 */
export async function executeMainnetSwap(params: {
  provider: any
  quote: Omit<MainnetSwapQuote, 'transactionRequest'> & { transactionRequest?: MainnetSwapQuote['transactionRequest'] }
  walletAddress: string
  recipientAddress?: string
  speedTier?: SpeedTier
  validateFunding?: boolean
  prepareTransaction?: (afterApproval: boolean) => Promise<MainnetSwapQuote['transactionRequest']>
  onSubmitted?: (stage: 'approve' | 'swap', hash: Hex) => void
}): Promise<MainnetSwapExecutionResult> {
  const { provider, quote, walletAddress } = params
  if (!provider) {
    throw new Error('Connect an EVM browser wallet (MetaMask, Rabby, or Coinbase) to swap on Mainnet.')
  }
  const net = MAINNET_NETWORKS[quote.chainKey]
  if (!net || quote.chainId !== net.chainId) throw new Error(`Unsupported mainnet swap network: ${quote.chainKey}`)
  if ((quote.sender && quote.sender.toLowerCase() !== walletAddress.toLowerCase()) ||
      (quote.recipient && quote.recipient.toLowerCase() !== (params.recipientAddress || walletAddress).toLowerCase())) {
    throw new Error('The swap wallet or recipient changed. Review a fresh quote.')
  }
  const externalMeta = (quote as { external?: { bridge?: string; request?: { source?: GuardedSwapProvider; destination?: string } } }).external
  const swapProvider: GuardedSwapProvider = externalMeta?.request?.source ?? 'lifi'
  const destinationKey = externalMeta?.request?.destination
  const isCrossChain = Boolean(destinationKey && destinationKey !== quote.chainKey)
  const expectedRouter = swapProvider === 'uniswap'
    ? (quote.chainId === ARC_SWAP_CHAIN_ID ? UNISWAP_ARC_ROUTER : undefined)
    : swapProvider === 'de1'
      ? (quote.chainId === ARC_SWAP_CHAIN_ID ? DE1_ARC_ROUTER : undefined)
      : isCrossChain
        ? LIFI_ARC_BASE_ROUTERS[quote.chainKey as ArcBaseChain]
        : LIFI_SAME_CHAIN_ROUTERS.get(quote.chainId)
  const expectedSpender = swapProvider === 'uniswap' ? UNISWAP_PERMIT2 : expectedRouter
  if (!expectedRouter || !expectedSpender) {
    throw new Error(`Unsupported swap router for ${quote.chainKey}.`)
  }
  if (quote.approvalAddress?.toLowerCase() !== expectedSpender.toLowerCase()) {
    throw new Error('The token approval spender does not match the verified swap router.')
  }

  // 1. Switch wallet to the selected mainnet chain
  const switchRes = await ensureNetwork(net.viemChain, provider)
  if (!switchRes.success) {
    throw new Error(switchRes.error || `Failed to switch wallet to ${net.name}.`)
  }

  const owner = walletAddress as Address
  const extraNativeSpend = arcErc20GasInputNativeUnits(quote.chainKey, quote.fromToken, BigInt(quote.fromAmountBaseUnits))
  const publicClient = getResilientPublicClient(net.viemChain)
  const assertSigner = async () => {
    const accounts = await provider.request({ method: 'eth_accounts' }) as string[] | undefined
    const walletChain = await provider.request({ method: 'eth_chainId' })
    if (!Array.isArray(accounts) || accounts[0]?.toLowerCase() !== owner.toLowerCase() || Number(walletChain) !== net.chainId) {
      throw new Error('The connected wallet or network changed.')
    }
  }
  const walletClient = createWalletClient({
    account: owner,
    chain: net.viemChain,
    transport: custom(provider),
  })

  // 2. Exact-amount ERC-20 approval when spending a non-native token
  let approveTxHash: string | undefined
  if (!quote.fromToken.isNative && quote.fromToken.address !== zeroAddress) {
    const needed = BigInt(quote.fromAmountBaseUnits)
    const spender = quote.approvalAddress as Address
    const readAllowance = () => resilientReadContract(publicClient, {
      address: quote.fromToken.address as Address,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [owner, spender],
    }) as Promise<bigint>
    if (params.validateFunding) {
      const balance = await resilientReadContract(publicClient, {
        address: quote.fromToken.address, abi: erc20Abi, functionName: 'balanceOf', args: [owner],
      }) as bigint
      if (balance < needed) throw new Error(`Insufficient ${quote.fromToken.symbol} balance.`)
    }
    const currentAllowance = await readAllowance()

    if (currentAllowance < needed) {
      const submitApproval = async (amount: bigint): Promise<MainnetSwapExecutionResult | Hex> => {
        const fees = await getMainnetSwapPriorityFees(publicClient, quote.chainKey, params.speedTier)
        if (params.validateFunding) {
          await verifyMainnetSwapTransactionFunding({ chain: quote.chainKey, owner, tier: params.speedTier ?? 'standard', feeCap: fees, extraNativeSpend }, {
            to: quote.fromToken.address,
            data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] }),
            value: 0n,
          })
        }
        await assertSigner()
        const hash = await walletClient.writeContract({
          address: quote.fromToken.address as Address,
          abi: erc20Abi,
          functionName: 'approve',
          args: [spender, amount],
          account: owner,
          chain: net.viemChain,
          ...fees,
        })
        params.onSubmitted?.('approve', hash as Hex)
        const approveReceipt = await resilientWaitForReceipt(
          publicClient,
          hash as Hex,
          amount === 0n ? 'Mainnet swap approval reset' : 'Mainnet swap approval'
        )
        if (approveReceipt.status === 'reverted') {
          throw new Error('Token approval transaction reverted on-chain. No swap was submitted.')
        }
        if (approveReceipt.status !== 'success') {
          return {
            status: 'pending',
            pendingStage: 'approve',
            txHash: hash,
            approveTxHash: hash,
            explorerUrl: getExplorerTxUrl(quote.chainKey, hash, 'mainnet'),
            amountIn: quote.fromAmount,
            amountOut: quote.toAmountFormatted,
            tokenIn: quote.fromToken.symbol,
            tokenOut: quote.toToken.symbol,
          }
        }
        return hash as Hex
      }

      let needsZeroReset = false
      if (currentAllowance > 0n) {
        if (isZeroResetApprovalToken(quote.chainId, quote.fromToken.address)) {
          needsZeroReset = true
        } else if (typeof publicClient.call === 'function') {
          const directOk = await publicClient.call({
            account: owner,
            to: quote.fromToken.address,
            data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, needed] }),
          }).then(() => true, () => false)
          if (!directOk) {
            needsZeroReset = await publicClient.call({
              account: owner,
              to: quote.fromToken.address,
              data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, 0n] }),
            }).then(() => true, () => false)
          }
        }
      }

      if (needsZeroReset) {
        const resetResult = await submitApproval(0n)
        if (typeof resetResult !== 'string') return resetResult
      }

      const approveResult = await submitApproval(needed)
      if (typeof approveResult !== 'string') return approveResult
      approveTxHash = approveResult

      if (params.validateFunding && await readAllowance() < needed) {
        throw new Error('The confirmed approval did not grant enough allowance. Check the token approval and review a fresh quote.')
      }
    }
  }

  // 3. Broadcast the unsigned DEX aggregator calldata
  const request = params.prepareTransaction
    ? await params.prepareTransaction(Boolean(approveTxHash)) : quote.transactionRequest
  if (!request) throw new Error('The selected swap has no executable transaction.')
  await assertSigner()
  const txValue = BigInt(request.value || '0')
  const recipient = (params.recipientAddress || walletAddress) as Address
  const expectedValue = quote.fromToken.isNative ? BigInt(quote.fromAmountBaseUnits) : 0n
  if (request.to?.toLowerCase() !== expectedRouter.toLowerCase() ||
      !/^0x[\da-f]{8}(?:[\da-f]{2})*$/i.test(request.data) || txValue !== expectedValue) {
    throw new Error('The prepared swap transaction does not match the verified router or value.')
  }
  const destinationChainId = isCrossChain && destinationKey ? MAINNET_NETWORKS[destinationKey]?.chainId : undefined
  if (isCrossChain && !destinationChainId) {
    throw new Error('Unsupported cross-chain swap destination.')
  }
  const calldataCheck = verifySwapCalldata({
    provider: swapProvider,
    data: request.data,
    tokenIn: quote.fromToken.address,
    tokenOut: quote.toToken.address,
    amountIn: BigInt(quote.fromAmountBaseUnits),
    minAmountOut: BigInt(quote.toAmountMin),
    sender: owner,
    recipient,
    ...(isCrossChain ? { destinationChainId, bridge: externalMeta?.bridge } : {}),
  })
  if (calldataCheck.status === 'mismatch') {
    throw new Error(calldataCheck.reason)
  }
  // No simulation fallback: an RPC answer cannot stand in for a minimum that the calldata does not show.
  if (calldataCheck.status !== 'verified') {
    throw new Error('Unrecognized swap calldata selector. Refresh the quote and try again.')
  }
  const gas = parseOptionalGasLimit(request.gasLimit)
  if (params.prepareTransaction) {
    const simulateCalls = (publicClient as { simulateCalls?: typeof publicClient.simulateCalls }).simulateCalls
    const mc3 = net.viemChain.contracts?.multicall3?.address
    const balanceCall = !isCrossChain && typeof simulateCalls === 'function'
      ? !quote.toToken.isNative
        ? { to: quote.toToken.address, abi: erc20Abi, functionName: 'balanceOf' as const, args: [recipient] as const }
        : mc3
          ? { to: mc3, abi: MULTICALL3_ETH_BALANCE_ABI, functionName: 'getEthBalance' as const, args: [recipient] as const }
          : null
      : null
    let simulatedOutputVerified = false
    if (balanceCall && typeof simulateCalls === 'function') {
      // On Arc Mainnet, ERC-20 USDC (0x3600...) shares the native gas balance, so non-zero gas
      // would reduce balanceOf(owner) during simulation and falsely trip the minOut check.
      const isGasAssetOutput = quote.toToken.isNative ||
        (quote.chainKey === 'Arc' && quote.toToken.address.toLowerCase() === MAINNET_NETWORKS.Arc.tokens.USDC?.toLowerCase())
      let sim: { results: readonly { status: 'success' | 'failure'; result?: unknown; error?: Error }[] } | undefined
      try {
        sim = await simulateCalls({
          account: owner,
          ...(isGasAssetOutput ? { blockOverrides: { baseFeePerGas: 0n } } : {}),
          calls: [
            balanceCall,
            { to: request.to, data: request.data, value: txValue, ...(isGasAssetOutput ? { gasPrice: 0n } : {}) },
            balanceCall,
          ],
        })
      } catch (simErr) {
        if (!isSimulateCallsUnsupported(simErr)) throw simErr
      }
      if (sim) {
        const [beforeRes, swapRes, afterRes] = sim.results
        if (swapRes?.status === 'failure') {
          throw swapRes.error ?? new Error('Swap simulation reverted on-chain. Try refreshing the quote.')
        }
        if (beforeRes?.status === 'success' && afterRes?.status === 'success' &&
            typeof beforeRes.result === 'bigint' && typeof afterRes.result === 'bigint') {
          const simulatedReceived = afterRes.result - beforeRes.result
          if (simulatedReceived < BigInt(quote.toAmountMin)) {
            throw new Error('Simulated output is below your minimum received amount. Refresh the quote and try again.')
          }
          simulatedOutputVerified = true
        }
      }
    }
    if (!simulatedOutputVerified) {
      await publicClient.call({ account: owner, to: request.to, data: request.data, value: txValue })
    }
    await assertSigner()
  }

  const fees = await getMainnetSwapPriorityFees(publicClient, quote.chainKey, params.speedTier)
  if (params.validateFunding) {
    await verifyMainnetSwapTransactionFunding({ chain: quote.chainKey, owner, tier: params.speedTier ?? 'standard', feeCap: fees, extraNativeSpend }, {
      to: request.to, data: request.data, value: txValue, gas,
    })
  }
  if (fees || params.validateFunding) await assertSigner()
  const txHash = await walletClient.sendTransaction({
    account: owner,
    chain: net.viemChain,
    to: request.to as Address,
    data: request.data,
    value: txValue,
    ...(gas ? { gas } : {}),
    ...fees,
  })

  params.onSubmitted?.('swap', txHash as Hex)
  const swapReceipt = await resilientWaitForReceipt(
    publicClient,
    txHash as Hex,
    'Mainnet swap execution'
  )
  if (swapReceipt.status === 'reverted') {
    throw new Error('Mainnet swap transaction reverted on-chain. Try refreshing the quote or adjusting slippage.')
  }
  if (swapReceipt.status !== 'success') {
    return {
      status: 'pending',
      pendingStage: 'swap',
      txHash,
      approveTxHash,
      explorerUrl: getExplorerTxUrl(quote.chainKey, txHash, 'mainnet'),
      amountIn: quote.fromAmount,
      amountOut: quote.toAmountFormatted,
      tokenIn: quote.fromToken.symbol,
      tokenOut: quote.toToken.symbol,
    }
  }

  const actuals = extractMainnetSwapReceiptActuals({
    receipt: swapReceipt.receipt as any,
    chainKey: quote.chainKey,
    toToken: quote.toToken,
    recipientAddress: params.recipientAddress || owner,
  })

  return {
    status: 'success',
    txHash,
    approveTxHash,
    explorerUrl: getExplorerTxUrl(quote.chainKey, txHash, 'mainnet'),
    amountIn: quote.fromAmount,
    amountOut: actuals.actualAmountOut ?? quote.toAmountFormatted,
    ...(actuals.actualAmountOut ? {} : { isAmountOutQuoted: true as const }),
    tokenIn: quote.fromToken.symbol,
    tokenOut: quote.toToken.symbol,
    networkFee: actuals.networkFeeDisplay,
    feeAmount: actuals.networkFeeAmount,
    feeSymbol: actuals.networkFeeSymbol,
  }
}
