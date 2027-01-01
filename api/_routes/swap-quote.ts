// api/swap-quote.ts
// Strictly read-only, non-custodial DEX aggregator quote proxy for Mainnet Swap (LI.FI).
// Never holds private keys or executes swaps server-side (preserves SEC-03 boundary on api/swap.ts).
// Returns live swap pricing + unsigned transactionRequest calldata for the user's browser wallet to sign.

import { apiError, apiSuccess } from '../_utils/apiResponse.js'
import { readLifiDurationSeconds, readLifiNativeGas, readLifiRouteFees } from '../_utils/lifiSwapQuoteDetails.js'
import { checkRateLimit } from '../_utils/rateLimiter.js'
import { extractTrustedClientIp } from '../_utils/trustedIp.js'
import { LIFI_SAME_CHAIN_ROUTERS } from '../../src/config/networks/mainnetSwapRoutes.js'
import { MAINNET_NETWORKS } from '../../src/config/networks/mainnetNetworks.js'
import { isMinimumWithinSlippage, verifySwapCalldata } from '../../src/services/swap/swapCalldataGuard.js'
import { zeroAddress, type Address, type Hex } from 'viem'

const LIFI_QUOTE_URL = 'https://li.quest/v1/quote'

/** Verified EVM Mainnet chain IDs supported by LI.FI same-chain DEX aggregation. */
export const ALLOWED_MAINNET_CHAIN_IDS = new Set(LIFI_SAME_CHAIN_ROUTERS.keys())

const EVM_ADDR_RE = /^0x[a-fA-F0-9]{40}$/
const UINT_RE = /^\d{1,78}$/
const DATA_RE = /^0x[0-9a-f]{8}(?:[0-9a-f]{2})*$/i
const VALUE_RE = /^(?:\d{1,78}|0x[0-9a-f]{1,64})$/i
const MAX_UINT256 = (1n << 256n) - 1n

const matchesAddress = (value: unknown, address: string) =>
  typeof value === 'string' && value.toLowerCase() === address.toLowerCase()

export async function GET(req: Request): Promise<Response> {
  try {
    const url = new URL(req.url)
    const rawChainId = url.searchParams.get('chainId') || ''
    const chainId = /^\d{1,10}$/.test(rawChainId) ? Number(rawChainId) : NaN
    const fromToken = (url.searchParams.get('fromToken') || '').trim()
    const toToken = (url.searchParams.get('toToken') || '').trim()
    const fromAmount = (url.searchParams.get('fromAmount') || '').trim()
    const fromAddress = (url.searchParams.get('fromAddress') || '').trim()
    const toAddress = (url.searchParams.get('toAddress') || fromAddress).trim()
    const slippageRaw = Number(url.searchParams.get('slippage') || '0.005')

    const router = LIFI_SAME_CHAIN_ROUTERS.get(chainId)
    if (!router) {
      return apiError(`Unsupported mainnet swap chainId: ${chainId}`, 'UNSUPPORTED_CHAIN', 400)
    }
    if (!EVM_ADDR_RE.test(fromToken) || !EVM_ADDR_RE.test(toToken)) {
      return apiError('Valid EVM token addresses are required.', 'INVALID_TOKENS', 400)
    }
    if (chainId === MAINNET_NETWORKS.Arc.chainId) {
      const arcTokens = Object.values(MAINNET_NETWORKS.Arc.tokens)
      if (![fromToken, toToken].every((token) => arcTokens.some((address) => matchesAddress(address, token)))) {
        return apiError('Unsupported Arc swap token.', 'INVALID_TOKENS', 400)
      }
    }
    if (fromToken.toLowerCase() === toToken.toLowerCase()) {
      return apiError('Input and output tokens must be different.', 'SAME_TOKEN', 400)
    }
    if (!UINT_RE.test(fromAmount) || BigInt(fromAmount) <= 0n || BigInt(fromAmount) > MAX_UINT256) {
      return apiError('fromAmount must be a positive base-unit integer.', 'INVALID_AMOUNT', 400)
    }
    if (!EVM_ADDR_RE.test(fromAddress) || !EVM_ADDR_RE.test(toAddress) || fromAddress === zeroAddress || toAddress === zeroAddress) {
      return apiError('Valid EVM wallet address is required for quote.', 'INVALID_ADDRESS', 400)
    }

    // Clamp slippage to safe bounds: 0.05% – 5.0%
    const slippage = Number.isFinite(slippageRaw)
      ? Math.min(Math.max(slippageRaw, 0.0005), 0.05)
      : 0.005

    const quota = await checkRateLimit(`mainnet-swap-quote:${extractTrustedClientIp(req)}`, 90, 60_000)
    if (!quota.allowed) {
      const response = apiError('Too many swap quotes. Try again shortly.', 'RATE_LIMITED', 429)
      response.headers.set('Retry-After', String(quota.retryAfterSeconds))
      return response
    }

    const upstreamParams = new URLSearchParams({
      fromChain: String(chainId),
      toChain: String(chainId),
      fromToken,
      toToken,
      fromAmount,
      fromAddress,
      toAddress,
      slippage: String(slippage),
      integrator: 'arcis-protocol',
    })

    const headers: Record<string, string> = { Accept: 'application/json' }
    const lifiApiKey = (process.env.LIFI_MAINNET_API_KEY || '').trim()
    if (lifiApiKey) {
      headers['x-lifi-api-key'] = lifiApiKey
    }

    const upstream = await fetch(`${LIFI_QUOTE_URL}?${upstreamParams.toString()}`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(12_000),
    })

    const bodyText = await upstream.text()
    let parsed: any = null
    try {
      parsed = JSON.parse(bodyText)
    } catch {
      parsed = null
    }

    if (upstream.status === 429) return apiError('LI.FI request limit reached. Try again shortly.', 'RATE_LIMITED', 429)
    if (upstream.status === 404) return apiError('LI.FI found no route for this pair and amount.', 'NO_ROUTE', 422)
    if (!upstream.ok || !parsed?.estimate || !parsed?.transactionRequest) {
      return apiError('LI.FI could not provide a swap quote.', 'QUOTE_UNAVAILABLE', 502)
    }

    const { action, estimate, transactionRequest: transaction } = parsed
    const nativeInput = fromToken === zeroAddress
    const value = String(transaction.value ?? '')
    const expected = estimate.toAmount
    const minimum = estimate.toAmountMin
    if (action?.fromChainId !== chainId || action.toChainId !== chainId ||
        !matchesAddress(action.fromToken?.address, fromToken) || !matchesAddress(action.toToken?.address, toToken) ||
        !matchesAddress(action.fromAddress, fromAddress) || !matchesAddress(action.toAddress, toAddress) ||
        action.fromAmount !== fromAmount || action.slippage !== slippage ||
        Number(transaction.chainId) !== chainId || !matchesAddress(transaction.from, fromAddress) ||
        !matchesAddress(transaction.to, router) || !matchesAddress(estimate.approvalAddress, router) ||
        typeof transaction.data !== 'string' || !DATA_RE.test(transaction.data) ||
        !VALUE_RE.test(value) || BigInt(value) !== (nativeInput ? BigInt(fromAmount) : 0n) ||
        typeof expected !== 'string' || typeof minimum !== 'string' || !UINT_RE.test(expected) || !UINT_RE.test(minimum) ||
        BigInt(minimum) <= 0n || BigInt(expected) < BigInt(minimum) || BigInt(expected) > MAX_UINT256 ||
        !isMinimumWithinSlippage(BigInt(expected), BigInt(minimum), slippage)) {
      return apiError('The LI.FI quote does not match the requested swap.', 'INVALID_PROVIDER_QUOTE', 502)
    }

    const calldataCheck = verifySwapCalldata({
      provider: 'lifi',
      data: transaction.data as Hex,
      tokenIn: fromToken as Address,
      tokenOut: toToken as Address,
      amountIn: BigInt(fromAmount),
      minAmountOut: BigInt(minimum),
      sender: fromAddress as Address,
      recipient: toAddress as Address,
    })
    if (calldataCheck.status === 'mismatch') {
      return apiError(calldataCheck.reason, 'INVALID_PROVIDER_QUOTE', 502)
    }
    if (calldataCheck.status !== 'verified') {
      return apiError('Unrecognized LI.FI calldata selector.', 'INVALID_PROVIDER_QUOTE', 502)
    }

    const gasUsd = Array.isArray(parsed.estimate.gasCosts)
      ? parsed.estimate.gasCosts.reduce(
          (sum: number, g: any) => sum + (Number.parseFloat(g?.amountUSD || '0') || 0),
          0
        )
      : 0
    const chainNetwork = Object.values(MAINNET_NETWORKS).find((network) => network.chainId === chainId)
    const nativeGas = chainNetwork
      ? readLifiNativeGas(parsed.estimate.gasCosts, chainNetwork.nativeCurrency.symbol)
      : null

    const estimatedDurationSec = readLifiDurationSeconds(parsed.estimate.executionDuration)
    const segments = Array.isArray(parsed.includedSteps)
      ? parsed.includedSteps.filter((step: any) => typeof step?.tool === 'string' && step.tool.toLowerCase() !== 'feecollection')
      : []
    const routeTools = segments.length
      ? segments.map((step: any) => String(step.tool).toLowerCase())
      : typeof parsed.tool === 'string' && parsed.tool.trim()
        ? [parsed.tool.trim().toLowerCase()]
        : []
    const routeSteps = segments.length
      ? segments.map((step: any) => String(step.toolDetails?.name || step.tool).slice(0, 60))
      : [String(parsed.toolDetails?.name || parsed.tool || 'DEX Router').slice(0, 60)]
    return apiSuccess({
      chainId,
      fromToken,
      toToken,
      fromAmount,
      sender: fromAddress,
      recipient: toAddress,
      expiresAt: Date.now() + 30_000,
      routeKey: JSON.stringify([parsed.tool, (Array.isArray(parsed.includedSteps) ? parsed.includedSteps : []).map((step: { tool?: string }) => step?.tool)]),
      routeTools,
      routeSteps,
      toAmount: expected,
      toAmountMin: minimum,
      approvalAddress: router,
      toolName: String(parsed.toolDetails?.name || parsed.tool || 'DEX Router'),
      toolLogoUrl: parsed.toolDetails?.logoURI ? String(parsed.toolDetails.logoURI) : undefined,
      executionDurationSec: estimatedDurationSec ?? 15,
      estimatedDurationSec,
      appliedSlippage: slippage,
      routeFees: readLifiRouteFees(parsed.estimate.feeCosts),
      gasCostUsd: gasUsd,
      ...(nativeGas ? { gasLabel: nativeGas.label } : {}),
      fromAmountUsd: Number.parseFloat(parsed.estimate.fromAmountUSD || '0') || 0,
      toAmountUsd: Number.parseFloat(parsed.estimate.toAmountUSD || '0') || 0,
      transactionRequest: {
        to: router,
        data: transaction.data,
        value,
        ...(VALUE_RE.test(String(transaction.gasLimit)) ? { gasLimit: String(transaction.gasLimit) } : {}),
      },
    }, 200, { 'Cache-Control': 'no-store' })
  } catch (err) {
    return apiError(
      err instanceof Error && err.name === 'TimeoutError' ? 'LI.FI quote timed out. Try again shortly.' : 'Failed to fetch mainnet swap quote.',
      'SWAP_QUOTE_ERROR',
      502
    )
  }
}
