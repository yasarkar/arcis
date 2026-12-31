import { env as serverEnv } from 'node:process'
import { apiError, apiSuccess, safeJsonParse } from '../_utils/apiResponse.js'
import { checkRateLimit } from '../_utils/rateLimiter.js'
import { extractTrustedClientIp } from '../_utils/trustedIp.js'
import { buildUniswapTransaction, getDe1Quote, getLifiCrossQuote, getLifiCrossStatus, getUniswapQuote, SwapProviderError } from '../_utils/arcSwapProviders.js'
import { circleSwapTokenAllowed, swapAddress, SWAP_HASH } from '../../src/services/swap/circleSwap.js'
import { isSwapSignature, type ArcBaseChain, type ExternalSwapRequest } from '../../src/services/swap/arcSwapContract.js'
import { getAddress, zeroAddress, type Hex } from 'viem'

export async function POST(req: Request): Promise<Response> {
  const parsed = await safeJsonParse<Record<string, unknown>>(req)
  const body = parsed.data
  if (!parsed.success || !body || typeof body !== 'object') return apiError('Invalid request.', 'INVALID_REQUEST', 400)
  const source = body.source
  const action = body.action
  if ((source !== 'uniswap' && source !== 'de1' && source !== 'lifi') ||
      (action !== 'quote' && action !== 'build' && action !== 'status')) {
    return apiError('Invalid request.', 'INVALID_REQUEST', 400)
  }
  if (action !== 'status' && (serverEnv.VITE_MAINNET_SWAP_COMPARE_ENABLED !== 'true' ||
      (source === 'lifi' && serverEnv.VITE_MAINNET_SWAP_CROSS_COMPARE_ENABLED !== 'true'))) {
    return apiError('Swap comparison is disabled.', 'SWAP_COMPARISON_DISABLED', 404)
  }
  const cross = source === 'lifi'
  const validChain = (value: unknown): value is ArcBaseChain => value === 'Arc' || value === 'Base'
  const chain = cross ? body.chain : 'Arc'
  const destination = cross ? body.destination : 'Arc'
  if (!validChain(chain) || !validChain(destination) || (cross && chain === destination)) {
    return apiError('Unsupported comparison route.', 'UNSUPPORTED_CHAIN', 400)
  }
  const started = Date.now()
  try {
    const quota = await checkRateLimit(['arc-swap', source, action, extractTrustedClientIp(req)].join(':'), 60, 60_000)
    if (!quota.allowed) throw new SwapProviderError('Too many swap requests.', 'RATE_LIMITED', 429)

    if (action === 'status') {
      const { txHash, bridge, tokenOut, recipient } = body
      if (!cross || typeof txHash !== 'string' || !SWAP_HASH.test(txHash) ||
          typeof bridge !== 'string' || !/^\w{1,40}$/.test(bridge) || typeof tokenOut !== 'string' ||
          !(circleSwapTokenAllowed(destination, tokenOut) || (destination === 'Base' && tokenOut === zeroAddress)) ||
          typeof recipient !== 'string' || !swapAddress(recipient)) {
        return apiError('Invalid tracking request.', 'INVALID_REQUEST', 400)
      }
      return apiSuccess({ status: await getLifiCrossStatus(chain, destination, txHash, bridge, tokenOut, recipient) })
    }

    if (action === 'build') {
      if (source !== 'uniswap' || typeof body.ticket !== 'string' || body.ticket.length > 45_000 ||
          (body.signature !== undefined && !isSwapSignature(body.signature))) {
        return apiError('Invalid swap quote or signature.', 'INVALID_REQUEST', 400)
      }
      const transaction = await buildUniswapTransaction(body.ticket, body.signature as Hex | undefined)
      return apiSuccess({ transaction }, 200, { 'Cache-Control': 'no-store' })
    }

    const { tokenIn, tokenOut, sender, recipient, amount, slippageBps } = body
    const tokenAllowed = (network: ArcBaseChain, token: string) => network === 'Base' && token === zeroAddress ||
      (swapAddress(token) && circleSwapTokenAllowed(network, token))
    if (typeof tokenIn !== 'string' || typeof tokenOut !== 'string' || !tokenAllowed(chain, tokenIn) ||
        !tokenAllowed(destination, tokenOut) || (!cross && tokenIn.toLowerCase() === tokenOut.toLowerCase()) ||
        typeof sender !== 'string' || !swapAddress(sender) || typeof recipient !== 'string' || !swapAddress(recipient) ||
        typeof amount !== 'string' || !/^[1-9]\d{0,37}$/.test(amount) ||
        typeof slippageBps !== 'number' || !Number.isInteger(slippageBps) || slippageBps < 5 || slippageBps > 500) {
      return apiError('Invalid Arc swap parameters.', 'INVALID_REQUEST', 400)
    }
    const input: ExternalSwapRequest = {
      source, chain, destination, tokenIn: getAddress(tokenIn.toLowerCase()), tokenOut: getAddress(tokenOut.toLowerCase()),
      sender: getAddress(sender.toLowerCase()), recipient: getAddress(recipient.toLowerCase()), amount, slippageBps,
    }
    const quote = source === 'uniswap' ? await getUniswapQuote(input) :
      source === 'de1' ? await getDe1Quote(input) : await getLifiCrossQuote(input)
    console.info('[swap-comparison]', { chain, destination, source, action, outcome: 'ok', ms: Date.now() - started })
    return apiSuccess({ quote }, 200, { 'Cache-Control': 'no-store' })
  } catch (error) {
    const failure = error instanceof SwapProviderError ? error : new SwapProviderError('The swap provider is temporarily unavailable.')
    console.warn('[swap-comparison]', { chain, destination, source, action, outcome: failure.code, ms: Date.now() - started })
    return apiError(failure.message, failure.code, failure.status)
  }
}
