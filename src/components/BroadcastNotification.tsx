import {
  AlertCircle,
  ArrowRight,
  ArrowUpRightFromSquare,
  Ban,
  CheckCircle2,
  FileText,
  Key,
  Layers,
  Loader2,
  Repeat,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react'
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import CircleIcon from '../assets/Token-Icon/CIRCLE Token.svg'
import EurcIcon from '../assets/Token-Icon/EURC Token.svg'
import UsdcIcon from '../assets/Token-Icon/USDC Token.svg'
import CirBtcIcon from '../assets/Token-Icon/cirBTC Token.svg'
import {
  getChainDisplayName,
  getChainIconId,
  isKnownChain,
  isSolanaChain,
} from '../config/chainMeta'
import {
  getActiveArcKey,
  getExplorerAddressUrl,
  getExplorerTxUrl,
  getNetwork,
  getExplorerName as getRegistryExplorerName,
  type NetworkMode,
} from '../config/networks/networkRegistry'
import { ARCIS_POOLS } from '../config/poolsConfig'
import { TOKEN_ICON_MAP, WethIcon } from '../config/tokenIcons'
import { useNetworkMode } from '../context/NetworkModeContext'
import {
  isValidInjectiveAddress,
  isValidInjectiveCosmosTxHash,
  isValidSolanaAddress,
  isValidSolanaTxSignature,
} from '../utils/address'
import { isArcChainKey } from '../utils/depositFlow'
import { formatBroadcastAmount } from '../utils/formatNumber'
import { ChainIcon } from './common/ChainIcon'

export type BroadcastStatus = 'pending' | 'success' | 'failed' | 'canceled' | 'info'
export type BroadcastType = 'send' | 'bridge' | 'swap' | 'deposit' | 'pool' | 'session' | 'system'
export type BroadcastTxPollResult =
  | string
  | { txHash?: string; explorerUrl?: string }
  | null
  | undefined
export type BroadcastTxPoller = () => Promise<BroadcastTxPollResult>

export interface BroadcastPendingSuccess {
  title: string
  badgeText?: string
  autoClose?: boolean
  autoCloseDelay?: number
}

export const SWAP_BROADCAST_STATES = {
  pending: { status: 'pending', title: 'Swapping Tokens...', badgeText: 'Pending' },
  delivering: { status: 'pending', title: 'Source Confirmed, Waiting for Destination', badgeText: 'In transit' },
  verifyDelivery: { status: 'info', title: 'Verify Swap Delivery', badgeText: 'Check explorer' },
  checkApproval: { status: 'info', title: 'Check Token Approval', badgeText: 'Approval' },
  approvalSubmitted: { status: 'pending', title: 'Token Approval Submitted — Pending', badgeText: 'Approval' },
  submitted: { status: 'pending', title: 'Swap Submitted — Confirmation Pending', badgeText: 'Submitted' },
  approvalConfirmed: { status: 'success', title: 'Token Approval Confirmed', badgeText: 'Confirmed' },
  success: { status: 'success', title: 'Swap Completed Successfully', badgeText: 'Confirmed' },
  failed: { status: 'failed', title: 'Swap Failed', badgeText: 'Failed' },
  canceled: { status: 'canceled', title: 'Swap Canceled', badgeText: 'Canceled' },
} as const

export interface BroadcastDetails {
  // Common / Send
  amount?: string
  tokenSymbol?: string
  tokenIcon?: string
  recipient?: string
  network?: string
  networkMode?: NetworkMode
  memo?: string
  isGasless?: boolean
  txHash?: string
  explorerUrl?: string

  // Bridge
  sourceChain?: string
  destChain?: string
  sourceTxHash?: string
  destTxHash?: string
  sourceExplorerUrl?: string
  destExplorerUrl?: string
  bridgeMode?: 'direct' | 'gateway'

  // Swap
  fromAmount?: string
  fromSymbol?: string
  fromIcon?: string
  fromChain?: string
  toAmount?: string
  toSymbol?: string
  toIcon?: string
  toChain?: string

  // Deposit
  targetDomain?: string

  // Pool & Yield Hub operations
  poolId?: string
  poolName?: string
  poolAction?: 'deposit' | 'withdraw' | 'zap' | 'dual' | 'claim'
  poolApy?: number | string
  poolShare?: string | number
  amountA?: string
  symbolA?: string
  iconA?: string
  amountB?: string
  symbolB?: string
  iconB?: string
  lpAmount?: string
  rewardAmount?: string
  isClaimAll?: boolean

  // Session & Autonomous Enclave operations
  sessionAction?: 'fund' | 'activate' | 'update' | 'revoke' | 'sweep' | 'reset'
  enclaveAddress?: string
  userAddress?: string
  durationHours?: number
  budgetUsdc?: number | string
  spentUsdc?: number | string
  autoExecute?: boolean
  sessionScope?: 'marketplace' | 'copilot'

  // Legacy / internal indexing state
  isBridge?: boolean
  indexingOnChain?: boolean
}

export interface BroadcastMessage {
  id: string
  type?: BroadcastType
  title: string
  status: BroadcastStatus
  badgeText?: string
  details?: BroadcastDetails
  /** Explanatory text rendered only for 'failed' and 'canceled' statuses. */
  message?: string
  timestamp?: number
  autoClose?: boolean
  autoCloseDelay?: number
  /** Optional background poller that resolves the on-chain txHash before transitioning to 'success'. */
  txPoller?: BroadcastTxPoller
  /** Target success title/badge applied once txPoller resolves a valid txHash. */
  pendingSuccess?: BroadcastPendingSuccess
  /** Optional side-effect hook invoked once background polling resolves a valid txHash. */
  onTxResolved?: (txHash: string) => void
}

interface BroadcastContextType {
  broadcasts: BroadcastMessage[]
  addBroadcast: (message: Omit<BroadcastMessage, 'id'>) => string
  updateBroadcast: (id: string, updates: Partial<Omit<BroadcastMessage, 'id'>>) => void
  removeBroadcast: (id: string) => void
  clearBroadcasts: () => void
}

const BroadcastContext = createContext<BroadcastContextType>({
  broadcasts: [],
  addBroadcast: () => '',
  updateBroadcast: () => { },
  removeBroadcast: () => { },
  clearBroadcasts: () => { },
})

export const useBroadcast = () => useContext(BroadcastContext)
function getChainIconMeta(chain?: string): { iconId: string; name: string; isSolana?: boolean } | null {
  if (!chain || !isKnownChain(chain)) return null
  const iconId = getChainIconId(chain)
  const name = getChainDisplayName(chain)
  const isSolana = isSolanaChain(chain)
  return { iconId, name, isSolana }
}

export function ChainIconBadge({
  chain,
  size = 16,
  className = '',
}: {
  chain?: string
  size?: number
  className?: string
}) {
  const meta = getChainIconMeta(chain)
  if (!meta) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`rounded-full bg-slate-800 flex items-center justify-center shrink-0 ${className}`}
      >
        <Layers className="w-2.5 h-2.5 text-slate-400" />
      </div>
    )
  }

  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        overflow: 'hidden',
        clipPath: 'circle(50% at 50% 50%)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
      className={className}
      title={meta.name || chain}
    >
      <ChainIcon
        chainKeyOrIconId={chain || meta.iconId || 'arc'}
        name={meta.name}
        size={size}
        className="rounded-full overflow-hidden"
      />
    </div>
  )
}

function isInjectiveChain(chainKey?: string): boolean {
  return Boolean(chainKey && chainKey.toLowerCase().includes('injective'))
}

function isValidBroadcastTxHash(hash?: string, network?: string): boolean {
  if (!hash || typeof hash !== 'string') return false
  const trimmed = hash.trim()
  if (/^0x[a-fA-F0-9]{10,}$/.test(trimmed)) return true
  if (isSolanaChain(network) && isValidSolanaTxSignature(trimmed)) return true
  if (isInjectiveChain(network) && isValidInjectiveCosmosTxHash(trimmed)) return true
  return false
}

function isValidBroadcastAddress(address?: string, network?: string): boolean {
  if (!address || typeof address !== 'string') return false
  const trimmed = address.trim()
  if (/^0x[a-fA-F0-9]{10,}$/.test(trimmed)) return true
  if (isValidInjectiveAddress(trimmed)) return true
  if (isSolanaChain(network) && isValidSolanaAddress(trimmed)) return true
  return false
}

const getExplorerLink = (hash: string, network?: string, mode?: NetworkMode) => {
  if (!isValidBroadcastTxHash(hash, network)) {
    return '#'
  }
  return getExplorerTxUrl(network, hash.trim(), mode)
}

const getExplorerAddressLink = (address?: string, network?: string, mode?: NetworkMode) => {
  if (!address) return '#'
  return getExplorerAddressUrl(network, address, mode)
}

const getExplorerName = (network?: string, mode?: NetworkMode) => getRegistryExplorerName(network, mode)

export function shortenAddress(address?: string, start = 6, end = 4): string {
  if (!address) return ''
  if (address.length <= start + end) return address
  return `${address.slice(0, start)}...${address.slice(-end)}`
}

export function ExplorerAddressBadge({
  address,
  network,
  mode,
  label,
  className = '',
  showExternalIcon = true,
}: {
  address?: string
  network?: string
  mode?: NetworkMode
  label?: string
  className?: string
  showExternalIcon?: boolean
}) {
  const { mode: activeMode } = useNetworkMode()
  if (!address) return null
  const trimmed = address.trim()
  const effectiveMode = mode ?? activeMode
  const isInjectiveAddr = isValidInjectiveAddress(trimmed)
  const isRealAddress = isValidBroadcastAddress(trimmed, network)
  const targetNetwork =
    isInjectiveAddr && !isInjectiveChain(network)
      ? effectiveMode === 'mainnet'
        ? 'Injective'
        : 'Injective_Testnet'
      : network

  const explorerUrl = isRealAddress ? getExplorerAddressLink(trimmed, targetNetwork, effectiveMode) : '#'
  const formattedAddress = shortenAddress(trimmed, 6, 4)

  if (!isRealAddress) {
    return (
      <span className={`font-mono text-[11px] text-white font-medium ${className}`} title={trimmed}>
        {label ? `${label} (${trimmed})` : trimmed}
      </span>
    )
  }

  return (
    <a
      href={explorerUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={`group/addr inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-white hover:text-indigo-400 transition-colors duration-150 cursor-pointer no-underline ${className}`}
      title={`View ${trimmed} on ${getExplorerName(targetNetwork, effectiveMode)}`}
      onClick={(e) => e.stopPropagation()}
    >
      <span className="text-white group-hover/addr:text-indigo-400 hover:text-indigo-400 transition-colors duration-150">
        {label ? `${label} (${formattedAddress})` : formattedAddress}
      </span>
      {showExternalIcon && (
        <ArrowUpRightFromSquare className="w-2.5 h-2.5 text-white group-hover/addr:text-indigo-400 group-hover/addr:translate-x-0.5 group-hover/addr:-translate-y-0.5 transition-all duration-200 shrink-0" />
      )}
    </a>
  )
}

function inferBroadcastType(broadcast: BroadcastMessage): BroadcastType {
  if (broadcast.type) return broadcast.type
  const title = (broadcast.title || '').toLowerCase()
  const badge = (broadcast.badgeText || '').toLowerCase()
  const details = broadcast.details

  if (
    details?.sessionAction ||
    details?.enclaveAddress ||
    title.includes('session') ||
    title.includes('enclave') ||
    badge.includes('session') ||
    badge.includes('enclave')
  ) {
    return 'session'
  }
  if (details?.isBridge || title.includes('bridg') || badge.includes('cctp')) return 'bridge'
  if (title.includes('swap') || badge.includes('swap') || badge.includes('swapped')) return 'swap'
  if (details?.poolName || details?.poolAction || title.includes('vault') || title.includes('pool') || title.includes('liquidity') || title.includes('zap') || title.includes('reward') || title.includes('claim')) return 'pool'
  if (title.includes('deposit') || badge.includes('deposit')) return 'deposit'
  if (title.includes('send') || title.includes('transfer') || badge.includes('gasless') || details?.recipient) return 'send'

  return 'system'
}

export function requiresBroadcastTxHash(opType: BroadcastType, details?: BroadcastDetails): boolean {
  if (opType === 'bridge' || opType === 'send' || opType === 'swap' || opType === 'deposit' || opType === 'pool') return true
  if (opType === 'session') {
    return Boolean(details?.amount && Number(details.amount) > 0)
  }
  return false
}

function resolveBroadcastExplorerChain(
  opType: BroadcastType,
  details: BroadcastDetails | undefined,
  mode: NetworkMode
): string | undefined {
  const defaultArcKey = getActiveArcKey(mode)
  return opType === 'bridge' || details?.bridgeMode === 'gateway'
    ? (details?.destChain || details?.network)
    : (details?.network ||
      details?.destChain ||
      details?.toChain ||
      details?.sourceChain ||
      details?.fromChain ||
      defaultArcKey)
}

export function hasBroadcastTxLink(
  opType: BroadcastType,
  details: BroadcastDetails | undefined,
  mode: NetworkMode
): boolean {
  const explorerChain = resolveBroadcastExplorerChain(opType, details, mode)
  const isBridgeOp = opType === 'bridge'
  const destHashChain = details?.destChain || explorerChain
  const sourceHashChain = details?.sourceChain || explorerChain
  const rawTxHash = isBridgeOp
    ? (isValidBroadcastTxHash(details?.destTxHash, destHashChain)
      ? details!.destTxHash!
      : isValidBroadcastTxHash(details?.txHash, destHashChain)
        ? details!.txHash!
        : '')
    : (isValidBroadcastTxHash(details?.txHash, explorerChain)
      ? details!.txHash!
      : isValidBroadcastTxHash(details?.destTxHash, destHashChain)
        ? details!.destTxHash!
        : isValidBroadcastTxHash(details?.sourceTxHash, sourceHashChain)
          ? details!.sourceTxHash!
          : (details?.txHash || details?.destTxHash || details?.sourceTxHash || ''))

  const effectiveChain = isBridgeOp
    ? (details?.destChain || explorerChain)
    : (details?.bridgeMode === 'gateway'
      ? (details?.destChain || explorerChain)
      : (isValidBroadcastTxHash(details?.txHash, explorerChain)
        ? explorerChain
        : (details?.sourceChain || explorerChain)))

  const hasValidTxHash = isValidBroadcastTxHash(rawTxHash, effectiveChain)
  const candidateExplorerUrl = isBridgeOp
    ? (details?.destExplorerUrl || details?.explorerUrl)
    : (details?.explorerUrl || details?.destExplorerUrl || details?.sourceExplorerUrl)
  const hasExplorerUrl = Boolean(
    candidateExplorerUrl &&
    typeof candidateExplorerUrl === 'string' &&
    candidateExplorerUrl !== '#' &&
    !candidateExplorerUrl.includes('/address/')
  )
  const canResolveLink = !isBridgeOp || Boolean(details?.destChain || explorerChain || hasExplorerUrl)
  return (hasValidTxHash || hasExplorerUrl) && canResolveLink
}

export async function pollBroadcastTxHash(
  poller: BroadcastTxPoller,
  options?: {
    chain?: string
    maxAttempts?: number
    intervalMs?: number
    isAborted?: () => boolean
  }
): Promise<{ txHash: string; explorerUrl?: string } | null> {
  const maxAttempts = options?.maxAttempts ?? 3
  const intervalMs = options?.intervalMs ?? 2000
  const isAborted = options?.isAborted ?? (() => false)

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (isAborted()) return null
    try {
      const result = await poller()
      if (isAborted()) return null
      const candidateHash = typeof result === 'string' ? result : result?.txHash
      const candidateExplorerUrl = typeof result === 'object' && result ? result.explorerUrl : undefined
      if (isValidBroadcastTxHash(candidateHash, options?.chain)) {
        return {
          txHash: candidateHash!.trim(),
          explorerUrl: candidateExplorerUrl,
        }
      }
    } catch {
      // Transient polling errors are retried until maxAttempts is exhausted.
    }
    if (attempt < maxAttempts && !isAborted()) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs))
    }
  }
  return null
}

export const MAX_VISIBLE_BROADCASTS = 5

export function createBroadcastId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function capBroadcastQueue(
  items: BroadcastMessage[],
  maxCount: number = MAX_VISIBLE_BROADCASTS
): BroadcastMessage[] {
  if (maxCount <= 0) return []
  if (items.length <= maxCount) return items
  const next = [...items]
  while (next.length > maxCount) {
    let evictIndex = -1
    // Prefer evicting the oldest settled card while never dropping the newly prepended head.
    for (let i = next.length - 1; i >= 1; i--) {
      if (next[i].status !== 'pending') {
        evictIndex = i
        break
      }
    }
    next.splice(evictIndex === -1 ? next.length - 1 : evictIndex, 1)
  }
  return next
}

export function resolveBroadcastAutoClose(
  status: BroadcastStatus,
  explicitAutoClose?: boolean,
  explicitDelay?: number,
  isUpdate = false
): { autoClose: boolean; autoCloseDelay: number } {
  const defaultAutoClose = isUpdate
    ? status !== 'pending'
    : status === 'success' || status === 'info' || status === 'canceled'
  return {
    autoClose: explicitAutoClose ?? defaultAutoClose,
    autoCloseDelay: explicitDelay ?? 5000,
  }
}

interface DeferredBroadcastSuccess extends BroadcastPendingSuccess {
  onTxResolved?: (txHash: string) => void
  isBridge: boolean
  chain?: string
  mode: NetworkMode
}

export function BroadcastProvider({ children }: { children: React.ReactNode }) {
  const { mode: activeMode } = useNetworkMode()
  const [broadcasts, setBroadcasts] = useState<BroadcastMessage[]>([])
  const broadcastsRef = useRef<BroadcastMessage[]>([])
  broadcastsRef.current = broadcasts

  const pollCancelersRef = useRef<Map<string, () => void>>(new Map())
  const pendingSuccessRef = useRef<Map<string, DeferredBroadcastSuccess>>(new Map())

  const cancelTxPolling = useCallback((id: string) => {
    const cancel = pollCancelersRef.current.get(id)
    if (cancel) {
      cancel()
      pollCancelersRef.current.delete(id)
    }
  }, [])

  useEffect(() => {
    return () => {
      for (const cancel of pollCancelersRef.current.values()) {
        cancel()
      }
      pollCancelersRef.current.clear()
      pendingSuccessRef.current.clear()
    }
  }, [])

  useEffect(() => {
    const activeIds = new Set(broadcasts.map((item) => item.id))
    for (const activePollId of Array.from(pollCancelersRef.current.keys())) {
      if (!activeIds.has(activePollId)) {
        cancelTxPolling(activePollId)
        pendingSuccessRef.current.delete(activePollId)
      }
    }
  }, [broadcasts, cancelTxPolling])

  const removeBroadcast = useCallback((id: string) => {
    cancelTxPolling(id)
    pendingSuccessRef.current.delete(id)
    setBroadcasts(prev => prev.filter(item => item.id !== id))
  }, [cancelTxPolling])

  const updateBroadcastRef = useRef<(id: string, updates: Partial<Omit<BroadcastMessage, 'id'>>) => void>(() => {})

  const startTxPolling = useCallback(
    (
      id: string,
      poller: BroadcastTxPoller,
      meta: { isBridge: boolean; chain?: string; mode: NetworkMode }
    ) => {
      cancelTxPolling(id)
      let aborted = false
      pollCancelersRef.current.set(id, () => {
        aborted = true
      })

      void pollBroadcastTxHash(poller, {
        chain: meta.chain,
        isAborted: () => aborted,
      }).then((resolved) => {
        if (aborted) return
        pollCancelersRef.current.delete(id)

        if (resolved?.txHash) {
          const deferred = pendingSuccessRef.current.get(id)
          pendingSuccessRef.current.delete(id)
          const resolvedUrl =
            resolved.explorerUrl ||
            (meta.chain ? getExplorerTxUrl(meta.chain, resolved.txHash, meta.mode) : undefined)

          updateBroadcastRef.current(id, {
            status: 'success',
            ...(deferred?.title ? { title: deferred.title } : {}),
            badgeText: deferred?.badgeText || 'Confirmed',
            autoClose: deferred?.autoClose,
            autoCloseDelay: deferred?.autoCloseDelay,
            details: {
              txHash: resolved.txHash,
              ...(meta.isBridge
                ? { destTxHash: resolved.txHash, destExplorerUrl: resolvedUrl }
                : {}),
              explorerUrl: resolvedUrl,
              indexingOnChain: false,
            },
          })

          if (deferred?.onTxResolved) {
            try {
              deferred.onTxResolved(resolved.txHash)
            } catch {
              // Caller post-resolution hooks must not disrupt notification state.
            }
          }
          return
        }

        // Polling exhausted without an on-chain hash: stop spinning and point user to explorer.
        updateBroadcastRef.current(id, {
          status: 'info',
          badgeText: 'Check explorer',
          autoClose: false,
          details: {
            indexingOnChain: false,
          },
        })
      })
    },
    [cancelTxPolling]
  )

  const addBroadcast = useCallback((item: Omit<BroadcastMessage, 'id'>) => {
    const id = createBroadcastId()
    const { txPoller, pendingSuccess, onTxResolved, ...rest } = item
    const effectiveMode: NetworkMode = rest.details?.networkMode ?? activeMode
    const baseDetails: BroadcastDetails | undefined = rest.details
      ? { ...rest.details, networkMode: effectiveMode }
      : rest.details
    const opType = inferBroadcastType({ ...rest, id, details: baseDetails })
    const targetChain = resolveBroadcastExplorerChain(opType, baseDetails, effectiveMode)
    const hasTx = hasBroadcastTxLink(opType, baseDetails, effectiveMode)

    let nextStatus = rest.status
    let nextTitle = rest.title
    let nextBadge = rest.badgeText
    let nextAutoClose = rest.autoClose
    let nextDetails = baseDetails
    let shouldStartPoll = false

    if (nextStatus === 'success' && requiresBroadcastTxHash(opType, baseDetails) && !hasTx) {
      pendingSuccessRef.current.set(id, {
        title: pendingSuccess?.title || rest.title,
        badgeText: pendingSuccess?.badgeText || rest.badgeText || 'Confirmed',
        autoClose: pendingSuccess?.autoClose ?? rest.autoClose,
        autoCloseDelay: pendingSuccess?.autoCloseDelay ?? rest.autoCloseDelay,
        onTxResolved,
        isBridge: opType === 'bridge',
        chain: targetChain,
        mode: effectiveMode,
      })

      if (txPoller) {
        nextStatus = 'pending'
        nextTitle = 'Indexing Transaction...'
        nextBadge = 'Indexing'
        nextAutoClose = false
        nextDetails = { ...(baseDetails || {}), networkMode: effectiveMode, indexingOnChain: true }
        shouldStartPoll = true
      } else {
        nextStatus = 'info'
        nextBadge = 'Check explorer'
        nextAutoClose = false
        nextDetails = { ...(baseDetails || {}), networkMode: effectiveMode, indexingOnChain: false }
      }
    } else if (nextStatus === 'pending' && txPoller && !hasTx) {
      pendingSuccessRef.current.set(id, {
        title: pendingSuccess?.title || rest.title,
        badgeText: pendingSuccess?.badgeText || 'Confirmed',
        autoClose: pendingSuccess?.autoClose,
        autoCloseDelay: pendingSuccess?.autoCloseDelay,
        onTxResolved,
        isBridge: opType === 'bridge',
        chain: targetChain,
        mode: effectiveMode,
      })
      nextBadge = rest.badgeText || 'Indexing'
      nextAutoClose = false
      nextDetails = { ...(baseDetails || {}), networkMode: effectiveMode, indexingOnChain: true }
      shouldStartPoll = true
    }

    const timerConfig = resolveBroadcastAutoClose(nextStatus, nextAutoClose, rest.autoCloseDelay, false)
    const newBroadcast: BroadcastMessage = {
      ...rest,
      id,
      title: nextTitle,
      status: nextStatus,
      badgeText: nextBadge,
      timestamp: Date.now(),
      details: nextDetails,
      ...timerConfig,
    }

    setBroadcasts(prev => capBroadcastQueue([newBroadcast, ...prev]))
    if (shouldStartPoll && txPoller) {
      startTxPolling(id, txPoller, {
        isBridge: opType === 'bridge',
        chain: targetChain,
        mode: effectiveMode,
      })
    }
    return id
  }, [activeMode, startTxPolling])

  const updateBroadcast = useCallback((id: string, updates: Partial<Omit<BroadcastMessage, 'id'>>) => {
    const timestamp = Date.now()
    const { txPoller, pendingSuccess, onTxResolved, ...restUpdates } = updates
    const existing = broadcastsRef.current.find(item => item.id === id)
    const effectiveMode: NetworkMode =
      restUpdates.details?.networkMode ?? existing?.details?.networkMode ?? activeMode
    const mergedDetails: BroadcastDetails | undefined = restUpdates.details
      ? {
          ...existing?.details,
          ...restUpdates.details,
          networkMode: effectiveMode,
        }
      : existing?.details
    const candidateOpType = inferBroadcastType({
      id,
      type: restUpdates.type ?? existing?.type,
      title: restUpdates.title ?? existing?.title ?? '',
      status: restUpdates.status ?? existing?.status ?? 'pending',
      badgeText: restUpdates.badgeText ?? existing?.badgeText,
      details: mergedDetails,
    })
    const targetChain = resolveBroadcastExplorerChain(candidateOpType, mergedDetails, effectiveMode)
    const hasTx = hasBroadcastTxLink(candidateOpType, mergedDetails, effectiveMode)

    let effectiveUpdates: Partial<Omit<BroadcastMessage, 'id'>> = { ...restUpdates }
    let pollToStart: { poller: BroadcastTxPoller; isBridge: boolean; chain?: string; mode: NetworkMode } | null = null
    let shouldCancelPoll = false

    const requestedStatus = restUpdates.status ?? existing?.status
    const isAlreadyPolling = pollCancelersRef.current.has(id)

    if (
      restUpdates.status === 'success' &&
      requiresBroadcastTxHash(candidateOpType, mergedDetails) &&
      !hasTx
    ) {
      const prevDeferred = pendingSuccessRef.current.get(id)
      pendingSuccessRef.current.set(id, {
        title: pendingSuccess?.title || restUpdates.title || prevDeferred?.title || existing?.title || 'Transaction Confirmed',
        badgeText: pendingSuccess?.badgeText || restUpdates.badgeText || prevDeferred?.badgeText || 'Confirmed',
        autoClose: pendingSuccess?.autoClose ?? restUpdates.autoClose ?? prevDeferred?.autoClose,
        autoCloseDelay: pendingSuccess?.autoCloseDelay ?? restUpdates.autoCloseDelay ?? prevDeferred?.autoCloseDelay,
        onTxResolved: onTxResolved ?? prevDeferred?.onTxResolved,
        isBridge: candidateOpType === 'bridge',
        chain: targetChain,
        mode: effectiveMode,
      })

      if (txPoller || isAlreadyPolling) {
        effectiveUpdates = {
          ...restUpdates,
          title: existing?.title || 'Indexing Transaction...',
          status: 'pending',
          badgeText: 'Indexing',
          autoClose: false,
          details: {
            ...(restUpdates.details || {}),
            indexingOnChain: true,
          },
        }
        if (txPoller) {
          pollToStart = {
            poller: txPoller,
            isBridge: candidateOpType === 'bridge',
            chain: targetChain,
            mode: effectiveMode,
          }
        }
      } else {
        effectiveUpdates = {
          ...restUpdates,
          title: existing?.title || restUpdates.title,
          status: 'info',
          badgeText: 'Check explorer',
          autoClose: false,
          details: {
            ...(restUpdates.details || {}),
            indexingOnChain: false,
          },
        }
      }
    } else if (requestedStatus === 'pending' && txPoller && !hasTx) {
      const prevDeferred = pendingSuccessRef.current.get(id)
      pendingSuccessRef.current.set(id, {
        title: pendingSuccess?.title || prevDeferred?.title || restUpdates.title || existing?.title || 'Transaction Confirmed',
        badgeText: pendingSuccess?.badgeText || prevDeferred?.badgeText || 'Confirmed',
        autoClose: pendingSuccess?.autoClose ?? prevDeferred?.autoClose,
        autoCloseDelay: pendingSuccess?.autoCloseDelay ?? prevDeferred?.autoCloseDelay,
        onTxResolved: onTxResolved ?? prevDeferred?.onTxResolved,
        isBridge: candidateOpType === 'bridge',
        chain: targetChain,
        mode: effectiveMode,
      })
      effectiveUpdates = {
        ...restUpdates,
        status: 'pending',
        badgeText: restUpdates.badgeText || 'Indexing',
        autoClose: false,
        details: {
          ...(restUpdates.details || {}),
          indexingOnChain: true,
        },
      }
      pollToStart = {
        poller: txPoller,
        isBridge: candidateOpType === 'bridge',
        chain: targetChain,
        mode: effectiveMode,
      }
    } else if (hasTx || restUpdates.status === 'failed' || restUpdates.status === 'canceled') {
      shouldCancelPoll = true
      const deferred = pendingSuccessRef.current.get(id)
      pendingSuccessRef.current.delete(id)
      if (hasTx && deferred && restUpdates.status === undefined) {
        effectiveUpdates = {
          ...restUpdates,
          status: 'success',
          title: restUpdates.title || deferred.title,
          badgeText: restUpdates.badgeText || deferred.badgeText || 'Confirmed',
          autoClose: restUpdates.autoClose ?? deferred.autoClose,
          autoCloseDelay: restUpdates.autoCloseDelay ?? deferred.autoCloseDelay,
          details: {
            ...(restUpdates.details || {}),
            indexingOnChain: false,
          },
        }
      } else if (restUpdates.details || existing?.details?.indexingOnChain) {
        effectiveUpdates = {
          ...restUpdates,
          details: {
            ...(restUpdates.details || {}),
            indexingOnChain: false,
          },
        }
      }
    }

    setBroadcasts(prev => {
      // Swap tracking survives a reload, and a user can close the card before settlement.
      if (effectiveUpdates.type === 'swap' && effectiveUpdates.title && effectiveUpdates.status && !prev.some(item => item.id === id)) {
        const timerConfig = resolveBroadcastAutoClose(effectiveUpdates.status, effectiveUpdates.autoClose, effectiveUpdates.autoCloseDelay, true)
        return capBroadcastQueue([{
          ...effectiveUpdates,
          id,
          timestamp,
          title: effectiveUpdates.title,
          status: effectiveUpdates.status,
          details: effectiveUpdates.details
            ? { ...effectiveUpdates.details, networkMode: effectiveUpdates.details.networkMode ?? activeMode }
            : effectiveUpdates.details,
          ...timerConfig,
        }, ...prev])
      }
      return prev.map(item => {
        if (item.id !== id) return item
        const nextStatus = effectiveUpdates.status ?? item.status
        const updated: BroadcastMessage = {
          ...item,
          ...effectiveUpdates,
          details: effectiveUpdates.details
            ? {
                ...item.details,
                ...effectiveUpdates.details,
                networkMode: effectiveUpdates.details.networkMode ?? item.details?.networkMode ?? activeMode,
              }
            : item.details,
        }
        if (effectiveUpdates.status !== undefined) {
          const timerConfig = resolveBroadcastAutoClose(
            nextStatus,
            effectiveUpdates.autoClose,
            effectiveUpdates.autoCloseDelay ?? item.autoCloseDelay,
            true
          )
          updated.autoClose = timerConfig.autoClose
          updated.autoCloseDelay = timerConfig.autoCloseDelay
        } else if (effectiveUpdates.autoClose !== undefined || effectiveUpdates.autoCloseDelay !== undefined) {
          updated.autoClose = effectiveUpdates.autoClose ?? item.autoClose
          updated.autoCloseDelay = effectiveUpdates.autoCloseDelay ?? item.autoCloseDelay
        }
        return updated
      })
    })

    if (shouldCancelPoll) {
      cancelTxPolling(id)
    } else if (pollToStart) {
      startTxPolling(id, pollToStart.poller, {
        isBridge: pollToStart.isBridge,
        chain: pollToStart.chain,
        mode: pollToStart.mode,
      })
    }
  }, [activeMode, cancelTxPolling, startTxPolling])

  updateBroadcastRef.current = updateBroadcast

  const clearBroadcasts = useCallback(() => {
    for (const cancel of pollCancelersRef.current.values()) {
      cancel()
    }
    pollCancelersRef.current.clear()
    pendingSuccessRef.current.clear()
    setBroadcasts([])
  }, [])

  return (
    <BroadcastContext.Provider
      value={{ broadcasts, addBroadcast, updateBroadcast, removeBroadcast, clearBroadcasts }}
    >
      {children}
      <BroadcastContainer broadcasts={broadcasts} onRemove={removeBroadcast} />
    </BroadcastContext.Provider>
  )
}

function BroadcastContainer({
  broadcasts,
  onRemove,
}: {
  broadcasts: BroadcastMessage[]
  onRemove: (id: string) => void
}) {
  if (broadcasts.length === 0) return null

  const content = (
    <div
      aria-live="polite"
      aria-atomic="false"
      role="region"
      aria-label="Transaction and broadcast notifications"
      className="fixed bottom-6 left-6 z-[100000] flex flex-col-reverse gap-3 w-[calc(100vw-3rem)] sm:w-[460px] md:w-[480px] lg:w-[500px] max-w-[500px] pointer-events-none"
      style={{ fontFamily: 'var(--fonts--dm-sans, sans-serif)' }}
    >
      {broadcasts.map(broadcast => (
        <BroadcastCard key={broadcast.id} broadcast={broadcast} onRemove={onRemove} />
      ))}
    </div>
  )

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(content, document.body)
  }

  return content
}

export function BroadcastCard({
  broadcast,
  onRemove,
}: {
  broadcast: BroadcastMessage
  onRemove: (id: string) => void
}) {
  const { id, title, status, badgeText, details, message, autoClose, autoCloseDelay } = broadcast
  const { mode: activeMode } = useNetworkMode()
  const effectiveMode: NetworkMode = details?.networkMode ?? activeMode
  const defaultArcKey = getActiveArcKey(effectiveMode)
  const opType = inferBroadcastType(broadcast)

  const effectiveDelay = autoCloseDelay || 5000
  const cycleKey = `${status}:${Boolean(autoClose)}:${effectiveDelay}`
  const [isHovered, setIsHovered] = useState(false)
  const remainingTimeRef = useRef<number>(effectiveDelay)
  const lastCycleKeyRef = useRef<string>(cycleKey)
  const startTimeRef = useRef<number>(Date.now())
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (lastCycleKeyRef.current !== cycleKey) {
      lastCycleKeyRef.current = cycleKey
      remainingTimeRef.current = effectiveDelay
    }

    if (!autoClose || status === 'pending') {
      if (timerRef.current) clearTimeout(timerRef.current)
      return
    }

    if (isHovered) {
      if (timerRef.current) clearTimeout(timerRef.current)
      return
    }

    startTimeRef.current = Date.now()
    timerRef.current = setTimeout(() => {
      onRemove(id)
    }, remainingTimeRef.current)

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [id, cycleKey, autoClose, status, effectiveDelay, isHovered, onRemove])

  const handleMouseEnter = () => {
    if (!autoClose || status === 'pending') return
    const elapsed = Date.now() - startTimeRef.current
    remainingTimeRef.current = Math.max(200, remainingTimeRef.current - elapsed)
    setIsHovered(true)
  }

  const handleMouseLeave = () => {
    if (!autoClose || status === 'pending') return
    setIsHovered(false)
  }

  const defaultBadge =
    status === 'pending'
      ? 'Pending'
      : status === 'success'
        ? 'Success'
        : status === 'canceled'
          ? 'Canceled'
          : status === 'failed'
            ? 'Failed'
            : 'Info'

  const displayBadge = badgeText || defaultBadge

  const isPending = status === 'pending'
  const isSuccess = status === 'success'
  const isFailed = status === 'failed'
  const isCanceled = status === 'canceled'

  // Chain to display explorer for (bridges never guess a fallback destination chain)
  const explorerChain =
    opType === 'bridge' || details?.bridgeMode === 'gateway'
      ? (details?.destChain || details?.network)
      : (details?.network ||
        details?.destChain ||
        details?.toChain ||
        details?.sourceChain ||
        details?.fromChain ||
        defaultArcKey)

  return (
    <div
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className="w-full pointer-events-auto animate-slide-in-left relative overflow-hidden rounded-2xl p-4 transition-all duration-300"
      style={{
        background: 'rgba(13, 19, 35, 0.96)',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
        border: isPending
          ? '1px solid rgba(56, 189, 248, 0.4)'
          : isSuccess
            ? '1px solid rgba(52, 211, 153, 0.4)'
            : isCanceled
              ? '1px solid rgba(245, 158, 11, 0.45)'
              : isFailed
                ? '1px solid rgba(248, 113, 113, 0.4)'
                : '1px solid rgba(148, 163, 184, 0.25)',
        boxShadow: isPending
          ? '0 12px 32px -4px rgba(6, 182, 212, 0.25), 0 0 16px rgba(56, 189, 248, 0.15)'
          : isSuccess
            ? '0 12px 32px -4px rgba(16, 185, 129, 0.25), 0 0 16px rgba(52, 211, 153, 0.15)'
            : isCanceled
              ? '0 12px 32px -4px rgba(245, 158, 11, 0.25), 0 0 16px rgba(251, 191, 36, 0.15)'
              : isFailed
                ? '0 12px 32px -4px rgba(239, 68, 68, 0.25), 0 0 16px rgba(248, 113, 113, 0.15)'
                : '0 12px 32px -4px rgba(0, 0, 0, 0.5)',
      }}
    >
      {/* Pending Animated Glow Line at Top */}
      {isPending && (
        <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-transparent via-cyan-400 to-transparent animate-pulse" />
      )}

      {/* TOP ROW: Icon + Title + Badge + Close Button */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {/* Status Icon */}
          <div className="shrink-0 flex items-center justify-center">
            {isPending && (
              <div className="w-6 h-6 rounded-full bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center">
                <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin" />
              </div>
            )}
            {isSuccess && (
              <div className="w-6 h-6 rounded-full bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              </div>
            )}
            {isCanceled && (
              <div className="w-6 h-6 rounded-full bg-amber-500/15 border border-amber-500/40 flex items-center justify-center">
                <Ban className="w-3.5 h-3.5 text-amber-400" />
              </div>
            )}
            {isFailed && (
              <div className="w-6 h-6 rounded-full bg-rose-500/15 border border-rose-500/40 flex items-center justify-center">
                <AlertCircle className="w-4 h-4 text-rose-400" />
              </div>
            )}
            {!isPending && !isSuccess && !isFailed && !isCanceled && (
              <div className="w-6 h-6 rounded-full bg-blue-500/15 border border-blue-500/40 flex items-center justify-center">
                <div className="w-2 h-2 rounded-full bg-blue-400" />
              </div>
            )}
          </div>

          {/* Title */}
          <span className="text-sm font-semibold text-white truncate tracking-wide">
            {title}
          </span>

          {/* Status Badge Pill */}
          <span
            className="shrink-0 px-2 py-0.5 text-[10px] font-bold rounded-full border uppercase tracking-wider"
            style={{
              background: isPending
                ? 'rgba(6, 182, 212, 0.15)'
                : isSuccess
                  ? 'rgba(16, 185, 129, 0.15)'
                  : isCanceled
                    ? 'rgba(245, 158, 11, 0.15)'
                    : isFailed
                      ? 'rgba(239, 68, 68, 0.15)'
                      : 'rgba(148, 163, 184, 0.15)',
              borderColor: isPending
                ? 'rgba(6, 182, 212, 0.4)'
                : isSuccess
                  ? 'rgba(16, 185, 129, 0.4)'
                  : isCanceled
                    ? 'rgba(245, 158, 11, 0.4)'
                    : isFailed
                      ? 'rgba(239, 68, 68, 0.4)'
                      : 'rgba(148, 163, 184, 0.3)',
              color: isPending
                ? '#38bdf8'
                : isSuccess
                  ? '#34d399'
                  : isCanceled
                    ? '#fbbf24'
                    : isFailed
                      ? '#f87171'
                      : '#cbd5e1',
            }}
          >
            {displayBadge}
          </span>
        </div>

        {/* Close Button */}
        <button
          onClick={() => onRemove(id)}
          className="shrink-0 p-1 text-slate-400 hover:text-white rounded-lg transition-colors cursor-pointer"
          aria-label="Close notification"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* DEDICATED TEMPLATE BODIES ACCORDING TO OPERATION TYPE */}
      {opType === 'send' && <SendBroadcastContent details={details} mode={effectiveMode} />}
      {opType === 'bridge' && <BridgeBroadcastContent details={details} status={status} />}
      {opType === 'swap' && <SwapBroadcastContent details={details} status={status} mode={effectiveMode} />}
      {opType === 'pool' && <PoolBroadcastContent details={details} status={status} mode={effectiveMode} />}
      {opType === 'deposit' && (details?.poolName ? <PoolBroadcastContent details={details} status={status} mode={effectiveMode} /> : <DepositBroadcastContent details={details} status={status} mode={effectiveMode} />)}
      {opType === 'session' && <SessionBroadcastContent details={details} status={status} mode={effectiveMode} />}
      {opType === 'system' && details?.poolName && <PoolBroadcastContent details={details} status={status} mode={effectiveMode} />}

      {/* ERROR / EXPLANATION MESSAGE */}
      {(isFailed || isCanceled) && message && (
        <p
          className={`mt-3 text-xs text-left leading-relaxed break-words font-sans p-2.5 rounded-xl border ${isCanceled
            ? 'text-amber-300/90 bg-amber-500/10 border-amber-500/25'
            : 'text-rose-300/90 bg-rose-500/10 border-rose-500/20'
            }`}
        >
          {message}
        </p>
      )}

      {/* BOTTOM ROW: On-Chain Transaction Link */}
      {(() => {
        const isBridgeOp = opType === 'bridge'
        const destHashChain = details?.destChain || explorerChain
        const sourceHashChain = details?.sourceChain || explorerChain
        const rawTxHash = isBridgeOp
          ? (isValidBroadcastTxHash(details?.destTxHash, destHashChain)
            ? details!.destTxHash!
            : isValidBroadcastTxHash(details?.txHash, destHashChain)
              ? details!.txHash!
              : '')
          : (isValidBroadcastTxHash(details?.txHash, explorerChain)
            ? details!.txHash!
            : isValidBroadcastTxHash(details?.destTxHash, destHashChain)
              ? details!.destTxHash!
              : isValidBroadcastTxHash(details?.sourceTxHash, sourceHashChain)
                ? details!.sourceTxHash!
                : (details?.txHash || details?.destTxHash || details?.sourceTxHash || ''))

        const effectiveChain = isBridgeOp
          ? (details?.destChain || explorerChain)
          : (details?.bridgeMode === 'gateway'
            ? (details?.destChain || explorerChain)
            : (isValidBroadcastTxHash(details?.txHash, explorerChain)
              ? explorerChain
              : (details?.sourceChain || explorerChain)))

        const hasValidTxHash = isValidBroadcastTxHash(rawTxHash, effectiveChain)
        const candidateExplorerUrl = isBridgeOp
          ? (details?.destExplorerUrl || details?.explorerUrl)
          : (details?.explorerUrl || details?.destExplorerUrl || details?.sourceExplorerUrl)
        const hasExplorerUrl = Boolean(
          candidateExplorerUrl &&
          typeof candidateExplorerUrl === 'string' &&
          candidateExplorerUrl !== '#' &&
          !candidateExplorerUrl.includes('/address/')
        )

        const canResolveLink = !isBridgeOp || Boolean(details?.destChain || explorerChain || hasExplorerUrl)

        if ((hasValidTxHash || hasExplorerUrl) && canResolveLink) {

          const finalUrl = isBridgeOp
            ? (details?.destExplorerUrl ||
              details?.explorerUrl ||
              (effectiveChain ? getExplorerLink(rawTxHash || '', effectiveChain, effectiveMode) : '#'))
            : (details?.explorerUrl ||
              (details?.bridgeMode === 'gateway' ? details?.destExplorerUrl : undefined) ||
              details?.sourceExplorerUrl ||
              details?.destExplorerUrl ||
              getExplorerLink(rawTxHash || '', effectiveChain, effectiveMode))

          if (finalUrl && finalUrl !== '#') {
            const explorerLabel = effectiveChain
              ? getExplorerName(effectiveChain, effectiveMode)
              : 'Explorer'

            return (
              <div className="mt-2 pt-2 border-slate-800/70 flex items-center justify-between gap-2 text-[11px] px-2 animate-fade-in">
                <span className="text-slate-400 font-medium">
                  Transaction:
                </span>
                <div className="flex items-center gap-1.5">
                  <a
                    href={finalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex items-center gap-1 text-slate-200 hover:text-white transition-colors cursor-pointer ml-0.5"
                  >
                    <span className="font-medium text-[11px] text-slate-200 group-hover:text-indigo-300 transition-colors">
                      {explorerLabel}
                    </span>
                    <ArrowUpRightFromSquare className="w-3 h-3 group-hover:text-indigo-300 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                  </a>
                </div>
              </div>
            )
          }
        }

        const isIndexingPending = isPending && Boolean(details?.indexingOnChain)
        const needsAddressFallback =
          !isPending &&
          !isFailed &&
          !isCanceled &&
          requiresBroadcastTxHash(opType, details)

        if (isIndexingPending || needsAddressFallback) {
          const fallbackChain =
            details?.bridgeMode === 'gateway'
              ? (details?.destChain || explorerChain)
              : (details?.sourceChain || explorerChain)
          const targetAddress = details?.recipient || details?.userAddress || details?.enclaveAddress
          const addressUrl = targetAddress && fallbackChain
            ? getExplorerAddressLink(targetAddress, fallbackChain, effectiveMode)
            : undefined

          if (!isIndexingPending && (!addressUrl || addressUrl === '#')) {
            return null
          }

          return (
            <div className="mt-2 pt-2 border-slate-800/70 flex items-center justify-between gap-2 text-[11px] px-2 animate-fade-in">
              <span className="text-slate-400 font-medium">
                Transaction:
              </span>
              <div className="flex items-center gap-1.5">
                {isIndexingPending && (
                  <span className="inline-flex items-center gap-1.5 text-[10px] text-cyan-300 bg-cyan-950/40 px-2 py-0.5 rounded border border-cyan-500/25 font-mono">
                    <Loader2 className="w-2.5 h-2.5 animate-spin text-cyan-400" />
                    Indexing on-chain...
                  </span>
                )}
                {addressUrl && addressUrl !== '#' && fallbackChain && (
                  <a
                    href={addressUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex items-center gap-1 text-slate-300 hover:text-white transition-colors cursor-pointer ml-1 text-[10px]"
                  >
                    <span className="font-medium text-slate-300 group-hover:text-indigo-300 transition-colors">
                      {getExplorerName(fallbackChain, effectiveMode)}
                    </span>
                    <ArrowUpRightFromSquare className="w-2.5 h-2.5 text-indigo-400 group-hover:text-indigo-300" />
                  </a>
                )}
              </div>
            </div>
          )
        }

        return null
      })()}

      {/* AUTO-CLOSE COUNTDOWN PROGRESS BAR */}
      {autoClose && effectiveDelay > 0 && status !== 'pending' && (
        <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-slate-800/50 overflow-hidden pointer-events-none">
          <div
            key={cycleKey}
            className="broadcast-timer-bar h-full origin-left pointer-events-none"
            style={{
              width: '100%',
              background: isSuccess
                ? 'linear-gradient(90deg, #10b981, #34d399)'
                : isCanceled
                  ? 'linear-gradient(90deg, #f59e0b, #fbbf24)'
                  : isFailed
                    ? 'linear-gradient(90deg, #ef4444, #f87171)'
                    : 'linear-gradient(90deg, #06b6d4, #38bdf8)',
              boxShadow: isSuccess
                ? '0 0 8px rgba(52, 211, 153, 0.7)'
                : isCanceled
                  ? '0 0 8px rgba(251, 191, 36, 0.7)'
                  : isFailed
                    ? '0 0 8px rgba(248, 113, 113, 0.7)'
                    : '0 0 8px rgba(56, 189, 248, 0.7)',
              animation: `broadcastTimerShrink ${effectiveDelay}ms linear forwards`,
              animationPlayState: isHovered ? 'paused' : 'running',
            }}
          />
        </div>
      )}
    </div>
  )
}

/* ========================================================================== */
/* 1. SEND BROADCAST TEMPLATE (Varlık + Alıcı Cüzdan + Ağ)                      */
/* ========================================================================== */
function SendBroadcastContent({ details, mode }: { details?: BroadcastDetails; mode: NetworkMode }) {
  if (!details) return null

  const sendAmount = details.amount || details.fromAmount || ''
  const tokenSym = details.tokenSymbol || details.fromSymbol || 'USDC'
  const tokenIconSrc = details.tokenIcon || details.fromIcon || TOKEN_ICON_MAP[tokenSym]
  const recipientAddr = details.recipient || ''
  const network = details.network || getActiveArcKey(mode)

  return (
    <div className="mt-3 pt-2.5 border-t border-slate-800/80 space-y-2">
      {/* Top Row: Amount & Network */}
      <div className="flex items-center justify-between gap-2 text-xs">
        {/* Transferred Asset */}
        <div className="flex items-center gap-1.5 bg-slate-900/80 px-2.5 py-1 rounded-xl border border-slate-800">
          {tokenIconSrc ? (
            <img src={tokenIconSrc} alt={tokenSym} className="w-3.5 h-3.5 object-contain shrink-0" />
          ) : (
            <div className="w-3.5 h-3.5 rounded-full bg-cyan-500/20 flex items-center justify-center text-[9px] font-bold text-cyan-300">
              $
            </div>
          )}
          <div className="flex items-center gap-1.5 font-bold text-white">
            {sendAmount ? (
              <>
                <span className="tabular-nums">{formatBroadcastAmount(sendAmount, tokenSym)}</span>
                <span>{tokenSym}</span>
              </>
            ) : (
              <span>{tokenSym}</span>
            )}
          </div>
        </div>

        {/* Network Badge */}
        <div className="flex items-center gap-1.5 font-medium text-slate-300 bg-slate-900/80 px-2.5 py-1 rounded-xl border border-slate-800 shrink-0">
          <ChainIconBadge chain={network} size={14} />
          <span className="truncate max-w-[180px] text-[11px] font-semibold">
            {getChainDisplayName(network)}
          </span>
        </div>
      </div>

      {/* Recipient Row */}
      {recipientAddr && (
        <div className="flex items-center justify-between gap-2 text-xs bg-slate-900/50 px-2.5 py-1.5 rounded-xl border border-slate-800/60">
          <span className="text-[11px] text-slate-400 font-medium flex items-center gap-1 shrink-0">
            <Wallet className="w-3 h-3 text-slate-400" />
            To:
          </span>
          <ExplorerAddressBadge address={recipientAddr} network={network} mode={mode} />
        </div>
      )}

      {/* Memo row if present */}
      {details.memo && (
        <div className="flex items-center justify-between gap-2 text-xs pl-2.5 pr-1 pt-0.5 rounded-xl border border-slate-800/60">
          <span className="text-[11px] text-slate-400 font-medium flex items-center gap-1.5 shrink-0">
            <FileText className="w-3 h-3 text-slate-400" />
            Memo:
          </span>
          <span className="text-xs text-slate-200 font-medium truncate max-w-[380px] px-1.5 py-0.5 rounded-lg">
            {details.memo}
          </span>
        </div>
      )}
    </div>
  )
}

/* ========================================================================== */
/* 2. BRIDGE BROADCAST TEMPLATE (Kaynak Ağ ➔ Hedef Ağ Rotası)                 */
/* ========================================================================== */
function BridgeBroadcastContent({ details, status }: { details?: BroadcastDetails; status?: BroadcastStatus }) {
  if (!details) return null

  const isCanceled = status === 'canceled'
  const isFailed = status === 'failed'
  const isSuccess = status === 'success'

  const amount = details.amount || details.fromAmount
  const tokenSym = details.tokenSymbol || details.fromSymbol || 'USDC'
  const tokenIconSrc = details.tokenIcon || details.fromIcon || (tokenSym ? TOKEN_ICON_MAP[tokenSym] : undefined)
  const sourceChain = details.sourceChain || details.fromChain
  const destChain = details.destChain || details.toChain

  return (
    <div className="mt-3 pt-2.5 border-t border-slate-800/80 space-y-2.5">
      {/* Amount Header */}
      {amount && (
        <div className="flex items-center justify-between text-xs">
          <span className="text-[11px] font-medium text-slate-400 ml-1.5">Bridge Amount</span>
          <div className="flex items-center gap-1.5 font-bold px-2 py-0.5 rounded-lg border border-slate-800 bg-slate-900/80 text-white">
            {tokenIconSrc ? (
              <img src={tokenIconSrc} alt={tokenSym} className="w-3.5 h-3.5 object-contain shrink-0" />
            ) : null}
            <div className="flex items-center gap-1.5">
              <span className="tabular-nums">{formatBroadcastAmount(amount, tokenSym)}</span>
              <span>{tokenSym}</span>
            </div>
          </div>
        </div>
      )}

      {/* Cross-Chain Route Card */}
      <div className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs border-slate-800 bg-slate-900/60`}>
        {/* Source Network */}
        <div className="flex items-center gap-1.5 min-w-0">
          <ChainIconBadge chain={sourceChain} size={18} />
          <span className="font-semibold text-slate-200 truncate max-w-[180px]" title={getChainDisplayName(sourceChain)}>
            {getChainDisplayName(sourceChain)}
          </span>
        </div>

        {/* Route Arrow */}
        <div className="flex items-center gap-1 text-slate-500 shrink-0 px-1">
          <ArrowRight
            className={`w-4 h-4 shrink-0 ${isCanceled
              ? 'text-amber-400'
              : isFailed
                ? 'text-rose-400'
                : isSuccess
                  ? 'text-emerald-400'
                  : 'text-cyan-400'
              }`}
          />
        </div>

        {/* Destination Network */}
        <div className="flex items-center gap-1.5 min-w-0 justify-end">
          <ChainIconBadge chain={destChain} size={18} />
          <span
            className="font-semibold truncate max-w-[180px] text-white"
            title={getChainDisplayName(destChain)}
          >
            {getChainDisplayName(destChain)}
          </span>
        </div>
      </div>
    </div>
  )
}

/* ========================================================================== */
/* 3. SWAP BROADCAST TEMPLATE (Verilen Token ⇄ Alınan Token)                  */
/* ========================================================================== */
function SwapBroadcastContent({ details, status, mode }: { details?: BroadcastDetails; status?: BroadcastStatus; mode: NetworkMode }) {
  if (!details) return null

  const isFailed = status === 'failed'
  const isCanceled = status === 'canceled'
  const isSuccess = status === 'success'

  const fromAmount = details.fromAmount || ''
  const fromSym = details.fromSymbol || 'USDC'
  const fromIcon = details.fromIcon || TOKEN_ICON_MAP[fromSym]

  const toAmount = details.toAmount || ''
  const toSym = details.toSymbol || 'EURC'
  const toIcon = details.toIcon || TOKEN_ICON_MAP[toSym]

  const fromChain = details.fromChain || details.network || getActiveArcKey(mode)
  const toChain = details.toChain || fromChain
  const isCrossChain = Boolean(toChain && toChain !== fromChain)

  return (
    <div className="mt-3 pt-2.5 border-t border-slate-800/80 space-y-2">
      {/* Swap Pair Representation */}
      <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-900/70 border border-slate-800 text-xs">
        {/* Token In */}
        <div className="flex items-center gap-1.5 min-w-0">
          {fromIcon ? (
            <img src={fromIcon} alt={fromSym} className="w-4 h-4 object-contain shrink-0" />
          ) : (
            <div className="w-4 h-4 rounded-full bg-slate-700 flex items-center justify-center text-[10px] text-white">
              $
            </div>
          )}
          <div className="flex items-center gap-1.5 font-bold text-white truncate">
            {fromAmount ? (
              <>
                <span className="tabular-nums">{formatBroadcastAmount(fromAmount, fromSym)}</span>
                <span>{fromSym}</span>
              </>
            ) : (
              <span>{fromSym}</span>
            )}
          </div>
        </div>

        {/* Swap Icon */}
        <div
          className={`shrink-0 p-1 rounded-full bg-slate-800 ${isCanceled
            ? 'text-amber-400'
            : isFailed
              ? 'text-rose-400'
              : isSuccess
                ? 'text-emerald-400'
                : 'text-cyan-400'
            }`}
        >
          <Repeat className="w-3.5 h-3.5" />
        </div>

        {/* Token Out */}
        <div className="flex items-center gap-1.5 min-w-0 justify-end">
          {toIcon ? (
            <img src={toIcon} alt={toSym} className="w-4 h-4 object-contain shrink-0" />
          ) : (
            <div className="w-4 h-4 rounded-full bg-slate-700 flex items-center justify-center text-[10px] text-white">
              $
            </div>
          )}
          <div className="flex items-center gap-1.5 font-bold text-white truncate">
            {toAmount ? (
              <>
                <span className="tabular-nums">{formatBroadcastAmount(toAmount, toSym)}</span>
                <span>{toSym}</span>
              </>
            ) : (
              <span>{toSym}</span>
            )}
          </div>
        </div>
      </div>

      {/* Network Info */}
      <div className="flex items-center justify-between text-[12px] text-slate-400 px-0.5">
        <span className="ml-1.5">Network:</span>
        {isCrossChain ? (
          <div className="flex items-center gap-1.5 text-slate-300 mr-2">
            <ChainIconBadge chain={fromChain} size={14} />
            <span>{getChainDisplayName(fromChain)}</span>
            <ArrowRight
              className={`w-3 h-3 ${isCanceled
                ? 'text-amber-400'
                : isFailed
                  ? 'text-rose-400'
                  : isSuccess
                    ? 'text-emerald-400'
                    : 'text-cyan-400'
                }`}
            />
            <ChainIconBadge chain={toChain} size={14} />
            <span className="text-white font-medium">{getChainDisplayName(toChain)}</span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 font-medium text-slate-200 mr-2">
            <ChainIconBadge chain={fromChain} size={14} />
            <span>{getChainDisplayName(fromChain)}</span>
          </div>
        )}
      </div>
    </div>
  )
}

/* ========================================================================== */
/* 4. POOL & YIELD HUB BROADCAST TEMPLATE                                     */
/* ========================================================================== */
function PoolBroadcastContent({ details, status, mode }: { details?: BroadcastDetails; status?: BroadcastStatus; mode: NetworkMode }) {
  if (!details) return null

  const isFailed = status === 'failed'
  const isCanceled = status === 'canceled'
  const isSuccess = status === 'success'
  const isPending = status === 'pending'
  const poolAction = details.poolAction || 'deposit'
  const poolName = details.poolName || 'Liquidity Vault'
  const network = details.network || getActiveArcKey(mode)

  const isDual = poolAction === 'dual' || Boolean(details.amountA && details.amountB)
  const isZap = poolAction === 'zap'
  const isWithdraw = poolAction === 'withdraw'
  const isClaim = poolAction === 'claim'
  const sourceKey = details.sourceChain ? (getNetwork(details.sourceChain)?.key ?? details.sourceChain) : undefined
  const targetKey = getNetwork(network)?.key ?? network
  const isCrossChainZap = Boolean(
    sourceKey && !isArcChainKey(sourceKey) && sourceKey !== targetKey
  )

  const amount = details.amount || details.rewardAmount || details.lpAmount || ''
  const resolvedLpSymbol = details.poolId === 'usdc-cirbtc-pool' || poolName.toLowerCase().includes('cirbtc') || poolName.toLowerCase().includes('btc')
    ? 'af-USDC-cirBTC'
    : details.poolId === 'usdc-weth-pool' || poolName.toLowerCase().includes('weth') || poolName.toLowerCase().includes('eth')
      ? 'af-USDC-WETH'
      : details.poolId === 'usdc-eurc-stable-pool' || poolName.toLowerCase().includes('eurc')
        ? 'af-USDC-EURC'
        : 'af-USDC'

  const tokenSym = details.tokenSymbol && details.tokenSymbol !== 'LP'
    ? details.tokenSymbol
    : (isClaim ? 'USDC' : isWithdraw ? resolvedLpSymbol : 'USDC')

  const isUsdValue = tokenSym === 'USD'
  const tokenIconSrc = isUsdValue
    ? undefined
    : details.tokenIcon || TOKEN_ICON_MAP[tokenSym] || (
        tokenSym.includes('cirBTC') || tokenSym.includes('BTC')
          ? CirBtcIcon
          : tokenSym.includes('WETH') || tokenSym.includes('ETH')
            ? WethIcon
            : tokenSym.includes('EURC')
              ? EurcIcon
              : UsdcIcon
      )
  const hasBurnedLp = Boolean(isWithdraw && isUsdValue && details.lpAmount && Number(details.lpAmount) > 0)

  const amountA = details.amountA || amount
  const symA = details.symbolA || 'USDC'
  const iconA = details.iconA || TOKEN_ICON_MAP[symA] || UsdcIcon

  const amountB = details.amountB || ''
  const symB = details.symbolB || 'EURC'
  const iconB = details.iconB || TOKEN_ICON_MAP[symB] || EurcIcon

  const matchedPool = ARCIS_POOLS.find(
    (p) =>
      p.id === details.poolId ||
      p.name.toLowerCase() === poolName.toLowerCase() ||
      (details.poolId ? p.id.includes(details.poolId) : false)
  )
  const isMultiplePools = Boolean(details.isClaimAll) || poolName === 'All Active Pools' || poolName.toLowerCase().startsWith('all ')
  const resolvedApy = details.poolApy ?? matchedPool?.apy
  const displayApy = resolvedApy !== undefined && resolvedApy !== null && resolvedApy !== ''
    ? (() => {
      const str = String(resolvedApy).trim()
      if (str.toLowerCase().startsWith('avg')) {
        return str.toLowerCase().endsWith('apy') ? str : `${str} APY`
      }
      const cleanNum = str.replace(/[%a-zA-Z\s]/g, '')
      if (isMultiplePools) {
        return `Avg ${cleanNum}% APY`
      }
      return `${cleanNum}% APY`
    })()
    : null


  return (
    <div className="mt-3 pt-2.5 border-t border-slate-800/80 space-y-2">
      {/* ── 1. TOP ROW: Amount (Left) & Value (Right) for Cross-Chain Zap, OR Asset & Network Badge ── */}
      {isCrossChainZap && details.sourceChain ? (
        <div className="flex items-center justify-between gap-2 p-2.5 rounded-2xl border border-slate-800 bg-slate-900/60 text-xs">
          <span className="text-slate-400 font-medium ml-1.5">
            Amount:
          </span>
          <div className="flex items-center gap-1.5 font-bold text-white mr-1.5">
            {tokenIconSrc && (
              <img src={tokenIconSrc} alt={tokenSym} className="w-3.5 h-3.5 object-contain shrink-0" />
            )}
            <span className="tabular-nums">{formatBroadcastAmount(amount, tokenSym)}</span>
            <span>{tokenSym}</span>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 text-xs">
          {/* Left: Asset / Amount Pill (Matching SendModal format) */}
          {isDual ? (
            <div className="flex items-center gap-1.5 bg-slate-900/80 px-2.5 py-1 rounded-xl border border-slate-800 min-w-0">
              <div className="flex items-center gap-1 font-bold text-white">
                <img src={iconA} alt={symA} className="w-3.5 h-3.5 object-contain shrink-0" />
                <span className="tabular-nums">{formatBroadcastAmount(amountA, symA)}</span>
                <span className="text-[11px] text-slate-300 font-semibold">{symA}</span>
              </div>
              <span className="text-slate-500 font-bold text-xs">+</span>
              <div className="flex items-center gap-1 font-bold text-white">
                <img src={iconB} alt={symB} className="w-3.5 h-3.5 object-contain shrink-0" />
                <span className="tabular-nums">{formatBroadcastAmount(amountB, symB)}</span>
                <span className="text-[11px] text-slate-300 font-semibold">{symB}</span>
              </div>
            </div>
          ) : isClaim ? (
            <div className="flex items-center gap-1.5 bg-emerald-950/70 px-2.5 py-1 rounded-xl border border-emerald-500/35 text-emerald-300 font-bold shadow-sm">
              <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <img src={UsdcIcon} alt="USDC" className="w-3.5 h-3.5 object-contain shrink-0" />
              <span className="tabular-nums font-mono text-xs">+{amount ? formatBroadcastAmount(amount, 'USDC') : 'Yield'}</span>
              <span className="text-[11px] text-emerald-200">USDC</span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 bg-slate-900/80 px-2.5 py-1 rounded-xl border border-slate-800">
              {tokenIconSrc ? (
                <img src={tokenIconSrc} alt={tokenSym} className="w-3.5 h-3.5 object-contain shrink-0" />
              ) : (
                <div className="w-3.5 h-3.5 rounded-full bg-cyan-500/20 flex items-center justify-center text-[9px] font-bold text-cyan-300">
                  $
                </div>
              )}
              <div className="flex items-center gap-1 font-bold text-white">
                {amount ? (
                  <>
                    <span className="tabular-nums">{formatBroadcastAmount(amount, tokenSym)}</span>
                    <span>{tokenSym}</span>
                  </>
                ) : (
                  <span>{tokenSym}</span>
                )}
              </div>
            </div>
          )}

          {/* Right: Network Badge (Matching SendModal & SwapModal exactly) */}
          <div className="flex items-center gap-1.5 font-medium text-slate-300 bg-slate-900/80 px-2.5 py-1 rounded-xl border border-slate-800 shrink-0">
            <ChainIconBadge chain={network} size={14} />
            <span className="truncate max-w-[180px] text-[11px] font-semibold">
              {getChainDisplayName(network)}
            </span>
          </div>
        </div>
      )}

      {/* ── 2. ROUTE ROW & POOL ROW FOR CROSS-CHAIN ZAP, OR STANDARD POOL ACTION CARD ── */}
      {isCrossChainZap && details.sourceChain ? (
        <>
          {/* Networks Route Row: Border only around network values & gateway badge */}
          <div className="flex items-center justify-between gap-1.5 text-xs">
            {/* Source Network Badge */}
            <div className="flex items-center gap-1.5 bg-slate-900/80 px-2.5 py-1.5 rounded-xl border border-slate-800 min-w-0">
              <ChainIconBadge chain={details.sourceChain} size={14} />
              <span className="font-semibold text-slate-200 truncate max-w-[150px] text-[11px]" title={getChainDisplayName(details.sourceChain)}>
                {getChainDisplayName(details.sourceChain)}
              </span>
            </div>

            {/* Route Arrow */}
            <div className="flex items-center gap-1 text-slate-500 shrink-0 px-1">
              <ArrowRight
                className={`w-4 h-4 shrink-0 ${isCanceled
                  ? 'text-amber-400'
                  : isFailed
                    ? 'text-rose-400'
                    : isSuccess
                      ? 'text-emerald-400'
                      : 'text-cyan-400'
                  }`}
              />
            </div>

            {/* Destination Network Badge */}
            <div className="flex items-center gap-1.5 bg-slate-900/80 px-2.5 py-1.5 rounded-xl border border-slate-800 min-w-0 justify-end">
              <ChainIconBadge chain={network} size={14} />
              <span className="font-semibold text-white truncate max-w-[150px] text-[11px]" title={getChainDisplayName(network)}>
                {getChainDisplayName(network)}
              </span>
            </div>
          </div>

          {/* Destination Pool Details: Wrapped in its own border */}
          <div className="flex items-center justify-between gap-2 p-2.5 rounded-2xl border border-slate-800 bg-slate-900/60 text-xs">
            {/* Left: Layers Icon + Pool: label */}
            <span className="text-slate-400 font-medium flex items-center gap-1.5 shrink-0 ml-1.5 text-[11px]">
              <Layers className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              Pool:
            </span>

            {/* Right: Pool Name + Pool APY side-by-side right-aligned */}
            <div className="flex items-center gap-2 justify-end min-w-0 mr-1.5">
              <strong className="text-white font-semibold text-xs text-right truncate" title={poolName}>
                {poolName}
              </strong>
              {displayApy && (
                <div className="flex items-center gap-1 font-bold text-[11px] text-emerald-400 bg-emerald-950/60 px-2 py-0.5 rounded-lg border border-emerald-500/30 shrink-0">
                  <span className="font-mono">{displayApy}</span>
                </div>
              )}
            </div>
          </div>
        </>
      ) : (
        /* Action Card (Pool: Ad + Rozet side-by-side on the right) */
        <div className="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-slate-900/70 border border-slate-800 text-xs">
          {/* Left: Pool / Pools label */}
          <span className="text-slate-400 font-medium flex items-center gap-1.5 shrink-0 ml-1.5 text-[11px]">
            <Layers className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            {isMultiplePools ? 'Pools:' : 'Pool:'}
          </span>

          {/* Right: Pool Name + Badge */}
          <div className="flex items-center gap-2 justify-end min-w-0 mr-1.5">
            <strong
              className="text-white font-semibold text-xs text-right truncate"
              title={poolName}
            >
              {poolName}
            </strong>
            {displayApy && (
              <div className="flex items-center gap-1 font-bold text-[11px] text-emerald-400 bg-emerald-950/60 px-2 py-0.5 rounded-lg border border-emerald-500/30 shrink-0">
                <span className="font-mono">{displayApy}</span>
              </div>
            )}
            {isClaim && !isMultiplePools && (
              <div className="flex items-center gap-1 font-semibold text-[10px] text-emerald-300 bg-emerald-950/60 px-2 py-0.5 rounded-lg border border-emerald-500/30 shrink-0">
                <span>Direct Payout</span>
              </div>
            )}
          </div>
        </div>
      )}

      {hasBurnedLp && (
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-slate-900/50 border border-slate-800/70 text-[11px]">
          <span className="text-slate-400 font-medium">LP Burned:</span>
          <span className="font-mono font-semibold text-slate-200 tabular-nums">
            {formatBroadcastAmount(details.lpAmount, resolvedLpSymbol)} {resolvedLpSymbol}
          </span>
        </div>
      )}
    </div>
  )
}

/* ========================================================================== */
/* 5. DEPOSIT BROADCAST TEMPLATE (Cüzdan ➔ Circle Gateway)                    */
/* ========================================================================== */
function DepositBroadcastContent({ details, status, mode }: { details?: BroadcastDetails; status?: BroadcastStatus; mode: NetworkMode }) {
  if (!details) return null

  const isFailed = status === 'failed'
  const isCanceled = status === 'canceled'
  const isSuccess = status === 'success'

  const depositAmount = details.amount || details.fromAmount || ''
  const tokenSym = details.tokenSymbol || details.fromSymbol || 'USDC'
  const sourceChain = details.sourceChain || details.fromChain || details.network || getActiveArcKey(mode)

  return (
    <div className="mt-3 pt-2.5 border-t border-slate-800/80 space-y-2">
      {/* Amount Header */}
      {depositAmount && (
        <div className="flex items-center justify-between text-xs">
          <span className="text-[11px] font-medium text-slate-400 ml-1.5">Deposit Amount</span>
          <div className="flex items-center gap-1.5 font-bold text-white bg-slate-900/80 px-2 py-0.5 rounded-lg border border-slate-800">
            <img src={UsdcIcon} alt={tokenSym} className="w-3.5 h-3.5 object-contain shrink-0" />
            <div className="flex items-center gap-1.5">
              <span className="tabular-nums">{formatBroadcastAmount(depositAmount, tokenSym)}</span>
              <span>{tokenSym}</span>
            </div>
          </div>
        </div>
      )}

      {/* Deposit Flow: Wallet Chain ➔ Circle Gateway */}
      <div
        className={`flex items-center justify-between gap-1.5 p-2 rounded-xl border text-xs border-slate-800 bg-slate-900/60`}
      >
        {/* Source Wallet Chain */}
        <div className="flex items-center gap-1.5 min-w-0">
          <ChainIconBadge chain={sourceChain} size={16} />
          <span className="font-semibold text-slate-200 truncate max-w-[170px]">
            {getChainDisplayName(sourceChain)}
          </span>
        </div>

        {/* Route Arrow */}
        <div className="shrink-0 flex items-center justify-center px-1">
          <ArrowRight
            className={`w-3.5 h-3.5 ${isCanceled
              ? 'text-amber-400'
              : isFailed
                ? 'text-rose-400'
                : isSuccess
                  ? 'text-emerald-400'
                  : 'text-cyan-400'
              }`}
          />
        </div>

        {/* Circle Gateway */}
        <div className="flex items-center gap-1.5 min-w-0 justify-end">
          <img src={CircleIcon} alt="Circle Gateway" className="w-4 h-4 object-contain shrink-0" />
          <span className="font-semibold text-slate-200 truncate max-w-[170px]" title="Circle Gateway">
            Circle Gateway
          </span>
        </div>
      </div>
    </div>
  )
}

/* ========================================================================== */
/* 5. SESSION & AUTONOMOUS ENCLAVE BROADCAST TEMPLATE                         */
/* ========================================================================== */
function SessionBroadcastContent({ details, status, mode }: { details?: BroadcastDetails; status?: BroadcastStatus; mode: NetworkMode }) {
  if (!details) return null

  const isFailed = status === 'failed'
  const isCanceled = status === 'canceled'
  const isSuccess = status === 'success'

  const sessionAction = details.sessionAction || 'activate'
  const hasTransferAmount = Boolean(details.amount && Number(details.amount) > 0)
  const isFundTransfer = (sessionAction === 'fund' || sessionAction === 'update') && hasTransferAmount
  const isSweep = sessionAction === 'sweep'
  const isPolicySummary =
    (sessionAction === 'update' && !hasTransferAmount) ||
    sessionAction === 'activate' ||
    sessionAction === 'revoke' ||
    sessionAction === 'reset'

  if (!isFundTransfer && !isSweep && !isPolicySummary) {
    return null
  }

  const amount = details.amount
  const tokenSym = details.tokenSymbol || 'USDC'
  const tokenIconSrc = details.tokenIcon || UsdcIcon
  const network = details.network || getActiveArcKey(mode)
  const enclaveAddr = details.enclaveAddress || ''
  const userAddr = details.userAddress || details.recipient || ''

  const actionPill =
    sessionAction === 'activate'
      ? { label: 'Activated', cls: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300' }
      : sessionAction === 'revoke'
        ? { label: 'Revoked', cls: 'bg-amber-500/15 border-amber-500/30 text-amber-300' }
        : sessionAction === 'reset'
          ? { label: 'Force Reset', cls: 'bg-amber-500/15 border-amber-500/30 text-amber-300' }
          : null

  const hasBudgetSummary =
    sessionAction === 'activate' &&
    details.budgetUsdc !== undefined &&
    Number(details.budgetUsdc) > 0

  if (
    isPolicySummary &&
    !actionPill &&
    !hasBudgetSummary &&
    details.durationHours === undefined &&
    details.autoExecute === undefined &&
    !details.sessionScope &&
    !enclaveAddr
  ) {
    return null
  }

  return (
    <div className="mt-3 pt-2.5 border-t border-slate-800/80 space-y-2">
      {isPolicySummary ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono">
          {actionPill && (
            <span className={`px-2 py-0.5 rounded-lg border font-semibold ${actionPill.cls}`}>
              {actionPill.label}
            </span>
          )}
          {hasBudgetSummary && (
            <span className="px-2 py-0.5 rounded-lg bg-slate-900/80 border border-slate-800 text-white font-semibold tabular-nums">
              {formatBroadcastAmount(details.budgetUsdc, 'USDC')} USDC
            </span>
          )}
          {details.durationHours !== undefined && (
            <span className="px-2 py-0.5 rounded-lg bg-slate-900/80 border border-slate-800 text-slate-300">
              {details.durationHours >= 24 ? `${Math.round(details.durationHours / 24)}d` : `${details.durationHours}h`}
            </span>
          )}
          {details.autoExecute !== undefined && (
            <span className="px-2 py-0.5 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 font-semibold">
              {details.autoExecute ? 'Zero-Popup' : 'Manual'}
            </span>
          )}
          {details.sessionScope && (
            <span className="px-2 py-0.5 rounded-lg bg-slate-900/80 border border-slate-800 text-slate-300">
              {details.sessionScope === 'marketplace' ? 'x402 AI Services' : 'Copilot'}
            </span>
          )}
          {enclaveAddr && (
            <div className="flex items-center gap-1.5 bg-slate-900/80 px-2 py-0.5 rounded-lg border border-slate-800 text-xs">
              <Key className="w-3 h-3 text-slate-400 shrink-0" />
              <ExplorerAddressBadge address={enclaveAddr} network={network} mode={mode} />
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Top Row: Amount Pill & Network Badge */}
          <div className="flex items-center justify-between gap-2 text-xs">
            {/* Left: Amount Badge */}
            <div className="flex items-center gap-1.5 bg-slate-900/80 px-2.5 py-1 rounded-xl border border-slate-800">
              <img src={tokenIconSrc} alt={tokenSym} className="w-3.5 h-3.5 object-contain shrink-0" />
              <div className="flex items-center gap-1.5 font-bold text-white">
                <span className="tabular-nums font-mono">
                  {(() => {
                    const formatted = formatBroadcastAmount(amount, tokenSym)
                    return isSweep && Number(amount) > 0 ? `+${formatted}` : formatted
                  })()}
                </span>
                <span>{tokenSym}</span>
              </div>
            </div>

            {/* Right: Network Badge */}
            <div className="flex items-center gap-1.5 font-medium text-white bg-slate-900/80 px-2.5 py-1 rounded-xl border border-slate-800 shrink-0">
              <ChainIconBadge chain={network} size={14} />
              <span className="truncate max-w-[180px] text-[11px] font-semibold">
                {getChainDisplayName(network)}
              </span>
            </div>
          </div>

          {/* Center Matrix Card: Route */}
          {isFundTransfer && enclaveAddr ? (
            /* Funding Flow: Main Wallet ➔ Enclave EOA */
            <div className="flex items-center justify-between gap-1.5 p-2 rounded-xl border text-xs border-slate-800 bg-slate-900/60">
              <div className="flex items-center gap-1.5 min-w-0">
                <Wallet className="w-3 h-3 text-slate-400 shrink-0" />
                {isValidBroadcastAddress(userAddr, network) ? (
                  <ExplorerAddressBadge address={userAddr} network={network} mode={mode} />
                ) : (
                  <span className="font-semibold text-slate-300 truncate text-[11px]" title={userAddr || 'Main Wallet'}>
                    {userAddr ? shortenAddress(userAddr) : 'Main Wallet'}
                  </span>
                )}
              </div>

              <div className="shrink-0 flex items-center justify-center px-1">
                <ArrowRight
                  className={`w-3.5 h-3.5 ${isCanceled
                    ? 'text-amber-400'
                    : isFailed
                      ? 'text-rose-400'
                      : isSuccess
                        ? 'text-emerald-400'
                        : 'text-cyan-400'
                    }`}
                />
              </div>

              <div className="flex items-center gap-1.5 min-w-0 justify-end">
                <Key className="w-3 h-3 text-slate-400 shrink-0" />
                <ExplorerAddressBadge address={enclaveAddr} network={network} mode={mode} label="Enclave" />
              </div>
            </div>
          ) : isSweep && enclaveAddr ? (
            /* Sweep Flow: Enclave EOA ➔ Main Wallet */
            <div className="flex items-center justify-between gap-1.5 p-2 rounded-xl border text-xs border-slate-800 bg-slate-900/60">
              <div className="flex items-center gap-1.5 min-w-0">
                <Key className="w-3 h-3 text-slate-400 shrink-0" />
                <ExplorerAddressBadge address={enclaveAddr} network={network} mode={mode} label="Enclave" />
              </div>

              <div className="shrink-0 flex items-center justify-center px-1">
                <ArrowRight
                  className={`w-3.5 h-3.5 ${isCanceled
                    ? 'text-amber-400'
                    : isFailed
                      ? 'text-rose-400'
                      : isSuccess
                        ? 'text-emerald-400'
                        : 'text-cyan-400'
                    }`}
                />
              </div>

              <div className="flex items-center gap-1.5 min-w-0 justify-end">
                <Wallet className="w-3 h-3 text-slate-400 shrink-0" />
                {isValidBroadcastAddress(userAddr, network) ? (
                  <ExplorerAddressBadge address={userAddr} network={network} mode={mode} />
                ) : (
                  <span className="font-semibold text-slate-300 truncate text-[11px]" title={userAddr || 'Main Wallet'}>
                    {userAddr ? shortenAddress(userAddr) : 'Main Wallet'}
                  </span>
                )}
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
