import { usePoolDialog, usePoolTabs } from './poolAccessibility'
import { resolveLoanAssetUsdValue as resolveUsdAmount } from './borrowTableConfig'
import {
  formatAssetAmount,
  formatCollateralFactorRange,
  formatCompactAmount,
  formatCompactUsd,
  formatHealthFactor,
  formatProtocolLabel,
  formatRatePct as formatPct,
} from './poolFormatting'
import { poolWallet } from '../../../services/poolWallet'
import { marketTrust } from '../../../services/marketTrust'
import { resolveTokenIcon, type TokenRef } from '../../../config/tokenIdentity'
import { TokenIcon, UnverifiedTokenNote } from './TokenIcon'
// src/components/pools/mainnet/BorrowActionModal.tsx
// Minimal 2-column Morpho-inspired Borrow / Repay / Add Collateral / Close Loan modal for Arc Mainnet.

import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { formatUnits } from 'viem'
import { checkCollateral, collateralIndexed, collateralKey, readCollateral, type CollateralStep } from '../../../services/aaveCollateral'
import { getExplorerTxUrl, getExplorerAddressUrl } from '../../../config/networks/networkRegistry'
import { useBodyScrollLock } from '../../../hooks/useBodyScrollLock'
import { useLiveTokenPrices } from '../../../hooks/useLiveTokenPrices'
import {
  executeAaveAction,
  PreviousTransaction, PendingTransaction,
  type AaveSpokePosition,
  type AaveUserBorrow,
  type AaveUserReserveState,
} from '../../../services/aaveV4Service'
import {
  reviewBorrow,
  currentReview,
  isConfirmedBorrow,
  checkBatch,
  classifyHealthFactor,
  executeAddCollateral,
  executeBorrow,
  executeCloseLoan, closeQuoteLimit,
  executeRepay,
  previewMaxBorrow,
  type BorrowLoan,
  type BorrowMarket,
  type BorrowMaxQuote,
  type BorrowWriteResult,
} from '../../../services/borrowService'
import { sameToken } from '../../../utils/copilotLending'
import { useMorphoConsent } from './MorphoConsent'
import { hasMorphoConsent } from '../../../utils/morphoConsent'
import { usePoolBalance } from '../../../hooks/usePoolBalance'
import { assertPoolBalance, decimalText, limitAmount, poolGasReserveNotice } from '../../../services/poolAmounts'
import { parseFlooredUnits } from '../../../services/gasReserve'
import type { TokenPriceMap } from '../../../services/tokenPriceService'
import { formatBroadcastErrorMessage, normalizeAppError } from '../../../utils/errorNormalizer'
import { recordPoolAction, type PoolReceipt } from '../../../services/poolReceipt'
import { useBroadcast } from '../../BroadcastNotification'
import { ChainIcon } from '../../common/ChainIcon'
import { Tooltip } from '../../common/Tooltip'
import { AssetInputPanel } from '../../fintech/AssetInputPanel'
import { FintechActionButton } from '../../fintech/FintechActionButton'
import { PoweredByProtocolBadge } from './EarnActionModal'

export type BorrowModalTarget =
  | { kind: 'market'; market: BorrowMarket; initialAction?: 'borrow' | 'repay'; initialCollateral?: string }
  | { kind: 'loan'; loan: BorrowLoan; market?: BorrowMarket; initialAction?: 'repay' | 'collateral' | 'close' }

export interface BorrowActionModalProps {
  target: BorrowModalTarget | null
  initialAmount?: string
  aaveBorrowPosition?: AaveUserBorrow
  aaveUserReserveState?: AaveUserReserveState
  aaveReserveStates?: Record<string, AaveUserReserveState>
  onManageCollateral?: (id: string) => void
  aaveCollateralBalances?: Record<string, number>
  aaveSpokePosition?: AaveSpokePosition
  walletAddress: string
  walletConnected: boolean
  provider?: unknown
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  onClose: () => void
  onSuccess: (txHash?: string) => void
  onRefresh?: () => Promise<void>
}

export interface AaveBorrowQuote {
  borrowNum: number
  borrowStr: string
  newBorrowPowerUsd: number
  totalMaxBorrowTokens: number
  cappedByLiquidity: boolean
  usesExistingOnly: boolean
  missingPrice: boolean
}

/** Computes a conservative Aave V4 borrow quote from new collateral + existing userState.borrowable. */
export function computeAaveBorrowQuote(params: {
  collateralAmount: number
  collateralPriceUsd: number | null
  collateralFactor: number | null
  loanPriceUsd: number | null
  loanDecimals: number
  existingBorrowableTokens: number
  marketLiquidityTokens: number
  targetHf: number
  debtUsd: number
  weightedUsd: number
}): AaveBorrowQuote {
  const colAmt = Number.isFinite(params.collateralAmount) && params.collateralAmount > 0 ? params.collateralAmount : 0
  const existing = Number.isFinite(params.existingBorrowableTokens) && params.existingBorrowableTokens > 0
    ? params.existingBorrowableTokens
    : 0
  const liquidity = Number.isFinite(params.marketLiquidityTokens) && params.marketLiquidityTokens > 0
    ? params.marketLiquidityTokens
    : 0
  const hf = Number.isFinite(params.targetHf) && params.targetHf > 1 ? params.targetHf : 1
  const cf = params.collateralFactor !== null && Number.isFinite(params.collateralFactor) && params.collateralFactor > 0
    ? params.collateralFactor
    : 0
  const colPrice = params.collateralPriceUsd !== null && Number.isFinite(params.collateralPriceUsd) && params.collateralPriceUsd > 0
    ? params.collateralPriceUsd
    : 0
  const loanPrice = params.loanPriceUsd !== null && Number.isFinite(params.loanPriceUsd) && params.loanPriceUsd > 0
    ? params.loanPriceUsd
    : 0

  const missingPrice = colAmt > 0 && (colPrice <= 0 || loanPrice <= 0 || cf <= 0)
  const newBorrowPowerUsd = colAmt > 0 && !missingPrice ? colAmt * colPrice * cf : 0
  const newMaxBorrowTokens = newBorrowPowerUsd > 0 && loanPrice > 0 ? newBorrowPowerUsd / loanPrice : 0
  const totalMaxBorrowTokens = existing + newMaxBorrowTokens
  const healthLimit = loanPrice > 0
    ? Math.max(0, (params.weightedUsd + newBorrowPowerUsd) / hf - params.debtUsd) / loanPrice
    : 0
  const scaledBorrow = Math.min(totalMaxBorrowTokens, healthLimit)
  const cappedByLiquidity = liquidity > 0 ? scaledBorrow > liquidity : scaledBorrow > 0
  const rawBorrow = liquidity > 0 ? Math.min(scaledBorrow, liquidity) : 0
  const borrowStr = formatUnits(parseFlooredUnits(decimalText(rawBorrow), params.loanDecimals), params.loanDecimals)
  const borrowNum = Number(borrowStr)

  return {
    borrowNum,
    borrowStr: borrowNum > 0 ? borrowStr : '',
    newBorrowPowerUsd,
    totalMaxBorrowTokens,
    cappedByLiquidity,
    usesExistingOnly: colAmt <= 0 && existing > 0,
    missingPrice,
  }
}

type InfoTab = 'overview' | 'rates' | 'risk'


const HEALTH_PRESETS = [
  { label: 'Safe 2.0x', hf: 2.0 },
  { label: 'Balanced 1.5x', hf: 1.5 },
  { label: 'Risk 1.25x', hf: 1.25 },
] as const

function TokenCircle({ token, size = 20, ring = false }: { token: TokenRef; size?: number; ring?: boolean }) {
  const sizeClass = size === 34 ? 'w-[34px] h-[34px]' : 'w-5 h-5'
  return (
    <TokenIcon
      token={token}
      fontSize={size === 34 ? 11 : 8}
      className={`${sizeClass} rounded-full bg-[var(--v2-surface-subtle)] object-contain shrink-0 ${ring ? 'ring-2 ring-[var(--v2-surface-solid)]' : ''}`}
    />
  )
}

function TokenContract({ token }: { token: TokenRef }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {token.address ? (
        <a
          href={getExplorerAddressUrl('Arc', token.address, 'mainnet')}
          target="_blank"
          rel="noreferrer"
          title={token.address}
          className="inline-flex items-center gap-1 text-[var(--v2-accent-hover)] hover:underline rounded-sm v2-focus-ring"
          style={{ fontFamily: 'var(--v2-font-mono)' }}
        >
          <span>{token.symbol} {shortAddress(token.address)}</span>
          <ExternalLink size={11} />
        </a>
      ) : (
        <span>{token.symbol} · address unavailable</span>
      )}
      <UnverifiedTokenNote token={token} />
    </span>
  )
}

function finiteOrNull(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) ? value : null
}

function formatUtcDate(unixSeconds: number | null | undefined): string {
  if (unixSeconds === null || unixSeconds === undefined || !Number.isFinite(unixSeconds) || unixSeconds <= 0) return '—'
  return new Date(unixSeconds * 1000).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

function shortAddress(value: string): string {
  if (!value || value.length < 12) return value
  return `${value.slice(0, 6)}…${value.slice(-4)}`
}

export function buildBorrowBroadcastDetails(params: {
  collateralSymbol: string
  loanSymbol: string
  tokenSymbol: string
  token?: TokenRef
  amount: string
  protocol?: string
  txHash?: string
  explorerUrl?: string
}) {
  const protocolLabel = formatProtocolLabel(params.protocol || 'Morpho')
  return {
    amount: params.amount,
    tokenSymbol: params.tokenSymbol,
    tokenIcon: params.token && resolveTokenIcon(params.token),
    network: 'Arc',
    networkMode: 'mainnet' as const,
    poolName: `${params.collateralSymbol} / ${params.loanSymbol} (${protocolLabel})`,
    ...(params.txHash ? { txHash: params.txHash } : {}),
    ...(params.explorerUrl ? { explorerUrl: params.explorerUrl } : {}),
  }
}

export default function BorrowActionModal({
  target,
  initialAmount,
  aaveBorrowPosition,
  aaveUserReserveState,
  aaveReserveStates,
  onManageCollateral,
  aaveCollateralBalances,
  aaveSpokePosition,
  walletAddress,
  walletConnected,
  provider,
  authSource,
  onClose,
  onSuccess,
  onRefresh,
}: BorrowActionModalProps) {
  const consent = useMorphoConsent(walletAddress, Boolean(target && target.market?.protocol !== 'AAVE'))
  const isOpen = Boolean(target)
  useBodyScrollLock(isOpen)

  const { addBroadcast, updateBroadcast } = useBroadcast()
  const { data: tokenPrices } = useLiveTokenPrices('Arc')
  const targetKey = target ? (target.kind === 'market' ? target.market.marketId : target.loan.loanId) : ''
  const recoveryKey = collateralKey(walletAddress, targetKey)
  const targetIsAave = Boolean(target?.market && target.market.protocol.trim().toUpperCase() === 'AAVE')
  const targetInitialLoanAction = target?.kind === 'loan' ? (target.initialAction ?? 'repay') : 'repay'
  const targetInitialAaveAction = target?.kind === 'market' ? (target.initialAction ?? 'borrow') : 'borrow'
  const aaveCollateralList = targetIsAave
    ? (target?.market?.collateralAssets ?? []).filter((c) => c.canSupply !== false && c.reserveId !== '')
    : []
  const canSupplyCollateral = (c: (typeof aaveCollateralList)[number]) => Boolean(c.reserveId) && c.canSupply !== false
  const requestedCollateral = target?.kind === 'market' ? target.initialCollateral : undefined
  const requestedCollateralIdx = requestedCollateral
    ? aaveCollateralList.findIndex((c) => sameToken(c.symbol, requestedCollateral) && canSupplyCollateral(c))
    : -1
  const defaultAaveCollateralIdx =
    requestedCollateralIdx >= 0 ? requestedCollateralIdx : Math.max(0, aaveCollateralList.findIndex(canSupplyCollateral))
  const lostCollateral = targetIsAave && Boolean(requestedCollateral) && requestedCollateralIdx < 0

  const [infoTab, setInfoTab] = useState<InfoTab>('overview')
  const [loanAction, setLoanAction] = useState<'repay' | 'collateral' | 'close'>(targetInitialLoanAction)
  const [aaveAction, setAaveAction] = useState<'borrow' | 'repay'>(targetInitialAaveAction)
  const [aaveUseMax, setAaveUseMax] = useState(false)
  const [aaveCollateralIdx, setAaveCollateralIdx] = useState(defaultAaveCollateralIdx)
  const [savedStep, setAaveSuppliedStep] = useState<CollateralStep | null>(null)
  const aaveSuppliedStep = aaveAction === 'borrow' ? savedStep : null
  const [amount, setAmount] = useState(() =>
    !lostCollateral && initialAmount && /^\d+(\.\d+)?$/.test(initialAmount.trim()) ? initialAmount.trim() : ''
  )
  const [targetHf, setTargetHf] = useState<number>(1.5)
  const [sizing, setMaxBorrowQuote] = useState<{ key: string; quote: BorrowMaxQuote } | null>(null)
  const [review, setReview] = useState<{ key: string; until: number; data: Awaited<ReturnType<typeof reviewBorrow>> } | null>(null)
  const [quoteVersion, setQuoteVersion] = useState(0)
  const [reviewError, setReviewError] = useState('')
  const borrowIntentKeyRef = useRef<{ signature: string; key: string } | null>(null)
  const [batchId, setBatchId] = useState('')
  const batchKey = 'arcis:borrow:5042:' + walletAddress.toLowerCase() + ':' +
    (target?.kind === 'market' ? target.market.marketId : target?.loan.marketId)
  useEffect(() => {
    setBatchId(localStorage.getItem(batchKey) || '')
  }, [batchKey])
  const intent = JSON.stringify([5042, walletAddress, walletConnected, target?.kind, target?.market?.marketId,
    target?.market?.liquidityAmount, target?.market?.lltv, target?.market?.loanAsset.address,
    target?.market?.collateralAsset.address, amount, targetHf, quoteVersion])
  const maxBorrowQuote = sizing?.key === intent ? sizing.quote : null
  const [isLoadingPreview, setIsLoadingPreview] = useState(false)
  const [isRefreshingCollateral, setIsRefreshingCollateral] = useState(false)
  const [balanceRefreshTick, setBalanceRefreshTick] = useState(0)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [stepText, setStepText] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<PoolReceipt | null>(null)
  const [acceptedCautions, setAcceptedCautions] = useState('')
  const activeAaveCollateral =
    targetIsAave && aaveCollateralList.length > 0
      ? (aaveCollateralList[aaveCollateralIdx] ?? aaveCollateralList[defaultAaveCollateralIdx] ?? aaveCollateralList[0])
      : null
  const spendingLoan = targetIsAave ? aaveAction === 'repay' : target?.kind === 'loan' && loanAction !== 'collateral'
  const spendingAsset = spendingLoan ? target?.market?.loanAsset :
    targetIsAave ? activeAaveCollateral : target?.market?.collateralAsset
  const spending = usePoolBalance(walletAddress, spendingAsset?.address ?? '', spendingAsset?.decimals ?? 0,
    'borrowAction', balanceRefreshTick)
  const inputDecimals = Math.max(0, spendingAsset?.decimals ?? 0)
  const maxReserveNotice = !aaveSuppliedStep
    ? poolGasReserveNotice(spending.data, amount, inputDecimals)
    : null

  useEffect(() => {
    setInfoTab('overview')
    setLoanAction(targetInitialLoanAction)
    setAaveAction(targetInitialAaveAction)
    setAaveUseMax(false)
    setAaveCollateralIdx(defaultAaveCollateralIdx)
    setAaveSuppliedStep(null)
    // An amount of one collateral token must never be shown for another.
    setAmount(!lostCollateral && initialAmount && /^\d+(\.\d+)?$/.test(initialAmount.trim()) ? initialAmount.trim() : '')
    setTargetHf(1.5)
    setMaxBorrowQuote(null)
    setStepText(null)
    setCopiedId(false)
    setError(null)
    setReceipt(null)

  }, [targetKey, targetInitialLoanAction, targetInitialAaveAction, walletAddress, provider])

  useEffect(() => {
    if (!targetIsAave || !walletAddress) return
    try {
      setAaveSuppliedStep(readCollateral(recoveryKey))
    } catch {
      setError('Saved collateral unavailable. Check your position before continuing.')
    }
  }, [recoveryKey, targetIsAave, walletAddress])

  useEffect(() => {
    if (!savedStep || savedStep.confirmed) return
    let active = true
    const check = async () => {
      const status = await checkCollateral(savedStep).catch(() => null)
      if (!active || !status) return
      if (status === 'reverted') {
        localStorage.removeItem(recoveryKey)
        setAaveSuppliedStep(null)
        setError('Collateral transaction reverted.')
      } else {
        const confirmed = { ...savedStep, confirmed: true }
        localStorage.setItem(recoveryKey, JSON.stringify(confirmed))
        setAaveSuppliedStep(confirmed)
      }
      onSuccess()
    }
    const timer = setInterval(check, 5000)
    void check()
    return () => { active = false; clearInterval(timer) }
  }, [savedStep, recoveryKey])

  // Debounced max-borrow preview driven by entered collateral amount (Morpho market mode).
  useEffect(() => {
    setMaxBorrowQuote(null)
    setIsLoadingPreview(false)
    if (!target || target.kind !== 'market' || targetIsAave) return
    const num = Number.parseFloat(amount)
    if (!Number.isFinite(num) || num <= 0) {
      setMaxBorrowQuote(null)
      return
    }

    let cancelled = false
    const timer = window.setTimeout(async () => {
      setIsLoadingPreview(true)
      try {
        const quote = await previewMaxBorrow({
          marketId: target.market.marketId,
          collateralAmount: amount.trim(),
          chain: 'Arc',
        })
        if (!cancelled && quote) setMaxBorrowQuote({ key: intent, quote })
        if (!cancelled && !quote) setReviewError('Sizing unavailable. Refresh to retry.')
      } finally {
        if (!cancelled) setIsLoadingPreview(false)
      }
    }, 350)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [target, amount, intent])

  const dialog = usePoolDialog(isOpen, () => { if (!isSubmitting) onClose() })
  const tabs = usePoolTabs(infoTab)

  const marketIdForCopy = target ? (target.kind === 'market' ? target.market.marketId : target.loan.marketId) : ''

  // Scale Circle's maxBorrow (returned at its own default HF) to the user's chosen Target HF,
  // never exceeding Circle's safe maxBorrow HF or available market liquidity.
  const borrowEstimate = useMemo(() => {
    if (!target || target.kind !== 'market' || !maxBorrowQuote || target.market.loanAsset.decimals < 0) return null
    const baseHf = maxBorrowQuote.resultingHealthFactor && maxBorrowQuote.resultingHealthFactor > 0
      ? maxBorrowQuote.resultingHealthFactor
      : 1.25
    const effectiveTargetHf = Math.max(targetHf, baseHf)
    const decimals = target.market.loanAsset.decimals
    const max = parseFlooredUnits(maxBorrowQuote.maxBorrowAmount, decimals)
    const scaled = max * parseFlooredUnits(decimalText(baseHf), 18) / parseFlooredUnits(decimalText(effectiveTargetHf), 18)
    const liquidity = parseFlooredUnits(target.market.liquidityFormatted, decimals)
    const cappedByLiquidity = scaled > liquidity
    const borrowStr = formatUnits(cappedByLiquidity ? liquidity : scaled, decimals)
    return {
      borrowNum: Number(borrowStr),
      borrowStr: Number(borrowStr) > 0 ? borrowStr : '',
      cappedByLiquidity,
    }
  }, [target, maxBorrowQuote, targetHf])

  const sized = borrowEstimate?.borrowStr
  const reviewKey = JSON.stringify([intent, sized])
  const activeReviewKey = useRef<string | null>(null)
  useLayoutEffect(() => {
    activeReviewKey.current = reviewKey
    return () => { activeReviewKey.current = null }
  }, [reviewKey])
  const current = currentReview(review, reviewKey)
  useEffect(() => {
    setReview(null)
    setReviewError('')
    if (!sized || !walletConnected || !walletAddress || target?.kind !== 'market' || targetIsAave) return
    let active = true
    let timer: number | undefined
    void reviewBorrow(walletAddress, target.market, sized, amount, targetHf).then(data => {
      if (!active) return
      setReview({ key: reviewKey, data, until: Date.now() + 30000 })
      timer = window.setTimeout(() => {
        setReview(null)
        setReviewError('Quote expired. Refresh to continue.')
      }, 30000)
    }).catch(() => {
      if (active) setReviewError('Cannot verify this quote. Change the amount to retry.')
    })
    return () => { active = false; window.clearTimeout(timer) }
  }, [sized, target, targetIsAave, walletConnected, walletAddress, amount, targetHf, reviewKey])

  const aaveCollateralSymbol = activeAaveCollateral?.symbol ?? ''
  const aaveCollateralLogo = activeAaveCollateral?.logoUri ?? null
  const aaveCollateralFactor = activeAaveCollateral?.collateralFactor ?? null
  const aaveExistingBorrowable = aaveUserReserveState?.borrowable ?? 0
  const aaveSuppliedDecimals = aaveSuppliedStep
    ? (aaveCollateralList.find((c) => c.reserveId === aaveSuppliedStep.reserveId)?.decimals ?? activeAaveCollateral?.decimals)
    : undefined
  const awaitingCollateral = Boolean(aaveSuppliedStep &&
    !collateralIndexed(aaveSuppliedStep, aaveCollateralBalances?.[aaveSuppliedStep.reserveId], aaveSuppliedDecimals))
  const supplyLimit = aaveReserveStates?.[`aave:5042:${activeAaveCollateral?.reserveId}`]?.suppliable

  const aaveBorrowQuote = useMemo(() => {
    if (!target || !targetIsAave || !target.market || awaitingCollateral || target.market.loanAsset.decimals < 0) return null
    const colPrice = resolveUsdAmount(1, activeAaveCollateral?.address, activeAaveCollateral?.priceUsd, tokenPrices)
    const loanPrice = resolveUsdAmount(1, target.market.loanAsset.address, target.market.loanAsset.priceUsd, tokenPrices)
    const enteredCol = aaveSuppliedStep ? Number.parseFloat(aaveSuppliedStep.amount) || 0 : Number.parseFloat(amount) || 0
    if (target.market.canBorrow === false || !aaveUserReserveState || !loanPrice || !target.market.loanAsset.priceUsd ||
        (!aaveSuppliedStep && enteredCol > 0 && !activeAaveCollateral?.priceUsd)) return null
    if (aaveBorrowPosition && !aaveSpokePosition) return null
    const debtUsd = aaveSpokePosition?.totalDebtUsd ?? 0
    if (debtUsd && !aaveSpokePosition?.healthFactor) return null
    return computeAaveBorrowQuote({
      debtUsd,
      weightedUsd: debtUsd > 0 ? debtUsd * aaveSpokePosition!.healthFactor! : (aaveSpokePosition?.maxBorrowingPowerUsd ?? 0),
      collateralAmount: aaveSuppliedStep ? 0 : enteredCol,
      collateralPriceUsd: colPrice,
      collateralFactor: aaveCollateralFactor,
      loanPriceUsd: loanPrice,
      loanDecimals: target.market.loanAsset.decimals,
      existingBorrowableTokens: aaveExistingBorrowable,
      marketLiquidityTokens: target.market.liquidityAmount,
      targetHf,
    })
  }, [
    target,
    targetIsAave,
    activeAaveCollateral?.address,
    activeAaveCollateral?.priceUsd,
    aaveCollateralFactor,
    aaveExistingBorrowable,
    aaveSpokePosition,
    aaveUserReserveState,
    aaveBorrowPosition,
    awaitingCollateral,
    aaveSuppliedStep,
    amount,
    targetHf,
    tokenPrices,
  ])

  const estimatedLtvPct = useMemo(() => {
    if (!target) return null
    if (target.kind === 'loan') {
      return target.loan.ltv !== null && Number.isFinite(target.loan.ltv) ? target.loan.ltv * 100 : null
    }
    if (targetIsAave) {
      const colNum = aaveSuppliedStep ? 0 : Number.parseFloat(amount) || 0
      const borrowNum = aaveBorrowQuote?.borrowNum ?? 0
      if (borrowNum <= 0) return null
      const loanUsd = resolveUsdAmount(borrowNum, target.market.loanAsset.address, target.market.loanAsset.priceUsd, tokenPrices)
      const colUsd = resolveUsdAmount(colNum, activeAaveCollateral?.address, activeAaveCollateral?.priceUsd, tokenPrices)
      const total = (aaveSpokePosition?.totalCollateralUsd ?? 0) + (colUsd ?? 0)
      if (!loanUsd || total <= 0) return null
      return ((loanUsd + (aaveSpokePosition?.totalDebtUsd ?? 0)) / total) * 100
    }
    return current?.data.ltv != null ? current.data.ltv * 100 : null
  }, [target, current, aaveSpokePosition, targetIsAave, amount, aaveSuppliedStep, aaveBorrowQuote, activeAaveCollateral?.address, activeAaveCollateral?.priceUsd, borrowEstimate, tokenPrices])

  if (!target) return null

  const isAave = Boolean(target.market && target.market.protocol.trim().toUpperCase() === 'AAVE')
  const isEvmSignerReady = Boolean(walletConnected && provider && authSource !== 'passkey' && authSource !== 'ucw')
  const isMarketMode = target.kind === 'market'
  const activeMarket = target.market
  const activeLoan = target.kind === 'loan' ? target.loan : null
  const activeProtocol = activeMarket?.protocol || 'MORPHO'
  const protocolLabel = isAave ? 'Aave V4' : 'Morpho'
  const aaveReserveId = isAave ? (activeMarket?.aaveReserveId ?? aaveBorrowPosition?.reserveId ?? null) : null
  const aaveCollaterals = isAave
    ? (activeMarket?.collateralAssets ?? []).filter((c) => c.canSupply !== false && c.reserveId !== '')
    : []
  const aaveWeightedCf = aaveSpokePosition?.averageCollateralFactor
  const hasAaveWeightedCf = aaveWeightedCf !== null && aaveWeightedCf !== undefined && Number.isFinite(aaveWeightedCf)
  const aaveCfDisplay = hasAaveWeightedCf ? formatPct(aaveWeightedCf) : formatCollateralFactorRange(aaveCollaterals)
  const aaveDebt = isAave ? (aaveBorrowPosition?.debt ?? 0) : 0
  const aaveWalletBal = spending.data ? Number(formatUnits(spending.data.balance, inputDecimals)) : null
  const debtLimit = isAave ? aaveBorrowPosition?.debtFormatted : activeLoan?.borrowedAmount
  const cap = limitAmount(inputDecimals, spending.data?.spendable,
    ...(spendingLoan ? [debtLimit] : isAave ? [decimalText(supplyLimit ?? NaN)] : []))
  const isAaveMaxRepay = aaveUseMax && amount === cap.max && cap.accepts(amount) &&
    cap.cap === limitAmount(inputDecimals, debtLimit).cap
  const displayCopyId =
    isAave && activeMarket?.spokeAddress && /^0x[a-fA-F0-9]{40}$/.test(activeMarket.spokeAddress)
      ? activeMarket.spokeAddress
      : marketIdForCopy

  const networkName = activeMarket?.chain || activeLoan?.chain || 'Arc'
  const collateralSymbol = isAave
    ? (aaveCollateralSymbol || (isMarketMode ? target.market.collateralAsset.symbol : '—'))
    : isMarketMode
      ? target.market.collateralAsset.symbol
      : activeLoan!.collateralSymbol
  const loanSymbol = isMarketMode ? target.market.loanAsset.symbol : activeLoan!.borrowedSymbol
  const collateralLogo = isAave ? aaveCollateralLogo : (activeMarket?.collateralAsset.logoUri ?? null)
  const loanLogo = activeMarket?.loanAsset.logoUri ?? null
  const activeTokenSymbol = isAave
    ? aaveAction === 'borrow'
      ? collateralSymbol
      : loanSymbol
    : isMarketMode
      ? collateralSymbol
      : loanAction === 'collateral'
        ? collateralSymbol
        : loanSymbol
  const loanToken: TokenRef = {
    symbol: loanSymbol, address: activeMarket?.loanAsset.address ?? activeLoan?.loanAssetAddress, logoUri: loanLogo,
  }
  const collateralToken: TokenRef & { priceUsd?: number | null } = {
    symbol: collateralSymbol,
    address: isAave ? activeAaveCollateral?.address : activeMarket?.collateralAsset.address ?? activeLoan?.collateralAssetAddress,
    logoUri: collateralLogo,
    priceUsd: isAave ? activeAaveCollateral?.priceUsd : activeMarket?.collateralAsset.priceUsd,
  }
  const spendsCollateral = isAave ? aaveAction === 'borrow' : isMarketMode || loanAction === 'collateral'
  const activeToken = spendsCollateral ? collateralToken : loanToken
  // Only a new loan is gated: repaying, adding collateral and closing must work in any market.
  const opensLoan = isAave ? aaveAction === 'borrow' : isMarketMode
  const trust = opensLoan && activeMarket
    ? marketTrust(activeMarket, isAave && !activeAaveCollateral ? activeMarket.loanAsset : collateralToken)
    : null
  const cautionKey = trust?.cautions.length ? JSON.stringify([targetKey, trust.cautions]) : ''
  const trustReady = !trust?.blocked && (!cautionKey || acceptedCautions === cautionKey)

  const numericAmount = Number.parseFloat(amount) || 0
  const isAaveBorrowMode = isAave && aaveAction === 'borrow'
  const aaveComputedBorrowNum = isAaveBorrowMode ? (aaveBorrowQuote?.borrowNum ?? 0) : 0
  const aaveComputedBorrowStr = isAaveBorrowMode ? (aaveBorrowQuote?.borrowStr ?? '') : ''
  const aaveCanBorrowExistingOnly =
    isAaveBorrowMode && numericAmount <= 0 && !aaveSuppliedStep && aaveExistingBorrowable > 0 && aaveComputedBorrowNum > 0
  const needsAmount = isAave ? !aaveCanBorrowExistingOnly && !aaveSuppliedStep : isMarketMode || loanAction !== 'close'
  const exceedsCollateralBalance = needsAmount && !spendingLoan && amount !== '' && !cap.accepts(amount)
  const aaveExceedsLimit = isAave && needsAmount && amount !== '' && !cap.accepts(amount)
  const isAaveBorrowStep2 = isAaveBorrowMode && Boolean(aaveSuppliedStep)
  const validSpend = isAaveBorrowStep2
    ? !spending.data?.gasShort
    : Boolean(spendingAsset && spendingAsset.decimals >= 0 && spending.data && !spending.data.gasShort &&
        (needsAmount ? cap.accepts(amount) : !spendingLoan || cap.accepts(debtLimit ?? '')))
  const computedBorrowNum = isAaveBorrowMode ? aaveComputedBorrowNum : !isAave && isMarketMode ? (borrowEstimate?.borrowNum ?? 0) : 0
  const computedBorrowStr = isAaveBorrowMode ? aaveComputedBorrowStr : !isAave && isMarketMode ? (borrowEstimate?.borrowStr ?? '') : ''

  const instantBorrowApy = finiteOrNull(activeMarket?.borrowApy) ?? activeLoan?.borrowApy ?? null
  const hasBorrowRate6h = activeMarket?.borrowRate6h != null && Number.isFinite(activeMarket.borrowRate6h)
  const showDebtKpi = !isMarketMode || (isAave && aaveAction === 'repay' && aaveDebt > 0)
  const primaryBalanceUnavailable = !spending.data || (isAaveBorrowMode && supplyLimit == null)

  const hfValue = isMarketMode ? (isAave ? aaveSpokePosition?.healthFactor ?? null : current?.data.health ?? null) : activeLoan?.healthFactor ?? null
  const hfTier = classifyHealthFactor(hfValue)
  const hfColor =
    hfTier === 'safe'
      ? 'var(--v2-mainnet-text)'
      : hfTier === 'caution'
        ? 'var(--v2-testnet)'
        : hfTier === 'danger'
          ? 'var(--v2-danger)'
          : 'var(--v2-ink-muted)'

  const trustedBy = activeMarket?.trustedBy ?? []
  const outstandingUsd = resolveUsdAmount(
    activeMarket?.totalBorrowedAmount,
    loanToken.address,
    activeMarket?.loanAsset.priceUsd,
    tokenPrices
  )
  const totalLiquidityUsd = resolveUsdAmount(
    activeMarket?.totalLiquidityAmount,
    loanToken.address,
    activeMarket?.loanAsset.priceUsd,
    tokenPrices
  )
  const marketLiquidityUsd = resolveUsdAmount(
    activeMarket?.liquidityAmount,
    loanToken.address,
    activeMarket?.loanAsset.priceUsd,
    tokenPrices
  )
  const totalCollateralUsd =
    activeMarket?.reserveSupplyUsd ?? activeMarket?.totalCollateralUsd ??
    (isAave ? resolveUsdAmount(activeMarket?.reserveSupplyAmount, loanToken.address, activeMarket?.loanAsset.priceUsd, tokenPrices)
      : resolveUsdAmount(activeMarket?.totalCollateralAmount, collateralToken.address, activeMarket?.collateralAsset.priceUsd, tokenPrices))

  const inputUsd = resolveUsdAmount(
    numericAmount,
    activeToken.address,
    spendsCollateral ? collateralToken.priceUsd : activeMarket?.loanAsset.priceUsd,
    tokenPrices
  )
  const borrowPreviewUsd = resolveUsdAmount(
    computedBorrowNum,
    loanToken.address,
    activeMarket?.loanAsset.priceUsd,
    tokenPrices
  )

  const handleCopyMarketId = async () => {
    if (!displayCopyId || typeof navigator === 'undefined' || !navigator.clipboard) return
    try {
      await navigator.clipboard.writeText(displayCopyId)
      setCopiedId(true)
      window.setTimeout(() => setCopiedId(false), 1600)
    } catch {
      // Ignore clipboard permission failures gracefully.
    }
  }

  const handleAmountChange = (raw: string) => {
    const cleaned = raw.replace(',', '.')
    if (cleaned === '' || new RegExp(`^\\d*(\\.\\d{0,${inputDecimals}})?$`).test(cleaned)) {
      setAaveUseMax(false)

      setAmount(cleaned)
      setError(null)
    }
  }

  const handleQuickPercentage = (pct: number) => {
    if (!walletConnected || cap.cap <= 0n) return
    setAaveUseMax(pct === 100 && isAave && aaveAction === 'repay')
    setAmount(cap.percent(pct))
    setError(null)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmitting) return
    setError(null)
    setReceipt(null)

    if (!isEvmSignerReady) {
      setError('Connect an EVM browser wallet (MetaMask, Rabby, or Coinbase) to sign Borrow transactions.')
      return
    }
    if (trust?.blocked) {
      setError(trust.blocked)
      return
    }
    if (!trustReady) {
      setError('Confirm the market warnings before borrowing.')
      return
    }
    if (!consent.ready || !validSpend || !spendingAsset) return
    if (isAave) {
      if (!aaveReserveId) {
        setError('This Aave V4 market is missing its Spoke reserve identifier.')
        return
      }
      if (aaveAction === 'borrow') {
        if (activeMarket?.canBorrow === false || awaitingCollateral) return
        const needsSupplyStep = numericAmount > 0 && !aaveSuppliedStep
        if (needsSupplyStep) {
          if (!activeAaveCollateral?.reserveId || activeAaveCollateral.canSupply === false) {
            setError(`Selected collateral (${collateralSymbol}) is not currently suppliable on this Spoke.`)
            return
          }
          if (!cap.accepts(amount)) {
            setError(`Entered amount exceeds your ${collateralSymbol} wallet balance.`)
            return
          }
        }
        if (aaveBorrowQuote?.missingPrice) {
          setError(`Live price data unavailable for ${collateralSymbol}/${loanSymbol}. Please try again shortly.`)
          return
        }
        if (!aaveComputedBorrowStr || aaveComputedBorrowNum <= 0) {
          setError(
            numericAmount > 0
              ? 'Collateral amount is too small to calculate a borrow quote.'
              : `Enter ${collateralSymbol} collateral to borrow ${loanSymbol}.`
          )
          return
        }

        const actionTitle = `Borrowing ${aaveComputedBorrowStr} ${loanSymbol}`
        const broadcastId = addBroadcast({
          type: 'pool',
          title: `${actionTitle}...`,
          status: 'pending',
          badgeText: 'Pending',
          details: buildBorrowBroadcastDetails({
            collateralSymbol,
            loanSymbol,
            tokenSymbol: loanSymbol,
            token: loanToken,
            amount: aaveComputedBorrowStr,
            protocol: 'AAVE',
          }),
        })
        setIsSubmitting(true)
        setStepText(needsSupplyStep ? `Step 1/2: Supplying ${collateralSymbol} collateral…` : 'Preparing borrow transaction…')
        try {
          if (needsSupplyStep) {
            await assertPoolBalance(walletAddress, spendingAsset.address, inputDecimals, 'borrowAction', amount)
            const step = {
              previousBalance: aaveCollateralBalances?.[activeAaveCollateral!.reserveId!] ?? 0,
              reserveId: activeAaveCollateral!.reserveId!,
              symbol: collateralSymbol,
              amount: amount.trim(),
            }
            const supplyRes = await executeAaveAction({
              provider,
              sender: walletAddress,
              action: 'supply',
              reserveId: activeAaveCollateral!.reserveId!,
              amount: amount.trim(),
              useAsCollateral: true,
              assetAddress: activeAaveCollateral!.address,
              spokeAddress: activeMarket?.spokeAddress ?? undefined,
              symbol: collateralSymbol,
              onBroadcast: txHash => {
                const pending = { ...step, txHash, confirmed: false }
                localStorage.setItem(recoveryKey, JSON.stringify(pending))
                setAaveSuppliedStep(pending)
              },
              onStep: (label) => setStepText(`Collateral · ${label}`),
            })
            const confirmed = { ...step, txHash: supplyRes.txHash as `0x${string}`, confirmed: true }
            localStorage.setItem(recoveryKey, JSON.stringify(confirmed))
            setAaveSuppliedStep(confirmed)
            setBalanceRefreshTick(t => t + 1)
            await recordPoolAction({
              action: 'add_collateral', protocol: 'AAVE', productId: step.reserveId,
              name: activeMarket?.spokeName ?? 'Aave V4', wallet: walletAddress, symbol: collateralSymbol, result: supplyRes,
            })
            updateBroadcast(broadcastId, {
              status: 'info', badgeText: 'Step 1 complete', title: 'Collateral supplied', message: 'Review the refreshed borrowing limit and confirm the loan separately.',
            })
            onSuccess(supplyRes.txHash)
            return
          }

          setStepText('Preparing borrow transaction…')
          const res = await executeAaveAction({
            provider,
            sender: walletAddress,
            action: 'borrow',
            targetHf,
            reserveId: aaveReserveId,
            assetAddress: activeMarket?.loanAsset.address,
            spokeAddress: activeMarket?.spokeAddress ?? undefined,
            symbol: loanSymbol,
            amount: aaveComputedBorrowStr,
            onStep: (label) => setStepText(needsSupplyStep ? `Borrow · ${label}` : label),
          })
          const result: BorrowWriteResult = {
            txHash: res.txHash,
            explorerUrl: res.explorerUrl,
            amount: res.amount,
            status: 'success',
          }
          updateBroadcast(broadcastId, {
            type: 'pool',
            title: `${actionTitle} confirmed`,
            status: 'success',
            badgeText: 'Confirmed',
            details: buildBorrowBroadcastDetails({
              collateralSymbol,
              loanSymbol,
              tokenSymbol: loanSymbol,
            token: loanToken,
              amount: result.amount,
              protocol: 'AAVE',
              txHash: result.txHash,
              explorerUrl: result.explorerUrl,
            }),
          })
          setReceipt(await recordPoolAction({
            action: 'borrow', protocol: 'AAVE', productId: aaveReserveId,
            name: activeMarket?.spokeName ?? 'Aave V4', wallet: walletAddress, symbol: loanSymbol, result,
          }))
          setAmount('')
          localStorage.removeItem(recoveryKey)
          setAaveSuppliedStep(null)
          onSuccess(result.txHash)
        } catch (err: any) {
          if (err instanceof PreviousTransaction) {
            setBalanceRefreshTick(t => t + 1)
            setAmount('')
            setError(err.message)
            updateBroadcast(broadcastId, { status: 'info', title: 'Previous transaction checked', message: err.message })
            onSuccess()
            return
          }
          if (err instanceof PendingTransaction) {
            setError(err.message)
            updateBroadcast(broadcastId, { status: 'pending', title: 'Confirmation pending', message: err.message })
            return
          }
          const normalized = normalizeAppError(err)
          setError(normalized.message)
          updateBroadcast(broadcastId, {
            type: 'pool',
            title: normalized.isCanceled ? 'Transaction Canceled' : 'Borrow Failed',
            status: normalized.isCanceled ? 'canceled' : 'failed',
            badgeText: normalized.isCanceled ? 'Canceled' : 'Failed',
            message: formatBroadcastErrorMessage(normalized),
            details: buildBorrowBroadcastDetails({
              collateralSymbol,
              loanSymbol,
              tokenSymbol: loanSymbol,
            token: loanToken,
              amount: aaveComputedBorrowStr,
              protocol: 'AAVE',
            }),
          })
        } finally {
          setIsSubmitting(false)
          setStepText(null)
        }
        return
      }

      if (!aaveDebt || aaveBorrowPosition?.canRepay === false) return
      if (!isAaveMaxRepay && numericAmount <= 0) {
        setError('Enter an amount greater than 0.')
        return
      }
      if (aaveExceedsLimit) {
        setError(`Entered amount exceeds your ${loanSymbol} wallet balance.`)
        return
      }
      const displayAmt = isAaveMaxRepay ? 'MAX' : amount.trim()
      const actionTitle = `Repaying ${displayAmt} ${loanSymbol}`
      const broadcastId = addBroadcast({
        type: 'pool',
        title: `${actionTitle}...`,
        status: 'pending',
        badgeText: 'Pending',
        details: buildBorrowBroadcastDetails({
          collateralSymbol: aaveCollaterals[0]?.symbol || 'Spoke',
          loanSymbol,
          tokenSymbol: loanSymbol,
            token: loanToken,
          amount: displayAmt,
          protocol: 'AAVE',
        }),
      })
      setIsSubmitting(true)
      setStepText('Preparing transaction…')
      try {
        await assertPoolBalance(walletAddress, spendingAsset.address, inputDecimals, 'borrowAction', amount)
        const res = await executeAaveAction({
          provider,
          sender: walletAddress,
          action: 'repay',
          reserveId: aaveReserveId,
            assetAddress: activeMarket?.loanAsset.address,
            spokeAddress: activeMarket?.spokeAddress ?? undefined,
            symbol: loanSymbol,
          amount: amount.trim(),
          max: isAaveMaxRepay,
          onStep: (label) => setStepText(label),
        })
        const result: BorrowWriteResult = {
          txHash: res.txHash,
          explorerUrl: res.explorerUrl,
          amount: res.amount,
          status: 'success',
        }
        updateBroadcast(broadcastId, {
          type: 'pool',
          title: `${actionTitle} confirmed`,
          status: 'success',
          badgeText: 'Confirmed',
          details: buildBorrowBroadcastDetails({
            collateralSymbol: aaveCollaterals[0]?.symbol || 'Spoke',
            loanSymbol,
            tokenSymbol: loanSymbol,
            token: loanToken,
            amount: result.amount,
            protocol: 'AAVE',
            txHash: result.txHash,
            explorerUrl: result.explorerUrl,
          }),
        })
        setReceipt(await recordPoolAction({
          action: 'repay', protocol: 'AAVE', productId: aaveReserveId,
          name: activeMarket?.spokeName ?? 'Aave V4', wallet: walletAddress, symbol: loanSymbol, result,
        }))
        setAmount('')
        setAaveUseMax(false)
        setBalanceRefreshTick(t => t + 1)
        onSuccess(result.txHash)
      } catch (err: any) {
        if (err instanceof PreviousTransaction) {
          setBalanceRefreshTick(t => t + 1)
          setAmount('')
          setError(err.message)
          updateBroadcast(broadcastId, { status: 'info', title: 'Previous transaction checked', message: err.message })
          onSuccess()
          return
        }
        if (err instanceof PendingTransaction) {
          setError(err.message)
          updateBroadcast(broadcastId, { status: 'pending', title: 'Confirmation pending', message: err.message })
          return
        }
        const normalized = normalizeAppError(err)
        setError(normalized.message)
        updateBroadcast(broadcastId, {
          type: 'pool',
          title: normalized.isCanceled ? 'Transaction Canceled' : 'Repay Failed',
          status: normalized.isCanceled ? 'canceled' : 'failed',
          badgeText: normalized.isCanceled ? 'Canceled' : 'Failed',
          message: formatBroadcastErrorMessage(normalized),
          details: buildBorrowBroadcastDetails({
            collateralSymbol: aaveCollaterals[0]?.symbol || 'Spoke',
            loanSymbol,
            tokenSymbol: loanSymbol,
            token: loanToken,
            amount: displayAmt,
            protocol: 'AAVE',
          }),
        })
      } finally {
        setIsSubmitting(false)
        setStepText(null)
      }
      return
    }
    if (needsAmount && numericAmount <= 0) {
      setError('Enter an amount greater than 0.')
      return
    }
    if (exceedsCollateralBalance) {
      setError(`Entered amount exceeds your ${collateralSymbol} wallet balance.`)
      return
    }
    if (localStorage.getItem(batchKey)) {
      setBatchId(localStorage.getItem(batchKey)!)
      return
    }
    if (isMarketMode && (!current?.data.allowed || current.until <= Date.now())) {
      setError('Wait for a current quote within your collateral and health limits.')
      return
    }
    if (isMarketMode && (!computedBorrowStr || computedBorrowNum <= 0)) {
      setError('Enter a larger collateral amount to calculate a valid borrow quote.')
      return
    }

    const actionTitle = isMarketMode
      ? `Borrowing ${computedBorrowStr} ${loanSymbol}`
      : loanAction === 'repay'
        ? `Repaying ${amount} ${loanSymbol}`
        : loanAction === 'collateral'
          ? `Adding ${amount} ${collateralSymbol} collateral`
          : `Closing ${collateralSymbol}/${loanSymbol} loan`

    const pendingAmount = isMarketMode
      ? computedBorrowStr
      : needsAmount
        ? amount.trim()
        : activeLoan?.borrowedAmount || '0'
    const broadcastTokenSymbol = isMarketMode ? loanSymbol : activeTokenSymbol
    const marketProtocol = activeMarket?.protocol

    const broadcastId = addBroadcast({
      type: 'pool',
      title: `${actionTitle}...`,
      status: 'pending',
      badgeText: 'Pending',
      details: buildBorrowBroadcastDetails({
        collateralSymbol,
        loanSymbol,
        tokenSymbol: broadcastTokenSymbol,
        token: isMarketMode ? loanToken : activeToken,
        amount: pendingAmount,
        protocol: marketProtocol,
      }),
    })

    setIsSubmitting(true)
    try {
      await assertPoolBalance(walletAddress, spendingAsset.address, inputDecimals, 'borrowAction',
        needsAmount ? amount : debtLimit ?? '')
      let result: BorrowWriteResult
      if (isMarketMode) {
        if (!hasMorphoConsent(walletAddress)) {
          throw new Error('Accept the Morpho terms before signing.')
        }
        if (Number.isFinite(target.market.liquidityAmount) && computedBorrowNum > target.market.liquidityAmount) {
          throw new Error(`Requested borrow exceeds available ${loanSymbol} market liquidity.`)
        }
        const preChainId = await (provider as any).request({ method: 'eth_chainId' })
        if (Number(preChainId) !== 5042) {
          throw new Error('Switch to Arc Mainnet (chain 5042) before borrowing.')
        }
        const fresh = await reviewBorrow(walletAddress, target.market, computedBorrowStr, amount, targetHf)
        const [accounts, chainId] = await Promise.all([
          (provider as any).request({ method: 'eth_accounts' }) as Promise<string[]>,
          (provider as any).request({ method: 'eth_chainId' }) as Promise<string>,
        ])
        if (accounts?.[0]?.toLowerCase() !== walletAddress.toLowerCase() || Number(chainId) !== 5042 ||
            activeReviewKey.current !== reviewKey || !current || !fresh.allowed || current.until <= Date.now() || JSON.stringify(fresh) !== JSON.stringify(current.data)) {
          setReview(null)
          setQuoteVersion(v => v + 1)
          throw new Error('Account, network, or quote changed. Review the amount again.')
        }
        const intentSig = JSON.stringify([walletAddress.toLowerCase(), target.market.marketId, amount.trim(), computedBorrowStr, targetHf])
        if (borrowIntentKeyRef.current?.signature !== intentSig) {
          borrowIntentKeyRef.current = { signature: intentSig, key: crypto.randomUUID() }
        }
        result = await executeBorrow({
          slippageBps: 0,
          provider: poolWallet(provider, walletAddress, 'MORPHO'),
          marketId: target.market.marketId,
          borrowAmount: computedBorrowStr,
          idempotencyKey: borrowIntentKeyRef.current.key,
          chain: 'Arc',
        })
      } else if (loanAction === 'repay') {
        result = await executeRepay({
          provider: poolWallet(provider, walletAddress, 'MORPHO'),
          loanId: activeLoan!.loanId,
          repayAmount: amount.trim(),
          chain: 'Arc',
        })
      } else if (loanAction === 'collateral') {
        result = await executeAddCollateral({
          provider: poolWallet(provider, walletAddress, 'MORPHO'),
          loanId: activeLoan!.loanId,
          collateralAmount: amount.trim(),
          chain: 'Arc',
        })
      } else {
        if (!activeMarket) throw new Error('Loan asset unavailable.')
        const maxPayment = await closeQuoteLimit(activeLoan!.loanId, activeMarket)
        await assertPoolBalance(walletAddress, spendingAsset.address, inputDecimals, 'borrowAction', maxPayment)
        result = await executeCloseLoan({
          provider: poolWallet(provider, walletAddress, 'MORPHO'),
          loanId: activeLoan!.loanId,
          chain: 'Arc',
        })
      }

      const isCloseLoan = !isMarketMode && loanAction === 'close'
      if (!isConfirmedBorrow(result, isCloseLoan)) {
        const pending = result.status === 'submitted'
        if (pending && result.batchId) {
          localStorage.setItem(batchKey, result.batchId)
          setBatchId(result.batchId)
        }
        const message = pending ? 'Check your wallet before retrying. Batch ' + result.batchId
          : result.residual && result.closed === false ? 'Loan still open. Remaining: ' + result.residual
          : 'Receipt details unavailable. Do not retry. Check your position. ' + result.txHash
        updateBroadcast(broadcastId, { title: pending ? 'Confirmation pending' : 'Review position', badgeText: pending ? 'Pending' : 'Review',
          status: pending ? 'pending' : 'info', message })
        setError(message)
        setAmount('')
        onSuccess()
        return
      }

      const confirmedResult = result

      updateBroadcast(broadcastId, {
        type: 'pool',
        title: `${actionTitle} confirmed`,
        status: 'success',
        badgeText: 'Confirmed',
        details: buildBorrowBroadcastDetails({
          collateralSymbol,
          loanSymbol,
          tokenSymbol: broadcastTokenSymbol,
        token: isMarketMode ? loanToken : activeToken,
          amount: confirmedResult.amount,
          protocol: marketProtocol,
          txHash: confirmedResult.txHash,
          explorerUrl: confirmedResult.explorerUrl,
        }),
      })

      setBalanceRefreshTick(t => t + 1)
      setReceipt(await recordPoolAction({
        action: isMarketMode ? 'borrow' : loanAction === 'collateral' ? 'add_collateral' :
          loanAction === 'close' ? 'close_loan' : 'repay',
        protocol: 'MORPHO', productId: activeMarket?.marketId ?? activeLoan!.marketId,
        loanId: confirmedResult.loanId ?? activeLoan?.loanId,
        name: `${collateralSymbol} / ${loanSymbol}`, wallet: walletAddress,
        symbol: broadcastTokenSymbol, result: confirmedResult,
      }))
      borrowIntentKeyRef.current = null
      setAmount('')
      onSuccess(confirmedResult.txHash)
    } catch (err: any) {
      if (err instanceof PendingTransaction) {
        setError(err.message)
        updateBroadcast(broadcastId, { status: 'pending', title: 'Confirmation pending', message: err.message })
        return
      }
      const normalized = normalizeAppError(err)
      setError(normalized.message)
      const failedTitle = isMarketMode
        ? 'Borrow Failed'
        : loanAction === 'repay'
          ? 'Repay Failed'
          : loanAction === 'collateral'
            ? 'Add Collateral Failed'
            : 'Close Loan Failed'
      updateBroadcast(broadcastId, {
        type: 'pool',
        title: normalized.isCanceled ? 'Transaction Canceled' : failedTitle,
        status: normalized.isCanceled ? 'canceled' : 'failed',
        badgeText: normalized.isCanceled ? 'Canceled' : 'Failed',
        message: formatBroadcastErrorMessage(normalized),
        details: buildBorrowBroadcastDetails({
          collateralSymbol,
          loanSymbol,
          tokenSymbol: broadcastTokenSymbol,
        token: isMarketMode ? loanToken : activeToken,
          amount: pendingAmount,
          protocol: marketProtocol,
        }),
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  return createPortal(
    <div
      data-arcis-surface="light"
      className="fixed inset-0 z-[50050] flex items-center justify-center p-4 overflow-y-auto"
      {...dialog}
      role="dialog"
      aria-modal="true"
      aria-label={`${loanSymbol} backed by ${collateralSymbol} Borrow actions`}
    >
      <div
        className="fixed inset-0 backdrop-blur-md"
        style={{ backgroundColor: 'var(--v2-scrim)' }}
        onClick={() => {
          if (!isSubmitting) onClose()
        }}
        aria-hidden="true"
      />

      <div className="pool-dialog modal-unzoom-100 relative w-full max-w-[880px] my-auto max-h-[calc(100vh-2rem)] overflow-y-auto rounded-2xl p-5 sm:p-6 z-10">
        {/* ── Header (Unified Market Hero - Minimal) ── */}
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-[var(--v2-border)]">
          <div className="min-w-0 space-y-2">
            <h3 className="flex items-center gap-2.5 flex-wrap text-xl sm:text-2xl font-semibold text-[var(--v2-ink)] tracking-[-0.02em] leading-none">
              <span className="inline-flex items-center gap-2 min-w-0">
                <TokenCircle token={loanToken} size={34} />
                <span>{loanSymbol}</span>
              </span>
              {isAave ? (
                aaveCollaterals.length > 0 && (
                  <>
                    <span
                      aria-hidden="true"
                      className="inline-block w-px h-5 sm:h-6 shrink-0 bg-[var(--v2-border-strong)]"
                    />
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <span className="inline-flex items-center -space-x-2">
                        {aaveCollaterals.slice(0, 3).map((c) => (
                          <TokenCircle key={c.reserveId ?? c.symbol} token={c} size={34} ring />
                        ))}
                      </span>
                      <span className="truncate">
                        {aaveCollaterals.map((c) => c.symbol).join(' · ')}
                      </span>
                    </span>
                  </>
                )
              ) : (
                <>
                  <span
                    aria-hidden="true"
                    className="inline-block w-px h-5 sm:h-6 shrink-0 bg-[var(--v2-border-strong)]"
                  />
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <TokenCircle token={collateralToken} size={34} />
                    <span>{collateralSymbol}</span>
                  </span>
                </>
              )}
            </h3>

            <div className="flex items-center gap-x-4 gap-y-1.5 flex-wrap text-[11px] text-[var(--v2-ink-muted)]">
              {displayCopyId && (
                <button
                  type="button"
                  onClick={() => void handleCopyMarketId()}
                  className="inline-flex items-center gap-1.5 font-medium text-[var(--v2-ink)] hover:text-[var(--v2-accent-hover)] transition-colors cursor-pointer rounded-sm v2-focus-ring"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  <span>{shortAddress(displayCopyId)}</span>
                  {copiedId ? <Check size={12} className="text-[var(--v2-mainnet-text)]" /> : <Copy size={12} />}
                </button>
              )}

              <TokenContract token={loanToken} />
              {(!isAave || activeAaveCollateral) && <TokenContract token={collateralToken} />}

              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--v2-ink)]">
                <ChainIcon chainKeyOrIconId={networkName} name={networkName} size={15} />
                <span>{networkName}</span>
              </span>

              {!isMarketMode && (
                <span>Manage active loan · #{activeLoan!.loanId.slice(0, 8)}</span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close modal"
            className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors cursor-pointer shrink-0 v2-focus-ring"
          >
            <X size={16} />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_396px] gap-5 pt-5 items-start">
            {/* ── LEFT COLUMN: Compact Market Context ── */}
            <div className="space-y-3.5 min-w-0">
              {/* 2×2 KPI Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl p-3.5 bg-[var(--v2-surface-subtle)]/75 border border-[var(--v2-border)]">
                  <div className="text-[11px] font-medium text-[var(--v2-ink-muted)]">
                    {showDebtKpi ? 'Your Debt' : 'Outstanding Loans'}
                  </div>
                  <div className="text-xl font-semibold text-[var(--v2-ink)] mt-1 v2-tabular">
                    {!isMarketMode
                      ? formatAssetAmount(activeLoan?.borrowedNumber, loanSymbol)
                      : isAave && aaveAction === 'repay' && aaveDebt > 0
                        ? formatAssetAmount(aaveDebt, loanSymbol)
                        : outstandingUsd !== null
                          ? formatCompactUsd(outstandingUsd)
                          : formatCompactAmount(activeMarket?.totalBorrowedAmount)}
                  </div>
                  <div className="text-[11px] v2-tabular mt-0.5 text-[var(--v2-ink-muted)]">
                    {!isMarketMode
                      ? `Col: ${formatAssetAmount(activeLoan?.collateralNumber, collateralSymbol)}`
                      : isAave && aaveAction === 'repay' && aaveDebt > 0
                        ? aaveBorrowPosition?.debtUsd != null && Number.isFinite(aaveBorrowPosition.debtUsd)
                          ? `≈ ${formatCompactUsd(aaveBorrowPosition.debtUsd)}`
                          : `Spoke · ${activeMarket?.spokeName || 'Main'}`
                        : formatAssetAmount(activeMarket?.totalBorrowedAmount, loanSymbol)}
                  </div>
                </div>

                <div className="rounded-xl p-3.5 bg-[var(--v2-surface-subtle)]/75 border border-[var(--v2-border)]">
                  <div className="text-[11px] font-medium text-[var(--v2-ink-muted)]">
                    {isAave ? 'Hub liquidity' : 'Total Liquidity'}
                  </div>
                  <div className="text-xl font-semibold text-[var(--v2-ink)] mt-1 v2-tabular">
                    {totalLiquidityUsd !== null
                      ? formatCompactUsd(totalLiquidityUsd)
                      : formatCompactAmount(activeMarket?.totalLiquidityAmount)}
                  </div>
                  <div className="text-[11px] v2-tabular mt-0.5 text-[var(--v2-ink-muted)]">
                    {formatAssetAmount(activeMarket?.totalLiquidityAmount, loanSymbol)}
                  </div>
                </div>

                <div className="rounded-xl p-3.5 bg-[var(--v2-surface-subtle)]/75 border border-[var(--v2-border)]">
                  <div className="text-[11px] font-medium text-[var(--v2-ink-muted)]">
                    {hasBorrowRate6h ? 'Borrow Rate (6h)' : 'Borrow Rate (Instant)'}
                  </div>
                  <div className="text-xl font-semibold text-[var(--v2-ink)] mt-1 v2-tabular">
                    {formatPct(hasBorrowRate6h ? activeMarket?.borrowRate6h : instantBorrowApy)}
                  </div>
                  <div className="text-[11px] v2-tabular mt-0.5 text-[var(--v2-ink-muted)]">
                    {hasBorrowRate6h ? `Instant: ${formatPct(instantBorrowApy)}` : '6h avg: —'}
                  </div>
                </div>

                <div className="rounded-xl p-3.5 bg-[var(--v2-surface-subtle)]/75 border border-[var(--v2-border)]">
                  <div className="text-[11px] font-medium text-[var(--v2-ink-muted)]">
                    Lend Rate (6h)
                  </div>
                  <div
                    className="text-xl font-semibold mt-1 v2-tabular"
                    style={{ color: activeMarket?.lendRate6h != null ? 'var(--v2-mainnet-text)' : 'var(--v2-ink-muted)' }}
                  >
                    {formatPct(activeMarket?.lendRate6h)}
                  </div>
                  <div className="text-[11px] mt-0.5 text-[var(--v2-ink-muted)]">
                    Variable avg
                  </div>
                </div>
              </div>

              {/* Compact Tabs: Overview | Rates | Risk */}
              <div
                role="tablist"
                onKeyDown={tabs.onKeyDown}
                aria-label="Market details"
                className="grid grid-cols-3 p-1 rounded-full bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)]"
              >
                {([
                  { id: 'overview', label: 'Overview' },
                  { id: 'rates', label: 'Rates' },
                  { id: 'risk', label: 'Risk' },
                ] as const).map((tab) => {
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      {...tabs.tab(tab.id)}
                      onClick={() => setInfoTab(tab.id)}
                      className="pool-tab py-1.5 rounded-full text-xs font-semibold transition-[background-color,border-color,color] duration-150 cursor-pointer v2-focus-ring"
                    >
                      {tab.label}
                    </button>
                  )
                })}
              </div>

              {(['overview', 'rates', 'risk'] as const).map(id =>
                id !== infoTab && <div key={id} {...tabs.panel(id)} />)}
              {/* Tab Content Card */}
              <div
                {...tabs.panel(infoTab)}
                className="rounded-xl p-4 space-y-2.5 text-xs bg-[#F7FAFF] border border-[var(--v2-border)]"
              >
                {infoTab === 'overview' && (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--v2-ink-muted)]">
                        {isAave ? (hasAaveWeightedCf ? 'Weighted CF' : 'Collateral Factor') : 'LLTV'}
                      </span>
                      <span className="v2-tabular font-semibold text-[var(--v2-accent-hover)]">
                        {isAave ? aaveCfDisplay : formatPct(activeMarket?.lltv, 2)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--v2-ink-muted)]">Utilization</span>
                      <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                        {formatPct(activeMarket?.utilization, 2)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--v2-ink-muted)]">{isAave ? 'Reserve borrowable' : 'Market Liquidity'}</span>
                      <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                        {activeMarket
                          ? `${formatAssetAmount(activeMarket.liquidityAmount, loanSymbol)}${marketLiquidityUsd !== null && Number.isFinite(activeMarket.liquidityAmount) ? ` (${formatCompactUsd(marketLiquidityUsd)})` : ''}`
                          : '—'}
                      </span>
                    </div>
                    {isAave ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--v2-ink-muted)]">Spoke</span>
                          <span className="v2-tabular font-semibold text-[var(--v2-accent-hover)]">
                            {activeMarket?.spokeName || 'Main'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--v2-ink-muted)]">Reserve supply</span>
                          <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                            {activeMarket?.reserveSupplyAmount != null
                              ? `${formatCompactAmount(activeMarket.reserveSupplyAmount)} ${loanSymbol}${activeMarket.reserveSupplyUsd != null ? ` (${formatCompactUsd(activeMarket.reserveSupplyUsd)})` : ''}`
                              : '—'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--v2-ink-muted)]">Spoke Contract</span>
                          {activeMarket?.spokeAddress && /^0x[a-fA-F0-9]{40}$/.test(activeMarket.spokeAddress) ? (
                            <a
                              href={getExplorerAddressUrl('Arc', activeMarket.spokeAddress, 'mainnet')}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[var(--v2-accent-hover)] hover:underline rounded-sm v2-focus-ring"
                              style={{ fontFamily: 'var(--v2-font-mono)' }}
                            >
                              <span>{shortAddress(activeMarket.spokeAddress)}</span>
                              <ExternalLink size={11} />
                            </a>
                          ) : (
                            <span className="text-[var(--v2-ink-muted)]">—</span>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--v2-ink-muted)]">Reallocatable Liquidity</span>
                          <span className="v2-tabular font-semibold text-[var(--v2-accent-hover)]">
                            {activeMarket?.reallocatableLiquidityAmount != null
                              ? `${formatCompactAmount(activeMarket.reallocatableLiquidityAmount)} ${loanSymbol}`
                              : '—'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--v2-ink-muted)]">Total Collateral</span>
                          <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                            {activeMarket?.totalCollateralAmount != null
                              ? `${formatCompactAmount(activeMarket.totalCollateralAmount)} ${collateralSymbol}${totalCollateralUsd !== null ? ` (${formatCompactUsd(totalCollateralUsd)})` : ''}`
                              : '—'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--v2-ink-muted)]">Oracle Contract</span>
                          {activeMarket?.oracleAddress ? (
                            <a
                              href={getExplorerAddressUrl('Arc', activeMarket.oracleAddress, 'mainnet')}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[var(--v2-accent-hover)] hover:underline rounded-sm v2-focus-ring"
                              style={{ fontFamily: 'var(--v2-font-mono)' }}
                            >
                              <span>{shortAddress(activeMarket.oracleAddress)}</span>
                              <ExternalLink size={11} />
                            </a>
                          ) : (
                            <span className="text-[var(--v2-ink-muted)]">—</span>
                          )}
                        </div>
                      </>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--v2-ink-muted)]">Created On</span>
                      {isAave && activeMarket?.creationTimestamp ? (
                        <Tooltip
                          surface="light"
                          portal
                          content="First indexed Aave V4 hub asset snapshot (approx.)."
                          position="top"
                          maxWidth={220}
                        >
                          <span
                            tabIndex={0}
                            className="v2-tabular font-semibold text-[var(--v2-ink)] underline decoration-dotted decoration-[var(--v2-ink-muted)]/60 underline-offset-2 cursor-help rounded-sm v2-focus-ring"
                          >
                            {formatUtcDate(activeMarket.creationTimestamp)}
                          </span>
                        </Tooltip>
                      ) : (
                        <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                          {formatUtcDate(activeMarket?.creationTimestamp)}
                        </span>
                      )}
                    </div>
                  </>
                )}

                {infoTab === 'rates' && (
                  <div className="space-y-2.5">
                    <div
                      className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider pb-1.5 border-b border-[var(--v2-border)] text-[var(--v2-ink-muted)]"
                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                    >
                      <span>Window</span>
                      <div className="grid grid-cols-2 gap-6 text-right w-32">
                        <span>Borrow</span>
                        <span>Lend</span>
                      </div>
                    </div>
                    {([
                      ['Instant', instantBorrowApy, finiteOrNull(activeMarket?.lendApy)],
                      ['6h Avg', activeMarket?.borrowRate6h, activeMarket?.lendRate6h],
                      ['24h Avg', activeMarket?.borrowRate24h, activeMarket?.lendRate24h],
                      ['7D Avg', activeMarket?.borrowRate7d, activeMarket?.lendRate7d],
                      ['30D Avg', activeMarket?.borrowRate30d, activeMarket?.lendRate30d],
                    ] as const).map(([label, bRate, lRate]) => (
                      <div key={label} className="flex items-center justify-between">
                        <span className="text-[var(--v2-ink-muted)]">{label}</span>
                        <div className="grid grid-cols-2 gap-6 text-right w-32 v2-tabular">
                          <span className="font-semibold text-[var(--v2-ink)]">{formatPct(bRate)}</span>
                          <span
                            className="font-semibold"
                            style={{ color: lRate != null ? 'var(--v2-mainnet-text)' : 'var(--v2-ink-muted)' }}
                          >
                            {formatPct(lRate)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {infoTab === 'risk' && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--v2-ink-muted)]">
                        {isAave ? (hasAaveWeightedCf ? 'Weighted Collateral Factor' : 'Collateral Factor') : 'Liquidation LTV'}
                      </span>
                      <span className="v2-tabular font-semibold text-[var(--v2-accent-hover)]">
                        {isAave ? aaveCfDisplay : formatPct(activeMarket?.lltv, 2)}
                      </span>
                    </div>
                    {isAave ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--v2-ink-muted)]">Spoke Contract</span>
                          {activeMarket?.spokeAddress && /^0x[a-fA-F0-9]{40}$/.test(activeMarket.spokeAddress) ? (
                            <a
                              href={getExplorerAddressUrl('Arc', activeMarket.spokeAddress, 'mainnet')}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[var(--v2-accent-hover)] hover:underline rounded-sm v2-focus-ring"
                              style={{ fontFamily: 'var(--v2-font-mono)' }}
                            >
                              <span>{shortAddress(activeMarket.spokeAddress)}</span>
                              <ExternalLink size={11} />
                            </a>
                          ) : (
                            <span className="text-[var(--v2-ink-muted)]">—</span>
                          )}
                        </div>
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[var(--v2-ink-muted)]">Accepted Collateral</span>
                          {aaveCollaterals.length > 0 ? (
                            <div className="flex flex-wrap justify-end gap-1.5">
                              {aaveCollaterals.map((c) => (
                                <span
                                  key={c.reserveId ?? c.symbol}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] border border-[var(--v2-border)]"
                                >
                                  <TokenCircle token={c} size={20} />
                                  <span>{c.symbol}</span>
                                  {c.collateralFactor != null && (
                                    <span className="v2-tabular text-[var(--v2-accent-hover)]">
                                      {formatPct(c.collateralFactor, 2)}
                                    </span>
                                  )}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[var(--v2-ink-muted)]">None</span>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--v2-ink-muted)]">Oracle Contract</span>
                          {activeMarket?.oracleAddress ? (
                            <a
                              href={getExplorerAddressUrl('Arc', activeMarket.oracleAddress, 'mainnet')}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[var(--v2-accent-hover)] hover:underline rounded-sm v2-focus-ring"
                              style={{ fontFamily: 'var(--v2-font-mono)' }}
                            >
                              <span>{shortAddress(activeMarket.oracleAddress)}</span>
                              <ExternalLink size={11} />
                            </a>
                          ) : (
                            <span className="text-[var(--v2-ink-muted)]">—</span>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--v2-ink-muted)]">Trusted Curators</span>
                          {trustedBy.length > 0 ? (
                            <span className="inline-flex items-center -space-x-1.5 hover:space-x-1 transition-[gap] duration-300 ease-out">
                              {trustedBy.map((c, index) => (
                                <span
                                  key={c.name}
                                  title={c.name}
                                  className="relative transition-transform duration-200 ease-out rounded-full ring-2 ring-[var(--v2-surface-solid)] shadow-sm hover:scale-125 hover:z-30 cursor-pointer shrink-0"
                                  style={{ zIndex: trustedBy.length + 1 - index }}
                                >
                                  {c.imageUrl ? (
                                    <img
                                      src={c.imageUrl}
                                      alt={c.name}
                                      className="w-5 h-5 rounded-full object-cover bg-[var(--v2-surface-subtle)] block"
                                    />
                                  ) : (
                                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[9px] font-semibold bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]">
                                      {(c.name[0] || '?').toUpperCase()}
                                    </span>
                                  )}
                                </span>
                              ))}
                            </span>
                          ) : (
                            <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                              None indexed
                            </span>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* ── RIGHT COLUMN: Unified Action Panel ── */}
            <form onSubmit={handleSubmit} className="space-y-3 min-w-0">
              {!isEvmSignerReady && (
                <p
                  className="text-xs px-3 py-2 rounded-lg border"
                  role="status"
                  style={{
                    color: 'var(--v2-testnet)',
                    background: 'var(--v2-testnet-soft)',
                    borderColor: 'rgba(163, 81, 10, 0.22)',
                  }}
                >
                  Connect an EVM browser wallet to sign on Arc. Passkey and Circle wallets cannot sign here.
                </p>
              )}
              {/* Aave V4 Borrow / Repay Switcher */}
              {isAave && (
                <div className="space-y-2.5">
                  {aaveDebt > 0 && (
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[var(--v2-ink-muted)]" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                        Spoke · {activeMarket?.spokeName || 'Main'}
                      </span>
                      <span
                        className="px-2 py-0.5 rounded-full text-[10px] font-semibold v2-tabular bg-[var(--v2-surface-subtle)]"
                        style={{
                          fontFamily: 'var(--v2-font-mono)',
                          color: hfColor,
                          border: `1px solid ${hfColor}`,
                        }}
                      >
                        HF: {formatHealthFactor(aaveSpokePosition?.healthFactor)}
                      </span>
                    </div>
                  )}
                  <div className="grid grid-cols-2 p-1 rounded-full bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)]">
                    {(['borrow', 'repay'] as const).map((tab) => {
                      const active = aaveAction === tab
                      return (
                        <button
                          key={tab}
                          type="button"
                          disabled={tab === 'borrow' ? activeMarket?.canBorrow === false : !aaveDebt || aaveBorrowPosition?.canRepay === false}
                          onClick={() => {
                            if (isSubmitting || (aaveSuppliedStep && tab === 'borrow')) return
                            setAaveAction(tab)
                            setAmount('')
                            setAaveUseMax(false)

                            setError(null)
                          }}
                          className="py-1.5 rounded-full text-xs font-semibold capitalize transition-[background-color,border-color,color] duration-150 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed v2-focus-ring"
                          style={{
                            color: active ? 'var(--v2-accent-hover)' : 'var(--v2-ink-muted)',
                            background: active ? 'var(--v2-surface-solid)' : 'transparent',
                            border: active ? '1px solid rgba(11, 83, 191, 0.18)' : '1px solid transparent',
                            boxShadow: active ? '0 2px 6px -2px rgba(11, 26, 51, 0.12)' : 'none',
                          }}
                        >
                          {tab}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Active Loan Mode Switcher (Morpho) */}
              {!isAave && !isMarketMode && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[var(--v2-ink-muted)]" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                      Loan #{activeLoan!.loanId.slice(0, 8)}
                    </span>
                    <span
                      className="px-2 py-0.5 rounded-full text-[10px] font-semibold v2-tabular bg-[var(--v2-surface-subtle)]"
                      style={{
                        fontFamily: 'var(--v2-font-mono)',
                        color: hfColor,
                        border: `1px solid ${hfColor}`,
                      }}
                    >
                      HF: {formatHealthFactor(activeLoan?.healthFactor)}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 p-1 rounded-full bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)]">
                    {([
                      { id: 'repay', label: 'Repay' },
                      { id: 'collateral', label: 'Add Collateral' },
                      { id: 'close', label: 'Close Loan' },
                    ] as const).map((tab) => {
                      const active = loanAction === tab.id
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            setLoanAction(tab.id)
                            setAmount('')

                            setError(null)
                          }}
                          className="py-1.5 rounded-full text-xs font-semibold transition-[background-color,border-color,color] duration-150 cursor-pointer v2-focus-ring"
                          style={{
                            color: active ? 'var(--v2-accent-hover)' : 'var(--v2-ink-muted)',
                            background: active ? 'var(--v2-surface-solid)' : 'transparent',
                            border: active ? '1px solid rgba(11, 83, 191, 0.18)' : '1px solid transparent',
                            boxShadow: active ? '0 2px 6px -2px rgba(11, 26, 51, 0.12)' : 'none',
                          }}
                        >
                          {tab.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Aave V4 Spoke Collateral Selector (when multiple collaterals exist) */}
              {isAaveBorrowMode && aaveCollaterals.length > 1 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[var(--v2-ink-muted)]">
                    Collateral Asset
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    {aaveCollaterals.map((c, idx) => {
                      const active = c.symbol === collateralSymbol
                      return (
                        <button
                          key={c.reserveId ?? c.symbol}
                          type="button"
                          disabled={isSubmitting || Boolean(aaveSuppliedStep)}
                          onClick={() => {
                            setAaveCollateralIdx(idx)
                            setAmount('')

                            setError(null)
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-[background-color,border-color,color] duration-150 cursor-pointer disabled:opacity-50 v2-focus-ring"
                          style={{
                            color: active ? 'var(--v2-accent-hover)' : 'var(--v2-ink-muted)',
                            background: active ? 'var(--v2-accent-soft)' : 'var(--v2-surface-solid)',
                            border: active ? '1px solid rgba(11, 83, 191, 0.28)' : '1px solid var(--v2-border)',
                          }}
                        >
                          <TokenCircle token={c} size={20} />
                          <span>{c.symbol}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Step-1 Collateral Supplied Recovery Banner (Aave V4) */}
              {isAaveBorrowMode && aaveSuppliedStep && (
                <div className="flex items-start gap-2.5 p-3 rounded-xl text-xs bg-[var(--v2-mainnet-soft)] border border-[var(--v2-mainnet)]/25 text-[var(--v2-mainnet-text)]">
                  <Check size={14} className="shrink-0 mt-0.5" />
                  <span className="leading-relaxed">
                    {aaveSuppliedStep.amount} {aaveSuppliedStep.symbol} ·{' '}
                    <a
                      href={getExplorerTxUrl('Arc', aaveSuppliedStep.txHash, 'mainnet')}
                      target="_blank"
                      rel="noreferrer"
                      className="underline font-mono"
                    >
                      {shortAddress(aaveSuppliedStep.txHash)}
                    </a>
                    {!aaveSuppliedStep.confirmed ? ' Waiting for confirmation.' : awaitingCollateral ? ' Waiting for Aave to index the collateral.' : ' Review the updated amount and confirm to finish borrowing.'}
                  </span>
                </div>
              )}

              {aaveSuppliedStep?.confirmed && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="inline-flex items-center px-3 py-1.5 rounded-full bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] text-xs font-semibold text-[var(--v2-ink)] hover:bg-[var(--v2-accent-soft)] transition-colors cursor-pointer v2-focus-ring"
                    onClick={() => onManageCollateral?.(aaveSuppliedStep.reserveId)}
                  >
                    Manage collateral
                  </button>
                  {awaitingCollateral && (
                    <button
                      type="button"
                      disabled={isRefreshingCollateral || isSubmitting}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] text-xs font-semibold text-[var(--v2-ink)] hover:bg-[var(--v2-accent-soft)] transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed v2-focus-ring"
                      onClick={async () => {
                        setIsRefreshingCollateral(true)
                        setError(null)
                        try {
                          if (onRefresh) await onRefresh()
                          else onSuccess()
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Could not refresh Aave positions.')
                        } finally {
                          setIsRefreshingCollateral(false)
                        }
                      }}
                    >
                      <RefreshCw size={12} aria-hidden="true" className={isRefreshingCollateral ? 'arcis-spin' : ''} />
                      <span>{isRefreshingCollateral ? 'Refreshing…' : 'Refresh'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isSubmitting}
                    className="inline-flex items-center px-3 py-1.5 rounded-full bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] text-xs font-semibold text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-accent-soft)] transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed v2-focus-ring"
                    onClick={() => {
                      localStorage.removeItem(recoveryKey)
                      setAaveSuppliedStep(null)
                      setError(null)
                    }}
                  >
                    Dismiss
                  </button>
                </div>
              )}
              {/* Primary Editable Input Box */}
              {needsAmount || isAaveBorrowMode ? (
                <AssetInputPanel
                  surface="light"
                  label={
                    isAave
                      ? aaveAction === 'borrow'
                        ? 'Supply Collateral'
                        : `Repay ${loanSymbol}`
                      : isMarketMode
                        ? 'Supply Collateral'
                        : loanAction === 'repay'
                          ? 'Repay Debt'
                          : 'Supply Collateral'
                  }
                  amount={aaveSuppliedStep ? aaveSuppliedStep.amount : amount}
                  onAmountChange={handleAmountChange}
                  maxDecimals={inputDecimals}
                  placeholder="0.00"
                  tokenSymbol={activeTokenSymbol}
                  tokenIcon={resolveTokenIcon(activeToken)}
                  tokenListAvailable={false}
                  balance={!walletConnected ? undefined : primaryBalanceUnavailable ? '—' : cap.max}
                  onMaxClick={walletConnected && !primaryBalanceUnavailable && cap.cap > 0n && !aaveSuppliedStep ? () => handleQuickPercentage(100) : undefined}
                  quickPercentages={aaveSuppliedStep ? undefined : [25, 50, 75, 100]}
                  onSelectPercentage={aaveSuppliedStep ? undefined : handleQuickPercentage}
                  fiatEstimate={inputUsd !== null ? `≈ ${formatCompactUsd(inputUsd)} USD` : ''}
                  disabled={isSubmitting || spending.loading || Boolean(aaveSuppliedStep)}
                  readOnly={Boolean(aaveSuppliedStep)}
                  error={exceedsCollateralBalance || aaveExceedsLimit}
                  gasReserveNotice={maxReserveNotice}
                />
              ) : (
                <div className="rounded-xl p-4 space-y-2 text-xs bg-[#F7FAFF] border border-[var(--v2-border)]">
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--v2-ink-muted)]">Full Debt to Repay</span>
                    <span className="font-mono font-semibold text-[var(--v2-ink)] v2-tabular">
                      {activeLoan?.borrowedAmount ? `${activeLoan.borrowedAmount} ${loanSymbol}` : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--v2-ink-muted)]">Collateral Returned</span>
                    <span className="font-mono font-semibold text-[var(--v2-mainnet-text)] v2-tabular">
                      {activeLoan?.collateralAmount ? `${activeLoan.collateralAmount} ${collateralSymbol}` : '—'}
                    </span>
                  </div>
                  <p className="text-[11px] pt-2 border-t border-[var(--v2-border)] text-[var(--v2-ink-muted)]">
                    Repays 100% of principal + accrued interest and unlocks your full {collateralSymbol} collateral atomically.
                  </p>
                </div>
              )}

              {/* Paired Read-Only Borrow Quote Box (Morpho & Aave V4 Borrow Mode) */}
              {(isAaveBorrowMode || (!isAave && isMarketMode)) && (() => {
                const showHealthPresets = computedBorrowNum > 0
                const quoteUnavailable =
                  (numericAmount > 0 || Boolean(aaveSuppliedStep)) &&
                  !showHealthPresets &&
                  !(!isAave && isLoadingPreview)
                return (
                  <AssetInputPanel
                    surface="light"
                    label="Borrow"
                    amount={
                      showHealthPresets
                        ? computedBorrowStr
                        : quoteUnavailable
                          ? '—'
                          : '0.00'
                    }
                    readOnly={true}
                    isLoading={!isAave && isLoadingPreview}
                    placeholder="0.00"
                    tokenSymbol={loanSymbol}
                    tokenIcon={resolveTokenIcon(loanToken)}
                    tokenListAvailable={false}
                    headerRight={
                      <div
                        className="flex items-center gap-1.5 flex-wrap ml-auto"
                        aria-hidden={!showHealthPresets}
                      >
                        {HEALTH_PRESETS.map((preset, idx) => {
                          const active = targetHf === preset.hf
                          return (
                            <button
                              key={preset.hf}
                              type="button"
                              data-visible={showHealthPresets ? 'true' : 'false'}
                              aria-pressed={active}
                              disabled={isSubmitting || !showHealthPresets}
                              tabIndex={showHealthPresets ? undefined : -1}
                              onClick={() => setTargetHf(preset.hf)}
                              className="meridian-hf-chip inline-flex items-center justify-center min-h-[26px] px-2.5 py-0.5 rounded-full text-[11px] font-semibold v2-tabular whitespace-nowrap cursor-pointer v2-focus-ring"
                              style={{
                                fontFamily: 'var(--v2-font-sans)',
                                color: active ? 'var(--v2-accent-hover)' : 'var(--v2-ink-muted)',
                                background: active ? 'var(--v2-accent-soft)' : 'var(--v2-surface-solid)',
                                border: active ? '1px solid rgba(11, 83, 191, 0.28)' : '1px solid var(--v2-border)',
                                '--pct-delay': `${(HEALTH_PRESETS.length - 1 - idx) * 55}ms`,
                              } as React.CSSProperties}
                            >
                              {preset.label}
                            </button>
                          )
                        })}
                      </div>
                    }
                    balance={formatCompactAmount(activeMarket?.liquidityAmount)}
                    fiatEstimate={[
                      borrowPreviewUsd !== null ? `≈ ${formatCompactUsd(borrowPreviewUsd)} USD` : null,
                      (isAaveBorrowMode ? aaveBorrowQuote?.cappedByLiquidity : borrowEstimate?.cappedByLiquidity)
                        ? 'Capped by liquidity'
                        : null,
                    ].filter(Boolean).join(' · ')}
                    disabled={isSubmitting}
                  />
                )
              })()}

              {/* Unified Summary Rows */}
              <div className="rounded-xl p-3.5 space-y-2 text-xs bg-[#F7FAFF] border border-[var(--v2-border)] text-[var(--v2-ink-muted)]">
                {isAave ? (
                  aaveAction === 'borrow' ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span>Collateral ({collateralSymbol})</span>
                        <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                          {aaveSuppliedStep
                            ? formatCompactAmount(Number.parseFloat(aaveSuppliedStep.amount))
                            : numericAmount > 0
                              ? formatCompactAmount(numericAmount)
                              : '0.00'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>Loan ({loanSymbol})</span>
                        <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                          {computedBorrowNum > 0
                            ? computedBorrowStr
                            : aaveSuppliedStep || numericAmount > 0
                              ? '—'
                              : '0.00'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>{aaveCanBorrowExistingOnly && hasAaveWeightedCf ? 'Est. LTV / Weighted CF' : 'Est. LTV / Selected CF'}</span>
                        <span className="v2-tabular font-semibold text-[var(--v2-accent-hover)]">
                          {estimatedLtvPct !== null ? `${estimatedLtvPct.toFixed(2)}%` : '—'} /{' '}
                          {aaveCanBorrowExistingOnly && hasAaveWeightedCf
                            ? formatPct(aaveWeightedCf, 2)
                            : aaveCollateralFactor != null
                              ? formatPct(aaveCollateralFactor, 2)
                              : '—'}
                        </span>
                      </div>
                      {aaveExistingBorrowable > 0 && (
                        <div className="flex items-center justify-between gap-2">
                          <span>Borrowable (Existing)</span>
                          <span className="v2-tabular font-semibold text-[var(--v2-mainnet-text)]">
                            {formatCompactAmount(aaveUserReserveState?.borrowable)} {loanSymbol}
                          </span>
                        </div>
                      )}
                      {aaveSpokePosition?.healthFactor != null && (
                        <div className="flex items-center justify-between gap-2">
                          <span>Current Spoke HF</span>
                          <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                            {formatHealthFactor(aaveSpokePosition.healthFactor)}
                          </span>
                        </div>
                      )}
                      <p className="text-[11px] pt-2 border-t border-[var(--v2-border)] leading-relaxed text-[var(--v2-ink-muted)]">
                        {aaveSuppliedStep
                          ? !aaveSuppliedStep.confirmed
                            ? `Waiting for collateral confirmation on the ${activeMarket?.spokeName || 'Main'} Spoke.`
                            : awaitingCollateral
                              ? `Waiting for Aave to index your collateral on the ${activeMarket?.spokeName || 'Main'} Spoke.`
                              : `Collateral is confirmed on the ${activeMarket?.spokeName || 'Main'} Spoke. Confirm borrow to complete.`
                          : aaveCanBorrowExistingOnly
                            ? `Uses your existing collateral on the ${activeMarket?.spokeName || 'Main'} Spoke (single borrow transaction).`
                            : `Requires 2 steps on the ${activeMarket?.spokeName || 'Main'} Spoke: supply ${collateralSymbol} as collateral, then borrow ${loanSymbol}.`}
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span>Your Debt</span>
                        <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                          {numericAmount > 0
                            ? `${formatCompactAmount(aaveDebt)} → ${formatCompactAmount(Math.max(0, aaveDebt - numericAmount))} ${loanSymbol}`
                            : `${formatCompactAmount(aaveDebt)} ${loanSymbol}`}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>Wallet Balance</span>
                        <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                          {walletConnected ? formatAssetAmount(aaveWalletBal, loanSymbol) : '—'}
                        </span>
                      </div>
                      {aaveSpokePosition?.healthFactor != null && (
                        <div className="flex items-center justify-between gap-2">
                          <span>Current Spoke HF</span>
                          <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                            {formatHealthFactor(aaveSpokePosition.healthFactor)}
                          </span>
                        </div>
                      )}
                      <p className="text-[11px] pt-2 border-t border-[var(--v2-border)] leading-relaxed text-[var(--v2-ink-muted)]">
                        If ERC-20 allowance is insufficient, your wallet will prompt for an approval transaction before repayment.
                      </p>
                    </>
                  )
                ) : (
                  <>
                    {isMarketMode && (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span>Collateral ({collateralSymbol})</span>
                          <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                            {current
                              ? current.data.collateral
                              : numericAmount > 0
                                ? '—'
                                : '0.00'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span>Loan ({loanSymbol})</span>
                          <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                            {current && computedBorrowNum > 0
                              ? computedBorrowStr
                              : numericAmount > 0
                                ? '—'
                                : '0.00'}
                          </span>
                        </div>
                      </>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span>Est. LTV / Liq. LTV</span>
                      <span className="v2-tabular font-semibold text-[var(--v2-accent-hover)]">
                        {estimatedLtvPct !== null ? `${estimatedLtvPct.toFixed(2)}%` : '—'} / {formatPct(activeMarket?.lltv, 2)}
                      </span>
                    </div>
                    {(current?.data.liquidation || activeLoan?.liquidationPrice) && (
                      <div className="flex items-center justify-between gap-2">
                        <span>Est. Liquidation Price</span>
                        <span className="v2-tabular font-semibold text-[var(--v2-testnet)]">
                          {current?.data.liquidation
                            ? current.data.liquidation.amount + ' ' + current.data.liquidation.token
                            : activeLoan?.liquidationPrice + ' ' + (activeLoan?.liquidationPriceSymbol ?? loanSymbol)}
                        </span>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Low Health Factor Warning (Morpho & Aave V4) */}
              {((isAave
                ? (aaveAction === 'borrow' &&
                    (targetHf < 1.35 || (aaveSpokePosition?.healthFactor != null && aaveSpokePosition.healthFactor < 1.35))) ||
                  (aaveAction === 'repay' &&
                    aaveSpokePosition?.healthFactor != null &&
                    aaveSpokePosition.healthFactor < 1.35)
                : (isMarketMode && targetHf < 1.35) ||
                  (!isMarketMode && activeLoan?.healthFactor !== null && (activeLoan?.healthFactor ?? 99) < 1.35))) && (
                  <div className="flex items-start gap-2.5 p-3 rounded-xl text-xs bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/25 text-[var(--v2-testnet)]">
                    <ShieldAlert size={15} className="shrink-0 mt-0.5" />
                    <span>
                      Low health factor carries elevated liquidation risk if {isAave ? 'collateral' : collateralSymbol} price drops relative to {loanSymbol}.
                    </span>
                  </div>
                )}

              {!isAave && isMarketMode && current && (
                <div className="rounded-xl p-3 text-xs v2-tabular bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] text-[var(--v2-ink)] space-y-1" role="status">
                  <p>Collateral limit {amount} {collateralSymbol} · Quoted {current.data.collateral} · Slippage 0%</p>
                  <p>Gross {current.data.gross} · Fees {current.data.fee} · Receive {current.data.net} {loanSymbol}</p>
                  <p>Quoted health factor {formatHealthFactor(current.data.health)}</p>
                  <p className="text-[var(--v2-ink-muted)]">Circle sizes the collateral. Your target is a minimum for accepting this quote.</p>
                  {!current.data.allowed && <p className="text-[var(--v2-danger)] font-medium">Quote exceeds collateral or falls below your health target.</p>}
                </div>
              )}
              {reviewError && <p role="status" className="text-xs text-[var(--v2-testnet)]">{reviewError}</p>}
              {!isAave && isMarketMode && numericAmount > 0 && !isSubmitting && (
                <button
                  type="button"
                  className="inline-flex items-center px-3.5 py-1.5 rounded-full bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] text-xs font-semibold text-[var(--v2-ink)] hover:bg-[var(--v2-accent-soft)] transition-colors cursor-pointer v2-focus-ring"
                  onClick={() => setQuoteVersion(v => v + 1)}
                >
                  Refresh quote
                </button>
              )}
              {!isAave && batchId && (
                <button
                  type="button"
                  className="inline-flex items-center px-3.5 py-1.5 rounded-full bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/25 text-xs font-semibold text-[var(--v2-testnet)] hover:opacity-90 break-all cursor-pointer v2-focus-ring"
                  onClick={async () => {
                    const status = await checkBatch(provider, batchId).catch(() => 'pending')
                    if (status !== 'pending') {
                      localStorage.removeItem(batchKey)
                      setBatchId('')
                      onSuccess()
                    }
                    setError('Batch ' + status + '. Check your wallet and refreshed position.')
                  }}
                >
                  Check pending batch {batchId}
                </button>
              )}
              {isAaveBorrowStep2 && spending.data?.gasShort && (
                <div
                  role="alert"
                  className="flex items-start gap-2 p-3 rounded-xl text-xs bg-[var(--v2-danger-soft)] border border-[var(--v2-danger)]/25 text-[var(--v2-danger)]"
                >
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <span>Insufficient native USDC for Arc Mainnet gas fees. Top up USDC to finish borrowing.</span>
                </div>
              )}
              {receipt && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 p-3 rounded-xl text-xs bg-[var(--v2-mainnet-soft)] border border-[var(--v2-mainnet)]/25 text-[var(--v2-mainnet-text)]"
                >
                  <CheckCircle2 size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0 space-y-1">
                    <p className="font-medium leading-snug">
                      {receipt.action.action === 'repay'
                        ? (receipt.action.gross ? `Repaid ${receipt.action.gross} ${receipt.symbol} successfully.` : 'Repayment confirmed.')
                        : receipt.action.action === 'add_collateral'
                          ? (receipt.action.gross ? `Added ${receipt.action.gross} ${receipt.symbol} collateral.` : 'Collateral added.')
                          : receipt.action.action === 'close_loan'
                            ? 'Loan closed successfully.'
                            : (receipt.action.gross ? `Borrowed ${receipt.action.gross} ${receipt.symbol} successfully.` : 'Borrow confirmed.')}
                    </p>
                    {(receipt.explorerUrl || receipt.txHash) && (
                      <a
                        href={receipt.explorerUrl || getExplorerTxUrl('Arc', receipt.txHash)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold underline underline-offset-2 text-[var(--v2-mainnet-text)] hover:opacity-80 v2-focus-ring rounded"
                      >
                        <span>View on Explorer</span>
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>
              )}
              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 p-3 rounded-xl text-xs bg-[var(--v2-danger-soft)] border border-[var(--v2-danger)]/25 text-[var(--v2-danger)]"
                >
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {trust?.blocked && (
                <div
                  role="alert"
                  className="flex items-start gap-2 p-3 rounded-xl text-xs bg-[var(--v2-danger-soft)] border border-[var(--v2-danger)]/25 text-[var(--v2-danger)]"
                >
                  <ShieldAlert size={14} className="shrink-0 mt-0.5" />
                  <span>{trust.blocked}</span>
                </div>
              )}
              {cautionKey && (
                <div className="p-3 rounded-xl text-xs space-y-2 bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/25 text-[var(--v2-testnet)]">
                  <ul className="space-y-1 list-disc pl-4">
                    {trust!.cautions.map((caution) => <li key={caution}>{caution}</li>)}
                  </ul>
                  <label className="flex items-start gap-2 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-0.5 v2-focus-ring"
                      checked={acceptedCautions === cautionKey}
                      disabled={isSubmitting}
                      onChange={(e) => setAcceptedCautions(e.target.checked ? cautionKey : '')}
                    />
                    <span>I checked both token addresses and accept this risk.</span>
                  </label>
                </div>
              )}
              {consent.notice}
              <FintechActionButton
                surface="light"
                type="submit"
                disabled={
                  !trustReady || !consent.ready || !isEvmSignerReady ||
                  isSubmitting || !validSpend ||
                  (isAave
                    ? !aaveReserveId || (aaveAction === "repay" && (!aaveDebt || aaveBorrowPosition?.canRepay === false)) ||
                      (aaveAction === 'borrow'
                        ? (!aaveSuppliedStep && !aaveCanBorrowExistingOnly && (!activeAaveCollateral?.reserveId || activeAaveCollateral.canSupply === false || !cap.accepts(amount))) ||
                          Boolean(aaveBorrowQuote?.missingPrice) ||
                          computedBorrowNum <= 0
                        : !(isAaveMaxRepay) && (numericAmount <= 0 || aaveExceedsLimit))
                    : (needsAmount && numericAmount <= 0) ||
                      exceedsCollateralBalance ||
                      Boolean(batchId) || (isMarketMode && (!current?.data.allowed || isLoadingPreview || computedBorrowNum <= 0)))
                }
                loading={isSubmitting}
                loadingText={isAave && stepText ? stepText : 'Signing Transaction…'}
              >
                {!walletConnected
                  ? 'Connect EVM Wallet'
                  : !isEvmSignerReady
                    ? 'EVM Browser Wallet Required'
                    : trust?.blocked
                    ? 'New Loans Blocked'
                    : isAave
                      ? !aaveReserveId
                        ? 'Market Unavailable'
                        : aaveAction === 'borrow'
                          ? exceedsCollateralBalance
                            ? `Insufficient ${collateralSymbol} Balance`
                            : aaveBorrowQuote?.missingPrice
                              ? 'Price Unavailable'
                              : aaveSuppliedStep && !aaveSuppliedStep.confirmed
                                ? 'Waiting for Confirmation…'
                                : awaitingCollateral
                                  ? 'Waiting for Indexing…'
                                  : aaveSuppliedStep && computedBorrowNum > 0
                                    ? `Confirm Borrow ${computedBorrowStr} ${loanSymbol}`
                                    : computedBorrowNum > 0
                                  ? aaveCanBorrowExistingOnly
                                    ? `Borrow ${computedBorrowStr} ${loanSymbol}`
                                    : `Supply & Borrow ${computedBorrowStr} ${loanSymbol}`
                                  : `Enter ${collateralSymbol} Collateral`
                          : aaveExceedsLimit
                            ? `Insufficient ${loanSymbol} Balance`
                            : isAaveMaxRepay
                              ? `Repay MAX ${loanSymbol}`
                              : `Repay ${numericAmount > 0 ? `${amount} ` : ''}${loanSymbol}`
                      : exceedsCollateralBalance
                        ? `Insufficient ${collateralSymbol} Balance`
                        : isMarketMode
                          ? isLoadingPreview
                            ? 'Calculating Quote…'
                            : computedBorrowNum > 0
                              ? `Borrow ${computedBorrowStr} ${loanSymbol}`
                              : `Enter ${collateralSymbol} Collateral`
                          : loanAction === 'repay'
                            ? `Repay ${numericAmount > 0 ? `${amount} ` : ''}${loanSymbol}`
                            : loanAction === 'collateral'
                              ? `Add ${numericAmount > 0 ? `${amount} ` : ''}${collateralSymbol}`
                              : 'Repay & Close Loan'}
              </FintechActionButton>

              <div className="w-full pt-0.5">
                <PoweredByProtocolBadge protocol={activeProtocol} />
              </div>
            </form>
          </div>
      </div>
    </div>,
    document.body
  )
}
