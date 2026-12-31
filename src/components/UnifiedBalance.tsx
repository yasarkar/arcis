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
import { USDC_EMBLEM_PATHS } from './home/UsdcMeridianCanvas'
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
import type { GatewayPrefill, TabNavigationOptions } from '../types/marketplace'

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
  /** A deposit asked for in Ask Arco: opens the form and fills it in. The user still presses Deposit and signs. */
  gatewayPrefill?: GatewayPrefill | null
  onGatewayPrefillConsumed?: () => void
}

const SYNC_FEEDBACK_MS = 1800

// 24-facet extruded metallic milled rim matching the Home Meridian 3D USDC coin at 48px
const MINI_RIM_FACET_COUNT = 24
const MINI_RIM_FACETS = Array.from({ length: MINI_RIM_FACET_COUNT }, (_, i) => {
  const angle = (i / MINI_RIM_FACET_COUNT) * 360
  const keyLight = 0.5 + 0.5 * Math.cos(((angle + 130) * Math.PI) / 180)
  const bounceLight = 0.5 + 0.5 * Math.cos(((angle - 50) * Math.PI) / 180)
  const brightness = Math.min(1, keyLight * 0.82 + bounceLight * 0.24)
  const r = Math.round(6 + brightness * 96)
  const g = Math.round(42 + brightness * 140)
  const b = Math.round(108 + brightness * 144)
  const edgeR = Math.min(255, r + 52)
  const edgeG = Math.min(255, g + 56)
  const edgeB = Math.min(255, b + 40)
  const base = `rgb(${r}, ${g}, ${b})`
  const edge = `rgb(${edgeR}, ${edgeG}, ${edgeB})`
  return {
    transform: `rotateZ(${angle.toFixed(2)}deg) translateX(23.5px) rotateY(90deg)`,
    background: `repeating-linear-gradient(0deg, rgba(255,255,255,0.28) 0px, rgba(255,255,255,0.28) 1px, rgba(4,20,54,0.34) 1px, rgba(4,20,54,0.34) 2.2px), linear-gradient(90deg, ${edge} 0%, ${base} 20%, ${base} 80%, ${edge} 100%)`,
  }
})

function UnifiedUsdcCoin() {
  return (
    <div className="ub-usdc-coin-scene" role="img" aria-label="USDC">
      <div className="ub-usdc-coin-shadow" aria-hidden="true" />
      <div className="ub-usdc-coin-scale" aria-hidden="true">
        <div className="ub-usdc-coin-float">
          <div className="ub-usdc-coin-hover">
            <div className="ub-usdc-coin-body">
              {MINI_RIM_FACETS.map((facet, i) => (
                <div
                  key={i}
                  className="ub-usdc-coin-rim-facet"
                  style={{ transform: facet.transform, background: facet.background }}
                />
              ))}
              <div className="ub-usdc-coin-seal ub-usdc-coin-seal-front" />
              <div className="ub-usdc-coin-seal ub-usdc-coin-seal-back" />

              <div className="ub-usdc-coin-face ub-usdc-coin-front">
                <svg viewBox="0 0 294 294" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-full">
                  <defs>
                    <linearGradient id="ubUsdcCoinBevel" x1="12%" y1="8%" x2="88%" y2="92%">
                      <stop offset="0%" stopColor="#E6F2FF" stopOpacity="0.98" />
                      <stop offset="28%" stopColor="#60A5FA" stopOpacity="0.88" />
                      <stop offset="68%" stopColor="#0B53BF" stopOpacity="0.95" />
                      <stop offset="100%" stopColor="#052A6B" stopOpacity="0.98" />
                    </linearGradient>
                    <radialGradient id="ubUsdcCoinFace" cx="31%" cy="24%" r="76%">
                      <stop offset="0%" stopColor="#60A8F8" />
                      <stop offset="32%" stopColor="#2775CA" />
                      <stop offset="72%" stopColor="#0B53BF" />
                      <stop offset="100%" stopColor="#06317B" />
                    </radialGradient>
                    <radialGradient id="ubUsdcCoinBasin" cx="65%" cy="72%" r="72%">
                      <stop offset="0%" stopColor="#3B89E0" stopOpacity="0.32" />
                      <stop offset="65%" stopColor="#0A47A6" stopOpacity="0.16" />
                      <stop offset="100%" stopColor="#041F4D" stopOpacity="0.4" />
                    </radialGradient>
                    <linearGradient id="ubUsdcCoinSheen" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
                      <stop offset="24%" stopColor="#E0F2FE" stopOpacity="0.16" />
                      <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.64" />
                      <stop offset="76%" stopColor="#BAE6FD" stopOpacity="0.16" />
                      <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                    </linearGradient>
                    <linearGradient id="ubUsdcCoinSheenThin" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
                      <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.48" />
                      <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                    </linearGradient>
                    <clipPath id="ubUsdcCoinClip">
                      <circle cx="147" cy="147" r="137.5" />
                    </clipPath>
                  </defs>

                  <circle cx="147" cy="147" r="147" fill="url(#ubUsdcCoinBevel)" />
                  <circle cx="147" cy="147" r="142.2" stroke="#FFFFFF" strokeOpacity="0.32" strokeWidth="1.8" strokeDasharray="2 6" />
                  <circle cx="147" cy="147" r="137.5" fill="url(#ubUsdcCoinFace)" />
                  <circle cx="147" cy="147" r="122" fill="url(#ubUsdcCoinBasin)" stroke="#FFFFFF" strokeOpacity="0.28" strokeWidth="1.6" />
                  <path d="M 52 62 A 127 127 0 0 1 242 62" stroke="#FFFFFF" strokeOpacity="0.48" strokeWidth="2.8" strokeLinecap="round" />

                  <g transform="translate(23.8 24.4) scale(2.6)" opacity="0.34">
                    {USDC_EMBLEM_PATHS.map((d, idx) => (
                      <path key={`ub-f-sh-${idx}`} d={d} fill="#041940" />
                    ))}
                  </g>

                  <g clipPath="url(#ubUsdcCoinClip)">
                    <g className="meridian-usdc-sheen">
                      <rect x="-20" y="-40" width="84" height="400" transform="rotate(24 22 160)" fill="url(#ubUsdcCoinSheen)" />
                    </g>
                    <g className="meridian-usdc-sheen-thin">
                      <rect x="16" y="-40" width="20" height="400" transform="rotate(24 26 160)" fill="url(#ubUsdcCoinSheenThin)" />
                    </g>
                  </g>

                  <g className="meridian-rim-glint" style={{ transformOrigin: '52px 48px' }}>
                    <path d="M 52 36 L 54.5 45.5 L 64 48 L 54.5 50.5 L 52 60 L 49.5 50.5 L 40 48 L 49.5 45.5 Z" fill="#FFFFFF" />
                  </g>
                </svg>
              </div>

              <div className="ub-usdc-coin-relief ub-usdc-coin-relief-front">
                <svg viewBox="0 0 294 294" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-full">
                  <defs>
                    <linearGradient id="ubUsdcCoinReliefFront" x1="20%" y1="10%" x2="80%" y2="90%">
                      <stop offset="0%" stopColor="#FFFFFF" />
                      <stop offset="70%" stopColor="#F0F7FF" />
                      <stop offset="100%" stopColor="#CFE4FC" />
                    </linearGradient>
                  </defs>
                  <g transform="translate(22.2 22.2) scale(2.6)">
                    {USDC_EMBLEM_PATHS.map((d, idx) => (
                      <path key={`ub-f-rel-${idx}`} d={d} fill="url(#ubUsdcCoinReliefFront)" />
                    ))}
                  </g>
                </svg>
              </div>

              <div className="ub-usdc-coin-face ub-usdc-coin-back">
                <svg viewBox="0 0 294 294" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-full">
                  <defs>
                    <linearGradient id="ubUsdcCoinBevelBack" x1="88%" y1="8%" x2="12%" y2="92%">
                      <stop offset="0%" stopColor="#DCEEFF" stopOpacity="0.98" />
                      <stop offset="32%" stopColor="#4F96EE" stopOpacity="0.9" />
                      <stop offset="72%" stopColor="#0945A3" stopOpacity="0.96" />
                      <stop offset="100%" stopColor="#042258" stopOpacity="0.98" />
                    </linearGradient>
                    <radialGradient id="ubUsdcCoinFaceBack" cx="68%" cy="26%" r="76%">
                      <stop offset="0%" stopColor="#4B95ED" />
                      <stop offset="38%" stopColor="#1C63BE" />
                      <stop offset="78%" stopColor="#08409B" />
                      <stop offset="100%" stopColor="#052766" />
                    </radialGradient>
                  </defs>
                  <circle cx="147" cy="147" r="147" fill="url(#ubUsdcCoinBevelBack)" />
                  <circle cx="147" cy="147" r="137.5" fill="url(#ubUsdcCoinFaceBack)" />
                  <circle cx="147" cy="147" r="122" stroke="#FFFFFF" strokeOpacity="0.26" strokeWidth="1.6" />
                  <g transform="translate(23.8 24.4) scale(2.6)" opacity="0.34">
                    {USDC_EMBLEM_PATHS.map((d, idx) => (
                      <path key={`ub-b-sh-${idx}`} d={d} fill="#031436" />
                    ))}
                  </g>
                </svg>
              </div>

              <div className="ub-usdc-coin-relief ub-usdc-coin-relief-back">
                <svg viewBox="0 0 294 294" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-full">
                  <defs>
                    <linearGradient id="ubUsdcCoinReliefBack" x1="20%" y1="10%" x2="80%" y2="90%">
                      <stop offset="0%" stopColor="#F5FAFF" />
                      <stop offset="70%" stopColor="#DBEAFE" />
                      <stop offset="100%" stopColor="#93C5FD" />
                    </linearGradient>
                  </defs>
                  <g transform="translate(22.2 22.2) scale(2.6)">
                    {USDC_EMBLEM_PATHS.map((d, idx) => (
                      <path key={`ub-b-rel-${idx}`} d={d} fill="url(#ubUsdcCoinReliefBack)" />
                    ))}
                  </g>
                </svg>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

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
  gatewayPrefill,
  onGatewayPrefillConsumed,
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

  // After the reset above, so a card's deposit form stays open on the first render. Waits for a wallet.
  useEffect(() => {
    if (!gatewayPrefill || !walletAddress) return
    setDepositReceipt(null)
    setShowSolanaRecovery(false)
    setShowDeposit(true)
  }, [gatewayPrefill, walletAddress])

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
      title: 'Initiating Solana recovery…',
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
      title: 'Completing Solana recovery…',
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
    <div className="ub-screen mx-auto w-full max-w-[960px] flex flex-col gap-6 pt-2 pb-16">
      {/* Primary Total Balance Focal Glass Card */}
      <header className="meridian-glass rounded-2xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex flex-col gap-2 min-w-0">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl sm:text-[1.75rem] font-semibold tracking-[-0.025em] leading-[1.1] text-[var(--v2-ink)]">
              Unified Balance
            </h1>
            {/* Honest pending disclosure: Circle's indexer needs 20–30s to surface a fresh
                Gateway deposit, so the total is optimistic and says so instead of silently
                lagging behind the user's own transaction. */}
            {effectiveWalletAddress && pendingDelta > 0 && (
              <span className="ub-pending-badge">
                +{formatUsdcAmount(pendingDelta)} USDC pending
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 sm:gap-4 flex-wrap">
            <div
              className="text-[clamp(2.5rem,6vw,3.75rem)] font-semibold tracking-[-0.035em] leading-[1.05] text-[var(--v2-ink)] v2-tabular flex items-center gap-3"
            >
              {showBalanceSkeleton ? (
                <span
                  className="ub-skeleton rounded-xl"
                  style={{ width: 'clamp(160px, 28vw, 250px)', height: '0.88em' }}
                  role="status"
                  aria-label="Loading unified balance"
                />
              ) : (
                <span>{displayBalance}</span>
              )}
            </div>
            <UnifiedUsdcCoin />
          </div>
        </div>

        {effectiveWalletAddress && (
          <div className="ub-quick-actions shrink-0">
            <button
              ref={depositTriggerRef}
              type="button"
              onClick={handleToggleDeposit}
              aria-expanded={showDeposit}
              aria-controls="ub-deposit-panel"
              className={
                showDeposit
                  ? 'meridian-glass meridian-glass-btn inline-flex items-center gap-2 px-4 py-2.5 rounded-full text-[var(--v2-ink)] text-sm font-semibold transition-[transform,background-color,border-color,box-shadow] duration-150 active:scale-[0.97] cursor-pointer v2-focus-ring'
                  : 'meridian-cta-btn inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white text-sm font-semibold shadow-[0_12px_28px_-10px_rgba(11,83,191,0.5)] transition-[transform,background-color,box-shadow] duration-150 active:scale-[0.97] cursor-pointer v2-focus-ring'
              }
            >
              {showDeposit ? <X size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
              <span>{showDeposit ? 'Close' : 'Deposit'}</span>
            </button>

            {canUseSolanaActions && onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('send')}
                className="meridian-glass meridian-glass-btn inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-[var(--v2-ink)] text-sm font-semibold transition-[transform,background-color,border-color,box-shadow] duration-150 active:scale-[0.97] cursor-pointer v2-focus-ring"
              >
                <ArrowUpRight size={14} aria-hidden="true" />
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
                className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-sm font-semibold transition-[transform,background-color,border-color,box-shadow,color] duration-150 active:scale-[0.97] cursor-pointer v2-focus-ring ${
                  showSolanaRecovery
                    ? 'bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/35 text-[var(--v2-accent-hover)]'
                    : 'meridian-glass meridian-glass-btn text-[var(--v2-ink)]'
                }`}
                title="7-day trustless withdrawal from Solana GatewayWallet"
              >
                <Clock size={14} aria-hidden="true" />
                <span>{showSolanaRecovery ? 'Close' : 'Withdraw (7d)'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleSyncAll}
              disabled={isSyncing}
              className="meridian-glass meridian-glass-btn inline-flex items-center justify-center w-10 h-10 rounded-full text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.97] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed v2-focus-ring"
              aria-label={syncSucceeded ? 'Balances synced' : 'Sync balances'}
              title={syncSucceeded ? 'Balances synced' : 'Sync balances'}
            >
              {syncSucceeded ? (
                <Check size={15} className="text-[var(--v2-mainnet-text)]" aria-hidden="true" />
              ) : (
                <RefreshCw size={15} className={`sync-icon ${isSyncing ? 'arcis-spin' : ''}`} aria-hidden="true" />
              )}
            </button>
          </div>
        )}
      </header>

      {isMainnet && (solanaPausedForMode || (!effectiveWalletAddress && hasPausedTestnetWallet)) && (
        <div
          role="status"
          className="flex items-start sm:items-center gap-2.5 px-4 py-3 rounded-xl bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/25 text-xs text-[var(--v2-testnet)] leading-relaxed"
        >
          <AlertTriangle size={15} className="shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
          <span>
            {solanaPausedForMode
              ? `Your ${solanaWallet?.providerName || 'Solana'} wallet is paused on Mainnet because Circle Gateway Solana signing requires Solflare. Connect Solflare or an EVM wallet for Mainnet.`
              : 'Passkey wallets are currently Testnet-only. Connect an EVM wallet, Circle Email wallet, or Solflare to use Mainnet Unified Balance.'}
          </span>
        </div>
      )}

      {showSolanaRecovery && canUseSolanaActions && (
        <div className="meridian-glass rounded-2xl p-6 sm:p-7 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] flex items-center justify-center shrink-0">
                <Clock size={16} aria-hidden="true" />
              </div>
              <h2 className="text-base font-semibold tracking-[-0.02em] text-[var(--v2-ink)]">
                Solana trustless recovery (7-day delay)
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setShowSolanaRecovery(false)}
              className="inline-flex items-center justify-center w-10 h-10 sm:w-9 sm:h-9 rounded-lg border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer v2-focus-ring"
              aria-label="Close recovery panel"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
          <p className="text-xs sm:text-sm text-[var(--v2-ink-muted)] leading-relaxed m-0">
            For instant transfers, use <strong className="font-semibold text-[var(--v2-ink)]">Spend</strong>. Use trustless withdrawal only as a fallback to pull Solana Gateway USDC ({formatUsdcAmount(solanaGatewayBalance)} USDC available) back to your wallet after Circle&apos;s mandatory 7-day delay.
          </p>
          <div className="flex gap-2.5 flex-wrap items-center">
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
              className="ub-amount-input flex-1 min-w-[180px] !py-2.5 !px-4 !text-base sm:!text-sm"
            />
            <button
              type="button"
              onClick={() => void handleInitiateSolanaRecovery()}
              disabled={Boolean(recoveryBusy) || !recoveryAmount.trim()}
              className="meridian-cta-btn inline-flex items-center justify-center px-4 py-2.5 rounded-full bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white text-xs font-semibold transition-[transform,background-color,opacity] duration-150 active:scale-[0.97] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed v2-focus-ring"
            >
              <span>{recoveryBusy === 'initiate' ? 'Initiating…' : 'Initiate 7d Withdraw'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCompleteSolanaRecovery()}
              disabled={Boolean(recoveryBusy)}
              className="meridian-glass meridian-glass-btn inline-flex items-center justify-center px-4 py-2.5 rounded-full text-[var(--v2-ink)] text-xs font-semibold transition-[transform,background-color,border-color,opacity] duration-150 active:scale-[0.97] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed v2-focus-ring"
            >
              <span>{recoveryBusy === 'complete' ? 'Completing…' : 'Complete Ready Withdraw'}</span>
            </button>
          </div>
          {recoveryNotice && (
            <p
              role={recoveryNotice.kind === 'error' ? 'alert' : 'status'}
              className={`m-0 text-xs font-medium ${
                recoveryNotice.kind === 'error' ? 'text-[var(--v2-danger)]' : 'text-[var(--v2-mainnet-text)]'
              }`}
            >
              {recoveryNotice.text}
            </p>
          )}
        </div>
      )}

      {gatewayError && (
        <div
          role="alert"
          className="flex items-center gap-3 px-4 py-3 rounded-xl bg-[var(--v2-danger-soft)] border border-[var(--v2-danger)]/25 text-xs text-[var(--v2-danger)]"
        >
          <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
          <span className="leading-relaxed">
            {gatewayHasData
              ? 'Live Gateway refresh failed. Showing last known balances.'
              : 'Gateway balances could not be loaded. Check your connection and retry.'}
          </span>
          <button
            type="button"
            onClick={handleSyncAll}
            disabled={isSyncing}
            className="ml-auto shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--v2-surface-solid)] border border-[var(--v2-danger)]/30 text-[var(--v2-danger)] hover:bg-[var(--v2-danger-soft)] text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed v2-focus-ring"
          >
            <RefreshCw size={12} className={isSyncing ? 'arcis-spin' : ''} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {depositReceipt && (
        <div className="meridian-glass rounded-2xl p-6 sm:p-7">
          <UnifiedSuccessReceipt
            surface="light"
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
          gatewayPrefill={gatewayPrefill}
          onGatewayPrefillConsumed={onGatewayPrefillConsumed}
        />
      )}

      <AssetDistributionList
        balances={balances}
        total={total}
        loading={loading}
        hasError={Boolean(gatewayError)}
        walletAddress={effectiveWalletAddress}
        pendingByChain={pendingByChain}
        pendingDelta={pendingDelta}
        networkMode={mode}
        onDeposit={() => setShowDeposit(true)}
      />
    </div>
  )
}
