// src/components/pools/mainnet/BorrowActionModal.tsx
// Minimal 2-column Morpho-inspired Borrow / Repay / Add Collateral / Close Loan modal for Arc Mainnet.

import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  ShieldAlert,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { formatUnits } from 'viem'
import EurcIcon from '../../../assets/Token-Icon/EURC Token.svg'
import UsdcIcon from '../../../assets/Token-Icon/USDC Token.svg'
import CirBtcIcon from '../../../assets/Token-Icon/cirBTC Token.svg'
import { getExplorerAddressUrl } from '../../../config/networks/networkRegistry'
import { getTokenIcon } from '../../../config/tokenIcons'
import { useBodyScrollLock } from '../../../hooks/useBodyScrollLock'
import { useLiveTokenPrices } from '../../../hooks/useLiveTokenPrices'
import {
  executeAaveAction,
  type AaveSpokePosition,
  type AaveUserBorrow,
  type AaveUserReserveState,
} from '../../../services/aaveV4Service'
import {
  classifyHealthFactor,
  executeAddCollateral,
  executeBorrow,
  executeCloseLoan,
  executeRepay,
  fetchArcTokenBalance,
  previewMaxBorrow,
  type BorrowLoan,
  type BorrowMarket,
  type BorrowMaxQuote,
  type BorrowWriteResult,
} from '../../../services/borrowService'
import {
  GAS_RESERVE_POLICIES,
  applyReserveMargin,
  computeGasReserveBarrier,
  estimateNativeGasReserveWei,
  formatBarrierUnits,
  formatGasReserveNotice,
  parseFlooredUnits,
} from '../../../services/gasReserve'
import type { TokenPriceMap } from '../../../services/tokenPriceService'
import { formatBroadcastErrorMessage, normalizeAppError } from '../../../utils/errorNormalizer'
import { addTransaction } from '../../../utils/history'
import { useBroadcast } from '../../BroadcastNotification'
import { ChainIcon } from '../../common/ChainIcon'
import { AssetInputPanel } from '../../fintech/AssetInputPanel'
import { FintechActionButton } from '../../fintech/FintechActionButton'
import { UnifiedSuccessReceipt } from '../../fintech/UnifiedSuccessReceipt'
import { PoweredByProtocolBadge } from './EarnActionModal'

export type BorrowModalTarget =
  | { kind: 'market'; market: BorrowMarket; initialAction?: 'borrow' | 'repay' }
  | { kind: 'loan'; loan: BorrowLoan; market?: BorrowMarket; initialAction?: 'repay' | 'collateral' | 'close' }

export interface BorrowActionModalProps {
  target: BorrowModalTarget | null
  aaveBorrowPosition?: AaveUserBorrow
  aaveUserReserveState?: AaveUserReserveState
  aaveSpokePosition?: AaveSpokePosition
  walletAddress: string
  walletConnected: boolean
  provider?: unknown
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  onClose: () => void
  onSuccess: () => void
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
  const scaledBorrow = totalMaxBorrowTokens / hf
  const cappedByLiquidity = liquidity > 0 ? scaledBorrow > liquidity : scaledBorrow > 0
  const rawBorrow = liquidity > 0 ? Math.min(scaledBorrow, liquidity) : 0
  const decimals = Math.min(6, Math.max(2, params.loanDecimals))
  const factor = 10 ** decimals
  const borrowNum = Math.floor(rawBorrow * factor) / factor

  return {
    borrowNum,
    borrowStr: borrowNum > 0 ? borrowNum.toFixed(decimals).replace(/\.?0+$/, '') : '',
    newBorrowPowerUsd,
    totalMaxBorrowTokens,
    cappedByLiquidity,
    usesExistingOnly: colAmt <= 0 && existing > 0,
    missingPrice,
  }
}

type InfoTab = 'overview' | 'rates' | 'risk'

const ARC_BORROW_FALLBACK_GAS_RESERVE_USDC = '0.05'
const ARC_BORROW_ACTION_GAS_LIMIT = 260_000n

const HEALTH_PRESETS = [
  { label: 'Safe 2.0x', hf: 2.0 },
  { label: 'Balanced 1.5x', hf: 1.5 },
  { label: 'Risk 1.25x', hf: 1.25 },
] as const

function resolveAssetIcon(symbol: string, logoUri?: string | null): string | undefined {
  if (logoUri) return logoUri
  const upper = symbol.trim().toUpperCase()
  if (upper === 'USDC') return UsdcIcon
  if (upper === 'EURC') return EurcIcon
  if (upper === 'CIRBTC' || upper === 'BTC') return CirBtcIcon
  return getTokenIcon(symbol)
}

function TokenCircle({
  symbol,
  logoUri,
  size = 20,
  ring = false,
}: {
  symbol: string
  logoUri?: string | null
  size?: number
  ring?: boolean
}) {
  const icon = resolveAssetIcon(symbol, logoUri)
  const sizeClass = size === 34 ? 'w-[34px] h-[34px]' : 'w-5 h-5'
  const ringClass = ring ? 'ring-2 ring-[#0b0d18]' : ''
  if (icon) {
    return (
      <img
        src={icon}
        alt={symbol}
        className={`${sizeClass} rounded-full bg-[#141727] object-contain shrink-0 ${ringClass}`}
      />
    )
  }
  return (
    <span
      className={`inline-flex items-center justify-center ${sizeClass} rounded-full font-semibold shrink-0 ${ringClass}`}
      style={{
        fontSize: size === 34 ? 11 : 8,
        fontFamily: 'var(--fonts--space-mono)',
        background: 'rgba(152, 150, 255, 0.2)',
        color: 'var(--purple-1)',
      }}
    >
      {symbol.slice(0, 2).toUpperCase()}
    </span>
  )
}

function formatHealthFactor(hf: number | null | undefined): string {
  if (hf === null || hf === undefined || !Number.isFinite(hf)) return '—'
  if (hf > 99) return '>99'
  return hf.toFixed(2)
}

function formatCompactAmount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  if (value <= 0) return '0'
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(2)}K`
  if (value >= 1) return value.toLocaleString('en-US', { maximumFractionDigits: 2 })
  if (value >= 0.0001) return value.toFixed(4)
  return '< 0.0001'
}

function formatCompactUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  if (value <= 0) return '$0.00'
  if (value < 0.01) return '<$0.01'
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `$${(value / 1_000).toFixed(2)}K`
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function formatPct(decimalRatio: number | null | undefined, digits = 2): string {
  if (decimalRatio === null || decimalRatio === undefined || !Number.isFinite(decimalRatio)) return '—'
  return `${(decimalRatio * 100).toFixed(digits)}%`
}

function formatLltv(decimalRatio: number | null | undefined): string {
  if (decimalRatio === null || decimalRatio === undefined || !Number.isFinite(decimalRatio)) return '—'
  return `${Number((decimalRatio * 100).toFixed(2))}%`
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

function resolveUsdAmount(
  amount: number | null | undefined,
  symbol: string,
  marketPriceUsd?: number | null,
  prices?: TokenPriceMap | null
): number | null {
  if (amount === null || amount === undefined || !Number.isFinite(amount) || amount <= 0) return null
  if (typeof marketPriceUsd === 'number' && Number.isFinite(marketPriceUsd) && marketPriceUsd > 0) {
    return amount * marketPriceUsd
  }
  const upper = symbol.trim().toUpperCase()
  if (upper === 'USDC') return amount
  const p = prices?.[symbol] ?? prices?.[upper] ?? (upper === 'EURC' ? prices?.EUR : undefined)
  if (typeof p !== 'number' || !Number.isFinite(p) || p <= 0) return null
  return amount * p
}

export function buildBorrowBroadcastDetails(params: {
  collateralSymbol: string
  loanSymbol: string
  tokenSymbol: string
  amount: string
  protocol?: string
  txHash?: string
  explorerUrl?: string
}) {
  const protocolUpper = (params.protocol || 'Morpho').toUpperCase()
  const protocolLabel = protocolUpper === 'MORPHO' ? 'Morpho' : protocolUpper === 'AAVE' ? 'Aave V4' : params.protocol
  return {
    amount: params.amount,
    tokenSymbol: params.tokenSymbol,
    tokenIcon: resolveAssetIcon(params.tokenSymbol) ?? UsdcIcon,
    network: 'Arc',
    networkMode: 'mainnet' as const,
    poolName: `${params.collateralSymbol} / ${params.loanSymbol} (${protocolLabel})`,
    ...(params.txHash ? { txHash: params.txHash } : {}),
    ...(params.explorerUrl ? { explorerUrl: params.explorerUrl } : {}),
  }
}

export default function BorrowActionModal({
  target,
  aaveBorrowPosition,
  aaveUserReserveState,
  aaveSpokePosition,
  walletAddress,
  walletConnected,
  provider,
  authSource,
  onClose,
  onSuccess,
}: BorrowActionModalProps) {
  const isOpen = Boolean(target)
  useBodyScrollLock(isOpen)

  const { addBroadcast, updateBroadcast } = useBroadcast()
  const { data: tokenPrices } = useLiveTokenPrices()
  const [infoTab, setInfoTab] = useState<InfoTab>('overview')
  const [loanAction, setLoanAction] = useState<'repay' | 'collateral' | 'close'>('repay')
  const [aaveAction, setAaveAction] = useState<'borrow' | 'repay'>(() =>
    target?.kind === 'market' ? (target.initialAction ?? 'borrow') : 'borrow'
  )
  const [aaveUseMax, setAaveUseMax] = useState(false)
  const [aaveCollateralIdx, setAaveCollateralIdx] = useState(0)
  const [aaveSuppliedStep, setAaveSuppliedStep] = useState<{
    reserveId: string
    symbol: string
    amount: string
    txHash: string
  } | null>(null)
  const [amount, setAmount] = useState('')
  const [targetHf, setTargetHf] = useState<number>(1.5)
  const [maxBorrowQuote, setMaxBorrowQuote] = useState<BorrowMaxQuote | null>(null)
  const [isLoadingPreview, setIsLoadingPreview] = useState(false)
  const [collateralBalance, setCollateralBalance] = useState<number | null>(null)
  const [aaveLoanBalance, setAaveLoanBalance] = useState<number | null>(null)
  const [isLoadingBalance, setIsLoadingBalance] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [stepText, setStepText] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<{ label: string; symbol: string; result: BorrowWriteResult } | null>(null)
  const [gasReserveState, setGasReserveState] = useState<{
    status: 'idle' | 'ready' | 'fallback'
    reserveUnits: bigint
    nativeDecimals: number
  }>({ status: 'idle', reserveUnits: 0n, nativeDecimals: 18 })
  const [isResolvingMax, setIsResolvingMax] = useState(false)
  const [maxReserveNotice, setMaxReserveNotice] = useState<string | null>(null)

  const targetKey = target ? (target.kind === 'market' ? target.market.marketId : target.loan.loanId) : ''
  const targetIsAave = Boolean(target?.market && target.market.protocol.trim().toUpperCase() === 'AAVE')
  const targetInitialLoanAction = target?.kind === 'loan' ? (target.initialAction ?? 'repay') : 'repay'
  const targetInitialAaveAction = target?.kind === 'market' ? (target.initialAction ?? 'borrow') : 'borrow'
  const aaveCollateralList = targetIsAave ? (target?.market?.collateralAssets ?? []) : []
  const defaultAaveCollateralIdx = Math.max(
    0,
    aaveCollateralList.findIndex((c) => Boolean(c.reserveId) && c.canSupply !== false)
  )
  const activeAaveCollateral =
    targetIsAave && aaveCollateralList.length > 0
      ? (aaveCollateralList[aaveCollateralIdx] ?? aaveCollateralList[defaultAaveCollateralIdx] ?? aaveCollateralList[0])
      : null
  const collateralAddressForBalance = targetIsAave
    ? (aaveAction === 'borrow' ? (activeAaveCollateral?.address ?? '') : '')
    : (target?.market?.collateralAsset.address ?? '')
  const collateralDecimalsForBalance = targetIsAave
    ? (activeAaveCollateral?.decimals ?? 18)
    : (target?.market?.collateralAsset.decimals ?? 18)
  const aaveLoanAddressForBalance = targetIsAave && aaveAction === 'repay' ? (target?.market?.loanAsset.address ?? '') : ''
  const aaveLoanDecimalsForBalance = target?.market?.loanAsset.decimals ?? 6
  const targetCollateralSymbolUpper = (
    targetIsAave
      ? (activeAaveCollateral?.symbol ?? '')
      : target
        ? (target.kind === 'market' ? target.market.collateralAsset.symbol : target.loan.collateralSymbol)
        : ''
  ).toUpperCase()
  const targetLoanSymbolUpper = (
    target ? (target.kind === 'market' ? target.market.loanAsset.symbol : target.loan.borrowedSymbol) : ''
  ).toUpperCase()
  const needsBorrowGasReserve = Boolean(
    isOpen &&
      target &&
      (targetIsAave
        ? (aaveAction === 'repay' && targetLoanSymbolUpper === 'USDC') ||
          (aaveAction === 'borrow' && targetCollateralSymbolUpper === 'USDC')
        : (target.kind === 'market' || loanAction === 'collateral') && targetCollateralSymbolUpper === 'USDC')
  )

  useEffect(() => {
    setInfoTab('overview')
    setLoanAction(targetInitialLoanAction)
    setAaveAction(targetInitialAaveAction)
    setAaveUseMax(false)
    setAaveCollateralIdx(defaultAaveCollateralIdx)
    setAaveSuppliedStep(null)
    setAmount('')
    setTargetHf(1.5)
    setMaxBorrowQuote(null)
    setCollateralBalance(null)
    setAaveLoanBalance(null)
    setStepText(null)
    setCopiedId(false)
    setError(null)
    setReceipt(null)
    setMaxReserveNotice(null)
    setIsResolvingMax(false)
  }, [targetKey, targetInitialLoanAction, targetInitialAaveAction, defaultAaveCollateralIdx])

  // Prefetch live Arc Mainnet gas reserve when the user spends native USDC (centralized gasReserve barrier).
  useEffect(() => {
    if (!needsBorrowGasReserve) {
      setMaxReserveNotice(null)
      return
    }
    let cancelled = false
    void estimateNativeGasReserveWei({
      chainKey: 'Arc',
      speedTier: 'standard',
      gasLimit: ARC_BORROW_ACTION_GAS_LIMIT,
    }).then((est) => {
      if (cancelled) return
      if (est) {
        setGasReserveState({
          status: 'ready',
          reserveUnits: applyReserveMargin(est.reserveWei, GAS_RESERVE_POLICIES.borrowAction.marginBps),
          nativeDecimals: est.nativeDecimals,
        })
      } else {
        setGasReserveState({
          status: 'fallback',
          reserveUnits: parseFlooredUnits(ARC_BORROW_FALLBACK_GAS_RESERVE_USDC, 18),
          nativeDecimals: 18,
        })
      }
    })
    return () => {
      cancelled = true
    }
  }, [needsBorrowGasReserve, targetKey])

  // Read live Arc Mainnet wallet balance for collateral token (Morpho / Aave borrow) or Aave repay loan token.
  useEffect(() => {
    const isRepayAave = targetIsAave && aaveAction === 'repay'
    const tokenAddr = isRepayAave ? aaveLoanAddressForBalance : collateralAddressForBalance
    const tokenDec = isRepayAave ? aaveLoanDecimalsForBalance : collateralDecimalsForBalance
    if (!isOpen || !walletConnected || !walletAddress || !tokenAddr) {
      setCollateralBalance(null)
      setAaveLoanBalance(null)
      return
    }
    let cancelled = false
    setIsLoadingBalance(true)
    void fetchArcTokenBalance(walletAddress, tokenAddr, tokenDec)
      .then((bal) => {
        if (cancelled) return
        if (isRepayAave) {
          setAaveLoanBalance(bal)
        } else {
          setCollateralBalance(bal)
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingBalance(false)
      })
    return () => {
      cancelled = true
    }
  }, [
    isOpen,
    walletConnected,
    walletAddress,
    targetIsAave,
    aaveAction,
    collateralAddressForBalance,
    collateralDecimalsForBalance,
    aaveLoanAddressForBalance,
    aaveLoanDecimalsForBalance,
  ])

  // Debounced max-borrow preview driven by entered collateral amount (Morpho market mode).
  useEffect(() => {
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
        if (!cancelled) setMaxBorrowQuote(quote)
      } finally {
        if (!cancelled) setIsLoadingPreview(false)
      }
    }, 350)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [target, amount])

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, isSubmitting, onClose])

  const marketIdForCopy = target ? (target.kind === 'market' ? target.market.marketId : target.loan.marketId) : ''

  // Scale Circle's maxBorrow (returned at its own default HF) to the user's chosen Target HF,
  // never exceeding Circle's safe maxBorrow HF or available market liquidity.
  const borrowEstimate = useMemo(() => {
    if (!target || target.kind !== 'market' || !maxBorrowQuote) return null
    const baseHf = maxBorrowQuote.resultingHealthFactor && maxBorrowQuote.resultingHealthFactor > 0
      ? maxBorrowQuote.resultingHealthFactor
      : 1.25
    const effectiveTargetHf = Math.max(targetHf, baseHf)
    const scaledBorrow = maxBorrowQuote.maxBorrowNumber * (baseHf / effectiveTargetHf)
    const cappedByLiquidity = scaledBorrow > target.market.liquidityAmount
    const borrowNum = Math.min(scaledBorrow, target.market.liquidityAmount)
    const decimals = Math.min(6, Math.max(2, target.market.loanAsset.decimals))
    const factor = 10 ** decimals
    const floored = Math.floor(borrowNum * factor) / factor
    const resultingHf =
      borrowNum > 0 ? maxBorrowQuote.maxBorrowNumber * baseHf / borrowNum : null
    const estLiqPrice =
      maxBorrowQuote.liquidationPrice && maxBorrowQuote.maxBorrowNumber > 0 && borrowNum > 0
        ? maxBorrowQuote.liquidationPrice * (borrowNum / maxBorrowQuote.maxBorrowNumber)
        : null
    return {
      borrowNum: floored,
      borrowStr: floored > 0 ? String(floored) : '',
      cappedByLiquidity,
      resultingHf,
      estLiqPrice,
    }
  }, [target, maxBorrowQuote, targetHf])

  const aaveCollateralSymbol = activeAaveCollateral?.symbol ?? ''
  const aaveCollateralDecimals = activeAaveCollateral?.decimals ?? 18
  const aaveCollateralLogo = activeAaveCollateral?.logoUri ?? null
  const aaveCollateralFactor = activeAaveCollateral?.collateralFactor ?? null
  const aaveExistingBorrowable = aaveUserReserveState?.borrowable ?? 0

  const aaveBorrowQuote = useMemo(() => {
    if (!target || !targetIsAave || !target.market) return null
    const colPrice = resolveUsdAmount(1, aaveCollateralSymbol, activeAaveCollateral?.priceUsd, tokenPrices)
    const loanPrice = resolveUsdAmount(1, target.market.loanAsset.symbol, target.market.loanAsset.priceUsd, tokenPrices)
    const enteredCol = aaveSuppliedStep ? Number.parseFloat(aaveSuppliedStep.amount) || 0 : Number.parseFloat(amount) || 0
    // If Step 1 supply already landed, userState.borrowable may still lag until refetch; compute from supplied amount.
    return computeAaveBorrowQuote({
      collateralAmount: aaveSuppliedStep ? 0 : enteredCol,
      collateralPriceUsd: colPrice,
      collateralFactor: aaveCollateralFactor,
      loanPriceUsd: loanPrice,
      loanDecimals: target.market.loanAsset.decimals,
      existingBorrowableTokens:
        aaveSuppliedStep
          ? Math.max(
              aaveExistingBorrowable,
              colPrice && loanPrice && aaveCollateralFactor
                ? (enteredCol * colPrice * aaveCollateralFactor) / loanPrice
                : 0
            )
          : aaveExistingBorrowable,
      marketLiquidityTokens: target.market.liquidityAmount,
      targetHf,
    })
  }, [
    target,
    targetIsAave,
    aaveCollateralSymbol,
    activeAaveCollateral?.priceUsd,
    aaveCollateralFactor,
    aaveExistingBorrowable,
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
      const colNum = Number.parseFloat(aaveSuppliedStep?.amount || amount)
      const borrowNum = aaveBorrowQuote?.borrowNum ?? 0
      if (!Number.isFinite(colNum) || colNum <= 0 || borrowNum <= 0) return null
      const loanUsd = resolveUsdAmount(borrowNum, target.market.loanAsset.symbol, target.market.loanAsset.priceUsd, tokenPrices)
      const colUsd = resolveUsdAmount(colNum, aaveCollateralSymbol, activeAaveCollateral?.priceUsd, tokenPrices)
      if (!loanUsd || !colUsd || colUsd <= 0) return null
      return (loanUsd / colUsd) * 100
    }
    const colNum = Number.parseFloat(amount)
    const borrowNum = borrowEstimate?.borrowNum ?? 0
    if (!Number.isFinite(colNum) || colNum <= 0 || borrowNum <= 0) {
      return null
    }
    const loanUsd = resolveUsdAmount(borrowNum, target.market.loanAsset.symbol, target.market.loanAsset.priceUsd, tokenPrices)
    const colUsd = resolveUsdAmount(colNum, target.market.collateralAsset.symbol, target.market.collateralAsset.priceUsd, tokenPrices)
    if (!loanUsd || !colUsd || colUsd <= 0) return null
    return (loanUsd / colUsd) * 100
  }, [target, targetIsAave, amount, aaveSuppliedStep, aaveBorrowQuote, aaveCollateralSymbol, activeAaveCollateral?.priceUsd, borrowEstimate, tokenPrices])

  if (!target) return null

  const isAave = Boolean(target.market && target.market.protocol.trim().toUpperCase() === 'AAVE')
  const isEvmSignerReady = Boolean(walletConnected && provider && authSource !== 'passkey' && authSource !== 'ucw')
  const isMarketMode = target.kind === 'market'
  const activeMarket = target.market
  const activeLoan = target.kind === 'loan' ? target.loan : null
  const activeProtocol = activeMarket?.protocol || 'MORPHO'
  const protocolLabel = isAave ? 'Aave V4' : 'Morpho'
  const aaveReserveId = isAave ? (activeMarket?.aaveReserveId ?? aaveBorrowPosition?.reserveId ?? null) : null
  const aaveCollaterals = isAave ? (activeMarket?.collateralAssets ?? []) : []
  const aaveDebt = isAave ? (aaveBorrowPosition?.debt ?? 0) : 0
  const aaveWalletBal = aaveLoanBalance ?? 0
  const effectiveReserveNativeUnits = needsBorrowGasReserve
    ? gasReserveState.status === 'ready'
      ? gasReserveState.reserveUnits
      : parseFlooredUnits(ARC_BORROW_FALLBACK_GAS_RESERVE_USDC, gasReserveState.nativeDecimals)
    : 0n
  const resolveWalletSpendable = (
    walletBal: number,
    assetDecimals: number,
    reserveUnits: bigint = effectiveReserveNativeUnits,
    nativeDec: number = gasReserveState.nativeDecimals
  ) => {
    if (!needsBorrowGasReserve) return { spendable: walletBal, effectiveReserveUnits: 0n, maxSpendableUnits: 0n, dec: Math.min(Math.max(assetDecimals, 6), 18) }
    const dec = Math.min(Math.max(assetDecimals, 6), 18)
    const balStr = walletBal > 0 ? walletBal.toFixed(dec) : '0'
    const barrier = computeGasReserveBarrier({
      balanceUnits: parseFlooredUnits(balStr, dec),
      decimals: dec,
      paysGasFromAsset: true,
      nativeBalanceUnits: parseFlooredUnits(balStr, nativeDec),
      nativeDecimals: nativeDec,
      gasReserveUnits: reserveUnits,
      marginBps: 0, // margin already applied on gasReserveState.reserveUnits (or fallback)
    })
    return {
      spendable: Number(formatUnits(barrier.maxSpendableUnits, dec)),
      effectiveReserveUnits: barrier.effectiveReserveUnits,
      maxSpendableUnits: barrier.maxSpendableUnits,
      dec,
    }
  }
  const aaveSpendableInfo =
    isAave && aaveAction === 'repay'
      ? resolveWalletSpendable(aaveWalletBal, activeMarket?.loanAsset.decimals ?? 6)
      : { spendable: aaveWalletBal, effectiveReserveUnits: 0n, maxSpendableUnits: 0n, dec: Math.min(Math.max(activeMarket?.loanAsset.decimals ?? 6, 6), 18) }
  const aaveMaxRepay = Math.min(aaveSpendableInfo.spendable, aaveDebt)
  const collateralAssetDecimals = isAave ? aaveCollateralDecimals : (activeMarket?.collateralAsset.decimals ?? 6)
  const collateralSpendableInfo =
    (!isAave || aaveAction === 'borrow') && collateralBalance !== null
      ? resolveWalletSpendable(collateralBalance, collateralAssetDecimals)
      : null
  const maxCollateralSpendable = collateralSpendableInfo?.spendable ?? collateralBalance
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
  const activeTokenLogo = isAave
    ? aaveAction === 'borrow'
      ? collateralLogo
      : loanLogo
    : isMarketMode
      ? collateralLogo
      : loanAction === 'collateral'
        ? collateralLogo
        : loanLogo

  const numericAmount = Number.parseFloat(amount) || 0
  const isAaveBorrowMode = isAave && aaveAction === 'borrow'
  const aaveComputedBorrowNum = isAaveBorrowMode ? (aaveBorrowQuote?.borrowNum ?? 0) : 0
  const aaveComputedBorrowStr = isAaveBorrowMode ? (aaveBorrowQuote?.borrowStr ?? '') : ''
  const aaveCanBorrowExistingOnly =
    isAaveBorrowMode && numericAmount <= 0 && !aaveSuppliedStep && aaveExistingBorrowable > 0 && aaveComputedBorrowNum > 0
  const needsAmount = isAave ? !aaveCanBorrowExistingOnly && !aaveSuppliedStep : isMarketMode || loanAction !== 'close'
  const needsCollateralBalanceCheck =
    (isAaveBorrowMode && !aaveSuppliedStep) || (!isAave && (isMarketMode || loanAction === 'collateral'))
  const exceedsCollateralBalance =
    needsCollateralBalanceCheck &&
    walletConnected &&
    maxCollateralSpendable !== null &&
    numericAmount > maxCollateralSpendable + 1e-8
  const aaveExceedsLimit = isAave
    ? aaveAction === 'borrow'
      ? exceedsCollateralBalance
      : !aaveUseMax && numericAmount > aaveSpendableInfo.spendable + 1e-8
    : false
  const computedBorrowNum = isAaveBorrowMode ? aaveComputedBorrowNum : !isAave && isMarketMode ? (borrowEstimate?.borrowNum ?? 0) : 0
  const computedBorrowStr = isAaveBorrowMode ? aaveComputedBorrowStr : !isAave && isMarketMode ? (borrowEstimate?.borrowStr ?? '') : ''

  const hfValue = isMarketMode ? (borrowEstimate?.resultingHf ?? targetHf) : activeLoan?.healthFactor ?? null
  const hfTier = classifyHealthFactor(hfValue)
  const hfColor =
    hfTier === 'safe'
      ? 'var(--earned-green)'
      : hfTier === 'caution'
        ? 'var(--secondary-colors--blockstream-gold)'
        : hfTier === 'danger'
          ? '#f87171'
          : 'var(--fp-3)'

  const trustedBy = activeMarket?.trustedBy ?? []
  const outstandingUsd = resolveUsdAmount(
    activeMarket?.totalBorrowedAmount,
    loanSymbol,
    activeMarket?.loanAsset.priceUsd,
    tokenPrices
  )
  const totalLiquidityUsd = resolveUsdAmount(
    activeMarket?.totalLiquidityAmount,
    loanSymbol,
    activeMarket?.loanAsset.priceUsd,
    tokenPrices
  )
  const marketLiquidityUsd = resolveUsdAmount(
    activeMarket?.liquidityAmount,
    loanSymbol,
    activeMarket?.loanAsset.priceUsd,
    tokenPrices
  )
  const totalCollateralUsd =
    activeMarket?.totalCollateralUsd ??
    resolveUsdAmount(activeMarket?.totalCollateralAmount, collateralSymbol, activeMarket?.collateralAsset.priceUsd, tokenPrices)

  const inputUsd = resolveUsdAmount(
    numericAmount,
    activeTokenSymbol,
    isAaveBorrowMode
      ? activeAaveCollateral?.priceUsd
      : activeTokenSymbol === collateralSymbol
        ? activeMarket?.collateralAsset.priceUsd
        : activeMarket?.loanAsset.priceUsd,
    tokenPrices
  )
  const borrowPreviewUsd = resolveUsdAmount(
    computedBorrowNum,
    loanSymbol,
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
    if (cleaned === '' || /^\d*(\.\d{0,8})?$/.test(cleaned)) {
      setAaveUseMax(false)
      setMaxReserveNotice(null)
      setAmount(cleaned)
      setError(null)
    }
  }

  const ensureLiveReserve = async () => {
    let reserveUnits = effectiveReserveNativeUnits
    let nativeDec = gasReserveState.nativeDecimals
    if (needsBorrowGasReserve && gasReserveState.status === 'idle') {
      setIsResolvingMax(true)
      try {
        const est = await estimateNativeGasReserveWei({
          chainKey: 'Arc',
          speedTier: 'standard',
          gasLimit: ARC_BORROW_ACTION_GAS_LIMIT,
        })
        if (est) {
          reserveUnits = applyReserveMargin(est.reserveWei, GAS_RESERVE_POLICIES.borrowAction.marginBps)
          nativeDec = est.nativeDecimals
          setGasReserveState({ status: 'ready', reserveUnits, nativeDecimals: nativeDec })
        } else {
          reserveUnits = parseFlooredUnits(ARC_BORROW_FALLBACK_GAS_RESERVE_USDC, 18)
          nativeDec = 18
          setGasReserveState({ status: 'fallback', reserveUnits, nativeDecimals: nativeDec })
        }
      } finally {
        setIsResolvingMax(false)
      }
    }
    return { reserveUnits, nativeDec }
  }

  const handleSetMax = async () => {
    if (isAave && aaveAction === 'repay') {
      const { reserveUnits, nativeDec } = await ensureLiveReserve()
      const freshWallet = resolveWalletSpendable(
        aaveWalletBal,
        activeMarket?.loanAsset.decimals ?? 6,
        reserveUnits,
        nativeDec
      )
      const freshMaxRepay = Math.min(freshWallet.spendable, aaveDebt)
      const walletConstrained = aaveDebt > freshWallet.spendable
      const fullDebtAffordable = aaveDebt > 0 && freshWallet.spendable >= aaveDebt
      setAaveUseMax(fullDebtAffordable)
      setMaxReserveNotice(
        needsBorrowGasReserve && walletConstrained && freshWallet.effectiveReserveUnits > 0n && aaveWalletBal > 0
          ? formatGasReserveNotice({
              reserveUnits: freshWallet.effectiveReserveUnits,
              nativeDecimals: nativeDec,
              nativeSymbol: 'USDC',
              chainLabel: 'Arc Mainnet',
            })
          : null
      )
      const places = Math.min(activeMarket?.loanAsset.decimals ?? 6, 6)
      setAmount(freshMaxRepay > 0 ? freshMaxRepay.toFixed(places).replace(/\.?0+$/, '') : '')
      setError(null)
      return
    }
    if (isAaveBorrowMode || isMarketMode || loanAction === 'collateral') {
      if (collateralBalance === null || collateralBalance <= 0) return
      const { reserveUnits, nativeDec } = await ensureLiveReserve()
      const places = Math.min(8, collateralAssetDecimals)
      if (needsBorrowGasReserve) {
        const freshCol = resolveWalletSpendable(
          collateralBalance,
          collateralAssetDecimals,
          reserveUnits,
          nativeDec
        )
        setMaxReserveNotice(
          freshCol.effectiveReserveUnits > 0n
            ? formatGasReserveNotice({
                reserveUnits: freshCol.effectiveReserveUnits,
                nativeDecimals: nativeDec,
                nativeSymbol: 'USDC',
                chainLabel: 'Arc Mainnet',
              })
            : null
        )
        setAmount(
          freshCol.maxSpendableUnits > 0n
            ? formatBarrierUnits(freshCol.maxSpendableUnits, freshCol.dec, places)
            : ''
        )
      } else {
        setMaxReserveNotice(null)
        const factor = 10 ** places
        const floored = Math.floor(collateralBalance * factor) / factor
        setAmount(floored > 0 ? String(floored) : '')
      }
    } else if (loanAction === 'repay' && activeLoan) {
      setMaxReserveNotice(null)
      setAmount(activeLoan.borrowedAmount)
    }
    setError(null)
  }

  const handleQuickPercentage = (pct: number) => {
    if (pct === 100) {
      void handleSetMax()
      return
    }
    let cap = 0
    let maxDec = 6
    if (isAave && aaveAction === 'repay') {
      cap = aaveMaxRepay
      maxDec = Math.min(activeMarket?.loanAsset.decimals ?? 6, 6)
    } else if (isAaveBorrowMode || isMarketMode || loanAction === 'collateral') {
      if (maxCollateralSpendable === null || maxCollateralSpendable <= 0) return
      cap = maxCollateralSpendable
      maxDec = Math.min(8, collateralAssetDecimals)
    } else if (loanAction === 'repay' && activeLoan) {
      cap = activeLoan.borrowedNumber
      maxDec = 6
    }
    if (!Number.isFinite(cap) || cap <= 0) return
    const factor = 10 ** maxDec
    const floored = Math.floor(cap * (pct / 100) * factor) / factor
    setAaveUseMax(false)
    setMaxReserveNotice(null)
    setAmount(floored > 0 ? floored.toFixed(maxDec).replace(/\.?0+$/, '') : '')
    setError(null)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmitting) return
    setError(null)

    if (!isEvmSignerReady) {
      setError('Connect an EVM browser wallet (MetaMask, Rabby, or Coinbase) to sign Arc Mainnet Borrow transactions.')
      return
    }
    if (isAave) {
      if (!aaveReserveId) {
        setError('This Aave V4 market is missing its Spoke reserve identifier.')
        return
      }
      if (aaveAction === 'borrow') {
        const needsSupplyStep = numericAmount > 0 && !aaveSuppliedStep
        if (needsSupplyStep) {
          if (!activeAaveCollateral?.reserveId || activeAaveCollateral.canSupply === false) {
            setError(`Selected collateral (${collateralSymbol}) is not currently suppliable on this Spoke.`)
            return
          }
          if (exceedsCollateralBalance) {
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
            amount: aaveComputedBorrowStr,
            protocol: 'AAVE',
          }),
        })
        setIsSubmitting(true)
        setStepText(needsSupplyStep ? `Step 1/2: Supplying ${collateralSymbol} collateral…` : 'Preparing borrow transaction…')
        try {
          if (needsSupplyStep) {
            const supplyRes = await executeAaveAction({
              provider,
              sender: walletAddress,
              action: 'supply',
              reserveId: activeAaveCollateral!.reserveId!,
              amount: amount.trim(),
              useAsCollateral: true,
              onStep: (label) => setStepText(`Collateral · ${label}`),
            })
            setAaveSuppliedStep({
              reserveId: activeAaveCollateral!.reserveId!,
              symbol: collateralSymbol,
              amount: amount.trim(),
              txHash: supplyRes.txHash,
            })
            addTransaction({
              type: 'deposit',
              txHash: supplyRes.txHash,
              amount: supplyRes.amount,
              tokenSymbol: collateralSymbol,
              sourceChain: 'Arc',
              poolName: `${collateralSymbol} Collateral · ${activeMarket?.spokeName || 'Main'} (AAVE V4)`,
              userAddress: walletAddress,
              status: 'success',
            })
          }

          setStepText(needsSupplyStep ? `Step 2/2: Borrowing ${aaveComputedBorrowStr} ${loanSymbol}…` : 'Preparing borrow transaction…')
          const res = await executeAaveAction({
            provider,
            sender: walletAddress,
            action: 'borrow',
            reserveId: aaveReserveId,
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
              amount: result.amount,
              protocol: 'AAVE',
              txHash: result.txHash,
              explorerUrl: result.explorerUrl,
            }),
          })
          addTransaction({
            type: 'deposit',
            txHash: result.txHash,
            amount: result.amount,
            tokenSymbol: loanSymbol,
            sourceChain: 'Arc',
            poolName: `${loanSymbol} · ${activeMarket?.spokeName || 'Main'} (AAVE V4)`,
            userAddress: walletAddress,
            status: 'success',
          })
          setReceipt({ label: actionTitle, symbol: loanSymbol, result })
          setAmount('')
          setAaveSuppliedStep(null)
          onSuccess()
        } catch (err: any) {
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

      const isAaveMaxRepay = aaveUseMax && aaveDebt > 0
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
          amount: displayAmt,
          protocol: 'AAVE',
        }),
      })
      setIsSubmitting(true)
      setStepText('Preparing transaction…')
      try {
        const res = await executeAaveAction({
          provider,
          sender: walletAddress,
          action: 'repay',
          reserveId: aaveReserveId,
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
            amount: result.amount,
            protocol: 'AAVE',
            txHash: result.txHash,
            explorerUrl: result.explorerUrl,
          }),
        })
        addTransaction({
          type: 'remove_liquidity',
          txHash: result.txHash,
          amount: result.amount,
          tokenSymbol: loanSymbol,
          sourceChain: 'Arc',
          poolName: `${loanSymbol} · ${activeMarket?.spokeName || 'Main'} (AAVE V4)`,
          userAddress: walletAddress,
          status: 'success',
        })
        setReceipt({ label: actionTitle, symbol: loanSymbol, result })
        setAmount('')
        setAaveUseMax(false)
        onSuccess()
      } catch (err: any) {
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
        amount: pendingAmount,
        protocol: marketProtocol,
      }),
    })

    setIsSubmitting(true)
    try {
      let result: BorrowWriteResult
      if (isMarketMode) {
        result = await executeBorrow({
          provider,
          marketId: target.market.marketId,
          borrowAmount: computedBorrowStr,
          chain: 'Arc',
        })
      } else if (loanAction === 'repay') {
        result = await executeRepay({
          provider,
          loanId: activeLoan!.loanId,
          repayAmount: amount.trim(),
          chain: 'Arc',
        })
      } else if (loanAction === 'collateral') {
        result = await executeAddCollateral({
          provider,
          loanId: activeLoan!.loanId,
          collateralAmount: amount.trim(),
          chain: 'Arc',
        })
      } else {
        result = await executeCloseLoan({
          provider,
          loanId: activeLoan!.loanId,
          chain: 'Arc',
        })
      }

      updateBroadcast(broadcastId, {
        type: 'pool',
        title: `${actionTitle} confirmed`,
        status: 'success',
        badgeText: 'Confirmed',
        details: buildBorrowBroadcastDetails({
          collateralSymbol,
          loanSymbol,
          tokenSymbol: broadcastTokenSymbol,
          amount: result.amount,
          protocol: marketProtocol,
          txHash: result.txHash,
          explorerUrl: result.explorerUrl,
        }),
      })

      addTransaction({
        type: isMarketMode || loanAction === 'collateral' ? 'deposit' : 'remove_liquidity',
        txHash: result.txHash,
        amount: result.amount,
        tokenSymbol: broadcastTokenSymbol,
        sourceChain: 'Arc',
        poolName: `${collateralSymbol} / ${loanSymbol} Borrow (Morpho)`,
        userAddress: walletAddress,
        status: 'success',
      })

      setReceipt({
        label: actionTitle,
        symbol: broadcastTokenSymbol,
        result,
      })
      setAmount('')
      onSuccess()
    } catch (err: any) {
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
      className="fixed inset-0 z-[50050] flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`${loanSymbol} backed by ${collateralSymbol} Borrow actions`}
    >
      <div
        className="fixed inset-0 bg-black/72 backdrop-blur-md"
        onClick={() => {
          if (!isSubmitting) onClose()
        }}
        aria-hidden="true"
      />

      <div
        className="modal-unzoom-100 relative w-full max-w-[820px] my-auto max-h-[calc(100vh-2rem)] overflow-y-auto rounded-[24px] p-5 sm:p-6 z-10"
        style={{
          background: 'linear-gradient(180deg, rgba(22, 25, 42, 0.98) 0%, rgba(11, 13, 24, 1) 100%)',
          border: '1px solid rgba(255, 255, 255, 0.1)',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.8), 0 0 36px rgba(152, 150, 255, 0.12)',
        }}
      >
        {/* ── Header (Unified Market Hero - Minimal) ── */}
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-white/[0.07]">
          <div className="min-w-0 space-y-2">
            <h3
              className="flex items-center gap-2.5 flex-wrap text-xl sm:text-2xl font-medium text-white tracking-tight leading-none"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <TokenCircle symbol={loanSymbol} logoUri={loanLogo} size={34} />
                <span>{loanSymbol}</span>
              </span>
              {isAave ? (
                aaveCollaterals.length > 0 && (
                  <>
                    <span
                      aria-hidden="true"
                      className="inline-block w-px h-5 sm:h-6 shrink-0"
                      style={{ background: 'rgba(255, 255, 255, 0.28)' }}
                    />
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <span className="inline-flex items-center -space-x-2">
                        {aaveCollaterals.slice(0, 3).map((c) => (
                          <TokenCircle key={c.symbol} symbol={c.symbol} logoUri={c.logoUri} size={34} ring />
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
                    className="inline-block w-px h-5 sm:h-6 shrink-0"
                    style={{ background: 'rgba(255, 255, 255, 0.28)' }}
                  />
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <TokenCircle symbol={collateralSymbol} logoUri={collateralLogo} size={34} />
                    <span>{collateralSymbol}</span>
                  </span>
                </>
              )}
            </h3>

            <div className="flex items-center gap-x-4 gap-y-1.5 flex-wrap text-[11px]" style={{ color: 'var(--fp-3)' }}>
              {displayCopyId && (
                <button
                  type="button"
                  onClick={() => void handleCopyMarketId()}
                  className="inline-flex items-center gap-1.5 font-medium hover:text-white transition-colors cursor-pointer"
                  style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-2)' }}
                >
                  <span>{shortAddress(displayCopyId)}</span>
                  {copiedId ? <Check size={12} style={{ color: 'var(--earned-green)' }} /> : <Copy size={12} />}
                </button>
              )}

              <span className="inline-flex items-center gap-1.5 font-medium" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--fp-2)' }}>
                <ChainIcon chainKeyOrIconId={networkName} name={networkName} size={15} />
                <span>{networkName}</span>
              </span>

              {isAave && activeMarket?.spokeName && (
                <span
                  className="px-2 py-0.5 rounded-full text-[10px] font-medium"
                  style={{
                    fontFamily: 'var(--fonts--space-mono)',
                    color: 'var(--secondary-colors--sky-sync)',
                    background: 'rgba(172, 198, 233, 0.1)',
                    border: '1px solid rgba(172, 198, 233, 0.22)',
                  }}
                >
                  {activeMarket.spokeName} Spoke
                </span>
              )}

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
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {receipt ? (
          <div className="pt-5 max-w-[460px] mx-auto">
            <UnifiedSuccessReceipt
              type="deposit"
              subtitle={`${receipt.label} on Arc Mainnet ${protocolLabel}`}
              method={isAave ? `Aave V4 (${activeMarket?.spokeName || 'Main'} Spoke)` : 'Circle App Kit Borrow (Morpho)'}
              amount={receipt.result.amount}
              tokenSymbol={receipt.symbol}
              tokenIcon={resolveAssetIcon(receipt.symbol, loanLogo) ?? UsdcIcon}
              network="Arc"
              networkIconId="arc"
              txHash={receipt.result.txHash || undefined}
              explorerUrl={receipt.result.explorerUrl || undefined}
              isInline
              onActionAgain={() => setReceipt(null)}
              onClose={onClose}
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_366px] gap-5 pt-5 items-start">
            {/* ── LEFT COLUMN: Compact Market Context ── */}
            <div className="space-y-3.5 min-w-0">
              {/* 2×2 KPI Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-2xl p-3.5" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.07)' }}>
                  <div className="text-[9px] uppercase tracking-widest" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                    {isMarketMode ? 'Outstanding Loans' : 'Your Debt'}
                  </div>
                  <div className="text-xl font-medium text-white mt-1 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                    {isMarketMode
                      ? outstandingUsd !== null
                        ? formatCompactUsd(outstandingUsd)
                        : formatCompactAmount(activeMarket?.totalBorrowedAmount)
                      : `${formatCompactAmount(activeLoan?.borrowedNumber)} ${loanSymbol}`}
                  </div>
                  <div className="text-[11px] tabular-nums mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--fp-4)' }}>
                    {isMarketMode
                      ? `${formatCompactAmount(activeMarket?.totalBorrowedAmount)} ${loanSymbol}`
                      : `Col: ${formatCompactAmount(activeLoan?.collateralNumber)} ${collateralSymbol}`}
                  </div>
                </div>

                <div className="rounded-2xl p-3.5" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.07)' }}>
                  <div className="text-[9px] uppercase tracking-widest" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                    Total Liquidity
                  </div>
                  <div className="text-xl font-medium text-white mt-1 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                    {totalLiquidityUsd !== null
                      ? formatCompactUsd(totalLiquidityUsd)
                      : formatCompactAmount(activeMarket?.totalLiquidityAmount)}
                  </div>
                  <div className="text-[11px] tabular-nums mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--fp-4)' }}>
                    {activeMarket?.totalLiquidityAmount != null
                      ? `${formatCompactAmount(activeMarket.totalLiquidityAmount)} ${loanSymbol}`
                      : '—'}
                  </div>
                </div>

                <div className="rounded-2xl p-3.5" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.07)' }}>
                  <div className="text-[9px] uppercase tracking-widest" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                    Borrow Rate (6h)
                  </div>
                  <div className="text-xl font-medium text-white mt-1 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                    {formatPct(activeMarket?.borrowRate6h ?? activeMarket?.borrowApy ?? activeLoan?.borrowApy)}
                  </div>
                  <div className="text-[11px] tabular-nums mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--fp-4)' }}>
                    Instant: {formatPct(activeMarket?.borrowApy ?? activeLoan?.borrowApy)}
                  </div>
                </div>

                <div className="rounded-2xl p-3.5" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.07)' }}>
                  <div className="text-[9px] uppercase tracking-widest" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                    Lend Rate (6h)
                  </div>
                  <div
                    className="text-xl font-medium mt-1 tabular-nums"
                    style={{
                      fontFamily: 'var(--fonts--space-grotesk)',
                      color: activeMarket?.lendRate6h != null ? 'var(--earned-green)' : 'var(--fp-4)',
                    }}
                  >
                    {formatPct(activeMarket?.lendRate6h)}
                  </div>
                  <div className="text-[11px] mt-0.5" style={{ color: 'var(--fp-4)' }}>
                    Variable avg
                  </div>
                </div>
              </div>

              {/* Compact Tabs: Overview | Rates | Risk */}
              <div
                role="tablist"
                aria-label="Market details"
                className="grid grid-cols-3 p-1 rounded-full"
                style={{ background: 'rgba(255, 255, 255, 0.04)', border: '1px solid rgba(255, 255, 255, 0.07)' }}
              >
                {([
                  { id: 'overview', label: 'Overview' },
                  { id: 'rates', label: 'Rates' },
                  { id: 'risk', label: 'Risk' },
                ] as const).map((tab) => {
                  const active = infoTab === tab.id
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setInfoTab(tab.id)}
                      className="py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer"
                      style={{
                        color: active ? '#ffffff' : 'var(--fp-3)',
                        background: active ? 'rgba(152, 150, 255, 0.22)' : 'transparent',
                        border: active ? '1px solid rgba(152, 150, 255, 0.38)' : '1px solid transparent',
                      }}
                    >
                      {tab.label}
                    </button>
                  )
                })}
              </div>

              {/* Tab Content Card */}
              <div
                className="rounded-2xl p-4 space-y-2.5 text-xs"
                style={{ background: 'rgba(255, 255, 255, 0.025)', border: '1px solid rgba(255, 255, 255, 0.07)' }}
              >
                {infoTab === 'overview' && (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--fp-3)' }}>{isAave ? 'Max CF' : 'LLTV'}</span>
                      <span className="tabular-nums font-medium" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--secondary-colors--sky-sync)' }}>
                        {isAave && aaveCollaterals.length === 0 ? '—' : formatLltv(activeMarket?.lltv)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--fp-3)' }}>Utilization</span>
                      <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                        {formatPct(activeMarket?.utilization, 2)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--fp-3)' }}>Market Liquidity</span>
                      <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                        {activeMarket
                          ? `${formatCompactAmount(activeMarket.liquidityAmount)} ${loanSymbol}${marketLiquidityUsd !== null ? ` (${formatCompactUsd(marketLiquidityUsd)})` : ''}`
                          : '—'}
                      </span>
                    </div>
                    {isAave ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span style={{ color: 'var(--fp-3)' }}>Spoke</span>
                          <span className="tabular-nums font-medium" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--secondary-colors--sky-sync)' }}>
                            {activeMarket?.spokeName || 'Main'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span style={{ color: 'var(--fp-3)' }}>Total Supplied</span>
                          <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                            {activeMarket?.totalCollateralAmount != null
                              ? `${formatCompactAmount(activeMarket.totalCollateralAmount)} ${loanSymbol}${activeMarket.totalCollateralUsd != null ? ` (${formatCompactUsd(activeMarket.totalCollateralUsd)})` : ''}`
                              : '—'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span style={{ color: 'var(--fp-3)' }}>Spoke Contract</span>
                          {activeMarket?.spokeAddress && /^0x[a-fA-F0-9]{40}$/.test(activeMarket.spokeAddress) ? (
                            <a
                              href={getExplorerAddressUrl('Arc', activeMarket.spokeAddress, 'mainnet')}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 hover:underline"
                              style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--secondary-colors--sky-sync)' }}
                            >
                              <span>{shortAddress(activeMarket.spokeAddress)}</span>
                              <ExternalLink size={11} />
                            </a>
                          ) : (
                            <span style={{ color: 'var(--fp-4)' }}>—</span>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span style={{ color: 'var(--fp-3)' }}>Reallocatable Liquidity</span>
                          <span className="tabular-nums font-medium" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--secondary-colors--sky-sync)' }}>
                            {activeMarket?.reallocatableLiquidityAmount != null
                              ? `${formatCompactAmount(activeMarket.reallocatableLiquidityAmount)} ${loanSymbol}`
                              : '—'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span style={{ color: 'var(--fp-3)' }}>Total Collateral</span>
                          <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                            {activeMarket?.totalCollateralAmount != null
                              ? `${formatCompactAmount(activeMarket.totalCollateralAmount)} ${collateralSymbol}${totalCollateralUsd !== null ? ` (${formatCompactUsd(totalCollateralUsd)})` : ''}`
                              : '—'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span style={{ color: 'var(--fp-3)' }}>Oracle Contract</span>
                          {activeMarket?.oracleAddress ? (
                            <a
                              href={getExplorerAddressUrl('Arc', activeMarket.oracleAddress, 'mainnet')}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 hover:underline"
                              style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--secondary-colors--sky-sync)' }}
                            >
                              <span>{shortAddress(activeMarket.oracleAddress)}</span>
                              <ExternalLink size={11} />
                            </a>
                          ) : (
                            <span style={{ color: 'var(--fp-4)' }}>—</span>
                          )}
                        </div>
                      </>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--fp-3)' }}>Created On</span>
                      <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                        {formatUtcDate(activeMarket?.creationTimestamp)}
                      </span>
                    </div>
                  </>
                )}

                {infoTab === 'rates' && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-[10px] uppercase tracking-wider pb-1 border-b border-white/[0.06]" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                      <span>Window</span>
                      <div className="grid grid-cols-2 gap-6 text-right w-32">
                        <span>Borrow</span>
                        <span>Lend</span>
                      </div>
                    </div>
                    {([
                      ['Instant', activeMarket?.borrowApy ?? activeLoan?.borrowApy, null],
                      ['6h Avg', activeMarket?.borrowRate6h, activeMarket?.lendRate6h],
                      ['24h Avg', activeMarket?.borrowRate24h, activeMarket?.lendRate24h],
                      ['7D Avg', activeMarket?.borrowRate7d, activeMarket?.lendRate7d],
                      ['30D Avg', activeMarket?.borrowRate30d, activeMarket?.lendRate30d],
                    ] as const).map(([label, bRate, lRate]) => (
                      <div key={label} className="flex items-center justify-between">
                        <span style={{ color: 'var(--fp-3)' }}>{label}</span>
                        <div className="grid grid-cols-2 gap-6 text-right w-32 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                          <span className="font-medium text-white">{formatPct(bRate)}</span>
                          <span className="font-medium" style={{ color: lRate != null ? 'var(--earned-green)' : 'var(--fp-4)' }}>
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
                      <span style={{ color: 'var(--fp-3)' }}>{isAave ? 'Max Collateral Factor' : 'Liquidation LTV'}</span>
                      <span className="tabular-nums font-medium" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--secondary-colors--sky-sync)' }}>
                        {isAave && aaveCollaterals.length === 0 ? '—' : formatPct(activeMarket?.lltv, 2)}
                      </span>
                    </div>
                    {isAave ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span style={{ color: 'var(--fp-3)' }}>Spoke Contract</span>
                          {activeMarket?.spokeAddress && /^0x[a-fA-F0-9]{40}$/.test(activeMarket.spokeAddress) ? (
                            <a
                              href={getExplorerAddressUrl('Arc', activeMarket.spokeAddress, 'mainnet')}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 hover:underline"
                              style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--secondary-colors--sky-sync)' }}
                            >
                              <span>{shortAddress(activeMarket.spokeAddress)}</span>
                              <ExternalLink size={11} />
                            </a>
                          ) : (
                            <span style={{ color: 'var(--fp-4)' }}>—</span>
                          )}
                        </div>
                        <div className="flex items-start justify-between gap-2">
                          <span style={{ color: 'var(--fp-3)' }}>Accepted Collateral</span>
                          {aaveCollaterals.length > 0 ? (
                            <div className="flex flex-wrap justify-end gap-1.5">
                              {aaveCollaterals.map((c) => (
                                <span
                                  key={c.symbol}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] text-white"
                                  style={{ background: 'rgba(255, 255, 255, 0.05)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
                                >
                                  <TokenCircle symbol={c.symbol} logoUri={c.logoUri} size={20} />
                                  <span>{c.symbol}</span>
                                  {c.collateralFactor != null && (
                                    <span className="tabular-nums" style={{ color: 'var(--secondary-colors--sky-sync)' }}>
                                      {formatPct(c.collateralFactor, 0)}
                                    </span>
                                  )}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span style={{ color: 'var(--fp-4)' }}>None</span>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span style={{ color: 'var(--fp-3)' }}>Oracle Contract</span>
                          {activeMarket?.oracleAddress ? (
                            <a
                              href={getExplorerAddressUrl('Arc', activeMarket.oracleAddress, 'mainnet')}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 hover:underline"
                              style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--secondary-colors--sky-sync)' }}
                            >
                              <span>{shortAddress(activeMarket.oracleAddress)}</span>
                              <ExternalLink size={11} />
                            </a>
                          ) : (
                            <span style={{ color: 'var(--fp-4)' }}>—</span>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span style={{ color: 'var(--fp-3)' }}>Trusted Curators</span>
                          {trustedBy.length > 0 ? (
                            <span className="inline-flex items-center -space-x-1.5 hover:space-x-1.5 transition-all duration-500 ease-out">
                              {trustedBy.map((c, index) => (
                                <span
                                  key={c.name}
                                  title={c.name}
                                  className="relative transition-all duration-300 ease-out rounded-full ring-2 ring-[#0b0d18] shadow-[0_4px_12px_rgba(0,0,0,0.45)] hover:scale-125 hover:z-30 cursor-pointer shrink-0"
                                  style={{ zIndex: trustedBy.length + 1 - index }}
                                >
                                  {c.imageUrl ? (
                                    <img
                                      src={c.imageUrl}
                                      alt={c.name}
                                      className="w-5 h-5 rounded-full object-cover bg-[#141727] block"
                                    />
                                  ) : (
                                    <span
                                      className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[9px] font-semibold"
                                      style={{ background: 'rgba(172, 198, 233, 0.16)', color: 'var(--secondary-colors--sky-sync)' }}
                                    >
                                      {(c.name[0] || '?').toUpperCase()}
                                    </span>
                                  )}
                                </span>
                              ))}
                            </span>
                          ) : (
                            <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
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
              {/* Aave V4 Borrow / Repay Switcher */}
              {isAave && (
                <div
                  className="grid grid-cols-2 p-1 rounded-full"
                  style={{ background: 'rgba(255, 255, 255, 0.04)', border: '1px solid rgba(255, 255, 255, 0.07)' }}
                >
                  {(['borrow', 'repay'] as const).map((tab) => {
                    const active = aaveAction === tab
                    return (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => {
                          setAaveAction(tab)
                          setAmount('')
                          setAaveUseMax(false)
                          setAaveSuppliedStep(null)
                          setMaxReserveNotice(null)
                          setError(null)
                        }}
                        className="py-1.5 rounded-full text-xs font-semibold capitalize transition-all cursor-pointer"
                        style={{
                          color: active ? '#ffffff' : 'var(--fp-3)',
                          background: active ? 'rgba(152, 150, 255, 0.22)' : 'transparent',
                          border: active ? '1px solid rgba(152, 150, 255, 0.38)' : '1px solid transparent',
                        }}
                      >
                        {tab}
                      </button>
                    )
                  })}
                </div>
              )}

              {/* Active Loan Mode Switcher (Morpho) */}
              {!isAave && !isMarketMode && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-3)' }}>
                      Loan #{activeLoan!.loanId.slice(0, 8)}
                    </span>
                    <span
                      className="px-2 py-0.5 rounded-full text-[10px] font-semibold tabular-nums"
                      style={{
                        fontFamily: 'var(--fonts--space-mono)',
                        color: hfColor,
                        background: 'rgba(255, 255, 255, 0.04)',
                        border: `1px solid ${hfColor}`,
                      }}
                    >
                      HF: {formatHealthFactor(activeLoan?.healthFactor)}x
                    </span>
                  </div>
                  <div
                    className="grid grid-cols-3 p-1 rounded-full"
                    style={{ background: 'rgba(255, 255, 255, 0.04)', border: '1px solid rgba(255, 255, 255, 0.07)' }}
                  >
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
                            setMaxReserveNotice(null)
                            setError(null)
                          }}
                          className="py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer"
                          style={{
                            color: active ? '#ffffff' : 'var(--fp-3)',
                            background: active ? 'rgba(152, 150, 255, 0.22)' : 'transparent',
                            border: active ? '1px solid rgba(152, 150, 255, 0.38)' : '1px solid transparent',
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
                  <span className="text-[11px]" style={{ color: 'var(--fp-3)' }}>
                    Collateral Asset
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    {aaveCollaterals.map((c, idx) => {
                      const active = c.symbol === collateralSymbol
                      return (
                        <button
                          key={c.symbol}
                          type="button"
                          disabled={isSubmitting || Boolean(aaveSuppliedStep)}
                          onClick={() => {
                            setAaveCollateralIdx(idx)
                            setAmount('')
                            setMaxReserveNotice(null)
                            setError(null)
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-all cursor-pointer disabled:opacity-50"
                          style={{
                            color: active ? '#ffffff' : 'var(--fp-3)',
                            background: active ? 'rgba(152, 150, 255, 0.22)' : 'rgba(255, 255, 255, 0.04)',
                            border: active ? '1px solid rgba(152, 150, 255, 0.45)' : '1px solid rgba(255, 255, 255, 0.08)',
                          }}
                        >
                          <TokenCircle symbol={c.symbol} logoUri={c.logoUri} size={20} />
                          <span>{c.symbol}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Step-1 Collateral Supplied Recovery Banner (Aave V4) */}
              {isAaveBorrowMode && aaveSuppliedStep && (
                <div
                  className="flex items-start gap-2.5 p-3 rounded-xl text-xs"
                  style={{
                    background: 'rgba(134, 239, 172, 0.08)',
                    border: '1px solid rgba(134, 239, 172, 0.3)',
                    color: 'var(--earned-green)',
                  }}
                >
                  <Check size={14} className="shrink-0 mt-0.5" />
                  <span className="leading-relaxed">
                    {aaveSuppliedStep.amount} {aaveSuppliedStep.symbol} supplied as collateral ({shortAddress(aaveSuppliedStep.txHash)}). Confirm below to finish borrowing.
                  </span>
                </div>
              )}

              {/* Primary Editable Input Box */}
              {needsAmount || isAaveBorrowMode ? (
                <AssetInputPanel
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
                  maxDecimals={8}
                  placeholder="0.00"
                  tokenSymbol={activeTokenSymbol}
                  tokenIcon={resolveAssetIcon(activeTokenSymbol, activeTokenLogo)}
                  tokenListAvailable={false}
                  balance={
                    isAave && aaveAction === 'repay'
                      ? walletConnected
                        ? isLoadingBalance
                          ? '…'
                          : formatCompactAmount(aaveMaxRepay)
                        : undefined
                      : isAaveBorrowMode || isMarketMode || loanAction === 'collateral'
                        ? walletConnected
                          ? isLoadingBalance
                            ? '…'
                            : maxCollateralSpendable !== null
                              ? formatCompactAmount(maxCollateralSpendable)
                              : undefined
                          : undefined
                        : loanAction === 'repay' && activeLoan
                          ? activeLoan.borrowedNumber.toFixed(4)
                          : undefined
                  }
                  onMaxClick={
                    aaveSuppliedStep
                      ? undefined
                      : isAave && aaveAction === 'repay'
                        ? walletConnected && aaveMaxRepay > 0
                          ? () => { void handleSetMax() }
                          : undefined
                        : isAaveBorrowMode || isMarketMode || loanAction === 'collateral'
                          ? walletConnected && collateralBalance !== null && collateralBalance > 0
                            ? () => { void handleSetMax() }
                            : undefined
                          : loanAction === 'repay' && activeLoan
                            ? () => { void handleSetMax() }
                            : undefined
                  }
                  quickPercentages={aaveSuppliedStep ? undefined : [25, 50, 75, 100]}
                  onSelectPercentage={aaveSuppliedStep ? undefined : handleQuickPercentage}
                  fiatEstimate={inputUsd !== null ? `≈ ${formatCompactUsd(inputUsd)} USD` : ''}
                  disabled={isSubmitting || isResolvingMax || Boolean(aaveSuppliedStep)}
                  readOnly={Boolean(aaveSuppliedStep)}
                  error={exceedsCollateralBalance || aaveExceedsLimit}
                  gasReserveNotice={amount ? maxReserveNotice : null}
                />
              ) : (
                <div
                  className="rounded-2xl p-4 space-y-2 text-xs"
                  style={{ background: 'rgba(11, 13, 24, 0.85)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
                >
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--fp-3)' }}>Full Debt to Repay</span>
                    <span className="font-mono font-semibold text-white">
                      {activeLoan?.borrowedAmount} {loanSymbol}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--fp-3)' }}>Collateral Returned</span>
                    <span className="font-mono font-semibold" style={{ color: 'var(--earned-green)' }}>
                      {activeLoan?.collateralAmount} {collateralSymbol}
                    </span>
                  </div>
                  <p className="text-[11px] pt-2 border-t border-white/[0.06]" style={{ color: 'var(--fp-4)' }}>
                    Repays 100% of principal + accrued interest and unlocks your full {collateralSymbol} collateral atomically.
                  </p>
                </div>
              )}

              {/* Paired Read-Only Borrow Quote Box (Morpho & Aave V4 Borrow Mode) */}
              {(isAaveBorrowMode || (!isAave && isMarketMode)) && (
                <div className="space-y-2">
                  <AssetInputPanel
                    label="Borrow"
                    amount={
                      computedBorrowNum > 0
                        ? computedBorrowNum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                        : '0.00'
                    }
                    readOnly={true}
                    isLoading={!isAave && isLoadingPreview}
                    placeholder="0.00"
                    tokenSymbol={loanSymbol}
                    tokenIcon={resolveAssetIcon(loanSymbol, loanLogo)}
                    tokenListAvailable={false}
                    balance={
                      isAaveBorrowMode
                        ? formatCompactAmount(aaveExistingBorrowable)
                        : formatCompactAmount(activeMarket?.liquidityAmount)
                    }
                    fiatEstimate={`${borrowPreviewUsd !== null ? `≈ ${formatCompactUsd(borrowPreviewUsd)} USD · ` : ''}Target HF: ${formatHealthFactor(isAaveBorrowMode ? targetHf : (borrowEstimate?.resultingHf ?? targetHf))}x${(isAaveBorrowMode ? aaveBorrowQuote?.cappedByLiquidity : borrowEstimate?.cappedByLiquidity) ? ' · Capped by liquidity' : ''}`}
                    disabled={isSubmitting}
                  />

                  <div className="grid grid-cols-3 gap-1.5">
                    {HEALTH_PRESETS.map((preset) => {
                      const active = targetHf === preset.hf
                      return (
                        <button
                          key={preset.hf}
                          type="button"
                          onClick={() => setTargetHf(preset.hf)}
                          className="px-2 py-1.5 rounded-xl text-[11px] font-medium transition-all cursor-pointer"
                          style={{
                            color: active ? '#ffffff' : 'var(--fp-3)',
                            background: active ? 'rgba(152, 150, 255, 0.22)' : 'rgba(255, 255, 255, 0.03)',
                            border: active ? '1px solid rgba(152, 150, 255, 0.45)' : '1px solid rgba(255, 255, 255, 0.07)',
                          }}
                        >
                          {preset.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Unified Summary Rows */}
              <div
                className="rounded-2xl p-3.5 space-y-2 text-xs"
                style={{ background: 'rgba(255, 255, 255, 0.02)', border: '1px solid rgba(255, 255, 255, 0.06)' }}
              >
                {isAave ? (
                  aaveAction === 'borrow' ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ color: 'var(--fp-3)' }}>Collateral ({collateralSymbol})</span>
                        <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                          {aaveSuppliedStep
                            ? `${formatCompactAmount(Number.parseFloat(aaveSuppliedStep.amount))} ${collateralSymbol}`
                            : numericAmount > 0
                              ? formatCompactAmount(numericAmount)
                              : '0.00'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ color: 'var(--fp-3)' }}>Loan ({loanSymbol})</span>
                        <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                          {computedBorrowNum > 0
                            ? computedBorrowNum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                            : '0.00'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ color: 'var(--fp-3)' }}>Est. LTV / Max CF</span>
                        <span className="tabular-nums font-medium" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--secondary-colors--sky-sync)' }}>
                          {estimatedLtvPct !== null ? `${estimatedLtvPct.toFixed(2)}%` : '—'} / {aaveCollateralFactor != null ? formatPct(aaveCollateralFactor, 2) : '—'}
                        </span>
                      </div>
                      {aaveExistingBorrowable > 0 && (
                        <div className="flex items-center justify-between gap-2">
                          <span style={{ color: 'var(--fp-3)' }}>Borrowable (Existing)</span>
                          <span className="tabular-nums font-medium" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--earned-green)' }}>
                            {formatCompactAmount(aaveExistingBorrowable)} {loanSymbol}
                          </span>
                        </div>
                      )}
                      {aaveSpokePosition?.healthFactor != null && (
                        <div className="flex items-center justify-between gap-2">
                          <span style={{ color: 'var(--fp-3)' }}>Current Spoke HF</span>
                          <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                            {formatHealthFactor(aaveSpokePosition.healthFactor)}x
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ color: 'var(--fp-3)' }}>Pool Liquidity</span>
                        <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                          {activeMarket ? `${formatCompactAmount(activeMarket.liquidityAmount)} ${loanSymbol}` : '—'}
                        </span>
                      </div>
                      <p className="text-[11px] pt-2 border-t border-white/[0.06] leading-relaxed" style={{ color: 'var(--fp-4)' }}>
                        {aaveSuppliedStep
                          ? `Collateral is confirmed on the ${activeMarket?.spokeName || 'Main'} Spoke. Confirm borrow to complete.`
                          : aaveCanBorrowExistingOnly
                            ? `Uses your existing collateral on the ${activeMarket?.spokeName || 'Main'} Spoke (single borrow transaction).`
                            : `Requires 2 steps on the ${activeMarket?.spokeName || 'Main'} Spoke: supply ${collateralSymbol} as collateral, then borrow ${loanSymbol}.`}
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ color: 'var(--fp-3)' }}>Your Debt</span>
                        <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                          {numericAmount > 0
                            ? `${formatCompactAmount(aaveDebt)} → ${formatCompactAmount(Math.max(0, aaveDebt - numericAmount))} ${loanSymbol}`
                            : `${formatCompactAmount(aaveDebt)} ${loanSymbol}`}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ color: 'var(--fp-3)' }}>Wallet Balance</span>
                        <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                          {walletConnected ? `${formatCompactAmount(aaveWalletBal)} ${loanSymbol}` : '—'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ color: 'var(--fp-3)' }}>Max Collateral Factor</span>
                        <span className="tabular-nums font-medium" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--secondary-colors--sky-sync)' }}>
                          {aaveCollaterals.length > 0 ? formatPct(activeMarket?.lltv, 2) : '—'}
                        </span>
                      </div>
                      <p className="text-[11px] pt-2 border-t border-white/[0.06] leading-relaxed" style={{ color: 'var(--fp-4)' }}>
                        If ERC-20 allowance is insufficient, your wallet will prompt for an approval transaction before repayment.
                      </p>
                    </>
                  )
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--fp-3)' }}>Collateral ({collateralSymbol})</span>
                      <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                        {isMarketMode
                          ? numericAmount > 0
                            ? formatCompactAmount(numericAmount)
                            : '0.00'
                          : formatCompactAmount(activeLoan?.collateralNumber)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--fp-3)' }}>Loan ({loanSymbol})</span>
                      <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                        {isMarketMode
                          ? computedBorrowNum > 0
                            ? computedBorrowNum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                            : '0.00'
                          : formatCompactAmount(activeLoan?.borrowedNumber)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--fp-3)' }}>Est. LTV / Liq. LTV</span>
                      <span className="tabular-nums font-medium" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--secondary-colors--sky-sync)' }}>
                        {estimatedLtvPct !== null ? `${estimatedLtvPct.toFixed(2)}%` : '—'} / {formatPct(activeMarket?.lltv, 2)}
                      </span>
                    </div>
                    {(borrowEstimate?.estLiqPrice || activeLoan?.liquidationPrice) && (
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ color: 'var(--fp-3)' }}>Est. Liquidation Price</span>
                        <span className="tabular-nums font-medium" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--secondary-colors--blockstream-gold)' }}>
                          {borrowEstimate?.estLiqPrice
                            ? `$${borrowEstimate.estLiqPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                            : activeLoan?.liquidationPrice}{' '}
                          {loanSymbol}
                        </span>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Low Health Factor Warning (Morpho) */}
              {!isAave && ((isMarketMode && targetHf < 1.35) ||
                (!isMarketMode && activeLoan?.healthFactor !== null && (activeLoan?.healthFactor ?? 99) < 1.35)) && (
                  <div
                    className="flex items-start gap-2.5 p-3 rounded-xl text-xs"
                    style={{
                      background: 'rgba(233, 161, 63, 0.1)',
                      border: '1px solid rgba(233, 161, 63, 0.35)',
                      color: 'var(--secondary-colors--blockstream-gold)',
                    }}
                  >
                    <ShieldAlert size={15} className="shrink-0 mt-0.5" />
                    <span>
                      Low health factor carries elevated liquidation risk if {collateralSymbol} price drops relative to {loanSymbol}.
                    </span>
                  </div>
                )}

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 p-3 rounded-xl text-xs"
                  style={{
                    background: 'rgba(239, 68, 68, 0.1)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
                    color: '#f87171',
                  }}
                >
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <FintechActionButton
                type="submit"
                disabled={
                  !isEvmSignerReady ||
                  isSubmitting ||
                  (isAave
                    ? !aaveReserveId ||
                      (aaveAction === 'borrow'
                        ? (!aaveSuppliedStep && !aaveCanBorrowExistingOnly && (!activeAaveCollateral?.reserveId || activeAaveCollateral.canSupply === false || numericAmount <= 0 || exceedsCollateralBalance)) ||
                          Boolean(aaveBorrowQuote?.missingPrice) ||
                          computedBorrowNum <= 0
                        : !(aaveUseMax && aaveDebt > 0) && (numericAmount <= 0 || aaveExceedsLimit))
                    : (needsAmount && numericAmount <= 0) ||
                      exceedsCollateralBalance ||
                      (isMarketMode && (isLoadingPreview || computedBorrowNum <= 0)))
                }
                loading={isSubmitting}
                loadingText={isAave && stepText ? stepText : 'Signing Transaction…'}
              >
                {!walletConnected
                  ? 'Connect EVM Wallet'
                  : !isEvmSignerReady
                    ? 'EVM Browser Wallet Required'
                    : isAave
                      ? !aaveReserveId
                        ? 'Market Unavailable'
                        : aaveAction === 'borrow'
                          ? exceedsCollateralBalance
                            ? `Insufficient ${collateralSymbol} Balance`
                            : aaveBorrowQuote?.missingPrice
                              ? 'Price Unavailable'
                              : aaveSuppliedStep && computedBorrowNum > 0
                                ? `Retry Borrow ${computedBorrowNum.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${loanSymbol}`
                                : computedBorrowNum > 0
                                  ? aaveCanBorrowExistingOnly
                                    ? `Borrow ${computedBorrowNum.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${loanSymbol}`
                                    : `Supply & Borrow ${computedBorrowNum.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${loanSymbol}`
                                  : `Enter ${collateralSymbol} Collateral`
                          : aaveExceedsLimit
                            ? `Insufficient ${loanSymbol} Balance`
                            : aaveUseMax && aaveDebt > 0
                              ? `Repay MAX ${loanSymbol}`
                              : `Repay ${numericAmount > 0 ? `${amount} ` : ''}${loanSymbol}`
                      : exceedsCollateralBalance
                        ? `Insufficient ${collateralSymbol} Balance`
                        : isMarketMode
                          ? isLoadingPreview
                            ? 'Calculating Quote…'
                            : computedBorrowNum > 0
                              ? `Borrow ${computedBorrowNum.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${loanSymbol}`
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
        )}
      </div>
    </div>,
    document.body
  )
}
