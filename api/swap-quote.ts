// api/swap-quote.ts
// Strictly read-only, non-custodial DEX aggregator quote proxy for Mainnet Swap (LI.FI).
// Never holds private keys or executes swaps server-side (preserves SEC-03 boundary on api/swap.ts).
// Returns live swap pricing + unsigned transactionRequest calldata for the user's browser wallet to sign.

import { apiError, apiSuccess } from './_utils/apiResponse.js'

const LIFI_QUOTE_URL = 'https://li.quest/v1/quote'

/** Verified EVM Mainnet chain IDs supported by LI.FI same-chain DEX aggregation. */
const ALLOWED_MAINNET_CHAIN_IDS = new Set([
  1,      // Ethereum
  8453,   // Base
  42161,  // Arbitrum One
  10,     // OP Mainnet
  137,    // Polygon PoS
  43114,  // Avalanche C-Chain
  146,    // Sonic
  130,    // Unichain
  480,    // World Chain
  59144,  // Linea
  57073,  // Ink
  1329,   // Sei
  25,     // Cronos
])

const EVM_ADDR_RE = /^0x[a-fA-F0-9]{40}$/
const UINT_RE = /^\d+$/

export async function GET(req: Request): Promise<Response> {
  try {
    const url = new URL(req.url)
    const chainId = Number.parseInt(url.searchParams.get('chainId') || '', 10)
    const fromToken = (url.searchParams.get('fromToken') || '').trim()
    const toToken = (url.searchParams.get('toToken') || '').trim()
    const fromAmount = (url.searchParams.get('fromAmount') || '').trim()
    const fromAddress = (url.searchParams.get('fromAddress') || '').trim()
    const toAddress = (url.searchParams.get('toAddress') || fromAddress).trim()
    const slippageRaw = Number.parseFloat(url.searchParams.get('slippage') || '0.005')

    if (!ALLOWED_MAINNET_CHAIN_IDS.has(chainId)) {
      return apiError(`Unsupported mainnet swap chainId: ${chainId}`, 'UNSUPPORTED_CHAIN', 400)
    }
    if (!EVM_ADDR_RE.test(fromToken) || !EVM_ADDR_RE.test(toToken)) {
      return apiError('Valid EVM token addresses are required.', 'INVALID_TOKENS', 400)
    }
    if (fromToken.toLowerCase() === toToken.toLowerCase()) {
      return apiError('Input and output tokens must be different.', 'SAME_TOKEN', 400)
    }
    if (!UINT_RE.test(fromAmount) || BigInt(fromAmount) <= 0n) {
      return apiError('fromAmount must be a positive base-unit integer.', 'INVALID_AMOUNT', 400)
    }
    if (!EVM_ADDR_RE.test(fromAddress) || !EVM_ADDR_RE.test(toAddress)) {
      return apiError('Valid EVM wallet address is required for quote.', 'INVALID_ADDRESS', 400)
    }

    // Clamp slippage to safe bounds: 0.05% – 5.0%
    const slippage = Number.isFinite(slippageRaw)
      ? Math.min(Math.max(slippageRaw, 0.0005), 0.05)
      : 0.005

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
    const lifiApiKey = (process.env.LIFI_API_KEY || '').trim()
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

    if (!upstream.ok || !parsed?.estimate || !parsed?.transactionRequest) {
      const msg = parsed?.message || parsed?.errors?.[0]?.message || `Swap quote unavailable (${upstream.status}).`
      return apiError(msg, 'QUOTE_UNAVAILABLE', upstream.status >= 400 && upstream.status < 500 ? 400 : 502)
    }

    const gasUsd = Array.isArray(parsed.estimate.gasCosts)
      ? parsed.estimate.gasCosts.reduce(
          (sum: number, g: any) => sum + (Number.parseFloat(g?.amountUSD || '0') || 0),
          0
        )
      : 0

    return apiSuccess({
      chainId,
      fromToken,
      toToken,
      fromAmount,
      toAmount: String(parsed.estimate.toAmount || '0'),
      toAmountMin: String(parsed.estimate.toAmountMin || '0'),
      approvalAddress: String(parsed.estimate.approvalAddress || parsed.transactionRequest.to || ''),
      toolName: String(parsed.toolDetails?.name || parsed.tool || 'DEX Router'),
      toolLogoUrl: parsed.toolDetails?.logoURI ? String(parsed.toolDetails.logoURI) : undefined,
      executionDurationSec: Number(parsed.estimate.executionDuration || 15),
      gasCostUsd: gasUsd,
      fromAmountUsd: Number.parseFloat(parsed.estimate.fromAmountUSD || '0') || 0,
      toAmountUsd: Number.parseFloat(parsed.estimate.toAmountUSD || '0') || 0,
      transactionRequest: {
        to: String(parsed.transactionRequest.to),
        data: String(parsed.transactionRequest.data),
        value: String(parsed.transactionRequest.value || '0x0'),
        ...(parsed.transactionRequest.gasLimit ? { gasLimit: String(parsed.transactionRequest.gasLimit) } : {}),
      },
    })
  } catch (err: any) {
    return apiError(
      err?.message || 'Failed to fetch mainnet swap quote.',
      'SWAP_QUOTE_ERROR',
      502
    )
  }
}
