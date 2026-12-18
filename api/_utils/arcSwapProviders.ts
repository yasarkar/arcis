import { Buffer } from 'node:buffer'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { env as serverEnv } from 'node:process'
import { formatUnits, getAddress, zeroAddress, type Hex } from 'viem'
import { MAINNET_NETWORKS } from '../../src/config/networks/networkRegistry.js'
import { readLifiDurationSeconds, readLifiRouteFees } from './lifiSwapQuoteDetails.js'
import {
  ARC_SWAP_CHAIN_ID, DE1_ARC_ROUTER, LIFI_ARC_BASE_ROUTERS, UNISWAP_ARC_ROUTER, UNISWAP_PERMIT2,
  type ArcBaseChain,
  isSwapSignature, type ExternalQuoteDetails, type ExternalSwapRequest, type PermitDetails,
} from '../../src/services/swap/arcSwapContract.js'
import { verifySwapCalldata } from '../../src/services/swap/swapCalldataGuard.js'

const EXPIRES_MS = 30_000
const MAX_PERMIT_SIG_TTL_SEC = 3_600n
const MAX_PERMIT_EXPIRATION_SEC = 35n * 86_400n
const UINT = /^\d{1,78}$/

export class SwapProviderError extends Error {
  constructor(message: string, readonly code = 'PROVIDER_UNAVAILABLE', readonly status = 503) {
    super(message)
  }
}

function inputMismatch(): never {
  throw new SwapProviderError('The provider result does not match the swap request.')
}

function noRoute(): never {
  throw new SwapProviderError('No route for this pair and amount.', 'NO_ROUTE', 422)
}

export function sameAddress(a: unknown, b: string) {
  return typeof a === 'string' && a.toLowerCase() === b.toLowerCase()
}

function uint(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) value = String(value)
  if (typeof value !== 'string' || !UINT.test(value)) return inputMismatch()
  return BigInt(value).toString()
}

function gasCost(value: unknown): string | null {
  return typeof value === 'string' && UINT.test(value) ? formatUnits(BigInt(value), 18) : null
}

function transaction(data: any, router: string, sender: string, chainId = ARC_SWAP_CHAIN_ID, allowedValue = '0') {
  if (!sameAddress(data?.to, router) || !sameAddress(data?.from, sender) ||
      Number(data?.chainId) !== chainId ||
      typeof data.data !== 'string' || !/^0x[0-9a-f]{8}(?:[0-9a-f]{2})*$/i.test(data.data) ||
      !/^(?:\d+|0x[0-9a-f]+)$/i.test(String(data.value)) || BigInt(data.value) !== BigInt(allowedValue)) return inputMismatch()
  return { to: getAddress(router), data: data.data as Hex, value: allowedValue }
}

async function getJson(url: string, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(8_000) })
  const data = await response.json().catch(() => null)
  if (response.status === 429) throw new SwapProviderError('Provider rate limit reached.', 'RATE_LIMITED', 429)
  if (response.status === 404 || data?.errorCode === 'NoRouteFoundError') return noRoute()
  if (!response.ok || !data) throw new SwapProviderError('The swap provider is temporarily unavailable.')
  return data
}

function uniswapKey() {
  const key = serverEnv.UNISWAP_MAINNET_SWAP_API_KEY?.trim()
  if (!key) throw new SwapProviderError('Uniswap quotes are not configured.', 'NOT_CONFIGURED')
  return key
}

function uniswap(path: 'quote' | 'swap', fields: Record<string, unknown>, key: string) {
  return getJson('https://trade-api.gateway.uniswap.org/v1/' + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': key,
      'x-universal-router-version': '2.1.2',
      'x-agent-info': '{"integration_name":"swap-integration","decision_origin":"human_mediated","version":"1.6.0"}',
    },
    body: JSON.stringify(fields),
  })
}

interface UniswapTicket {
  request: ExternalSwapRequest
  expiresAt: number
  minimum: string
  quote: Record<string, unknown>
  permitData?: unknown
}

function signTicket(payload: string, key: string) {
  return createHmac('sha256', key).update('arcis-uniswap-quote-v1:').update(payload).digest()
}

function makeTicket(value: UniswapTicket, key: string) {
  const payload = Buffer.from(JSON.stringify(value)).toString('base64url')
  return payload + '.' + signTicket(payload, key).toString('hex')
}

function readTicket(ticket: string, key: string): UniswapTicket {
  const [payload, signature, extra] = ticket.split('.')
  if (!payload || extra !== undefined || !/^[a-f0-9]{64}$/.test(signature ?? '') ||
      !/^[a-zA-Z0-9_-]+$/.test(payload) ||
      !timingSafeEqual(Buffer.from(signature, 'hex'), signTicket(payload, key))) {
    throw new SwapProviderError('Invalid swap quote.', 'INVALID_QUOTE', 400)
  }
  const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as UniswapTicket
  if (decoded.expiresAt <= Date.now()) throw new SwapProviderError('Quote expired.', 'QUOTE_EXPIRED', 409)
  return decoded
}

function readPermit(value: any, request: ExternalSwapRequest): PermitDetails | undefined {
  if (value == null) return undefined
  const { domain, values } = value
  if (domain?.name !== 'Permit2' || Number(domain?.chainId) !== ARC_SWAP_CHAIN_ID ||
      !sameAddress(domain?.verifyingContract, UNISWAP_PERMIT2) ||
      !sameAddress(values?.spender, UNISWAP_ARC_ROUTER) ||
      !sameAddress(values?.details?.token, request.tokenIn) || uint(values.details.amount) !== request.amount) {
    return inputMismatch()
  }
  const expiration = uint(values.details.expiration)
  const nonce = uint(values.details.nonce)
  const sigDeadline = uint(values.sigDeadline)
  const nowSec = BigInt(Math.floor(Date.now() / 1000))
  const expBig = BigInt(expiration)
  const sigBig = BigInt(sigDeadline)
  if (expBig >= 1n << 48n || BigInt(nonce) >= 1n << 48n ||
      sigBig <= nowSec || sigBig > nowSec + MAX_PERMIT_SIG_TTL_SEC ||
      expBig <= nowSec || expBig > nowSec + MAX_PERMIT_EXPIRATION_SEC) return inputMismatch()
  return {
    details: { token: request.tokenIn, amount: request.amount, expiration, nonce },
    spender: getAddress(UNISWAP_ARC_ROUTER), sigDeadline,
  }
}

export async function getUniswapQuote(request: ExternalSwapRequest): Promise<ExternalQuoteDetails> {
  const key = uniswapKey()
  const result = await uniswap('quote', {
    tokenInChainId: ARC_SWAP_CHAIN_ID, tokenOutChainId: ARC_SWAP_CHAIN_ID,
    type: 'EXACT_INPUT', tokenIn: request.tokenIn, tokenOut: request.tokenOut, amount: request.amount,
    swapper: request.sender, recipient: request.recipient, slippageTolerance: request.slippageBps / 100,
    protocols: ['V2', 'V3', 'V4'], routingPreference: 'BEST_PRICE', permitAmount: 'EXACT',
  }, key)
  const quote = result.quote
  if (result.routing !== 'CLASSIC' || !quote) return noRoute()
  if (!sameAddress(quote.input?.token, request.tokenIn) || uint(quote.input.amount) !== request.amount ||
      !sameAddress(quote.output?.token, request.tokenOut) ||
      !sameAddress(quote.output?.recipient ?? request.sender, request.recipient) ||
      Number(quote.chainId) !== ARC_SWAP_CHAIN_ID ||
      (quote.swapper !== undefined && !sameAddress(quote.swapper, request.sender)) ||
      (quote.slippage !== undefined && Number(quote.slippage) !== request.slippageBps / 100)) return inputMismatch()

  const permit = readPermit(result.permitData, request)
  const expected = uint(quote.output.amount)
  const aggregate = Array.isArray(quote.aggregatedOutputs)
    ? quote.aggregatedOutputs.find((item: any) => sameAddress(item.recipient, request.recipient)) : undefined
  // CLASSIC EXACT_INPUT uses the returned output and the request's percentage tolerance.
  const minimum = aggregate?.minAmount !== undefined ? uint(aggregate.minAmount) :
    (BigInt(expected) * BigInt(10_000 - request.slippageBps) / 10_000n).toString()
  if (BigInt(minimum) < 1n || BigInt(expected) < BigInt(minimum)) return noRoute()
  const route = Array.isArray(quote.route) ? quote.route : []
  const flatHops = route.flat()
  const hops = flatHops.map((hop: any) =>
    [hop.type, hop.address, hop.poolId, hop.tokenIn?.address, hop.tokenOut?.address, hop.fee].map(String).join(':'))
  const steps = Array.from(new Set<string>(flatHops.map((hop: any) => {
    const type = String(hop.type).match(/v[234]/i)?.[0]
    return type ? 'Uniswap ' + type : 'Uniswap AMM'
  })))
  // Uniswap V3/V4 hop.fee is in pips (1e-6); ignore >= 1_000_000 (e.g. V4 0x800000 dynamic-fee flag).
  const poolFees = Array.from(new Set<string>(flatHops.flatMap((hop: any) => {
    const raw = typeof hop?.fee === 'number' ? hop.fee : typeof hop?.fee === 'string' && /^\d+$/.test(hop.fee) ? Number(hop.fee) : NaN
    if (!Number.isFinite(raw) || raw <= 0 || raw >= 1_000_000) return []
    return [`${Number((raw / 10_000).toFixed(4))}%`]
  }))).map((amount) => ({ name: 'Pool fee', amount, included: true as const }))
  const quotedAt = Date.now()
  const expiresAt = quotedAt + EXPIRES_MS
  return {
    quoteId: String(quote.quoteId ?? result.requestId ?? quotedAt), request, quotedAt, expiresAt,
    expected, minimum, gasUsdc: gasCost(result.swapGasFee ?? quote.gasFee),
    steps, ...(poolFees.length > 0 ? { fees: poolFees } : {}), routeKey: JSON.stringify(hops), permit,
    ticket: makeTicket({ request, expiresAt, minimum, quote, permitData: result.permitData ?? undefined }, key),
  }
}

export async function buildUniswapTransaction(ticket: string, signature?: Hex) {
  const key = uniswapKey()
  const { quote, permitData, request, expiresAt, minimum } = readTicket(ticket, key)
  if (request.source !== 'uniswap' || (permitData ? !isSwapSignature(signature) : signature !== undefined)) {
    throw new SwapProviderError('Invalid swap authorization.', 'INVALID_SIGNATURE', 400)
  }
  const result = await uniswap('swap', {
    quote, ...(permitData ? { permitData, signature } : {}),
    deadline: Math.floor(expiresAt / 1000), safetyMode: 'SAFE', simulateTransaction: true,
  }, key)
  if (Date.now() >= expiresAt) throw new SwapProviderError('Quote expired.', 'QUOTE_EXPIRED', 409)
  const tx = transaction(result.swap, UNISWAP_ARC_ROUTER, request.sender)
  const calldataCheck = verifySwapCalldata({
    provider: 'uniswap',
    data: tx.data,
    tokenIn: request.tokenIn,
    tokenOut: request.tokenOut,
    amountIn: BigInt(request.amount),
    minAmountOut: BigInt(minimum),
    sender: request.sender,
    recipient: request.recipient,
  })
  if (calldataCheck.status !== 'verified') return inputMismatch()
  return tx
}

export async function getDe1Quote(request: ExternalSwapRequest): Promise<ExternalQuoteDetails> {
  const base = 'https://open-api.de1.exchange/v4/arc/'
  const gas = await getJson(base + 'gasPrice')
  const standard = gas.data?.standard
  const gasPrice = uint(standard?.legacyGasPrice ?? standard)
  const params = new URLSearchParams({
    inTokenAddress: request.tokenIn, outTokenAddress: request.tokenOut, amountDecimals: request.amount,
    gasPriceDecimals: gasPrice, slippage: String(request.slippageBps / 100), account: request.recipient,
    sender: request.sender, disableRfq: 'true',
  })
  const { code, data } = await getJson(base + 'swap?' + params)
  if (code !== 200 || !data) return noRoute()
  if (!sameAddress(data.inToken?.address, request.tokenIn) || !sameAddress(data.outToken?.address, request.tokenOut) ||
      uint(data.inAmount) !== request.amount ||
      (data.approveContract && !sameAddress(data.approveContract, DE1_ARC_ROUTER))) return inputMismatch()
  const tx = transaction(data, DE1_ARC_ROUTER, request.sender)
  const expected = uint(data.outAmount)
  const minimum = uint(data.minOutAmount)
  if (BigInt(minimum) < 1n || BigInt(expected) < BigInt(minimum)) return noRoute()
  const calldataCheck = verifySwapCalldata({
    provider: 'de1',
    data: tx.data,
    tokenIn: request.tokenIn,
    tokenOut: request.tokenOut,
    amountIn: BigInt(request.amount),
    minAmountOut: BigInt(minimum),
    sender: request.sender,
    recipient: request.recipient,
  })
  if (calldataCheck.status !== 'verified') return inputMismatch()
  const quotedAt = Date.now()
  const steps = Array.isArray(data.dexes)
    ? data.dexes.map((dex: any) => dex.dexCode).filter((name: unknown): name is string => typeof name === 'string') : []
  const networkGas = data.estimatedGas === undefined ? null : formatUnits(BigInt(uint(data.estimatedGas)) * BigInt(gasPrice), 18)
  return {
    quoteId: String(data.blockNumber ?? quotedAt), request, quotedAt, expiresAt: quotedAt + EXPIRES_MS,
    expected, minimum, gasUsdc: networkGas, steps, routeKey: JSON.stringify([tx.to, steps]), transaction: tx,
  }
}

function lifi(path: 'quote' | 'status', params: URLSearchParams) {
  const key = serverEnv.LIFI_MAINNET_API_KEY?.trim()
  return getJson('https://li.quest/v1/' + path + '?' + params, {
    headers: key ? { 'x-lifi-api-key': key } : {},
  })
}

export async function getLifiCrossQuote(request: ExternalSwapRequest): Promise<ExternalQuoteDetails> {
  const { chain, destination } = request
  if (!chain || !destination || chain === destination) return inputMismatch()
  const chainId = MAINNET_NETWORKS[chain].chainId
  const destinationChainId = MAINNET_NETWORKS[destination].chainId
  const params = new URLSearchParams({
    fromChain: String(chainId), toChain: String(destinationChainId), fromToken: request.tokenIn,
    toToken: request.tokenOut, fromAmount: request.amount, fromAddress: request.sender,
    toAddress: request.recipient, slippage: String(request.slippageBps / 10_000), integrator: 'arcis-protocol',
  })
  const result = await lifi('quote', params)
  const { action, estimate } = result
  const router = LIFI_ARC_BASE_ROUTERS[chain]
  if (!action || !estimate || typeof result.tool !== 'string' || !/^\w{1,40}$/.test(result.tool) ||
      action.fromChainId !== chainId || action.toChainId !== destinationChainId ||
      !sameAddress(action.fromToken?.address, request.tokenIn) || !sameAddress(action.toToken?.address, request.tokenOut) ||
      !sameAddress(action.fromAddress, request.sender) || !sameAddress(action.toAddress, request.recipient) ||
      uint(action.fromAmount) !== request.amount || action.slippage !== request.slippageBps / 10_000 ||
      !sameAddress(estimate.approvalAddress, router)) return inputMismatch()

  const expected = uint(estimate.toAmount)
  const minimum = uint(estimate.toAmountMin)
  if (BigInt(minimum) < 1n || BigInt(expected) < BigInt(minimum)) return noRoute()
  const tx = transaction(result.transactionRequest, router, request.sender, chainId,
    request.tokenIn === zeroAddress ? request.amount : '0')
  const calldataCheck = verifySwapCalldata({
    provider: 'lifi',
    data: tx.data,
    tokenIn: request.tokenIn,
    tokenOut: request.tokenOut,
    amountIn: BigInt(request.amount),
    minAmountOut: BigInt(minimum),
    sender: request.sender,
    recipient: request.recipient,
    destinationChainId,
    bridge: result.tool,
  })
  if (calldataCheck.status !== 'verified') return inputMismatch()
  const segments = Array.isArray(result.includedSteps) ? result.includedSteps.filter((step: any) =>
    typeof step.tool === 'string' && step.tool.toLowerCase() !== 'feecollection') : []
  const tools = segments.length ? segments.map((step: any) => step.tool.toLowerCase()) : [result.tool.toLowerCase()]
  const steps = segments.length ? segments.map((step: any) => String(step.toolDetails?.name || step.tool).slice(0, 60)) :
    [String(result.toolDetails?.name || result.tool).slice(0, 60)]
  const networkGas = Array.isArray(estimate.gasCosts) ? estimate.gasCosts : []
  const nativeSymbol = MAINNET_NETWORKS[chain].nativeCurrency.symbol
  const gasAmount = networkGas.length && networkGas.every((fee: any) => fee.token?.symbol === nativeSymbol &&
    typeof fee.amount === 'string' && UINT.test(fee.amount) && Number(fee.token?.decimals) >= 0 && Number(fee.token?.decimals) <= 18)
    ? networkGas.reduce((total: number, fee: any) => total + Number(formatUnits(BigInt(fee.amount), Number(fee.token.decimals))), 0)
    : null
  const feeItems = Array.isArray(estimate.feeCosts) ? estimate.feeCosts : []
  const fees = readLifiRouteFees(feeItems)
  const quotedAt = Date.now()
  return {
    quoteId: String(result.id ?? quotedAt), request, quotedAt, expiresAt: quotedAt + EXPIRES_MS,
    expected, minimum, gasUsdc: chain === 'Arc' && gasAmount !== null ? String(gasAmount) : null,
    gasLabel: gasAmount === null ? undefined : gasAmount.toPrecision(3) + ' ' + nativeSymbol,
    steps, tools, fees, bridge: result.tool, deliverySeconds: readLifiDurationSeconds(estimate.executionDuration),
    routeKey: JSON.stringify([tx.to, tools, feeItems.map((fee: any) => [fee?.name, fee?.amount, fee?.token?.address, fee?.included])]),
    transaction: tx,
  }
}

export async function getLifiCrossStatus(chain: ArcBaseChain, destination: ArcBaseChain, hash: string, bridge: string, tokenOut: string, recipient: string) {
  const chainId = MAINNET_NETWORKS[chain].chainId
  const destChainId = MAINNET_NETWORKS[destination].chainId
  const params = new URLSearchParams({ fromChain: String(chainId), toChain: String(destChainId), txHash: hash, bridge })
  let status
  try {
    status = await lifi('status', params)
  } catch (error) {
    if (error instanceof SwapProviderError && error.code === 'NO_ROUTE') return { progress: { status: 'NOT_FOUND' } }
    throw error
  }
  const state = status.status
  if (state !== 'DONE' && state !== 'FAILED') return { progress: { status: state === 'NOT_FOUND' ? 'NOT_FOUND' : 'PENDING' } }
  if (!sameAddress(status.sending?.txHash, hash) ||
      Number(status.sending?.chainId) !== chainId) return { progress: { status: 'PENDING' } }
  const substatus = typeof status.substatus === 'string' ? status.substatus : undefined
  if (state === 'FAILED' || substatus === 'PARTIAL' || substatus === 'REFUNDED') {
    return { progress: { status: state, substatus, substatusMessage: 'LI.FI did not complete delivery of the requested token.' } }
  }
  const receive = status.receiving
  const decimals = Number(receive?.token?.decimals)
  if (substatus !== 'COMPLETED' || Number(receive?.chainId) !== destChainId ||
      !sameAddress(status.toAddress, recipient) ||
      !sameAddress(receive?.token?.address, tokenOut) || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    return { progress: { status: 'PENDING' } }
  }
  return {
    progress: { status: 'DONE', substatus },
    destination: { txHash: receive.txHash, amount: formatUnits(BigInt(uint(receive.amount)), decimals) },
  }
}
