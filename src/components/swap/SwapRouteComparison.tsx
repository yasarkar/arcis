import { useId, useState } from 'react'
import { ChevronDown, ChevronUp, CircleAlert, Clock, RefreshCw, Route } from 'lucide-react'
import { formatUnits } from 'viem'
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

const routerIcons = import.meta.glob<string>('../../assets/swap-routers/*.svg', {
  eager: true, import: 'default', query: '?url',
})
const routerIconAliases: Record<string, string> = {
  acrossv4: 'across',
  de: 'de1',
  deexchange: 'de1',
  lifi: 'lifiintentsdex',
  lifiintents: 'lifiintentsdex',
  nordsternfinance: 'nordstern',
  relay: 'relaydepository',
  sushi: 'sushiswap',
  sushiswapaggregator: 'sushiswap',
  uniswapv2: 'uniswap',
  uniswapv3: 'uniswap',
  uniswapv4: 'uniswap',
}

function RouterIcon({ name, compact = false }: { name: string; compact?: boolean }) {
  const key = name.toLowerCase().replace(/[^a-z0-9]/g, '')
  const url = routerIcons[`../../assets/swap-routers/${routerIconAliases[key] ?? key}.svg`]
  const size = compact ? 'size-4' : 'size-6'
  return url
    ? <img src={url} alt="" className={`${size} shrink-0 rounded-md object-contain`} />
    : <Route aria-hidden="true" className={`${size} shrink-0 text-[var(--secondary-colors--sky-sync)]`} />
}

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

function SwapRouteCard({ quote, groupName, selected, onSelect, inputUsd, outputUsd, nativeGasUsd, funding, isLoadingFunding }: {
  quote: SwapTabQuote
  groupName: string
  selected: boolean
  onSelect: (quote: SwapTabQuote) => void
  inputUsd?: number
  outputUsd?: number
  nativeGasUsd?: number
  funding?: SwapFunding
  isLoadingFunding?: boolean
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
    ? 'text-rose-400 font-medium'
    : impactRatio !== undefined && impactRatio <= -0.02
      ? 'text-amber-300'
      : ''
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
        <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[var(--base-colors--white)]">
          <RouterIcon name={routerName} />
          <span className="[overflow-wrap:anywhere]">{routerName}</span>
        </span>
        <span className="block min-w-0 shrink-0 basis-[54%] text-right font-[family-name:var(--fonts--space-grotesk)] tabular-nums [overflow-wrap:anywhere]">
          <span title={received.exact} className="block font-semibold">
            {received.text} <span className="text-xs text-[var(--secondary-colors--sky-sync)]">{quote.toToken.symbol}</span>
          </span>
          <span className="mt-0.5 block text-xs text-[var(--fp-3)]">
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
      <div className="flex min-w-0 items-center justify-between gap-2 border-t border-[var(--color-brand-border)]">
        <label htmlFor={id} id={`${id}-rate`} className="min-w-0 flex-1 cursor-pointer py-2 text-xs text-[var(--secondary-colors--sky-sync)] group-disabled:cursor-default [overflow-wrap:anywhere]">
          <span className="sr-only">Rate </span>
          <span className="font-[family-name:var(--fonts--space-grotesk)] tabular-nums">
            {Number.isFinite(rate) && rate > 0
              ? `1 ${quote.fromToken.symbol} ≈ ${formatDynamicAmount(rate)} ${quote.toToken.symbol}`
              : 'Unavailable'}
          </span>
        </label>
        <button type="button" aria-expanded={expanded} aria-controls={`${id}-details`}
          aria-label={`${expanded ? 'Hide' : 'Show'} details for ${routerName}`}
          onClick={() => setExpanded((open) => !open)}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-[var(--secondary-colors--sky-sync)] enabled:cursor-pointer enabled:hover:bg-[var(--color-brand-card)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--purple-1)]"
        >
          {expanded ? <ChevronUp aria-hidden="true" className="size-4" /> : <ChevronDown aria-hidden="true" className="size-4" />}
        </button>
      </div>
      <div id={`${id}-details`} hidden={!expanded} className="border-t border-[var(--color-brand-border)] py-2.5 text-xs">
        <dl className="grid gap-2">
          <div className="flex flex-wrap justify-between gap-x-2">
            <dt className="text-[var(--secondary-colors--sky-sync)]">Max. slippage</dt>
            <dd className="ml-auto text-right font-[family-name:var(--fonts--space-grotesk)] tabular-nums">
              {slippage !== undefined && Number.isFinite(slippage) && slippage >= 0 ? slippageFormatter.format(slippage) : 'Unavailable'}
            </dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-2">
            <dt className="text-[var(--secondary-colors--sky-sync)]">Minimum received</dt>
            <dd title={minimum.exact} className="ml-auto text-right font-[family-name:var(--fonts--space-grotesk)] tabular-nums [overflow-wrap:anywhere]">{minimum.text} {quote.toToken.symbol}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-2">
            <dt className="text-[var(--secondary-colors--sky-sync)]">Price Impact</dt>
            <dd className={`ml-auto text-right font-[family-name:var(--fonts--space-grotesk)] tabular-nums [overflow-wrap:anywhere] ${impactToneClass}`.trim()}>{priceImpact ?? 'Unavailable'}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-2">
            <dt className="text-[var(--secondary-colors--sky-sync)]">Estimated gas</dt>
            <dd className="ml-auto text-right font-[family-name:var(--fonts--space-grotesk)] tabular-nums [overflow-wrap:anywhere]">{gasLabel ? `≈ ${gasLabel}` : 'Unavailable'}</dd>
          </div>
          {selected && isLoadingFunding && !funding?.breakdown && (
            <div className="flex flex-wrap justify-between gap-x-2">
              <dt className="text-[var(--secondary-colors--sky-sync)]">Max. network fee</dt>
              <dd className="ml-auto text-right text-[var(--fp-3)]">Estimating…</dd>
            </div>
          )}
          {selected && funding?.breakdown && (
            <div>
              <button
                type="button"
                aria-expanded={feeDetailsOpen}
                aria-controls={`${id}-fee-breakdown`}
                onClick={() => setFeeDetailsOpen((open) => !open)}
                className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-x-2 text-left focus-visible:rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple-1)]"
              >
                <span className="text-[var(--secondary-colors--sky-sync)]">
                  Max. network fee
                </span>
                <span className="ml-auto flex items-center gap-1 text-right font-[family-name:var(--fonts--space-grotesk)] tabular-nums [overflow-wrap:anywhere]">
                  <span>{formatNativeFeeAmount(funding.reserve, funding.nativeDecimals, funding.nativeSymbol, nativeGasUsd)}</span>
                  {feeDetailsOpen
                    ? <ChevronUp aria-hidden="true" className="size-3.5 shrink-0 text-[var(--secondary-colors--sky-sync)]" />
                    : <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-[var(--secondary-colors--sky-sync)]" />}
                </span>
              </button>
              <dl id={`${id}-fee-breakdown`} hidden={!feeDetailsOpen} className="mt-2 grid gap-2 border-y border-[var(--color-brand-border-focus)] py-2">
                <div className="flex flex-wrap justify-between gap-x-2">
                  <dt className="text-[var(--secondary-colors--sky-sync)]">
                    Swap gas ({speedTierLabels[funding.breakdown.speedTier]} · {funding.breakdown.source === 'onchain' ? 'live' : 'quote'})
                  </dt>
                  <dd className="ml-auto text-right font-[family-name:var(--fonts--space-grotesk)] tabular-nums [overflow-wrap:anywhere]">
                    {formatNativeFeeAmount(funding.breakdown.swapExecutionGas, funding.nativeDecimals, funding.nativeSymbol, nativeGasUsd)}
                  </dd>
                </div>
                {funding.breakdown.approvalGas > 0n && (
                  <div className="flex flex-wrap justify-between gap-x-2">
                    <dt className="text-[var(--secondary-colors--sky-sync)]">Approval gas (ERC-20)</dt>
                    <dd className="ml-auto text-right font-[family-name:var(--fonts--space-grotesk)] tabular-nums [overflow-wrap:anywhere]">
                      {formatNativeFeeAmount(funding.breakdown.approvalGas, funding.nativeDecimals, funding.nativeSymbol, nativeGasUsd)}
                    </dd>
                  </div>
                )}
                {funding.breakdown.l1DataFee > 0n && (
                  <div className="flex flex-wrap justify-between gap-x-2">
                    <dt className="text-[var(--secondary-colors--sky-sync)]">L1 data fee (OP Stack)</dt>
                    <dd className="ml-auto text-right font-[family-name:var(--fonts--space-grotesk)] tabular-nums [overflow-wrap:anywhere]">
                      {formatNativeFeeAmount(funding.breakdown.l1DataFee, funding.nativeDecimals, funding.nativeSymbol, nativeGasUsd)}
                    </dd>
                  </div>
                )}
                {funding.breakdown.operatorFee > 0n && (
                  <div className="flex flex-wrap justify-between gap-x-2">
                    <dt className="text-[var(--secondary-colors--sky-sync)]">Operator fee (OP Stack)</dt>
                    <dd className="ml-auto text-right font-[family-name:var(--fonts--space-grotesk)] tabular-nums [overflow-wrap:anywhere]">
                      {formatNativeFeeAmount(funding.breakdown.operatorFee, funding.nativeDecimals, funding.nativeSymbol, nativeGasUsd)}
                    </dd>
                  </div>
                )}
                {funding.breakdown.attachedNativeFee > 0n && (
                  <div className="flex flex-wrap justify-between gap-x-2">
                    <dt className="text-[var(--secondary-colors--sky-sync)]">Attached relayer fee</dt>
                    <dd className="ml-auto text-right font-[family-name:var(--fonts--space-grotesk)] tabular-nums [overflow-wrap:anywhere]">
                      {formatNativeFeeAmount(funding.breakdown.attachedNativeFee, funding.nativeDecimals, funding.nativeSymbol, nativeGasUsd)}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          )}
          <div className="flex flex-wrap justify-between gap-x-2">
            <dt className="text-[var(--secondary-colors--sky-sync)]">Route fees</dt>
            <dd className="ml-auto min-w-0 text-right font-[family-name:var(--fonts--space-grotesk)] tabular-nums [overflow-wrap:anywhere]">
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
              <dt className="text-[var(--secondary-colors--sky-sync)]">Route steps</dt>
              <dd className="ml-auto min-w-0">
                <ol className="flex flex-wrap justify-end gap-x-1.5 gap-y-1">
                  {steps.map(({ name, kind }, index) => (
                    <li key={`${name}-${index}`} className="flex min-w-0 items-center gap-1.5">
                      {index > 0 && <span aria-hidden="true" className="text-[var(--secondary-colors--sky-sync)]">→</span>}
                      <RouterIcon name={name} compact />
                      <span className="[overflow-wrap:anywhere]">
                        {name}
                        {kind && <span className="ml-1 text-[var(--fp-3)]">({kind})</span>}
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
}) {
  const headingId = useId()
  const entries = Object.entries(offers) as [ArcSwapSource, RouteOffer][]
  const unsettled = entries.flatMap(([source, entry]) => entry.status === 'ready' ? [] : [[source, entry] as const])
  const { useNet, quotes } = orderSwapQuotes(entries.flatMap(([, entry]) =>
    entry.status === 'ready' ? [entry.quote] : []), outputUsd, nativeGasUsd)

  return (
    <aside aria-labelledby={headingId} className="min-w-0 max-w-[560px] grow basis-[300px]">
      <FintechCard
        title="SWAP ROUTES"
        titleId={headingId}
        icon={<Route aria-hidden="true" className="size-5" />}
        isInline={isInline}
        minHeight={0}
        className="swap-routes-reveal"
      >
        <fieldset aria-labelledby={headingId} className="group min-w-0 disabled:opacity-70" disabled={disabled}>
          {entries.length === 0 ? (
            <p className="flex items-center gap-2 rounded-2xl border border-[var(--color-brand-border)] bg-[var(--color-brand-card-light)] p-3.5 text-xs text-[var(--secondary-colors--sky-sync)]" role="status">
              <Clock aria-hidden="true" className="size-4 shrink-0" />
              Getting quotes…
            </p>
          ) : (
            <>
              {quotes.length > 0 && (isRefreshing || isExpired || quoteSecondsLeft !== undefined) && (
                <div className="mb-2.5 flex items-center justify-between gap-2 text-xs" role="status">
                  <span className={`flex items-center gap-1.5 ${isExpired && !isRefreshing ? 'text-amber-300' : 'text-[var(--secondary-colors--sky-sync)]'}`}>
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
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-medium text-[var(--base-colors--white)] underline underline-offset-2 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-[var(--purple-1)] disabled:cursor-default disabled:opacity-50"
                    >
                      Refresh
                    </button>
                  )}
                </div>
              )}
              {quotes.length > 1 && (
                <p className="mb-3 text-xs text-[var(--secondary-colors--sky-sync)]">
                  {useNet ? 'Sorted by estimated output after swap gas' : 'Sorted by estimated output'}
                </p>
              )}
              <div className="grid gap-2">
                {quotes.map((quote) => {
                  const source = comparisonSource(quote)
                  return (
                    <SwapRouteCard key={source} quote={quote} groupName={headingId} selected={selected === source}
                      onSelect={onSelect} inputUsd={inputUsd} outputUsd={outputUsd} nativeGasUsd={nativeGasUsd}
                      funding={selected === source ? selectedFunding : undefined}
                      isLoadingFunding={selected === source && isLoadingFunding} />
                  )
                })}
                {unsettled.map(([source, entry]) => (
                  <div key={source} className="flex items-start gap-2 rounded-2xl border border-[var(--color-brand-border)] bg-[var(--color-brand-card-light)] p-3.5 text-xs" role="status">
                    {entry.status === 'loading'
                      ? <Clock aria-hidden="true" className="size-4 shrink-0 text-[var(--secondary-colors--sky-sync)]" />
                      : <CircleAlert aria-hidden="true" className="size-4 shrink-0 text-[var(--secondary-colors--sky-sync)]" />}
                    <div className="min-w-0"><span className="font-medium">{ARC_SWAP_SOURCE_LABEL[source]}</span>
                      <p className="mt-0.5 text-[var(--secondary-colors--sky-sync)] [overflow-wrap:anywhere]">{entry.status === 'loading' ? 'Getting quote…' : entry.reason}</p>
                    </div>
                  </div>
                ))}
              </div>
              {quotes.length > 0 && (
                <p className="mt-3 text-xs text-[var(--secondary-colors--sky-sync)]">Token approval may cost extra gas.</p>
              )}
            </>
          )}
        </fieldset>
      </FintechCard>
    </aside>
  )
}
