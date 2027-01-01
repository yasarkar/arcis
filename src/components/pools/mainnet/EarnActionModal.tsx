import { usePoolDialog, usePoolTabs } from './poolAccessibility'
import { resolveUsdValue as resolveUsdAmount } from './earnTableConfig'
import {
  formatAssetAmount,
  formatCompactAmount,
  formatCompactUsd,
  formatHealthFactor,
  formatProtocolLabel,
  formatRatePct as formatPct,
  formatTrimmedPct as formatSmartPct,
} from './poolFormatting'
import { poolWallet } from '../../../services/poolWallet'
// src/components/pools/mainnet/EarnActionModal.tsx
// Minimal 2-column Morpho-inspired Deposit / Withdraw / Claim Rewards modal for all Arc Mainnet Earn vaults (Morpho, Veda, Aave V4).
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Gift,
  Lock,
  X,
} from 'lucide-react'
import { createElement, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import EurcIcon from '../../../assets/Token-Icon/EURC Token.svg'
import UsdcIcon from '../../../assets/Token-Icon/USDC Token.svg'
import CirBtcIcon from '../../../assets/Token-Icon/cirBTC Token.svg'
import aaveIcon from '../../../assets/protocols/aave.svg'
import vedaIcon from '../../../assets/protocols/veda.svg'
import CircleIcon from '../../../assets/swap-routers/circle.svg'
import { getExplorerAddressUrl, getExplorerTxUrl } from '../../../config/networks/networkRegistry'
import { getTokenIcon } from '../../../config/tokenIcons'
import { useBodyScrollLock } from '../../../hooks/useBodyScrollLock'
import { useLiveTokenPrices } from '../../../hooks/useLiveTokenPrices'
import { useWalletTestnetBalances } from '../../../hooks/useWalletTestnetBalances'
import { previewAaveWithdrawal, type AaveSpokePosition, type AaveUserReserveState, PreviousTransaction, PendingTransaction, executeAaveAction, type AaveUserSupply } from '../../../services/aaveV4Service'
import { useMorphoConsent } from './MorphoConsent'
import { usePoolBalance } from '../../../hooks/usePoolBalance'
import { assertPoolBalance, decimalText, limitAmount, poolGasReserveNotice } from '../../../services/poolAmounts'
import {
  executeEarnClaimRewards,
  executeEarnDeposit,
  executeEarnWithdraw,
  fetchDetailedEarnPosition,
  type EarnActionResult,
  type EarnVault,
  type EarnVaultPosition,
} from '../../../services/earnService'
import type { TokenPriceMap } from '../../../services/tokenPriceService'
import { formatBroadcastErrorMessage, normalizeAppError } from '../../../utils/errorNormalizer'
import { recordPoolAction, recordRewardClaim, type PoolReceipt } from '../../../services/poolReceipt'
import { useBroadcast } from '../../BroadcastNotification'
import { ChainIcon } from '../../common/ChainIcon'
import { Tooltip } from '../../common/Tooltip'
import { AssetInputPanel } from '../../fintech/AssetInputPanel'
import { FintechActionButton } from '../../fintech/FintechActionButton'
import { ProtocolIcon } from './ProtocolIcon'

export interface EarnActionModalProps {
  vault: EarnVault | null
  initialAction?: 'deposit' | 'withdraw'
  initialAmount?: string
  position?: EarnVaultPosition
  aaveSupplyPosition?: AaveUserSupply
  aaveReserveState?: AaveUserReserveState
  aaveSpokePosition?: AaveSpokePosition
  positionUpdatedAt?: number
  walletAddress: string
  walletConnected: boolean
  provider?: unknown
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  onClose: () => void
  onSuccess: (txHash?: string) => void
}

type InfoTab = 'overview' | 'exposure' | 'risk'

function resolveAssetIcon(symbol: string, logoUri?: string | null): string | undefined {
  if (logoUri) return logoUri
  const upper = symbol.trim().toUpperCase()
  if (upper === 'USDC') return UsdcIcon
  if (upper === 'EURC') return EurcIcon
  if (upper === 'CIRBTC' || upper === 'BTC') return CirBtcIcon
  return getTokenIcon(symbol)
}

const MORPHO_BADGE_SCRIPT_SRC = 'https://brand.morpho.org/snippet.js'
function PoweredByMorphoBadge() {
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    if (typeof document === 'undefined' || typeof customElements === 'undefined') return
    void customElements.whenDefined('powered-by-morpho').then(() => setLoaded(true))
    if (customElements.get('powered-by-morpho')) return
    if (document.querySelector(`script[src="${MORPHO_BADGE_SCRIPT_SRC}"]`)) return
    const script = document.createElement('script')
    script.src = MORPHO_BADGE_SCRIPT_SRC
    script.async = true
    document.head.appendChild(script)
  }, [])

  return (
    <div className="flex w-full items-center justify-center overflow-visible">
      {!loaded && (
        <a
          href="https://morpho.org/disclaimers/"
          target="_blank"
          rel="noreferrer"
          className="text-xs font-medium text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] underline rounded-sm v2-focus-ring"
        >
          Powered by Morpho
        </a>
      )}
      {createElement('powered-by-morpho', {
        theme: 'light',
        placement: 'center',
      })}
    </div>
  )
}

const PROTOCOL_ATTRIBUTION: Record<
  string,
  {
    label: string
    icon: string
    iconClassName: string
    disclaimerPrefix: string
    linkLabel: string
    linkHref: string
    tooltipId: string
  }
> = {
  AAVE: {
    label: 'Aave V4',
    icon: aaveIcon,
    iconClassName: 'h-[14px] w-auto brightness-0 opacity-75',
    disclaimerPrefix:
      'This application provides independent access to Aave V4 markets. However, this application is independently developed and operated by a third party. It is not operated, controlled, or maintained by the Aave DAO, Aave Labs, or related contributors. Accessing the Aave Protocol through this application is governed by the application’s Terms of Use and Aave’s ',
    linkLabel: 'Terms',
    linkHref: 'https://aave.com/legal',
    tooltipId: 'powered-by-aave-tooltip',
  },
  VEDA: {
    label: 'Veda',
    icon: vedaIcon,
    iconClassName: 'h-[17px] w-[17px] brightness-0 opacity-75',
    disclaimerPrefix:
      'This application provides independent access to Veda vaults. However, this application is independently developed and operated by a third party. It is not operated, controlled, or maintained by Veda Labs or related contributors. Accessing the Veda Protocol through this application is governed by the application’s Terms of Use and Veda’s ',
    linkLabel: 'Disclaimer',
    linkHref: 'https://veda.tech/',
    tooltipId: 'powered-by-veda-tooltip',
  },
}

export function PoweredByProtocolBadge({ protocol }: { protocol: string }) {
  const key = protocol.trim().toUpperCase()
  if (key === 'MORPHO') return <PoweredByMorphoBadge />

  const meta = PROTOCOL_ATTRIBUTION[key]
  if (!meta) return null

  return (
    <div className="flex w-full items-center justify-center overflow-visible">
      <div className="relative w-max group" style={{ fontFamily: 'var(--v2-font-sans)' }}>
        <div
          tabIndex={0}
          role="img"
          aria-label={`Powered by ${meta.label}`}
          aria-describedby={meta.tooltipId}
          className="flex items-center justify-center h-[38px] px-4 rounded-full cursor-pointer text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors v2-focus-ring select-none"
        >
          <span className="text-[13px] font-medium leading-none whitespace-nowrap">
            Powered by
          </span>
          <img
            src={meta.icon}
            alt=""
            aria-hidden="true"
            className={`ml-[6px] mr-[6px] object-contain shrink-0 ${meta.iconClassName}`}
          />
          <span className="text-[13px] font-semibold text-[var(--v2-ink)] leading-none whitespace-nowrap">
            {meta.label}
          </span>
        </div>
        <div
          id={meta.tooltipId}
          role="tooltip"
          lang="en"
          className="absolute bottom-[46px] left-1/2 -translate-x-1/2 translate-y-[3px] opacity-0 invisible pointer-events-none group-hover:opacity-100 group-hover:visible group-hover:pointer-events-auto group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:visible group-focus-within:pointer-events-auto group-focus-within:translate-y-0 transition-[opacity,transform] duration-200 motion-reduce:transition-opacity w-max max-w-[min(309px,calc(100vw-32px))] max-[480px]:left-0 max-[480px]:translate-x-0 max-[480px]:max-w-[240px] rounded-2xl p-4 text-center text-xs font-normal leading-relaxed text-[var(--v2-ink-muted)] bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_20px_44px_-12px_rgba(11,26,51,0.18)] z-[50100] select-text after:content-[''] after:absolute after:left-0 after:right-0 after:top-full after:h-[12px]"
        >
          {meta.disclaimerPrefix}
          <a
            href={meta.linkHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--v2-accent-hover)] underline hover:opacity-85"
          >
            {meta.linkLabel}
          </a>
          . By using it, you acknowledge that you have read and understood these terms and the risks involved.
        </div>
      </div>
    </div>
  )
}

function TokenCircle({
  symbol,
  logoUri,
  size = 20,
}: {
  symbol: string
  logoUri?: string | null
  size?: number
}) {
  const icon = resolveAssetIcon(symbol, logoUri)
  const sizeClass = size === 34 ? 'w-[34px] h-[34px]' : 'w-5 h-5'
  if (icon) {
    return (
      <img
        src={icon}
        alt={symbol}
        className={`${sizeClass} rounded-full bg-[var(--v2-surface-subtle)] object-contain shrink-0`}
      />
    )
  }
  return (
    <span
      className={`inline-flex items-center justify-center ${sizeClass} rounded-full font-semibold shrink-0 bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]`}
      style={{
        fontSize: size === 34 ? 11 : 8,
        fontFamily: 'var(--v2-font-mono)',
      }}
    >
      {symbol.slice(0, 2).toUpperCase()}
    </span>
  )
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

function formatUtcDateTime(value: string): string {
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return value
  const d = new Date(ms)
  const date = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  const time = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' })
  return `${date}, ${time} UTC`
}

function shortAddress(value: string): string {
  if (!value || value.length < 12) return value
  return `${value.slice(0, 6)}…${value.slice(-4)}`
}

export function buildEarnBroadcastDetails(
  vault: Pick<EarnVault, 'name' | 'protocol' | 'asset' | 'currentApy'> & { assetLogoUri?: string | null },
  action: 'deposit' | 'withdraw',
  amount: string,
  extra?: { txHash?: string; explorerUrl?: string }
) {
  return {
    amount,
    tokenSymbol: vault.asset,
    tokenIcon: resolveAssetIcon(vault.asset, vault.assetLogoUri) ?? UsdcIcon,
    network: 'Arc',
    networkMode: 'mainnet' as const,
    poolName: `${vault.name} (${formatProtocolLabel(vault.protocol)})`,
    poolAction: action,
    ...(vault.currentApy > 0 ? { poolApy: (vault.currentApy * 100).toFixed(2) } : {}),
    ...extra,
  }
}

export default function EarnActionModal({
  vault,
  initialAction = 'deposit',
  initialAmount,
  position,
  aaveSupplyPosition,
  aaveReserveState,
  aaveSpokePosition,
  positionUpdatedAt,
  walletAddress,
  walletConnected,
  provider,
  authSource,
  onClose,
  onSuccess,
}: EarnActionModalProps) {
  const consent = useMorphoConsent(walletAddress, vault?.protocol.toUpperCase() === 'MORPHO')
  const isOpen = Boolean(vault)
  useBodyScrollLock(isOpen)

  const { addBroadcast, updateBroadcast } = useBroadcast()
  const { data: tokenPrices } = useLiveTokenPrices('Arc')
  const [infoTab, setInfoTab] = useState<InfoTab>('overview')
  const [action, setAction] = useState<'deposit' | 'withdraw'>(initialAction)
  const [amount, setAmount] = useState(() =>
    initialAmount && /^\d+(\.\d+)?$/.test(initialAmount.trim()) ? initialAmount.trim() : ''
  )
  const [useMax, setUseMax] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [stepText, setStepText] = useState<string | null>(null)
  const [isClaiming, setIsClaiming] = useState(false)
  const [copiedAddress, setCopiedAddress] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<PoolReceipt | null>(null)
  const [detail, setDetail] = useState<{ position: EarnVaultPosition; updatedAt?: number } | null>(null)
  const detailedPos = detail?.updatedAt === positionUpdatedAt ? detail?.position : null
  const [balanceRefreshTick, setBalanceRefreshTick] = useState(0)
  const { refetch: refetchWalletBalances } = useWalletTestnetBalances(walletAddress, {
    tokens: ['USDC', 'EURC'],
    enabled: isOpen && Boolean(walletAddress),
    networkMode: 'mainnet',
  })
  const spending = usePoolBalance(walletAddress, vault?.assetAddress ?? '', vault?.assetDecimals ?? 0,
    'earnDeposit', balanceRefreshTick)

  useEffect(() => {
    setInfoTab('overview')
    setAction(initialAction)
    setAmount(initialAmount && /^\d+(\.\d+)?$/.test(initialAmount.trim()) ? initialAmount.trim() : '')
    setUseMax(false)
    setStepText(null)
    setCopiedAddress(false)
    setError(null)
    setReceipt(null)
    setDetail(null)

  }, [vault?.id, vault?.vaultAddress, initialAction])

  useEffect(() => {
    setDetail(null)
    if (!vault || !provider || !walletConnected || vault.protocol.toUpperCase() === 'AAVE') return
    let active = true
    void fetchDetailedEarnPosition(provider, vault.vaultAddress, 'Arc', walletAddress).then((pos) => {
      if (active && pos) setDetail({ position: pos, updatedAt: positionUpdatedAt })
    })
    return () => {
      active = false
    }
  }, [vault, provider, walletConnected, walletAddress, balanceRefreshTick, positionUpdatedAt])

  const dialog = usePoolDialog(isOpen, () => { if (!isSubmitting) onClose() })
  const tabs = usePoolTabs(infoTab)

  const effectivePos = position?.assetsNumber != null ? position : detailedPos ?? position
  const isAaveVault = Boolean(vault && vault.protocol.trim().toUpperCase() === 'AAVE')
  const depositedBalance = isAaveVault ? (aaveSupplyPosition?.balance ?? 0) : (effectivePos?.assetsNumber ?? 0)
  const unknownBalance = effectivePos?.assetsNumber === null
  const withdrawableBalance = isAaveVault ? (aaveSupplyPosition?.withdrawable ?? 0) : depositedBalance
  const accruedRewards = isAaveVault ? [] : (detailedPos?.accruedRewards ?? position?.accruedRewards ?? [])

  const sortedCollateral = useMemo(() => {
    if (!vault) return []
    return vault.collateral
      .filter((c) => c.asset.trim().toLowerCase() !== 'idle')
      .slice()
      .sort((a, b) => ((b.allocationPct ?? -1) - (a.allocationPct ?? -1)) || (b.supplyUsd - a.supplyUsd))
  }, [vault])

  const previewKey = JSON.stringify([walletAddress, vault?.aaveReserveId, amount, useMax, aaveSupplyPosition?.balanceFormatted, aaveSpokePosition?.totalDebtUsd])
  const [preview, setPreview] = useState<{
    key: string
    data?: Awaited<ReturnType<typeof previewAaveWithdrawal>>
    error?: string
  } | null>(null)
  const needsPreview = isAaveVault && action === 'withdraw' && walletConnected && Boolean(vault?.aaveReserveId) &&
    withdrawableBalance > 0 && (useMax || Number(amount) > 0)
  useEffect(() => {
    setPreview(null)
    if (!needsPreview || !vault?.aaveReserveId) return
    let active = true
    const timer = setTimeout(() => {
      previewAaveWithdrawal({ sender: walletAddress, reserveId: vault.aaveReserveId!, amount, max: useMax })
        .then(data => { if (active) setPreview({ key: previewKey, data }) })
        .catch(err => { if (active) setPreview({ key: previewKey, error: err instanceof Error ? err.message : undefined }) })
    }, 300)
    return () => { active = false; clearTimeout(timer) }
  }, [previewKey, needsPreview, vault?.aaveReserveId, walletAddress, amount, useMax])
  const withdrawal = preview?.key === previewKey ? preview.data : undefined

  if (!vault) return null

  const protocolUpper = vault.protocol.trim().toUpperCase()
  const isMorpho = protocolUpper === 'MORPHO'
  const isVeda = protocolUpper === 'VEDA'
  const isAave = protocolUpper === 'AAVE'
  const protocolLabel = formatProtocolLabel(vault.protocol)
  const feeLabel = isAave ? 'Liquidity Fee' : 'Performance Fee'
  const hasReserveId = !isAave || Boolean(vault.aaveReserveId)
  const networkName = vault.chain || 'Arc'
  const rawStatus = String(vault.status || vault.liquidityStatus || '').trim().toLowerCase()
  const isVaultActive = ['', 'active', 'low_liquidity'].includes(rawStatus)
  const isEvmSignerReady = Boolean(walletConnected && provider && authSource !== 'passkey' && authSource !== 'ucw')
  const assetIcon = resolveAssetIcon(vault.asset, vault.assetLogoUri) ?? UsdcIcon
  const isSentinelGuarded = Boolean(vault.circleGuarded || vault.circleSentinel)

  const assetDec = Math.max(0, vault.assetDecimals)
  const available = vault.liquidityExact ?? decimalText(vault.availableLiquidity)
  const positionAmount = isAave ? aaveSupplyPosition?.withdrawableFormatted : effectivePos?.assetsFormatted
  const cap = action === 'deposit'
    ? limitAmount(assetDec, spending.data?.spendable, ...(isAave ? [decimalText(aaveReserveState?.suppliable ?? NaN)] : []))
    : limitAmount(assetDec, positionAmount, ...(isAave ? [] : [available]))
  const maxAvailable = Number(cap.max)
  const numericAmount = Number.parseFloat(amount) || 0
  const isUsingAaveMaxWithdraw = isAave && action === 'withdraw' && useMax && amount === cap.max &&
    aaveSupplyPosition?.balanceFormatted === aaveSupplyPosition?.withdrawableFormatted
  const isExceeding = amount !== '' && !cap.accepts(amount)
  const maxReserveNotice = action === 'deposit'
    ? poolGasReserveNotice(spending.data, amount, assetDec)
    : null
  const requiresHealthPreview = Boolean(aaveSupplyPosition?.isCollateral && aaveSpokePosition?.totalDebtUsd !== 0)
  const permitted = !isAave || (action === 'deposit'
    ? vault.canSupply !== false && aaveReserveState != null
    : vault.canWithdraw !== false && withdrawal != null &&
      (!requiresHealthPreview || withdrawal.before !== null))
  const canSubmitAmount = vault.assetDecimals >= 0 && permitted && !(action === 'withdraw' && unknownBalance) &&
    cap.accepts(amount) && Boolean(spending.data && !spending.data.gasShort)
  const isSubmitDisabled = !consent.ready || !isVaultActive || !hasReserveId || !isEvmSignerReady || isSubmitting || !canSubmitAmount
  const submitDisabledReason = isSubmitting || !isSubmitDisabled
    ? null
    : !isVaultActive
      ? 'This vault is currently not active.'
      : !hasReserveId
        ? 'This Aave V4 market is missing its reserve identifier.'
        : !walletConnected
          ? 'Connect an EVM browser wallet to continue.'
          : !isEvmSignerReady
            ? 'Switch to an EVM browser wallet (MetaMask, Rabby, or Coinbase) to sign on Arc.'
            : !consent.ready
              ? 'Accept the Morpho terms above before continuing.'
              : vault.assetDecimals < 0
                ? 'Asset decimals are unavailable for this vault.'
                : action === 'withdraw' && unknownBalance
                  ? 'Your vault position could not be read. Refresh and try again.'
                  : !spending.data
                    ? (spending.loading ? 'Checking wallet balance and Arc USDC gas reserve…' : 'Unable to read wallet balance or Arc USDC gas reserve.')
                    : spending.data.gasShort
                      ? 'Insufficient native USDC on Arc Mainnet for gas fees.'
                      : isAave && action === 'deposit' && vault.canSupply === false
                        ? 'Deposits are currently disabled for this Aave V4 reserve.'
                        : isAave && action === 'deposit' && aaveReserveState == null
                          ? 'Aave V4 reserve limits are still loading or unavailable.'
                          : isAave && action === 'withdraw' && vault.canWithdraw === false
                            ? 'Withdrawals are currently disabled for this Aave V4 reserve.'
                            : amount.trim() === '' || numericAmount <= 0
                              ? (action === 'deposit' ? `Enter a ${vault.asset} amount to deposit.` : `Enter a ${vault.asset} amount to withdraw.`)
                              : !cap.accepts(amount)
                                ? (action === 'deposit'
                                    ? (cap.cap <= 0n ? `No spendable ${vault.asset} available after gas reserve.` : `Amount exceeds your available limit (${cap.max} ${vault.asset}).`)
                                    : (cap.cap <= 0n ? `No withdrawable ${vault.asset} balance available.` : `Amount exceeds your withdrawable limit (${cap.max} ${vault.asset}).`))
                                : isAave && action === 'withdraw' && withdrawal == null
                                  ? (preview?.key === previewKey ? (preview.error || 'Aave V4 withdrawal risk preview failed or would leave an unsafe health factor.') : 'Checking Aave V4 withdrawal risk preview…')
                                  : isAave && action === 'withdraw' && requiresHealthPreview && withdrawal?.before === null
                                    ? 'Collateral health factor is unavailable for this Aave V4 withdrawal.'
                                    : 'Complete the required fields to continue.'

  const totalDepositsUsd = resolveUsdAmount(vault.totalDeposits, vault.asset, tokenPrices, vault.assetPriceUsd)
  const availableLiquidityUsd = resolveUsdAmount(vault.availableLiquidity, vault.asset, tokenPrices, vault.assetPriceUsd)
  const positionUsd = walletConnected
    ? (isAave && aaveSupplyPosition?.balanceUsd != null
        ? aaveSupplyPosition.balanceUsd
        : resolveUsdAmount(depositedBalance, vault.asset, tokenPrices, vault.assetPriceUsd))
    : null
  const inputUsd = resolveUsdAmount(numericAmount, vault.asset, tokenPrices, vault.assetPriceUsd)
  const nativeApy = isAave ? vault.currentApy : vault.nativeApy
  const hasNativeApy = nativeApy != null && Number.isFinite(nativeApy)
  const yieldRate = hasNativeApy ? nativeApy : (Number.isFinite(vault.currentApy) ? vault.currentApy : null)
  const estYearlyYield =
    action === 'deposit' && numericAmount > 0 && yieldRate != null && Number.isFinite(yieldRate)
      ? numericAmount * yieldRate
      : null
  const projectedPosition =
    numericAmount > 0
      ? action === 'deposit'
        ? depositedBalance + numericAmount
        : Math.max(0, depositedBalance - numericAmount)
      : null

  const idleEntryFromCollateral = vault.collateral.find((c) => c.asset.trim().toLowerCase() === 'idle')
  const idlePct =
    vault.idleAllocationPct !== null
      ? vault.idleAllocationPct
      : idleEntryFromCollateral
        ? idleEntryFromCollateral.allocationPct
        : null
  const idleAmount = vault.idleAssets
  const idleUsd =
    idleAmount !== null && idleAmount > 0
      ? resolveUsdAmount(idleAmount, vault.asset, tokenPrices, vault.assetPriceUsd)
      : idleEntryFromCollateral && idleEntryFromCollateral.supplyUsd > 0
        ? idleEntryFromCollateral.supplyUsd
        : null
  const hasIdle =
    (idleAmount !== null && idleAmount > 0) ||
    (idleUsd !== null && idleUsd > 0) ||
    (idlePct !== null && idlePct > 0)
  const balanceUnavailable =
    (action === 'deposit' && (!spending.data || (isAave && aaveReserveState == null))) ||
    (action === 'withdraw' && unknownBalance)
  const showNativeApyRow = !isAave && vault.nativeApy != null
  const showRewardShareRow = !isAave && vault.rewardShare != null
  const showSummaryBox =
    unknownBalance ||
    projectedPosition !== null ||
    vault.warnings.length > 0 ||
    showNativeApyRow ||
    showRewardShareRow ||
    Boolean(vault.asOf) ||
    estYearlyYield !== null ||
    (isAave && walletConnected)

  const handleCopyVaultAddress = async () => {
    try {
      await navigator.clipboard.writeText(vault.vaultAddress)
      setCopiedAddress(true)
      window.setTimeout(() => setCopiedAddress(false), 1800)
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  }

  const handleAmountChange = (raw: string) => {
    const cleaned = raw.replace(',', '.')
    const decLimit = assetDec
    const pattern = new RegExp(`^\\d*(\\.\\d{0,${decLimit}})?$`)
    if (cleaned === '' || pattern.test(cleaned)) {
      setUseMax(false)

      setAmount(cleaned)
      setError(null)
    }
  }

  const handleQuickPercentage = (pct: number) => {
    if (!walletConnected || cap.cap <= 0n) return
    setUseMax(pct === 100 && isAave && action === 'withdraw' && aaveSupplyPosition?.balanceFormatted === aaveSupplyPosition?.withdrawableFormatted)
    setAmount(cap.percent(pct))
    setError(null)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmitting) return
    setError(null)
    setReceipt(null)

    if (!consent.ready || vault.assetDecimals < 0 || !permitted || !spending.data || spending.data.gasShort) return
    if (!isVaultActive) {
      setError('Vault is not active.')
      return
    }
    if (!hasReserveId) {
      setError('This Aave V4 market is missing its Spoke reserve identifier.')
      return
    }
    if (!isEvmSignerReady) {
      setError('Connect an EVM browser wallet (MetaMask, Rabby, or Coinbase) to execute Earn transactions.')
      return
    }
    if (!isUsingAaveMaxWithdraw && numericAmount <= 0) {
      setError('Enter an amount greater than 0.')
      return
    }
    if (isExceeding) {
      const liquidityLimited =
        !isAave &&
        action === 'withdraw' &&
        Number.isFinite(vault.availableLiquidity) &&
        vault.availableLiquidity < withdrawableBalance
      setError(
        action === 'deposit'
          ? `Insufficient ${vault.asset} balance on Arc.`
          : liquidityLimited
            ? `Requested amount exceeds available vault liquidity (${cap.max} ${vault.asset}).`
            : `Requested amount exceeds your withdrawable limit (${cap.max} ${vault.asset}).`
      )
      return
    }

    const displayAmount = amount.trim()
    const broadcastId = addBroadcast({
      type: 'pool',
      title: action === 'deposit' ? `Depositing into ${vault.name}...` : `Withdrawing from ${vault.name}...`,
      status: 'pending',
      badgeText: 'Pending',
      details: buildEarnBroadcastDetails(vault, action, displayAmount),
    })

    setIsSubmitting(true)
    if (isAave) setStepText('Preparing transaction…')
    try {
      if (action === 'deposit') await assertPoolBalance(walletAddress, vault.assetAddress, assetDec, 'earnDeposit', amount)
      let result: EarnActionResult
      if (isAave && vault.aaveReserveId) {
        const aaveRes = await executeAaveAction({
          provider,
          sender: walletAddress,
          action: action === 'deposit' ? 'supply' : 'withdraw',
          reserveId: vault.aaveReserveId,
          assetAddress: vault.assetAddress,
          spokeAddress: vault.spokeAddress ?? undefined,
          symbol: vault.asset,
          useAsCollateral: action === 'deposit' ? false : undefined,
          requiresHealthPreview,
          amount: amount.trim(),
          max: isUsingAaveMaxWithdraw,
          onStep: (label) => setStepText(label),
        })
        result = {
          txHash: aaveRes.txHash,
          explorerUrl: aaveRes.explorerUrl,
          vaultAddress: vault.vaultAddress,
          amount: aaveRes.amount,
        }
      } else {
        result =
          action === 'deposit'
            ? await executeEarnDeposit({
                provider: poolWallet(provider, walletAddress, vault.protocol),
                vaultAddress: vault.vaultAddress,
                decimals: assetDec, assetAddress: vault.assetAddress, assetSymbol: vault.asset,
                amount: amount.trim(),
                chain: 'Arc',
              })
            : await executeEarnWithdraw({
                provider: poolWallet(provider, walletAddress, vault.protocol),
                vaultAddress: vault.vaultAddress,
                decimals: assetDec, assetAddress: vault.assetAddress, assetSymbol: vault.asset,
                amount: amount.trim(),
                chain: 'Arc',
              })
      }

      updateBroadcast(broadcastId, {
        type: 'pool',
        title: action === 'deposit' ? `Deposited into ${vault.name}` : `Withdrawn from ${vault.name}`,
        status: 'success',
        badgeText: 'Confirmed',
        details: buildEarnBroadcastDetails(vault, action, result.amount, {
          txHash: result.txHash,
          explorerUrl: result.explorerUrl,
        }),
      })

      setReceipt(await recordPoolAction({
        action: action === 'deposit' ? 'earn_deposit' : 'earn_withdraw',
        protocol: vault.protocol, productId: vault.aaveReserveId ?? vault.vaultAddress,
        wallet: walletAddress, name: vault.name, symbol: vault.asset, result,
      }))
      setAmount('')
      setUseMax(false)
      void refetchWalletBalances()
      setBalanceRefreshTick((t) => t + 1)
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
        title: normalized.isCanceled ? 'Transaction Canceled' : `Earn ${action === 'deposit' ? 'Deposit' : 'Withdrawal'} Failed`,
        status: normalized.isCanceled ? 'canceled' : 'failed',
        badgeText: normalized.isCanceled ? 'Canceled' : 'Failed',
        message: formatBroadcastErrorMessage(normalized),
        details: buildEarnBroadcastDetails(vault, action, displayAmount),
      })
    } finally {
      setIsSubmitting(false)
      setStepText(null)
    }
  }

  const handleClaimRewards = async () => {
    if (!consent.ready || isClaiming || !isEvmSignerReady) return
    setIsClaiming(true)
    setError(null)
    setReceipt(null)
    try {
      const res = await executeEarnClaimRewards({
        provider: poolWallet(provider, walletAddress, vault.protocol),
        vaultAddress: vault.vaultAddress,
        chain: 'Arc',
      })
      setDetail(null)
      setBalanceRefreshTick(t => t + 1)
      if (res.status === 'no_rewards') {
        addBroadcast({ type: 'pool', status: 'info', title: 'No rewards to claim', message: 'No transaction was sent.' })
        onSuccess()
        return
      }
      const rewards = res.rewards.map(r => r.amount + ' ' + r.symbol).join(', ')
      addBroadcast({ type: 'pool', status: 'success', title: 'Rewards claimed', message: rewards })
      setReceipt(await recordRewardClaim(walletAddress, vault, res))
      onSuccess(res.txHash)
    } catch (err: any) {
      setError(normalizeAppError(err).message)
    } finally {
      setIsClaiming(false)
    }
  }

  return createPortal(
    <div
      data-arcis-surface="light"
      className="fixed inset-0 z-[50050] flex items-center justify-center p-4 overflow-y-auto"
      {...dialog}
      role="dialog"
      aria-modal="true"
      aria-label={`${vault.name} actions`}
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
        {/* ── Header (Minimal Hero) ── */}
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-[var(--v2-border)]">
          <div className="min-w-0 space-y-2">
            <h3 className="flex items-center gap-3.5 flex-wrap text-xl sm:text-2xl font-semibold text-[var(--v2-ink)] tracking-[-0.02em] leading-none">
              <span className="relative inline-flex shrink-0">
                <ProtocolIcon protocol={vault.protocol} size={28} />
                <img
                  src={assetIcon}
                  alt={vault.asset}
                  className="absolute -bottom-1 -right-1 w-[19px] h-[19px] rounded-full bg-[var(--v2-surface-solid)] ring-2 ring-[var(--v2-surface-solid)] object-contain"
                />
              </span>
              <span className="truncate">{vault.name}</span>
              {isSentinelGuarded && (
                <span
                  title="Circle Sentinel Guarded"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-semibold tracking-wide leading-none shrink-0 bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] text-[var(--v2-ink)]"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  <img
                    src={CircleIcon}
                    alt=""
                    aria-hidden="true"
                    className="w-3.5 h-3.5 object-contain shrink-0"
                  />
                  <span>Circle Sentinel</span>
                </span>
              )}
            </h3>

            <div className="flex items-center gap-x-4 gap-y-1.5 flex-wrap text-[11px] mt-3 text-[var(--v2-ink-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyVaultAddress()}
                  className="inline-flex items-center gap-1.5 font-medium text-[var(--v2-ink)] hover:text-[var(--v2-accent-hover)] transition-colors cursor-pointer rounded-sm v2-focus-ring"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  <span>{shortAddress(vault.vaultAddress)}</span>
                </button>
                <a
                  href={getExplorerAddressUrl('Arc', vault.vaultAddress, 'mainnet')}
                  target="_blank"
                  rel="noreferrer"
                  title="View contract on explorer"
                  aria-label="View contract on explorer"
                  className="text-[var(--v2-accent-hover)] hover:text-[var(--v2-accent)] transition-colors rounded-sm v2-focus-ring"
                >
                  <ExternalLink size={12} />
                </a>
              </span>

              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--v2-ink)]">
                <ChainIcon chainKeyOrIconId={networkName} name={networkName} size={15} />
                <span>{networkName}</span>
              </span>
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
            {/* ── LEFT COLUMN: Compact Vault Context ── */}
            <div className="space-y-3.5 min-w-0">
              {/* 2×2 KPI Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl p-3.5 bg-[var(--v2-surface-subtle)]/75 border border-[var(--v2-border)]">
                  <div className="text-[11px] font-medium text-[var(--v2-ink-muted)]">
                    Total Deposits
                  </div>
                  <div className="text-xl font-semibold text-[var(--v2-ink)] mt-1 v2-tabular">
                    {totalDepositsUsd !== null ? formatCompactUsd(totalDepositsUsd) : formatCompactAmount(vault.totalDeposits)}
                  </div>
                  <div className="text-[11px] v2-tabular mt-0.5 text-[var(--v2-ink-muted)]">
                    {formatAssetAmount(vault.totalDeposits, vault.asset)}
                  </div>
                </div>

                <div className="rounded-xl p-3.5 bg-[var(--v2-surface-subtle)]/75 border border-[var(--v2-border)]">
                  <div className="text-[11px] font-medium text-[var(--v2-ink-muted)]">
                    Available Liquidity
                  </div>
                  <div className="text-xl font-semibold text-[var(--v2-ink)] mt-1 v2-tabular">
                    {availableLiquidityUsd !== null ? formatCompactUsd(availableLiquidityUsd) : formatCompactAmount(vault.availableLiquidity)}
                  </div>
                  <div className="text-[11px] v2-tabular mt-0.5 text-[var(--v2-ink-muted)]">
                    {formatAssetAmount(vault.availableLiquidity, vault.asset)}
                  </div>
                </div>

                <div className="rounded-xl p-3.5 bg-[var(--v2-surface-subtle)]/75 border border-[var(--v2-border)]">
                  <div className="text-[11px] font-medium text-[var(--v2-ink-muted)]">
                    Variable APY · Current
                  </div>
                  <div
                    className="text-xl font-semibold mt-1 v2-tabular"
                    style={{
                      color: !Number.isFinite(vault.currentApy)
                        ? 'var(--v2-ink-muted)'
                        : vault.currentApy < 0
                          ? 'var(--v2-danger)'
                          : vault.currentApy > 0
                            ? 'var(--v2-mainnet-text)'
                            : 'var(--v2-ink-muted)',
                    }}
                  >
                    {formatPct(vault.currentApy)}
                  </div>
                  <div className="text-[11px] v2-tabular mt-0.5 text-[var(--v2-ink-muted)]">
                    7d: {formatPct(vault.apy7d)}
                  </div>
                </div>

                <div className="rounded-xl p-3.5 bg-[var(--v2-surface-subtle)]/75 border border-[var(--v2-border)]">
                  <div className="text-[11px] font-medium text-[var(--v2-ink-muted)]">
                    Your Position
                  </div>
                  <div className="text-xl font-semibold text-[var(--v2-ink)] mt-1 v2-tabular">
                    {!walletConnected || unknownBalance
                      ? '—'
                      : depositedBalance <= 0
                        ? `0 ${vault.asset}`
                        : `${formatCompactAmount(depositedBalance)} ${vault.asset}`}
                  </div>
                  <div className="text-[11px] v2-tabular mt-0.5 text-[var(--v2-ink-muted)]">
                    {!walletConnected
                      ? 'Connect wallet'
                      : unknownBalance
                        ? 'Asset value unavailable'
                        : depositedBalance <= 0
                          ? 'No active deposit'
                          : positionUsd !== null
                            ? `≈ ${formatCompactUsd(positionUsd)}`
                            : 'USD price unavailable'}
                  </div>
                </div>
              </div>

              {/* Compact Tabs: Overview | Exposure | Risk */}
              <div
                role="tablist"
                onKeyDown={tabs.onKeyDown}
                aria-label="Vault details"
                className="grid grid-cols-3 p-1 rounded-full bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)]"
              >
                {([
                  { id: 'overview', label: 'Overview' },
                  { id: 'exposure', label: 'Exposure' },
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

              {(['overview', 'exposure', 'risk'] as const).map(id =>
                id !== infoTab && <div key={id} {...tabs.panel(id)} />)}
              {/* Tab Content Card */}
              <div
                {...tabs.panel(infoTab)}
                className="rounded-xl p-4 space-y-2.5 text-xs bg-[#F7FAFF] border border-[var(--v2-border)]"
              >
                {infoTab === 'overview' && (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--v2-ink-muted)]">{feeLabel}</span>
                      {isAave && vault.performanceFee !== null ? (
                        <Tooltip
                          surface="light"
                          portal
                          content="Aave V4 liquidity fee (protocol share of borrow interest)."
                          position="top"
                          maxWidth={220}
                        >
                          <span
                            tabIndex={0}
                            className="v2-tabular font-semibold text-[var(--v2-ink)] underline decoration-dotted decoration-[var(--v2-ink-muted)]/60 underline-offset-2 cursor-help rounded-sm v2-focus-ring"
                          >
                            {formatSmartPct(vault.performanceFee)}
                          </span>
                        </Tooltip>
                      ) : (
                        <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                          {formatSmartPct(vault.performanceFee)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--v2-ink-muted)]">Management Fee</span>
                      {isAave && vault.managementFee === 0 ? (
                        <Tooltip
                          surface="light"
                          portal
                          content="Aave V4 charges no TVL management fee."
                          position="top"
                          maxWidth={220}
                        >
                          <span
                            tabIndex={0}
                            className="v2-tabular font-semibold text-[var(--v2-ink)] underline decoration-dotted decoration-[var(--v2-ink-muted)]/60 underline-offset-2 cursor-help rounded-sm v2-focus-ring"
                          >
                            {formatSmartPct(vault.managementFee)}
                          </span>
                        </Tooltip>
                      ) : !isAave && vault.managementFee === null ? (
                        <Tooltip
                          surface="light"
                          portal
                          content="Not disclosed by provider."
                          position="top"
                          maxWidth={220}
                        >
                          <span
                            tabIndex={0}
                            className="v2-tabular font-semibold text-[var(--v2-ink-muted)] cursor-help rounded-sm v2-focus-ring"
                          >
                            —
                          </span>
                        </Tooltip>
                      ) : (
                        <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                          {formatSmartPct(vault.managementFee)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--v2-ink-muted)]">APY (7d)</span>
                      <Tooltip
                        surface="light"
                        portal
                        position="top"
                        align="end"
                        maxWidth={220}
                        content={
                          <div className="space-y-1 text-[11px]">
                            <div className="flex justify-between gap-4">
                              <span className="text-[var(--v2-ink-muted)]">Variable Current</span>
                              <span className="v2-tabular text-[var(--v2-ink)]">{formatPct(vault.currentApy)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span className="text-[var(--v2-ink-muted)]">7d Avg</span>
                              <span className="v2-tabular text-[var(--v2-ink)]">{formatPct(vault.apy7d)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span className="text-[var(--v2-ink-muted)]">30d Avg</span>
                              <span className="v2-tabular text-[var(--v2-ink)]">{formatPct(vault.apy30d)}</span>
                            </div>
                            {vault.warnings.length > 0 && (
                              <div className="pt-1 border-t border-[var(--v2-border)] text-[10px] text-[var(--v2-testnet)]">
                                {vault.warnings[0]}
                              </div>
                            )}
                          </div>
                        }
                      >
                        <span
                          className="inline-flex items-center gap-1 v2-tabular font-semibold cursor-default"
                          style={{
                            color:
                              vault.apy7d == null || !Number.isFinite(vault.apy7d)
                                ? 'var(--v2-ink-muted)'
                                : vault.apy7d < 0
                                  ? 'var(--v2-danger)'
                                  : 'var(--v2-mainnet-text)',
                          }}
                        >
                          <span>{formatPct(vault.apy7d)}</span>
                          {vault.warnings.length > 0 && (
                            <AlertTriangle
                              size={12}
                              className="text-[var(--v2-testnet)]"
                              aria-label="Vault warning"
                            />
                          )}
                        </span>
                      </Tooltip>
                    </div>
                    {!isVeda && !isAave && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--v2-ink-muted)]">Idle Liquidity</span>
                        <span className="v2-tabular font-semibold text-[var(--v2-accent-hover)]">
                          {idleAmount !== null
                            ? `${formatCompactAmount(idleAmount)} ${vault.asset}${idlePct !== null ? ` (${formatSmartPct(idlePct)})` : ''}`
                            : idlePct !== null
                              ? formatSmartPct(idlePct)
                              : '—'}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--v2-ink-muted)]">Created On</span>
                      {isAave && vault.creationTimestamp ? (
                        <Tooltip
                          surface="light"
                          portal
                          content="First indexed Aave V4 snapshot (approx.)."
                          position="top"
                          maxWidth={220}
                        >
                          <span
                            tabIndex={0}
                            className="v2-tabular font-semibold text-[var(--v2-ink)] underline decoration-dotted decoration-[var(--v2-ink-muted)]/60 underline-offset-2 cursor-help rounded-sm v2-focus-ring"
                          >
                            {formatUtcDate(vault.creationTimestamp)}
                          </span>
                        </Tooltip>
                      ) : (
                        <span className="v2-tabular font-semibold text-[var(--v2-ink)]">
                          {formatUtcDate(vault.creationTimestamp)}
                        </span>
                      )}
                    </div>
                  </>
                )}

                {infoTab === 'exposure' && (
                  <div className="space-y-2.5">
                    {sortedCollateral.length > 0 || hasIdle ? (
                      <>
                        {sortedCollateral.map((c, idx) => {
                          const cUsd =
                            c.allocatedAmount != null && c.allocatedAmount > 0
                              ? resolveUsdAmount(c.allocatedAmount, vault.asset, tokenPrices, vault.assetPriceUsd)
                              : c.supplyUsd > 0
                                ? c.supplyUsd
                                : null
                          const supplyDisplay =
                            cUsd !== null
                              ? formatCompactUsd(cUsd)
                              : c.allocatedAmount != null && c.allocatedAmount > 0
                                ? `${formatCompactAmount(c.allocatedAmount)} ${vault.asset}`
                                : null
                          return (
                            <div key={`${c.assetAddress || c.asset}-${c.lltv}-${idx}`} className="flex items-center justify-between gap-2">
                              <div className="inline-flex items-center gap-2 min-w-0">
                                <TokenCircle symbol={c.asset} logoUri={c.logoUri} size={20} />
                                <span className="font-medium text-[var(--v2-ink)] truncate">{c.asset}</span>
                                {c.lltv > 0 && (
                                  <span
                                    className="px-1.5 py-0.5 rounded-full text-[9px] font-semibold v2-tabular shrink-0 bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]"
                                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                                  >
                                    {formatPct(c.lltv)}
                                  </span>
                                )}
                              </div>
                              <div className="inline-flex items-center gap-2 shrink-0 v2-tabular">
                                {supplyDisplay && <span className="text-[var(--v2-ink-muted)]">{supplyDisplay}</span>}
                                <span className="font-semibold text-[var(--v2-ink)]">{formatSmartPct(c.allocationPct)}</span>
                              </div>
                            </div>
                          )
                        })}
                        {hasIdle && (
                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--v2-border)]">
                            <div className="inline-flex items-center gap-2 min-w-0">
                              <TokenCircle symbol={vault.asset} logoUri={vault.assetLogoUri} size={20} />
                              <span className="font-medium text-[var(--v2-ink)] truncate">Idle ({vault.asset})</span>
                            </div>
                            <div className="inline-flex items-center gap-2 shrink-0 v2-tabular">
                              {idleUsd !== null ? (
                                <span className="text-[var(--v2-ink-muted)]">{formatCompactUsd(idleUsd)}</span>
                              ) : idleAmount !== null && idleAmount > 0 ? (
                                <span className="text-[var(--v2-ink-muted)]">
                                  {formatCompactAmount(idleAmount)} {vault.asset}
                                </span>
                              ) : null}
                              <span className="font-semibold text-[var(--v2-ink)]">{formatSmartPct(idlePct)}</span>
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="py-2 text-center text-[var(--v2-ink-muted)]">
                        No market allocations indexed
                      </div>
                    )}
                  </div>
                )}

                {infoTab === 'risk' && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--v2-ink-muted)]">Curator</span>
                      <span
                        title={vault.curatorName}
                        className="inline-flex items-center gap-2 font-semibold text-[var(--v2-ink)] min-w-0"
                      >
                        {(() => {
                          const curatorImgSrc =
                            vault.curatorImage ??
                            (isAave && vault.curatorName === 'Aave DAO'
                              ? aaveIcon
                              : vault.protocol.toUpperCase() === 'VEDA' && vault.curatorName === 'Veda Curator'
                                ? vedaIcon
                                : null)
                          if (curatorImgSrc) {
                            return (
                              <img
                                src={curatorImgSrc}
                                alt={vault.curatorName}
                                className={`w-5 h-5 rounded-full bg-[var(--v2-surface-solid)] ring-1 ring-[var(--v2-border)] shrink-0 ${
                                  curatorImgSrc === aaveIcon || curatorImgSrc === vedaIcon ? 'object-contain p-0.5' : 'object-cover'
                                }`}
                              />
                            )
                          }
                          return (
                            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[9px] font-semibold bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] ring-1 ring-[var(--v2-border)] shrink-0">
                              {(vault.curatorName[0] || '?').toUpperCase()}
                            </span>
                          )
                        })()}
                        <span className="truncate">{vault.curatorName}</span>
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--v2-ink-muted)]">Protocol</span>
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--v2-ink)]">
                        <ProtocolIcon protocol={vault.protocol} size={13} />
                        <span>{protocolLabel}</span>
                      </span>
                    </div>
                    {isAave && vault.spokeName && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--v2-ink-muted)]">Spoke</span>
                        <span className="font-semibold text-[var(--v2-ink)]">
                          {vault.spokeName}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--v2-ink-muted)]">Warnings</span>
                      <span
                        className="font-semibold v2-tabular"
                        style={{ color: vault.warnings.length > 0 ? 'var(--v2-testnet)' : 'var(--v2-ink-muted)' }}
                      >
                        {vault.warnings.length > 0 ? `${vault.warnings.length} active` : 'None reported'}
                      </span>
                    </div>
                    {vault.warnings.length > 0 && (
                      <ul className="space-y-1 pt-2 border-t border-[var(--v2-border)] text-[11px] text-[var(--v2-testnet)]">
                        {vault.warnings.map((w, idx) => (
                          <li key={`${idx}-${w}`} className="flex items-start gap-1.5">
                            <AlertTriangle size={12} className="shrink-0 mt-0.5" />
                            <span>{w}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {isVeda && (
                      <div className="flex items-start gap-1.5 pt-2 border-t border-[var(--v2-border)] text-[11px] text-[var(--v2-testnet)]">
                        <Lock size={12} className="shrink-0 mt-0.5" />
                        <span>Temporary post-deposit share lock applies before withdrawals unlock.</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* ── RIGHT COLUMN: Minimal Action Panel ── */}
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
              {/* Deposit / Withdraw Switch */}
              <div className="grid grid-cols-2 p-1 rounded-full bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)]">
                {(['deposit', 'withdraw'] as const).map((tab) => {
                  const active = action === tab
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => {
                        setAction(tab)
                        setAmount('')
                        setUseMax(false)

                        setError(null)
                      }}
                      className="py-1.5 rounded-full text-xs font-semibold capitalize transition-[background-color,border-color,color] duration-150 cursor-pointer v2-focus-ring"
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

              {/* Primary Editable Input Box */}
              <AssetInputPanel
                surface="light"
                label={action === 'deposit' ? `Deposit ${vault.asset}` : `Withdraw ${vault.asset}`}
                amount={amount}
                onAmountChange={handleAmountChange}
                maxDecimals={assetDec}
                placeholder="0.00"
                tokenSymbol={vault.asset}
                tokenIcon={resolveAssetIcon(vault.asset, vault.assetLogoUri)}
                tokenListAvailable={false}
                balance={walletConnected ? (balanceUnavailable ? '—' : cap.max) : undefined}
                onMaxClick={walletConnected && !balanceUnavailable && maxAvailable > 0 ? () => handleQuickPercentage(100) : undefined}
                quickPercentages={[25, 50, 75, 100]}
                onSelectPercentage={handleQuickPercentage}
                fiatEstimate={inputUsd !== null ? `≈ ${formatCompactUsd(inputUsd)} USD` : ''}
                disabled={isSubmitting || spending.loading}
                error={isExceeding && numericAmount > 0}
                gasReserveNotice={maxReserveNotice}
              />

              {/* Summary Rows (unique to the action form; vault-level metrics live in the KPI grid & Overview tab) */}
              {showSummaryBox && (
              <div className="rounded-xl p-3.5 space-y-2 text-xs bg-[#F7FAFF] border border-[var(--v2-border)] text-[var(--v2-ink-muted)]">
                {(unknownBalance || projectedPosition !== null) && (
                  <div className="flex items-center justify-between gap-2">
                    <span>Your Position</span>
                    <span className="v2-tabular font-semibold text-right text-[var(--v2-ink)]">
                      {unknownBalance
                        ? 'Asset value unavailable'
                        : `${formatCompactAmount(depositedBalance)} → ${formatCompactAmount(projectedPosition)} ${vault.asset}`}
                    </span>
                  </div>
                )}
                {vault.warnings.map(w => <p key={w} role="status" className="text-[var(--v2-testnet)]">{w}</p>)}
                {showNativeApyRow && (
                  <div className="flex items-center justify-between gap-2">
                    <span>Native APY</span>
                    <span className="v2-tabular font-semibold text-right text-[var(--v2-ink)]">
                      {formatPct(nativeApy)}
                    </span>
                  </div>
                )}
                {showRewardShareRow && (
                  <div className="flex items-center justify-between gap-2">
                    <span>Reward share</span>
                    <span className="v2-tabular font-semibold text-right text-[var(--v2-ink)]">
                      {formatSmartPct(vault.rewardShare)}
                    </span>
                  </div>
                )}
                {vault.asOf && (
                  <div className="flex items-center justify-between gap-2">
                    <span>As of</span>
                    <span className="v2-tabular font-semibold text-right text-[var(--v2-ink)]">
                      {formatUtcDateTime(vault.asOf)}
                    </span>
                  </div>
                )}
                {estYearlyYield !== null && (
                  <div className="flex items-center justify-between gap-2">
                    <span>{hasNativeApy ? 'Est. yearly native yield' : 'Est. yearly yield (variable)'}</span>
                    <span className="v2-tabular font-semibold text-right text-[var(--v2-mainnet-text)]">
                      {formatCompactAmount(estYearlyYield)} {vault.asset}
                    </span>
                  </div>
                )}
                {isAave && walletConnected && action === 'deposit' && (
                  <div className="flex items-center justify-between gap-2">
                    <span>Supply limit</span>
                    <span className="v2-tabular font-semibold text-right text-[var(--v2-ink)]">
                      {formatAssetAmount(aaveReserveState?.suppliable, vault.asset)}
                    </span>
                  </div>
                )}
                {isAave && action === 'withdraw' && walletConnected && (
                  <div role="status" className="space-y-2 v2-tabular">
                    {withdrawal ? <>
                      <div className="flex items-center justify-between gap-2">
                        <span>Health factor</span>
                        <span className="font-semibold text-right text-[var(--v2-ink)]">
                          {formatHealthFactor(withdrawal.before)} → {formatHealthFactor(withdrawal.after)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>Risk premium</span>
                        <span className="font-semibold text-right text-[var(--v2-ink)]">
                          {formatSmartPct(withdrawal.premiumBefore)} → {formatSmartPct(withdrawal.premiumAfter)}
                        </span>
                      </div>
                    </> : needsPreview ? (preview?.key === previewKey ? (
                      <div className="text-[var(--v2-danger)] font-medium">{preview.error || 'Withdrawal preview unavailable'}</div>
                    ) : 'Checking withdrawal risk…') : null}
                  </div>
                )}
                {isAave && action === 'withdraw' && walletConnected && (
                  <div className="flex items-center justify-between gap-2">
                    <span>Withdrawable</span>
                    <span className="v2-tabular font-semibold text-right text-[var(--v2-ink)]">
                      {formatAssetAmount(withdrawableBalance, vault.asset)}
                    </span>
                  </div>
                )}
              </div>
              )}

              {/* Veda Protocol Specific Disclosure */}
              {isVeda && (
                <div className="flex items-start gap-2.5 p-3 rounded-xl text-xs bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/25 text-[var(--v2-testnet)]">
                  <Lock size={14} className="shrink-0 mt-0.5" />
                  <span>
                    Veda vaults require an EIP-712 deposit intent signature and enforce a temporary post-deposit share lock before withdrawals unlock.
                  </span>
                </div>
              )}

              {consent.notice}
              {/* Accrued Rewards Claim Strip */}
              {accruedRewards.length > 0 && (
                <div className="flex items-center justify-between gap-2 p-3 rounded-xl text-xs bg-[var(--v2-mainnet-soft)] border border-[var(--v2-mainnet)]/25">
                  <div className="flex items-center gap-2 text-[var(--v2-ink)]">
                    <Gift size={14} className="text-[var(--v2-mainnet-text)] shrink-0" />
                    <span>
                      Claimable: {accruedRewards.map((r) => `${r.amount} ${r.symbol}`).join(', ')}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleClaimRewards}
                    disabled={!consent.ready || isClaiming || !isEvmSignerReady}
                    className="inline-flex items-center px-3 py-1 rounded-full bg-[var(--v2-surface-solid)] border border-[var(--v2-mainnet)]/30 text-[var(--v2-mainnet-text)] hover:opacity-90 text-[11px] font-semibold cursor-pointer disabled:opacity-50 v2-focus-ring"
                  >
                    {isClaiming ? 'Claiming…' : 'Claim'}
                  </button>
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
                      {receipt.action.action === 'claim_rewards'
                        ? 'Rewards claimed successfully.'
                        : receipt.action.action === 'earn_withdraw'
                          ? (receipt.action.gross ? `Withdrew ${receipt.action.gross} ${receipt.symbol} successfully.` : 'Withdrawal confirmed.')
                          : (receipt.action.gross ? `Deposited ${receipt.action.gross} ${receipt.symbol} successfully.` : 'Deposit confirmed.')}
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

              <Tooltip
                content={submitDisabledReason}
                disabled={!submitDisabledReason}
                position="top"
                align="center"
                maxWidth={300}
                className="w-full"
              >
                <div className="w-full">
                  <FintechActionButton
                    surface="light"
                    type="submit"
                    disabled={isSubmitDisabled}
                    loading={isSubmitting}
                    loadingText={
                      isAave && stepText
                        ? stepText
                        : action === 'deposit'
                          ? 'Signing & Depositing…'
                          : 'Signing & Withdrawing…'
                    }
                  >
                    {!isVaultActive
                      ? 'Vault is not active'
                      : !hasReserveId
                        ? 'Market Unavailable'
                        : !walletConnected
                          ? 'Connect EVM Wallet'
                          : !isEvmSignerReady
                            ? 'EVM Browser Wallet Required'
                            : isExceeding
                              ? `Insufficient ${vault.asset} Balance`
                              : action === 'deposit'
                                ? `Deposit ${numericAmount > 0 ? `${amount} ` : ''}${vault.asset}`
                                : isUsingAaveMaxWithdraw
                                  ? `Withdraw MAX ${vault.asset}`
                                  : `Withdraw ${numericAmount > 0 ? `${amount} ` : ''}${vault.asset}`}
                  </FintechActionButton>
                </div>
              </Tooltip>

              {(isMorpho || isAave || isVeda) && (
                <div className="w-full pt-0.5">
                  <PoweredByProtocolBadge protocol={vault.protocol} />
                </div>
              )}
            </form>
          </div>
      </div>
    </div>,
    document.body
  )
}
