import {
  ArrowRightLeft,
  ArrowUpRight,
  ArrowUpRightFromSquare,
  Check,
  CheckCircle2,
  Clock3,
  Coins,
  Copy,
  Globe,
  Loader2,
  Sparkles,
} from 'lucide-react'
import React, { useMemo, useState } from 'react'
import { formatUnits, parseUnits } from 'viem'
import { getChainDisplayName, getChainIconId } from '../../config/chainMeta'
import { getActiveArcKey, getNetwork, type NetworkMode } from '../../config/networks/networkRegistry'
import { getExplorerName, getExplorerTxUrl } from '../../config/sendConfig'
import { TOKEN_ICON_MAP } from '../../config/tokenIcons'
import { useNetworkMode } from '../../context/NetworkModeContext'
import { formatSubscriptZero } from '../../utils/formatNumber'
import { ChainIcon } from '../common/ChainIcon'
import { RouterIcon } from '../common/RouterIcon'

export function resolveReceiptTokenIcon(symbol?: string, explicitIcon?: string): string | undefined {
  const clean = symbol?.trim()
  const upper = clean?.toUpperCase()

  // Guard against Circle corporate logo mistakenly passed for cirBTC/BTC/WBTC
  if (upper && (upper === 'CIRBTC' || upper === 'BTC' || upper === 'WBTC')) {
    if (explicitIcon && !explicitIcon.includes('CIRCLE') && !explicitIcon.includes('circle')) {
      return explicitIcon
    }
    return TOKEN_ICON_MAP.cirBTC
  }

  if (explicitIcon) return explicitIcon
  if (!clean) return undefined

  if (TOKEN_ICON_MAP[clean]) return TOKEN_ICON_MAP[clean]
  if (upper && TOKEN_ICON_MAP[upper]) return TOKEN_ICON_MAP[upper]
  if (upper === 'WBTC' || upper === 'BTC') return TOKEN_ICON_MAP.cirBTC
  if (upper === 'WETH' || upper === 'ETH') return TOKEN_ICON_MAP.WETH
  if (upper === 'USDC') return TOKEN_ICON_MAP.USDC
  if (upper === 'EURC') return TOKEN_ICON_MAP.EURC

  const foundKey = Object.keys(TOKEN_ICON_MAP).find((k) => k.toLowerCase() === clean.toLowerCase())
  if (foundKey) return TOKEN_ICON_MAP[foundKey]

  return undefined
}

import { poolActionLabels } from '../../utils/poolAction'
import type { PoolReceipt } from '../../services/poolReceipt'

export type ReceiptOperationType = 'pool_action' | 'send' | 'swap' | 'bridge' | 'deposit' | 'withdraw' | 'claim' | 'ai_service' | 'faucet'
export type ReceiptVisualStatus = 'success' | 'pending'

export interface UnifiedSuccessReceiptProps {
  type: ReceiptOperationType
  poolReceipt?: PoolReceipt

  // Header & Controls
  title?: string
  subtitle?: string
  status?: ReceiptVisualStatus
  pendingStatusText?: string
  onActionAgain?: () => void
  actionButtonText?: string
  onClose?: () => void
  isInline?: boolean
  surface?: 'light' | 'dark'

  // Primary Amounts (Send & Bridge)
  amount?: string
  tokenSymbol?: string
  tokenIcon?: string

  // Swap Amounts
  amountIn?: string
  amountOut?: string
  estimatedOutput?: boolean
  tokenIn?: string
  tokenOut?: string
  tokenInIcon?: string
  tokenOutIcon?: string

  // Networks & Route
  networkMode?: NetworkMode
  network?: string
  networkIconId?: string
  sourceChain?: string
  destChain?: string
  sourceChainName?: string
  destChainName?: string
  sourceIconId?: string
  destIconId?: string
  isCrossChain?: boolean

  // Method & Recipient
  method?: string
  swapProvider?: string
  showMethod?: boolean
  mode?: 'direct' | 'gateway' // for bridge
  recipient?: string
  connectedAddress?: string
  userAddress?: string

  // Hashes & Explorers
  txHash?: string
  sourceTxHash?: string
  destTxHash?: string
  explorerUrl?: string
  sourceExplorerUrl?: string
  destExplorerUrl?: string

  // Fees & Operational Metrics
  fee?: string
  platformFee?: string
  gasFee?: string
  rate?: string
  slippage?: string
  speedTier?: string
  netReceived?: string
  memoText?: string
  memoId?: string
  blockNumber?: string

  // Extra type-specific payload (APY row for deposits, LP pool fields, service summary for ai_service calls)
  apy?: string
  poolName?: string
  lpTokenSymbol?: string
  lpMinted?: string
  lpBurned?: string
  withdrawnUsd?: number
  poolSharePct?: number
  amountB?: string
  tokenB?: string
  claimedPools?: Array<{
    poolId: string
    poolName: string
    summary: string
    usdValue: number
    txHash?: string
  }>
  failedPools?: string[]
  txCount?: number
  serviceSummary?: string
  actualGasUsdc?: string
  networkFee?: string
  gatewayFee?: string
  destinationFee?: string
  sourceFeeGasless?: boolean
  approvalFee?: string
  feeSponsored?: boolean
}

export const UnifiedSuccessReceipt: React.FC<UnifiedSuccessReceiptProps> = ({
  type,
  title,
  subtitle,
  poolReceipt,
  status = 'success',
  pendingStatusText,
  onActionAgain,
  actionButtonText,
  onClose,
  isInline = false,
  surface = 'light',

  // Amounts
  amount,
  tokenSymbol = 'USDC',
  tokenIcon,
  amountIn,
  amountOut,
  estimatedOutput,
  tokenIn = 'USDC',
  tokenOut = 'USDC',
  tokenInIcon,
  tokenOutIcon,

  // Networks
  networkMode,
  network,
  networkIconId,
  sourceChain,
  destChain,
  sourceChainName,
  destChainName,
  sourceIconId,
  destIconId,
  isCrossChain = false,

  // Method & Recipient
  mode,
  recipient,
  connectedAddress,
  userAddress,

  // Hashes
  txHash,
  sourceTxHash,
  destTxHash,
  explorerUrl,
  sourceExplorerUrl,
  destExplorerUrl,

  // Metrics
  fee,
  platformFee,
  gasFee,
  rate,
  slippage,
  speedTier,
  netReceived,
  memoText,

  // Verified on-chain fee + split
  actualGasUsdc,
  networkFee,
  gatewayFee,
  swapProvider,
  destinationFee,
  sourceFeeGasless = false,
  approvalFee,
  feeSponsored = false,

  // Extra type-specific payload
  apy,
  poolName,
  lpTokenSymbol,
  lpMinted,
  lpBurned,
  withdrawnUsd,
  poolSharePct,
  amountB,
  tokenB,
  claimedPools,
  failedPools,
  txCount,
  serviceSummary,
}) => {
  const { mode: contextNetworkMode } = useNetworkMode()
  const effectiveNetworkMode: NetworkMode = networkMode ?? contextNetworkMode
  const [copiedRecipient, setCopiedRecipient] = useState(false)

  const handleCopyRecipient = () => {
    if (recipient) {
      navigator.clipboard.writeText(recipient)
      setCopiedRecipient(true)
      setTimeout(() => setCopiedRecipient(false), 2000)
    }
  }

  // Recipient visibility rule: Only display the recipient address when sending / bridging / swapping
  // to an external destination wallet that is different from the currently connected wallet.
  const effectiveConnectedAddress = (connectedAddress || userAddress)?.trim()
  const isExternalRecipient = useMemo(() => {
    if (!recipient || !recipient.trim()) return false
    if (!effectiveConnectedAddress) return true
    return recipient.trim().toLowerCase() !== effectiveConnectedAddress.toLowerCase()
  }, [recipient, effectiveConnectedAddress])

  // Network resolution
  const isGatewayBridge = type === 'bridge' && mode === 'gateway'
  const effectiveSourceChain = sourceChain || network || getActiveArcKey(effectiveNetworkMode)
  const effectiveDestChain = destChain || (isCrossChain ? destChain : undefined)

  const fromChainDisplayName =
    sourceChainName ||
    (network ? getChainDisplayName(network) : null) ||
    getChainDisplayName(effectiveSourceChain) ||
    effectiveSourceChain.replace(/_/g, ' ')

  const toChainDisplayName =
    destChainName ||
    (effectiveDestChain ? getChainDisplayName(effectiveDestChain) || effectiveDestChain.replace(/_/g, ' ') : null)

  const fromChainIcon =
    sourceIconId || networkIconId || getChainIconId(effectiveSourceChain) || 'ethereum'
  const toChainIcon =
    destIconId || (effectiveDestChain ? getChainIconId(effectiveDestChain) || 'ethereum' : null)

  const isMultiChain = Boolean(type === 'bridge' || (type === 'swap' && isCrossChain && toChainDisplayName))

  // Explorers:
  // For Gateway bridge: On-chain transaction is the mint on the destination chain!
  // For Direct CCTP: Primary is the burn on source chain, secondary is mint on dest chain.
  const primaryTxHash = isGatewayBridge ? (txHash || sourceTxHash) : (sourceTxHash || txHash)
  const secondaryTxHash = isGatewayBridge ? undefined : destTxHash

  const sourceExplorerName = getExplorerName(effectiveSourceChain, effectiveNetworkMode)
  const effectiveSourceExplorerUrl =
    sourceExplorerUrl ||
    (!isGatewayBridge ? explorerUrl : undefined) ||
    (primaryTxHash && !isGatewayBridge
      ? getExplorerTxUrl(effectiveSourceChain, primaryTxHash, effectiveNetworkMode)
      : '#')

  const destExplorerName = effectiveDestChain
    ? getExplorerName(effectiveDestChain, effectiveNetworkMode)
    : null
  const effectiveDestExplorerUrl =
    destExplorerUrl ||
    (isGatewayBridge ? explorerUrl : undefined) ||
    (effectiveDestChain && (isGatewayBridge ? primaryTxHash : secondaryTxHash)
      ? getExplorerTxUrl(
          effectiveDestChain,
          (isGatewayBridge ? primaryTxHash : secondaryTxHash)!,
          effectiveNetworkMode
        )
      : '#')

  // Auto Titles and Subtitles
  const defaultTitle =
    title ||
    (type === 'send'
      ? 'Transfer Finalized!'
      : type === 'swap'
        ? 'Swap Finalized!'
        : type === 'bridge'
          ? status === 'pending'
            ? 'Source Burn Confirmed but Destination Mint Pending.'
            : 'Bridge Finalized!'
          : type === 'deposit'
            ? 'Deposit Finalized!'
            : type === 'withdraw'
              ? 'LP Liquidity Removed'
              : type === 'claim'
                ? 'All Fees Claimed Successfully'
                : 'Service Call Finalized!')

  const defaultSubtitle =
    subtitle ||
    (type === 'send'
      ? 'Transaction successfully broadcasted and confirmed onchain'
      : type === 'swap'
        ? isCrossChain
          ? 'Cross-chain transfer initiated via Circle CCTP'
          : 'Transaction successfully settled onchain'
        : type === 'bridge'
          ? status === 'pending'
            ? 'The burn transaction has been confirmed on the source network, while the mint process on the destination network is currently in progress via Circle CCTP.'
            : mode === 'gateway'
              ? `USDC minted on ${toChainDisplayName || 'destination chain'} via Circle Gateway`
              : `USDC cross-chain delivery finalized on ${toChainDisplayName || 'destination chain'} via Circle CCTP`
          : type === 'deposit'
            ? 'Yield vault deposit confirmed onchain'
            : type === 'withdraw'
              ? 'LP shares burned and underlying tokens returned to your wallet'
              : type === 'claim'
                ? 'Accrued pool fees and yield credited directly to your wallet'
                : 'AI service executed and settled onchain')

  // Icons resolution
  const resolvedTokenIcon = resolveReceiptTokenIcon(tokenSymbol, tokenIcon)
  const resolvedTokenInIcon = resolveReceiptTokenIcon(tokenIn, tokenInIcon)
  const resolvedTokenOutIcon = resolveReceiptTokenIcon(tokenOut, tokenOutIcon)

  // Fee display resolution with token name
  const effectiveFeeToken = type === 'swap' ? tokenIn : tokenSymbol
  const feeDisplay = useMemo(() => {
    if (!fee) return null
    const trimmed = String(fee).trim()
    if (!trimmed) return null
    if (/[a-zA-Z%]/.test(trimmed)) {
      return trimmed
    }
    return `${trimmed} ${effectiveFeeToken}`
  }, [fee, effectiveFeeToken])

  // Clean Network Fee display (strips any verbose "(Base: ... + Priority: ...)" breakdown)
  const rawGasFee = useMemo(() => {
    if (!gasFee) return null
    return String(gasFee).replace(/\s*\([^)]*Base:[^)]*\)/i, '').trim()
  }, [gasFee])

  // Button config
  const defaultBtnText =
    actionButtonText ||
    (type === 'send'
      ? 'Send again'
      : type === 'swap'
        ? 'Swap again'
        : type === 'bridge'
          ? 'Bridge again'
          : type === 'deposit'
            ? 'Deposit again'
            : type === 'withdraw'
              ? 'Remove LP again'
              : type === 'claim'
                ? 'Check fees again'
                : 'Call again')

  const ActionIcon =
    type === 'send'
      ? ArrowUpRight
      : type === 'swap'
        ? ArrowRightLeft
        : type === 'bridge'
          ? Globe
          : type === 'deposit'
            ? Coins
            : Sparkles

  // Source fee row: a real receipt-read gas value whenever one exists.
  // Gateway bridges never submit a user source-chain transaction (source gas is always 0.00),
  // so they omit Source Network Fee and show the real Gateway Fee paid from Unified Balance instead.
  const showSourceFeeRow = !isGatewayBridge && (Boolean(networkFee) || (sourceFeeGasless && type === 'bridge'))
  const sourceFeeLabel = type === 'bridge' ? 'Source Network Fee:' : 'Network Fee:'

  // Represent tiny sub-precision amounts as <0.000001 instead of rounding to 0.
  const formatCompactFee = (fee?: string): string | undefined => {
    if (!fee) return fee
    return fee.replace(/(\d+(?:\.\d+)?e-\d+)|(\d+)\.(\d{7,})/gi, (match, sciPart, intPart, decPart) => {
      const val = sciPart ? parseFloat(sciPart) : parseFloat(`${intPart}.${decPart}`)
      if (!Number.isFinite(val)) return match
      if (val > 0 && val < 0.000001) {
        return '<0.000001'
      }
      const rounded = (Math.round(val * 1e6) / 1e6).toFixed(6)
      return rounded.replace(/\.?0+$/, '') || '0'
    })
  }

  // Preserve exact on-chain precision for mainnet swap fees (avoid 5-decimal rounding or <0.00001 masking).
  const preserveExactMainnetSwapFee = type === 'swap' && effectiveNetworkMode === 'mainnet'
  const formatExactSwapFee = (fee?: string): string | undefined => {
    if (!fee) return fee
    return fee.replace(/\d+(?:\.\d+)?e-\d+/gi, (match) => {
      const val = parseFloat(match)
      if (!Number.isFinite(val) || val <= 0) return match
      const [lead, exp] = match.toLowerCase().split('e')
      const exponent = Math.abs(parseInt(exp, 10))
      const [intPart, decPart = ''] = lead.split('.')
      const zeros = Math.max(0, exponent - 1)
      return `0.${'0'.repeat(zeros)}${intPart}${decPart}`.replace(/0+$/, '')
    })
  }

  const displayGasFee = useMemo(
    () => (rawGasFee ? formatCompactFee(rawGasFee) ?? rawGasFee : null),
    [rawGasFee]
  )
  const formattedNetworkFee = useMemo(
    () => (preserveExactMainnetSwapFee ? formatExactSwapFee(networkFee) : formatCompactFee(networkFee)),
    [networkFee, preserveExactMainnetSwapFee]
  )
  const formattedDestinationFee = useMemo(() => formatCompactFee(destinationFee), [destinationFee])
  const formattedGatewayFee = useMemo(() => formatCompactFee(gatewayFee), [gatewayFee])
  const formattedApprovalFee = useMemo(
    () => (preserveExactMainnetSwapFee ? formatExactSwapFee(approvalFee) : formatCompactFee(approvalFee)),
    [approvalFee, preserveExactMainnetSwapFee]
  )

  const sourceNativeSymbol = getNetwork(effectiveSourceChain)?.nativeCurrency?.symbol || 'USDC'
  const sourceFeeValue = formattedNetworkFee ?? `0.00 ${sourceNativeSymbol}`
  const formattedActualGasUsdc = useMemo(() => {
    if (actualGasUsdc == null) return null
    return String(actualGasUsdc).replace(/(\d+)\.(\d{7,})/g, (_m, intPart, decPart) => {
      const rounded = (Math.round(parseFloat(`${intPart}.${decPart}`) * 1e6) / 1e6).toFixed(6)
      return parseFloat(rounded).toString()
    })
  }, [actualGasUsdc])

  const detailRowClass = 'flex items-center justify-between gap-3 py-3 text-xs font-medium text-[var(--v2-ink-muted)]'
  const detailValueClass = 'text-xs font-medium text-[var(--v2-ink)] v2-tabular'

  return (
    <div
      className={`flex flex-col animate-fade-in text-center ${isInline ? 'py-0.5' : 'py-2'}`}
      style={{ fontFamily: 'var(--v2-font-sans)' }}
    >
      <div className={isInline ? 'space-y-3' : 'space-y-4'}>
        {/* Status icon: pending must not use success coloring or checkmark. */}
        <div className="flex justify-center">
          <div className={
            status === 'pending'
              ? `${isInline ? 'w-14 h-14' : 'w-12 h-12'} rounded-full bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/25 flex items-center justify-center text-[var(--v2-accent)]`
              : `${isInline ? 'w-14 h-14' : 'w-12 h-12'} rounded-full bg-[var(--v2-mainnet-soft)] border border-[var(--v2-mainnet)]/25 flex items-center justify-center text-[var(--v2-mainnet-text)]`
          }>
            {status === 'pending' ? (
              <Clock3 className="w-7 h-7 text-[var(--v2-accent)]" />
            ) : (
              <CheckCircle2 className="w-7 h-7 text-[var(--v2-mainnet-text)]" />
            )}
          </div>
        </div>

        {/* Title & Subtitle */}
        <div>
          <h3 className={`${isInline ? 'text-lg sm:text-xl' : 'text-2xl sm:text-3xl'} font-semibold tracking-[-0.02em] text-[var(--v2-ink)]`}>
            {defaultTitle}
          </h3>
          <p className={`${isInline ? 'text-xs sm:text-sm' : 'text-sm sm:text-base'} text-[var(--v2-ink-muted)] mt-1 leading-relaxed`}>{defaultSubtitle}</p>
        </div>

        <div className={isInline ? 'pt-1' : ''}>
        {/* ── CARD 1: PRIMARY ASSET SUMMARY CARD ── */}
        <div className={
          isInline
            ? 'border-t border-[var(--v2-border)] divide-y divide-[var(--v2-border)] text-left'
            : 'bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] rounded-2xl px-5 divide-y divide-[var(--v2-border)] text-left'
        }>
          {poolReceipt ? (
            <div className="space-y-2 text-sm tabular-nums text-[var(--v2-ink)] py-3">
              <div>{poolReceipt.action.protocol} · {poolActionLabels[poolReceipt.action.action]}</div>
              {poolReceipt.rewards?.length ? poolReceipt.rewards.map(reward => (
                <div key={reward.symbol}>Received {reward.amount} {reward.symbol}</div>
              )) : <>
                <div>{poolReceipt.action.direction === 'out' || poolReceipt.action.action === 'close_loan' ? 'Paid' : 'Received'} · Gross {poolReceipt.action.gross} {poolReceipt.symbol}</div>
                <div>Net {poolReceipt.action.net ?? '—'} {poolReceipt.symbol}</div>
                <div>Protocol fee {poolReceipt.action.fee == null ? '—' : `${poolReceipt.action.fee} ${poolReceipt.symbol}`}</div>
                {poolReceipt.action.collateral && <div>
                  {poolReceipt.action.action === 'close_loan' ? 'Returned' : 'Supplied'} collateral{' '}
                  {poolReceipt.action.collateral.amount} {poolReceipt.action.collateral.symbol}
                </div>}
              </>}
              <div className="break-all">Product {poolReceipt.action.productId}</div>
              {poolReceipt.action.loanId && <div className="break-all">Loan {poolReceipt.action.loanId}</div>}
            </div>
          ) : type === 'swap' ? (
            <>
              {/* Swap: You Paid */}
              <div className={`flex items-center justify-between gap-3 ${isInline ? 'py-3' : 'py-3.5'}`}>
                <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
                  You paid
                </div>
                <div className="flex items-center gap-1.5">
                  {resolvedTokenInIcon && (
                    <img
                      src={resolvedTokenInIcon}
                      alt={tokenIn}
                      className={`${isInline ? 'w-5 h-5' : 'w-5 h-5 sm:w-6 sm:h-6'} object-contain rounded-full`}
                    />
                  )}
                  <span className="text-[var(--v2-ink)] font-semibold v2-tabular text-base sm:text-lg tracking-[-0.015em]">
                    {formatSubscriptZero(amountIn)} {tokenIn}
                  </span>
                </div>
              </div>

              {/* Swap: You Received */}
              <div className={`flex items-center justify-between gap-3 ${isInline ? 'py-3' : 'py-3.5'}`}>
                <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
                  {estimatedOutput ? 'Estimated output' : 'You received'}
                </div>
                <div className="flex items-center gap-1.5">
                  {resolvedTokenOutIcon && (
                    <img
                      src={resolvedTokenOutIcon}
                      alt={tokenOut}
                      className={`${isInline ? 'w-5 h-5' : 'w-5 h-5 sm:w-6 sm:h-6'} object-contain rounded-full`}
                    />
                  )}
                  <span className="text-[var(--v2-ink)] font-semibold v2-tabular text-base sm:text-lg tracking-[-0.015em]">
                    {amountOut ? <>{formatSubscriptZero(amountOut)} {tokenOut}</> : 'Amount unavailable'}
                  </span>
                </div>
              </div>
            </>
          ) : type === 'bridge' ? (
            <>
              {/* Bridge: Bridged Amount */}
              <div className={`flex items-center justify-between gap-3 ${isInline ? 'py-3' : 'py-3.5'}`}>
                <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
                  Bridged amount
                </div>
                <div className="flex items-center gap-1.5">
                  {resolvedTokenIcon && (
                    <img
                      src={resolvedTokenIcon}
                      alt={tokenSymbol}
                      className={`${isInline ? 'w-5 h-5' : 'w-5 h-5 sm:w-6 sm:h-6'} object-contain rounded-full`}
                    />
                  )}
                  <span className="text-[var(--v2-ink)] font-semibold v2-tabular text-base sm:text-lg tracking-[-0.015em]">
                    {formatSubscriptZero(amount)} {tokenSymbol}
                  </span>
                </div>
              </div>

              {/* Bridge: Net Received */}
              {netReceived && (
                <div className={`flex items-center justify-between gap-3 ${isInline ? 'py-3' : 'py-3.5'}`}>
                  <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
                    Net received
                  </div>
                  <div className="flex items-center gap-1.5">
                    {resolvedTokenIcon && (
                      <img
                        src={resolvedTokenIcon}
                        alt={tokenSymbol}
                        className={`${isInline ? 'w-5 h-5' : 'w-5 h-5 sm:w-6 sm:h-6'} object-contain rounded-full`}
                      />
                    )}
                    <span className="text-[var(--v2-ink)] font-semibold v2-tabular text-base sm:text-lg tracking-[-0.015em]">
                      {formatSubscriptZero(netReceived)} {tokenSymbol}
                    </span>
                  </div>
                </div>
              )}
            </>
          ) : type === 'deposit' ? (
            <>

              {/* Deposit: Deposited Amount (single focal value, no icon on single-asset deposits) */}
              <div className={`flex items-center justify-between gap-3 ${isInline ? 'py-3' : 'py-3.5'}`}>
                <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
                  {amountB && tokenB ? 'Supplied Assets' : 'Deposited Amount'}
                </div>
                <div className="flex flex-col items-end gap-0.5">
                  <div className="flex items-center gap-1.5">
                    {amountB && tokenB && resolvedTokenIcon && (
                      <img
                        src={resolvedTokenIcon}
                        alt={tokenSymbol}
                        className={`${isInline ? 'w-5 h-5' : 'w-5 h-5 sm:w-6 sm:h-6'} object-contain rounded-full`}
                      />
                    )}
                    <span className="text-[var(--v2-ink)] font-semibold v2-tabular text-lg sm:text-xl tracking-[-0.02em]">
                      {formatSubscriptZero(amount)} {tokenSymbol}
                    </span>
                  </div>
                  {amountB && tokenB && (
                    <div className="flex items-center gap-1.5">
                      {resolveReceiptTokenIcon(tokenB) && (
                        <img
                          src={resolveReceiptTokenIcon(tokenB)}
                          alt={tokenB}
                          className={`${isInline ? 'w-4 h-4' : 'w-5 h-5'} object-contain rounded-full`}
                        />
                      )}
                      <span className="text-[var(--v2-ink-muted)] font-semibold v2-tabular text-sm">
                        + {formatSubscriptZero(amountB)} {tokenB}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Deposit: LP Tokens Minted */}
              {lpMinted && (
                <div className={detailRowClass}>
                  <span>LP Received</span>
                  <span className={detailValueClass}>
                    +{formatSubscriptZero(lpMinted)} {lpTokenSymbol || 'LP'}
                  </span>
                </div>
              )}

              {/* Deposit: Vault / Pool APY */}
              {apy && (
                <div className={detailRowClass}>
                  <span>{poolName ? 'Est. Pool Yield' : 'Yield Vault APY'}</span>
                  <span className={detailValueClass}>{apy}</span>
                </div>
              )}
            </>
          ) : type === 'withdraw' ? (
            <>
              {/* Withdraw / Remove LP: Received Token A + Token B with icons + small USD */}
              <div className={`text-left space-y-1.5 overflow-x-auto ${isInline ? 'py-2.5' : 'py-3'}`}>
                <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
                  You received
                </div>
                <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                  <div className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
                    {resolvedTokenIcon && (
                      <img
                        src={resolvedTokenIcon}
                        alt={tokenSymbol}
                        className={`${isInline ? 'w-4 h-4' : 'w-5 h-5'} object-contain rounded-full shrink-0`}
                      />
                    )}
                    <span className="font-semibold text-base sm:text-lg text-[var(--v2-ink)] v2-tabular tracking-[-0.015em]">
                      {formatSubscriptZero(amount)} {tokenSymbol}
                    </span>
                  </div>
                  {amountB && tokenB && (
                    <>
                      <span
                        aria-hidden="true"
                        className="w-4 h-4 rounded-full bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] flex items-center justify-center text-[10px] font-bold text-[var(--v2-accent)] shrink-0 select-none"
                      >
                        +
                      </span>
                      <div className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
                        {resolveReceiptTokenIcon(tokenB) && (
                          <img
                            src={resolveReceiptTokenIcon(tokenB)}
                            alt={tokenB}
                            className={`${isInline ? 'w-4 h-4' : 'w-5 h-5'} object-contain rounded-full shrink-0`}
                          />
                        )}
                        <span className="font-semibold text-base sm:text-lg text-[var(--v2-ink)] v2-tabular tracking-[-0.015em]">
                          {formatSubscriptZero(amountB)} {tokenB}
                        </span>
                      </div>
                    </>
                  )}
                </div>
                {withdrawnUsd != null && Number.isFinite(withdrawnUsd) && withdrawnUsd > 0 && (
                  <div className="text-[11px] font-mono text-[var(--v2-ink-muted)] v2-tabular">
                    ≈ ${withdrawnUsd.toFixed(2)} USD
                  </div>
                )}
              </div>

              {lpBurned && (
                <div className={detailRowClass}>
                  <span>{lpTokenSymbol === 'af-USDC' ? 'Shares Redeemed' : 'LP Burned'}</span>
                  <span className={detailValueClass}>
                    {formatSubscriptZero(lpBurned)} {lpTokenSymbol || 'LP'}
                  </span>
                </div>
              )}
            </>
          ) : type === 'claim' ? (
            (() => {
              const decimalsForSymbol = (sym: string): number => {
                const upper = sym.toUpperCase()
                if (upper === 'CIRBTC') return 8
                if (upper === 'WETH' || upper === 'ETH') return 18
                return 6
              }
              const trimDecimal = (units: bigint, decimals: number): string => {
                const raw = formatUnits(units, decimals)
                const [whole, frac = ''] = raw.split('.')
                const maxFrac = decimals >= 18 ? 8 : Math.min(decimals, 6)
                const trimmed = frac.slice(0, maxFrac).replace(/0+$/, '')
                return trimmed ? `${whole}.${trimmed}` : whole
              }

              const totals = new Map<string, { raw: bigint; decimals: number }>()
              for (const poolItem of claimedPools || []) {
                const segments = String(poolItem.summary || '').split('+')
                for (const seg of segments) {
                  const m = seg.trim().match(/^(\d+(?:\.\d+)?)\s+([A-Za-z0-9-]+)$/)
                  if (!m) continue
                  const [, numStr, symbol] = m
                  const dec = decimalsForSymbol(symbol)
                  try {
                    const raw = parseUnits(numStr, dec)
                    if (raw <= 0n) continue
                    const existing = totals.get(symbol)
                    if (existing) existing.raw += raw
                    else totals.set(symbol, { raw, decimals: dec })
                  } catch {
                    // Ignore unparseable segment
                  }
                }
              }

              const harvestedCoins = Array.from(totals.entries()).map(([symbol, entry]) => ({
                symbol,
                decimal: trimDecimal(entry.raw, entry.decimals),
              }))

              const hasExtraFooter = (txCount != null && txCount > 1) || Boolean(failedPools && failedPools.length > 0)

              return (
                <>
                  {/* Claim Fees: Total Harvested with inline coin icons + small USD subtitle */}
                  <div className={`text-left space-y-1.5 overflow-x-auto ${isInline ? 'py-2.5' : 'py-3'}`}>
                    <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
                      Total harvested
                    </div>
                    {harvestedCoins.length > 0 ? (
                      <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                        {harvestedCoins.map((coin, idx) => {
                          const coinIcon = resolveReceiptTokenIcon(coin.symbol)
                          return (
                            <div key={coin.symbol} className="flex items-center gap-2 shrink-0">
                              {idx > 0 && (
                                <span
                                  aria-hidden="true"
                                  className="w-4 h-4 rounded-full bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] flex items-center justify-center text-[10px] font-bold text-[var(--v2-accent)] shrink-0 select-none"
                                >
                                  +
                                </span>
                              )}
                              <div className="flex items-center gap-1.5 whitespace-nowrap">
                                {coinIcon && (
                                  <img
                                    src={coinIcon}
                                    alt={coin.symbol}
                                    className={`${isInline ? 'w-4 h-4' : 'w-5 h-5'} object-contain rounded-full shrink-0`}
                                  />
                                )}
                                <span className="font-semibold text-base sm:text-lg text-[var(--v2-ink)] v2-tabular tracking-[-0.015em]">
                                  {formatSubscriptZero(coin.decimal)} {coin.symbol}
                                </span>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <span className="font-semibold text-base sm:text-lg text-[var(--v2-ink)] v2-tabular tracking-[-0.015em]">
                        ${amount ? String(amount) : '0.0000'} USD
                      </span>
                    )}
                    <div className="text-[11px] font-mono text-[var(--v2-ink-muted)] v2-tabular">
                      ≈ ${amount ? String(amount) : '0.0000'} USD
                    </div>
                  </div>

                  {txCount != null && txCount > 1 && (
                    <div className={detailRowClass}>
                      <span>Transactions</span>
                      <span className={detailValueClass}>{txCount} confirmed</span>
                    </div>
                  )}

                  {failedPools && failedPools.length > 0 && (
                    <div className="text-xs text-[var(--v2-testnet)] py-2">
                      Skipped/Failed: {failedPools.join(', ')}
                    </div>
                  )}
                </>
              )
            })()
          ) : type === 'ai_service' ? (
            <>
              {/* AI Service: Amount Paid */}
              <div className={`flex items-center justify-between gap-3 ${isInline ? 'py-2.5' : 'py-3'}`}>
                <div className="text-xs font-medium text-[var(--v2-ink-muted)]">Amount paid</div>
                <div className="flex items-center gap-1.5">
                  {resolvedTokenIcon && (
                    <img
                      src={resolvedTokenIcon}
                      alt={tokenSymbol}
                      className={`${isInline ? 'w-5 h-5' : 'w-5 h-5 sm:w-6 sm:h-6'} object-contain rounded-full`}
                    />
                  )}
                  <span className="font-semibold text-base sm:text-lg text-[var(--v2-ink)] v2-tabular tracking-[-0.015em]">
                    {formatSubscriptZero(amount)} {tokenSymbol}
                  </span>
                </div>
              </div>

              {/* AI Service: Executed service summary */}
              {serviceSummary && (
                <div className={detailRowClass}>
                  <span>Service</span>
                  <span
                    className={`${detailValueClass} truncate max-w-[220px] text-right`}
                    title={serviceSummary}
                  >
                    {serviceSummary}
                  </span>
                </div>
              )}
            </>

          ) : (
            <>
              {/* Send: Sent Amount */}
              <div className={`flex items-center justify-between gap-3 ${isInline ? 'py-3' : 'py-3.5'}`}>
                <div className="text-xs font-medium text-[var(--v2-ink-muted)]">
                  Sent Amount
                </div>
                <div className="flex items-center gap-1.5">
                  {resolvedTokenIcon && (
                    <img
                      src={resolvedTokenIcon}
                      alt={tokenSymbol}
                      className={`${isInline ? 'w-5 h-5' : 'w-5 h-5 sm:w-6 sm:h-6'} object-contain rounded-full`}
                    />
                  )}
                  <span className="text-[var(--v2-ink)] font-semibold v2-tabular text-lg sm:text-xl tracking-[-0.02em]">
                    {formatSubscriptZero(amount)} {tokenSymbol}
                  </span>
                </div>
              </div>

              {/* Send: Recipient (shown only when sending to an external wallet) */}
              {isExternalRecipient && recipient && (
                <div className={detailRowClass}>
                  <span>Recipient</span>
                  <div className="flex items-center gap-1.5 font-mono">
                    <span className={detailValueClass}>
                      {recipient.length > 16
                        ? `${recipient.slice(0, 8)}...${recipient.slice(-6)}`
                        : recipient}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyRecipient}
                      aria-label={copiedRecipient ? 'Recipient address copied' : 'Copy recipient address'}
                      className="inline-flex items-center justify-center min-w-8 min-h-8 rounded-lg text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer v2-focus-ring"
                    >
                      {copiedRecipient ? (
                        <Check className={`${isInline ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-[var(--v2-mainnet-text)]`} />
                      ) : (
                        <Copy className={`${isInline ? 'w-3.5 h-3.5' : 'w-4 h-4'}`} />
                      )}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* ── CARD 2: TRANSACTION METADATA & DETAILS ── */}
        <div className={
          isInline
            ? 'border-t border-[var(--v2-border)] divide-y divide-[var(--v2-border)] text-left'
            : 'mt-3 bg-[var(--v2-surface-subtle)]/65 border border-[var(--v2-border)] rounded-2xl px-4 divide-y divide-[var(--v2-border)] text-left'
        }>
          {/* Network / Route */}
          <div className={detailRowClass}>
            <span>{isMultiChain ? 'Route:' : 'Network:'}</span>
            {isMultiChain && toChainDisplayName ? (
              <div className={`flex items-center gap-1.5 ${detailValueClass}`}>
                <div className={`${isInline ? 'w-3.5 h-3.5' : 'w-4 h-4'} rounded-full overflow-hidden flex items-center justify-center shrink-0`}>
                  <ChainIcon
                    chainKeyOrIconId={effectiveSourceChain || fromChainIcon}
                    name={fromChainDisplayName}
                    size={isInline ? 14 : 16}
                    className="rounded-full"
                  />
                </div>
                <span>{fromChainDisplayName}</span>
                <span className={`text-[var(--v2-accent)] font-bold ${isInline ? 'text-[10px]' : ''}`}>→</span>
                <div className={`${isInline ? 'w-3.5 h-3.5' : 'w-4 h-4'} rounded-full overflow-hidden flex items-center justify-center shrink-0`}>
                  <ChainIcon
                    chainKeyOrIconId={effectiveDestChain || toChainIcon || 'ethereum'}
                    name={toChainDisplayName}
                    size={isInline ? 14 : 16}
                    className="rounded-full"
                  />
                </div>
                <span>{toChainDisplayName}</span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5">
                <div className={`${isInline ? 'w-3.5 h-3.5' : 'w-4 h-4'} rounded-full overflow-hidden flex items-center justify-center shrink-0`}>
                  <ChainIcon
                    chainKeyOrIconId={effectiveSourceChain || fromChainIcon}
                    name={fromChainDisplayName}
                    size={isInline ? 14 : 16}
                    className="rounded-full"
                  />
                </div>
                <span className={detailValueClass}>{fromChainDisplayName}</span>
              </div>
            )}
          </div>

          {/* Recipient in Card 2 (shown only when sending/bridging/swapping to an external wallet) */}
          {type !== 'send' && isExternalRecipient && recipient && (
            <div className={detailRowClass}>
              <span>Recipient:</span>
              <div className={`flex items-center gap-1.5 font-mono ${detailValueClass}`}>
                <span>
                  {recipient.length > 16
                    ? `${recipient.slice(0, 8)}...${recipient.slice(-6)}`
                    : recipient}
                </span>
                <button
                  type="button"
                  onClick={handleCopyRecipient}
                  aria-label={copiedRecipient ? 'Recipient address copied' : 'Copy recipient address'}
                  className="inline-flex items-center justify-center min-w-8 min-h-8 rounded-lg transition-colors cursor-pointer text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:bg-[var(--v2-surface-subtle)] v2-focus-ring"
                >
                  {copiedRecipient ? (
                    <Check className={`${isInline ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-[var(--v2-mainnet-text)]`} />
                  ) : (
                    <Copy className={`${isInline ? 'w-3.5 h-3.5' : 'w-4 h-4'}`} />
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Exchange Rate (Swap) — was declared as a prop but never rendered (fix #8) */}
          {type === 'swap' && rate && (
            <div className={detailRowClass}>
              <span>Exchange Rate:</span>
              <span className={detailValueClass}>{rate}</span>
            </div>
          )}

          {type === 'swap' && swapProvider && (
            <div className={detailRowClass}>
              <span>Route Provider:</span>
              <span className={`inline-flex items-center gap-1.5 ${detailValueClass}`}>
                <RouterIcon name={swapProvider} compact surface={surface} />
                <span>{swapProvider}</span>
              </span>
            </div>
          )}

          {/* Slippage Tolerance (Swap) */}
          {slippage && (
            <div className={detailRowClass}>
              <span>Slippage Tolerance:</span>
              <span className={detailValueClass}>{slippage}</span>
            </div>
          )}

          {/* Protocol Fee (non-bridge receipts only) */}
          {type !== 'bridge' && feeDisplay && (
            <div className={detailRowClass}>
              <span>Protocol Fee:</span>
              <span className={detailValueClass}>
                {(() => {
                  const match = feeDisplay.match(/^(.*?)\s*(\([^)]+%\))$/)
                  if (match) {
                    return (
                      <>
                        <span>{match[1]}</span>{' '}
                        <span>{match[2]}</span>
                      </>
                    )
                  }
                  return feeDisplay
                })()}
              </span>
            </div>
          )}

          {/* Fallback displayGasFee if showSourceFeeRow is not active */}
          {!showSourceFeeRow && displayGasFee && (
            <div className={detailRowClass}>
              <span>Network Fee:</span>
              <span className={detailValueClass}>
                {displayGasFee}
              </span>
            </div>
          )}

          {/* Priority Tier (Swap) — the speed tier the user paid for. */}
          {speedTier && (
            <div className={detailRowClass}>
              <span>Priority Tier:</span>
              <span className={`${detailValueClass} capitalize`}>{speedTier}</span>
            </div>
          )}

          {/* Platform fee, its own stacked row, matching every other receipt.*/}
          {platformFee && !isGatewayBridge && (
            <div className={detailRowClass}>
              <span>Platform Fee:</span>
              <span className={detailValueClass}>{platformFee}</span>
            </div>
          )}

          {/* Actual on-chain network fee (Copilot receipts) */}
          {actualGasUsdc != null && (
            <div className={detailRowClass}>
              <span>Network Fee:</span>
              <span className={detailValueClass}>{formattedActualGasUsdc} USDC</span>
            </div>
          )}

          {/* Network fee, exact fee for receipt-verified sends; bridge receipts
              carry the real gas paid on the source transaction, never an estimate. */}
          {showSourceFeeRow ? (
            <div className={detailRowClass}>
              <span>{sourceFeeLabel}</span>
              <span className={detailValueClass}>
                {sourceFeeValue}
              </span>
            </div>
          ) : feeSponsored ? (
            <div className={detailRowClass}>
              <span>Network Fee:</span>
              <span className="text-[var(--v2-mainnet-text)] font-medium text-xs">Sponsored</span>
            </div>
          ) : null}

          {/* Gateway Fee: Circle's burn/routing fee paid from the user's unified Gateway balance
              (never deducted from Net Received). Replaces the always-zero Source Network Fee on Gateway bridges. */}
          {isGatewayBridge && formattedGatewayFee && (
            <div className={detailRowClass}>
              <span>Gateway Fee:</span>
              <span className={detailValueClass}>
                {formattedGatewayFee}
              </span>
            </div>
          )}

          {/* Destination-chain fee, the real gas charged for the destination
              mint, in the destination chain's native token, resolved from the
              mined mint receipt exactly like the source Network Fee. Shown only
              once the mint is verified; never an estimate. */}
          {destinationFee && (
            <div className={detailRowClass}>
              <span>Destination Network Fee:</span>
              <span className={detailValueClass}>
                {formattedDestinationFee}
              </span>
            </div>
          )}

          {/* Real network fee paid by the separate ERC-20 approval transaction */}
          {approvalFee && (
            <div className={detailRowClass}>
              <span>Approval Fee:</span>
              <span className={detailValueClass}>
                {formattedApprovalFee}
              </span>
            </div>
          )}

          {/* Memo (Send) */}
          {memoText && (
            <div className={detailRowClass}>
              <span>Memo:</span>
              <span className={`${detailValueClass} truncate max-w-[220px]`}>
                {memoText}
              </span>
            </div>
          )}

          {/* Gateway Bridge: Off-chain Source Burn + Destination Mint Transaction */}
          {isGatewayBridge ? (
            <>
              <div className={detailRowClass}>
                <span>Source Burn:</span>
                <span className={detailValueClass}>
                  Off-chain (Circle Gateway)
                </span>
              </div>
              <div className={detailRowClass}>
                <span>Destination Mint Tx:</span>
                {primaryTxHash && primaryTxHash.startsWith('0x') ? (
                  <div className="flex items-center gap-1.5">
                    <a
                      href={
                        effectiveDestExplorerUrl !== '#'
                          ? effectiveDestExplorerUrl
                          : getExplorerTxUrl(
                              effectiveDestChain || (effectiveNetworkMode === 'mainnet' ? 'Base' : 'Base_Sepolia'),
                              primaryTxHash,
                              effectiveNetworkMode
                            )
                      }
                      target="_blank"
                      rel="noreferrer"
                      className="group flex items-center gap-1 text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] transition-colors cursor-pointer v2-focus-ring rounded-sm"
                    >
                      <span className="text-xs font-medium v2-tabular">
                        {destExplorerName}
                      </span>
                      <ArrowUpRightFromSquare className="w-3.5 h-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                    </a>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[var(--v2-accent)] bg-[var(--v2-accent-soft)] px-2 py-0.5 rounded-full border border-[var(--v2-accent)]/25">
                      <Loader2 className={`${isInline ? 'w-3 h-3' : 'w-3.5 h-3.5'} animate-spin text-[var(--v2-accent)]`} />
                      Pending...
                    </span>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              {/* Primary Transaction Hash Link (Source / Single Chain) */}
              {primaryTxHash && primaryTxHash.startsWith('0x') ? (
                <div className={detailRowClass}>
                  <span>{isMultiChain ? (type === 'bridge' ? 'Source Burn Tx:' : 'Source Transaction:') : 'Transaction:'}</span>
                  <div className="flex items-center gap-1.5">
                    <a
                      href={effectiveSourceExplorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="group flex items-center gap-1 text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] transition-colors cursor-pointer v2-focus-ring rounded-sm"
                    >
                      <span className="text-xs font-medium v2-tabular">
                        {sourceExplorerName}
                      </span>
                      <ArrowUpRightFromSquare className="w-3.5 h-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                    </a>
                  </div>
                </div>
              ) : type === 'bridge' ? (
                <div className={detailRowClass}>
                  <span>Source Burn Tx:</span>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[var(--v2-accent)] bg-[var(--v2-accent-soft)] px-2 py-0.5 rounded-full border border-[var(--v2-accent)]/25">
                      <Loader2 className={`${isInline ? 'w-3 h-3' : 'w-3.5 h-3.5'} animate-spin text-[var(--v2-accent)]`} />
                      Pending...
                    </span>
                  </div>
                </div>
              ) : null}

              {/* Secondary / Destination Transaction Hash Link */}
              {isMultiChain && destExplorerName && (
                <div className={detailRowClass}>
                  <span>{type === 'bridge' ? 'Destination Mint Tx:' : 'Destination Transaction:'}</span>
                  {secondaryTxHash && secondaryTxHash.startsWith('0x') ? (
                    <div className="flex items-center gap-1.5">
                      <a
                        href={effectiveDestExplorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="group flex items-center gap-1 text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] transition-colors cursor-pointer v2-focus-ring rounded-sm"
                      >
                        <span className="text-xs font-medium v2-tabular">
                          {destExplorerName}
                        </span>
                        <ArrowUpRightFromSquare className="w-3.5 h-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                      </a>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[var(--v2-accent)] bg-[var(--v2-accent-soft)] px-2 py-0.5 rounded-full border border-[var(--v2-accent)]/25">
                        <Loader2 className={`${isInline ? 'w-3 h-3' : 'w-3.5 h-3.5'} animate-spin text-[var(--v2-accent)]`} />
                        Pending...
                      </span>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
        </div>
      </div>

      {/* ── CARD FOOTER: ACTION BUTTONS ── */}
      {(status === 'pending' || Boolean(onActionAgain) || (!isInline && Boolean(onClose))) && (
        <div className={isInline ? 'mt-3 space-y-1.5' : 'mt-5 pt-1 space-y-2'}>
          {status === 'pending' ? (
            <div className={`w-full ${isInline ? 'py-3 px-4' : 'py-3.5 px-5'} rounded-full text-xs font-semibold text-[var(--v2-accent)] bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/25 flex items-center justify-center gap-2`}>
              <Loader2 className={`${isInline ? 'w-3.5 h-3.5' : 'w-4 h-4'} animate-spin`} />
              <span>{pendingStatusText || 'Awaiting Destination Confirmation'}</span>
            </div>
          ) : onActionAgain ? (
            <button
              type="button"
              onClick={onActionAgain}
              className={`meridian-cta-btn w-full ${isInline ? 'py-3 px-5' : 'py-3.5 px-6'} rounded-full bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white text-sm font-semibold shadow-[0_12px_28px_-10px_rgba(11,83,191,0.48)] transition-[transform,background-color,box-shadow] duration-150 active:scale-[0.97] flex items-center justify-center gap-2 cursor-pointer v2-focus-ring`}
            >
              <ActionIcon className="w-4 h-4" />
              <span>{defaultBtnText}</span>
            </button>
          ) : null}

          {!isInline && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="w-full text-center text-xs font-medium text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] py-1.5 transition-colors cursor-pointer v2-focus-ring rounded-full"
            >
              Close
            </button>
          )}
        </div>
      )}
    </div>
  )
}
