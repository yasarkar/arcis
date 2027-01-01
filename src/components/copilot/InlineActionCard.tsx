import {
  AlertCircle,
  ArrowRight,
  ArrowRightLeft,
  ArrowUpDown,
  ArrowUpRight,
  ArrowUpRightFromSquare,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Coins,
  Copy,
  Filter,
  Globe,
  Layers,
  Loader2,
  RotateCw,
  Settings,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { formatUnits } from 'viem'
import { getCopilotBridgeFee } from '../../config/fees'
import { findNetworkKey, getActiveArcKey, getNetwork, type NetworkMode } from '../../config/networks/networkRegistry'
import { getExplorerName, getExplorerTxUrl } from '../../config/sendConfig'
import { formatFiatEstimate } from '../../hooks/useLiveTokenPrices'
import { arcTransferFeeFallbackUsdc } from '../../services/arcGasService'
import { SessionCustodyNotice } from './SessionCustodyNotice'
import { reconcileCopilotReservation } from '../../services/copilotExecutionService'
import { playSound } from '../../services/soundService'
import { getLiveTokenPrices, type TokenPriceMap } from '../../services/tokenPriceService'
import { toTurkishCardTitle } from '../../config/copilotRepliesTr'
import { poolsPrefillFor } from '../../utils/copilotLending'
import { bridgePrefillFor, bridgePrefillProblem } from '../../utils/copilotBridgeCard'
import { gatewayPrefillFor, gatewayPrefillProblem } from '../../utils/copilotGatewayCard'
import { contactNameFor, getContacts } from '../../utils/copilotContacts'
import { sendPrefillProblem, sendPrefillsFor } from '../../utils/copilotTransferList'
import type { CopilotActionPayload, CopilotMessage, NextStepOffer, PaidReportOffer, TabNavigationOptions } from '../../types/marketplace'
import type { InlineExecutionReceipt } from '../../types/sessionKey'
import { numberToExactDecimal } from '../../utils/copilotAmount'
import { isCanceledReceipt } from '../../utils/errorUtils'
import { formatSubscriptZero } from '../../utils/formatNumber'
import { formatFeeDecimals } from '../../utils/tokenUtils'
import { getBridgeEtaBaseline } from '../../utils/bridgeAmountUtils'
import { addTransaction } from '../../utils/history'
import { logger } from '../../utils/logger'
import { areAddressesEqual, getSavedRecipients } from '../../utils/recentRecipients'
import { copilotSlippageBps } from '../../utils/swapSlippage'
import { ChainIcon } from '../common/ChainIcon'
import { Tooltip } from '../common/Tooltip'
import { ProtocolIcon } from '../pools/mainnet/ProtocolIcon'
import { FilterPanel } from '../pools/mainnet/FilterPanel'
import { resolveUsdValue } from '../pools/mainnet/earnTableConfig'
import { formatCompactUsd, formatProtocolLabel } from '../pools/mainnet/poolFormatting'
import CircleIcon from '../../assets/swap-routers/circle.svg'
import { summarizeBridgeFees } from '../../utils/copilotBridgeFeeSummary'
import type { EarnVaultOption } from '../../services/copilot/copilotMainnetPoolsPreview'
import CopilotSuccessReceipt from './CopilotSuccessReceipt'
import { CopilotTokenIcon } from './CopilotTokenIcon'
// ARC-025: pre-confirmation risk warnings (new recipient, large share of balance, wide slippage).
import {
  bridgeActionWarnings,
  depositActionWarnings,
  highSlippageWarning,
  lpDepositActionWarnings,
  sendActionWarnings,
  swapActionWarnings,
  type CopilotActionWarning,
  type CopilotAvailableBalances,
} from '../../utils/copilotActionWarnings'
import { PoolPriceNotice } from '../pools/PoolPriceNotice'
import { blocksPoolAction, type AcceptedPoolPrice, type PoolPriceCheck } from '../../services/pools/poolPriceCheck'

/** Scoped logger: skipped best-effort work must be traceable without raw console noise. */
const log = logger.createScope('InlineActionCard')

/**
 * Reconstructs the canonical chat command from a completed receipt or action payload
 * so clicking "Send Again" (or action again) repeats the operation seamlessly.
 */
export function buildActionAgainCommand(
  receipt?: InlineExecutionReceipt | null,
  actionPayload?: CopilotActionPayload | null,
  networkMode?: NetworkMode
): string | null {
  const actionType =
    receipt?.actionType ||
    (actionPayload?.type === 'interactive_swap'
      ? 'swap'
      : actionPayload?.type === 'interactive_bridge'
        ? 'bridge'
        : actionPayload?.type === 'interactive_deposit' || actionPayload?.type === 'interactive_lp_deposit'
          ? 'deposit'
          : actionPayload?.type === 'interactive_claim_fees'
            ? 'claim'
            : actionPayload?.type === 'interactive_lp_remove' || actionPayload?.type === 'interactive_vault_withdraw'
              ? 'withdraw'
              : actionPayload?.type === 'interactive_send'
            ? 'send'
            : undefined)

  if (actionType === 'send') {
    const amountValue = receipt?.amountIn ?? actionPayload?.data?.amount
    const amount = typeof amountValue === 'number' && amountValue > 0 ? numberToExactDecimal(amountValue) : null
    const token =
      receipt?.fromToken ??
      actionPayload?.data?.tokenSymbol ??
      actionPayload?.data?.fromToken ??
      'USDC'
    const recipient = receipt?.recipient ?? actionPayload?.data?.recipient
    const memo = receipt?.memo ?? actionPayload?.data?.memo

    if (amount && recipient) {
      return memo
        ? `send ${amount} ${token} to ${recipient} with memo "${memo.replace(/"/g, '')}"`
        : `send ${amount} ${token} to ${recipient}`
    }
    return null
  }

  if (actionType === 'swap') {
    const effectiveMode: NetworkMode = networkMode ?? receipt?.networkMode ?? 'testnet'
    const amountValue = receipt?.amountIn ?? actionPayload?.data?.amount
    const amount = typeof amountValue === 'number' && amountValue > 0 ? numberToExactDecimal(amountValue) : null
    const fromTok = receipt?.fromToken ?? actionPayload?.data?.fromToken ?? 'USDC'
    const toTok = receipt?.toToken ?? actionPayload?.data?.toToken ?? 'EURC'
    const swapChain = receipt?.fromChain ?? actionPayload?.data?.network ?? actionPayload?.data?.chain
    const chainSuffix =
      effectiveMode === 'mainnet' && swapChain && !/^arc/i.test(String(swapChain))
        ? ` on ${String(swapChain).replace(/_/g, ' ')}`
        : ''
    if (amount) {
      if (!actionPayload?.data) return `swap ${amount} ${fromTok} to ${toTok}${chainSuffix}`
      try {
        const bps = copilotSlippageBps(actionPayload.data)
        return `swap ${amount} ${fromTok} to ${toTok}${chainSuffix} slippage ${bps / 100}%`
      } catch {
        return null
      }
    }
    return null
  }

  if (actionType === 'bridge') {
    const effectiveMode: NetworkMode = networkMode ?? receipt?.networkMode ?? 'testnet'
    const amountValue = receipt?.amountIn ?? actionPayload?.data?.amount
    const amount = typeof amountValue === 'number' && amountValue > 0 ? numberToExactDecimal(amountValue) : null
    const fromChain = receipt?.fromChain ?? actionPayload?.data?.fromChain ?? (effectiveMode === 'mainnet' ? 'Arc' : 'Arc Testnet')
    const toChain = receipt?.toChain ?? actionPayload?.data?.toChain ?? (effectiveMode === 'mainnet' ? 'Base' : 'Ethereum Sepolia')
    const recipient = actionPayload?.data ? actionPayload.data.recipient : receipt?.recipient
    if (amount) {
      return `bridge ${amount} USDC from ${fromChain} to ${toChain}${recipient ? ` to ${recipient}` : ''}`
    }
    return null
  }

  if (actionType === 'deposit') {
    const isLp =
      actionPayload?.type === 'interactive_lp_deposit' ||
      Boolean(receipt?.poolId || receipt?.poolName || actionPayload?.data?.poolId)
    if (isLp) {
      const poolName = receipt?.poolName ?? actionPayload?.data?.poolName ?? 'USDC / EURC'
      const lpMode = receipt?.lpMode ?? actionPayload?.data?.lpMode ?? 'zap'
      const tokA = receipt?.fromToken ?? actionPayload?.data?.tokenA ?? 'USDC'
      const tokB = receipt?.tokenB ?? actionPayload?.data?.tokenB
      const amtAVal = receipt?.amountIn ?? actionPayload?.data?.amountA ?? actionPayload?.data?.amount
      const amtA = typeof amtAVal === 'number' && amtAVal > 0 ? numberToExactDecimal(amtAVal) : null
      const amtBVal = receipt?.amountB ?? actionPayload?.data?.amountB
      const amtB = typeof amtBVal === 'number' && amtBVal > 0 ? numberToExactDecimal(amtBVal) : null
      if (lpMode === 'zap' && amtA) {
        return `zap ${amtA} USDC into ${poolName} pool`
      }
      if (amtA && amtB && tokB) {
        return `add ${amtA} ${tokA} and ${amtB} ${tokB} to ${poolName} pool`
      }
      if (amtA) {
        return `add ${amtA} ${tokA} to ${poolName} pool`
      }
      return null
    }
    const amountValue = receipt?.amountIn ?? actionPayload?.data?.amount
    const amount = typeof amountValue === 'number' && amountValue > 0 ? numberToExactDecimal(amountValue) : null
    if (amount) {
      return `deposit ${amount} USDC`
    }
    return null
  }

  if (actionType === 'withdraw' && (receipt?.poolId === 'usdc-yield-vault' || actionPayload?.type === 'interactive_vault_withdraw')) {
    const { withdrawMode, withdrawValue } = actionPayload?.data || {}
    if (withdrawMode === 'percent' && withdrawValue) return `withdraw ${withdrawValue}% from vault`
    if (withdrawMode === 'shares' && withdrawValue) return `withdraw ${withdrawValue} af-USDC from vault`
    const usdc = withdrawValue ?? receipt?.receivedAmountA
    return usdc ? `withdraw ${usdc} USDC from vault` : null
  }

  if (actionType === 'withdraw') {
    const poolName = receipt?.poolName ?? actionPayload?.data?.poolName
    const removeMode = actionPayload?.data?.removeMode
    const pct = actionPayload?.data?.removePercent
    const lpAmt = actionPayload?.data?.lpAmountDecimal ?? actionPayload?.data?.lpAmount
    if (poolName) {
      if (removeMode === 'lp' && lpAmt) return `remove ${lpAmt} LP from ${poolName} pool`
      if (typeof pct === 'number' && pct > 0) return `remove ${pct >= 100 ? '100' : pct}% LP from ${poolName} pool`
      return `remove 50% LP from ${poolName} pool`
    }
    return null
  }

  if (actionType === 'claim') {
    const hasFailedPools = Array.isArray(receipt?.failedPools) && receipt.failedPools.length > 0
    if (receipt && !hasFailedPools) return null
    const scope = actionPayload?.data?.claimScope
    const poolName = actionPayload?.data?.poolName
    if (scope === 'single' && poolName) {
      return `claim fees from ${poolName} pool`
    }
    return 'claim all fees'
  }

  if (actionType === 'faucet') {
    return 'claim faucet'
  }

  return null
}

/** Transfers of a list that were already opened in the Send tab, so the next button never offers one twice. Kept while the page is open. */
const openedTransfers = new Set<string>()

interface InlineActionCardProps {
  message: CopilotMessage
  onExecuteInline: (messageId: string, actionPayload: CopilotActionPayload) => Promise<void>
  onNavigateToTab?: (tab: string, options?: TabNavigationOptions) => void
  onSwitchNetwork?: (mode: NetworkMode) => void
  onOpenSessionSettings?: () => void
  onOpenExecutionSettings?: () => void
  onCloseDrawer: () => void
  onSendMessage?: (content: string) => Promise<void> | void
  /** Connected wallet whose liquid balances back the "large share of balance" warning. */
  walletAddress?: string
  networkMode?: NetworkMode
  /** How the wallet signs; it decides whether a bridge pays the platform fee. */
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  surface?: 'light' | 'dark'
}

export default function InlineActionCard({
  message,
  onExecuteInline,
  onNavigateToTab,
  onSwitchNetwork,
  onOpenSessionSettings,
  onOpenExecutionSettings,
  onCloseDrawer,
  onSendMessage,
  walletAddress,
  networkMode = 'testnet',
  authSource,
  surface = 'light',
}: InlineActionCardProps) {
  const inkText = 'text-[var(--v2-ink)]'
  const bodyText = 'text-[var(--v2-ink)]'
  const valueText = 'text-[var(--v2-ink-muted)]'
  const mutedText = 'text-[var(--v2-ink-muted)]'
  const accentIcon = 'text-[var(--v2-accent)]'
  const accentText = 'text-[var(--v2-accent)]'
  const mainnetText = 'text-[var(--v2-mainnet-text)]'
  const warnText = 'text-[var(--v2-testnet)]'
  const dividerCls = 'bg-[var(--v2-border)]'
  const chainIconWrapCls = 'rounded-full overflow-hidden inline-flex items-center justify-center bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shrink-0'
  const plusChipCls = 'w-4 h-4 rounded-full bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] flex items-center justify-center text-[10px] font-bold text-[var(--v2-accent)] shrink-0 select-none'
  const primaryBtnGradient = 'meridian-cta-btn bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white shadow-[0_10px_24px_-10px_rgba(11,83,191,0.48)] v2-focus-ring'
  const primaryBtnStyle: React.CSSProperties | undefined = undefined
  const primaryBtnIcon = 'text-white'
  const eyebrowCls = 'text-[11px] text-[var(--v2-ink-muted)] font-semibold'
  const monoMutedCls = 'text-[11px] font-mono text-[var(--v2-ink-muted)] v2-tabular'
  const { actionPayload, receipt: initialReceipt, isExecutingInline, executionState } = message
  const [localReceipt, setLocalReceipt] = useState<InlineExecutionReceipt | null>(null)
  const receipt = localReceipt || initialReceipt
  const effectiveMode: NetworkMode = receipt?.networkMode ?? networkMode
  const defaultArcKey = getActiveArcKey(effectiveMode)
  const defaultBridgeDestKey = effectiveMode === 'mainnet' ? 'Base' : 'Ethereum_Sepolia'
  const defaultBridgeDestLabel = effectiveMode === 'mainnet' ? 'Base' : 'Ethereum Sepolia'
  const [isPollingDestination, setIsPollingDestination] = useState<boolean>(false)

  // ── DYNAMIC CONTINUOUS PROGRESS BAR STATE FOR INLINE EXECUTION ──
  const [execProgress, setExecProgress] = useState<number>(15)
  // Fetched directly (not via a Query hook) so the card renders safely without a QueryClientProvider.
  const [tokenPrices, setTokenPrices] = useState<TokenPriceMap | null>(null)
  const [acceptedPoolPrice, setAcceptedPoolPrice] = useState<AcceptedPoolPrice | null>(null)
  // Liquid balances for the "this moves X% of your balance" warning. Left null until the live
  // snapshot answers: an unknown balance must not fake a warning, and must not silence one either.
  const [availableBalances, setAvailableBalances] = useState<CopilotAvailableBalances | null>(null)
  const [copiedRecipient, setCopiedRecipient] = useState<boolean>(false)
  const [copyError, setCopyError] = useState<string | null>(null)
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current)
    }
  }, [])

  const handleCopyRecipient = async (recipientAddress: string) => {
    if (!recipientAddress) return
    try {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current)
      setCopyError(null)
      await navigator.clipboard.writeText(recipientAddress)
      playSound('pop')
      setCopiedRecipient(true)
      copyTimeoutRef.current = setTimeout(() => {
        setCopiedRecipient(false)
        copyTimeoutRef.current = null
      }, 2000)
    } catch (err) {
      console.warn('Clipboard write failed:', err)
      setCopyError('Clipboard write failed')
      copyTimeoutRef.current = setTimeout(() => {
        setCopyError(null)
        copyTimeoutRef.current = null
      }, 3000)
    }
  }

  const renderRecipientValue = (address: string, display: string) => (
    <span className="inline-flex items-center justify-end gap-1.5 select-text">
      <span className="select-text cursor-text truncate max-w-[200px]" title={address || undefined}>
        {display || '—'}
      </span>
      {address && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            void handleCopyRecipient(address)
          }}
          aria-label={copyError || (copiedRecipient ? 'Recipient address copied to clipboard' : 'Copy recipient address')}
          className="p-0.5 rounded-md cursor-pointer flex items-center justify-center transition-colors text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:bg-[var(--v2-surface-subtle)] v2-focus-ring"
        >
          {copiedRecipient ? (
            <Check className={`w-3.5 h-3.5 ${mainnetText}`} />
          ) : copyError ? (
            <AlertCircle className="w-3.5 h-3.5 text-[var(--v2-danger)]" />
          ) : (
            <Copy className="w-3.5 h-3.5" />
          )}
        </button>
      )}
    </span>
  )

  const isPollingRef = useRef<boolean>(false)

  // ── AUTOMATIC & MANUAL CCTP DESTINATION SETTLEMENT POLLER ──
  const checkDestinationStatus = async (signal?: AbortSignal) => {
    if (!receipt || receipt.status !== 'PENDING' || receipt.actionType !== 'bridge') return
    const sourceHash = receipt.sourceTxHash || receipt.txHash
    if (!sourceHash || !sourceHash.startsWith('0x')) return
    if (isPollingRef.current) return
    isPollingRef.current = true

    setIsPollingDestination(true)
    try {
      const { pollCctpDestinationTx } = await import('../../services/bridgeUcwService')
      const sourceChain = receipt.fromChain || defaultArcKey
      const destChain = receipt.toChain || defaultBridgeDestKey
      const recipientAddress = receipt.recipient || ''
      const amount = receipt.amountIn ? String(receipt.amountIn) : undefined

      const res = await pollCctpDestinationTx({
        sourceChain,
        destChain,
        burnTxHash: sourceHash,
        recipientAddress,
        amount,
        maxAttempts: 15,
        intervalMs: 3000,
        signal,
      })

      if (res.status === 'confirmed' && res.destTxHash) {
        const destExplorerUrl = getExplorerTxUrl(destChain, res.destTxHash, effectiveMode)
        const updated: InlineExecutionReceipt = {
          ...receipt,
          status: 'SUCCESS',
          title: 'Bridge Completed Successfully',
          subtitle: 'USDC successfully bridged via Circle CCTP',
          txHash: res.destTxHash,
          destTxHash: res.destTxHash,
          explorerUrl: destExplorerUrl,
          amountOut: Number(res.receivedAmount) || receipt.amountIn,
        }
        if (receipt.reservationId && receipt.reservationWallet) {
          const settled = await reconcileCopilotReservation(receipt.reservationWallet, receipt.reservationId)
          if (settled?.status !== 'SUCCESS') return
        }
        setLocalReceipt(updated)
        playSound('success')
        addTransaction({
          type: 'bridge',
          txHash: res.destTxHash,
          amount: String(receipt.amountIn || ''),
          tokenSymbol: 'USDC',
          sourceChain,
          destChain,
          recipient: recipientAddress,
          userAddress: receipt.userAddress || receipt.sender || recipientAddress,
          status: 'success',
          networkMode: effectiveMode,
        })
      }
    } catch (err) {
      if (!signal?.aborted) {
        console.warn('[InlineActionCard] Error polling destination bridge settlement:', err)
      }
    } finally {
      isPollingRef.current = false
      setIsPollingDestination(false)
    }
  }

  useEffect(() => {
    if (receipt?.status === 'PENDING' && receipt?.actionType === 'bridge') {
      const controller = new AbortController()
      void checkDestinationStatus(controller.signal)
      return () => {
        controller.abort()
      }
    }
  }, [receipt?.status, receipt?.actionType, receipt?.sourceTxHash, receipt?.txHash])

  // ── PENDING SEND / SWAP / DEPOSIT: READ-ONLY OUTCOME CHECK ──
  // Mainnet reads the transaction itself; Testnet settles the session budget reservation behind the card.
  const canCheckPending = Boolean(
    receipt?.status === 'PENDING' && actionPayload &&
    (effectiveMode === 'mainnet'
      ? receipt.actionType === 'send' || receipt.actionType === 'swap'
      : receipt.actionType !== 'bridge' && receipt.reservationId && receipt.reservationWallet) && /^0x[a-fA-F0-9]{64}$/.test(receipt.txHash)
  )
  const [isCheckingPending, setIsCheckingPending] = useState<boolean>(false)
  const pendingCheckRef = useRef<boolean>(false)
  const checkPendingStatus = async (signal?: AbortSignal): Promise<boolean> => {
    if (!receipt || !actionPayload || pendingCheckRef.current) return false
    pendingCheckRef.current = true
    setIsCheckingPending(true)
    try {
      let settled: InlineExecutionReceipt | undefined
      if (effectiveMode === 'mainnet') {
        const { settleMainnetPendingReceipt } = await import('../../services/copilot/copilotMainnetStatus')
        settled = await settleMainnetPendingReceipt(actionPayload, receipt, walletAddress)
      } else {
        settled = await reconcileCopilotReservation(receipt.reservationWallet!, receipt.reservationId!)
      }
      if (!settled || settled.status === 'PENDING' || signal?.aborted) return false
      setLocalReceipt(settled)
      if (settled.status === 'SUCCESS') {
        playSound('success')
        window.dispatchEvent(new CustomEvent('arcis_portfolio_updated'))
      }
      return true
    } catch (err) {
      log.warn('Could not check the pending transaction; it stays pending.', err)
      return false
    } finally {
      pendingCheckRef.current = false
      setIsCheckingPending(false)
    }
  }

  useEffect(() => {
    if (!canCheckPending) return
    const controller = new AbortController()
    void (async () => {
      for (let attempt = 0; attempt < 10 && !controller.signal.aborted; attempt++) {
        if (await checkPendingStatus(controller.signal)) return
        await new Promise((resolve) => setTimeout(resolve, 10_000))
      }
    })()
    return () => controller.abort()
  }, [canCheckPending, receipt?.txHash])

  // ── ARC-025: LIQUID BALANCES FOR THE PRE-CONFIRM WARNINGS ──
  // The same cached snapshot the copilot reasoned about (15s TTL), so the card and the assistant
  // cannot disagree about what is available. Dynamic import keeps this out of the card's base path.
  const pendingActionType = actionPayload?.type
  const balanceKey = effectiveMode === 'mainnet'
    ? [actionPayload?.data?.chain, actionPayload?.data?.fromChain, actionPayload?.data?.fromToken, actionPayload?.data?.tokenSymbol].join(':')
    : ''
  const needsBalance = Boolean(
    actionPayload?.data &&
    typeof pendingActionType === 'string' &&
    [
      'interactive_send',
      'send',
      'interactive_swap',
      'trade',
      'interactive_deposit',
      'interactive_lp_deposit',
      'view_pool',
      // The Testnet snapshot holds Arc balances only; a Mainnet card reads its own source chain.
      ...(effectiveMode === 'mainnet' ? ['interactive_bridge', 'bridge'] : []),
    ].includes(pendingActionType)
  )

  useEffect(() => {
    // A balance read for another card, wallet or network must never back this card's warning.
    setAvailableBalances(null)
    if (!walletAddress || !needsBalance) return
    let active = true
    if (effectiveMode === 'mainnet') {
      import('../../services/copilot/copilotMainnetStatus')
        .then((mod) => mod.readMainnetCardBalance(actionPayload!, walletAddress))
        .then((balances) => {
          if (active) setAvailableBalances(balances)
        })
        .catch((err) => log.debug('Mainnet balance unavailable for copilot risk warnings:', err))
      return () => {
        active = false
      }
    }
    import('../../services/portfolioContextService')
      .then(async (mod) => {
        const snapshot = await mod.getLivePortfolioSnapshot(walletAddress)
        if (!active) return
        setAvailableBalances({
          USDC: snapshot.liquidUsdc,
          EURC: snapshot.liquidEurc,
          WETH: snapshot.liquidWeth,
          cirBTC: snapshot.liquidCirBtc,
        })
      })
      .catch((err) => {
        // Best effort: an unreadable balance only hides the share-of-balance warning; the card
        // still shows the amount, the recipient and the slippage it was given.
        log.debug('Live balances unavailable for copilot risk warnings:', err)
      })
    return () => {
      active = false
    }
  }, [walletAddress, needsBalance, effectiveMode, balanceKey])

  useEffect(() => {
    let active = true
    getLiveTokenPrices(effectiveMode === 'mainnet' ? 'Arc' : undefined)
      .then((p) => {
        if (active) setTokenPrices(p)
      })
      .catch((err) => {
        // Best-effort read: without live prices the card simply omits its fiat estimate rows, so the
        // failure is logged rather than shown, and no placeholder price is invented.
        log.debug('Live token prices unavailable for this action card; fiat rows stay hidden:', err)
      })
    return () => {
      active = false
    }
  }, [effectiveMode])

  useEffect(() => {
    const isExecuting =
      isExecutingInline ||
      (executionState && executionState !== 'confirmed' && executionState !== 'idle' && !receipt)

    if (!isExecuting) {
      setExecProgress(15)
      return
    }

    const interval = setInterval(() => {
      setExecProgress((prev) => {
        if (executionState === 'routing') {
          if (prev < 35) return Math.min(35, prev + 2.5)
          return prev
        }
        if (executionState === 'signing') {
          if (prev < 68) return Math.min(68, prev + 2.0)
          return prev
        }
        if (executionState === 'broadcasting') {
          if (prev < 88) return prev + 1.2
          if (prev < 96) return prev + 0.3
          return prev
        }
        // General fallback
        if (prev < 90) return prev + 1.5
        return prev
      })
    }, 100)

    return () => clearInterval(interval)
  }, [isExecutingInline, executionState, receipt])

  // ── SOUND FX TRIGGER ON RECEIPT STATUS ──
  useEffect(() => {
    if (receipt) {
      if (receipt.status === 'SUCCESS') {
        playSound('success')
      } else if (receipt.status === 'FAILED' || receipt.status === 'CANCELED') {
        playSound(isCanceledReceipt(receipt) ? 'cancel' : 'error')
      }
    }
  }, [receipt])

  // ── 1. ACTIVE INLINE EXECUTION PROGRESS BANNER ──
  if (isExecutingInline || (executionState && executionState !== 'confirmed' && executionState !== 'idle' && !receipt)) {
    return (
      <div className="mt-3 p-3.5 rounded-2xl border space-y-2.5 animate-fade-in select-text bg-[var(--v2-surface-solid)] border-[var(--v2-accent)]/25 shadow-[0_12px_28px_-18px_rgba(11,83,191,0.22)] selection:bg-[#0B53BF]/15 selection:text-[var(--v2-ink)]">
        <div className="flex items-center justify-between select-text">
          <div className="flex items-center gap-2 text-xs font-bold select-text cursor-text text-[var(--v2-accent)]">
            <Loader2 className={`w-4 h-4 animate-spin select-none ${accentIcon}`} />
            <span className="select-text">
              {executionState === 'routing' && 'Analysing liquidity and price impact...'}
              {executionState === 'signing' && (effectiveMode === 'mainnet' || actionPayload?.type === 'interactive_vault_withdraw' ? 'Waiting for your wallet approval...' : 'Signing with Session Key...')}
              {executionState === 'broadcasting' && 'Submitting to Arc...'}
              {!executionState && 'Processing transaction...'}
            </span>
          </div>
        </div>

        {/* Dynamic Smooth Progress Bar */}
        <div className="w-full h-1.5 rounded-full overflow-hidden relative select-none bg-[var(--v2-accent-soft)]">
          <div
            className="h-full rounded-full ease-out transition-[width] duration-300"
            style={{
              width: `${Math.max(10, Math.min(98, execProgress))}%`,
              background: 'linear-gradient(90deg, #084196 0%, #0B53BF 55%, #2775CA 100%)',
            }}
          />
        </div>
      </div>
    )
  }

  if (receipt && receipt.status === 'PENDING') {
    const isBridge = receipt.actionType === 'bridge'
    const sourceChain = receipt.fromChain || defaultArcKey
    const sourceHash = receipt.sourceTxHash || receipt.txHash
    const explorerUrl = receipt.explorerUrl || (sourceHash ? getExplorerTxUrl(sourceChain, sourceHash, effectiveMode) : '#')
    const explorerName = getExplorerName(sourceChain, effectiveMode)
    const pendingMessage =
      receipt.subtitle ||
      receipt.errorMessage ||
      'Transaction was submitted but its successful on-chain receipt has not been confirmed. No success history or session spend has been recorded.'

    return (
      <div className="p-3.5 rounded-2xl border space-y-2.5 animate-fade-in select-text bg-[var(--v2-surface-solid)] border-[var(--v2-testnet)]/30 shadow-[0_12px_28px_-18px_rgba(163,81,10,0.18)]">
        <div className={`flex items-center gap-2 text-xs font-bold ${warnText}`}>
          <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[var(--v2-testnet)]" />
          <span>{receipt.title || 'Transaction pending confirmation'}</span>
        </div>
        <p className="text-xs leading-relaxed text-[var(--v2-ink-muted)]">{pendingMessage}</p>

        {sourceHash && sourceHash.startsWith('0x') ? (
          <div className={`flex items-center justify-between text-xs pt-2 border-t ${mutedText} border-[var(--v2-border)]`}>
            <span>{isBridge ? 'Source Burn Tx:' : 'Transaction:'}</span>
            <div className="flex items-center gap-1.5">
              <a
                href={explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="group flex items-center gap-1 transition-colors cursor-pointer select-text ml-0.5 text-[var(--v2-ink)] hover:text-[var(--v2-accent)] rounded-sm v2-focus-ring"
              >
                <span className="font-medium text-[11px] transition-colors text-[var(--v2-ink)] group-hover:text-[var(--v2-accent)]">
                  View on {explorerName}
                </span>
                <ArrowUpRightFromSquare className="w-3 h-3 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 text-[var(--v2-ink-muted)] group-hover:text-[var(--v2-accent)]" />
              </a>
            </div>
          </div>
        ) : receipt.txHash ? (
          <p className={`text-[10px] font-mono break-all ${mutedText}`}>{receipt.txHash}</p>
        ) : null}

        {canCheckPending && (
          <div className={`flex items-center justify-between text-[11px] pt-2 border-t ${mutedText} border-[var(--v2-border)]`}>
            <span className={`font-medium ${valueText}`}>{isCheckingPending ? 'Checking the network...' : 'Awaiting confirmation'}</span>
            <button
              type="button"
              onClick={() => void checkPendingStatus()}
              disabled={isCheckingPending}
              className="px-3 py-1 rounded-full bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] text-[11px] font-semibold text-[var(--v2-ink)] transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50 v2-focus-ring"
            >
              <RotateCw className={`w-3 h-3 ${isCheckingPending ? 'animate-spin' : ''}`} />
              <span>{isCheckingPending ? 'Checking...' : 'Check Status'}</span>
            </button>
          </div>
        )}

        {isBridge && (
          <div className={`flex items-center justify-between text-[11px] pt-2 border-t ${mutedText} border-[var(--v2-border)]`}>
            <div className="flex items-center gap-2">
              <span className="relative flex h-2 w-2 items-center justify-center shrink-0">
                <span
                  className={`absolute inline-flex h-full w-full rounded-full opacity-75 meridian-live-ping ${
                    isPollingDestination ? 'bg-[var(--v2-testnet)]' : 'bg-[var(--v2-mainnet)]'
                  }`}
                  style={{ animationDuration: '2s' }}
                />
                <span
                  className={`relative inline-flex h-2 w-2 rounded-full animate-pulse ${
                    isPollingDestination ? 'bg-[var(--v2-testnet)]' : 'bg-[var(--v2-mainnet)]'
                  }`}
                />
              </span>
              <span className={`font-medium ${valueText}`}>
                {isPollingDestination ? 'Checking Circle CCTP...' : 'Listening for mint...'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void checkDestinationStatus()}
              disabled={isPollingDestination}
              className="px-3 py-1 rounded-full bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] text-[11px] font-semibold text-[var(--v2-ink)] transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50 v2-focus-ring"
            >
              <RotateCw
                className={`w-3 h-3 ${
                  isPollingDestination ? 'animate-spin text-[var(--v2-testnet)]' : mutedText
                }`}
              />
              <span>{isPollingDestination ? 'Checking...' : 'Check Status'}</span>
            </button>
          </div>
        )}
      </div>
    )
  }

  const handleActionAgain = () => {
    if (!onSendMessage) return
    const command = buildActionAgainCommand(receipt, actionPayload)
    if (command) {
      playSound('send')
      void onSendMessage(command)
    }
  }

  // ── 2. SUCCESSFUL INLINE EXECUTION RECEIPT CARD ──
  // Rendered through the shared corporate receipt template (the same UnifiedSuccessReceipt
  // the Send / Swap / Bridge tabs use) via the CopilotSuccessReceipt adapter.
  if (receipt && receipt.status === 'SUCCESS') {
    return (
      <div className="animate-fade-in">
        <CopilotSuccessReceipt receipt={receipt} onActionAgain={handleActionAgain} networkMode={effectiveMode} surface={surface} />
        {receipt.sessionCustody && <SessionCustodyNotice custody={receipt.sessionCustody} owner={walletAddress} surface={surface} />}
      </div>
    )
  }

  // ── 3. FAILED / CANCELLED RECEIPT CARD ──
  if (receipt && (receipt.status === 'FAILED' || receipt.status === 'CANCELED')) {
    const isCanceled = isCanceledReceipt(receipt)
    const isBridgeFailure =
      receipt.actionType === 'bridge' ||
      actionPayload?.type === 'unsupported_bridge' ||
      actionPayload?.type === 'interactive_bridge' ||
      actionPayload?.type === 'bridge' ||
      Boolean(receipt.title && /bridge/i.test(receipt.title)) ||
      Boolean(receipt.errorMessage && /bridge/i.test(receipt.errorMessage))

    return (
      <div
        className={`p-3.5 rounded-2xl border space-y-2.5 select-text ${
          isCanceled
            ? 'bg-[var(--v2-testnet-soft)]/60 border-[var(--v2-testnet)]/30 selection:bg-[#0B53BF]/15 selection:text-[var(--v2-ink)]'
            : 'bg-[var(--v2-danger-soft)]/60 border-[var(--v2-danger)]/25 selection:bg-[#C81E1E]/15 selection:text-[var(--v2-ink)]'
        }`}
      >
        <div
          className={`flex items-center justify-between text-xs font-bold ${
            isCanceled ? 'text-[var(--v2-testnet)]' : 'text-[var(--v2-danger)]'
          }`}
        >
          <div className="flex items-center gap-1.5 select-text cursor-text">
            <AlertCircle
              className={`w-4 h-4 select-none ${
                isCanceled ? 'text-[var(--v2-testnet)]' : 'text-[var(--v2-danger)]'
              }`}
            />
            <span className="select-text">{receipt.title || (isCanceled ? 'Transaction canceled' : 'Transaction Failed')}</span>
          </div>
        </div>
        <p className="text-xs leading-relaxed select-text cursor-text text-[var(--v2-ink-muted)]">
          {receipt.errorMessage || 'An unexpected error occurred.'}
        </p>
        {receipt.sessionCustody && <SessionCustodyNotice custody={receipt.sessionCustody} owner={walletAddress} surface={surface} />}
        {receipt.fundsMoved ? null : isBridgeFailure ? (
          <button
            type="button"
            onClick={() => {
              if (onNavigateToTab) onNavigateToTab('bridge')
              onCloseDrawer()
            }}
            className="w-full py-2.5 px-3 rounded-full border text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1.5 select-none bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-danger-soft)] border-[var(--v2-danger)]/35 text-[var(--v2-danger)] active:scale-[0.99] v2-focus-ring"
          >
            <span>Open Bridge Page</span>
            <ArrowRight className="w-3.5 h-3.5 text-[var(--v2-danger)]" />
          </button>
        ) : actionPayload ? (
          <button
            onClick={() => onExecuteInline(message.id, actionPayload)}
            className={`w-full py-2 px-3 rounded-full border text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1.5 select-none group v2-focus-ring ${
              isCanceled
                ? 'bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/35 text-[var(--v2-testnet)]'
                : 'bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-danger-soft)] border-[var(--v2-danger)]/35 text-[var(--v2-danger)]'
            }`}
          >
            <RotateCw className="w-3.5 h-3.5 group-hover:rotate-180 transition-transform duration-500" />
            <span>Try Again</span>
          </button>
        ) : null}
      </div>
    )
  }

  // ── 4. PENDING ACTION PREVIEW CARD WITH STANDARDIZED CORPORATE TEMPLATES ──
  if (!actionPayload || !actionPayload.data) return null

  const data = actionPayload.data

  return (
    <div className="mt-3 pt-2 border-t space-y-2.5 select-text border-[var(--v2-border)] selection:bg-[#0B53BF]/15 selection:text-[var(--v2-ink)]">
      {/* 4.1 SWAP ACTION CARD */}
      {(actionPayload.type === 'interactive_swap' || actionPayload.type === 'trade') && (() => {
        const amount = Number(data.amount)
        const hasValidAmount = Number.isFinite(amount) && amount > 0
        const fromTok = data.fromToken || 'USDC'
        const toTok = data.toToken || 'EURC'
        const estimatedOut = Number(data.estimatedOut)
        const hasLiveQuote = Number.isFinite(estimatedOut) && estimatedOut > 0
        const estimatedFee = Number(data.estimatedFeeUsdc)
        const hasFeeEstimate = Number.isFinite(estimatedFee) && estimatedFee > 0
        const fromFiat = formatFiatEstimate(data.amount, fromTok, tokenPrices)
        const toFiat = hasLiveQuote ? formatFiatEstimate(estimatedOut, toTok, tokenPrices) : undefined
        let slippageBps: number | undefined
        try {
          slippageBps = copilotSlippageBps(data)
        } catch (err) {
          // Best-effort read: an unparseable slippage only hides the guard rail on a legacy card and
          // the card's confirm path refuses those, so no value is invented and the skip is logged.
          log.debug('Slippage could not be read from a legacy card payload; leaving it undefined:', err)
        }
        const hasMinimum = typeof data.minReceived === 'string' && /^\d+(?:\.\d+)?$/.test(data.minReceived) && Number(data.minReceived) > 0
        const rawRate = hasValidAmount && hasLiveQuote ? estimatedOut / amount : null
        const exchangeRate =
          rawRate != null
            ? rawRate < 0.001
              ? formatSubscriptZero(rawRate)
              : rawRate.toFixed(4)
            : null
        // A wide tolerance or a balance-sized swap is exactly what a sandwich/prompt-injection
        // attempt looks like, so it is shown before the signature, not after.
        const warnings = swapActionWarnings({
          amount,
          fromToken: fromTok,
          slippageBps,
          balances: availableBalances,
        })

        const isMainnetSwap = effectiveMode === 'mainnet' || data.networkMode === 'mainnet'
        const swapChainLabel = String(data.network || data.chain || 'Arc')
        const mainnetGasLabel = typeof data.gasLabel === 'string' && data.gasLabel.trim()
          ? data.gasLabel.trim()
          : null
        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="sky"
            warnings={warnings}
            header={{
              icon: <ArrowRightLeft className={`w-4 h-4 ${accentIcon}`} />,
              title: 'Token Swap',
              subtitle: isMainnetSwap
                ? `${swapChainLabel} DEX Aggregator • Non-Custodial`
                : 'Arc AMM • Instant On-Chain Liquidity',
            }}
            hero={
              // Sized by content and wrapping: a long amount moves to its own line, it is never cut.
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                {/* Left: Pay */}
                <div className="flex-auto max-w-full select-text cursor-text">
                  <span className={`${eyebrowCls} block mb-2 select-text`}>
                    You pay
                  </span>
                  <div className={`font-bold ${inkText} text-sm flex items-center gap-1.5 select-text v2-tabular`}>
                    <CopilotTokenIcon surface={surface} symbol={fromTok} className="w-5 h-5 shrink-0" />
                    <span className="min-w-0 break-all">
                      {hasValidAmount ? formatSubscriptZero(data.amount) : '—'}
                    </span>
                    <span className={`${inkText} font-bold`}>{fromTok}</span>
                  </div>
                  {fromFiat && (
                    <span className={`${monoMutedCls} block mt-0.5`}>
                      {fromFiat}
                    </span>
                  )}
                </div>

                {/* Center Conversion Icon */}
                <div className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 select-none bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] text-[var(--v2-accent)]">
                  <ArrowRight className="w-3.5 h-3.5" />
                </div>

                {/* Right: Receive */}
                <div className="flex-auto max-w-full text-right select-text cursor-text">
                  <span className={`${eyebrowCls} block mb-2 select-text`}>
                    You receive
                  </span>
                  <div className={`font-bold ${bodyText} text-sm flex items-center justify-end gap-1.5 select-text v2-tabular`}>
                    <CopilotTokenIcon surface={surface} symbol={toTok} className="w-5 h-5 shrink-0" />
                    <span className="min-w-0 break-all">
                      {hasLiveQuote ? `~${formatSubscriptZero(estimatedOut)}` : 'Quote required'}
                    </span>
                    <span className={`${inkText} font-bold`}>{toTok}</span>
                  </div>
                  {toFiat && (
                    <span className={`${monoMutedCls} block mt-0.5`}>
                      {toFiat}
                    </span>
                  )}
                </div>
              </div>
            }
            details={
              <>
                {exchangeRate && (
                  <DetailRow
                    surface={surface}
                    label="Exchange Rate"
                    value={`1 ${fromTok} ≈ ${exchangeRate} ${toTok}`}
                  />
                )}
                {hasLiveQuote && hasMinimum && (
                  <DetailRow
                    surface={surface}
                    label="Minimum Received"
                    value={`${data.minReceived} ${toTok}`}
                  />
                )}
                <DetailRow
                  surface={surface}
                  label="Slippage Tolerance"
                  value={
                    <span className="inline-flex items-center gap-1.5 select-text">
                      <span>{slippageBps === undefined ? 'Invalid — new quote required' : `${slippageBps / 100}%`}</span>
                    </span>
                  }
                />
                <DetailRow
                  surface={surface}
                  label="Network Fee"
                  value={
                    <span className="inline-flex items-center justify-end gap-1.5 select-text">
                      <span className={`w-4 h-4 ${chainIconWrapCls}`} title={swapChainLabel}>
                        <ChainIcon chainKeyOrIconId={swapChainLabel} size={16} className="w-4 h-4" />
                      </span>
                      <span>
                        {isMainnetSwap
                          ? mainnetGasLabel
                            ? mainnetGasLabel.startsWith('~') ? mainnetGasLabel : `~${mainnetGasLabel}`
                            : 'Paid in native gas'
                          : hasFeeEstimate
                            ? `~${estimatedFee.toFixed(5)} USDC`
                            : 'Live estimate unavailable'}
                      </span>
                    </span>
                  }
                  valueClassName={isMainnetSwap || hasFeeEstimate ? undefined : warnText}
                />
              </>
            }
            primaryAction={{
              label: !hasValidAmount ? 'Amount Required' : hasLiveQuote && hasMinimum && slippageBps !== undefined ? 'Confirm Swap' : 'Quote Required',
              icon: <ArrowRightLeft className="w-4 h-4" />,
              onClick: () => onExecuteInline(message.id, actionPayload),
              disabled: !hasLiveQuote || !hasValidAmount || !hasMinimum || slippageBps === undefined,
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
            secondaryAction={{
              label: 'Swap Page',
              onClick: () => {
                if (onNavigateToTab) onNavigateToTab('swap')
                onCloseDrawer()
              },
            }}
          />
        )
      })()}

      {/* 4.2 YIELD DEPOSIT CARD */}
      {(actionPayload.type === 'interactive_deposit' || actionPayload.type === 'view_pool') && (() => {
        const depositAmount = Number(data.amount)
        const hasValidDepositAmount = Number.isFinite(depositAmount) && depositAmount > 0
        const depositToken = String(data.tokenSymbol || data.token || 'USDC')
        const fiat = formatFiatEstimate(data.amount, depositToken, tokenPrices)
        const warnings = depositActionWarnings({ amount: depositAmount, balances: availableBalances })

        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="sky"
            warnings={warnings}
            header={{
              icon: <Coins className={`w-4 h-4 ${accentIcon}`} />,
              title: 'Yield Vault Deposit',
              subtitle: 'Arcis YieldVault • USDC only',
            }}
            hero={
              <div className="flex items-center justify-between gap-3 text-xs select-text">
                <div className="flex-1 min-w-0 select-text cursor-text">
                  <span className={`${eyebrowCls} block mb-0.5 select-text`}>
                    Deposit Amount
                  </span>
                  <div className={`font-bold ${inkText} text-base flex items-center gap-1.5 select-text v2-tabular`}>
                    <CopilotTokenIcon surface={surface} symbol={depositToken} className="w-4 h-4 shrink-0" />
                    <span>
                      {hasValidDepositAmount ? formatSubscriptZero(data.amount) : '—'}
                    </span>
                    <span className={`text-[12px] ${inkText} font-bold`}>{depositToken}</span>
                  </div>
                  {fiat && (
                    <span className={`${monoMutedCls} block mt-0.5`}>
                      {fiat}
                    </span>
                  )}
                </div>

                <div className={`h-9 w-px shrink-0 ${dividerCls}`} />

                <div className="flex-1 min-w-0 text-right select-text cursor-text">
                  <span className={`${eyebrowCls} block mb-0.5 select-text`}>
                    Yield
                  </span>
                  <div className={`font-bold ${inkText} text-base flex items-center justify-end gap-1.5 select-text`}>
                    <CopilotTokenIcon surface={surface} symbol="USDC" className="w-4 h-4 shrink-0" />
                    <span>Variable</span>
                  </div>
                  <span className={`${monoMutedCls} block mt-0.5`}>
                    Paid in USDC
                  </span>
                </div>
              </div>
            }
            details={
              <>
                <DetailRow
                  surface={surface}
                  label="Vault Strategy"
                  value="USDC Yield Vault"
                />
                <DetailRow
                  surface={surface}
                  label="Yield Rate"
                  value="Not fixed or guaranteed"
                />
                <DetailRow
                  surface={surface}
                  label="Yield Source"
                  value="USDC paid into the vault"
                />
                <DetailRow
                  surface={surface}
                  label="Lockup Period"
                  value="None (Instant Liquidity)"
                />
                <DetailRow
                  surface={surface}
                  label="Network Fee"
                  value={
                    data.estimatedFeeUsdc
                      ? String(data.estimatedFeeUsdc).startsWith('~')
                        ? String(data.estimatedFeeUsdc)
                        : `~${data.estimatedFeeUsdc} USDC`
                      : '~0.00053 USDC'
                  }
                />
              </>
            }
            primaryAction={{
              label: hasValidDepositAmount ? 'Confirm Deposit' : 'Amount Required',
              icon: <Coins className={`w-3.5 h-3.5 ${primaryBtnIcon}`} />,
              onClick: () => onExecuteInline(message.id, actionPayload),
              disabled: !hasValidDepositAmount,
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
            secondaryAction={{
              label: 'Pool Page',
              onClick: () => {
                if (onNavigateToTab) onNavigateToTab('pools')
                onCloseDrawer()
              },
            }}
          />
        )
      })()}

      {/* 4.2b AMM LP POOL DEPOSIT CARD (1-Click Zap / Dual-Asset) */}
      {actionPayload.type === 'interactive_lp_deposit' && (() => {
        const lpMode: 'zap' | 'dual' = data.lpMode === 'zap' ? 'zap' : 'dual'
        const poolName = String(data.poolName || 'Arc AMM Pool')
        const tokenA = String(data.tokenA || 'USDC')
        const tokenB = String(data.tokenB || 'EURC')
        const amountA = Number(data.amountA ?? data.amount)
        const amountB = Number(data.amountB)
        const hasValidA = Number.isFinite(amountA) && amountA > 0
        const hasValidB = lpMode === 'zap' || (Number.isFinite(amountB) && amountB > 0)
        const hasValidMinLp =
          typeof data.minLpSharesRaw === 'string' &&
          /^\d+$/.test(data.minLpSharesRaw) &&
          BigInt(data.minLpSharesRaw) > 0n
        const slippageBps =
          typeof data.slippageBps === 'number' && Number.isFinite(data.slippageBps)
            ? data.slippageBps
            : undefined
        const lpTokenSymbol = String(data.lpTokenSymbol || `af-${tokenA}-${tokenB}`)
        const estimatedLpOut = data.estimatedLpOut ? String(data.estimatedLpOut) : undefined
        const minLpShares = data.minLpShares ? String(data.minLpShares) : undefined
        const poolSharePct =
          typeof data.poolSharePct === 'number' && Number.isFinite(data.poolSharePct)
            ? data.poolSharePct
            : undefined
        const feeTier =
          typeof data.feeTierPercent === 'number' && Number.isFinite(data.feeTierPercent)
            ? `${data.feeTierPercent.toFixed(2)}%`
            : undefined
        const fiatA = hasValidA ? formatFiatEstimate(amountA, tokenA, tokenPrices) : undefined
        const fiatB = lpMode === 'dual' && Number.isFinite(amountB) && amountB > 0
          ? formatFiatEstimate(amountB, tokenB, tokenPrices)
          : undefined
        const estimatedFee = Number(data.estimatedFeeUsdc)
        const hasFeeEstimate = Number.isFinite(estimatedFee) && estimatedFee > 0
        const warnings = lpDepositActionWarnings({
          lpMode,
          tokenA,
          tokenB,
          amountA,
          amountB: lpMode === 'dual' ? amountB : undefined,
          slippageBps,
          donationPct: typeof data.donationPct === 'number' ? data.donationPct : undefined,
          balances: availableBalances,
        })
        const priceCheck = (data.priceCheck ?? null) as PoolPriceCheck | null
        const isPriceBlocking = blocksPoolAction(priceCheck, acceptedPoolPrice)
        const canConfirm = hasValidA && hasValidB && hasValidMinLp && slippageBps !== undefined && !isPriceBlocking

        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="sky"
            dynamicWidth={lpMode === 'dual'}
            warnings={warnings}
            notice={
              <PoolPriceNotice
                check={priceCheck}
                symbolA={tokenA}
                symbolB={tokenB}
                accepted={acceptedPoolPrice}
                onAccept={setAcceptedPoolPrice}
              />
            }
            header={{
              icon: <Layers className={`w-4 h-4 ${accentIcon}`} />,
              title: `${poolName} Pool`,
              subtitle: `${lpMode === 'zap' ? '1-Click Zap • Auto 50/50 Split' : 'Dual-Asset Liquidity'}${feeTier ? ` • ${feeTier} Fee` : ''}`,
            }}
            hero={
              <div className="flex items-center justify-between gap-3 text-xs select-text overflow-x-auto">
                <div className={`${lpMode === 'dual' ? 'shrink-0' : 'flex-1 min-w-0'} space-y-1.5 select-text cursor-text`}>
                  <span className={`${eyebrowCls} block select-text`}>
                    {lpMode === 'zap' ? 'Zap Input' : 'You Supply'}
                  </span>
                  {lpMode === 'dual' ? (
                    <div className="flex items-start gap-2.5 flex-nowrap">
                      <div className="whitespace-nowrap shrink-0">
                        <div className={`font-bold ${inkText} text-sm flex items-center gap-1.5 select-text tabular-nums v2-tabular`}>
                          <CopilotTokenIcon surface={surface} symbol={tokenA} className="w-4 h-4 shrink-0" />
                          <span>
                            {hasValidA ? formatSubscriptZero(data.amountADecimal ?? amountA) : '—'}
                          </span>
                          <span className={`text-[12px] ${inkText} font-bold`}>{tokenA}</span>
                        </div>
                        {fiatA && (
                          <span className={`text-[10px] font-mono ${mutedText} block mt-0.5 v2-tabular`}>{fiatA}</span>
                        )}
                      </div>

                      <span
                        aria-hidden="true"
                        className={`mt-0.5 ${plusChipCls}`}
                      >
                        +
                      </span>

                      <div className="whitespace-nowrap shrink-0">
                        <div className={`font-bold ${inkText} text-sm flex items-center gap-1.5 select-text tabular-nums v2-tabular`}>
                          <CopilotTokenIcon surface={surface} symbol={tokenB} className="w-4 h-4 shrink-0" />
                          <span>
                            {Number.isFinite(amountB) && amountB > 0
                              ? formatSubscriptZero(data.amountBDecimal ?? amountB)
                              : '—'}
                          </span>
                          <span className={`text-[12px] ${inkText} font-bold`}>{tokenB}</span>
                        </div>
                        {fiatB && (
                          <span className={`text-[10px] font-mono ${mutedText} block mt-0.5 v2-tabular`}>{fiatB}</span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div className={`font-bold ${inkText} text-sm flex items-center gap-1.5 select-text tabular-nums v2-tabular`}>
                        <CopilotTokenIcon surface={surface} symbol={tokenA} className="w-4 h-4 shrink-0" />
                        <span className="truncate">
                          {hasValidA ? formatSubscriptZero(data.amountADecimal ?? amountA) : '—'}
                        </span>
                        <span className={`text-[12px] ${inkText} font-bold`}>{tokenA}</span>
                      </div>
                      {fiatA && (
                        <span className={`text-[10px] font-mono ${mutedText} block mt-0.5 v2-tabular`}>{fiatA}</span>
                      )}
                    </div>
                  )}
                </div>

                <div className={`h-10 w-px shrink-0 ${dividerCls}`} />

                <div className={`${lpMode === 'dual' ? 'shrink-0 whitespace-nowrap' : 'flex-1 min-w-0'} text-right select-text cursor-text`}>
                  <span className={`${eyebrowCls} block mb-1 select-text`}>
                    Est. LP Output
                  </span>
                  <div className={`font-bold ${inkText} text-sm tabular-nums v2-tabular`}>
                    {estimatedLpOut ? `~${formatSubscriptZero(estimatedLpOut)}` : 'Quote required'}
                  </div>
                  <span className={`text-[11px] font-mono ${accentText} block mt-0.5`}>
                    {lpTokenSymbol}
                  </span>
                </div>
              </div>
            }
            details={
              <>
                <DetailRow
                  surface={surface}
                  label="Deposit Mode"
                  value={lpMode === 'zap' ? '1-Click Zap (USDC → 50/50)' : 'Dual-Asset'}
                />
                {minLpShares && (
                  <DetailRow
                    surface={surface}
                    label="Min. LP Received"
                    value={`${formatSubscriptZero(minLpShares)} ${lpTokenSymbol}`}
                  />
                )}
                <DetailRow
                  surface={surface}
                  label="Slippage Tolerance"
                  value={slippageBps === undefined ? 'Quote required' : `${slippageBps / 100}%`}
                />
                {data.impermanentLossRisk && (
                  <DetailRow
                    surface={surface}
                    label="IL Risk"
                    value={String(data.impermanentLossRisk)}
                    valueClassName={
                      String(data.impermanentLossRisk).toLowerCase().includes('zero')
                        ? mainnetText
                        : warnText
                    }
                  />
                )}
                <DetailRow
                  surface={surface}
                  label="Network Fee"
                  value={hasFeeEstimate ? `~${estimatedFee.toFixed(5)} USDC` : 'Live estimate unavailable'}
                  valueClassName={hasFeeEstimate ? undefined : warnText}
                />
              </>
            }
            primaryAction={{
              label: !hasValidA || !hasValidB
                ? 'Amount Required'
                : !hasValidMinLp
                  ? 'Quote Required'
                  : isPriceBlocking
                    ? 'Review the Price'
                  : lpMode === 'zap'
                    ? 'Confirm 1-Click Zap'
                    : 'Confirm LP Deposit',
              icon: <Layers className={`w-3.5 h-3.5 ${primaryBtnIcon}`} />,
              onClick: () => onExecuteInline(message.id, { ...actionPayload, data: { ...data, acceptedPoolPrice } }),
              disabled: !canConfirm,
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
            secondaryAction={{
              label: 'Pools Page',
              onClick: () => {
                if (onNavigateToTab) onNavigateToTab('pools')
                onCloseDrawer()
              },
            }}
          />
        )
      })()}

      {/* 4.2c CLAIM ALL FEES / HARVEST CARD */}
      {actionPayload.type === 'interactive_claim_fees' && (() => {
        const claimPools = Array.isArray(data.claimPools) ? data.claimPools : []
        const poolCount = claimPools.length
        const isSingleScope = data.claimScope === 'single' && poolCount === 1
        const totalUsd = Number(data.totalClaimableUsd ?? 0)
        const hasValidTotal = Number.isFinite(totalUsd) && totalUsd > 0
        const formattedTotalUsd =
          !hasValidTotal
            ? '$0.00'
            : totalUsd < 0.0001
              ? '<$0.0001'
              : `$${totalUsd.toFixed(4)}`
        const estimatedFee = Number(data.estimatedFeeUsdc)
        const hasFeeEstimate = Number.isFinite(estimatedFee) && estimatedFee > 0

        // Aggregate total claimable token amounts across all eligible pools using exact BigInt units
        const decimalsForToken = (sym: string): number => {
          const upper = sym.toUpperCase()
          if (upper === 'CIRBTC') return 8
          if (upper === 'WETH' || upper === 'ETH') return 18
          return 6
        }
        const trimUnits = (units: bigint, decimals: number): string => {
          const raw = formatUnits(units, decimals)
          const [whole, frac = ''] = raw.split('.')
          const maxFrac = decimals >= 18 ? 8 : Math.min(decimals, 6)
          const trimmed = frac.slice(0, maxFrac).replace(/0+$/, '')
          return trimmed ? `${whole}.${trimmed}` : whole
        }
        const tokenTotals = new Map<string, { raw: bigint; decimals: number }>()
        const addTokenTotal = (symbol?: string, rawStr?: string) => {
          if (!symbol || !rawStr || !/^\d+$/.test(rawStr)) return
          const raw = BigInt(rawStr)
          if (raw <= 0n) return
          const existing = tokenTotals.get(symbol)
          if (existing) {
            existing.raw += raw
          } else {
            tokenTotals.set(symbol, { raw, decimals: decimalsForToken(symbol) })
          }
        }
        for (const item of claimPools) {
          addTokenTotal(item.tokenA, item.feeARaw)
          addTokenTotal(item.tokenB, item.feeBRaw)
        }
        const aggregatedCoins = Array.from(tokenTotals.entries()).map(([symbol, entry]) => ({
          symbol,
          decimal: trimUnits(entry.raw, entry.decimals),
        }))

        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="sky"
            dynamicWidth={aggregatedCoins.length >= 2}
            header={{
              icon: <Sparkles className={`w-4 h-4 ${accentIcon}`} />,
              title: isSingleScope ? `${claimPools[0].poolName} Fee Harvest` : 'Claim All Fees',
              subtitle: `${poolCount} ${poolCount === 1 ? 'Pool' : 'Pools'} Ready • Principal Stays Staked`,
            }}
            hero={
              <div className="text-xs select-text overflow-x-auto">
                <div className="select-text cursor-text">
                  <span className={`${eyebrowCls} block mb-1.5 select-text`}>
                    Total Claimable
                  </span>
                  {aggregatedCoins.length > 0 ? (
                    <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                      {aggregatedCoins.map((coin, idx) => (
                        <div key={coin.symbol} className="flex items-center gap-2 shrink-0">
                          {idx > 0 && (
                            <span
                              aria-hidden="true"
                              className={plusChipCls}
                            >
                              +
                            </span>
                          )}
                          <div className={`font-bold ${inkText} text-sm flex items-center gap-1.5 whitespace-nowrap select-text tabular-nums v2-tabular`}>
                            <CopilotTokenIcon surface={surface} symbol={coin.symbol} className="w-4 h-4 shrink-0" />
                            <span>{formatSubscriptZero(coin.decimal)}</span>
                            <span className={`text-[12px] ${inkText} font-bold`}>{coin.symbol}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className={`font-bold ${bodyText} text-base tabular-nums v2-tabular`}>
                      {formattedTotalUsd} USD
                    </div>
                  )}
                  <span className={`text-[10px] font-mono ${bodyText} block mt-1.5 tabular-nums v2-tabular`}>
                    ≈ {formattedTotalUsd} USD
                  </span>
                </div>
              </div>
            }
            details={
              <DetailRow
                surface={surface}
                label="Network Fee"
                value={hasFeeEstimate ? `~${estimatedFee.toFixed(5)} USDC` : 'Live estimate unavailable'}
                valueClassName={hasFeeEstimate ? undefined : warnText}
              />
            }
            primaryAction={{
              label:
                poolCount === 0
                  ? 'No Fees Ready'
                  : poolCount === 1
                    ? 'Confirm Claim Fees'
                    : `Confirm Claim All (${poolCount})`,
              icon: <Sparkles className={`w-3.5 h-3.5 ${primaryBtnIcon}`} />,
              onClick: () => onExecuteInline(message.id, actionPayload),
              disabled: poolCount === 0,
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
            secondaryAction={{
              label: 'Pools Page',
              onClick: () => {
                if (onNavigateToTab) onNavigateToTab('pools')
                onCloseDrawer()
              },
            }}
          />
        )
      })()}

      {/* 4.2d AMM LP REMOVE CARD */}
      {actionPayload.type === 'interactive_lp_remove' && (() => {
        const poolName = String(data.poolName || 'Arc AMM Pool')
        const tokenA = String(data.tokenA || 'USDC')
        const tokenB = String(data.tokenB || 'EURC')
        const lpTokenSymbol = String(data.lpTokenSymbol || `af-${tokenA}-${tokenB}`)
        const lpAmountDecimal = data.lpAmountDecimal ? String(data.lpAmountDecimal) : undefined
        const hasValidLpRaw =
          typeof data.lpAmountRaw === 'string' &&
          /^\d+$/.test(data.lpAmountRaw) &&
          BigInt(data.lpAmountRaw) > 0n
        const hasValidMinGuards =
          (typeof data.minOutARaw === 'string' && /^\d+$/.test(data.minOutARaw) && BigInt(data.minOutARaw) > 0n) ||
          (typeof data.minOutBRaw === 'string' && /^\d+$/.test(data.minOutBRaw) && BigInt(data.minOutBRaw) > 0n)
        const removePct =
          typeof data.removePercent === 'number' && Number.isFinite(data.removePercent)
            ? data.removePercent
            : undefined
        const pctLabel =
          removePct != null ? (removePct >= 99.99 ? '100%' : `${Number(removePct.toFixed(2))}%`) : 'LP'
        const estOutA = data.estimatedOutA ? String(data.estimatedOutA) : undefined
        const estOutB = data.estimatedOutB ? String(data.estimatedOutB) : undefined
        const minOutA = data.minOutA ? String(data.minOutA) : undefined
        const minOutB = data.minOutB ? String(data.minOutB) : undefined
        const estUsd = Number(data.estimatedWithdrawUsd ?? 0)
        const hasEstUsd = Number.isFinite(estUsd) && estUsd > 0
        const slippageBps =
          typeof data.slippageBps === 'number' && Number.isFinite(data.slippageBps)
            ? data.slippageBps
            : undefined
        const estimatedFee = Number(data.estimatedFeeUsdc)
        const hasFeeEstimate = Number.isFinite(estimatedFee) && estimatedFee > 0
        const slipWarn = highSlippageWarning(slippageBps)
        const warnings = slipWarn ? [slipWarn] : []
        const canConfirm = hasValidLpRaw && hasValidMinGuards && slippageBps !== undefined

        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="sky"
            dynamicWidth
            warnings={warnings}
            header={{
              icon: <Layers className={`w-4 h-4 ${accentIcon}`} />,
              title: `${poolName} Remove LP`,
              subtitle: `${pctLabel} of Position • ${lpTokenSymbol}`,
            }}
            hero={
              <div className="flex items-center justify-between gap-3 text-xs select-text overflow-x-auto">
                <div className="shrink-0 space-y-1.5 select-text cursor-text">
                  <span className={`${eyebrowCls} block select-text`}>
                    You Receive
                  </span>
                  <div className="flex items-center gap-2 flex-nowrap">
                    <div className={`font-bold ${inkText} text-sm flex items-center gap-1.5 whitespace-nowrap tabular-nums v2-tabular`}>
                      <CopilotTokenIcon surface={surface} symbol={tokenA} className="w-4 h-4 shrink-0" />
                      <span>{estOutA ? formatSubscriptZero(estOutA) : '—'}</span>
                      <span className={`text-[12px] ${inkText} font-bold`}>{tokenA}</span>
                    </div>
                    <span
                      aria-hidden="true"
                      className={plusChipCls}
                    >
                      +
                    </span>
                    <div className={`font-bold ${inkText} text-sm flex items-center gap-1.5 whitespace-nowrap tabular-nums v2-tabular`}>
                      <CopilotTokenIcon surface={surface} symbol={tokenB} className="w-4 h-4 shrink-0" />
                      <span>{estOutB ? formatSubscriptZero(estOutB) : '—'}</span>
                      <span className={`text-[12px] ${inkText} font-bold`}>{tokenB}</span>
                    </div>
                  </div>
                  {hasEstUsd && (
                    <span className={`text-[10px] font-mono ${mutedText} block tabular-nums v2-tabular`}>
                      ≈ ${estUsd.toFixed(2)} USD
                    </span>
                  )}
                </div>

                <div className={`h-10 w-px shrink-0 ${dividerCls}`} />

                <div className="shrink-0 whitespace-nowrap text-right select-text cursor-text">
                  <span className={`${eyebrowCls} block mb-1 select-text`}>
                    You Remove
                  </span>
                  <div className={`font-bold ${inkText} text-sm tabular-nums v2-tabular`}>
                    {lpAmountDecimal ? formatSubscriptZero(lpAmountDecimal) : '—'}
                  </div>
                  <span className={`text-[10px] font-mono ${accentText} block mt-0.5`}>
                    {lpTokenSymbol} ({pctLabel})
                  </span>
                </div>
              </div>
            }
            details={
              <>
                {minOutA && minOutB && (
                  <DetailRow
                    surface={surface}
                    label="Min. Received"
                    value={`${formatSubscriptZero(minOutA)} ${tokenA} + ${formatSubscriptZero(minOutB)} ${tokenB}`}
                  />
                )}
                <DetailRow
                  surface={surface}
                  label="Slippage Tolerance"
                  value={slippageBps === undefined ? 'Quote required' : `${slippageBps / 100}%`}
                />
                <DetailRow
                  surface={surface}
                  label="Network Fee"
                  value={hasFeeEstimate ? `~${estimatedFee.toFixed(5)} USDC` : 'Live estimate unavailable'}
                  valueClassName={hasFeeEstimate ? undefined : warnText}
                />
              </>
            }
            primaryAction={{
              label: !hasValidLpRaw ? 'Amount Required' : !hasValidMinGuards ? 'Quote Required' : 'Confirm Remove LP',
              icon: <Layers className={`w-3.5 h-3.5 ${primaryBtnIcon}`} />,
              onClick: () => onExecuteInline(message.id, actionPayload),
              disabled: !canConfirm,
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
            secondaryAction={{
              label: 'Pools Page',
              onClick: () => {
                if (onNavigateToTab) onNavigateToTab('pools')
                onCloseDrawer()
              },
            }}
          />
        )
      })()}

      {/* 4.2e YIELD VAULT WITHDRAW CARD */}
      {actionPayload.type === 'interactive_vault_withdraw' && (() => {
        const isPositiveRaw = (value: unknown) => typeof value === 'string' && /^\d+$/.test(value) && BigInt(value) > 0n
        const hasQuote = isPositiveRaw(data.sharesRaw) && isPositiveRaw(data.minAssetsRaw)
        const slippageBps = Number.isFinite(data.slippageBps) ? Number(data.slippageBps) : undefined
        const slipWarn = highSlippageWarning(slippageBps)
        const estimatedFee = Number(data.estimatedFeeUsdc)
        const hasFeeEstimate = Number.isFinite(estimatedFee) && estimatedFee > 0

        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="sky"
            warnings={slipWarn ? [slipWarn] : []}
            header={{
              icon: <Coins className={`w-4 h-4 ${accentIcon}`} />,
              title: 'Yield Vault Withdrawal',
              subtitle: 'Arc • To your connected wallet',
            }}
            hero={
              <div className="flex items-center justify-between gap-3 text-xs select-text">
                <div className="flex-1 min-w-0 select-text cursor-text">
                  <span className={`${eyebrowCls} block mb-1 select-text`}>
                    You Receive
                  </span>
                  <div className={`font-bold ${inkText} text-sm flex items-center gap-1.5 tabular-nums v2-tabular`}>
                    <CopilotTokenIcon surface={surface} symbol="USDC" className="w-4 h-4 shrink-0" />
                    <span className="truncate">{hasQuote ? `~${formatSubscriptZero(data.amountDecimal)}` : 'Quote required'}</span>
                    <span className={`text-[12px] ${inkText} font-bold`}>USDC</span>
                  </div>
                </div>
                <div className={`h-9 w-px shrink-0 ${dividerCls}`} />
                <div className="flex-1 min-w-0 text-right select-text cursor-text">
                  <span className={`${eyebrowCls} block mb-1 select-text`}>
                    Shares Redeemed
                  </span>
                  <div className={`font-bold ${inkText} text-sm tabular-nums v2-tabular truncate`}>
                    {hasQuote ? formatSubscriptZero(data.sharesDecimal) : '—'}
                  </div>
                  <span className={`text-[10px] font-mono ${accentText} block mt-0.5`}>af-USDC</span>
                </div>
              </div>
            }
            details={
              <>
                {hasQuote && (
                  <>
                    <DetailRow
                      surface={surface}
                      label="Vault Position"
                      value={`${formatSubscriptZero(data.positionUsdc)} USDC`}
                    />
                    <DetailRow surface={surface} label="Share of Position" value={`${data.withdrawPercent}%`} />
                    <DetailRow
                      surface={surface}
                      label="Minimum Received"
                      value={`${formatSubscriptZero(data.minAssets)} USDC`}
                    />
                  </>
                )}
                <DetailRow surface={surface} label="Slippage Tolerance" value={slippageBps === undefined ? 'Quote required' : `${slippageBps / 100}%`} />
                <DetailRow
                  surface={surface}
                  label="Network Fee"
                  value={hasFeeEstimate ? `~${estimatedFee.toFixed(5)} USDC` : 'Live estimate unavailable'}
                  valueClassName={hasFeeEstimate ? undefined : warnText}
                />
              </>
            }
            primaryAction={{
              label: hasQuote && slippageBps !== undefined ? 'Confirm Withdrawal' : 'Quote Required',
              icon: <Coins className={`w-3.5 h-3.5 ${primaryBtnIcon}`} />,
              onClick: () => onExecuteInline(message.id, actionPayload),
              disabled: !hasQuote || slippageBps === undefined,
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
            secondaryAction={{
              label: 'Pools Page',
              onClick: () => {
                if (onNavigateToTab) onNavigateToTab('pools')
                onCloseDrawer()
              },
            }}
          />
        )
      })()}

      {/* 4.3 BRIDGE ACTION CARD */}
      {(actionPayload.type === 'interactive_bridge' || actionPayload.type === 'bridge') && (() => {
        const bridgeAmount = Number(data.amount)
        const hasValidBridgeAmount = Number.isFinite(bridgeAmount) && bridgeAmount > 0
        const fromChain = data.fromChain || 'Arc'
        const toChain = data.toChain || defaultBridgeDestLabel
        const bridgeToken = String(data.tokenSymbol || data.token || data.fromToken || 'USDC')
        const fiat = formatFiatEstimate(data.amount, bridgeToken, tokenPrices)
        // Without a named recipient the bridge pays the connected wallet; the card says which one it is.
        const bridgeRecipient = String(data.recipient || walletAddress || '')
        const paysOwnWallet =
          !data.recipient || bridgeRecipient.toLowerCase() === String(walletAddress || '').toLowerCase()
        const shortRecipient = bridgeRecipient ? `${bridgeRecipient.slice(0, 8)}...${bridgeRecipient.slice(-6)}` : ''
        const sourceKey = findNetworkKey(String(fromChain), effectiveMode)
        const sourceGasAmount =
          typeof data.sourceGasAmount === 'number' && Number.isFinite(data.sourceGasAmount) && data.sourceGasAmount > 0
            ? data.sourceGasAmount
            : null
        const sourceGasLabel =
          typeof data.sourceGasLabel === 'string' && data.sourceGasLabel.trim()
            ? data.sourceGasLabel.trim()
            : null
        const forwardingFeeUsdc =
          typeof data.forwardingFeeUsdc === 'string' && data.forwardingFeeUsdc.trim()
            ? data.forwardingFeeUsdc.trim()
            : null
        const bridgeFee = getCopilotBridgeFee({
          amount: bridgeAmount,
          sourceIsArcTestnet: sourceKey === 'Arc_Testnet',
          authSource,
          networkMode: effectiveMode,
        })
        const sourceNativeSymbol = (sourceKey ? getNetwork(sourceKey)?.nativeCurrency?.symbol : undefined) || 'USDC'
        const bridgeFeeSummary = summarizeBridgeFees({
          sourceGasLabel,
          sourceGasAmount,
          sourceNativeSymbol,
          forwardingFeeUsdc,
          protocolFeeUsdc: bridgeFee.usdc,
          protocolFeeCertain: bridgeFee.certain,
          hasValidAmount: hasValidBridgeAmount,
        })
        const warnings = bridgeActionWarnings({
          recipient: paysOwnWallet ? undefined : bridgeRecipient,
          savedAddresses: getSavedRecipients('all', undefined, walletAddress).map((entry) => entry.address),
          amount: Number(data.amount),
          balances: availableBalances,
        })

        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="sky"
            warnings={warnings}
            header={{
              icon: <Globe className={`w-4 h-4 ${accentIcon}`} />,
              title: 'Cross-Chain Bridge',
              subtitle: 'Circle CCTP • Burn & Mint Route',
            }}
            hero={
              <div className="flex items-center justify-between gap-2 select-text">
                <div className="select-text">
                  <span className={`${eyebrowCls} block select-text`}>
                    Bridge Amount
                  </span>
                </div>
                <div className="text-right select-text cursor-text">
                  <div className="flex items-center justify-end gap-1.5 select-text v2-tabular">
                    <CopilotTokenIcon surface={surface} symbol={bridgeToken} className="w-4 h-4 shrink-0" />
                    <span className={`font-bold ${inkText} text-[12px] tracking-tight select-text`}>
                      {hasValidBridgeAmount ? formatSubscriptZero(data.amount) : 'Amount unavailable'}
                    </span>
                    <span className={`text-[12px] font-bold ${inkText} select-text`}>{bridgeToken}</span>
                  </div>
                  {fiat && (
                    <span className={`${monoMutedCls} block mt-0.5 select-text`}>
                      {fiat}
                    </span>
                  )}
                </div>
              </div>
            }
            details={
              <>
                <DetailRow
                  surface={surface}
                  label="Bridge Route"
                  value={
                    <span className="inline-flex items-center gap-1.5 select-text">
                      <span className="inline-flex items-center gap-1 select-text">
                        <span className={`w-3.5 h-3.5 ${chainIconWrapCls}`}>
                          <ChainIcon chainKeyOrIconId={fromChain} size={20} className="w-4 h-4" />
                        </span>
                        <span>{fromChain}</span>
                      </span>
                      <span className={`${accentIcon} select-none`}>➔</span>
                      <span className="inline-flex items-center gap-1 select-text">
                        <span className={`w-3.5 h-3.5 ${chainIconWrapCls}`}>
                          <ChainIcon chainKeyOrIconId={toChain} size={20} className="w-4 h-4" />
                        </span>
                        <span>{toChain}</span>
                      </span>
                    </span>
                  }
                />
                <DetailRow
                  surface={surface}
                  label="Recipient"
                  value={renderRecipientValue(bridgeRecipient, shortRecipient)}
                />
                <DetailRow
                  surface={surface}
                  label="Transfer Speed"
                  // Both wallet routes ask Circle for a Fast Transfer; how long that takes depends on the source.
                  value={sourceKey ? getBridgeEtaBaseline({ mode: 'direct', speed: 'FAST', sourceChain: sourceKey }).label : '—'}
                />
                <DetailRow
                  surface={surface}
                  label="Total Fee"
                  value={
                    <Tooltip
                      portal
                      surface={surface}
                      position="top"
                      align="end"
                      maxWidth={260}
                      content={
                        <div className="min-w-[190px] space-y-1.5 text-left">
                          {bridgeFeeSummary.rows.map((row) => (
                            <div
                              key={row.label}
                              className="flex items-center justify-between gap-4 text-[11px] font-medium text-[var(--v2-ink-muted)]"
                            >
                              <span className="shrink-0">{row.label}</span>
                              <span className="text-[var(--v2-ink)] v2-tabular">
                                {row.value}
                              </span>
                            </div>
                          ))}
                        </div>
                      }
                    >
                      <span
                        tabIndex={0}
                        className="inline-flex items-center justify-end gap-1.5 select-text cursor-help rounded-sm border-b border-dotted border-current/40 v2-focus-ring"
                      >
                        <span className={`w-4 h-4 ${chainIconWrapCls}`}>
                          <ChainIcon chainKeyOrIconId={fromChain} size={16} className="w-4 h-4" />
                        </span>
                        <span>{bridgeFeeSummary.totalLabel}</span>
                      </span>
                    </Tooltip>
                  }
                  valueClassName={bridgeFeeSummary.totalLabel === 'Unavailable' ? warnText : undefined}
                />
              </>
            }
            primaryAction={{
              label: hasValidBridgeAmount ? 'Confirm Bridge' : 'Amount Required',
              icon: <Globe className={`w-3.5 h-3.5 ${primaryBtnIcon}`} />,
              onClick: () => onExecuteInline(message.id, actionPayload),
              disabled: !hasValidBridgeAmount,
              title: !hasValidBridgeAmount
                ? 'A valid explicit amount is required before confirming this bridge.'
                : undefined,
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
            secondaryAction={{
              label: 'Bridge Page',
              onClick: () => {
                if (onNavigateToTab) onNavigateToTab('bridge')
                onCloseDrawer()
              },
            }}
          />
        )
      })()}

      {/* 4.4 SEND ACTION CARD */}
      {(actionPayload.type === 'interactive_send' || actionPayload.type === 'send') && (() => {
        const sendAmount = Number(data.amount)
        const hasValidSendAmount = Number.isFinite(sendAmount) && sendAmount > 0
        const tokenSymbol = data.tokenSymbol || data.token || 'USDC'
        const fiat = formatFiatEstimate(data.amount, tokenSymbol, tokenPrices)
        const fullRecipient = String(data.recipient || data.recipientAddress || data.to || '')
        const displayRecipient = fullRecipient.length > 14
          ? `${fullRecipient.slice(0, 8)}...${fullRecipient.slice(-6)}`
          : fullRecipient
        const hasMemo = Boolean(data.memo && String(data.memo).trim().length > 0)
        const networkName = String(data.network || data.chain || 'Arc')
        const isArc = !data.network || /arc/i.test(networkName)

        const feeString = data.networkFee
          ? String(data.networkFee)
          : !isArc
          ? 'Shown in your wallet'
          : data.estimatedFeeUsdc
          ? String(data.estimatedFeeUsdc).startsWith('~')
            ? String(data.estimatedFeeUsdc)
            : `~${data.estimatedFeeUsdc} USDC`
          : `~${arcTransferFeeFallbackUsdc(tokenSymbol, hasMemo)} USDC`

        // ARC-025: the recipient and the amount are the two things a user gets wrong (or is
        // tricked into) on a one-click transfer, so both are checked against local evidence.
        const warnings = sendActionWarnings({
          amount: sendAmount,
          tokenSymbol,
          recipient: fullRecipient,
          savedAddresses: getSavedRecipients('all', undefined, walletAddress).map((entry) => entry.address),
          // On Testnet the known balances are Arc's, which say nothing about a transfer on another chain.
          balances: isArc || effectiveMode === 'mainnet' ? availableBalances : null,
        })

        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="sky"
            warnings={warnings}
            header={{
              icon: <ArrowUpRight className={`w-4 h-4 ${accentIcon}`} />,
              title: 'Token Transfer',
              // Outside Arc the sender pays gas in that chain's own coin, and finality is that chain's.
              // Passkey wallets may have gas sponsored by Circle, so no payer is claimed for them.
              subtitle: authSource === 'passkey' ? networkName : `${networkName} • ${isArc ? 'Network gas paid in USDC' : 'You pay network gas'}`,
            }}
            hero={
              <div className="flex items-center justify-between gap-2 select-text">
                <div className="select-text">
                  <span className={`${eyebrowCls} block select-text`}>
                    Send Amount
                  </span>
                </div>
                <div className="text-right select-text cursor-text">
                  <div className="flex items-center justify-end gap-1.5 select-text v2-tabular">
                    <CopilotTokenIcon surface={surface} symbol={tokenSymbol} className="w-4 h-4 shrink-0" />
                    <span className={`font-bold ${inkText} text-[12px] tracking-tight select-text`}>
                      {hasValidSendAmount ? formatSubscriptZero(data.amount) : 'Amount unavailable'}
                    </span>
                    <span className={`text-[12px] font-bold ${inkText} select-text`}>
                      {tokenSymbol}
                    </span>
                  </div>
                  {fiat && (
                    <span className={`${monoMutedCls} block mt-0.5 select-text`}>
                      {fiat}
                    </span>
                  )}
                </div>
              </div>
            }
            details={
              <>
                <DetailRow
                  surface={surface}
                  label="Recipient"
                  value={renderRecipientValue(fullRecipient, displayRecipient)}
                />

                {hasMemo && (
                  <DetailRow
                    surface={surface}
                    label="Memo"
                    value={`"${data.memo}"`}
                  />
                )}
                <DetailRow
                  surface={surface}
                  label="Network Fee"
                  value={
                    <span className="inline-flex items-center justify-end gap-1.5 select-text">
                      <span className={`w-4 h-4 ${chainIconWrapCls}`} title={networkName}>
                        <ChainIcon chainKeyOrIconId={networkName} size={16} className="w-4 h-4" />
                      </span>
                      <span>{feeString}</span>
                    </span>
                  }
                />
                <DetailRow
                  surface={surface}
                  label="Finality"
                  value={isArc ? 'Instant (< 1s)' : 'Unknown (varies by network)'}
                />
              </>
            }
            primaryAction={{
              label: isExecutingInline ? 'Sending…' : hasValidSendAmount ? 'Confirm Transfer' : 'Amount Required',
              icon: <ArrowUpRight className="w-4 h-4" />,
              onClick: () => onExecuteInline(message.id, actionPayload),
              disabled: isExecutingInline || !hasValidSendAmount,
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
            secondaryAction={{
              label: 'Send Page',
              onClick: () => {
                if (onNavigateToTab) onNavigateToTab('send')
                onCloseDrawer()
              },
            }}
          />
        )
      })()}

      {/* 4.5 CONFIGURE SESSION SETTINGS CARD */}
      {actionPayload.type === 'configure_session' && (
        <ActionCardShell
          surface={surface}
          language={message.language}
          accentColor="sky"
          header={{
            icon: <Settings className={`w-4 h-4 ${accentIcon}`} />,
            title: 'Session Key Authorization',
            subtitle: 'Smart Account Policy • Autonomous Limits',
          }}
          primaryAction={{
            label: actionPayload.title || 'Open Session Settings',
            icon: <Settings className="w-3.5 h-3.5 text-white" />,
            onClick: () => {
              if (onOpenSessionSettings) {
                onOpenSessionSettings()
              } else {
                window.dispatchEvent(new CustomEvent('arcis_open_session_modal'))
              }
            },
            gradient: primaryBtnGradient,
          }}
        />
      )}

      {/* 4.6 UNSUPPORTED BRIDGE ASSET ERROR CARD */}
      {actionPayload.type === 'unsupported_bridge' && (() => {
        const tokenName = data.token || 'Asset'
        return (
          <div className="p-3.5 rounded-2xl border space-y-2.5 select-text bg-[var(--v2-danger-soft)]/55 border-[var(--v2-danger)]/25 selection:bg-[#C81E1E]/15 selection:text-[var(--v2-ink)]">
            <div className="flex items-center justify-between text-xs font-bold text-[var(--v2-danger)]">
              <div className="flex items-center gap-1.5 select-text cursor-text">
                <AlertCircle className="w-4 h-4 select-none shrink-0 text-[var(--v2-danger)]" />
                <span className="select-text">{actionPayload.title || 'Unsupported Bridge Asset'}</span>
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded uppercase border bg-[var(--v2-danger-soft)] border-[var(--v2-danger)]/25 text-[var(--v2-danger)]">
                USDC ONLY
              </span>
            </div>

            <div
              className="rounded-xl border px-3 divide-y bg-[var(--v2-surface-solid)] border-[var(--v2-border)] divide-[var(--v2-border)]"
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              <DetailRow
                surface={surface}
                label="Requested Asset"
                value={
                  <span className="inline-flex items-center gap-1.5">
                    <CopilotTokenIcon surface={surface} symbol={tokenName} className="w-3.5 h-3.5 object-contain inline-block" />
                    {tokenName}
                  </span>
                }
              />
              <DetailRow
                surface={surface}
                label="Copilot Protocol"
                value="Circle CCTP (USDC Only)"
                valueClassName="text-[var(--v2-danger)]"
              />
              <DetailRow
                surface={surface}
                label="Multi-Asset Route"
                value="CCTP-X (Manual Bridge Tab)"
                valueClassName={mainnetText}
              />
            </div>

            <p className="text-xs leading-relaxed select-text cursor-text text-[var(--v2-ink-muted)]">
              {data.reason || `Ask Arco currently supports bridging for USDC only. To bridge ${tokenName}, please use the manual Bridge tab.`}
            </p>

            <button
              type="button"
              onClick={() => {
                if (onNavigateToTab) onNavigateToTab('bridge')
                onCloseDrawer()
              }}
              className="w-full py-2.5 px-3 rounded-full border text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1.5 select-none bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-danger-soft)] border-[var(--v2-danger)]/35 text-[var(--v2-danger)] active:scale-[0.99] v2-focus-ring"
            >
              <span>Open Bridge Page</span>
              <ArrowRight className="w-3.5 h-3.5 text-[var(--v2-danger)]" />
            </button>
          </div>
        )
      })()}

      {/* 4.7 MAINNET EARN PREVIEW CARD (Read-only deep-link to official Earn modal) */}
      {actionPayload.type === 'interactive_earn_preview' && (() => {
        const asset = String(data.asset || 'USDC')
        const protocol = String(data.protocol || 'Vault').toUpperCase()
        const mode = data.mode === 'withdraw' ? 'withdraw' : 'deposit'
        const apyPct = Number(data.apyPct)
        const amountStr = typeof data.amountDecimal === 'string' && data.amountDecimal
          ? data.amountDecimal
          : data.amount != null
            ? String(data.amount)
            : undefined
        const vaultOptions = Array.isArray(data.vaultOptions)
          ? (data.vaultOptions as EarnVaultOption[])
          : []
        if (mode === 'deposit' && vaultOptions.length > 1) {
          return (
            <EarnVaultPickerCard
              surface={surface}
              language={message.language}
              title={actionPayload.title || `Choose ${asset} Earn Vault`}
              asset={asset}
              amountStr={amountStr}
              options={vaultOptions}
              primaryBtnGradient={primaryBtnGradient}
              primaryBtnStyle={primaryBtnStyle}
              onSelectVault={(opt) => {
                onNavigateToTab?.('pools', {
                  poolsPrefill: {
                    subTab: 'earn',
                    mode: 'deposit',
                    targetId: opt.targetId,
                    protocol: opt.protocol.toUpperCase() || undefined,
                    asset: opt.asset,
                    amount: amountStr,
                  },
                })
                onCloseDrawer()
              }}
              onBrowseAll={() => {
                onNavigateToTab?.('pools', {
                  poolsPrefill: {
                    subTab: 'earn',
                    mode: 'deposit',
                    asset,
                    amount: amountStr,
                  },
                })
                onCloseDrawer()
              }}
            />
          )
        }
        const estYearly = Number(data.estimatedYieldYearly)
        const hasValidApy = data.apyPct != null && Number.isFinite(apyPct)
        const isCircleGuarded = Boolean(data.circleGuarded || data.circleSentinel)
        const protocolLabel = formatProtocolLabel(protocol)
        const networkFeeLabel =
          typeof data.networkFeeLabel === 'string' && data.networkFeeLabel.trim()
            ? data.networkFeeLabel.trim()
            : null
        // Mainnet Earn cards price through verified Arc oracle / vault prices, never a flat $1 USDC assumption.
        const earnUnitPrice =
          typeof data.assetPriceUsd === 'number' && Number.isFinite(data.assetPriceUsd) && data.assetPriceUsd > 0
            ? data.assetPriceUsd
            : null
        const earnAmountNum = amountStr ? Number(amountStr) : Number.NaN
        const earnFiatUsd =
          Number.isFinite(earnAmountNum) && earnAmountNum > 0
            ? resolveUsdValue(earnAmountNum, data.assetAddress, earnUnitPrice === null ? tokenPrices : null, earnUnitPrice)
            : null
        const fiat =
          earnFiatUsd !== null
            ? earnFiatUsd > 0 && earnFiatUsd < 0.01
              ? '<$0.01 USD'
              : `≈ ${formatCompactUsd(earnFiatUsd)} USD`
            : undefined
        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="emerald"
            header={{
              icon: <Sparkles className={`w-4 h-4 ${mainnetText}`} />,
              title: String(data.vaultName || actionPayload.title || 'Earn'),
              ...(isCircleGuarded
                ? {
                    titleBadge: (
                      <span title="Circle Sentinel Guarded" className="inline-flex shrink-0">
                        <img
                          src={CircleIcon}
                          alt="Circle Sentinel Guarded"
                          className="w-3.5 h-3.5 object-contain"
                        />
                      </span>
                    ),
                  }
                : {}),
              subtitle: `${protocolLabel} • Vault Preview`,
            }}
            hero={
              <div className="flex items-center justify-between gap-2 select-text">
                <div className="select-text">
                  <span className={`${eyebrowCls} block select-text`}>
                    {mode === 'withdraw' ? 'Withdraw Amount' : 'Deposit Amount'}
                  </span>
                </div>
                <div className="text-right select-text cursor-text">
                  <div className="flex items-center justify-end gap-1.5 select-text v2-tabular">
                    <CopilotTokenIcon surface={surface} symbol={asset} className="w-4 h-4 shrink-0" />
                    <span className={`font-bold ${inkText} text-[12px] tracking-tight select-text`}>
                      {amountStr ? formatSubscriptZero(amountStr) : asset}
                    </span>
                    {amountStr && (
                      <span className={`text-[12px] font-bold ${inkText} select-text`}>
                        {asset}
                      </span>
                    )}
                  </div>
                  {fiat && (
                    <span className={`${monoMutedCls} block mt-0.5 select-text`}>
                      {fiat}
                    </span>
                  )}
                </div>
              </div>
            }
            details={
              <>
                <DetailRow
                  surface={surface}
                  label="Protocol"
                  value={
                    <span className="inline-flex items-center justify-end gap-1.5 select-text">
                      <ProtocolIcon protocol={protocol} size={12} className="shrink-0" />
                      <span>{protocolLabel}</span>
                    </span>
                  }
                />
                <DetailRow
                  surface={surface}
                  label="TVL"
                  value={formatCompactUsd(typeof data.totalDepositsUsd === 'number' ? data.totalDepositsUsd : undefined)}
                />
                <DetailRow
                  surface={surface}
                  label="APY"
                  value={hasValidApy ? `${apyPct.toFixed(2)}% variable` : 'Unavailable'}
                  valueClassName={hasValidApy ? (apyPct < 0 ? 'text-[var(--v2-danger)]' : mainnetText) : undefined}
                />
                {data.positionFormatted && <DetailRow surface={surface} label="Your position" value={`${data.positionFormatted} ${asset}`} />}
                {data.onlyCollateral && <DetailRow surface={surface} label="Loan safety" value="Health Factor checked in the window" />}
                {Number.isFinite(estYearly) && estYearly > 0 && (
                  <DetailRow surface={surface} label="Est. yearly native yield" value={`+${estYearly.toLocaleString("en-US", { maximumSignificantDigits: 6 })} ${asset}`} valueClassName={mainnetText} />
                )}
                <DetailRow
                  surface={surface}
                  label="Network Fee"
                  value={
                    <span className="inline-flex items-center justify-end gap-1.5 select-text">
                      <span className={`w-4 h-4 ${chainIconWrapCls}`} title="Arc">
                        <ChainIcon chainKeyOrIconId="Arc" size={16} className="w-4 h-4" />
                      </span>
                      <span>{networkFeeLabel ?? 'Unavailable'}</span>
                    </span>
                  }
                  valueClassName={networkFeeLabel ? undefined : warnText}
                />
              </>
            }
            primaryAction={{
              label: mode === 'withdraw' ? 'Open in Earn (Withdraw)' : 'Open in Earn',
              icon: <ArrowRight className="w-4 h-4" />,
              onClick: () => {
                onNavigateToTab?.('pools', { poolsPrefill: poolsPrefillFor(actionPayload) })
                onCloseDrawer()
              },
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
          />
        )
      })()}

      {/* 4.8 MAINNET BORROW PREVIEW CARD (Read-only deep-link to official Borrow modal) */}
      {actionPayload.type === 'interactive_borrow_preview' && (() => {
        const asset = String(data.asset || 'USDC')
        const collateral = data.collateral ? String(data.collateral) : undefined
        const protocol = String(data.protocol || 'Market').toUpperCase()
        const mode = data.mode === 'repay' ? 'repay' : 'borrow'
        const borrowAprPct = Number(data.borrowAprPct)
        const hasApr = Number.isFinite(borrowAprPct)
        const lltvPct = Number(data.lltvPct)
        const addsCollateral = Boolean(data.addsCollateral)
        const collateralAmount = typeof data.collateralAmount === 'string' ? data.collateralAmount : undefined
        const amountStr = data.amount != null ? String(data.amount) : undefined
        const heroToken = addsCollateral ? collateral ?? 'Collateral' : asset
        const heroAmount = addsCollateral ? collateralAmount : amountStr
        const protocolLabel = formatProtocolLabel(protocol)
        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="sky"
            header={{
              icon: <Layers className={`w-4 h-4 ${accentIcon}`} />,
              title: String(actionPayload.title || `${collateral ? `${collateral} / ` : ''}${asset} Borrow`),
              subtitle: `${protocolLabel} • Market Preview`,
            }}
            hero={
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  {(!addsCollateral || collateral) && <CopilotTokenIcon surface={surface} symbol={heroToken} className="w-5 h-5 shrink-0" />}
                  <span className={`font-bold ${inkText} text-sm v2-tabular`}>
                    {heroAmount ? `${heroAmount} ${heroToken}` : heroToken}
                  </span>
                </div>
                <span className={`font-mono font-bold ${accentText} tabular-nums v2-tabular`}>
                  {/* Collateral earns nothing here: the rate is what a later loan costs. */}
                  {hasApr ? `${borrowAprPct.toFixed(2)}% ${addsCollateral ? 'loan APY' : 'variable APY'}` : 'APY unavailable'}
                </span>
              </div>
            }
            details={
              <>
                <DetailRow
                  surface={surface}
                  label="Protocol"
                  value={
                    <span className="inline-flex items-center justify-end gap-1.5 select-text">
                      <ProtocolIcon protocol={protocol} size={12} className="shrink-0" />
                      <span>{protocolLabel}</span>
                    </span>
                  }
                />
                {data.spokeName && <DetailRow surface={surface} label="Spoke" value={String(data.spokeName)} />}
                {collateral && !addsCollateral && (
                  <DetailRow surface={surface} label="Collateral" value={collateralAmount ? `${collateralAmount} ${collateral}` : collateral} />
                )}
                {addsCollateral && !collateral && <DetailRow surface={surface} label="Accepted" value={String(data.acceptedCollateral || '')} />}
                {addsCollateral && <DetailRow surface={surface} label="Market" value={`${asset} loans`} />}
                {addsCollateral && <DetailRow surface={surface} label="In the window" value="1. Collateral  2. Loan (optional)" />}
                {!addsCollateral && mode === 'borrow' && amountStr && (
                  <DetailRow surface={surface} label="Loan size" value="Set by the collateral you enter" />
                )}
                {data.cfRangeLabel ? (
                  <DetailRow surface={surface} label="Collateral Factor" value={String(data.cfRangeLabel)} />
                ) : Number.isFinite(lltvPct) && lltvPct > 0 ? (
                  <DetailRow
                    surface={surface}
                    label={protocol === 'AAVE' ? 'Collateral Factor' : 'LLTV'}
                    value={`${lltvPct.toFixed(2)}%`}
                  />
                ) : null}
                {data.liquidityFormatted && (
                  <DetailRow surface={surface} label="Available Liquidity" value={String(data.liquidityFormatted)} />
                )}
                <DetailRow
                  surface={surface}
                  label="Risk & Signing"
                  value="Health Factor & signature in Borrow modal"
                />
              </>
            }
            primaryAction={{
              label: mode === 'repay' ? 'Open in Borrow (Repay)' : addsCollateral ? 'Open in Borrow (Collateral)' : 'Open in Borrow',
              icon: <ArrowRight className="w-4 h-4" />,
              onClick: () => {
                onNavigateToTab?.('pools', { poolsPrefill: poolsPrefillFor(actionPayload) })
                onCloseDrawer()
              },
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
          />
        )
      })()}

      {/* 4.9 GATEWAY CARD: the button opens the tab with the form filled in; the user signs there */}
      {actionPayload.type === 'gateway_preview' && (() => {
        const { tab, gatewayPrefill } = gatewayPrefillFor(actionPayload)
        const isSpend = gatewayPrefill.action === 'spend'
        const recipient = gatewayPrefill.recipient
        const network = String(data.network || gatewayPrefill.chainKey)
        const problem = gatewayPrefillProblem(gatewayPrefill, { networkMode: networkMode ?? gatewayPrefill.networkMode, authSource, walletAddress })
        const newRecipient = isSpend && !gatewayPrefill.toOwnWallet
          ? sendActionWarnings({ recipient, savedAddresses: getSavedRecipients('all', undefined, walletAddress).map((entry) => entry.address), balances: null })
          : []
        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="sky"
            header={{
              icon: <Layers className={`w-4 h-4 ${accentIcon}`} />,
              title: actionPayload.title,
              subtitle: 'Circle Gateway • Arc',
            }}
            hero={
              <div className="flex items-center gap-2">
                <CopilotTokenIcon surface={surface} symbol="USDC" className="w-5 h-5 shrink-0" />
                <span className={`font-bold ${inkText} text-sm tabular-nums v2-tabular`}>
                  {gatewayPrefill.amount ? `${gatewayPrefill.amount} USDC` : 'USDC'}
                </span>
              </div>
            }
            details={
              <>
                {!gatewayPrefill.amount && <DetailRow surface={surface} label="Amount" value={`Enter it in the ${isSpend ? 'Send' : 'Unified Balance'} tab`} />}
                <DetailRow surface={surface} label="From" value={isSpend ? 'Gateway balance' : `Your wallet on ${network}`} />
                <DetailRow surface={surface} label="To" value={isSpend ? network : 'Gateway balance'} />
                {recipient && (
                  <DetailRow
                    surface={surface}
                    label={gatewayPrefill.toOwnWallet ? 'Your wallet' : 'Recipient'}
                    value={<span title={recipient}>{`${recipient.slice(0, 6)}...${recipient.slice(-4)}`}</span>}
                  />
                )}
                <DetailRow surface={surface} label="Fee" value="Shown in the tab before you sign" />
                {!isSpend && <DetailRow surface={surface} label="Usable" value="After the network confirms the deposit" />}
              </>
            }
            warnings={problem ? [{ code: 'gateway-blocked', message: problem }] : newRecipient}
            primaryAction={{
              label: isSpend ? 'Open in Send' : 'Open in Unified Balance',
              icon: <ArrowRight className="w-4 h-4" />,
              onClick: () => {
                onNavigateToTab?.(tab, { gatewayPrefill })
                onCloseDrawer()
              },
              disabled: Boolean(problem),
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
          />
        )
      })()}

      {/* 4.10 EURC / WETH / cirBTC BRIDGE CARD: the button opens the Bridge tab filled in; the user signs there */}
      {actionPayload.type === 'bridge_preview' && (() => {
        const bridgePrefill = bridgePrefillFor(actionPayload)
        const { token, amount, recipient } = bridgePrefill
        const problem = bridgePrefillProblem(bridgePrefill, { networkMode: networkMode ?? bridgePrefill.networkMode, authSource })
        const paysOwnWallet = !recipient || recipient.toLowerCase() === String(walletAddress || '').toLowerCase()
        const paidAddress = recipient || (authSource === 'passkey' ? '' : walletAddress)
        const newRecipient = paysOwnWallet
          ? []
          : sendActionWarnings({ recipient, savedAddresses: getSavedRecipients('all', undefined, walletAddress).map((entry) => entry.address), balances: null })
        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="sky"
            header={{
              icon: <Globe className={`w-4 h-4 ${accentIcon}`} />,
              title: actionPayload.title,
              subtitle: 'Circle CCTP • Arc',
            }}
            hero={
              <div className="flex items-center gap-2">
                <CopilotTokenIcon surface={surface} symbol={token} className="w-5 h-5 shrink-0" />
                <span className={`font-bold ${inkText} text-sm tabular-nums v2-tabular`}>{amount ? `${amount} ${token}` : token}</span>
              </div>
            }
            details={
              <>
                {!amount && <DetailRow surface={surface} label="Amount" value="Enter it in the Bridge tab" />}
                <DetailRow surface={surface} label="From" value={String(data.fromChain)} />
                <DetailRow surface={surface} label="To" value={String(data.toChain)} />
                {token === 'ETH' && <DetailRow surface={surface} label="Arrives as" value="WETH (wrapped first)" />}
                {paidAddress ? (
                  <DetailRow
                    surface={surface}
                    label={paysOwnWallet ? 'Your wallet' : 'Recipient'}
                    value={<span title={paidAddress}>{`${paidAddress.slice(0, 6)}...${paidAddress.slice(-4)}`}</span>}
                  />
                ) : (
                  <DetailRow surface={surface} label="Recipient" value={authSource === 'passkey' ? 'Enter it in the Bridge tab' : 'Your wallet, once connected'} />
                )}
                <DetailRow surface={surface} label="Fee" value="Shown in the tab before you sign" />
              </>
            }
            warnings={problem ? [{ code: 'bridge-blocked', message: problem }] : newRecipient}
            primaryAction={{
              label: 'Open in Bridge',
              icon: <ArrowRight className="w-4 h-4" />,
              onClick: () => {
                onNavigateToTab?.('bridge', { bridgePrefill })
                onCloseDrawer()
              },
              disabled: Boolean(problem),
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
          />
        )
      })()}

      {/* 4.11 TRANSFER LIST: every recipient with its own amount; each opens the Send tab filled in and is signed there */}
      {actionPayload.type === 'transfer_list' && (() => {
        const prefills = sendPrefillsFor(actionPayload)
        const token = String(data.tokenSymbol)
        const openedKey = (recipient: string) => `${message.id}:${recipient.toLowerCase()}`
        const isOpened = (recipient: string) => openedTransfers.has(openedKey(recipient))
        const next = prefills.findIndex((prefill) => !isOpened(prefill.recipient))
        const problem = prefills
          .map((prefill) => sendPrefillProblem(prefill, { networkMode: networkMode ?? prefill.networkMode, authSource, walletAddress }))
          .find(Boolean)
        const saved = getSavedRecipients('all', undefined, walletAddress)
        const newCount = prefills.filter(({ recipient }) => !saved.some((entry) => areAddressesEqual(entry.address, recipient))).length
        const open = (index: number) => {
          openedTransfers.add(openedKey(prefills[index].recipient))
          onNavigateToTab?.('send', { sendPrefill: prefills[index] })
          onCloseDrawer()
        }
        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="sky"
            header={{
              icon: <ArrowUpRight className={`w-4 h-4 ${accentIcon}`} />,
              title: actionPayload.title,
              subtitle: `${prefills.length} transfers • ${data.network}`,
            }}
            hero={
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[11px] font-medium ${mutedText}`}>Total</span>
                <span className="flex items-center gap-1.5">
                  <CopilotTokenIcon surface={surface} symbol={token} className="w-5 h-5 shrink-0" />
                  <span className={`font-bold ${inkText} text-sm tabular-nums v2-tabular`}>{`${data.totalDecimal} ${token}`}</span>
                </span>
              </div>
            }
            details={
              <>
                {prefills.map((prefill, index) => {
                  const { recipient, amount } = prefill
                  const short = `${recipient.slice(0, 8)}...${recipient.slice(-6)}`
                  const name = contactNameFor(recipient, getContacts(walletAddress))
                  return (
                    <div
                      key={recipient}
                      className="flex items-center justify-between gap-3 py-3 text-xs font-medium text-[var(--v2-ink-muted)]"
                    >
                      <div className="min-w-0">
                        {name && <span className="block truncate text-[var(--v2-ink)]">{name}</span>}
                        <span className="block truncate" title={recipient}>{short}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-medium text-[var(--v2-ink)] v2-tabular">{`${amount} ${token}`}</span>
                        <button
                          type="button"
                          onClick={() => open(index)}
                          disabled={Boolean(problem)}
                          aria-label={`Open the transfer to ${name || short} in Send`}
                          className="px-2.5 py-1 rounded-full border border-[var(--v2-border)] bg-[var(--v2-surface-subtle)] text-[var(--v2-ink)] hover:bg-[var(--v2-accent-soft)] hover:border-[var(--v2-border-strong)] font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed v2-focus-ring"
                        >
                          {isOpened(recipient) ? 'Open again' : 'Open'}
                        </button>
                      </div>
                    </div>
                  )
                })}
                <DetailRow surface={surface} label="Network Fee" value="Paid for each transfer" />
              </>
            }
            warnings={problem
              ? [{ code: 'list-blocked', message: problem }]
              : newCount > 0
                ? [{ code: 'new-recipient', message: `Not among your recent recipients: ${newCount} of ${prefills.length}. Check every character before you sign.` }]
                : []}
            primaryAction={{
              label: next < 0 ? 'All opened: check History before you repeat one' : `Open ${next + 1} of ${prefills.length} in Send`,
              icon: <ArrowRight className="w-4 h-4" />,
              onClick: () => open(next),
              disabled: Boolean(problem) || next < 0,
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
          />
        )
      })()}

      {/* 4.7 PAID REPORT OFFER: the price and the paying account, before anything is requested or signed */}
      {actionPayload.type === 'paid_report' && (() => {
        const offer = data as PaidReportOffer
        const answer = (choice: PaidReportOffer['choice']) =>
          void onExecuteInline(message.id, { ...actionPayload, data: { ...offer, choice } })
        if (offer.choice) {
          return (
            <p className={`text-xs ${mutedText}`} role="status">
              {offer.choice === 'buy'
                ? `You approved ${offer.priceUsdc} USDC for this report.`
                : offer.choice === 'free'
                  ? 'You chose the free summary. Nothing was charged.'
                  : 'Report declined. Nothing was charged.'}
            </p>
          )
        }
        const shorten = (address: string) => `${address.slice(0, 6)}...${address.slice(-4)}`
        const fromSession = offer.payerKind === 'session_eoa'
        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="sky"
            header={{
              icon: <Bot className={`w-4 h-4 ${accentIcon}`} />,
              title: offer.serviceName,
              subtitle: 'Paid report • Arc Testnet',
            }}
            details={
              <>
                <DetailRow surface={surface} label="Price" value={`${offer.priceUsdc} USDC`} />
                <DetailRow surface={surface} label="Paid by" value={`${fromSession ? 'Session account' : 'Your wallet'} ${shorten(offer.payerAddress)}`} />
                <DetailRow surface={surface} label="Paid from" value="Circle Gateway balance" />
                <DetailRow surface={surface} label="Wallet prompt" value={fromSession ? 'None: the session account signs' : 'You sign the payment'} />
                {offer.request.kind === 'portfolio' && <DetailRow surface={surface} label="Wallet analysed" value={shorten(offer.request.address)} />}
                {offer.request.kind === 'gateway-flow' && <DetailRow surface={surface} label="Period" value={`Last ${offer.request.timeWindow}`} />}
              </>
            }
            primaryAction={{
              label: `Buy report · ${offer.priceUsdc} USDC`,
              onClick: () => answer('buy'),
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
            secondaryAction={
              offer.freeSummary
                ? { label: 'Free summary', onClick: () => answer('free') }
                : { label: 'Not now', onClick: () => answer('dismiss') }
            }
          />
        )
      })()}

      {/* 4.74 NEXT STEP: prepares the card of the following step; that card has its own confirmation */}
      {actionPayload.type === 'next_step' && (() => {
        const offer = data as NextStepOffer
        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="sky"
            header={{
              icon: <Layers className={`w-4 h-4 ${accentIcon}`} />,
              title: actionPayload.title,
              subtitle: `Step ${offer.number} of ${offer.total}`,
            }}
            details={
              <>
                <DetailRow surface={surface} label="You wrote" value={offer.text} />
                {offer.received && <DetailRow surface={surface} label="Amount" value={offer.received} />}
                <DetailRow surface={surface} label="Wallet prompt" value="None yet: this only opens the card" />
              </>
            }
            primaryAction={{
              label: `Prepare step ${offer.number}`,
              icon: <ArrowRight className="w-4 h-4" />,
              onClick: () => void onExecuteInline(message.id, actionPayload),
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
          />
        )
      })()}

      {/* 4.75 NETWORK SWITCH: the button changes the app's mode; a passkey wallet has no Mainnet, as in the header */}
      {actionPayload.type === 'switch_network' && (() => {
        const target: NetworkMode = data.networkMode === 'mainnet' ? 'mainnet' : 'testnet'
        const name = target === 'mainnet' ? 'Arc Mainnet' : 'Arc Testnet'
        if (target === networkMode) {
          return <p className={`text-xs ${mutedText}`} role="status">{`You are on ${name}.`}</p>
        }
        const isBlocked = target === 'mainnet' && authSource === 'passkey'
        return (
          <ActionCardShell
            surface={surface}
            language={message.language}
            accentColor="sky"
            header={{
              icon: <Layers className={`w-4 h-4 ${accentIcon}`} />,
              title: actionPayload.title,
              subtitle: target === 'mainnet' ? 'Real funds' : 'Free test tokens',
            }}
            details={isBlocked ? <DetailRow surface={surface} label="Passkey wallet" value="Testnet only" /> : undefined}
            primaryAction={{
              label: actionPayload.title,
              icon: <ArrowRight className="w-4 h-4" />,
              onClick: () => onSwitchNetwork?.(target),
              disabled: isBlocked || !onSwitchNetwork,
              gradient: primaryBtnGradient,
              style: primaryBtnStyle,
            }}
          />
        )
      })()}

      {/* 4.8 AI SERVICES MARKETPLACE ACTION CARD */}
      {(actionPayload.type === 'ai-services' || actionPayload.type === 'marketplace') && (
        <ActionCardShell
          surface={surface}
          language={message.language}
          accentColor="sky"
          header={{
            icon: <Bot className={`w-4 h-4 ${accentIcon}`} />,
            title: actionPayload.title || 'AI Services Marketplace',
            subtitle: 'x402 Nanopayments • Autonomous Intelligence',
          }}
          primaryAction={{
            label: actionPayload.title || 'Open AI Services Tab',
            icon: <ArrowRight className="w-3.5 h-3.5 text-white" />,
            onClick: () => {
              if (onNavigateToTab) onNavigateToTab('ai-services')
              onCloseDrawer()
            },
            gradient: primaryBtnGradient,
            style: primaryBtnStyle,
          }}
        />
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. UNIFIED INSTITUTIONAL ACTION CARD SUB-COMPONENTS
// ─────────────────────────────────────────────────────────────────────────────

const EARN_SORT_OPTIONS: Array<{ id: 'apy_desc' | 'apy_asc' | 'tvl_desc' | 'tvl_asc'; label: string }> = [
  { id: 'apy_desc', label: 'APY: High to Low' },
  { id: 'apy_asc', label: 'APY: Low to High' },
  { id: 'tvl_desc', label: 'TVL: High to Low' },
  { id: 'tvl_asc', label: 'TVL: Low to High' },
]

function EarnVaultPickerCard({
  surface,
  language,
  title,
  asset,
  amountStr,
  options,
  primaryBtnGradient,
  primaryBtnStyle,
  onSelectVault,
  onBrowseAll,
}: {
  surface: 'light' | 'dark'
  language?: CopilotMessage['language']
  title: string
  asset: string
  amountStr?: string
  options: EarnVaultOption[]
  primaryBtnGradient: string
  primaryBtnStyle?: React.CSSProperties
  onSelectVault: (opt: EarnVaultOption) => void
  onBrowseAll: () => void
}) {
  const toolbarRef = useRef<HTMLDivElement>(null)
  const [openPopover, setOpenPopover] = useState<'protocol' | 'advanced' | 'sort' | null>(null)
  const [selectedProtocols, setSelectedProtocols] = useState<string[]>([])
  const [guardedOnly, setGuardedOnly] = useState(false)
  const [sortBy, setSortBy] = useState<'apy_desc' | 'apy_asc' | 'tvl_desc' | 'tvl_asc'>('apy_desc')

  const protocolCounts = options.reduce<Record<string, number>>((acc, opt) => {
    const key = String(opt.protocol || '').toUpperCase() || 'OTHER'
    acc[key] = (acc[key] ?? 0) + 1
    return acc
  }, {})
  const protocols = Object.keys(protocolCounts)
  const hasGuardedOption = options.some((opt) => opt.circleGuarded)
  const toggleProtocol = (proto: string) =>
    setSelectedProtocols((prev) => (prev.includes(proto) ? prev.filter((p) => p !== proto) : [...prev, proto]))
  const clearFilters = () => {
    setSelectedProtocols([])
    setGuardedOnly(false)
  }

  const visible = options
    .filter((opt) => selectedProtocols.length === 0 || selectedProtocols.includes(String(opt.protocol || '').toUpperCase()))
    .filter((opt) => !guardedOnly || Boolean(opt.circleGuarded))
    .sort((a, b) => {
      if (sortBy === 'tvl_desc' || sortBy === 'tvl_asc') {
        const aMissing = typeof a.totalDepositsUsd !== 'number' || !Number.isFinite(a.totalDepositsUsd)
        const bMissing = typeof b.totalDepositsUsd !== 'number' || !Number.isFinite(b.totalDepositsUsd)
        if (aMissing && bMissing) return 0
        if (aMissing) return 1
        if (bMissing) return -1
        return sortBy === 'tvl_desc'
          ? b.totalDepositsUsd! - a.totalDepositsUsd!
          : a.totalDepositsUsd! - b.totalDepositsUsd!
      }
      const aMissing = typeof a.apyPct !== 'number' || !Number.isFinite(a.apyPct)
      const bMissing = typeof b.apyPct !== 'number' || !Number.isFinite(b.apyPct)
      if (aMissing && bMissing) return 0
      if (aMissing) return 1
      if (bMissing) return -1
      return sortBy === 'apy_asc' ? a.apyPct! - b.apyPct! : b.apyPct! - a.apyPct!
    })

  const pillStyle = (active: boolean): React.CSSProperties => ({
    color: active ? 'var(--v2-accent-hover)' : 'var(--v2-ink-muted)',
    background: active ? 'var(--v2-accent-soft)' : 'var(--v2-surface-solid)',
    border: active ? '1px solid rgba(11, 83, 191, 0.25)' : '1px solid var(--v2-border)',
  })

  const pillCls = (_active: boolean) =>
    'v2-focus-ring inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition-[background-color,border-color,color] duration-150 cursor-pointer hover:border-[var(--v2-border-strong)]'

  return (
    <ActionCardShell
      surface={surface}
      language={language}
      accentColor="emerald"
      dynamicWidth
      header={{
        icon: <Sparkles className="w-4 h-4 text-[var(--v2-mainnet-text)]" />,
        title,
        subtitle: `${amountStr ? `${amountStr} ${asset} • ` : ''}${options.length} eligible vaults`,
      }}
      hero={
        <div ref={toolbarRef} className="flex flex-wrap items-center gap-1.5">
          {/* Protocol multi-select (matches EarnVaultsTable FilterPanel pattern) */}
          {protocols.length > 0 && (
            <div className="relative">
              <button
                type="button"
                aria-haspopup="dialog"
                aria-expanded={openPopover === 'protocol'}
                onClick={() => setOpenPopover((p) => (p === 'protocol' ? null : 'protocol'))}
                className={pillCls(selectedProtocols.length > 0)}
                style={pillStyle(selectedProtocols.length > 0)}
              >
                <Filter size={11} className="text-[var(--v2-ink-muted)]" />
                <span>Protocol{selectedProtocols.length > 0 ? ` (${selectedProtocols.length})` : ''}</span>
                <ChevronDown size={11} className={openPopover === 'protocol' ? 'rotate-180 transition-transform' : 'transition-transform'} />
              </button>

              {openPopover === 'protocol' && (
                <FilterPanel anchor={toolbarRef} label="Filter by protocol" width={172} compact close={() => setOpenPopover(null)}>
                  <div className="p-1.5 space-y-0.5">
                    {protocols.map((proto) => {
                      const checked = selectedProtocols.includes(proto)
                      return (
                        <button
                          key={proto}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() => toggleProtocol(proto)}
                          className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-[11px] text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] cursor-pointer transition-colors"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <ProtocolIcon protocol={proto} size={10} />
                            <span>{formatProtocolLabel(proto)}</span>
                            <span className="text-[10px] v2-tabular text-[var(--v2-ink-muted)]">{protocolCounts[proto]}</span>
                          </span>
                          <span
                            className="w-3 h-3 rounded border flex items-center justify-center text-[9px] shrink-0"
                            style={{
                              borderColor: checked ? 'var(--v2-accent)' : 'var(--v2-control-border)',
                              background: checked ? 'var(--v2-accent)' : 'var(--v2-surface-solid)',
                              color: '#fff',
                            }}
                          >
                            {checked ? '✓' : ''}
                          </span>
                        </button>
                      )
                    })}
                    {selectedProtocols.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedProtocols([])}
                        className="w-full text-left px-2 pt-1.5 pb-0.5 text-[10px] border-t border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] cursor-pointer"
                      >
                        Clear protocol
                      </button>
                    )}
                  </div>
                </FilterPanel>
              )}
            </div>
          )}

          {/* Advanced filter (Guarded only switch, matching EarnVaultsTable) */}
          {hasGuardedOption && (
            <div className="relative">
              <button
                type="button"
                aria-haspopup="dialog"
                aria-expanded={openPopover === 'advanced'}
                onClick={() => setOpenPopover((p) => (p === 'advanced' ? null : 'advanced'))}
                className={pillCls(guardedOnly)}
                style={pillStyle(guardedOnly)}
              >
                <SlidersHorizontal size={11} className="text-[var(--v2-ink-muted)]" />
                <span>Advanced{guardedOnly ? ' (1)' : ''}</span>
              </button>

              {openPopover === 'advanced' && (
                <FilterPanel anchor={toolbarRef} label="Advanced vault filters" width={208} compact close={() => setOpenPopover(null)}>
                  <div className="p-3">
                    <div className="flex items-center justify-between gap-2.5">
                      <span className="text-xs font-medium text-[var(--v2-ink)]">Guarded only</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={guardedOnly}
                        aria-label="Show Circle Sentinel guarded vaults only"
                        onClick={() => setGuardedOnly((prev) => !prev)}
                        className="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer"
                        style={{
                          background: guardedOnly ? 'var(--v2-accent)' : 'rgba(100, 125, 155, 0.35)',
                          border: guardedOnly ? '1px solid var(--v2-accent)' : '1px solid rgba(11, 83, 191, 0.16)',
                        }}
                      >
                        <span
                          className="block w-3 h-3 rounded-full bg-white shadow-sm transition-transform duration-200"
                          style={{ transform: guardedOnly ? 'translateX(12px)' : 'translateX(0)' }}
                        />
                      </button>
                    </div>
                  </div>
                </FilterPanel>
              )}
            </div>
          )}

          {/* Sort dialog button (matches FilterPanel pattern) */}
          <div className="relative ml-auto">
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={openPopover === 'sort'}
              onClick={() => setOpenPopover((p) => (p === 'sort' ? null : 'sort'))}
              className={pillCls(sortBy !== 'apy_desc')}
              style={pillStyle(sortBy !== 'apy_desc')}
            >
              <ArrowUpDown size={11} className="text-[var(--v2-ink-muted)]" />
              <span>Sort</span>
              <ChevronDown size={11} className={openPopover === 'sort' ? 'rotate-180 transition-transform' : 'transition-transform'} />
            </button>

            {openPopover === 'sort' && (
              <FilterPanel anchor={toolbarRef} label="Sort vaults" width={176} compact close={() => setOpenPopover(null)}>
                <div className="p-1.5 space-y-0.5" role="radiogroup" aria-label="Sort vaults">
                  {EARN_SORT_OPTIONS.map((option) => {
                    const selected = sortBy === option.id
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setSortBy(option.id)}
                        className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-[11px] text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] cursor-pointer transition-colors"
                      >
                        <span className={selected ? 'font-semibold' : 'font-medium'}>{option.label}</span>
                        <span
                          className="w-3 h-3 rounded-full border flex items-center justify-center shrink-0"
                          style={{
                            borderColor: selected ? 'var(--v2-accent)' : 'var(--v2-control-border)',
                            background: selected ? 'var(--v2-accent)' : 'var(--v2-surface-solid)',
                          }}
                        >
                          {selected && <span className="w-1 h-1 rounded-full bg-white" />}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </FilterPanel>
            )}
          </div>
        </div>
      }
      details={
        <div className="max-h-[192px] overflow-y-auto divide-y divide-[var(--v2-border)]">
          {visible.length === 0 ? (
            <div className="py-4 text-center space-y-1.5">
              <p className="text-[11px] text-[var(--v2-ink-muted)]">No matching vaults</p>
              <button
                type="button"
                onClick={clearFilters}
                className="text-[11px] font-semibold cursor-pointer v2-focus-ring rounded-sm text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)]"
              >
                Clear filters
              </button>
            </div>
          ) : visible.map((opt) => {
            const protoKey = String(opt.protocol || '').toUpperCase()
            const protoLabel = formatProtocolLabel(protoKey)
            const hasReward = typeof opt.rewardSharePct === 'number' && opt.rewardSharePct > 0
            const hasWarning = Boolean(opt.warnings?.length)
            return (
              <div
                key={opt.targetId}
                className="flex items-center justify-between gap-2 py-2 select-text"
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <ProtocolIcon protocol={protoKey} size={12} className="shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 min-w-0">
                      <span className="text-[11px] font-medium truncate text-[var(--v2-ink)]" title={opt.name}>
                        {opt.name}
                      </span>
                      {opt.circleGuarded && (
                        <span title="Circle Sentinel Guarded" className="inline-flex shrink-0">
                          <img
                            src={CircleIcon}
                            alt="Circle Sentinel Guarded"
                            className="w-3 h-3 object-contain"
                          />
                        </span>
                      )}
                      {hasWarning && (
                        <span
                          title={opt.warnings!.join(' · ')}
                          className="shrink-0 px-1.5 py-0.5 rounded-full text-[9px] font-medium leading-none bg-[var(--v2-testnet-soft)] text-[var(--v2-testnet)]"
                        >
                          Notice
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-[10px] mt-0.5 truncate text-[var(--v2-ink-muted)]">
                      <span>{protoLabel}</span>
                      <span className="v2-tabular tabular-nums">· TVL {formatCompactUsd(opt.totalDepositsUsd)}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <div className="text-right">
                    <div
                      className={`text-[11px] font-medium v2-tabular tabular-nums ${
                        typeof opt.apyPct === 'number' && Number.isFinite(opt.apyPct)
                          ? opt.apyPct < 0
                            ? 'text-[var(--v2-danger)]'
                            : 'text-[var(--v2-mainnet-text)]'
                          : 'text-[var(--v2-ink-muted)]'
                      }`}
                    >
                      {typeof opt.apyPct === 'number' && Number.isFinite(opt.apyPct) ? `${opt.apyPct.toFixed(2)}%` : '—'}
                    </div>
                    {hasReward && opt.nativeApyPct !== undefined && (
                      <div className="text-[9px] v2-tabular tabular-nums text-[var(--v2-ink-muted)]">
                        Native {opt.nativeApyPct.toFixed(2)}%
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectVault(opt)}
                    aria-label={`Open ${opt.name} in Earn`}
                    className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:bg-[var(--v2-accent-soft)] transition-colors cursor-pointer v2-focus-ring"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      }
      primaryAction={{
        label: 'Browse All in Earn',
        icon: <ArrowRight className="w-4 h-4" />,
        onClick: onBrowseAll,
        gradient: primaryBtnGradient,
        style: primaryBtnStyle,
      }}
    />
  )
}

interface DetailRowProps {
  label: string
  value: React.ReactNode
  valueClassName?: string
  surface?: 'light' | 'dark'
}

function DetailRow({ label, value, valueClassName }: DetailRowProps) {
  const rowCls = 'flex items-center justify-between gap-3 py-3 text-xs font-medium text-[var(--v2-ink-muted)] select-text'
  const baseValueCls = 'text-xs font-medium v2-tabular'
  const resolvedValueColor = valueClassName ?? 'text-[var(--v2-ink)]'
  return (
    <div className={rowCls}>
      <span className="shrink-0 select-text">{label}</span>
      <span className={`text-right select-text cursor-text ${baseValueCls} ${resolvedValueColor}`}>
        {value}
      </span>
    </div>
  )
}

interface ActionCardShellProps {
  /** The heading follows the user's language; everything else on the card is in English, like the app. */
  language?: CopilotMessage['language']
  accentColor: 'cyan' | 'sky' | 'emerald' | 'amber'
  /** Expands card width dynamically beyond 390px for multi-column templates (e.g. Dual-Asset LP). */
  dynamicWidth?: boolean
  header: {
    icon: React.ReactNode
    title: string
    titleBadge?: React.ReactNode
    subtitle: string
  }
  hero?: React.ReactNode
  details?: React.ReactNode
  /** Pre-confirmation risk notices rendered above the action buttons. */
  warnings?: CopilotActionWarning[]
  /** A question the user must answer before the primary action. */
  notice?: React.ReactNode
  primaryAction: {
    label: string
    icon?: React.ReactNode
    onClick: () => void
    disabled?: boolean
    title?: string
    gradient: string
    style?: React.CSSProperties
  }
  secondaryAction?: {
    label: string
    onClick: () => void
  }
  surface?: 'light' | 'dark'
}

function ActionCardShell({
  language,
  accentColor,
  dynamicWidth = false,
  header,
  hero,
  details,
  warnings,
  notice,
  primaryAction,
  secondaryAction,
}: ActionCardShellProps) {
  const borderStyles = {
    cyan: 'border-[var(--v2-border)] shadow-[0_14px_34px_-22px_rgba(11,83,191,0.2)]',
    sky: 'border-[var(--v2-border)] shadow-[0_14px_34px_-22px_rgba(11,83,191,0.2)]',
    emerald: 'border-[var(--v2-mainnet)]/25 shadow-[0_14px_34px_-22px_rgba(12,138,97,0.2)]',
    amber: 'border-[var(--v2-testnet)]/25 shadow-[0_14px_34px_-22px_rgba(163,81,10,0.18)]',
  }

  const iconBgStyles = {
    cyan: 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/15 text-[var(--v2-accent)]',
    sky: 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/15 text-[var(--v2-accent)]',
    emerald: 'bg-[var(--v2-mainnet-soft)] border-[var(--v2-mainnet)]/20 text-[var(--v2-mainnet-text)]',
    amber: 'bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/20 text-[var(--v2-testnet)]',
  }

  return (
    <div
      className={`w-full ${dynamicWidth ? 'min-w-[min(100%,390px)] max-w-[620px]' : 'max-w-[390px]'} mx-auto p-3.5 rounded-2xl border space-y-3 animate-fade-in select-text bg-[var(--v2-surface-solid)] selection:bg-[#0B53BF]/15 selection:text-[var(--v2-ink)] ${borderStyles[accentColor]}`}
      style={{ fontFamily: 'var(--v2-font-sans)' }}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--v2-border)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className={`w-8 h-8 rounded-xl flex items-center justify-center border shrink-0 ${iconBgStyles[accentColor]}`}>
            {header.icon}
          </div>
          <div className="min-w-0 select-text">
            {header.titleBadge ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <h4 className="text-xs font-semibold tracking-tight truncate select-text cursor-text text-[var(--v2-ink)]">
                  {language === 'tr' ? toTurkishCardTitle(header.title) : header.title}
                </h4>
                {header.titleBadge}
              </div>
            ) : (
              <h4 className="text-xs font-semibold tracking-tight truncate select-text cursor-text text-[var(--v2-ink)]">
                {language === 'tr' ? toTurkishCardTitle(header.title) : header.title}
              </h4>
            )}
            <p className="text-[10px] truncate leading-tight mt-0.5 select-text text-[var(--v2-ink-muted)]">
              {header.subtitle}
            </p>
          </div>
        </div>
      </div>

      {/* Hero Panel */}
      {hero && (
        <div className="rounded-xl border p-3 select-text bg-[var(--v2-surface-subtle)]/75 border-[var(--v2-border)]">
          {hero}
        </div>
      )}

      {/* Details Table */}
      {details && (
        <div className="rounded-xl border px-3 text-left select-text bg-[var(--v2-surface-solid)] border-[var(--v2-border)] divide-y divide-[var(--v2-border)]">
          {details}
        </div>
      )}

      {/* Risk Warnings (ARC-025) — before the button, never after the signature */}
      {warnings && warnings.length > 0 && (
        <div
          role="note"
          aria-label="Pre-confirmation warnings"
          className="rounded-xl border p-2.5 space-y-1.5 select-text border-[var(--v2-testnet)]/25 bg-[var(--v2-testnet-soft)]"
        >
          {warnings.map((warning) => (
            <p
              key={warning.code}
              className="flex items-start gap-1.5 text-[11px] leading-relaxed select-text text-[var(--v2-testnet)]"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-[1px] text-[var(--v2-testnet)]" />
              <span className="select-text">{warning.message}</span>
            </p>
          ))}
        </div>
      )}

      {notice}

      {/* Action Footer */}
      <div
        className={`grid gap-2 pt-0.5 select-none ${secondaryAction ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
          }`}
      >
        <button
          type="button"
          onClick={primaryAction.onClick}
          disabled={primaryAction.disabled}
          className={`w-full py-2.5 px-3 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed rounded-full transition-[transform,background-color,box-shadow] duration-150 ${primaryAction.gradient}`}
          style={primaryAction.style}
        >
          {primaryAction.icon}
          <span>{primaryAction.label}</span>
        </button>

        {secondaryAction && (
          <button
            type="button"
            onClick={secondaryAction.onClick}
            className="w-full py-2.5 px-3 rounded-full bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink)] text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer v2-focus-ring group"
          >
            <span>{secondaryAction.label}</span>
            <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform text-[var(--v2-ink-muted)]" />
          </button>
        )}
      </div>
    </div>
  )
}



