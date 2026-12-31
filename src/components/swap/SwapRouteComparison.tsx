import { useId, useState } from 'react'
import { ChevronDown, ChevronUp, CircleAlert, Clock, RefreshCw, Route } from 'lucide-react'
import { formatUnits } from 'viem'
import { RouterIcon } from '../common/RouterIcon'
import { FintechCard } from '../fintech/FintechCard'
import { formatDynamicAmount } from '../../utils/formatNumber'
import { getSwapBalanceUsd } from '../../utils/swapAmountUtils'
import { formatTokenAmountDisplay } from '../../utils/tokenAmountDisplay'
import {
  ARC_SWAP_SOURCE_LABEL, comparisonGas, comparisonRouterName, comparisonSource, orderSwapQuotes, swapRouterName,
  type ArcSwapSource, type SwapRouteFee, type SwapTabQuote,
} from '../../services/swap/arcSwapComparison'
import type { SwapFunding } from '../../services/swap/swapFunding'

export type RouteOffer =
  | { status: 'loading' }
  | { status: 'unavailable'; reason: string }
  | { status: 'ready'; quote: SwapTabQuote }

export type RouteOffers = Partial<Record<ArcSwapSource, RouteOffer>>

const usdFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const priceImpactFormatter = new Intl.NumberFormat('en-US', {
  style: 'percent', signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2,
})
const slippageFormatter = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 12 })

const circleRouteFeeNames = {
  developer: 'Developer fee',
  provider: 'Provider fee',
  swap: 'Swap fee',
}

const speedTierLabels = {
  standard: 'Standard',
  fast: 'Fast',
  turbo: 'Turbo',
} as const

function formatNativeFeeAmount(amount: bigint, decimals: number, symbol: string, nativeGasUsd?: number): string {
  const num = Number(formatUnits(amount, decimals))
  if (!Number.isFinite(num) || num <= 0) return `0 ${symbol}`
  const amountText = num < 0.000001 ? '< 0.000001' : num.toPrecision(3)
  const usdValue = !/^USD[C]?$/i.test(symbol) && nativeGasUsd !== undefined && Number.isFinite(nativeGasUsd) && nativeGasUsd > 0
    ? num * nativeGasUsd
    : undefined
  const usdSuffix = usdValue !== undefined && usdValue > 0
    ? (usdValue < 0.01 ? ' (< $0.01)' : ` (${usdFormatter.format(usdValue)})`)
    : ''
  return `${amountText} ${symbol}${usdSuffix}`
}

function SwapRouteCard({ quote, groupName, selected, isBestOffer = false, onSelect, inputUsd, outputUsd, nativeGasUsd, funding, isLoadingFunding }: {
  quote: SwapTabQuote
  groupName: string
  selected: boolean
  isBestOffer?: boolean
  onSelect: (quote: SwapTabQuote) => void
  inputUsd?: number
  outputUsd?: number
  nativeGasUsd?: number
  funding?: SwapFunding
  isLoadingFunding?: boolean
  surface?: 'light' | 'dark'
}) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const [feeDetailsOpen, setFeeDetailsOpen] = useState(false)
  const routerName = comparisonRouterName(quote)
  const outputAmount = Number(quote.toAmountFormatted)
  const rate = outputAmount / Number(quote.fromAmount)
  const sharedInputUsd = getSwapBalanceUsd(quote.fromAmount, inputUsd)
  const sharedOutputUsd = getSwapBalanceUsd(quote.toAmountFormatted, outputUsd)
  const quotedInputUsd = Number.isFinite(quote.fromAmountUsd) && quote.fromAmountUsd > 0 ? quote.fromAmountUsd : undefined
  const quotedOutputUsd = Number.isFinite(quote.toAmountUsd) && quote.toAmountUsd > 0 ? quote.toAmountUsd : undefined
  const estimatedUsd = sharedOutputUsd ?? quotedOutputUsd
  // Keep both sides on the same pricing basis so oracle differences never masquerade as price impact.
  const impactRatio = sharedInputUsd !== undefined && sharedInputUsd > 0 && sharedOutputUsd !== undefined
    ? (sharedOutputUsd - sharedInputUsd) / sharedInputUsd
    : quotedInputUsd !== undefined && quotedInputUsd > 0 && quotedOutputUsd !== undefined
      ? (quotedOutputUsd - quotedInputUsd) / quotedInputUsd
      : undefined
  const priceImpact = impactRatio !== undefined && Number.isFinite(impactRatio)
    ? priceImpactFormatter.format(impactRatio) : undefined
  const impactToneClass = impactRatio !== undefined && impactRatio <= -0.05
    ? 'text-[var(--v2-danger)] font-medium'
    : impactRatio !== undefined && impactRatio <= -0.02
      ? 'text-[var(--v2-testnet)] font-medium'
      : ''
  const numClass = 'v2-tabular'
  const labelClass = 'text-[var(--v2-ink-muted)]'
  const dividerClass = 'border-[var(--v2-border)]'
  const valueClass = 'text-[var(--v2-ink)]'
  const amountOptions = {
    decimals: quote.toToken.decimals,
    unitPriceUsd: estimatedUsd === undefined ? undefined : estimatedUsd / outputAmount,
    useGrouping: true,
  }
  const received = formatTokenAmountDisplay(quote.toAmountFormatted, amountOptions)
  const minimum = formatTokenAmountDisplay(quote.toAmountMinFormatted, amountOptions)
  const slippage = 'external' in quote ? quote.external.request.slippageBps / 10_000
    : 'request' in quote ? quote.request.slippageBps / 10_000 : quote.appliedSlippage
  const routeFees: SwapRouteFee[] = 'external' in quote ? quote.external.fees ?? []
    : 'estimate' in quote ? (quote.estimate.fees ?? []).flatMap(({ type, amount, token }) =>
      type === 'gas' ? [] : [{
        name: circleRouteFeeNames[type],
        amount: amount != null && /^\d+(?:\.\d+)?$/.test(amount) && token.trim() ? `${amount} ${token}` : 'Unavailable',
      }]) : quote.routeFees ?? []
  const gasUsd = comparisonGas(quote, nativeGasUsd)
  const circleGas = 'estimate' in quote ? quote.estimate.fees?.find((fee) => fee.type === 'gas') : undefined
  const isNonUsdCircleGas = Boolean('request' in quote && circleGas && !/^USD[C]?$/i.test(circleGas.token.trim()))
  const rawGasLabel = ('external' in quote ? quote.external.gasLabel : undefined) ||
    (gasUsd !== null && !isNonUsdCircleGas
      ? `${Number(gasUsd).toPrecision(3)} ${'external' in quote || 'request' in quote ? 'USDC' : 'USD'}`
      : circleGas?.amount != null ? `${circleGas.amount} ${circleGas.token}` : undefined)
  const gasUsdNum = rawGasLabel && gasUsd !== null && !/\bUSD[C]?\b/i.test(rawGasLabel) ? Number(gasUsd) : NaN
  const gasUsdSuffix = Number.isFinite(gasUsdNum) && gasUsdNum > 0
    ? (gasUsdNum < 0.01 ? ' (< $0.01)' : ` (${usdFormatter.format(gasUsdNum)})`)
    : ''
  const gasLabel = rawGasLabel ? `${rawGasLabel}${gasUsdSuffix}` : undefined
  const steps = 'external' in quote
    ? quote.external.steps.map((name) => ({ name: swapRouterName(name), kind: undefined }))
    : 'estimate' in quote
      ? (quote.estimate.route?.steps ?? []).map(({ toolName, type }) => ({
        name: swapRouterName(toolName),
        kind: type === 'swap' ? 'Swap' : type === 'bridge' ? 'Bridge' : undefined,
      }))
      : (quote.routeSteps?.length ? quote.routeSteps.map((name) => swapRouterName(name)) : [swapRouterName(quote.toolName)])
        .filter((name) => name !== routerName && name !== 'DEX Router' && name !== 'Swap router')
        .map((name) => ({ name, kind: undefined }))

  return (
    <div data-selected={selected} className="swap-route-option relative min-w-0 rounded-2xl px-3.5 pt-3.5 transition-colors motion-reduce:transition-none">
      <input id={id} type="radio" name={groupName} checked={selected} aria-labelledby={`${id}-offer`}
        aria-describedby={`${id}-rate`} onChange={() => onSelect(quote)} className="sr-only" />
      <label htmlFor={id} id={`${id}-offer`} className="flex min-w-0 cursor-pointer items-start justify-between gap-3 pb-3 group-disabled:cursor-default">
        <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[var(--v2-ink)]">
          <RouterIcon name={routerName} surface="light" />
          <span className="flex min-w-0 flex-nowrap items-center gap-1.5">
            <span className="min-w-0 [overflow-wrap:anywhere]">{routerName}</span>
            {isBestOffer && (
              <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-[var(--v2-mainnet)]/25 bg-[var(--v2-mainnet-soft)] px-2 py-0.5 text-[11px] font-semibold leading-none text-[var(--v2-mainnet-text)]">
                Best Offer
              </span>
            )}
          </span>
        </span>
        <span className={`block min-w-0 shrink-0 max-w-[54%] text-right ${numClass} [overflow-wrap:anywhere]`}>
          <span title={received.exact} className={`block font-semibold ${valueClass}`}>
            {received.text} <span className={`text-xs ${labelClass}`}>{quote.toToken.symbol}</span>
          </span>
          <span className="mt-0.5 block text-xs text-[var(--v2-ink-muted)]">
            {estimatedUsd === undefined ? 'USD estimate unavailable' :
              estimatedUsd > 0 && estimatedUsd < 0.01 ? '< $0.01 USD' : `≈ ${usdFormatter.format(estimatedUsd)} USD`}
            {priceImpact !== undefined && (
              <>
                {' '}
                <span className={`inline-block whitespace-nowrap ${impactToneClass}`.trim()} title="Price Impact">
                  <span className="sr-only">Price Impact </span>({priceImpact})
                </span>
              </>
            )}
          </span>
        </span>
      </label>
      <div className={`flex min-w-0 items-center justify-between gap-2 border-t ${dividerClass}`}>
        <label htmlFor={id} id={`${id}-rate`} className={`min-w-0 flex-1 cursor-pointer py-2 text-xs ${labelClass} group-disabled:cursor-default [overflow-wrap:anywhere]`}>
          <span className="sr-only">Rate </span>
          <span className={numClass}>
            {Number.isFinite(rate) && rate > 0
              ? `1 ${quote.fromToken.symbol} ≈ ${formatDynamicAmount(rate)} ${quote.toToken.symbol}`
              : 'Unavailable'}
          </span>
        </label>
        <button type="button" aria-expanded={expanded} aria-controls={`${id}-details`}
          aria-label={`${expanded ? 'Hide' : 'Show'} details for ${routerName}`}
          onClick={() => setExpanded((open) => !open)}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg enabled:cursor-pointer text-[var(--v2-ink-muted)] enabled:hover:bg-[var(--v2-surface-subtle)] enabled:hover:text-[var(--v2-ink)] v2-focus-ring"
        >
          {expanded ? <ChevronUp aria-hidden="true" className="size-4" /> : <ChevronDown aria-hidden="true" className="size-4" />}
        </button>
      </div>
      <div id={`${id}-details`} hidden={!expanded} className={`border-t ${dividerClass} py-2.5 text-xs`}>
        <dl className="grid gap-2">
          <div className="flex flex-wrap justify-between gap-x-2">
            <dt className={labelClass}>Max. slippage</dt>
            <dd className={`ml-auto text-right ${numClass} ${valueClass}`}>
              {slippage !== undefined && Number.isFinite(slippage) && slippage >= 0 ? slippageFormatter.format(slippage) : 'Unavailable'}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-2">
            <dt className={labelClass}>Minimum received</dt>
            <dd title={minimum.exact} className={`ml-auto text-right ${numClass} ${valueClass} [overflow-wrap:anywhere]`}>{minimum.text} {quote.toToken.symbol}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-2">
            <dt className={labelClass}>Estimated gas</dt>
            <dd className={`ml-auto text-right ${numClass} ${valueClass} [overflow-wrap:anywhere]`}>{gasLabel ? `≈ ${gasLabel}` : 'Unavailable'}</dd>
          </div>
          {selected && isLoadingFunding && !funding?.breakdown && (
            <div className="flex flex-wrap justify-between gap-x-2">
              <dt className={labelClass}>Max. network fee</dt>
              <dd className="ml-auto text-right text-[var(--v2-ink-muted)]">Estimating…</dd>
            </div>
          )}
          {selected && funding?.breakdown && (
            <div>
              <button
                type="button"
                aria-expanded={feeDetailsOpen}
                aria-controls={`${id}-fee-breakdown`}
                onClick={() => setFeeDetailsOpen((open) => !open)}
                className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-x-2 text-left focus-visible:rounded-md v2-focus-ring"
              >
                <span className={labelClass}>
                  Max. network fee
                </span>
                <span className={`ml-auto flex items-center gap-1 text-right ${numClass} ${valueClass} [overflow-wrap:anywhere]`}>
                  <span>{formatNativeFeeAmount(funding.reserve, funding.nativeDecimals, funding.nativeSymbol, nativeGasUsd)}</span>
                  {feeDetailsOpen
                    ? <ChevronUp aria-hidden="true" className={`size-3.5 shrink-0 ${labelClass}`} />
                    : <ChevronDown aria-hidden="true" className={`size-3.5 shrink-0 ${labelClass}`} />}
                </span>
              </button>
              <dl id={`${id}-fee-breakdown`} hidden={!feeDetailsOpen} className="mt-2 grid gap-2 border-y border-[var(--v2-border)] py-2">
                <div className="flex flex-wrap justify-between gap-x-2">
                  <dt className={labelClass}>
                    Swap gas ({speedTierLabels[funding.breakdown.speedTier]} · {funding.breakdown.source === 'onchain' ? 'live' : 'quote'})
                  </dt>
                  <dd className={`ml-auto text-right ${numClass} ${valueClass} [overflow-wrap:anywhere]`}>
                    {formatNativeFeeAmount(funding.breakdown.swapExecutionGas, funding.nativeDecimals, funding.nativeSymbol, nativeGasUsd)}
                  </dd>
                </div>
                {funding.breakdown.approvalGas > 0n && (
                  <div className="flex flex-wrap justify-between gap-x-2">
                    <dt className={labelClass}>Approval gas (ERC-20)</dt>
                    <dd className={`ml-auto text-right ${numClass} ${valueClass} [overflow-wrap:anywhere]`}>
                      {formatNativeFeeAmount(funding.breakdown.approvalGas, funding.nativeDecimals, funding.nativeSymbol, nativeGasUsd)}
                    </dd>
                  </div>
                )}
                {funding.breakdown.l1DataFee > 0n && (
                  <div className="flex flex-wrap justify-between gap-x-2">
                    <dt className={labelClass}>L1 data fee (OP Stack)</dt>
                    <dd className={`ml-auto text-right ${numClass} ${valueClass} [overflow-wrap:anywhere]`}>
                      {formatNativeFeeAmount(funding.breakdown.l1DataFee, funding.nativeDecimals, funding.nativeSymbol, nativeGasUsd)}
                    </dd>
                  </div>
                )}
                {funding.breakdown.operatorFee > 0n && (
                  <div className="flex flex-wrap justify-between gap-x-2">
                    <dt className={labelClass}>Operator fee (OP Stack)</dt>
                    <dd className={`ml-auto text-right ${numClass} ${valueClass} [overflow-wrap:anywhere]`}>
                      {formatNativeFeeAmount(funding.breakdown.operatorFee, funding.nativeDecimals, funding.nativeSymbol, nativeGasUsd)}
                    </dd>
                  </div>
                )}
                {funding.breakdown.attachedNativeFee > 0n && (
                  <div className="flex flex-wrap justify-between gap-x-2">
                    <dt className={labelClass}>Attached relayer fee</dt>
                    <dd className={`ml-auto text-right ${numClass} ${valueClass} [overflow-wrap:anywhere]`}>
                      {formatNativeFeeAmount(funding.breakdown.attachedNativeFee, funding.nativeDecimals, funding.nativeSymbol, nativeGasUsd)}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          )}
          <div className="flex flex-wrap justify-between gap-x-2">
            <dt className={labelClass}>Route fees</dt>
            <dd className={`ml-auto min-w-0 text-right ${numClass} ${valueClass} [overflow-wrap:anywhere]`}>
              {routeFees.length === 0 ? 'Unavailable' : (
                <ul className="grid gap-1">
                  {routeFees.map((fee, index) => (
                    <li key={`${fee.name}-${index}`}>
                      {fee.name} · {fee.amount}
                      {fee.included === true && ' (included)'}
                      {fee.included === false && ' (additional)'}
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
          {steps.length > 0 && (
            <div className="flex flex-wrap justify-between gap-x-2 gap-y-1">
              <dt className={labelClass}>Route steps</dt>
              <dd className="ml-auto min-w-0">
                <ol className={`flex flex-wrap justify-end gap-x-1.5 gap-y-1 ${valueClass}`}>
                  {steps.map(({ name, kind }, index) => (
                    <li key={`${name}-${index}`} className="flex min-w-0 items-center gap-1.5">
                      {index > 0 && <span aria-hidden="true" className={labelClass}>→</span>}
                      <RouterIcon name={name} compact surface="light" />
                      <span className="[overflow-wrap:anywhere]">
                        {name}
                        {kind && <span className="ml-1 text-[var(--v2-ink-muted)]">({kind})</span>}
                      </span>
                    </li>
                  ))}
                </ol>
              </dd>
            </div>
          )}
        </dl>
      </div>
    </div>
  )
}

export function SwapRouteComparison({
  offers, selected, onSelect, inputUsd, outputUsd, nativeGasUsd, selectedFunding, isLoadingFunding = false,
  quoteSecondsLeft, isExpired = false, isRefreshing = false, onRefresh, disabled, isInline = false,
}: {
  offers: RouteOffers
  selected: ArcSwapSource | null
  onSelect: (quote: SwapTabQuote) => void
  inputUsd?: number
  outputUsd?: number
  nativeGasUsd?: number
  selectedFunding?: SwapFunding
  isLoadingFunding?: boolean
  quoteSecondsLeft?: number
  isExpired?: boolean
  isRefreshing?: boolean
  onRefresh?: () => void
  disabled: boolean
  isInline?: boolean
  surface?: 'light' | 'dark'
}) {
  const headingId = useId()
  const entries = Object.entries(offers) as [ArcSwapSource, RouteOffer][]
  const unsettled = entries.flatMap(([source, entry]) => entry.status === 'ready' ? [] : [[source, entry] as const])
  const { quotes } = orderSwapQuotes(entries.flatMap(([, entry]) =>
    entry.status === 'ready' ? [entry.quote] : []), outputUsd, nativeGasUsd)
  const mutedText = 'text-[var(--v2-ink-muted)]'
  const passiveCard = 'border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]/70'

  const quoteStatusAction = quotes.length > 0 && (isRefreshing || isExpired || quoteSecondsLeft !== undefined) ? (
    <div className="flex items-center gap-2 text-xs" role="status">
      <span className={`flex items-center gap-1.5 whitespace-nowrap v2-tabular ${
        isExpired && !isRefreshing ? 'text-[var(--v2-testnet)]' : mutedText
      }`}>
        {isRefreshing
          ? <RefreshCw aria-hidden="true" className="size-3.5 shrink-0 animate-spin" />
          : <Clock aria-hidden="true" className="size-3.5 shrink-0" />}
        {isRefreshing
          ? 'Refreshing quotes…'
          : isExpired
            ? 'Quotes expired'
            : `Quotes refresh in ${quoteSecondsLeft}s`}
      </span>
      {isExpired && !isRefreshing && onRefresh && (
        <button
          type="button"
          onClick={onRefresh}
          disabled={disabled}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-semibold text-[var(--v2-accent)] underline underline-offset-2 hover:text-[var(--v2-accent-hover)] v2-focus-ring disabled:cursor-default disabled:opacity-50"
        >
          Refresh
        </button>
      )}
    </div>
  ) : undefined

  return (
    <aside aria-labelledby={headingId} className="flex min-w-0 max-w-[560px] grow basis-[300px]">
      <FintechCard
        surface="light"
        title="Swap routes"
        titleId={headingId}
        icon={<Route aria-hidden="true" className="size-4" />}
        headerActions={quoteStatusAction}
        isInline={isInline}
        minHeight={0}
        className="h-full swap-routes-reveal"
      >
        <fieldset aria-labelledby={headingId} className="group min-w-0 disabled:opacity-70" disabled={disabled}>
          {entries.length === 0 ? (
            <p className={`flex items-center gap-2 rounded-2xl border p-3.5 text-xs ${passiveCard} ${mutedText}`} role="status">
              <Clock aria-hidden="true" className="size-4 shrink-0" />
              Getting quotes…
            </p>
          ) : (
            <>
              <div className="grid gap-2">
                {quotes.map((quote, index) => {
                  const source = comparisonSource(quote)
                  return (
                    <SwapRouteCard key={source} quote={quote} groupName={headingId} selected={selected === source}
                      isBestOffer={quotes.length > 1 && index === 0}
                      onSelect={onSelect} inputUsd={inputUsd} outputUsd={outputUsd} nativeGasUsd={nativeGasUsd}
                      funding={selected === source ? selectedFunding : undefined}
                      isLoadingFunding={selected === source && isLoadingFunding}
                      surface="light" />
                  )
                })}
                {unsettled.map(([source, entry]) => (
                  <div key={source} className={`flex items-start gap-2 rounded-2xl border p-3.5 text-xs ${passiveCard}`} role="status">
                    {entry.status === 'loading'
                      ? <Clock aria-hidden="true" className={`size-4 shrink-0 ${mutedText}`} />
                      : <CircleAlert aria-hidden="true" className={`size-4 shrink-0 ${mutedText}`} />}
                    <div className="min-w-0">
                      <span className="font-medium text-[var(--v2-ink)]">{ARC_SWAP_SOURCE_LABEL[source]}</span>
                      <p className={`mt-0.5 ${mutedText} [overflow-wrap:anywhere]`}>{entry.status === 'loading' ? 'Getting quote…' : entry.reason}</p>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </fieldset>
      </FintechCard>
    </aside>
  )
}
