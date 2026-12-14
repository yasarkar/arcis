import { parseUnits } from 'viem'
import { MAINNET_SWAP_CHAIN_KEYS, type MainnetSwapQuote } from '../mainnetSwapService'
import type { CircleQuote, SwapQuote } from './circleSwapClient'
import { ARC_BASE_SWAP_SOURCES, ARC_SWAP_SOURCES, ARC_SWAP_SOURCE_LABEL, type ArcSwapSource, type ExternalQuoteDetails } from './arcSwapContract'
export * from './arcSwapContract'

export interface ExternalSwapQuote extends Omit<MainnetSwapQuote, 'transactionRequest'> {
  external: ExternalQuoteDetails
}

export type ComparableSwapQuote = CircleQuote | ExternalSwapQuote
export type SwapTabQuote = SwapQuote | ExternalSwapQuote

export function mainnetRouteSources(input: {
  chain: string; destination: string; circleRoute: boolean; compare: boolean; compareArcBase: boolean; circleWallet: boolean
}): readonly ArcSwapSource[] {
  const { chain, destination, circleRoute, compare, compareArcBase, circleWallet } = input
  const circle: ArcSwapSource[] = circleRoute ? ['circle'] : []
  if (circleWallet) return circle
  if (chain !== destination) return compareArcBase ? ARC_BASE_SWAP_SOURCES.filter((source) => source !== 'circle' || circleRoute) : circle
  const routes = [...circle]
  if (MAINNET_SWAP_CHAIN_KEYS.some((key) => key === chain)) routes.push('lifi')
  if (chain === 'Arc' && compare) routes.push(...ARC_SWAP_SOURCES.filter((source) => source !== 'circle'))
  return routes
}

export function comparisonSource(quote: SwapTabQuote): ArcSwapSource {
  return 'external' in quote ? quote.external.request.source : 'request' in quote ? 'circle' : 'lifi'
}

export function quoteExpiresAt(quote: SwapTabQuote): number | undefined {
  return 'external' in quote ? quote.external.expiresAt : quote.expiresAt
}

export function swapRouterName(name?: string): string {
  const label = name?.trim()
  switch (label?.toLowerCase()) {
    case 'lifi':
    case 'li.fi':
      return 'LI.FI'
    case 'circle':
      return 'Circle'
    case 'kyberswap':
      return 'KyberSwap'
    case 'uniswap':
      return 'Uniswap'
    case 'de1':
      return 'De¹'
    default:
      return label || 'Swap router'
  }
}

export function comparisonRouterName(quote: SwapTabQuote): string {
  if ('external' in quote) return ARC_SWAP_SOURCE_LABEL[quote.external.request.source]
  if (!('request' in quote)) return ARC_SWAP_SOURCE_LABEL.lifi
  const route = quote.estimate.route
  return swapRouterName(route?.provider || (route?.steps.length === 1 ? route.steps[0].toolName : undefined))
}

function formatDecimalForGas(value: number): string | null {
  if (!Number.isFinite(value) || value < 0) return null
  return value.toFixed(12).replace(/\.?0+$/, '') || '0'
}

function normalizeDecimalForUnits(raw: string, decimals: number): string | null {
  if (!/^\d+(?:\.\d+)?$/.test(raw)) return null
  const dot = raw.indexOf('.')
  if (dot === -1 || raw.length - dot - 1 <= decimals) return raw
  return raw.slice(0, dot + 1 + decimals)
}

function parseNativeLabelUsd(label: string | undefined, nativeGasUsd?: number): string | null {
  if (!label || nativeGasUsd === undefined || !Number.isFinite(nativeGasUsd) || nativeGasUsd <= 0) return null
  const [amount] = label.trim().split(/\s+/)
  if (!amount || !/^\d+(?:\.\d+)?$/.test(amount)) return null
  return formatDecimalForGas(Number(amount) * nativeGasUsd)
}

export function comparisonGas(quote: SwapTabQuote, nativeGasUsd?: number): string | null {
  if ('external' in quote) {
    return quote.external.gasUsdc ?? parseNativeLabelUsd(quote.external.gasLabel, nativeGasUsd)
  }
  if (!('request' in quote)) {
    return quote.gasCostUsd > 0 ? formatDecimalForGas(quote.gasCostUsd) : null
  }
  const fee = quote.estimate.fees?.find(({ type }) => type === 'gas')
  if (!fee?.amount || !/^\d+(?:\.\d+)?$/.test(fee.amount)) return null
  const token = fee.token.toUpperCase()
  if (token === 'USDC' || token === 'USD') return fee.amount
  if (nativeGasUsd !== undefined && Number.isFinite(nativeGasUsd) && nativeGasUsd > 0) {
    return formatDecimalForGas(Number(fee.amount) * nativeGasUsd)
  }
  return null
}

export function hasAdditionalRouteFees(quote: SwapTabQuote): boolean {
  if ('external' in quote) return Boolean(quote.external.fees?.some((fee) => fee.included === false))
  if ('request' in quote) return false
  return Boolean(quote.routeFees?.some((fee) => fee.included === false))
}

function extractLifiTools(lifi: ExternalSwapQuote | MainnetSwapQuote): string[] {
  if ('external' in lifi) return lifi.external.tools ?? []
  if (lifi.routeTools?.length) return lifi.routeTools.map((tool) => tool.toLowerCase()).filter((tool) => tool !== 'feecollection')
  if (lifi.routeKey) {
    try {
      const parsed = JSON.parse(lifi.routeKey)
      if (Array.isArray(parsed)) {
        const [tool, included] = parsed
        const steps = Array.isArray(included)
          ? included.filter((item): item is string => typeof item === 'string' && item.toLowerCase() !== 'feecollection')
            .map((item) => item.toLowerCase())
          : []
        if (steps.length > 0) return steps
        if (typeof tool === 'string' && tool.trim()) return [tool.trim().toLowerCase()]
      }
    } catch {
      // Non-JSON routeKey falls back to empty tool list.
    }
  }
  return []
}

export function isDuplicateLifiRoute(circle: CircleQuote, lifi: ExternalSwapQuote | MainnetSwapQuote) {
  const circleTools = circle.estimate.route?.steps.map(({ tool }) => tool.toLowerCase()).filter((tool) => tool !== 'feecollection')
  const lifiTools = extractLifiTools(lifi)
  return circle.estimate.route?.provider?.toLowerCase() === 'lifi' && Boolean(circleTools?.length) &&
    circleTools?.join('|') === lifiTools.join('|')
}

export function pickPreferredDuplicateLifi(
  circle: CircleQuote,
  lifi: ExternalSwapQuote | MainnetSwapQuote,
  selected: ArcSwapSource | null,
  outputUsd?: number,
  nativeGasUsd?: number,
): 'circle' | 'lifi' {
  if (selected === 'circle' || selected === 'lifi') return selected
  // Place direct LI.FI first so stable sort prefers it on equal net output (live on-chain gas, no wrapper hop).
  const ranked = orderSwapQuotes([lifi, circle], outputUsd, nativeGasUsd)
  return comparisonSource(ranked.quotes[0]) === 'circle' ? 'circle' : 'lifi'
}

export function orderSwapQuotes(quotes: readonly SwapTabQuote[], outputUsd?: number, nativeGasUsd?: number) {
  const price = outputUsd && Number.isFinite(outputUsd) && outputUsd > 0 ? outputUsd.toFixed(12) : ''
  const canPriceOutput = /^\d+\.\d{12}$/.test(price) && /[1-9]/.test(price)
  const normalizedGas = new Map<SwapTabQuote, string>()
  const useNet = canPriceOutput && quotes.length > 0 &&
    quotes.every((quote) => {
      const gas = comparisonGas(quote, nativeGasUsd)
      const normalized = gas !== null ? normalizeDecimalForUnits(gas, 12) : null
      if (normalized === null) return false
      normalizedGas.set(quote, normalized)
      return quote.toToken.decimals === quotes[0].toToken.decimals &&
        quote.toToken.address.toLowerCase() === quotes[0].toToken.address.toLowerCase() &&
        !hasAdditionalRouteFees(quote)
    })
  const outputPrice = useNet ? parseUnits(price, 12) : 0n
  const net = (quote: SwapTabQuote) => BigInt(quote.toAmount) * outputPrice -
    parseUnits(normalizedGas.get(quote)!, 12) * 10n ** BigInt(quote.toToken.decimals)
  return {
    useNet,
    quotes: [...quotes].sort((a, b) => {
      if (useNet) {
        const difference = net(b) - net(a)
        if (difference !== 0n) return difference > 0n ? 1 : -1
      }
      const difference = BigInt(b.toAmount) - BigInt(a.toAmount)
      return difference > 0n ? 1 : difference < 0n ? -1 : 0
    }),
  }
}

export function externalQuoteStillApproved(approved: ExternalSwapQuote, fresh: ExternalSwapQuote) {
  const previous = approved.external
  const next = fresh.external
  return next.expiresAt > Date.now() && previous.routeKey === next.routeKey &&
    previous.request.source === next.request.source &&
    previous.request.chain === next.request.chain && previous.request.destination === next.request.destination &&
    previous.request.sender === next.request.sender && previous.request.recipient === next.request.recipient &&
    previous.request.tokenIn === next.request.tokenIn && previous.request.tokenOut === next.request.tokenOut &&
    previous.request.amount === next.request.amount && previous.request.slippageBps === next.request.slippageBps &&
    BigInt(next.minimum) >= BigInt(previous.minimum) &&
    (previous.gasUsdc === next.gasUsdc || (previous.gasUsdc !== null && next.gasUsdc !== null &&
      Number(Number(next.gasUsdc).toPrecision(3)) <= Number(Number(previous.gasUsdc).toPrecision(3)))) &&
    (previous.gasLabel === next.gasLabel || (previous.gasUsdc !== null && next.gasUsdc !== null))
}

export function lifiQuoteStillApproved(approved: MainnetSwapQuote, fresh: MainnetSwapQuote) {
  return (fresh.expiresAt ?? 0) > Date.now() && fresh.chainId === approved.chainId &&
    fresh.sender?.toLowerCase() === approved.sender?.toLowerCase() &&
    fresh.recipient?.toLowerCase() === approved.recipient?.toLowerCase() &&
    fresh.fromToken.address.toLowerCase() === approved.fromToken.address.toLowerCase() &&
    fresh.toToken.address.toLowerCase() === approved.toToken.address.toLowerCase() &&
    fresh.fromAmountBaseUnits === approved.fromAmountBaseUnits && fresh.appliedSlippage === approved.appliedSlippage &&
    fresh.routeKey === approved.routeKey && fresh.toolName === approved.toolName &&
    fresh.approvalAddress.toLowerCase() === approved.approvalAddress.toLowerCase() &&
    fresh.transactionRequest.to.toLowerCase() === approved.transactionRequest.to.toLowerCase() &&
    BigInt(fresh.transactionRequest.value) === BigInt(approved.transactionRequest.value) &&
    BigInt(fresh.toAmountMin) >= BigInt(approved.toAmountMin) &&
    (fresh.gasCostUsd > 0) === (approved.gasCostUsd > 0) &&
    Number(fresh.gasCostUsd.toPrecision(3)) <= Number(approved.gasCostUsd.toPrecision(3)) &&
    JSON.stringify(fresh.routeFees) === JSON.stringify(approved.routeFees)
}
