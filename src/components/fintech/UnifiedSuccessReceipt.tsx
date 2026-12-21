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

export type ReceiptOperationType = 'send' | 'swap' | 'bridge' | 'deposit' | 'withdraw' | 'claim' | 'ai_service' | 'faucet'
export type ReceiptVisualStatus = 'success' | 'pending'

export interface UnifiedSuccessReceiptProps {
  type: ReceiptOperationType

  // Header & Controls
  title?: string
  subtitle?: string
  status?: ReceiptVisualStatus
  pendingStatusText?: string
  onActionAgain?: () => void
  actionButtonText?: string
  onClose?: () => void
  isInline?: boolean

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
  status = 'success',
  pendingStatusText,
  onActionAgain,
  actionButtonText,
  onClose,
  isInline = false,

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
      ? 'SEND AGAIN'
      : type === 'swap'
        ? 'SWAP AGAIN'
        : type === 'bridge'
          ? 'BRIDGE AGAIN'
          : type === 'deposit'
            ? 'DEPOSIT AGAIN'
            : type === 'withdraw'
              ? 'REMOVE LP AGAIN'
              : type === 'claim'
                ? 'CHECK FEES AGAIN'
                : 'CALL AGAIN')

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

  return (
    <div
      className={`flex flex-col animate-fade-in text-center ${isInline ? 'py-0.5' : 'py-2'}`}
      style={{ fontFamily: 'var(--font-app)' }}
    >
      <div className={isInline ? 'space-y-3' : 'space-y-4'}>
        {/* Status icon: pending must not use success coloring or checkmark. */}
        <div className="flex justify-center">
          <div className={status === 'pending'
            ? `${isInline ? 'w-20 h-20 shadow-[0_0_12px_rgba(99,102,241,0.25)]' : 'w-7 h-7 shadow-[0_0_24px_rgba(99,102,241,0.25)]'} rounded-full bg-indigo-500/15 border border-indigo-500/35 flex items-center justify-center text-indigo-300`
            : `${isInline ? 'w-20 h-20 shadow-[0_0_12px_rgba(16,185,129,0.25)]' : 'w-7 h-7 shadow-[0_0_24px_rgba(16,185,129,0.25)]'} rounded-full bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-300`}>
            {status === 'pending' ? (
              <Clock3 className={`${isInline ? 'w-18 h-18' : 'w-7 h-7'} text-indigo-400`} />
            ) : (
              <CheckCircle2 className={`${isInline ? 'w-18 h-18' : 'w-7 h-7'} text-emerald-300 animate-pulse`} />
            )}
          </div>
        </div>

        {/* Title & Subtitle */}
        <div>
          <h3 className={`${isInline ? 'text-md sm:text-md font-bold' : 'text-2xl sm:text-3xl font-bold'} text-white tracking-wide`}>
            {defaultTitle}
          </h3>
          <p className={`${isInline ? 'text-[10px] text-slate-400 mt-0.5' : 'text-sm sm:text-base text-slate-300/85 mt-1.5'} leading-snug`}>{defaultSubtitle}</p>
        </div>

        {/* ── CARD 1: PRIMARY ASSET SUMMARY CARD ── */}
        <div className={`${isInline ? 'bg-slate-900/90 border border-slate-800/80 rounded-xl p-2.5 sm:p-3 space-y-2' : 'bg-[#121626]/90 border border-white/[0.08] rounded-2xl p-4 space-y-3'} text-left shadow-inner`}>
          {type === 'swap' ? (
            <>
              {/* Swap: You Paid */}
              <div className={`flex items-center justify-between ${isInline ? 'pb-2 border-b border-slate-800/80' : 'pb-3 border-b border-white/[0.06]'}`}>
                <div className={isInline ? 'text-[10px] text-slate-400 uppercase font-semibold' : 'text-xs sm:text-sm text-slate-400'}>You Paid</div>
                <div className="flex items-center gap-1.5">
                  {resolvedTokenInIcon && (
                    <img
                      src={resolvedTokenInIcon}
                      alt={tokenIn}
                      className={`${isInline ? 'w-5 h-5' : 'w-5 h-5 sm:w-6 sm:h-6'} object-contain rounded-full`}
                    />
                  )}
                  <span className={`font-bold ${isInline ? 'text-xs sm:text-sm' : 'text-base sm:text-lg'} text-white tabular-nums`} >
                    {formatSubscriptZero(amountIn)} {tokenIn}
                  </span>
                </div>
              </div>

              {/* Swap: You Received */}
              <div className="flex items-center justify-between">
                <div className={isInline ? 'text-[10px] text-slate-400 uppercase font-semibold' : 'text-xs sm:text-sm text-slate-400'}>{estimatedOutput ? 'Estimated output' : 'You Received'}</div>
                <div className="flex items-center gap-1.5">
                  {resolvedTokenOutIcon && (
                    <img
                      src={resolvedTokenOutIcon}
                      alt={tokenOut}
                      className={`${isInline ? 'w-5 h-5' : 'w-5 h-5 sm:w-6 sm:h-6'} object-contain rounded-full`}
                    />
                  )}
                  <span className={`font-bold ${isInline ? 'text-xs sm:text-sm' : 'text-base sm:text-lg'} text-white tabular-nums`}>
                    {amountOut ? <>{formatSubscriptZero(amountOut)} {tokenOut}</> : 'Amount unavailable'}
                  </span>
                </div>
              </div>
            </>
          ) : type === 'bridge' ? (
            <>
              {/* Bridge: Bridged Amount */}
              <div className={`flex items-center justify-between ${netReceived ? (isInline ? 'pb-2 border-b border-slate-800/80' : 'pb-3 border-b border-white/[0.06]') : ''}`}>
                <div className={isInline ? 'text-[10px] text-slate-400 uppercase font-semibold' : 'text-xs sm:text-sm text-slate-400'}>Bridged Amount</div>
                <div className="flex items-center gap-1.5">
                  {resolvedTokenIcon && (
                    <img
                      src={resolvedTokenIcon}
                      alt={tokenSymbol}
                      className={`${isInline ? 'w-5 h-5' : 'w-5 h-5 sm:w-6 sm:h-6'} object-contain rounded-full`}
                    />
                  )}
                  <span className={`font-bold ${isInline ? 'text-xs sm:text-sm' : 'text-base sm:text-lg'} text-white tabular-nums`}>
                    {formatSubscriptZero(amount)} {tokenSymbol}
                  </span>
                </div>
              </div>

              {/* Bridge: Net Received */}
              {netReceived && (
                <div className="flex items-center justify-between">
                  <div className={isInline ? 'text-[10px] text-slate-400 uppercase font-semibold' : 'text-xs sm:text-sm text-slate-400'}>Net Received</div>
                  <div className="flex items-center gap-1.5">
                    {resolvedTokenIcon && (
                      <img
                        src={resolvedTokenIcon}
                        alt={tokenSymbol}
                        className={`${isInline ? 'w-5 h-5' : 'w-5 h-5 sm:w-6 sm:h-6'} object-contain rounded-full`}
                      />
                    )}
                    <span className={`font-bold ${isInline ? 'text-xs sm:text-sm' : 'text-base sm:text-lg'} text-white tabular-nums`}>
                      {formatSubscriptZero(netReceived)} {tokenSymbol}
                    </span>
                  </div>
                </div>
              )}
            </>
          ) : type === 'deposit' ? (
            <>

              {/* Deposit: Deposited Amount */}
              <div className={`flex items-center justify-between ${apy || lpMinted || amountB ? (isInline ? 'pb-2 border-b border-slate-800/80' : 'pb-3 border-b border-white/[0.06]') : ''}`}>
                <div className={isInline ? 'text-[10px] text-slate-400 uppercase font-semibold' : 'text-xs sm:text-sm text-slate-400'}>
                  {amountB && tokenB ? 'Supplied Assets' : 'Deposited Amount'}
                </div>
                <div className="flex flex-col items-end gap-0.5">
                  <div className="flex items-center gap-1.5">
                    {resolvedTokenIcon && (
                      <img
                        src={resolvedTokenIcon}
                        alt={tokenSymbol}
                        className={`${isInline ? 'w-5 h-5' : 'w-5 h-5 sm:w-6 sm:h-6'} object-contain rounded-full`}
                      />
                    )}
                    <span className={`font-bold ${isInline ? 'text-xs sm:text-sm' : 'text-base sm:text-lg'} text-white tabular-nums`}>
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
                      <span className={`font-bold ${isInline ? 'text-xs sm:text-sm' : 'text-sm sm:text-base'} text-slate-200 tabular-nums`}>
                        + {formatSubscriptZero(amountB)} {tokenB}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Deposit: LP Tokens Minted */}
              {lpMinted && (
                <div className={`flex items-center justify-between ${apy || poolSharePct != null ? (isInline ? 'pb-2 border-b border-slate-800/80' : 'pb-3 border-b border-white/[0.06]') : ''}`}>
                  <div className={isInline ? 'text-[10px] text-slate-400 uppercase font-semibold' : 'text-xs sm:text-sm text-slate-400'}>LP Received</div>
                  <span className={`font-bold ${isInline ? 'text-xs' : 'text-xs sm:text-sm'} text-white tabular-nums`}>
                    +{formatSubscriptZero(lpMinted)} {lpTokenSymbol || 'LP'}
                  </span>
                </div>
              )}

              {/* Deposit: Vault / Pool APY */}
              {apy && (
                <div className="flex items-center justify-between">
                  <div className={isInline ? 'text-[10px] text-slate-400 uppercase font-semibold' : 'text-xs sm:text-sm text-slate-400'}>
                    {poolName ? 'Est. Pool Yield' : 'Yield Vault APY'}
                  </div>
                  <span className={`font-bold ${isInline ? 'text-xs' : 'text-xs sm:text-sm'} text-white tabular-nums`}>{apy}</span>
                </div>
              )}
            </>
          ) : type === 'withdraw' ? (
            <>
              {/* Withdraw / Remove LP: Received Token A + Token B with icons + small USD */}
              <div className={`text-left space-y-1.5 overflow-x-auto ${lpBurned ? (isInline ? 'pb-2 border-b border-slate-800/80' : 'pb-3 border-b border-white/[0.06]') : ''}`}>
                <div className={isInline ? 'text-[10px] text-slate-400 uppercase font-semibold' : 'text-xs sm:text-sm text-slate-400'}>
                  You Received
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
                    <span className={`font-bold ${isInline ? 'text-xs sm:text-sm' : 'text-base sm:text-lg'} text-white tabular-nums`}>
                      {formatSubscriptZero(amount)} {tokenSymbol}
                    </span>
                  </div>
                  {amountB && tokenB && (
                    <>
                      <span
                        aria-hidden="true"
                        className="w-4 h-4 rounded-full bg-slate-800/90 border border-slate-700/70 flex items-center justify-center text-[10px] font-bold text-indigo-300 shrink-0 select-none"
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
                        <span className={`font-bold ${isInline ? 'text-xs sm:text-sm' : 'text-base sm:text-lg'} text-white tabular-nums`}>
                          {formatSubscriptZero(amountB)} {tokenB}
                        </span>
                      </div>
                    </>
                  )}
                </div>
                {withdrawnUsd != null && Number.isFinite(withdrawnUsd) && withdrawnUsd > 0 && (
                  <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                    ≈ ${withdrawnUsd.toFixed(2)} USD
                  </div>
                )}
              </div>

              {lpBurned && (
                <div className="flex items-center justify-between text-xs pt-0.5">
                  <span className="text-slate-400">LP Burned</span>
                  <span className="font-bold text-slate-200 tabular-nums">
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
                  <div className={`text-left space-y-1.5 overflow-x-auto ${hasExtraFooter ? (isInline ? 'pb-2 border-b border-slate-800/80' : 'pb-3 border-b border-white/[0.06]') : ''}`}>
                    <div className={isInline ? 'text-[10px] text-slate-400 uppercase font-semibold' : 'text-xs sm:text-sm text-slate-400'}>
                      Total Harvested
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
                                  className="w-4 h-4 rounded-full bg-slate-800/90 border border-slate-700/70 flex items-center justify-center text-[10px] font-bold text-indigo-300 shrink-0 select-none"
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
                                <span className={`font-bold ${isInline ? 'text-xs sm:text-sm' : 'text-base sm:text-lg'} text-white tabular-nums`}>
                                  {formatSubscriptZero(coin.decimal)} {coin.symbol}
                                </span>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <span className={`font-bold ${isInline ? 'text-xs sm:text-sm' : 'text-base sm:text-lg'} text-white tabular-nums`}>
                        ${amount ? String(amount) : '0.0000'} USD
                      </span>
                    )}
                    <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                      ≈ ${amount ? String(amount) : '0.0000'} USD
                    </div>
                  </div>

                  {txCount != null && txCount > 1 && (
                    <div className="flex items-center justify-between text-[11px] pt-0.5">
                      <span className="text-slate-400">Transactions</span>
                      <span className="font-mono text-slate-200 tabular-nums">{txCount} confirmed</span>
                    </div>
                  )}

                  {failedPools && failedPools.length > 0 && (
                    <div className="text-[10px] text-amber-300 pt-1 border-t border-slate-800/60">
                      Skipped/Failed: {failedPools.join(', ')}
                    </div>
                  )}
                </>
              )
            })()
          ) : type === 'ai_service' ? (
            <>
              {/* AI Service: Amount Paid */}
              <div className={`flex items-center justify-between ${serviceSummary ? (isInline ? 'pb-2 border-b border-slate-800/80' : 'pb-3 border-b border-white/[0.06]') : ''}`}>
                <div className={isInline ? 'text-[10px] text-slate-400 uppercase font-semibold' : 'text-xs sm:text-sm text-slate-400'}>Amount Paid</div>
                <div className="flex items-center gap-1.5">
                  {resolvedTokenIcon && (
                    <img
                      src={resolvedTokenIcon}
                      alt={tokenSymbol}
                      className={`${isInline ? 'w-5 h-5' : 'w-5 h-5 sm:w-6 sm:h-6'} object-contain rounded-full`}
                    />
                  )}
                  <span className={`font-bold ${isInline ? 'text-xs sm:text-sm' : 'text-base sm:text-lg'} text-white tabular-nums`}>
                    {formatSubscriptZero(amount)} {tokenSymbol}
                  </span>
                </div>
              </div>

              {/* AI Service: Executed service summary */}
              {serviceSummary && (
                <div className="flex items-center justify-between">
                  <div className={isInline ? 'text-[10px] text-slate-400 uppercase font-semibold' : 'text-xs sm:text-sm text-slate-400'}>Service</div>
                  <span
                    className={`${isInline ? 'text-[11px]' : 'text-xs sm:text-sm'} font-medium text-indigo-300 truncate max-w-[220px] text-right`}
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
              <div className={`flex items-center justify-between ${isExternalRecipient ? (isInline ? 'pb-2 border-b border-slate-800/80' : 'pb-3 border-b border-white/[0.06]') : ''}`}>
                <div className={isInline ? 'text-[10px] text-slate-400 uppercase font-semibold' : 'text-xs sm:text-sm text-slate-400'}>Sent Amount</div>
                <div className="flex items-center gap-1.5">
                  {resolvedTokenIcon && (
                    <img
                      src={resolvedTokenIcon}
                      alt={tokenSymbol}
                      className={`${isInline ? 'w-5 h-5' : 'w-5 h-5 sm:w-6 sm:h-6'} object-contain rounded-full`}
                    />
                  )}
                  <span className={`font-bold ${isInline ? 'text-xs sm:text-sm' : 'text-base sm:text-lg'} text-white tabular-nums`}>
                    {formatSubscriptZero(amount)} {tokenSymbol}
                  </span>
                </div>
              </div>

              {/* Send: Recipient (shown only when sending to an external wallet) */}
              {isExternalRecipient && recipient && (
                <div className="flex items-center justify-between">
                  <div className={isInline ? 'text-[10px] text-slate-400 uppercase font-semibold' : 'text-xs sm:text-sm text-slate-400'}>Recipient</div>
                  <div className="flex items-center gap-1.5">
                    <span className={`font-mono ${isInline ? 'text-[11px] font-semibold' : 'text-xs sm:text-sm'} text-slate-200`}>
                      {recipient.length > 16
                        ? `${recipient.slice(0, 8)}...${recipient.slice(-6)}`
                        : recipient}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyRecipient}
                      className="text-slate-400 hover:text-white transition-colors cursor-pointer"
                    >
                      {copiedRecipient ? (
                        <Check className={`${isInline ? 'w-3 h-3' : 'w-3.5 h-3.5'} text-emerald-400`} />
                      ) : (
                        <Copy className={`${isInline ? 'w-3 h-3' : 'w-3.5 h-3.5'}`} />
                      )}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* ── CARD 2: TRANSACTION METADATA & DETAILS ── */}
        <div className={`${isInline ? 'bg-slate-900/50 border border-slate-800/60 rounded-xl p-2.5 space-y-1.5 text-xs text-left' : 'bg-[#101323]/60 border border-white/[0.05] rounded-xl p-3 space-y-2.5 text-xs text-left'}`}>
          {/* Network / Route */}
          <div className={`flex items-center justify-between ${isInline ? 'text-slate-400 text-[11px] font-medium' : 'text-slate-400 text-xs sm:text-[13px]'}`}>
            <span>{isMultiChain ? 'Route:' : 'Network:'}</span>
            {isMultiChain && toChainDisplayName ? (
              <div className={`flex items-center gap-1.5 ${isInline ? 'text-[11px]' : 'text-xs sm:text-[13px]'} text-slate-200 font-medium`}>
                <div className={`${isInline ? 'w-3.5 h-3.5' : 'w-4 h-4'} rounded-full overflow-hidden flex items-center justify-center shrink-0`}>
                  <ChainIcon
                    chainKeyOrIconId={effectiveSourceChain || fromChainIcon}
                    name={fromChainDisplayName}
                    size={isInline ? 14 : 16}
                    className="rounded-full"
                  />
                </div>
                <span>{fromChainDisplayName}</span>
                <span className={`text-indigo-400 font-bold ${isInline ? 'text-[10px]' : ''}`}>→</span>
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
                <span className={`text-slate-200 font-medium ${isInline ? 'text-[11px]' : 'text-xs sm:text-[13px]'}`}>{fromChainDisplayName}</span>
              </div>
            )}
          </div>

          {/* Recipient in Card 2 (shown only when sending/bridging/swapping to an external wallet) */}
          {type !== 'send' && isExternalRecipient && recipient && (
            <div className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}>
              <span>Recipient:</span>
              <div className={`flex items-center gap-1.5 font-mono text-slate-200 ${isInline ? 'text-[11px] font-semibold' : 'text-xs sm:text-[13px]'}`}>
                <span>
                  {recipient.length > 16
                    ? `${recipient.slice(0, 8)}...${recipient.slice(-6)}`
                    : recipient}
                </span>
                <button
                  type="button"
                  onClick={handleCopyRecipient}
                  className="text-slate-400 hover:text-white transition-colors cursor-pointer"
                >
                  {copiedRecipient ? (
                    <Check className={`${isInline ? 'w-3 h-3' : 'w-3.5 h-3.5'} text-emerald-400`} />
                  ) : (
                    <Copy className={`${isInline ? 'w-3 h-3' : 'w-3.5 h-3.5'}`} />
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Exchange Rate (Swap) — was declared as a prop but never rendered (fix #8) */}
          {type === 'swap' && rate && (
            <div className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}>
              <span>Exchange Rate:</span>
              <span className={`text-slate-200 font-mono ${isInline ? 'text-[11px] font-semibold' : 'text-xs sm:text-[13px]'}`}>{rate}</span>
            </div>
          )}

          {type === 'swap' && swapProvider && (
            <div className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}>
              <span>Route Provider:</span>
              <span className={`inline-flex items-center gap-1.5 text-slate-200 font-mono font-semibold ${isInline ? 'text-[11px]' : 'text-xs sm:text-[13px]'}`}>
                <RouterIcon name={swapProvider} compact />
                <span>{swapProvider}</span>
              </span>
            </div>
          )}

          {/* Slippage Tolerance (Swap) */}
          {slippage && (
            <div className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}>
              <span>Slippage Tolerance:</span>
              <span className={`text-slate-200 font-mono ${isInline ? 'text-[11px] font-semibold' : 'text-xs sm:text-[13px]'}`}>{slippage}</span>
            </div>
          )}

          {/* Protocol Fee (non-bridge receipts only) */}
          {type !== 'bridge' && feeDisplay && (
            <div className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}>
              <span>Protocol Fee:</span>
              <span className={`text-slate-200 font-mono ${isInline ? 'text-[11px] font-semibold' : 'text-xs sm:text-[13px]'}`}>
                {(() => {
                  const match = feeDisplay.match(/^(.*?)\s*(\([^)]+%\))$/)
                  if (match) {
                    return (
                      <>
                        <span>{match[1]}</span>{' '}
                        <span className={`text-slate-200 font-mono ${isInline ? 'text-[11px]' : 'text-xs sm:text-[13px]'}`}>{match[2]}</span>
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
            <div className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}>
              <span>Network Fee:</span>
              <span
                className={`text-slate-200 font-mono ${isInline ? 'text-[11px] font-semibold' : 'text-xs sm:text-[13px]'}`}
              >
                {displayGasFee}
              </span>
            </div>
          )}

          {/* Priority Tier (Swap) — the speed tier the user paid for. */}
          {speedTier && (
            <div className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}>
              <span>Priority Tier:</span>
              <span className={`text-slate-200 capitalize font-medium ${isInline ? 'text-[11px]' : 'text-xs sm:text-[13px]'}`}>{speedTier}</span>
            </div>
          )}

          {/* Platform fee, its own stacked row, matching every other receipt.*/}
          {platformFee && !isGatewayBridge && (
            <div className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}>
              <span>Platform Fee:</span>
              <span className={`text-slate-200 font-mono ${isInline ? 'text-[11px] font-semibold' : 'text-xs sm:text-[13px]'}`}>{platformFee}</span>
            </div>
          )}

          {/* Actual on-chain network fee (Copilot receipts) */}
          {actualGasUsdc != null && (
            <div
              className={`text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60 space-y-0.5' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04] space-y-1'}`}
            >
              <div className="flex items-center justify-between">
                <span>Network Fee:</span>
                <span className={`text-slate-200 font-mono ${isInline ? 'text-[11px] font-semibold' : 'text-xs sm:text-[13px]'}`}>{formattedActualGasUsdc} USDC</span>
              </div>
            </div>
          )}

          {/* Network fee, exact fee for receipt-verified sends; bridge receipts
              carry the real gas paid on the source transaction, never an estimate. */}
          {showSourceFeeRow ? (
            <div
              className={`text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}
            >
              <div className="flex items-center justify-between">
                <span>{sourceFeeLabel}</span>
                <span
                  className={`text-slate-200 font-mono ${isInline ? 'text-[11px] font-semibold' : 'text-xs sm:text-[13px]'}`}
                >
                  {sourceFeeValue}
                </span>
              </div>
            </div>
          ) : feeSponsored ? (
            <div
              className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}
            >
              <span>Network Fee:</span>
              <span className={`text-emerald-300 font-medium ${isInline ? 'text-[11px]' : 'text-xs sm:text-[13px]'}`}>Sponsored</span>
            </div>
          ) : null}

          {/* Gateway Fee: Circle's burn/routing fee paid from the user's unified Gateway balance
              (never deducted from Net Received). Replaces the always-zero Source Network Fee on Gateway bridges. */}
          {isGatewayBridge && formattedGatewayFee && (
            <div
              className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}
            >
              <span>Gateway Fee:</span>
              <span
                className={`text-slate-200 font-mono ${isInline ? 'text-[11px] font-semibold' : 'text-xs sm:text-[13px]'}`}
              >
                {formattedGatewayFee}
              </span>
            </div>
          )}

          {/* Destination-chain fee, the real gas charged for the destination
              mint, in the destination chain's native token, resolved from the
              mined mint receipt exactly like the source Network Fee. Shown only
              once the mint is verified; never an estimate. */}
          {destinationFee && (
            <div
              className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}
            >
              <span>Destination Network Fee:</span>
              <span
                className={`text-slate-200 font-mono ${isInline ? 'text-[11px] font-semibold' : 'text-xs sm:text-[13px]'}`}
              >
                {formattedDestinationFee}
              </span>
            </div>
          )}

          {/* Real network fee paid by the separate ERC-20 approval transaction */}
          {approvalFee && (
            <div
              className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}
            >
              <span>Approval Fee:</span>
              <span
                className={`text-slate-200 font-mono ${isInline ? 'text-[11px] font-semibold' : 'text-xs sm:text-[13px]'}`}
              >
                {formattedApprovalFee}
              </span>
            </div>
          )}

          {/* Memo (Send) */}
          {memoText && (
            <div className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}>
              <span>Memo:</span>
              <span
                className={`text-indigo-300 font-medium truncate max-w-[220px] ${isInline ? 'text-[11px]' : 'text-xs sm:text-[13px]'}`}
              >
                {memoText}
              </span>
            </div>
          )}

          {/* Gateway Bridge: Off-chain Source Burn + Destination Mint Transaction */}
          {isGatewayBridge ? (
            <>
              <div className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}>
                <span>Source Burn:</span>
                <span className={`font-mono text-slate-300 ${isInline ? 'text-[11px]' : 'text-xs sm:text-[13px]'}`}>
                  Off-chain (Circle Gateway)
                </span>
              </div>
              <div className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}>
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
                      className="group flex items-center gap-1 text-slate-200 hover:text-white transition-colors cursor-pointer ml-0.5"
                    >
                      <span className={`font-medium ${isInline ? 'text-[11px]' : 'text-xs sm:text-[13px]'} text-slate-200 group-hover:text-indigo-400 transition-colors font-mono`}>
                        {destExplorerName}
                      </span>
                      <ArrowUpRightFromSquare className={`${isInline ? 'w-3 h-3' : 'w-3.5 h-3.5'} text-slate-400 group-hover:text-indigo-400 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5`} />
                    </a>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className={`inline-flex items-center gap-1.5 ${isInline ? 'text-[10px]' : 'text-xs'} text-indigo-400 bg-indigo-950/40 px-2 py-0.5 rounded border border-indigo-500/20 font-mono`}>
                      <Loader2 className={`${isInline ? 'w-3 h-3' : 'w-3.5 h-3.5'} animate-spin text-indigo-400`} />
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
                <div className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}>
                  <span>{isMultiChain ? (type === 'bridge' ? 'Source Burn Tx:' : 'Source Transaction:') : 'Transaction:'}</span>
                  <div className="flex items-center gap-1.5">
                    <a
                      href={effectiveSourceExplorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="group flex items-center gap-1 text-slate-200 hover:text-white transition-colors cursor-pointer ml-0.5"
                    >
                      <span className={`font-medium ${isInline ? 'text-[11px]' : 'text-xs sm:text-[13px]'} text-slate-200 group-hover:text-indigo-400 transition-colors font-mono`}>
                        {sourceExplorerName}
                      </span>
                      <ArrowUpRightFromSquare className={`${isInline ? 'w-3 h-3' : 'w-3.5 h-3.5'} text-slate-400 group-hover:text-indigo-400 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5`} />
                    </a>
                  </div>
                </div>
              ) : type === 'bridge' ? (
                <div className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}>
                  <span>Source Burn Tx:</span>
                  <div className="flex items-center gap-2">
                    <span className={`inline-flex items-center gap-1.5 ${isInline ? 'text-[10px]' : 'text-xs'} text-indigo-400 bg-indigo-950/40 px-2 py-0.5 rounded border border-indigo-500/20 font-mono`}>
                      <Loader2 className={`${isInline ? 'w-3 h-3' : 'w-3.5 h-3.5'} animate-spin text-indigo-400`} />
                      Pending...
                    </span>
                  </div>
                </div>
              ) : null}

              {/* Secondary / Destination Transaction Hash Link */}
              {isMultiChain && destExplorerName && (
                <div className={`flex items-center justify-between text-slate-400 ${isInline ? 'text-[11px] font-medium pt-1 border-t border-slate-800/60' : 'text-xs sm:text-[13px] pt-1.5 border-t border-white/[0.04]'}`}>
                  <span>{type === 'bridge' ? 'Destination Mint Tx:' : 'Destination Transaction:'}</span>
                  {secondaryTxHash && secondaryTxHash.startsWith('0x') ? (
                    <div className="flex items-center gap-1.5">
                      <a
                        href={effectiveDestExplorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="group flex items-center gap-1 text-slate-200 hover:text-white transition-colors cursor-pointer ml-0.5"
                      >
                        <span className={`font-medium ${isInline ? 'text-[11px]' : 'text-xs sm:text-[13px]'} text-slate-200 group-hover:text-indigo-400 transition-colors font-mono`}>
                          {destExplorerName}
                        </span>
                        <ArrowUpRightFromSquare className={`${isInline ? 'w-3 h-3' : 'w-3.5 h-3.5'} text-slate-400 group-hover:text-indigo-400 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5`} />
                      </a>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className={`inline-flex items-center gap-1.5 ${isInline ? 'text-[10px]' : 'text-xs'} text-indigo-400 bg-indigo-950/40 px-2 py-0.5 rounded border border-indigo-500/20 font-mono`}>
                        <Loader2 className={`${isInline ? 'w-3 h-3' : 'w-3.5 h-3.5'} animate-spin text-indigo-400`} />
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

      {/* ── CARD FOOTER: ACTION BUTTONS ── */}
      {(status === 'pending' || Boolean(onActionAgain) || (!isInline && Boolean(onClose))) && (
        <div className={isInline ? 'mt-3 space-y-1.5' : 'mt-5 pt-1 space-y-2'}>
          {status === 'pending' ? (
            <div className={`w-full ${isInline ? 'py-2.5 px-3' : 'py-3.5 px-4'} rounded-xl text-xs font-bold text-indigo-200 bg-indigo-500/10 border border-indigo-500/25 flex items-center justify-center gap-2`}>
              <Loader2 className={`${isInline ? 'w-3.5 h-3.5' : 'w-4 h-4'} animate-spin`} />
              <span>{pendingStatusText || 'Awaiting Destination Confirmation'}</span>
            </div>
          ) : onActionAgain ? (
            <button
              type="button"
              onClick={onActionAgain}
              className={`w-full ${isInline ? 'py-2.5 px-3' : 'py-3.5 px-4'
                } rounded-xl text-xs font-bold text-white transition-all duration-200 flex items-center justify-center gap-1.5 cursor-pointer shadow-lg hover:brightness-110 hover:scale-[1.01] active:scale-[0.98]`}
              style={{
                fontFamily: 'var(--font-app)',
                background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)',
                boxShadow: '0 6px 24px rgba(152, 150, 255, 0.3)',
              }}
            >
              <ActionIcon className="w-3.5 h-3.5" />
              <span className="tracking-wide">{defaultBtnText}</span>
            </button>
          ) : null}

          {!isInline && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="w-full text-center text-xs text-slate-400 hover:text-white py-1 transition-colors cursor-pointer"
            >
              Close
            </button>
          )}
        </div>
      )}
    </div>
  )
}
