import { createWalletClient, custom, formatUnits, getAddress, parseAbi } from 'viem'
import { arcMainnet, MAINNET_NETWORKS } from '../../config/networks/networkRegistry'
import type { SwapStatusResult } from '@circle-fin/app-kit'
import { exactSwapUnits, SWAP_PREVIEW_ACCOUNT, type SwapProvider } from './circleSwap'
import type { MainnetSwapQuote, MainnetSwapToken } from '../mainnetSwapService'
import { getResilientPublicClient, resilientReadContract } from '../rpc'
import {
  ARC_SWAP_CHAIN_ID, ARC_SWAP_SOURCE_LABEL, DE1_ARC_ROUTER, LIFI_ARC_BASE_ROUTERS, PERMIT2_DOMAIN, PERMIT2_TYPES, UNISWAP_ARC_ROUTER, UNISWAP_PERMIT2,
  type ArcBaseChain,
  type ExternalQuoteDetails, type ExternalSwapQuote, type ExternalSwapSource,
} from './arcSwapComparison'

export const mainnetSwapComparisonEnabled = import.meta.env.VITE_MAINNET_SWAP_COMPARE_ENABLED === 'true'
export const crossComparisonEnabled = mainnetSwapComparisonEnabled && import.meta.env.VITE_MAINNET_SWAP_CROSS_COMPARE_ENABLED === 'true'
const permit2Allowance = parseAbi(['function allowance(address owner, address token, address spender) view returns (uint160, uint48, uint48)'])

async function requestRoute<T>(body: object, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(18_000)
  const response = await fetch('/api/swap-routes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.success) throw new Error(result?.error || 'Swap provider is unavailable.')
  return result
}

export async function fetchArcComparisonQuote(input: {
  source: ExternalSwapSource
  chain?: string
  destination?: string
  fromToken: MainnetSwapToken
  toToken: MainnetSwapToken
  amount: string
  sender?: string
  recipient?: string
  slippageBps: number
  signal?: AbortSignal
}): Promise<ExternalSwapQuote> {
  const { source, fromToken, toToken } = input
  const sender = input.sender || SWAP_PREVIEW_ACCOUNT
  const recipient = input.recipient || sender
  const amount = exactSwapUnits(input.amount, fromToken.decimals).toString()
  const { quote } = await requestRoute<{ quote: ExternalQuoteDetails }>({
    action: 'quote', source, chain: input.chain, destination: input.destination,
    tokenIn: fromToken.address, tokenOut: toToken.address,
    amount, sender, recipient, slippageBps: input.slippageBps,
  }, input.signal)
  const chainKey = quote.request.chain || 'Arc'
  const expectedRouter = source === 'uniswap' ? UNISWAP_ARC_ROUTER : source === 'lifi' ? LIFI_ARC_BASE_ROUTERS[chainKey] : DE1_ARC_ROUTER
  if (!expectedRouter || quote.request.source !== source ||
      quote.request.tokenIn.toLowerCase() !== fromToken.address.toLowerCase() ||
      quote.request.tokenOut.toLowerCase() !== toToken.address.toLowerCase() ||
      quote.request.sender.toLowerCase() !== sender.toLowerCase() ||
      quote.request.recipient.toLowerCase() !== recipient.toLowerCase() ||
      quote.request.amount !== amount || quote.request.slippageBps !== input.slippageBps ||
      (quote.transaction && quote.transaction.to.toLowerCase() !== expectedRouter.toLowerCase())) {
    throw new Error('The provider quote does not match the requested swap.')
  }
  return {
    external: quote,
    chainId: MAINNET_NETWORKS[chainKey].chainId, chainKey,
    fromToken, toToken, fromAmount: formatUnits(BigInt(amount), fromToken.decimals), fromAmountBaseUnits: amount,
    toAmount: quote.expected, toAmountFormatted: formatUnits(BigInt(quote.expected), toToken.decimals),
    toAmountMin: quote.minimum, toAmountMinFormatted: formatUnits(BigInt(quote.minimum), toToken.decimals),
    approvalAddress: getAddress(source === 'uniswap' ? UNISWAP_PERMIT2 : expectedRouter),
    toolName: ARC_SWAP_SOURCE_LABEL[source], executionDurationSec: quote.deliverySeconds ?? 0,
    fromAmountUsd: 0, toAmountUsd: 0, gasCostUsd: Number(quote.gasUsdc) || 0,
  }
}

function assertComparisonTx(
  tx: MainnetSwapQuote['transactionRequest'] | undefined,
  expectedRouter: string | undefined,
  expectedValue: bigint,
) {
  if (!tx || !expectedRouter || tx.to?.toLowerCase() !== expectedRouter.toLowerCase() ||
      !/^0x[\da-f]{8}(?:[\da-f]{2})*$/i.test(tx.data) || BigInt(tx.value || '0') !== expectedValue) {
    throw new Error('The prepared swap transaction does not match the verified router or value.')
  }
  return tx
}

export async function buildArcComparisonTransaction(quote: ExternalSwapQuote, provider: SwapProvider) {
  const { expiresAt, request, ticket, transaction, permit } = quote.external
  if (expiresAt <= Date.now()) throw new Error('Quote expired. Review a fresh quote.')
  const expectedValue = quote.fromToken.isNative ? BigInt(quote.fromAmountBaseUnits) : 0n
  if (request.source === 'de1') return assertComparisonTx(transaction, DE1_ARC_ROUTER, expectedValue)
  if (request.source === 'lifi') {
    const chainKey = request.chain || (quote.chainKey as ArcBaseChain)
    return assertComparisonTx(transaction, LIFI_ARC_BASE_ROUTERS[chainKey], expectedValue)
  }
  if (request.source !== 'uniswap' || !ticket) throw new Error('This quote has no executable swap.')
  const chainId = await provider.request({ method: 'eth_chainId' })
  const accounts = await provider.request({ method: 'eth_accounts' })
  if (Number(chainId) !== ARC_SWAP_CHAIN_ID || !Array.isArray(accounts) ||
      String(accounts[0]).toLowerCase() !== request.sender.toLowerCase()) {
    throw new Error('The connected network or wallet changed.')
  }
  if (permit) {
    const expiration = BigInt(permit.details.expiration)
    const permitNonce = BigInt(permit.details.nonce)
    if (permit.spender.toLowerCase() !== UNISWAP_ARC_ROUTER.toLowerCase() ||
        permit.details.token.toLowerCase() !== quote.fromToken.address.toLowerCase() ||
        BigInt(permit.details.amount) !== BigInt(quote.fromAmountBaseUnits) ||
        expiration >= 1n << 48n || permitNonce >= 1n << 48n) {
      throw new Error('The Permit2 approval does not match the quoted swap.')
    }
    const [, , nonce] = await resilientReadContract(getResilientPublicClient(arcMainnet), {
      address: UNISWAP_PERMIT2, abi: permit2Allowance, functionName: 'allowance',
      args: [request.sender, permit.details.token, permit.spender],
    }) as readonly [bigint, number, number]
    const now = BigInt(Math.floor(Date.now() / 1000))
    if (BigInt(nonce) !== permitNonce || BigInt(permit.sigDeadline) <= now ||
        expiration <= now || Date.now() >= expiresAt) {
      throw new Error('The Permit2 approval changed or expired. Review a fresh quote.')
    }
  }
  const wallet = createWalletClient({
    account: request.sender, chain: arcMainnet,
    transport: custom(provider),
  })
  const signature = permit ? await wallet.signTypedData({
    domain: PERMIT2_DOMAIN,
    types: PERMIT2_TYPES,
    primaryType: 'PermitSingle',
    message: {
      details: {
        token: permit.details.token, amount: BigInt(permit.details.amount),
        expiration: Number(permit.details.expiration), nonce: Number(permit.details.nonce),
      },
      spender: permit.spender, sigDeadline: BigInt(permit.sigDeadline),
    },
  }) : undefined
  const result = await requestRoute<{ transaction: MainnetSwapQuote['transactionRequest'] }>({
    action: 'build', source: 'uniswap', ticket, signature,
  })
  return assertComparisonTx(result.transaction, UNISWAP_ARC_ROUTER, expectedValue)
}

export async function readLifiComparisonStatus(chain: string, destination: string, txHash: string, bridge: string, tokenOut: string, recipient: string) {
  const { status } = await requestRoute<{ status: SwapStatusResult }>({
    action: 'status', source: 'lifi', chain, destination, txHash, bridge, tokenOut, recipient,
  })
  return status
}
