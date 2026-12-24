// src/components/pools/mainnet/EarnActionModal.tsx
// Minimal 2-column Morpho-inspired Deposit / Withdraw / Claim Rewards modal for all Arc Mainnet Earn vaults (Morpho, Veda, Aave V4).
import {
  AlertTriangle,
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
import { getExplorerAddressUrl } from '../../../config/networks/networkRegistry'
import { getTokenIcon } from '../../../config/tokenIcons'
import { useBodyScrollLock } from '../../../hooks/useBodyScrollLock'
import { useLiveTokenPrices } from '../../../hooks/useLiveTokenPrices'
import { useWalletTestnetBalances } from '../../../hooks/useWalletTestnetBalances'
import { executeAaveAction, type AaveUserSupply } from '../../../services/aaveV4Service'
import { fetchArcTokenBalance } from '../../../services/borrowService'
import {
  GAS_RESERVE_POLICIES,
  applyReserveMargin,
  computeGasReserveBarrier,
  estimateNativeGasReserveWei,
  formatBarrierUnits,
  formatGasReserveNotice,
  parseFlooredUnits,
} from '../../../services/gasReserve'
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
import { addTransaction } from '../../../utils/history'
import { useBroadcast } from '../../BroadcastNotification'
import { ChainIcon } from '../../common/ChainIcon'
import { Tooltip } from '../../common/Tooltip'
import { AssetInputPanel } from '../../fintech/AssetInputPanel'
import { FintechActionButton } from '../../fintech/FintechActionButton'
import { UnifiedSuccessReceipt } from '../../fintech/UnifiedSuccessReceipt'
import { ProtocolIcon } from './ProtocolIcon'

import { formatUnits } from 'viem'

const ARC_EARN_FALLBACK_GAS_RESERVE_USDC = '0.05'
const ARC_EARN_DEPOSIT_GAS_LIMIT = 240_000n
const MORPHO_BADGE_SCRIPT_SRC = 'https://brand.morpho.org/snippet.js'

export interface EarnActionModalProps {
  vault: EarnVault | null
  initialAction?: 'deposit' | 'withdraw'
  position?: EarnVaultPosition
  aaveSupplyPosition?: AaveUserSupply
  walletAddress: string
  walletConnected: boolean
  provider?: unknown
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  onClose: () => void
  onSuccess: () => void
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

function PoweredByMorphoBadge() {
  useEffect(() => {
    if (typeof document === 'undefined' || typeof customElements === 'undefined') return
    if (customElements.get('powered-by-morpho')) return
    if (document.querySelector(`script[src="${MORPHO_BADGE_SCRIPT_SRC}"]`)) return
    const script = document.createElement('script')
    script.src = MORPHO_BADGE_SCRIPT_SRC
    script.async = true
    document.head.appendChild(script)
  }, [])

  return (
    <div className="flex w-full items-center justify-center overflow-visible">
      {createElement('powered-by-morpho', {
        theme: 'dark',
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
    iconClassName: 'h-[14px] w-auto brightness-0 invert',
    disclaimerPrefix:
      'This application provides independent access to Aave V4 markets. However, this application is independently developed and operated by a third party. It is not operated, controlled, or maintained by the Aave DAO, Aave Labs, or related contributors. Accessing the Aave Protocol through this application is governed by the application’s Terms of Use and Aave’s ',
    linkLabel: 'Terms',
    linkHref: 'https://aave.com/legal',
    tooltipId: 'powered-by-aave-tooltip',
  },
  VEDA: {
    label: 'Veda',
    icon: vedaIcon,
    iconClassName: 'h-[17px] w-[17px] brightness-0 invert',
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
      <div className="relative w-max group" style={{ fontFamily: 'Arial, Inter, sans-serif' }}>
        <div
          tabIndex={0}
          role="img"
          aria-label={`Powered by ${meta.label}`}
          aria-describedby={meta.tooltipId}
          className="flex items-center justify-center h-[42px] px-[20px] rounded-[21px] cursor-pointer text-white focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-2 select-none"
        >
          <span className="text-[17px] font-normal leading-none tracking-[-0.01em] whitespace-nowrap">
            Powered by
          </span>
          <img
            src={meta.icon}
            alt=""
            aria-hidden="true"
            className={`ml-[7px] mr-[8px] object-contain shrink-0 ${meta.iconClassName}`}
          />
          <span className="text-[17px] font-normal leading-none tracking-[-0.01em] whitespace-nowrap">
            {meta.label}
          </span>
        </div>
        <div
          id={meta.tooltipId}
          role="tooltip"
          lang="en"
          className="absolute bottom-[51px] left-1/2 -translate-x-1/2 translate-y-[3px] opacity-0 invisible pointer-events-none group-hover:opacity-100 group-hover:visible group-hover:pointer-events-auto group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:visible group-focus-within:pointer-events-auto group-focus-within:translate-y-0 transition-all duration-300 ease-in-out motion-reduce:transition-opacity w-max max-w-[min(309px,calc(100vw-32px))] max-[480px]:left-0 max-[480px]:translate-x-0 max-[480px]:max-w-[240px] rounded-[20px] p-[20px] text-center text-[13px] font-normal leading-[1.6] text-[#fffffff2] bg-[#fafafa1a] group-hover:bg-[#222529] group-focus-within:bg-[#222529] z-[50100] select-text after:content-[''] after:absolute after:left-0 after:right-0 after:top-full after:h-[12px]"
        >
          {meta.disclaimerPrefix}
          <a
            href={meta.linkHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-inherit underline hover:opacity-85"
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
        className={`${sizeClass} rounded-full bg-[#141727] object-contain shrink-0`}
      />
    )
  }
  return (
    <span
      className={`inline-flex items-center justify-center ${sizeClass} rounded-full font-semibold shrink-0`}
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

function formatSmartPct(decimalRatio: number | null | undefined): string {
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
  prices?: TokenPriceMap | null,
  unitPriceUsd?: number | null
): number | null {
  if (amount === null || amount === undefined || !Number.isFinite(amount) || amount <= 0) return null
  if (typeof unitPriceUsd === 'number' && Number.isFinite(unitPriceUsd) && unitPriceUsd > 0) {
    return amount * unitPriceUsd
  }
  const upper = symbol.trim().toUpperCase()
  if (upper === 'USDC') return amount
  const p = prices?.[symbol] ?? prices?.[upper] ?? (upper === 'EURC' ? prices?.EUR : undefined)
  if (typeof p !== 'number' || !Number.isFinite(p) || p <= 0) return null
  return amount * p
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
    poolName: `${vault.name} (${vault.protocol})`,
    poolAction: action,
    ...(vault.currentApy > 0 ? { poolApy: (vault.currentApy * 100).toFixed(2) } : {}),
    ...extra,
  }
}

export default function EarnActionModal({
  vault,
  initialAction = 'deposit',
  position,
  aaveSupplyPosition,
  walletAddress,
  walletConnected,
  provider,
  authSource,
  onClose,
  onSuccess,
}: EarnActionModalProps) {
  const isOpen = Boolean(vault)
  useBodyScrollLock(isOpen)

  const { addBroadcast, updateBroadcast } = useBroadcast()
  const { data: tokenPrices } = useLiveTokenPrices()
  const [infoTab, setInfoTab] = useState<InfoTab>('overview')
  const [action, setAction] = useState<'deposit' | 'withdraw'>('deposit')
  const [amount, setAmount] = useState('')
  const [useMax, setUseMax] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [stepText, setStepText] = useState<string | null>(null)
  const [isClaiming, setIsClaiming] = useState(false)
  const [copiedAddress, setCopiedAddress] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<{ kind: 'deposit' | 'withdraw'; result: EarnActionResult } | null>(null)
  const [detailedPos, setDetailedPos] = useState<EarnVaultPosition | null>(null)
  const [customAssetBalance, setCustomAssetBalance] = useState<number | null>(null)
  const [balanceRefreshTick, setBalanceRefreshTick] = useState(0)
  const [gasReserveState, setGasReserveState] = useState<{
    status: 'idle' | 'ready' | 'fallback'
    reserveUnits: bigint
    nativeDecimals: number
  }>({ status: 'idle', reserveUnits: 0n, nativeDecimals: 18 })
  const [isResolvingMax, setIsResolvingMax] = useState(false)
  const [maxReserveNotice, setMaxReserveNotice] = useState<string | null>(null)

  const { walletBalances, refetch: refetchWalletBalances } = useWalletTestnetBalances(walletAddress, {
    tokens: ['USDC', 'EURC'],
    enabled: isOpen && Boolean(walletAddress),
    networkMode: 'mainnet',
  })

  useEffect(() => {
    setInfoTab('overview')
    setAction(initialAction)
    setAmount('')
    setUseMax(false)
    setStepText(null)
    setCopiedAddress(false)
    setError(null)
    setReceipt(null)
    setDetailedPos(null)
    setCustomAssetBalance(null)
    setMaxReserveNotice(null)
    setIsResolvingMax(false)
  }, [vault?.id, vault?.vaultAddress, initialAction])

  // Prefetch live Arc Mainnet gas reserve for USDC deposits (centralized gasReserve barrier).
  const needsEarnGasReserve = Boolean(
    isOpen && vault && action === 'deposit' && vault.asset.toUpperCase() === 'USDC'
  )
  useEffect(() => {
    if (!needsEarnGasReserve) {
      setMaxReserveNotice(null)
      return
    }
    let cancelled = false
    void estimateNativeGasReserveWei({
      chainKey: 'Arc',
      speedTier: 'standard',
      gasLimit: ARC_EARN_DEPOSIT_GAS_LIMIT,
    }).then((est) => {
      if (cancelled) return
      if (est) {
        setGasReserveState({
          status: 'ready',
          reserveUnits: applyReserveMargin(est.reserveWei, GAS_RESERVE_POLICIES.earnDeposit.marginBps),
          nativeDecimals: est.nativeDecimals,
        })
      } else {
        setGasReserveState({
          status: 'fallback',
          reserveUnits: parseFlooredUnits(ARC_EARN_FALLBACK_GAS_RESERVE_USDC, 18),
          nativeDecimals: 18,
        })
      }
    })
    return () => {
      cancelled = true
    }
  }, [needsEarnGasReserve, vault?.vaultAddress])

  useEffect(() => {
    if (!vault || !provider || !walletConnected || vault.protocol.toUpperCase() === 'AAVE') return
    let active = true
    void fetchDetailedEarnPosition(provider, vault.vaultAddress, 'Arc').then((pos) => {
      if (active && pos) setDetailedPos(pos)
    })
    return () => {
      active = false
    }
  }, [vault, provider, walletConnected])

  useEffect(() => {
    if (!vault || !walletConnected || !walletAddress || !vault.assetAddress) {
      setCustomAssetBalance(null)
      return
    }
    const isAaveVault = vault.protocol.toUpperCase() === 'AAVE'
    const upperAsset = vault.asset.toUpperCase()
    if (!isAaveVault && (upperAsset === 'USDC' || upperAsset === 'EURC')) {
      setCustomAssetBalance(null)
      return
    }
    let active = true
    fetchArcTokenBalance(walletAddress, vault.assetAddress, vault.assetDecimals)
      .then((bal) => {
        if (active) setCustomAssetBalance(bal ?? 0)
      })
      .catch((err) => {
        console.warn('[EarnActionModal] Failed to read Arc token balance:', err)
        if (active) setCustomAssetBalance(0)
      })
    return () => {
      active = false
    }
  }, [vault, walletConnected, walletAddress, balanceRefreshTick])

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, isSubmitting, onClose])

  const effectivePos = detailedPos ?? position
  const isAaveVault = Boolean(vault && vault.protocol.trim().toUpperCase() === 'AAVE')
  const depositedBalance = isAaveVault ? (aaveSupplyPosition?.balance ?? 0) : (effectivePos?.assetsNumber ?? 0)
  const withdrawableBalance = isAaveVault ? (aaveSupplyPosition?.withdrawable ?? 0) : depositedBalance
  const accruedRewards = isAaveVault ? [] : (detailedPos?.accruedRewards ?? position?.accruedRewards ?? [])

  const arcBalances = walletBalances.Arc
  const walletAssetBalance = useMemo(() => {
    if (!vault) return 0
    if (customAssetBalance !== null) return customAssetBalance
    if (!arcBalances) return 0
    const upper = vault.asset.toUpperCase()
    const raw =
      upper === 'EURC'
        ? (arcBalances.exactTokenBalances?.EURC ?? arcBalances.eurc)
        : upper === 'USDC'
          ? (arcBalances.exactTokenBalances?.USDC ?? arcBalances.usdc)
          : '0'
    const parsed = Number.parseFloat(raw || '0')
    return Number.isFinite(parsed) ? parsed : 0
  }, [vault, arcBalances, customAssetBalance])

  const sortedCollateral = useMemo(() => {
    if (!vault) return []
    return vault.collateral
      .filter((c) => c.asset.trim().toLowerCase() !== 'idle')
      .slice()
      .sort((a, b) => (b.allocationPct - a.allocationPct) || (b.supplyUsd - a.supplyUsd))
  }, [vault])

  if (!vault) return null

  const protocolUpper = vault.protocol.trim().toUpperCase()
  const isMorpho = protocolUpper === 'MORPHO'
  const isVeda = protocolUpper === 'VEDA'
  const isAave = protocolUpper === 'AAVE'
  const protocolLabel = isMorpho ? 'Morpho' : isVeda ? 'Veda' : isAave ? 'Aave V4' : vault.protocol
  const feeLabel = isAave ? 'Liquidity Fee' : 'Performance Fee'
  const hasReserveId = !isAave || Boolean(vault.aaveReserveId)
  const networkName = vault.chain || 'Arc'
  const rawStatus = String(vault.status || vault.liquidityStatus || '').trim().toLowerCase()
  const isVaultActive = rawStatus === '' || rawStatus === 'active'
  const isEvmSignerReady = Boolean(walletConnected && provider && authSource !== 'passkey' && authSource !== 'ucw')
  const assetIcon = resolveAssetIcon(vault.asset, vault.assetLogoUri) ?? UsdcIcon
  const isSentinelGuarded = Boolean(vault.circleGuarded || vault.circleSentinel)

  const isUsdcAsset = vault.asset.toUpperCase() === 'USDC'
  const assetDec = Math.min(Math.max(vault.assetDecimals, 6), 18)
  const effectiveReserveNativeUnits =
    action === 'deposit' && isUsdcAsset
      ? gasReserveState.status === 'ready'
        ? gasReserveState.reserveUnits
        : parseFlooredUnits(ARC_EARN_FALLBACK_GAS_RESERVE_USDC, gasReserveState.nativeDecimals)
      : 0n
  const earnBalanceStr = walletAssetBalance > 0 ? walletAssetBalance.toFixed(assetDec) : '0'
  const earnBalanceUnits = parseFlooredUnits(earnBalanceStr, assetDec)
  const earnBarrier =
    action === 'deposit' && isUsdcAsset
      ? computeGasReserveBarrier({
          balanceUnits: earnBalanceUnits,
          decimals: assetDec,
          paysGasFromAsset: true,
          nativeBalanceUnits: parseFlooredUnits(earnBalanceStr, gasReserveState.nativeDecimals),
          nativeDecimals: gasReserveState.nativeDecimals,
          gasReserveUnits: effectiveReserveNativeUnits,
          marginBps: 0, // margin already applied on gasReserveState.reserveUnits (or fallback)
        })
      : null
  const maxAvailable =
    action === 'deposit'
      ? earnBarrier
        ? Number(formatUnits(earnBarrier.maxSpendableUnits, assetDec))
        : walletAssetBalance
      : withdrawableBalance

  const numericAmount = Number.parseFloat(amount) || 0
  const isUsingAaveMaxWithdraw = isAave && action === 'withdraw' && useMax && withdrawableBalance > 0
  const isExceeding = isUsingAaveMaxWithdraw ? false : numericAmount > maxAvailable + 1e-6
  const canSubmitAmount = isUsingAaveMaxWithdraw ? true : numericAmount > 0 && !isExceeding

  const totalDepositsUsd = resolveUsdAmount(vault.totalDeposits, vault.asset, tokenPrices, vault.assetPriceUsd)
  const availableLiquidityUsd = resolveUsdAmount(vault.availableLiquidity, vault.asset, tokenPrices, vault.assetPriceUsd)
  const positionUsd = walletConnected
    ? (isAave && aaveSupplyPosition?.balanceUsd != null
        ? aaveSupplyPosition.balanceUsd
        : resolveUsdAmount(depositedBalance, vault.asset, tokenPrices, vault.assetPriceUsd))
    : null
  const inputUsd = resolveUsdAmount(numericAmount, vault.asset, tokenPrices, vault.assetPriceUsd)
  const estYearlyYield =
    action === 'deposit' && numericAmount > 0 && vault.currentApy > 0
      ? numericAmount * vault.currentApy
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
    const decLimit = isAave ? Math.min(Math.max(vault.assetDecimals, 6), 18) : 6
    const pattern = new RegExp(`^\\d*(\\.\\d{0,${decLimit}})?$`)
    if (cleaned === '' || pattern.test(cleaned)) {
      setUseMax(false)
      setMaxReserveNotice(null)
      setAmount(cleaned)
      setError(null)
    }
  }

  const handleSetMax = async () => {
    const displayDecimals = Math.min(vault.assetDecimals, 6)
    if (action === 'deposit' && isUsdcAsset) {
      let reserveUnits = effectiveReserveNativeUnits
      let nativeDec = gasReserveState.nativeDecimals
      if (gasReserveState.status === 'idle') {
        setIsResolvingMax(true)
        try {
          const est = await estimateNativeGasReserveWei({
            chainKey: 'Arc',
            speedTier: 'standard',
            gasLimit: ARC_EARN_DEPOSIT_GAS_LIMIT,
          })
          if (est) {
            reserveUnits = applyReserveMargin(est.reserveWei, GAS_RESERVE_POLICIES.earnDeposit.marginBps)
            nativeDec = est.nativeDecimals
            setGasReserveState({ status: 'ready', reserveUnits, nativeDecimals: nativeDec })
          } else {
            reserveUnits = parseFlooredUnits(ARC_EARN_FALLBACK_GAS_RESERVE_USDC, 18)
            nativeDec = 18
            setGasReserveState({ status: 'fallback', reserveUnits, nativeDecimals: nativeDec })
          }
        } finally {
          setIsResolvingMax(false)
        }
      }
      const barrier = computeGasReserveBarrier({
        balanceUnits: earnBalanceUnits,
        decimals: assetDec,
        paysGasFromAsset: true,
        nativeBalanceUnits: parseFlooredUnits(earnBalanceStr, nativeDec),
        nativeDecimals: nativeDec,
        gasReserveUnits: reserveUnits,
        marginBps: 0,
      })
      setUseMax(false)
      setMaxReserveNotice(
        barrier.effectiveReserveUnits > 0n && earnBalanceUnits > 0n
          ? formatGasReserveNotice({
              reserveUnits: barrier.effectiveReserveUnits,
              nativeDecimals: nativeDec,
              nativeSymbol: 'USDC',
              chainLabel: 'Arc Mainnet',
            })
          : null
      )
      setAmount(barrier.maxSpendableUnits > 0n ? formatBarrierUnits(barrier.maxSpendableUnits, assetDec, displayDecimals) : '')
      setError(null)
      return
    }
    const factor = 10 ** displayDecimals
    const floored = Math.floor(maxAvailable * factor) / factor
    setUseMax(isAave && action === 'withdraw' && withdrawableBalance > 0)
    setMaxReserveNotice(null)
    setAmount(floored > 0 ? floored.toFixed(displayDecimals).replace(/\.?0+$/, '') : '')
    setError(null)
  }

  const handleQuickPercentage = (pct: number) => {
    if (pct === 100) {
      void handleSetMax()
      return
    }
    if (!walletConnected || maxAvailable <= 0) return
    const displayDecimals = Math.min(vault.assetDecimals, 6)
    const factor = 10 ** displayDecimals
    const floored = Math.floor(maxAvailable * (pct / 100) * factor) / factor
    setUseMax(false)
    setMaxReserveNotice(null)
    setAmount(floored > 0 ? floored.toFixed(displayDecimals).replace(/\.?0+$/, '') : '')
    setError(null)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmitting) return
    setError(null)

    if (!isVaultActive) {
      setError('Vault is not active.')
      return
    }
    if (!hasReserveId) {
      setError('This Aave V4 market is missing its Spoke reserve identifier.')
      return
    }
    if (!isEvmSignerReady) {
      setError('Connect an EVM browser wallet (MetaMask, Rabby, or Coinbase) to execute Arc Mainnet Earn transactions.')
      return
    }
    if (!isUsingAaveMaxWithdraw && numericAmount <= 0) {
      setError('Enter an amount greater than 0.')
      return
    }
    if (isExceeding) {
      setError(
        action === 'deposit'
          ? `Insufficient ${vault.asset} balance on Arc Mainnet.`
          : `Requested amount exceeds your withdrawable balance (${withdrawableBalance.toFixed(4)} ${vault.asset}).`
      )
      return
    }

    const displayAmount = isUsingAaveMaxWithdraw ? 'MAX' : amount.trim()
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
      let result: EarnActionResult
      if (isAave && vault.aaveReserveId) {
        const aaveRes = await executeAaveAction({
          provider,
          sender: walletAddress,
          action: action === 'deposit' ? 'supply' : 'withdraw',
          reserveId: vault.aaveReserveId,
          amount: amount.trim(),
          max: action === 'withdraw' && useMax,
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
                provider,
                vaultAddress: vault.vaultAddress,
                amount: amount.trim(),
                chain: 'Arc',
              })
            : await executeEarnWithdraw({
                provider,
                vaultAddress: vault.vaultAddress,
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

      addTransaction({
        type: action === 'deposit' ? 'deposit' : 'remove_liquidity',
        txHash: result.txHash,
        amount: result.amount,
        tokenSymbol: vault.asset,
        sourceChain: 'Arc',
        poolName: `${vault.name} (${isAave ? 'AAVE V4' : vault.protocol})`,
        userAddress: walletAddress,
        status: 'success',
      })

      setReceipt({ kind: action, result })
      setAmount('')
      setUseMax(false)
      void refetchWalletBalances()
      setBalanceRefreshTick((t) => t + 1)
      onSuccess()
    } catch (err: any) {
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
    if (isClaiming || !isEvmSignerReady) return
    setIsClaiming(true)
    setError(null)
    try {
      const res = await executeEarnClaimRewards({
        provider,
        vaultAddress: vault.vaultAddress,
        chain: 'Arc',
      })
      addTransaction({
        type: 'harvest',
        txHash: res.txHash,
        amount: accruedRewards[0]?.amount || '0',
        tokenSymbol: accruedRewards[0]?.symbol || vault.asset,
        sourceChain: 'Arc',
        poolName: `${vault.name} Rewards`,
        userAddress: walletAddress,
        status: 'success',
      })
      onSuccess()
    } catch (err: any) {
      setError(normalizeAppError(err).message)
    } finally {
      setIsClaiming(false)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[50050] flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`${vault.name} actions`}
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
        {/* ── Header (Minimal Hero) ── */}
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-white/[0.07]">
          <div className="min-w-0 space-y-2">
            <h3
              className="flex items-center gap-3.5 flex-wrap text-xl sm:text-2xl font-medium text-white tracking-tight leading-none"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              <span className="relative inline-flex shrink-0">
                <ProtocolIcon protocol={vault.protocol} size={28} />
                <img
                  src={assetIcon}
                  alt={vault.asset}
                  className="absolute -bottom-1 -right-1 w-[19px] h-[19px] rounded-full bg-[#141727] ring-2 ring-[#16192a] object-contain"
                />
              </span>
              <span className="truncate">{vault.name}</span>
              {isSentinelGuarded && (
                <span
                  title="Circle Sentinel Guarded"
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full text-[10px] font-medium tracking-wide leading-none shrink-0"
                  style={{
                    fontFamily: 'var(--fonts--space-mono)',
                    color: 'var(--fp-2)',
                    background: 'rgba(255, 255, 255, 0.04)',
                    border: '1px solid rgba(255, 255, 255, 0.14)',
                  }}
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

            <div className="flex items-center gap-x-4 gap-y-1.5 flex-wrap text-[11px] mt-5" style={{ color: 'var(--fp-3)' }}>
              <span className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyVaultAddress()}
                  className="inline-flex items-center gap-1.5 font-medium hover:text-white transition-colors cursor-pointer"
                  style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-2)' }}
                >
                  <span>{shortAddress(vault.vaultAddress)}</span>
                </button>
                <a
                  href={getExplorerAddressUrl('Arc', vault.vaultAddress, 'mainnet')}
                  target="_blank"
                  rel="noreferrer"
                  title="View contract on explorer"
                  aria-label="View contract on explorer"
                  className="hover:text-white transition-colors"
                  style={{ color: 'var(--secondary-colors--sky-sync)' }}
                >
                  <ExternalLink size={12} />
                </a>
              </span>

              <span className="inline-flex items-center gap-1.5 font-medium" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--fp-2)' }}>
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
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {receipt ? (
          <div className="pt-5 max-w-[460px] mx-auto">
            <UnifiedSuccessReceipt
              type={receipt.kind === 'deposit' ? 'deposit' : 'withdraw'}
              subtitle={
                receipt.kind === 'deposit'
                  ? `${receipt.result.amount} ${vault.asset} deposited into ${vault.name} on Arc Mainnet`
                  : `${receipt.result.amount} ${vault.asset} withdrawn from ${vault.name} on Arc Mainnet`
              }
              method={isAave ? `Aave V4 (${vault.spokeName || 'Main'} Spoke)` : `Circle App Kit Earn (${vault.protocol})`}
              amount={receipt.result.amount}
              tokenSymbol={vault.asset}
              tokenIcon={assetIcon}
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
            {/* ── LEFT COLUMN: Compact Vault Context ── */}
            <div className="space-y-3.5 min-w-0">
              {/* 2×2 KPI Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-2xl p-3.5" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.07)' }}>
                  <div className="text-[9px] uppercase tracking-widest" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                    Total Deposits
                  </div>
                  <div className="text-xl font-medium text-white mt-1 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                    {totalDepositsUsd !== null ? formatCompactUsd(totalDepositsUsd) : formatCompactAmount(vault.totalDeposits)}
                  </div>
                  <div className="text-[11px] tabular-nums mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--fp-4)' }}>
                    {formatCompactAmount(vault.totalDeposits)} {vault.asset}
                  </div>
                </div>

                <div className="rounded-2xl p-3.5" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.07)' }}>
                  <div className="text-[9px] uppercase tracking-widest" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                    Available Liquidity
                  </div>
                  <div className="text-xl font-medium text-white mt-1 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                    {availableLiquidityUsd !== null ? formatCompactUsd(availableLiquidityUsd) : formatCompactAmount(vault.availableLiquidity)}
                  </div>
                  <div className="text-[11px] tabular-nums mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--fp-4)' }}>
                    {formatCompactAmount(vault.availableLiquidity)} {vault.asset}
                  </div>
                </div>

                <div className="rounded-2xl p-3.5" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.07)' }}>
                  <div className="text-[9px] uppercase tracking-widest" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                    Net APY
                  </div>
                  <div
                    className="text-xl font-medium mt-1 tabular-nums"
                    style={{
                      fontFamily: 'var(--fonts--space-grotesk)',
                      color: vault.currentApy > 0 ? 'var(--earned-green)' : 'var(--fp-4)',
                    }}
                  >
                    {formatPct(vault.currentApy)}
                  </div>
                  <div className="text-[11px] tabular-nums mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--fp-4)' }}>
                    7d: {formatPct(vault.apy7d)}
                  </div>
                </div>

                <div className="rounded-2xl p-3.5" style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.07)' }}>
                  <div className="text-[9px] uppercase tracking-widest" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                    Your Position
                  </div>
                  <div className="text-xl font-medium text-white mt-1 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                    {walletConnected ? `${formatCompactAmount(depositedBalance)} ${vault.asset}` : '—'}
                  </div>
                  <div className="text-[11px] tabular-nums mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--fp-4)' }}>
                    {!walletConnected
                      ? 'Connect wallet'
                      : positionUsd !== null
                        ? `≈ ${formatCompactUsd(positionUsd)}`
                        : 'No active deposit'}
                  </div>
                </div>
              </div>

              {/* Compact Tabs: Overview | Exposure | Risk */}
              <div
                role="tablist"
                aria-label="Vault details"
                className="grid grid-cols-3 p-1 rounded-full"
                style={{ background: 'rgba(255, 255, 255, 0.04)', border: '1px solid rgba(255, 255, 255, 0.07)' }}
              >
                {([
                  { id: 'overview', label: 'Overview' },
                  { id: 'exposure', label: 'Exposure' },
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
                      <span style={{ color: 'var(--fp-3)' }}>{feeLabel}</span>
                      <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                        {formatSmartPct(vault.performanceFee)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--fp-3)' }}>Management Fee</span>
                      <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                        {formatSmartPct(vault.managementFee)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--fp-3)' }}>APY (7d)</span>
                      <Tooltip
                        portal
                        position="top"
                        align="end"
                        maxWidth={220}
                        content={
                          <div className="space-y-1 text-[11px]">
                            <div className="flex justify-between gap-4">
                              <span style={{ color: 'var(--fp-4)' }}>Variable Current</span>
                              <span className="tabular-nums text-white">{formatPct(vault.currentApy)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span style={{ color: 'var(--fp-4)' }}>7d Avg</span>
                              <span className="tabular-nums text-white">{formatPct(vault.apy7d)}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span style={{ color: 'var(--fp-4)' }}>30d Avg</span>
                              <span className="tabular-nums text-white">{formatPct(vault.apy30d)}</span>
                            </div>
                            {vault.warnings.length > 0 && (
                              <div className="pt-1 border-t border-white/[0.08] text-[10px]" style={{ color: 'var(--secondary-colors--blockstream-gold)' }}>
                                {vault.warnings[0]}
                              </div>
                            )}
                          </div>
                        }
                      >
                        <span
                          className="inline-flex items-center gap-1 tabular-nums font-medium cursor-default"
                          style={{ fontFamily: 'var(--fonts--space-grotesk)', color: vault.apy7d != null ? 'var(--earned-green)' : 'var(--fp-4)' }}
                        >
                          <span>{formatPct(vault.apy7d)}</span>
                          {vault.warnings.length > 0 && (
                            <AlertTriangle
                              size={12}
                              style={{ color: 'var(--secondary-colors--blockstream-gold)' }}
                              aria-label="Vault warning"
                            />
                          )}
                        </span>
                      </Tooltip>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--fp-3)' }}>Idle Liquidity</span>
                      <span className="tabular-nums font-medium" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--secondary-colors--sky-sync)' }}>
                        {idleAmount !== null
                          ? `${formatCompactAmount(idleAmount)} ${vault.asset}${idlePct !== null ? ` (${formatSmartPct(idlePct)})` : ''}`
                          : idlePct !== null
                            ? formatSmartPct(idlePct)
                            : '—'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--fp-3)' }}>Created On</span>
                      <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                        {formatUtcDate(vault.creationTimestamp)}
                      </span>
                    </div>
                  </>
                )}

                {infoTab === 'exposure' && (
                  <div className="space-y-2.5">
                    {sortedCollateral.length > 0 || (idlePct !== null && idlePct > 0) ? (
                      <>
                        {sortedCollateral.map((c) => {
                          const supplyDisplay =
                            c.supplyUsd > 0
                              ? formatCompactUsd(c.supplyUsd)
                              : c.allocatedAmount != null && c.allocatedAmount > 0
                                ? `${formatCompactAmount(c.allocatedAmount)} ${vault.asset}`
                                : null
                          return (
                            <div key={`${c.assetAddress || c.asset}-${c.lltv}`} className="flex items-center justify-between gap-2">
                              <div className="inline-flex items-center gap-2 min-w-0">
                                <TokenCircle symbol={c.asset} logoUri={c.logoUri} size={20} />
                                <span className="font-medium text-white truncate">{c.asset}</span>
                                {c.lltv > 0 && (
                                  <span
                                    className="px-1.5 py-0.5 rounded-full text-[9px] tabular-nums shrink-0"
                                    style={{
                                      fontFamily: 'var(--fonts--space-mono)',
                                      background: 'rgba(255, 255, 255, 0.06)',
                                      color: 'var(--secondary-colors--sky-sync)',
                                    }}
                                  >
                                    {formatSmartPct(c.lltv)}
                                  </span>
                                )}
                              </div>
                              <div className="inline-flex items-center gap-2 shrink-0 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                                {supplyDisplay && <span style={{ color: 'var(--fp-4)' }}>{supplyDisplay}</span>}
                                <span className="font-medium text-white">{formatSmartPct(c.allocationPct)}</span>
                              </div>
                            </div>
                          )
                        })}
                        {idlePct !== null && idlePct > 0 && (
                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                            <div className="inline-flex items-center gap-2 min-w-0">
                              <TokenCircle symbol={vault.asset} logoUri={vault.assetLogoUri} size={20} />
                              <span className="font-medium text-white/80 truncate">Idle ({vault.asset})</span>
                            </div>
                            <div className="inline-flex items-center gap-2 shrink-0 tabular-nums" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                              {idleAmount !== null && idleAmount > 0 && (
                                <span style={{ color: 'var(--fp-4)' }}>
                                  {formatCompactAmount(idleAmount)} {vault.asset}
                                </span>
                              )}
                              <span className="font-medium text-white">{formatSmartPct(idlePct)}</span>
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="py-2 text-center" style={{ color: 'var(--fp-4)' }}>
                        No market allocations indexed
                      </div>
                    )}
                  </div>
                )}

                {infoTab === 'risk' && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--fp-3)' }}>Curator</span>
                      <span
                        title={vault.curatorName}
                        className="inline-flex items-center gap-2 font-medium text-white min-w-0"
                        style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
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
                                className={`w-5 h-5 rounded-full bg-[#141727] ring-2 ring-[#0b0d18] shrink-0 ${
                                  curatorImgSrc === aaveIcon || curatorImgSrc === vedaIcon ? 'object-contain p-0.5' : 'object-cover'
                                }`}
                              />
                            )
                          }
                          return (
                            <span
                              className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[9px] font-semibold ring-2 ring-[#0b0d18] shrink-0"
                              style={{ background: 'rgba(172, 198, 233, 0.16)', color: 'var(--secondary-colors--sky-sync)' }}
                            >
                              {(vault.curatorName[0] || '?').toUpperCase()}
                            </span>
                          )
                        })()}
                        <span className="truncate">{vault.curatorName}</span>
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--fp-3)' }}>Protocol</span>
                      <span className="inline-flex items-center gap-1.5 font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                        <ProtocolIcon protocol={vault.protocol} size={13} />
                        <span>{protocolLabel}</span>
                      </span>
                    </div>
                    {isAave && vault.spokeName && (
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ color: 'var(--fp-3)' }}>Spoke</span>
                        <span className="font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                          {vault.spokeName}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--fp-3)' }}>Warnings</span>
                      <span
                        className="font-medium tabular-nums"
                        style={{
                          fontFamily: 'var(--fonts--space-grotesk)',
                          color: vault.warnings.length > 0 ? 'var(--secondary-colors--blockstream-gold)' : 'var(--fp-4)',
                        }}
                      >
                        {vault.warnings.length > 0 ? `${vault.warnings.length} active` : 'None reported'}
                      </span>
                    </div>
                    {vault.warnings.length > 0 && (
                      <ul className="space-y-1 pt-1 border-t border-white/[0.06] text-[11px]" style={{ color: 'var(--secondary-colors--blockstream-gold)' }}>
                        {vault.warnings.map((w, idx) => (
                          <li key={`${idx}-${w}`} className="flex items-start gap-1.5">
                            <AlertTriangle size={12} className="shrink-0 mt-0.5" />
                            <span>{w}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {isVeda && (
                      <div className="flex items-start gap-1.5 pt-2 border-t border-white/[0.06] text-[11px]" style={{ color: 'var(--secondary-colors--blockstream-gold)' }}>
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
              {/* Deposit / Withdraw Switch */}
              <div
                className="grid grid-cols-2 p-1 rounded-full"
                style={{ background: 'rgba(255, 255, 255, 0.04)', border: '1px solid rgba(255, 255, 255, 0.07)' }}
              >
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

              {/* Primary Editable Input Box */}
              <AssetInputPanel
                label={action === 'deposit' ? `Deposit ${vault.asset}` : `Withdraw ${vault.asset}`}
                amount={amount}
                onAmountChange={handleAmountChange}
                maxDecimals={isAave ? Math.min(Math.max(vault.assetDecimals, 6), 18) : 6}
                placeholder="0.00"
                tokenSymbol={vault.asset}
                tokenIcon={resolveAssetIcon(vault.asset, vault.assetLogoUri)}
                tokenListAvailable={false}
                balance={walletConnected ? formatCompactAmount(maxAvailable) : undefined}
                onMaxClick={walletConnected && maxAvailable > 0 ? () => { void handleSetMax() } : undefined}
                quickPercentages={[25, 50, 75, 100]}
                onSelectPercentage={handleQuickPercentage}
                fiatEstimate={inputUsd !== null ? `≈ ${formatCompactUsd(inputUsd)} USD` : ''}
                disabled={isSubmitting || isResolvingMax}
                error={isExceeding && numericAmount > 0}
                gasReserveNotice={amount ? maxReserveNotice : null}
              />

              {/* Morpho-Style Summary Rows */}
              <div
                className="rounded-2xl p-3.5 space-y-2 text-xs"
                style={{ background: 'rgba(255, 255, 255, 0.02)', border: '1px solid rgba(255, 255, 255, 0.06)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: 'var(--fp-3)' }}>Your Position</span>
                  <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                    {projectedPosition !== null
                      ? `${formatCompactAmount(depositedBalance)} → ${formatCompactAmount(projectedPosition)} ${vault.asset}`
                      : walletConnected
                        ? `${formatCompactAmount(depositedBalance)} ${vault.asset}`
                        : '—'}
                  </span>
                </div>
                {estYearlyYield !== null && (
                  <div className="flex items-center justify-between gap-2">
                    <span style={{ color: 'var(--fp-3)' }}>Est. Yearly Yield</span>
                    <span className="tabular-nums font-medium" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--earned-green)' }}>
                      +{formatCompactAmount(estYearlyYield)} {vault.asset}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: 'var(--fp-3)' }}>{feeLabel}</span>
                  <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                    {formatSmartPct(vault.performanceFee)}
                  </span>
                </div>
                {isAave && action === 'withdraw' && walletConnected && (
                  <div className="flex items-center justify-between gap-2">
                    <span style={{ color: 'var(--fp-3)' }}>Withdrawable</span>
                    <span className="tabular-nums font-medium text-white" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                      {formatCompactAmount(withdrawableBalance)} {vault.asset}
                    </span>
                  </div>
                )}
                {action === 'withdraw' && (
                  <div className="flex items-center justify-between gap-2">
                    <span style={{ color: 'var(--fp-3)' }}>Available Liquidity</span>
                    <span className="tabular-nums font-medium" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--secondary-colors--sky-sync)' }}>
                      {formatCompactAmount(vault.availableLiquidity)} {vault.asset}
                    </span>
                  </div>
                )}
              </div>

              {/* Veda Protocol Specific Disclosure */}
              {isVeda && (
                <div
                  className="flex items-start gap-2.5 p-3 rounded-xl text-xs"
                  style={{
                    background: 'rgba(233, 161, 63, 0.1)',
                    border: '1px solid rgba(233, 161, 63, 0.3)',
                    color: 'var(--secondary-colors--blockstream-gold)',
                  }}
                >
                  <Lock size={14} className="shrink-0 mt-0.5" />
                  <span>
                    Veda vaults require an EIP-712 deposit intent signature and enforce a temporary post-deposit share lock before withdrawals unlock.
                  </span>
                </div>
              )}

              {/* Accrued Rewards Claim Strip */}
              {accruedRewards.length > 0 && (
                <div
                  className="flex items-center justify-between gap-2 p-3 rounded-xl text-xs"
                  style={{ background: 'rgba(1, 208, 98, 0.08)', border: '1px solid rgba(1, 208, 98, 0.25)' }}
                >
                  <div className="flex items-center gap-2 text-white">
                    <Gift size={14} style={{ color: 'var(--earned-green)' }} />
                    <span>
                      Claimable: {accruedRewards.map((r) => `${r.amount} ${r.symbol}`).join(', ')}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleClaimRewards}
                    disabled={isClaiming || !isEvmSignerReady}
                    className="ub-action-btn text-[11px] px-3 py-1 cursor-pointer"
                  >
                    {isClaiming ? 'Claiming…' : 'Claim'}
                  </button>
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
                disabled={!isVaultActive || !hasReserveId || !isEvmSignerReady || isSubmitting || !canSubmitAmount}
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

              {(isMorpho || isAave || isVeda) && (
                <div className="w-full pt-0.5">
                  <PoweredByProtocolBadge protocol={vault.protocol} />
                </div>
              )}
            </form>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
