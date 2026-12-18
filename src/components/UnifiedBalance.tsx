import { AlertTriangle, ArrowUpRight, Check, Clock, Plus, RefreshCw, X } from 'lucide-react'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useAccount } from 'wagmi'

import { gatewayPoolIdForMode, useGatewayBalance } from '../hooks/useGatewayBalance'
import { useWalletTestnetBalances } from '../hooks/useWalletTestnetBalances'
import { MultiChainWalletContext } from '../context/MultiChainWalletContext'
import { useNetworkMode } from '../context/NetworkModeContext'
import { resolveActiveSolanaSession } from '../config/walletAuthPolicy'
import { UnifiedSuccessReceipt } from './fintech/UnifiedSuccessReceipt'
import AssetDistributionList from './unified/AssetDistributionList'
import DepositPanel, {
  type EvmConnectorLike,
  type ExecuteUcwContractFn,
  type PollUcwChallengeTxFn,
  type SendModularUserOpFn,
} from './unified/DepositPanel'

import UsdcIcon from '../assets/Token-Icon/USDC Token.svg'
import { getChainIconId, isSolanaChain } from '../config/chainMeta'
import { getGatewaySupportedChainsForMode } from '../config/gatewayConfig'
import { getExplorerTxUrl, type NetworkMode } from '../config/networks/networkRegistry'
import { getOptimisticDelta, recordOptimisticDelta } from '../services/optimisticGatewayTracker'
import {
  buildDepositHistoryEntry,
  formatDepositFee,
  sanitizeDepositAmountInput,
  type DepositOutcome,
} from '../utils/depositFlow'
import { formatUsdcAmount } from '../utils/formatNumber'
import { addTransaction } from '../utils/history'
import { formatBroadcastErrorMessage, normalizeAppError } from '../utils/errorNormalizer'
import { useBroadcast, type BroadcastDetails } from './BroadcastNotification'
import type { TabNavigationOptions } from '../types/marketplace'

// ── Props ────────────────────────────────────────────────────────────────────
interface UnifiedBalanceProps {
  connector?: EvmConnectorLike
  connectedAddress?: string
  activeAuthSource?: 'passkey' | 'ucw' | 'evm' | null
  sendModularUserOp?: SendModularUserOpFn
  executeUcwContract?: ExecuteUcwContractFn
  pollUcwChallengeTx?: PollUcwChallengeTxFn
  walletConnected?: boolean
  /** True when a Testnet-only Passkey (or unconfigured UCW) session is paused because the app is in Mainnet mode. */
  hasPausedTestnetWallet?: boolean
  onNavigate?: (tab: string, options?: TabNavigationOptions) => void
}

const SYNC_FEEDBACK_MS = 1800

export function buildSolanaRecoveryBroadcastDetails(params: {
  mode: NetworkMode
  recipient: string
  amount?: string
  chain?: string
  memo?: string
  txHash?: string
  explorerUrl?: string
}): BroadcastDetails {
  const network = params.chain || (params.mode === 'mainnet' ? 'Solana' : 'Solana_Devnet')
  return {
    ...(params.amount ? { amount: params.amount } : {}),
    tokenSymbol: 'USDC',
    tokenIcon: UsdcIcon,
    recipient: params.recipient,
    network,
    networkMode: params.mode,
    ...(params.memo ? { memo: params.memo } : {}),
    ...(params.txHash ? { txHash: params.txHash } : {}),
    ...(params.explorerUrl ? { explorerUrl: params.explorerUrl } : {}),
  }
}

// ── Component ────────────────────────────────────────────────────────────────
export default function UnifiedBalance({
  connector,
  connectedAddress,
  activeAuthSource,
  sendModularUserOp,
  executeUcwContract,
  pollUcwChallengeTx,
  walletConnected,
  hasPausedTestnetWallet = false,
  onNavigate,
}: UnifiedBalanceProps) {
  const { address } = useAccount()
  const walletAddress = connectedAddress || address || ''
  const multiChainWallet = useContext(MultiChainWalletContext)
  const solanaWallet = multiChainWallet?.solana
  const refreshSolanaBalance = multiChainWallet?.refreshSolanaBalance
  const { mode, isMainnet } = useNetworkMode()
  const { addBroadcast, updateBroadcast } = useBroadcast()
  const activeSolana = useMemo(
    () => resolveActiveSolanaSession(solanaWallet, mode),
    [solanaWallet, mode]
  )
  const solanaAddress = activeSolana.address
  const solanaProvider = activeSolana.providerName
  const solanaPausedForMode = activeSolana.isPausedForMode
  const effectiveWalletAddress = walletAddress || solanaAddress
  const supportedChains = useMemo(() => getGatewaySupportedChainsForMode(mode), [mode])
  const supportedChainCount = supportedChains.length
  const gatewayEvmChains = useMemo(
    () => supportedChains.filter((chainKey) => !isSolanaChain(chainKey)),
    [supportedChains]
  )

  const {
    balances,
    loading,
    hasData: gatewayHasData,
    error,
    totalBalance,
    refresh,
    dataUpdatedAt: gatewayDataUpdatedAt,
    pendingDelta,
    pendingByChain,
  } = useGatewayBalance(walletAddress, mode, solanaAddress || undefined)

  const [showDeposit, setShowDeposit] = useState(false)
  const [showSolanaRecovery, setShowSolanaRecovery] = useState(false)
  const [recoveryAmount, setRecoveryAmount] = useState('')
  const [recoveryBusy, setRecoveryBusy] = useState<'initiate' | 'complete' | null>(null)
  const [recoveryNotice, setRecoveryNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [depositReceipt, setDepositReceipt] = useState<DepositOutcome | null>(null)
  const [isManualSyncing, setIsManualSyncing] = useState(false)
  const [syncSucceeded, setSyncSucceeded] = useState(false)

  const showDepositRef = useRef(showDeposit)
  const wasDepositOpenRef = useRef(false)
  const depositTriggerRef = useRef<HTMLButtonElement>(null)
  const syncFeedbackTimer = useRef<number | null>(null)

  // Wallet balances are only needed by the deposit form: fetch lazily, USDC on Gateway EVM chains only.
  const {
    walletBalances,
    loading: walletLoading,
    isFetching: isWalletFetching,
    hasData: walletBalancesReady,
    refetch: refetchWalletBalances,
    invalidate: invalidateWalletBalances,
  } = useWalletTestnetBalances(walletAddress, {
    tokens: ['USDC'],
    chainKeys: gatewayEvmChains,
    enabled: showDeposit,
    networkMode: mode,
  })

  const total = Number.parseFloat(totalBalance)
  const isSyncing = loading || isManualSyncing
  const gatewayError = effectiveWalletAddress ? error : null

  useEffect(() => {
    showDepositRef.current = showDeposit
  }, [showDeposit])

  // Couple the deposit form's wallet balances to the Gateway poll (10s): refresh them right after
  // each successful Gateway fetch, but only while the panel is open so no background RPC load occurs.
  useEffect(() => {
    if (!walletAddress || !gatewayDataUpdatedAt) return
    if (!showDepositRef.current) return
    void refetchWalletBalances()
  }, [gatewayDataUpdatedAt, walletAddress, refetchWalletBalances])

  useEffect(() => () => {
    if (syncFeedbackTimer.current !== null) {
      window.clearTimeout(syncFeedbackTimer.current)
    }
  }, [])

  // Close the deposit panel / receipt / recovery panel when the active wallet or network mode changes to avoid cross-context leakage.
  useEffect(() => {
    setShowDeposit(false)
    setShowSolanaRecovery(false)
    setRecoveryAmount('')
    setRecoveryNotice(null)
    setDepositReceipt(null)
  }, [walletAddress, solanaAddress, mode])

  // Return keyboard focus to the deposit trigger after the panel closes.
  useEffect(() => {
    if (showDeposit) {
      wasDepositOpenRef.current = true
    } else if (wasDepositOpenRef.current) {
      wasDepositOpenRef.current = false
      depositTriggerRef.current?.focus()
    }
  }, [showDeposit])

  const handleSyncAll = useCallback(async () => {
    if (isSyncing) return
    setIsManualSyncing(true)
    try {
      await Promise.allSettled([
        refresh(),
        showDepositRef.current && walletAddress ? refetchWalletBalances() : Promise.resolve(),
        solanaAddress && refreshSolanaBalance ? refreshSolanaBalance() : Promise.resolve(),
      ])
      setSyncSucceeded(true)
      if (syncFeedbackTimer.current !== null) {
        window.clearTimeout(syncFeedbackTimer.current)
      }
      syncFeedbackTimer.current = window.setTimeout(() => {
        setSyncSucceeded(false)
        syncFeedbackTimer.current = null
      }, SYNC_FEEDBACK_MS)
    } finally {
      setIsManualSyncing(false)
    }
  }, [isSyncing, refresh, refetchWalletBalances, walletAddress, solanaAddress, refreshSolanaBalance])

  const handleDepositSuccess = useCallback((outcome: DepositOutcome) => {
    const depositorAddress =
      isSolanaChain(outcome.chainKey) && solanaAddress ? solanaAddress : walletAddress
    // Persist the deposit so it appears in the History tab and receipt modal.
    addTransaction(buildDepositHistoryEntry(outcome, depositorAddress, mode))

    // Optimistic delta bridges the ~20-30s Circle Gateway indexer lag so the total updates instantly.
    const displayedTotal = Number.parseFloat(totalBalance)
    const amountValue = Number.parseFloat(outcome.amount)
    if (depositorAddress && Number.isFinite(displayedTotal) && Number.isFinite(amountValue)) {
      const poolId = gatewayPoolIdForMode(mode)
      const activeDelta = getOptimisticDelta(depositorAddress, undefined, poolId)
      const baselineRaw = Math.max(0, displayedTotal - activeDelta)
      recordOptimisticDelta(depositorAddress, amountValue, baselineRaw, { poolId, chainKey: outcome.chainKey })
    }

    // Wallet balances are stale after a deposit; mark them for the next panel open.
    if (isSolanaChain(outcome.chainKey)) {
      if (refreshSolanaBalance) void refreshSolanaBalance()
    } else {
      invalidateWalletBalances()
    }

    setDepositReceipt(outcome)
    setShowDeposit(false)
    void refresh()
  }, [walletAddress, solanaAddress, totalBalance, mode, refresh, invalidateWalletBalances, refreshSolanaBalance])

  const handleDepositAgain = useCallback(() => {
    setDepositReceipt(null)
    setShowDeposit(true)
  }, [])

  const handleToggleDeposit = useCallback(() => {
    if (!showDeposit) {
      setDepositReceipt(null)
      setShowSolanaRecovery(false)
    }
    setShowDeposit(!showDeposit)
  }, [showDeposit])

  const solanaGatewayBalance = useMemo(() => {
    const row = balances.find((b) => isSolanaChain(b.chainKey))
    const val = Number.parseFloat(row?.balance || '0')
    return Number.isFinite(val) ? val : 0
  }, [balances])

  const canUseSolanaActions = Boolean(solanaAddress && solanaProvider && solanaGatewayBalance > 0)

  const reportSolanaRecoveryFailure = useCallback(
    (broadcastId: string, err: unknown, recipient: string, amount?: string) => {
      const normalized = normalizeAppError(err)
      const isCanceled = normalized.isCanceled
      setRecoveryNotice({ kind: 'error', text: normalized.message })
      updateBroadcast(broadcastId, {
        type: 'send',
        title: isCanceled ? 'Solana Recovery Canceled' : 'Solana Recovery Failed',
        status: isCanceled ? 'canceled' : 'failed',
        badgeText: isCanceled ? 'Canceled' : 'Failed',
        message: formatBroadcastErrorMessage(normalized),
        details: buildSolanaRecoveryBroadcastDetails({
          mode,
          recipient,
          amount,
        }),
      })
    },
    [mode, updateBroadcast]
  )

  const handleInitiateSolanaRecovery = useCallback(async () => {
    if (!solanaAddress || !solanaProvider || recoveryBusy) return
    const trimmed = recoveryAmount.trim()
    const num = Number.parseFloat(trimmed)
    if (!trimmed || !Number.isFinite(num) || num <= 0 || num > solanaGatewayBalance) {
      setRecoveryNotice({
        kind: 'error',
        text: `Enter an amount up to ${formatUsdcAmount(solanaGatewayBalance)} USDC.`,
      })
      return
    }
    setRecoveryBusy('initiate')
    setRecoveryNotice(null)
    const broadcastId = addBroadcast({
      type: 'send',
      title: 'Initiating Solana Recovery...',
      status: 'pending',
      badgeText: 'Pending',
      details: buildSolanaRecoveryBroadcastDetails({
        mode,
        recipient: solanaAddress,
        amount: trimmed,
        memo: '7-day trustless delay',
      }),
    })
    try {
      const { initiateSolanaRemoveFund } = await import('../services/solanaGatewayService')
      const res = await initiateSolanaRemoveFund({
        providerType: solanaProvider,
        ownerAddress: solanaAddress,
        amount: trimmed,
        mode,
      })
      const explorerUrl =
        res.explorerUrl ||
        (res.txHash ? getExplorerTxUrl(res.chain, res.txHash, mode) : undefined)
      updateBroadcast(broadcastId, {
        type: 'send',
        title: 'Solana Recovery Initiated',
        status: 'success',
        badgeText: 'Confirmed',
        details: buildSolanaRecoveryBroadcastDetails({
          mode,
          recipient: solanaAddress,
          amount: res.amount,
          chain: res.chain,
          memo: res.withdrawalBlock ? `Activation slot: ${res.withdrawalBlock}` : '7-day trustless delay',
          txHash: res.txHash,
          explorerUrl,
        }),
      })
      setRecoveryAmount('')
      setRecoveryNotice({
        kind: 'success',
        text: `7-day trustless withdrawal initiated for ${res.amount} USDC${res.withdrawalBlock ? ` (activation slot ${res.withdrawalBlock})` : ''}.`,
      })
      void refresh()
    } catch (err) {
      reportSolanaRecoveryFailure(broadcastId, err, solanaAddress, trimmed)
    } finally {
      setRecoveryBusy(null)
    }
  }, [
    solanaAddress,
    solanaProvider,
    recoveryBusy,
    recoveryAmount,
    solanaGatewayBalance,
    mode,
    refresh,
    addBroadcast,
    updateBroadcast,
    reportSolanaRecoveryFailure,
  ])

  const handleCompleteSolanaRecovery = useCallback(async () => {
    if (!solanaAddress || !solanaProvider || recoveryBusy) return
    setRecoveryBusy('complete')
    setRecoveryNotice(null)
    const broadcastId = addBroadcast({
      type: 'send',
      title: 'Completing Solana Recovery...',
      status: 'pending',
      badgeText: 'Pending',
      details: buildSolanaRecoveryBroadcastDetails({
        mode,
        recipient: solanaAddress,
      }),
    })
    try {
      const { completeSolanaRemoveFund } = await import('../services/solanaGatewayService')
      const res = await completeSolanaRemoveFund({
        providerType: solanaProvider,
        ownerAddress: solanaAddress,
        mode,
      })
      const explorerUrl =
        res.explorerUrl ||
        (res.txHash ? getExplorerTxUrl(res.chain, res.txHash, mode) : undefined)
      updateBroadcast(broadcastId, {
        type: 'send',
        title: 'Solana Recovery Completed',
        status: 'success',
        badgeText: 'Confirmed',
        details: buildSolanaRecoveryBroadcastDetails({
          mode,
          recipient: solanaAddress,
          amount: res.amount,
          chain: res.chain,
          txHash: res.txHash,
          explorerUrl,
        }),
      })
      setRecoveryNotice({
        kind: 'success',
        text: `Completed trustless withdrawal${res.amount ? ` of ${res.amount} USDC` : ''} back to your Solana wallet.`,
      })
      if (refreshSolanaBalance) void refreshSolanaBalance()
      void refresh()
    } catch (err) {
      reportSolanaRecoveryFailure(broadcastId, err, solanaAddress)
    } finally {
      setRecoveryBusy(null)
    }
  }, [
    solanaAddress,
    solanaProvider,
    recoveryBusy,
    mode,
    refresh,
    refreshSolanaBalance,
    addBroadcast,
    updateBroadcast,
    reportSolanaRecoveryFailure,
  ])

  const showBalanceSkeleton = Boolean(effectiveWalletAddress) && loading && !gatewayHasData
  const displayBalance =
    !effectiveWalletAddress || (gatewayError && !gatewayHasData) ? '—' : formatUsdcAmount(total)

  return (
    <div
      className="ub-screen"
      style={{
        maxWidth: 900,
        width: '100%',
        margin: '0 auto',
        padding: '24px 16px 80px',
        animation: 'arc-reveal 0.35s var(--ease-out-smooth)',
      }}
    >
      {/* Hero card: unified total and deposit / sync quick actions. */}
      <div className="ub-hero-card" style={{ marginBottom: 24 }}>
        {/* Full-Card Metallic Dynamic Light Shimmer Sweep (Overview Hero style) */}
        <div className="absolute inset-0 pointer-events-none overflow-hidden rounded-[28px] z-0" aria-hidden="true">
          <div
            className="w-[28%] h-[250%] absolute -top-[75%] -skew-x-20 animate-hero-shimmer pointer-events-none"
            style={{
              background: 'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.02) 20%, rgba(255, 255, 255, 0.16) 50%, rgba(129, 140, 248, 0.18) 75%, transparent 100%)',
            }}
          />
        </div>

        <div style={{ position: 'relative', zIndex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24, gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span className="arc-eyebrow" style={{ fontSize: 20, color: 'var(--base-colors--white)', fontWeight: 600 }}>
                UNIFIED BALANCE
              </span>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '3px 10px',
                  borderRadius: 999,
                  fontSize: 10,
                  fontFamily: 'var(--fonts--space-mono)',
                  fontWeight: 600,
                  letterSpacing: '0.8px',
                  textTransform: 'uppercase',
                  color: isMainnet ? 'var(--earned-green)' : 'var(--secondary-colors--blockstream-gold)',
                  background: isMainnet ? 'rgba(1, 208, 98, 0.12)' : 'rgba(233, 161, 63, 0.12)',
                  border: isMainnet ? '1px solid rgba(1, 208, 98, 0.35)' : '1px solid rgba(233, 161, 63, 0.35)',
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    background: isMainnet ? 'var(--earned-green)' : 'var(--secondary-colors--blockstream-gold)',
                  }}
                />
                {isMainnet ? 'Mainnet' : 'Testnet'}
              </span>
              {/* Honest pending disclosure: Circle's indexer needs 20–30s to surface a fresh
                Gateway deposit, so the total is optimistic and says so instead of silently
                lagging behind the user's own transaction. */}
              {effectiveWalletAddress && pendingDelta > 0 && (
                <span className="ub-pending-badge">
                  +{formatUsdcAmount(pendingDelta)} USDC PENDING
                </span>
              )}
            </div>

            {effectiveWalletAddress && (
              <div className="ub-quick-actions">
                <button
                  ref={depositTriggerRef}
                  type="button"
                  onClick={handleToggleDeposit}
                  aria-expanded={showDeposit}
                  aria-controls="ub-deposit-panel"
                  className={`ub-action-btn ${showDeposit ? 'ub-action-btn-primary' : ''}`}
                >
                  {showDeposit ? <X size={13} aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />}
                  <span>{showDeposit ? 'Close' : 'Deposit'}</span>
                </button>

                {canUseSolanaActions && onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('send')}
                    className="ub-action-btn"
                  >
                    <ArrowUpRight size={13} aria-hidden="true" />
                    <span>Spend</span>
                  </button>
                )}

                {canUseSolanaActions && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeposit(false)
                      setShowSolanaRecovery((prev) => !prev)
                    }}
                    aria-expanded={showSolanaRecovery}
                    className={`ub-action-btn ${showSolanaRecovery ? 'ub-action-btn-primary' : ''}`}
                    title="7-day trustless withdrawal from Solana GatewayWallet"
                  >
                    <Clock size={13} aria-hidden="true" />
                    <span>{showSolanaRecovery ? 'Close' : 'Withdraw (7d)'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleSyncAll}
                  disabled={isSyncing}
                  className="ub-action-btn"
                  aria-label={syncSucceeded ? 'Balances synced' : 'Sync balances'}
                  style={{
                    opacity: isSyncing ? 0.6 : 1,
                    cursor: isSyncing ? 'not-allowed' : 'pointer',
                  }}
                >
                  {syncSucceeded ? (
                    <Check size={13} style={{ color: 'var(--earned-green)' }} aria-hidden="true" />
                  ) : (
                    <RefreshCw size={13} className={`sync-icon ${isSyncing ? 'arcis-spin' : ''}`} aria-hidden="true" />
                  )}
                </button>
              </div>
            )}
          </div>

          {/* Large Balance Display */}
          <div style={{ marginBottom: 20 }}>
            <div
              className="arc-display-hero"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 16,
                fontSize: 'clamp(2.8rem, 6.5vw, 4.5rem)',
                marginBottom: 8,
                lineHeight: 1.05,
                fontWeight: 450,
              }}
            >
              {showBalanceSkeleton ? (
                <span
                  className="ub-skeleton"
                  style={{ width: 'clamp(160px, 28vw, 260px)', height: '0.85em', borderRadius: 14 }}
                  role="status"
                  aria-label="Loading unified balance"
                />
              ) : (
                <span style={{ fontVariantNumeric: 'tabular-nums' }}>{displayBalance}</span>
              )}
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: 'rgba(255, 255, 255, 0.05)',
                  padding: '8px',
                  borderRadius: '50%',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                  boxShadow: '0 4px 20px rgba(39, 117, 202, 0.25)',
                }}
              >
                <img
                  src={UsdcIcon}
                  alt="USDC"
                  style={{
                    height: '0.8em',
                    width: 'auto',
                    display: 'block',
                    filter: 'drop-shadow(0 0 16px rgba(152, 150, 255, 0.4))',
                  }}
                />
              </div>
            </div>
            <p style={{ margin: 0, fontSize: 14, color: 'var(--fp-3)', fontFamily: 'var(--font-app)', fontWeight: 400 }}>
              Unified cross-chain USDC balance instantly spendable across {supportedChainCount} {isMainnet ? 'mainnet' : 'testnet'} networks via Circle Gateway.
            </p>
          </div>
        </div>
      </div>

      {isMainnet && (solanaPausedForMode || (!effectiveWalletAddress && hasPausedTestnetWallet)) && (
        <div
          role="status"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 14px',
            marginBottom: 24,
            background: 'rgba(233, 161, 63, 0.1)',
            border: '1px solid rgba(233, 161, 63, 0.3)',
            borderRadius: 12,
            fontSize: 12,
            color: 'var(--secondary-colors--blockstream-gold)',
            fontFamily: 'var(--font-app)',
          }}
        >
          <AlertTriangle size={14} style={{ flexShrink: 0 }} aria-hidden="true" />
          <span>
            {solanaPausedForMode
              ? `Your ${solanaWallet?.providerName || 'Solana'} wallet is paused on Mainnet because Circle Gateway Solana signing requires Solflare. Connect Solflare or an EVM wallet for Mainnet.`
              : 'Passkey wallets are currently Testnet-only. Connect an EVM wallet, Circle Email wallet, or Solflare to use Mainnet Unified Balance.'}
          </span>
        </div>
      )}

      {showSolanaRecovery && canUseSolanaActions && (
        <div
          className="ub-asset-card"
          style={{ marginBottom: 24, animation: 'arc-reveal 0.25s var(--ease-out-smooth)' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Clock size={15} style={{ color: 'var(--purple-1)' }} aria-hidden="true" />
              <span className="arc-eyebrow" style={{ fontSize: 13, color: 'var(--base-colors--white)', fontWeight: 600 }}>
                SOLANA TRUSTLESS RECOVERY (7-DAY DELAY)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowSolanaRecovery(false)}
              className="ub-action-btn"
              aria-label="Close recovery panel"
              style={{ padding: '4px 8px' }}
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
          <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--fp-3)', fontFamily: 'var(--font-app)', lineHeight: 1.5 }}>
            For instant transfers, use <strong style={{ color: 'var(--base-colors--white)' }}>Spend</strong>. Use trustless withdrawal only as a fallback to pull Solana Gateway USDC ({formatUsdcAmount(solanaGatewayBalance)} USDC available) back to your wallet after Circle&apos;s mandatory 7-day delay.
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="text"
              inputMode="decimal"
              placeholder={`Amount (max ${formatUsdcAmount(solanaGatewayBalance)})`}
              value={recoveryAmount}
              onChange={(e) => {
                const sanitized = sanitizeDepositAmountInput(e.target.value)
                if (sanitized !== null) setRecoveryAmount(sanitized)
              }}
              disabled={Boolean(recoveryBusy)}
              className="ub-amount-input"
              style={{ flex: '1 1 180px', padding: '10px 14px', fontSize: 13 }}
            />
            <button
              type="button"
              onClick={() => void handleInitiateSolanaRecovery()}
              disabled={Boolean(recoveryBusy) || !recoveryAmount.trim()}
              className="ub-action-btn ub-action-btn-primary"
              style={{ padding: '10px 14px' }}
            >
              <span>{recoveryBusy === 'initiate' ? 'Initiating...' : 'Initiate 7d Withdraw'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCompleteSolanaRecovery()}
              disabled={Boolean(recoveryBusy)}
              className="ub-action-btn"
              style={{ padding: '10px 14px' }}
            >
              <span>{recoveryBusy === 'complete' ? 'Completing...' : 'Complete Ready Withdraw'}</span>
            </button>
          </div>
          {recoveryNotice && (
            <p
              role={recoveryNotice.kind === 'error' ? 'alert' : 'status'}
              style={{
                margin: '10px 0 0',
                fontSize: 12,
                fontFamily: 'var(--font-app)',
                color: recoveryNotice.kind === 'error' ? '#f87171' : 'var(--earned-green)',
              }}
            >
              {recoveryNotice.text}
            </p>
          )}
        </div>
      )}

      {gatewayError && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 14px',
            marginBottom: 24,
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
            borderRadius: 12,
            fontSize: 12,
            color: '#f87171',
            fontFamily: 'var(--font-app)',
          }}
        >
          <AlertTriangle size={14} style={{ flexShrink: 0 }} aria-hidden="true" />
          <span>
            {gatewayHasData
              ? 'Live Gateway refresh failed. Showing last known balances.'
              : 'Gateway balances could not be loaded. Check your connection and retry.'}
          </span>
          <button
            type="button"
            onClick={handleSyncAll}
            disabled={isSyncing}
            className="ub-action-btn"
            style={{ marginLeft: 'auto', flexShrink: 0 }}
          >
            <RefreshCw size={12} className={isSyncing ? 'arcis-spin' : ''} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {depositReceipt && (
        <div className="ub-asset-card" style={{ marginBottom: 24, animation: 'arc-reveal 0.3s var(--ease-out-smooth)' }}>
          <UnifiedSuccessReceipt
            type="deposit"
            subtitle="USDC deposited into your Gateway unified balance via Circle Gateway"
            method="Circle Gateway Deposit"
            amount={depositReceipt.amount}
            tokenSymbol="USDC"
            tokenIcon={UsdcIcon}
            network={depositReceipt.chainKey}
            networkIconId={getChainIconId(depositReceipt.chainKey)}
            txHash={depositReceipt.txHash || undefined}
            explorerUrl={
              depositReceipt.txHash
                ? getExplorerTxUrl(depositReceipt.chainKey, depositReceipt.txHash, mode)
                : undefined
            }
            networkFee={formatDepositFee(depositReceipt.networkFee) || undefined}
            approvalFee={formatDepositFee(depositReceipt.approvalFee) || undefined}
            feeSponsored={Boolean(depositReceipt.feeSponsored && !depositReceipt.networkFee)}
            isInline
            onActionAgain={handleDepositAgain}
            onClose={() => setDepositReceipt(null)}
          />
        </div>
      )}

      {showDeposit && effectiveWalletAddress && (
        <DepositPanel
          walletAddress={walletAddress}
          connector={connector}
          walletConnected={walletConnected}
          activeAuthSource={activeAuthSource}
          sendModularUserOp={sendModularUserOp}
          executeUcwContract={executeUcwContract}
          pollUcwChallengeTx={pollUcwChallengeTx}
          walletBalances={walletBalances}
          walletBalancesLoading={walletLoading}
          walletBalancesFetching={isWalletFetching}
          walletBalancesReady={walletBalancesReady}
          solanaAddress={solanaAddress || undefined}
          solanaProvider={solanaProvider}
          solanaBalances={solanaWallet?.balance}
          onRefreshSolanaBalance={refreshSolanaBalance}
          networkMode={mode}
          onRefetchWalletBalances={refetchWalletBalances}
          onClose={() => setShowDeposit(false)}
          onSuccess={handleDepositSuccess}
        />
      )}

      <AssetDistributionList
        balances={balances}
        total={total}
        loading={loading}
        hasError={Boolean(gatewayError)}
        walletAddress={effectiveWalletAddress}
        pendingByChain={pendingByChain}
        networkMode={mode}
        onDeposit={() => setShowDeposit(true)}
      />
    </div>
  )
}
