import type { SwapConfig, SwapParams } from '@circle-fin/app-kit'
import { apiError, apiSuccess } from '../_utils/apiResponse.js'
import { checkRateLimit } from '../_utils/rateLimiter.js'
import { extractTrustedClientIp } from '../_utils/trustedIp.js'
import {
  circleSwapKit,
  circleSwapParams,
  circleSwapTokenAllowed,
  createCircleSwapAdapter,
  isCircleSwapChain,
  swapAddress,
  SWAP_HASH,
} from '../../src/services/swap/circleSwap.js'

function readCustomFee(chain: string): SwapConfig['customFee'] {
  if (process.env.CIRCLE_MAINNET_SWAP_FEE_ENABLED !== 'true') return undefined
  const bps = (process.env.CIRCLE_MAINNET_SWAP_FEE_BPS || '').trim()
  const percentageBps = Number(bps)
  const recipients: Record<string, unknown> = JSON.parse(process.env.CIRCLE_MAINNET_SWAP_FEE_RECIPIENTS || '{}')
  const recipientAddress = recipients[chain]
  if (!/^\d+$/.test(bps) || percentageBps < 1 || percentageBps >= 10_000 ||
      typeof recipientAddress !== 'string' || !swapAddress(recipientAddress)) {
    throw new Error('Swap fee configuration is unavailable.')
  }
  return { percentageBps, recipientAddress }
}

function readAmount(value: string) {
  return value.length <= 100 && /^\d+(\.\d+)?$/.test(value) && /[1-9]/.test(value)
}

function withNoStore(res: Response, retryAfterSeconds?: number): Response {
  res.headers.set('Cache-Control', 'no-store')
  if (retryAfterSeconds !== undefined) {
    res.headers.set('Retry-After', String(Math.max(1, Math.ceil(retryAfterSeconds))))
  }
  return res
}

export async function GET(req: Request): Promise<Response> {
  const res = await handleGet(req)
  if (!res.headers.has('Cache-Control')) res.headers.set('Cache-Control', 'no-store')
  return res
}

async function handleGet(req: Request): Promise<Response> {
  const input = new URL(req.url).searchParams
  const action = input.get('action')
  const chain = input.get('chain') || ''
  const destination = input.get('destination') || chain
  if (!isCircleSwapChain(chain) || !isCircleSwapChain(destination)) {
    return apiError('Unsupported mainnet swap chain.', 'UNSUPPORTED_CHAIN', 400)
  }
  if (action !== 'estimate' && action !== 'rates' && action !== 'status') {
    return apiError('Unsupported swap action.', 'INVALID_ACTION', 400)
  }
  if (action !== 'status' && process.env.VITE_CIRCLE_MAINNET_SWAP_ENABLED !== 'true') {
    return apiError('Circle mainnet swap quoting is disabled.', 'SWAP_DISABLED', 404)
  }

  try {
    const quota = await checkRateLimit(
      ['circle-swap', action, extractTrustedClientIp(req)].join(':'),
      action === 'rates' ? 40 : 90,
      60_000,
    )
    if (!quota.allowed) {
      return withNoStore(
        apiError('Too many swap requests. Try again shortly.', 'RATE_LIMITED', 429),
        quota.retryAfterSeconds ?? 60,
      )
    }
    const apiKey = process.env.CIRCLE_MAINNET_SWAP_API_KEY?.trim() || undefined

    if (action === 'status') {
      const txHash = input.get('txHash') || ''
      if (!SWAP_HASH.test(txHash)) return apiError('Invalid source transaction hash.', 'INVALID_HASH', 400)
      const tracking = { chainIn: chain, chainOut: destination, txHash, apiKey }
      const status = input.get('wait') === '1'
        ? await circleSwapKit.waitForSwap({ ...tracking, timeoutMs: 8_000 })
        : await circleSwapKit.getSwapStatus(tracking)
      return apiSuccess({ status })
    }

    if (action === 'rates') {
      const tokens = input.getAll('token')
      if (tokens.length !== 1 || !circleSwapTokenAllowed(chain, tokens[0])) {
        return apiError('Unsupported swap token.', 'INVALID_TOKEN', 400)
      }
      const rates = await circleSwapKit.getTokenRates({
        chain,
        tokens: tokens as SwapParams['tokenIn'][],
        apiKey,
      })
      return apiSuccess({ rates })
    }

    const from = input.get('from') || ''
    const recipient = input.get('recipient') || ''
    const tokenIn = input.get('tokenIn') || ''
    const tokenOut = input.get('tokenOut') || ''
    const amount = input.get('amount') || ''
    const stopLimit = input.get('stopLimit') || undefined
    const rawBps = input.get('slippageBps') || ''
    const slippageBps = Number(rawBps)
    const allowanceStrategy = input.get('allowanceStrategy')
    if (!swapAddress(from) || !swapAddress(recipient) ||
        !circleSwapTokenAllowed(chain, tokenIn) || !circleSwapTokenAllowed(destination, tokenOut) ||
        (chain === destination && tokenIn.toLowerCase() === tokenOut.toLowerCase()) ||
        !readAmount(amount) || (stopLimit !== undefined && !readAmount(stopLimit)) ||
        !/^\d+$/.test(rawBps) || slippageBps < 5 || slippageBps > 500 ||
        (allowanceStrategy !== 'approve' && allowanceStrategy !== 'permit')) {
      return apiError('Invalid swap quote parameters.', 'INVALID_QUOTE', 400)
    }

    let customFee: SwapConfig['customFee']
    try {
      customFee = readCustomFee(chain)
    } catch {
      return apiError('Swap fee configuration is unavailable.', 'FEE_CONFIGURATION', 503)
    }
    const adapter = await createCircleSwapAdapter(chain, from)
    const estimate = await circleSwapKit.estimateSwap(circleSwapParams({
      chain, destination, from, recipient, amount, slippageBps, stopLimit, allowanceStrategy,
      tokenIn: tokenIn as SwapParams['tokenIn'],
      tokenOut: tokenOut as SwapParams['tokenOut'],
    }, adapter, { apiKey, customFee }))
    return apiSuccess({ estimate, customFee })
  } catch (error) {
    const failure = error as { code?: unknown; status?: unknown; statusCode?: unknown }
    const code = String(failure?.code ?? '')
    if (code === '1003') return apiError('Circle found no executable route for this pair and amount.', 'NO_ROUTE', 422)
    if (code === '1009') return apiError('No Circle route meets your minimum received amount.', 'MINIMUM_NOT_MET', 422)
    if (code === '7001' || [failure?.code, failure?.status, failure?.statusCode].some((value) => String(value) === '429')) {
      return withNoStore(
        apiError('Circle swap request limit reached. Try again shortly.', 'RATE_LIMITED', 429),
        60,
      )
    }
    if (action === 'status' && input.get('wait') === '1' && failure && 'recoverability' in failure && failure.recoverability === 'RETRYABLE') {
      return apiSuccess({ status: { progress: { status: 'PENDING' } } })
    }
    console.warn('[circle-swap]', { action, chain, destination, code: /^\d{1,5}$/.test(code) ? code : 'unknown' })
    return apiError('Circle swap service is temporarily unavailable.', 'CIRCLE_UNAVAILABLE', 503)
  }
}
