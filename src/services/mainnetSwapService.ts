// src/services/mainnetSwapService.ts
// Non-custodial Mainnet DEX Swap service backed by /api/swap-quote (LI.FI aggregator).
// Quotes and unsigned calldata are fetched via server proxy; approvals and swap execution
// are signed exclusively in the user's connected EVM browser wallet.

import {
  createWalletClient,
  custom,
  erc20Abi,
  formatUnits,
  parseUnits,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem'
import {
  MAINNET_NETWORKS,
  getExplorerTxUrl,
} from '../config/networks/networkRegistry'
import { ensureNetwork } from './chainSwitchService'
import { getResilientPublicClient, resilientReadContract, resilientWaitForReceipt } from './rpc'

/** EVM Mainnet chains with live same-chain DEX aggregation via /api/swap-quote. */
export const MAINNET_SWAP_CHAIN_KEYS = [
  'Base',
  'Ethereum',
  'Arbitrum',
  'Optimism',
  'Polygon',
  'Avalanche',
  'Sonic',
  'Unichain',
  'World_Chain',
  'Linea',
  'Ink',
  'Sei',
  'Cronos',
] as const

export type MainnetSwapChainKey = (typeof MAINNET_SWAP_CHAIN_KEYS)[number]

/** Fallback non-zero address used strictly for read-only quote previews before wallet connection. */
const PREVIEW_QUOTE_ADDRESS = '0x000000000000000000000000000000000000dEaD'

export interface MainnetSwapToken {
  symbol: string
  name: string
  address: `0x${string}`
  decimals: number
  isNative: boolean
}

export interface MainnetSwapQuote {
  chainId: number
  chainKey: string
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
  executionDurationSec: number
  gasCostUsd: number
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
  txHash: string
  approveTxHash?: string
  explorerUrl: string
  amountIn: string
  amountOut: string
  tokenIn: string
  tokenOut: string
}

const TOKEN_NAMES: Record<string, string> = {
  USDC: 'USD Coin',
  EURC: 'Euro Coin',
  WETH: 'Wrapped Ether',
  ETH: 'Ethereum',
  POL: 'Polygon',
  AVAX: 'Avalanche',
  S: 'Sonic',
  SEI: 'Sei',
  CRO: 'Cronos',
}

/** Returns selectable tokens (native gas token + registry ERC-20 tokens) for a Mainnet Swap chain. */
export function getMainnetSwapTokensForChain(chainKey: string): MainnetSwapToken[] {
  const net = MAINNET_NETWORKS[chainKey]
  if (!net) return []

  const list: MainnetSwapToken[] = []
  const seen = new Set<string>()

  // 1. Registry ERC-20 tokens (USDC, EURC, WETH)
  for (const sym of ['USDC', 'EURC', 'WETH']) {
    const addr = net.tokens[sym]
    if (!addr || !/^0x[a-fA-F0-9]{40}$/.test(addr)) continue
    list.push({
      symbol: sym,
      name: TOKEN_NAMES[sym] || sym,
      address: addr as `0x${string}`,
      decimals: net.tokenDecimals?.[sym] ?? (sym === 'WETH' ? 18 : 6),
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

/** Fetches a live non-custodial swap quote + unsigned calldata from /api/swap-quote. */
export async function fetchMainnetSwapQuote(params: {
  chainKey: string
  fromToken: MainnetSwapToken
  toToken: MainnetSwapToken
  amount: string
  fromAddress?: string
  slippageBps: number
}): Promise<MainnetSwapQuote> {
  const { chainKey, fromToken, toToken, amount, fromAddress, slippageBps } = params
  const net = MAINNET_NETWORKS[chainKey]
  if (!net) throw new Error(`Unsupported mainnet swap network: ${chainKey}`)

  const cleanAmount = amount.trim()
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
    toAddress: effectiveAddress,
    slippage: String(slippageDecimal),
  })

  const res = await fetch(`/api/swap-quote?${qs.toString()}`, {
    signal: AbortSignal.timeout(14_000),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.success || !json?.transactionRequest) {
    throw new Error(json?.error || `Swap quote failed (${res.status}).`)
  }

  const toAmountRaw = BigInt(json.toAmount || '0')
  const toAmountMinRaw = BigInt(json.toAmountMin || '0')

  return {
    chainId: net.chainId,
    chainKey,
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
    executionDurationSec: Number(json.executionDurationSec || 15),
    gasCostUsd: Number(json.gasCostUsd || 0),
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

/**
 * Executes a Mainnet DEX swap non-custodially via the user's connected EVM browser wallet.
 * Submits an exact-amount ERC-20 approve when required, then broadcasts the aggregator calldata.
 */
export async function executeMainnetSwap(params: {
  provider: any
  quote: MainnetSwapQuote
  walletAddress: string
}): Promise<MainnetSwapExecutionResult> {
  const { provider, quote, walletAddress } = params
  if (!provider) {
    throw new Error('Connect an EVM browser wallet (MetaMask, Rabby, or Coinbase) to swap on Mainnet.')
  }
  const net = MAINNET_NETWORKS[quote.chainKey]
  if (!net) throw new Error(`Unsupported mainnet swap network: ${quote.chainKey}`)

  // 1. Switch wallet to the selected mainnet chain
  const switchRes = await ensureNetwork(net.viemChain, provider)
  if (!switchRes.success) {
    throw new Error(switchRes.error || `Failed to switch wallet to ${net.name}.`)
  }

  const owner = walletAddress as Address
  const publicClient = getResilientPublicClient(quote.chainKey)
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
    const currentAllowance = (await resilientReadContract(publicClient, {
      address: quote.fromToken.address as Address,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [owner, spender],
    }).catch(() => 0n)) as bigint

    if (currentAllowance < needed) {
      approveTxHash = await walletClient.writeContract({
        address: quote.fromToken.address as Address,
        abi: erc20Abi,
        functionName: 'approve',
        args: [spender, needed],
        account: owner,
        chain: net.viemChain,
      })
      await resilientWaitForReceipt(publicClient, approveTxHash as Hex, 'Mainnet swap approval')
    }
  }

  // 3. Broadcast the unsigned DEX aggregator calldata
  const rawValue = quote.transactionRequest.value || '0x0'
  const txValue = rawValue.startsWith('0x') ? BigInt(rawValue) : BigInt(rawValue || '0')

  const txHash = await walletClient.sendTransaction({
    account: owner,
    chain: net.viemChain,
    to: quote.transactionRequest.to as Address,
    data: quote.transactionRequest.data,
    value: txValue,
  })

  await resilientWaitForReceipt(publicClient, txHash as Hex, 'Mainnet swap execution')

  return {
    txHash,
    approveTxHash,
    explorerUrl: getExplorerTxUrl(quote.chainKey, txHash, 'mainnet'),
    amountIn: quote.fromAmount,
    amountOut: quote.toAmountFormatted,
    tokenIn: quote.fromToken.symbol,
    tokenOut: quote.toToken.symbol,
  }
}
