import type { GetTokenRatesResult, SwapConfig, SwapEstimate, SwapStatusResult } from '@circle-fin/app-kit'
import { decodeFunctionData, formatUnits, numberToHex, parseAbi, type Address, type Hex } from 'viem'
import type { SpeedTier } from '../../config/feeTiers'
import { MAINNET_NETWORKS } from '../../config/networks/networkRegistry'
import { normalizeCircleBlockchain } from '../../utils/circleBlockchain'
import type { SwapExecuteParams } from '../../types/swap'
import { getResilientPublicClient } from '../rpc'
import { getMainnetSwapPriorityFees } from './mainnetSwapPriority'
import { arcErc20GasInputNativeUnits, verifyMainnetSwapTransactionFunding } from './mainnetSwapFunding'
import {
  MAINNET_SWAP_CHAIN_KEYS,
  fetchMainnetSwapQuote,
  type MainnetSwapQuote,
  type MainnetSwapToken,
} from '../mainnetSwapService'
import {
  circleSwapKit,
  circleSwapParams,
  createCircleSwapAdapter,
  exactSwapUnits,
  getCircleSwapChainDefinition,
  isCircleSwapChain,
  swapAddress,
  SWAP_HASH,
  SWAP_PREVIEW_ACCOUNT,
  type CircleSwapRequest,
  type SwapProvider,
} from './circleSwap'

export const circleMainnetSwapEnabled = import.meta.env.VITE_CIRCLE_MAINNET_SWAP_ENABLED === 'true'
export const circleUcwSwapEnabled = import.meta.env.VITE_CIRCLE_MAINNET_SWAP_UCW_ENABLED === 'true'

export function usesCircleSwap(chain: string, destination = chain): boolean {
  return circleMainnetSwapEnabled && isCircleSwapChain(chain) && isCircleSwapChain(destination)
}

export type CircleQuote = Omit<MainnetSwapQuote, 'approvalAddress' | 'transactionRequest'> & {
  request: CircleSwapRequest
  estimate: SwapEstimate
  customFee?: SwapConfig['customFee']
}

export type SwapQuote = MainnetSwapQuote | CircleQuote

/**
 * The minimum that a shown Circle quote stands for, in output base units. CCTP V2 cross-chain USDC quotes
 * return stopLimit === estimatedOutput (no buffer); the selected slippage applies there, so a forward fee
 * that moves by a micro-USDC does not reject the swap.
 */
export function circleApprovedMinimum(quote: Pick<CircleQuote, 'request' | 'toToken' | 'toAmount' | 'toAmountMin'>): bigint {
  const quoted = BigInt(quote.toAmountMin)
  const minimum = quote.toAmount === quote.toAmountMin
    ? (quoted * BigInt(10_000 - quote.request.slippageBps)) / 10_000n
    : quoted
  const typed = quote.request.stopLimit ? exactSwapUnits(quote.request.stopLimit, quote.toToken.decimals) : 0n
  return typed > minimum ? typed : minimum
}

type Request = Parameters<typeof fetchMainnetSwapQuote>[0] & {
  destination: string
  recipient?: string
  stopLimit?: string
  allowanceStrategy: 'approve' | 'permit'
  allowFallback: boolean
  signal?: AbortSignal
}

export interface UcwSwapWallet { id: string; address: Address; blockchain: string }

class CircleSwapRequestError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message)
  }
}

async function readCircleSwap<T>(params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(20_000)
  const response = await fetch('/api/circle-swap?' + new URLSearchParams(params), {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  const body = await response.json()
  if (!response.ok || !body.success) {
    throw new CircleSwapRequestError(body.error || 'Circle swap service is unavailable.', body.code)
  }
  return body
}

export function circleTokenIdentifier(token: MainnetSwapToken) {
  return token.isNative ? 'NATIVE' as const : token.address
}

export async function readCircleTokenRate(chain: string, token: MainnetSwapToken) {
  const { rates } = await readCircleSwap<{ rates: GetTokenRatesResult }>({
    action: 'rates', chain, token: circleTokenIdentifier(token),
  })
  const rate = Object.values(rates.rates[chain as keyof typeof rates.rates] || {})[0]
  return rate && Date.now() - rate.fetchedAt <= 15 * 60_000 ? Number(rate.priceUSD) : undefined
}

export async function readCircleSwapStatus(chain: string, destination: string, txHash: string, wait = false) {
  const { status } = await readCircleSwap<{ status: SwapStatusResult }>({
    action: 'status', chain, destination, txHash, ...(wait ? { wait: '1' } : {}),
  })
  return status
}

export async function fetchSwapTabQuote(input: Request, requireCircle = false): Promise<SwapQuote> {
  if (!usesCircleSwap(input.chainKey, input.destination)) {
    if (!requireCircle && input.chainKey === input.destination) return fetchMainnetSwapQuote(input)
    throw new Error('Circle swap is unavailable for this network pair.')
  }
  const { chainKey, destination, fromToken, toToken, slippageBps, allowanceStrategy } = input
  if (!isCircleSwapChain(chainKey) || !isCircleSwapChain(destination)) throw new Error('Unsupported swap network.')
  const from = input.fromAddress || SWAP_PREVIEW_ACCOUNT
  const recipient = input.recipient || from
  if (!swapAddress(from) || !swapAddress(recipient)) throw new Error('Enter a valid recipient address.')
  const tokenIn = circleTokenIdentifier(fromToken)
  const tokenOut = circleTokenIdentifier(toToken)
  const fromUnits = exactSwapUnits(input.amount, fromToken.decimals)
  const minimum = input.stopLimit ? exactSwapUnits(input.stopLimit, toToken.decimals) : 0n
  const stopLimit = minimum ? formatUnits(minimum, toToken.decimals) : undefined
  const request = {
    chain: chainKey, destination, from, recipient, tokenIn, tokenOut,
    amount: formatUnits(fromUnits, fromToken.decimals), slippageBps, stopLimit, allowanceStrategy,
  } satisfies CircleSwapRequest
  try {
    const { stopLimit: limit, ...estimateRequest } = request
    const { estimate, customFee } = await readCircleSwap<{ estimate: SwapEstimate; customFee?: SwapConfig['customFee'] }>({
      ...estimateRequest,
      action: 'estimate',
      slippageBps: String(slippageBps),
      ...(limit ? { stopLimit: limit } : {}),
    }, input.signal)
    const out = exactSwapUnits(estimate.estimatedOutput.amount, toToken.decimals)
    const min = exactSwapUnits(estimate.stopLimit.amount, toToken.decimals)
    if (out < min || min < minimum) throw new Error('Circle returned a quote below your minimum received amount.')
    return {
      request, estimate, customFee, chainKey, chainId: MAINNET_NETWORKS[chainKey].chainId,
      expiresAt: Date.now() + 30_000,
      fromToken, toToken, fromAmount: request.amount, fromAmountBaseUnits: fromUnits.toString(),
      toAmount: out.toString(), toAmountFormatted: estimate.estimatedOutput.amount,
      toAmountMin: min.toString(), toAmountMinFormatted: estimate.stopLimit.amount,
      toolName: estimate.route?.provider || 'Swap router',
      executionDurationSec: 0, gasCostUsd: 0, fromAmountUsd: 0, toAmountUsd: 0,
    }
  } catch (error) {
    if (requireCircle || !(error instanceof CircleSwapRequestError) || error.code !== 'NO_ROUTE' ||
        !input.allowFallback || destination !== chainKey || !MAINNET_SWAP_CHAIN_KEYS.some((key) => key === chainKey)) throw error
    const fallback = await fetchMainnetSwapQuote({ ...input, recipientAddress: recipient })
    if (BigInt(fallback.toAmountMin) < minimum) throw new Error('The alternative LI.FI quote is below your minimum.')
    return fallback
  }
}

export async function readUcwSwapWallets(userToken: string): Promise<UcwSwapWallet[]> {
  const res = await fetch('/api/ucw?action=getUserWallets&networkMode=mainnet', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userToken, networkMode: 'mainnet' }),
  })
  const data = await res.json()
  if (!res.ok || !data.success) throw new Error('Circle wallets could not be loaded.')
  return (data.wallets as UcwSwapWallet[]).filter((wallet) =>
    typeof wallet.id === 'string' && swapAddress(wallet.address) && typeof wallet.blockchain === 'string')
}

export interface CircleSwapSubmission {
  stage: 'approve' | 'swap'
  hash?: string
  challengeId?: string
}

type UcwExecution = NonNullable<SwapExecuteParams['executeUcwContract']>

const CIRCLE_APPROVAL_ABI = parseAbi([
  'function approve(address spender, uint256 amount) returns (bool)',
  'function increaseAllowance(address spender, uint256 addedValue) returns (bool)',
])

export async function executeCircleSwap(params: {
  quote: CircleQuote
  provider?: SwapProvider
  ucw?: { wallet: UcwSwapWallet; execute: UcwExecution }
  speedTier?: SpeedTier
  validateFunding?: boolean
  /** Minimum of the quote the user selected; `quote` may be a later refresh of it. */
  approvedMinimum?: bigint
  onSubmitted: (submission: CircleSwapSubmission) => void
}) {
  const { quote, provider, ucw, onSubmitted } = params
  const request = quote.request
  const net = MAINNET_NETWORKS[request.chain]
  const definition = getCircleSwapChainDefinition(request.chain)
  const adapterAddress = definition.kitContracts?.adapter?.toLowerCase()
  const inputAmount = BigInt(quote.fromAmountBaseUnits)
  const extraNativeSpend = arcErc20GasInputNativeUnits(request.chain, quote.fromToken, inputAmount)
  const verifyFunding = async (tx: {
    from: Address; to: Address; data: Hex; value?: Hex; gas?: Hex; chainId?: Hex; maxFeePerGas?: Hex; maxPriorityFeePerGas?: Hex
  }) => {
    if (tx.from?.toLowerCase() !== request.from.toLowerCase() || !swapAddress(tx.to) ||
        (tx.chainId !== undefined && Number(tx.chainId) !== net.chainId) ||
        !/^0x[\da-f]{8}(?:[\da-f]{2})*$/i.test(tx.data) || !adapterAddress) {
      throw new Error('The prepared transaction does not match the Circle swap.')
    }
    const value = BigInt(tx.value ?? 0)
    if (stage === 'approve') {
      const approval = decodeFunctionData({ abi: CIRCLE_APPROVAL_ABI, data: tx.data })
      const [spender, approvedAmount] = approval.args
      const amountValid = approval.functionName === 'increaseAllowance'
        ? approvedAmount > 0n && approvedAmount <= inputAmount
        : approvedAmount === inputAmount || approvedAmount === 0n
      if (value !== 0n || quote.fromToken.isNative || tx.to.toLowerCase() !== quote.fromToken.address.toLowerCase() ||
          spender.toLowerCase() !== adapterAddress || !amountValid) {
        throw new Error('The Circle token approval does not match the selected spender or amount.')
      }
    } else if (tx.to.toLowerCase() !== adapterAddress || value !== (quote.fromToken.isNative ? inputAmount : 0n)) {
      throw new Error('The Circle swap does not match the selected adapter or amount.')
    }
    if (!params.validateFunding) return
    if (stage === 'swap') {
      await getResilientPublicClient(net.viemChain).call({ account: request.from, to: tx.to, data: tx.data, value })
    }
    await verifyMainnetSwapTransactionFunding({
      chain: request.chain, owner: request.from, tier: params.speedTier ?? 'standard', circleWallet: Boolean(ucw),
      extraNativeSpend,
      feeCap: !ucw && tx.maxFeePerGas && tx.maxPriorityFeePerGas
        ? { maxFeePerGas: BigInt(tx.maxFeePerGas), maxPriorityFeePerGas: BigInt(tx.maxPriorityFeePerGas) } : undefined,
    }, { to: tx.to, data: tx.data, value, gas: tx.gas ? BigInt(tx.gas) : undefined })
  }
  let stage: CircleSwapSubmission['stage'] = 'approve'
  let submitted: CircleSwapSubmission | undefined
  const remember = (submission: CircleSwapSubmission) => {
    submitted = submission
    onSubmitted(submission)
  }
  if (ucw && (request.allowanceStrategy !== 'approve' ||
      ucw.wallet.address.toLowerCase() !== request.from.toLowerCase() ||
      ucw.wallet.blockchain !== normalizeCircleBlockchain(request.chain))) {
    throw new Error('The selected Circle wallet does not match the quoted source.')
  }

  const guardedProvider: SwapProvider = {
    async request(args) {
      if (ucw) {
        if (args.method === 'eth_chainId') return '0x' + net.chainId.toString(16)
        if (args.method === 'eth_accounts' || args.method === 'eth_requestAccounts') return [request.from]
        if (args.method === 'wallet_switchEthereumChain') {
          const [target] = args.params as [{ chainId: string }]
          if (BigInt(target.chainId) === BigInt(net.chainId)) return null
        }
        if (args.method === 'eth_sendTransaction') {
          const [tx] = args.params as [{ from: Address; to: Address; data: Hex; value?: Hex }]
          await verifyFunding(tx)
          const result = await ucw.execute({
            contractAddress: tx.to, callData: tx.data, walletId: ucw.wallet.id,
            blockchain: ucw.wallet.blockchain,
            feeLevel: params.speedTier && params.speedTier !== 'standard' ? 'HIGH' : 'MEDIUM',
            ...(tx.value && BigInt(tx.value) > 0n ? { amount: formatUnits(BigInt(tx.value), net.nativeCurrency.decimals) } : {}),
          })
          if ('challengeId' in result && typeof result.challengeId === 'string' && !result.txHash) {
            remember({ stage, challengeId: result.challengeId })
          }
          if (!result.success || !result.txHash || !SWAP_HASH.test(result.txHash)) {
            throw new Error(result.error || 'Circle is still publishing the submitted transaction.')
          }
          remember({ stage, hash: result.txHash })
          return result.txHash
        }
        throw new Error('Unsupported operation for this Circle wallet.')
      }
      if (!provider) throw new Error('Connect a wallet before swapping.')
      if (args.method === 'eth_sendTransaction' && params.speedTier && params.speedTier !== 'standard') {
        const fees = await getMainnetSwapPriorityFees(getResilientPublicClient(net.viemChain), request.chain, params.speedTier)
        if (fees) {
          const [tx] = args.params as [Record<string, unknown>]
          const prioritized: Record<string, unknown> = {
            ...tx,
            maxFeePerGas: numberToHex(fees.maxFeePerGas),
            maxPriorityFeePerGas: numberToHex(fees.maxPriorityFeePerGas),
          }
          delete prioritized.gasPrice
          args = { ...args, params: [prioritized] }
        }
      }
      if (args.method === 'eth_sendTransaction') {
        const [tx] = args.params as Parameters<typeof verifyFunding>
        await verifyFunding(tx)
      }
      if (args.method === 'eth_sendTransaction' || args.method.startsWith('eth_signTypedData')) {
        const accounts = await provider.request({ method: 'eth_accounts' }) as string[]
        const chainId = await provider.request({ method: 'eth_chainId' }) as string
        if (accounts[0]?.toLowerCase() !== request.from.toLowerCase() || BigInt(chainId) !== BigInt(net.chainId)) {
          throw new Error('The connected account or network changed. Request a new quote.')
        }
      }
      const result = await provider.request(args)
      if (args.method === 'eth_sendTransaction' && typeof result === 'string' && SWAP_HASH.test(result)) {
        remember({ stage, hash: result })
      }
      return result
    },
  }

  const adapter = await createCircleSwapAdapter(request.chain, request.from, guardedProvider)
  const actualSender = await adapter.getAddress(getCircleSwapChainDefinition(request.chain))
  if (actualSender.toLowerCase() !== request.from.toLowerCase()) throw new Error('The connected account changed. Request a fresh quote.')
  const prepare = adapter.prepareAction.bind(adapter)
  // Swap Kit prepares the final action after approvals. Track each submission before its receipt wait.
  adapter.prepareAction = (async (action: string, ...args: Parameters<typeof prepare> extends [unknown, ...infer Rest] ? Rest : never) => {
    const prepared = await prepare(action as Parameters<typeof prepare>[0], ...args)
    return new Proxy(prepared, {
      get(target, property) {
        if (property === 'execute') return (...executeArgs: Parameters<typeof target.execute>) => {
          stage = action === 'swap.execute' ? 'swap' : 'approve'
          return Reflect.apply(target.execute, target, executeArgs)
        }
        const value = Reflect.get(target, property, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  }) as typeof adapter.prepareAction
  try {
    // Swap Kit prices the route again when it runs. Without a stop limit it derives a new minimum from that price.
    const quoteMinimum = circleApprovedMinimum(quote)
    const minimum = params.approvedMinimum && params.approvedMinimum > quoteMinimum ? params.approvedMinimum : quoteMinimum
    const result = await circleSwapKit.swap(circleSwapParams(
      { ...request, stopLimit: formatUnits(minimum, quote.toToken.decimals) }, adapter, { customFee: quote.customFee },
    ))
    if (!SWAP_HASH.test(result.txHash)) throw new Error('Circle has not provided a valid transaction hash.')
    if (submitted?.hash !== result.txHash) remember({ stage: 'swap', hash: result.txHash })
    return result
  } catch (error) {
    if (!submitted) throw error
    // Resume receipt/status checks for the recorded approval or swap without prompting another signature.
    return undefined
  }
}
