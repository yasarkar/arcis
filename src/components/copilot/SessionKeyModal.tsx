// src/components/copilot/SessionKeyModal.tsx
// Session Key Configuration Modal for Ask Arco Copilot
// Follows the USDC Liquid Meridian design system (DESIGN.md)
// Controls client-side execution boundaries, spend caps, and authorization scopes.

import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Copy,
  ExternalLink,
  Landmark,
  Loader2,
  Lock,
  Send,
  ShieldCheck,
  Trash2,
  X,
  Zap
} from 'lucide-react'
import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { createWalletClient, custom, encodeFunctionData, parseUnits, type Address } from 'viem'
import { arcTestnet } from '../../config/arcChain'
import { ACTIVE_ARC_KEY, getExplorerAddressUrl } from '../../config/networks/networkRegistry'
import { ERC20_ABI, POOL_CONTRACTS } from '../../config/poolsConfig'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { sendModularUserOperation } from '../../services/modularWalletService'
import { getResilientPublicClient } from '../../services/rpc'
import {
  COPILOT_SESSION_UPDATED_EVENT,
  SESSION_KEY_UPDATED_EVENT,
  fetchEnclaveUsdcBalance,
  generateEphemeralSessionAccount,
  getEphemeralSessionAccount,
  getSessionKeyConfig,
  getSessionTimeRemaining,
  sweepEnclaveUsdc,
} from '../../services/sessionKeyService'
import { soundService } from '../../services/soundService'
import type { SessionActionType, SessionKeyConfig } from '../../types/sessionKey'
import { formatErrorMessage, isUserCanceledError } from '../../utils/errorNormalizer'
import { useBroadcast } from '../BroadcastNotification'

const BUDGET_PRESETS = [25, 50, 100, 250] as const

export function resolveInitialBudgetInput(
  storedMaxSpendUsdc?: number,
  isActive?: boolean
): { budgetUsdc: number; isCustom: boolean } {
  const val = Number(storedMaxSpendUsdc)
  if (!Number.isFinite(val) || val <= 0) {
    return { budgetUsdc: 100, isCustom: false }
  }
  if ((BUDGET_PRESETS as readonly number[]).includes(val)) {
    return { budgetUsdc: val, isCustom: false }
  }
  // If stored maxSpendUsdc carries >2 decimal places (e.g. 162.952572 from raw on-chain enclave
  // balance dust), reset the funding/budget selector to a clean preset instead of forcing Custom.
  const hasSubCentDust = Math.abs(Math.round(val * 100) - val * 100) > 1e-6
  if (hasSubCentDust) {
    return { budgetUsdc: isActive ? 25 : 100, isCustom: false }
  }
  return { budgetUsdc: val, isCustom: true }
}

export function computeSingleTxPresetValue(budgetUsdc: number, ratio: number): number {
  const safeBudget = Number.isFinite(budgetUsdc) && budgetUsdc > 0 ? budgetUsdc : 0
  if (safeBudget <= 0) return 0
  if (ratio >= 1) return Math.round(safeBudget * 100) / 100
  const raw = safeBudget * ratio
  return Math.max(0.25, Math.min(safeBudget, Math.round(raw * 100) / 100))
}

export function snapToNearestSingleTxPreset(
  storedMaxPerTx: number | undefined,
  budgetUsdc: number
): number {
  const ratios = [0.1, 0.25, 0.5, 1.0]
  const candidates = ratios.map((ratio) => computeSingleTxPresetValue(budgetUsdc, ratio))
  const fallback = computeSingleTxPresetValue(budgetUsdc, 0.5)
  const val = Number(storedMaxPerTx)
  if (!Number.isFinite(val) || val <= 0) return fallback
  let best = candidates[0]
  let bestDiff = Math.abs(val - best)
  for (let i = 1; i < candidates.length; i++) {
    const diff = Math.abs(val - candidates[i])
    if (diff < bestDiff) {
      best = candidates[i]
      bestDiff = diff
    }
  }
  return best
}

function formatFriendlyFundingError(err: unknown): string {
  if (isUserCanceledError(err)) {
    return 'Transaction request was cancelled in your wallet. No funds were transferred.'
  }
  const friendly = formatErrorMessage(err)
  if (friendly && !friendly.includes('Request Arguments') && friendly !== 'An unexpected error occurred. Please try again.') {
    return `Funding failed: ${friendly}`
  }
  const short = (err as any)?.shortMessage
  if (short && !short.includes('Request Arguments')) {
    return `Funding failed: ${short}`
  }
  return 'Funding failed: Transaction could not be completed.'
}

export interface SessionKeyModalProps {
  isOpen: boolean
  onClose: () => void
  sessionConfig: SessionKeyConfig
  walletAddress?: string
  provider?: any
  ucwHandlers?: any
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  onActivateSession: (params: {
    /** Explicit user consent for this session. */
    userApproved: boolean
    maxSpendUsdc?: number
    durationHours?: number
    maxPerTxUsdc?: number
    autoExecute?: boolean
    allowedActions?: SessionActionType[]
    walletAddress?: string
    enableEnclave?: boolean
    scope?: 'copilot' | 'marketplace'
  }) => Promise<SessionKeyConfig>
  onRevokeSession: () => void
  onToggleAutoExecute: (enabled: boolean) => void
  surface?: 'light' | 'dark'
}

const ACTION_OPTIONS: {
  id: SessionActionType
  label: string
  description: string
  icon: React.ComponentType<{ className?: string }>
}[] = [
    { id: 'swap', label: 'Token Swap', description: 'Instant DEX trades', icon: ArrowLeftRight },
    { id: 'deposit', label: 'Vault Deposit', description: 'Real-yield pools', icon: Landmark },
    { id: 'bridge', label: 'Cross-Chain', description: 'USDC via CCTP', icon: Compass },
    { id: 'send', label: 'Direct Send', description: 'USDC transfers', icon: Send },
  ]

const SINGLE_TX_PRESETS: { label: string; ratio: number }[] = [
  { label: '10%', ratio: 0.1 },
  { label: '25%', ratio: 0.25 },
  { label: '50%', ratio: 0.5 },
  { label: 'Max', ratio: 1.0 },
]

export default function SessionKeyModal({
  isOpen,
  onClose,
  sessionConfig,
  walletAddress,
  provider,
  ucwHandlers,
  authSource,
  onActivateSession,
  onRevokeSession,
  onToggleAutoExecute,
  surface = 'light',
}: SessionKeyModalProps) {
  const { addBroadcast, updateBroadcast } = useBroadcast()
  const initialIsActive = Boolean(sessionConfig.isActive && Date.now() <= sessionConfig.expiresAt)
  const initialBudget = resolveInitialBudgetInput(sessionConfig.maxSpendUsdc, initialIsActive)
  const [budgetUsdc, setBudgetUsdc] = useState<number>(initialBudget.budgetUsdc)
  const [durationHours, setDurationHours] = useState<number>(24)
  const [maxPerTx, setMaxPerTx] = useState<number>(
    snapToNearestSingleTxPreset(sessionConfig.maxPerTxUsdc, initialBudget.budgetUsdc)
  )
  const [allowedActions, setAllowedActions] = useState<SessionActionType[]>(
    Array.isArray(sessionConfig.allowedActions)
      ? sessionConfig.allowedActions
      : ['swap', 'deposit', 'bridge', 'send']
  )
  const [autoExecute, setAutoExecute] = useState<boolean>(sessionConfig.autoExecute ?? false)
  const [isCustomBudget, setIsCustomBudget] = useState<boolean>(initialBudget.isCustom)
  const [isSaving, setIsSaving] = useState<boolean>(false)
  const [savedSuccess, setSavedSuccess] = useState<boolean>(false)
  const [timeRemainingText, setTimeRemainingText] = useState<string>('')
  // Safety confirmation dialog shown before replacing an active session
  const [isConfirmOpen, setIsConfirmOpen] = useState<boolean>(false)

  // Enclave session vault balance and funding states
  const [enclaveBalance, setEnclaveBalance] = useState<number>(0)
  const [ephemeralAddress, setEphemeralAddress] = useState<string>(
    sessionConfig.isActive && sessionConfig.sessionPublicKey ? sessionConfig.sessionPublicKey : ''
  )
  const [copiedKey, setCopiedKey] = useState<boolean>(false)
  const [isFunding, setIsFunding] = useState<boolean>(false)
  const [isSweeping, setIsSweeping] = useState<boolean>(false)
  const [showForceReset, setShowForceReset] = useState<boolean>(false)

  // Standard body scroll lock
  useBodyScrollLock(isOpen)

  // Sync state when sessionConfig or isOpen or walletAddress changes, or on session update events
  useEffect(() => {
    if (!isOpen) return

    const syncSessionState = () => {
      setShowForceReset(false)
      const fresh = getSessionKeyConfig(walletAddress, 'copilot')
      const isFreshActive = Boolean(fresh.isActive && Date.now() <= fresh.expiresAt)
      const resolvedBudget = resolveInitialBudgetInput(fresh.maxSpendUsdc, isFreshActive)
      setBudgetUsdc(resolvedBudget.budgetUsdc)
      setMaxPerTx(
        snapToNearestSingleTxPreset(fresh.maxPerTxUsdc, resolvedBudget.budgetUsdc)
      )
      if (Array.isArray(fresh.allowedActions) && fresh.allowedActions.length > 0) {
        setAllowedActions(fresh.allowedActions)
      } else {
        setAllowedActions(['swap', 'deposit', 'bridge', 'send'])
      }
      setAutoExecute(fresh.autoExecute ?? false)
      setIsConfirmOpen(false)
      setIsCustomBudget(resolvedBudget.isCustom)

      const hasActiveSession = isFreshActive

      const targetPub = hasActiveSession
        ? fresh.sessionPublicKey || getEphemeralSessionAccount(walletAddress, 'copilot')?.address
        : null

      if (targetPub && hasActiveSession) {
        setEphemeralAddress(targetPub)
        fetchEnclaveUsdcBalance(targetPub)
          .then((bal) => {
            setEnclaveBalance(bal)
          })
          .catch(() => {
            setEnclaveBalance(0)
          })
      } else {
        setEphemeralAddress('')
        setEnclaveBalance(0)
      }
    }

    syncSessionState()

    if (typeof window !== 'undefined') {
      const handleEvent = (e: any) => {
        if (e?.detail && e.detail.scope && e.detail.scope !== 'copilot') return
        syncSessionState()
      }
      window.addEventListener(COPILOT_SESSION_UPDATED_EVENT, syncSessionState)
      window.addEventListener(SESSION_KEY_UPDATED_EVENT, handleEvent)
      return () => {
        window.removeEventListener(COPILOT_SESSION_UPDATED_EVENT, syncSessionState)
        window.removeEventListener(SESSION_KEY_UPDATED_EVENT, handleEvent)
      }
    }
  }, [isOpen, walletAddress, sessionConfig])

  // Dismiss safety confirm if user tweaks any setting
  useEffect(() => {
    setIsConfirmOpen(false)
  }, [budgetUsdc, durationHours, maxPerTx, allowedActions, isCustomBudget, autoExecute])

  // Escape key closes safety prompt if open, otherwise closes the modal
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (isConfirmOpen) {
          setIsConfirmOpen(false)
        } else {
          onClose()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, isConfirmOpen, onClose])

  // Live countdown timer ticker
  useEffect(() => {
    if (!isOpen) return
    const updateCountdown = () => {
      const fresh = getSessionKeyConfig(walletAddress, 'copilot')
      const stats = getSessionTimeRemaining(fresh.expiresAt)
      setTimeRemainingText(stats.formatted)
    }
    updateCountdown()
    const interval = setInterval(updateCountdown, 1000)
    return () => clearInterval(interval)
  }, [isOpen, walletAddress])

  if (!isOpen || typeof document === 'undefined') return null

  const handleToggleAction = (actionId: SessionActionType) => {
    if (allowedActions.includes(actionId)) {
      setAllowedActions(allowedActions.filter((a) => a !== actionId))
    } else {
      setAllowedActions([...allowedActions, actionId])
    }
  }

  /** True when this wallet already has a live, non-expired autonomous session. */
  const hasOngoingSession = (): boolean => {
    const fresh = getSessionKeyConfig(walletAddress, 'copilot')
    return fresh.isActive && Date.now() < fresh.expiresAt
  }

  const performSave = async () => {
    let account = getEphemeralSessionAccount(walletAddress, 'copilot')
    if (!account && walletAddress) {
      try {
        const gen = generateEphemeralSessionAccount(walletAddress, 'copilot')
        account = gen.account
      } catch (genErr) {
        console.error('Failed to generate ephemeral session account:', genErr)
      }
    }

    const pubKey = account?.address || ephemeralAddress
    if (pubKey) {
      setEphemeralAddress(pubKey)
    }

    if (!pubKey || !walletAddress) {
      const errMsg = 'Error: Wallet address or temporary session wallet not available.'
      addBroadcast({
        type: 'session',
        title: 'Enclave Setup Failed',
        status: 'failed',
        badgeText: 'Failed',
        message: errMsg,
        details: {
          sessionAction: 'fund',
          network: 'Arc_Testnet',
          networkMode: 'testnet',
          sessionScope: 'copilot',
          budgetUsdc,
        },
      })
      return
    }

    const isCurrentlyActive = hasOngoingSession() && isSessionActive
    const targetAmount = Number(budgetUsdc)
    const toFund = targetAmount
    let liveBal = enclaveBalance
    let broadcastId: string | null = null
    let fundingTxHash: string | undefined = undefined
    let fundingChallengeId: string | undefined = undefined

    // 1. FUNDING TRANSACTION FIRST (if funding needed)
    if (toFund > 0) {
      setIsFunding(true)
      soundService.play('pop')

      broadcastId = addBroadcast({
        type: 'session',
        title: isCurrentlyActive ? 'Updating Enclave Budget' : 'Funding Session Enclave',
        status: 'pending',
        badgeText: 'Transferring',
        details: {
          sessionAction: isCurrentlyActive ? 'update' : 'fund',
          amount: toFund.toFixed(2),
          tokenSymbol: 'USDC',
          network: 'Arc_Testnet',
          networkMode: 'testnet',
          enclaveAddress: pubKey,
          userAddress: walletAddress,
          durationHours: Number(durationHours),
          budgetUsdc: targetAmount,
          autoExecute,
          sessionScope: 'copilot',
        },
      })

      try {
        if (authSource === 'ucw') {
          const transferFn = ucwHandlers?.executeTransfer || ucwHandlers?.executeUcwTransfer
          if (transferFn) {
            const res = await transferFn({
              destinationAddress: pubKey,
              recipient: pubKey,
              amount: String(toFund),
              tokenSymbol: 'USDC',
              blockchain: 'ARC-TESTNET',
            })
            if (!res?.success) throw new Error(res?.error || 'Circle UCW transfer failed')
            if (res?.txHash) {
              fundingTxHash = res.txHash
              if (broadcastId) {
                updateBroadcast(broadcastId, {
                  badgeText: 'Confirming',
                  details: {
                    sessionAction: isCurrentlyActive ? 'update' : 'fund',
                    amount: toFund.toFixed(2),
                    tokenSymbol: 'USDC',
                    network: 'Arc_Testnet',
                    networkMode: 'testnet',
                    enclaveAddress: pubKey,
                    userAddress: walletAddress,
                    durationHours: Number(durationHours),
                    budgetUsdc: targetAmount,
                    autoExecute,
                    sessionScope: 'copilot',
                    txHash: res.txHash,
                  },
                })
              }
            } else if (res?.challengeId) {
              fundingChallengeId = res.challengeId
            }
          } else {
            throw new Error('Circle UCW transfer handler unavailable')
          }
        } else if (authSource === 'passkey') {
          const res = await sendModularUserOperation({
            calls: [
              {
                to: POOL_CONTRACTS.USDC as Address,
                data: encodeFunctionData({
                  abi: ERC20_ABI,
                  functionName: 'transfer',
                  args: [pubKey as Address, parseUnits(toFund.toString(), 6)],
                }),
              },
            ],
            paymaster: true,
          })
          if (!res?.success) throw new Error(res?.error || 'Passkey smart account transfer failed')
          if (res?.txHash) {
            fundingTxHash = res.txHash
            if (broadcastId) {
              updateBroadcast(broadcastId, {
                badgeText: 'Confirming',
                details: {
                  sessionAction: isCurrentlyActive ? 'update' : 'fund',
                  amount: toFund.toFixed(2),
                  tokenSymbol: 'USDC',
                  network: 'Arc_Testnet',
                  enclaveAddress: pubKey,
                  userAddress: walletAddress,
                  durationHours: Number(durationHours),
                  budgetUsdc: targetAmount,
                  autoExecute,
                  sessionScope: 'copilot',
                  txHash: res.txHash,
                },
              })
            }
          }
        } else {
          const effectiveProvider = provider || (typeof window !== 'undefined' ? (window as any).ethereum : undefined)
          if (effectiveProvider) {
            const walletClient = createWalletClient({
              account: walletAddress as Address,
              chain: arcTestnet,
              transport: custom(effectiveProvider),
            })
            const hash = await walletClient.sendTransaction({
              to: POOL_CONTRACTS.USDC as Address,
              data: encodeFunctionData({
                abi: ERC20_ABI,
                functionName: 'transfer',
                args: [pubKey as Address, parseUnits(toFund.toString(), 6)],
              }),
            })
            fundingTxHash = hash
            if (broadcastId) {
              updateBroadcast(broadcastId, {
                badgeText: 'Confirming',
                details: {
                  sessionAction: isCurrentlyActive ? 'update' : 'fund',
                  amount: toFund.toFixed(2),
                  tokenSymbol: 'USDC',
                  network: 'Arc_Testnet',
                  networkMode: 'testnet',
                  enclaveAddress: pubKey,
                  userAddress: walletAddress,
                  durationHours: Number(durationHours),
                  budgetUsdc: targetAmount,
                  autoExecute,
                  sessionScope: 'copilot',
                  txHash: hash,
                },
              })
            }
            const publicClient = getResilientPublicClient('Arc_Testnet')
            await publicClient.waitForTransactionReceipt({ hash, timeout: 30000 })
          } else {
            throw new Error('No connected wallet provider available for funding.')
          }
        }

        liveBal = await fetchEnclaveUsdcBalance(pubKey)
        setEnclaveBalance(liveBal)
      } catch (err: any) {
        soundService.play('error')
        const friendlyMsg = formatFriendlyFundingError(err)
        const isCancel = isUserCanceledError(err)
        setIsFunding(false)
        if (broadcastId) {
          updateBroadcast(broadcastId, {
            status: isCancel ? 'canceled' : 'failed',
            badgeText: isCancel ? 'Canceled' : 'Failed',
            message: friendlyMsg,
          })
        }
        return // STOP here! Do not activate if funding was rejected or failed
      } finally {
        setIsFunding(false)
      }
    }

    // 2. ACTIVATION PHASE
    setIsSaving(true)
    if (broadcastId) {
      updateBroadcast(broadcastId, {
        badgeText: 'Activating',
      })
    } else {
      broadcastId = addBroadcast({
        type: 'session',
        title: 'Updating Session Policy',
        status: 'pending',
        badgeText: 'Activating',
        details: {
          sessionAction: 'update',
          budgetUsdc: targetAmount,
          durationHours: Number(durationHours),
          autoExecute,
          enclaveAddress: pubKey,
          userAddress: walletAddress,
          network: 'Arc_Testnet',
          networkMode: 'testnet',
          sessionScope: 'copilot',
        },
      })
    }

    try {
      const currentMax = Number(sessionConfig.maxSpendUsdc) || 0
      const rawMaxSpend = isCurrentlyActive
        ? Math.max(liveBal, currentMax + toFund)
        : Math.max(liveBal, targetAmount)
      const newMaxSpend = Math.round(rawMaxSpend * 100) / 100

      await onActivateSession({
        userApproved: true,
        maxSpendUsdc: newMaxSpend,
        durationHours: Number(durationHours),
        maxPerTxUsdc: Math.min(Number(maxPerTx), newMaxSpend),
        autoExecute,
        allowedActions,
        walletAddress,
        enableEnclave: true,
        scope: 'copilot',
      })
      onToggleAutoExecute(autoExecute)
      soundService.play('success')
      setSavedSuccess(true)

      if (broadcastId) {
        updateBroadcast(broadcastId, {
          status: 'success',
          title: isCurrentlyActive ? 'Session Budget Updated' : 'Session Activated & Funded',
          badgeText: 'Success',
          details: {
            sessionAction: isCurrentlyActive ? 'update' : 'fund',
            amount: toFund > 0 ? toFund.toFixed(2) : undefined,
            budgetUsdc: newMaxSpend,
            durationHours: Number(durationHours),
            autoExecute,
            enclaveAddress: pubKey,
            userAddress: walletAddress,
            network: 'Arc_Testnet',
            networkMode: 'testnet',
            sessionScope: 'copilot',
            txHash: fundingTxHash,
          },
          txPoller:
            toFund > 0 && !fundingTxHash && fundingChallengeId && ucwHandlers?.pollChallengeTx
              ? () => ucwHandlers.pollChallengeTx(fundingChallengeId, 'ARC-TESTNET')
              : undefined,
          onTxResolved:
            toFund > 0 && !fundingTxHash && fundingChallengeId && ucwHandlers?.pollChallengeTx
              ? () => {
                  void fetchEnclaveUsdcBalance(pubKey)
                    .then((bal) => setEnclaveBalance(bal))
                    .catch((err) => console.warn('Failed to refresh session balance after funding:', err))
                }
              : undefined,
        })
      }

      setTimeout(() => {
        setSavedSuccess(false)
      }, 2500)
    } catch (err: any) {
      soundService.play('error')
      const friendlyMsg = formatFriendlyFundingError(err)
      if (broadcastId) {
        updateBroadcast(broadcastId, {
          status: 'failed',
          badgeText: 'Failed',
          message: `Activation failed: ${friendlyMsg}`,
        })
      }
    } finally {
      setIsSaving(false)
    }
  }

  const handleSweepVault = async () => {
    if (!walletAddress || enclaveBalance <= 0) return
    const targetPubKey = ephemeralAddress || sessionConfig?.sessionPublicKey
    setIsSweeping(true)
    soundService.play('pop')

    const broadcastId = addBroadcast({
      type: 'session',
      title: 'Sweeping Enclave Vault',
      status: 'pending',
      badgeText: 'Sweeping',
      details: {
        sessionAction: 'sweep',
        amount: enclaveBalance.toFixed(2),
        tokenSymbol: 'USDC',
        enclaveAddress: targetPubKey,
        userAddress: walletAddress,
        network: 'Arc_Testnet',
        networkMode: 'testnet',
        sessionScope: 'copilot',
      },
    })

    try {
      const res = await sweepEnclaveUsdc(walletAddress, walletAddress, 'copilot', targetPubKey)
      if (res.success) {
        soundService.play('success')
        setEnclaveBalance(0)
        const sweptAmount = res.sweptAmountUsdc > 0 ? res.sweptAmountUsdc.toFixed(2) : enclaveBalance.toFixed(2)
        updateBroadcast(broadcastId, {
          status: 'success',
          title: 'Enclave Funds Swept',
          badgeText: 'Success',
          details: {
            sessionAction: 'sweep',
            amount: sweptAmount,
            tokenSymbol: 'USDC',
            enclaveAddress: targetPubKey,
            userAddress: walletAddress,
            network: 'Arc_Testnet',
            networkMode: 'testnet',
            sessionScope: 'copilot',
            txHash: res.txHash,
          },
        })
      } else {
        soundService.play('error')
        updateBroadcast(broadcastId, {
          status: 'failed',
          badgeText: 'Failed',
          message: res.error || 'Failed to sweep enclave vault funds.',
        })
      }
    } catch (err: any) {
      console.error('Sweep failed:', err)
      soundService.play('error')
      updateBroadcast(broadcastId, {
        status: 'failed',
        badgeText: 'Failed',
        message: err?.message || 'Failed to sweep enclave vault funds.',
      })
    } finally {
      setIsSweeping(false)
    }
  }

  const handleRevokeClick = async () => {
    soundService.play('cancel')
    const targetPubKey = ephemeralAddress || sessionConfig?.sessionPublicKey
    if (!walletAddress) {
      addBroadcast({
        type: 'session',
        title: 'Revocation Failed',
        status: 'failed',
        badgeText: 'Failed',
        message: 'Wallet address not available.',
        details: {
          sessionAction: 'sweep',
          network: 'Arc_Testnet',
          networkMode: 'testnet',
          sessionScope: 'copilot',
        },
      })
      return
    }

    const broadcastId = addBroadcast({
      type: 'session',
      title: 'Revoking Session Enclave',
      status: 'pending',
      badgeText: 'Sweeping',
      details: {
        sessionAction: 'sweep',
        enclaveAddress: targetPubKey,
        userAddress: walletAddress,
        network: 'Arc_Testnet',
        networkMode: 'testnet',
        sessionScope: 'copilot',
      },
    })

    setIsSweeping(true)
    try {
      const sweepRes = await sweepEnclaveUsdc(walletAddress, walletAddress, 'copilot', targetPubKey)
      if (sweepRes.success) {
        soundService.play('success')
        setEnclaveBalance(0)
        setEphemeralAddress('')
        const hasSweptFunds = sweepRes.sweptAmountUsdc > 0

        updateBroadcast(broadcastId, {
          status: 'success',
          title: hasSweptFunds ? 'Enclave Funds Swept' : 'Session Revoked',
          badgeText: 'Success',
          details: {
            sessionAction: 'sweep',
            amount: hasSweptFunds ? sweepRes.sweptAmountUsdc.toFixed(2) : '0.00',
            tokenSymbol: 'USDC',
            enclaveAddress: targetPubKey,
            userAddress: walletAddress,
            network: 'Arc_Testnet',
            networkMode: 'testnet',
            sessionScope: 'copilot',
            txHash: sweepRes.txHash,
          },
        })
      } else {
        soundService.play('error')
        const failMsg = `Sweep failed: ${sweepRes.error || 'Transaction rejected'}`
        setIsSweeping(false)
        setShowForceReset(true)

        updateBroadcast(broadcastId, {
          status: 'failed',
          badgeText: 'Failed',
          message: failMsg,
        })
        return
      }
    } catch (err: any) {
      console.error('Sweep before revoke failed:', err)
      soundService.play('error')
      const friendlyMsg = formatFriendlyFundingError(err)
      setIsSweeping(false)
      setShowForceReset(true)

      updateBroadcast(broadcastId, {
        status: 'failed',
        badgeText: 'Failed',
        message: friendlyMsg,
      })
      return
    } finally {
      setIsSweeping(false)
    }

    setEphemeralAddress('')
    setEnclaveBalance(0)
    setIsConfirmOpen(false)
    setShowForceReset(false)
    onRevokeSession()
  }

  const handleForceReset = () => {
    soundService.play('cancel')
    const targetPubKey = ephemeralAddress || sessionConfig?.sessionPublicKey
    setEphemeralAddress('')
    setEnclaveBalance(0)
    setIsConfirmOpen(false)
    setShowForceReset(false)
    onRevokeSession()

    addBroadcast({
      type: 'session',
      title: 'Session Policy Reset',
      status: 'canceled',
      badgeText: 'Reset',
      details: {
        sessionAction: 'reset',
        enclaveAddress: targetPubKey,
        userAddress: walletAddress,
        network: 'Arc_Testnet',
        networkMode: 'testnet',
        sessionScope: 'copilot',
      },
      message: 'Local session policy was force-reset. Enclave key cleared from memory.',
    })
  }

  const handleSaveClick = () => {
    if (isSaving || isFunding || isSweeping) return
    soundService.play('pop')
    if (hasOngoingSession()) {
      setIsConfirmOpen(true)
      return
    }
    void performSave()
  }

  const handleConfirmSave = () => {
    setIsConfirmOpen(false)
    void performSave()
  }

  const maxSpend = Number(sessionConfig.maxSpendUsdc) || 0
  const spent = Number(sessionConfig.spentUsdc) || 0
  const reserved = Number(sessionConfig.reservedUsdc) || 0
  const perTx = Number(sessionConfig.maxPerTxUsdc) || 0
  const remainingBudget = Math.max(0, maxSpend - spent - reserved)
  const isExpired = Date.now() > sessionConfig.expiresAt
  const isSessionActive = Boolean(sessionConfig.isActive && !isExpired)

  // Unified Remaining: Enclave balance is the real spendable amount for the session
  const displayRemaining = isSessionActive
    ? (enclaveBalance > 0 ? enclaveBalance : remainingBudget)
    : 0

  const spentPercent =
    maxSpend > 0 ? Math.min(100, Math.round(((maxSpend - displayRemaining) / maxSpend) * 100)) : 0
  const visibleEnabledCount = ACTION_OPTIONS.filter((act) => allowedActions.includes(act.id)).length
  const safeBudget = Math.max(0.25, Number(budgetUsdc) || 0)
  const sliderStep = safeBudget <= 250 ? 0.25 : 1
  const minSliderVal = Math.min(safeBudget, sliderStep)
  const maxSliderVal = Math.max(minSliderVal, safeBudget)
  const sliderProgress =
    maxSliderVal > minSliderVal
      ? Math.min(100, Math.max(0, ((maxPerTx - minSliderVal) / (maxSliderVal - minSliderVal)) * 100))
      : 100
  const capPercent = Math.round((maxPerTx / Math.max(0.25, safeBudget)) * 100)
  const toFund = Number(budgetUsdc)

  const sectionLabelCls = 'text-xs font-semibold text-[var(--v2-ink-muted)]'
  const valuePillCls = 'text-xs font-mono font-semibold px-2.5 py-0.5 rounded-full bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/20 text-[var(--v2-accent)] v2-tabular'

  return createPortal(
    <div
      data-arcis-surface="light"
      role="dialog"
      aria-modal="true"
      aria-label="Session Settings"
      className="fixed inset-0 z-[10000] flex items-center justify-center p-3 sm:p-5 backdrop-blur-md animate-fade-in overscroll-contain select-text selection:bg-[#0B53BF]/15 selection:text-[var(--v2-ink)]"
      style={{ backgroundColor: 'var(--v2-scrim)' }}
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-lg overflow-hidden my-auto flex flex-col border p-5 sm:p-6 pb-3 sm:pb-3.5 space-y-4 sm:space-y-5 animate-scale-in max-h-[88vh] overflow-y-auto modal-unzoom-100 rounded-2xl bg-[var(--v2-surface-solid)] border-[var(--v2-border)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.22)]"
        style={{ fontFamily: 'var(--v2-font-sans)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="shrink-0 flex items-center justify-between pb-4 border-b relative z-10 border-[var(--v2-border)]">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center flex-shrink-0 w-9 h-9 rounded-xl bg-[var(--v2-accent-soft)] text-[var(--v2-accent)]">
              <Zap className="w-5 h-5 text-[var(--v2-accent)]" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg flex items-center gap-2 font-semibold text-[var(--v2-ink)] tracking-[-0.015em]">
                <span>Session Settings</span>
              </h3>
              <p className="text-[11px] sm:text-xs text-[var(--v2-ink-muted)]">
                Client-side spend boundaries &amp; autonomous execution authority
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              soundService.play('pop')
              onClose()
            }}
            aria-label="Close session settings"
            className="w-8 h-8 rounded-full bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors flex items-center justify-center cursor-pointer v2-focus-ring flex-shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Status Cockpit HUD Ribbon & Real-time Telemetry Matrix */}
        <div className="shrink-0 p-4 rounded-2xl border relative space-y-3.5 bg-[var(--v2-surface-subtle)]/70 border-[var(--v2-border)]">
          {/* Header of HUD */}
          <div
            className={`flex items-center justify-between gap-2 min-h-[20px] ${
              isSessionActive ? 'pb-3.5 border-b border-[var(--v2-border)]' : ''
            }`}
          >
            <div className="flex items-center gap-2">
              {isSessionActive ? (
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-mono font-semibold text-[var(--v2-mainnet-text)] bg-[var(--v2-mainnet-soft)] border border-[var(--v2-mainnet)]/25 leading-none select-none flex-shrink-0">
                  <span className="w-2 h-2 rounded-full animate-pulse flex-shrink-0 bg-[var(--v2-mainnet)]" />
                  <span className="leading-none pt-0.5">Active session</span>
                  <svg className="ub-ecg-svg h-3.5 w-10 flex-shrink-0" viewBox="0 0 42 14" aria-hidden="true">
                    <path
                      className="ub-ecg-path-bg"
                      d="M 1 7 L 12 7 L 15 2 L 18 12 L 21 4 L 24 9 L 26 7 L 41 7"
                    />
                    <path
                      className="ub-ecg-path-pulse"
                      d="M 1 7 L 12 7 L 15 2 L 18 12 L 21 4 L 24 9 L 26 7 L 41 7"
                    />
                  </svg>
                </div>
              ) : (
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-mono font-semibold text-[var(--v2-ink-muted)] bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] leading-none select-none flex-shrink-0">
                  <span className="w-2 h-2 rounded-full flex-shrink-0 bg-[var(--v2-rail-dot)]" />
                  <span className="leading-none pt-0.5">Inactive session</span>
                </div>
              )}
            </div>

            {isSessionActive ? (
              <div className="text-xs font-mono flex items-center gap-1.5 leading-none flex-shrink-0 text-[var(--v2-accent)]">
                <Clock className="w-3.5 h-3.5 flex-shrink-0" />
                <span className="tabular-nums v2-tabular font-semibold leading-none pt-0.5">{timeRemainingText}</span>
              </div>
            ) : (
              <span className="text-[11px] font-mono text-[var(--v2-ink-muted)]">
                No active policy
              </span>
            )}
          </div>

          {/* 3-Stat Inset Telemetry Strip: Only visible when an active session exists */}
          {isSessionActive && (
            <div className="grid grid-cols-3 gap-2 pt-0.5">
              {[
                { label: 'Remaining', value: displayRemaining.toFixed(2) },
                { label: 'Total cap', value: maxSpend.toFixed(2) },
                { label: 'Per-tx limit', value: perTx.toFixed(2) },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="p-2.5 sm:p-3 rounded-xl border space-y-0.5 bg-[var(--v2-surface-solid)] border-[var(--v2-border)]"
                >
                  <span className="block truncate font-mono text-[11px] text-[var(--v2-ink-muted)]">
                    {stat.label}
                  </span>
                  <div className="text-sm sm:text-base font-bold tabular-nums v2-tabular flex items-baseline gap-1 text-[var(--v2-ink)]">
                    <span>{stat.value}</span>
                    <span className="text-[9px] font-mono font-normal text-[var(--v2-ink-muted)]">USDC</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Budget Progress Bar */}
          {isSessionActive && maxSpend > 0 && (
            <div className="space-y-1 pt-0.5">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-mono text-[11px] text-[var(--v2-ink-muted)]">
                  Envelope usage
                </span>
                <span className="font-mono text-[11px] text-[var(--v2-ink-muted)]">
                  <span className="font-semibold tabular-nums v2-tabular text-[var(--v2-ink)]">
                    {Math.max(0, 100 - spentPercent)}%
                  </span>{' '}
                  available
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full border overflow-hidden relative bg-[var(--v2-accent-soft)] border-[var(--v2-border)]">
                <div
                  className="h-full rounded-full transition-[width] duration-500"
                  style={{
                    width: `${Math.max(0, 100 - spentPercent)}%`,
                    background: 'linear-gradient(90deg, #084196 0%, #0B53BF 55%, #2775CA 100%)',
                  }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Temporary Session Wallet Info Card - Only visible when an active session exists */}
        {isSessionActive && ephemeralAddress && (
          <div className="shrink-0 p-3.5 sm:p-4 rounded-2xl border space-y-2.5 relative overflow-hidden bg-[var(--v2-surface-subtle)]/70 border-[var(--v2-border)]">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <div className="min-w-0">
                  <span className={sectionLabelCls}>
                    Session enclave
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between font-mono text-[11px] p-2.5 rounded-xl border bg-[var(--v2-surface-solid)] border-[var(--v2-border)]">
              <span className="truncate font-medium text-[var(--v2-ink)]">
                {ephemeralAddress}
              </span>
              <div className="flex items-center gap-1.5 ml-2 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(ephemeralAddress)
                    soundService.play('pop')
                    setCopiedKey(true)
                    setTimeout(() => setCopiedKey(false), 2000)
                  }}
                  aria-label={copiedKey ? 'Session enclave address copied' : 'Copy session enclave address'}
                  className="p-1 rounded-md text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:bg-[var(--v2-accent-soft)] transition-colors cursor-pointer v2-focus-ring"
                >
                  {copiedKey ? (
                    <Check className="w-3.5 h-3.5 text-[var(--v2-mainnet-text)]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                <a
                  href={getExplorerAddressUrl(ACTIVE_ARC_KEY, ephemeralAddress)}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="View session enclave on explorer"
                  className="p-1 rounded-md text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:bg-[var(--v2-accent-soft)] transition-colors v2-focus-ring"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          </div>
        )}

        {/* Configuration Controls */}
        <div className="shrink-0 space-y-4 pt-1">
          {/* 1. Spend Cap Section */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className={sectionLabelCls}>
                {isSessionActive && enclaveBalance > 0 ? 'Top-up amount' : 'Spend envelope'}
              </span>
              <span className={valuePillCls}>
                {isSessionActive && enclaveBalance > 0 ? `+${budgetUsdc} USDC` : `${budgetUsdc} USDC`}
              </span>
            </div>

            <div className="grid grid-cols-5 gap-2 mb-2">
              {[25, 50, 100, 250].map((amt) => {
                const isSelected = !isCustomBudget && budgetUsdc === amt
                return (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => {
                      soundService.play('pop')
                      const currentRatio = budgetUsdc > 0 ? maxPerTx / budgetUsdc : 0.5
                      const matchedPreset = SINGLE_TX_PRESETS.find(
                        ({ ratio }) => Math.abs(maxPerTx - computeSingleTxPresetValue(budgetUsdc, ratio)) < 1e-6
                      )
                      setIsCustomBudget(false)
                      setBudgetUsdc(amt)
                      if (matchedPreset) {
                        setMaxPerTx(computeSingleTxPresetValue(amt, matchedPreset.ratio))
                      } else {
                        setMaxPerTx(snapToNearestSingleTxPreset(amt * currentRatio, amt))
                      }
                    }}
                    className={`py-2 px-1 rounded-xl text-xs font-semibold font-mono cursor-pointer border text-center v2-tabular transition-[background-color,border-color,color,box-shadow] duration-150 v2-focus-ring ${
                      isSelected
                        ? 'bg-[var(--v2-accent)] text-white border-[var(--v2-accent)] shadow-[0_6px_16px_-6px_rgba(11,83,191,0.45)]'
                        : 'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)] border-[var(--v2-border)] hover:bg-[var(--v2-accent-soft)] hover:border-[var(--v2-border-strong)] hover:text-[var(--v2-ink)]'
                    }`}
                  >
                    {amt} USDC
                  </button>
                )
              })}
              <button
                type="button"
                onClick={() => {
                  soundService.play('pop')
                  setIsCustomBudget(true)
                }}
                className={`py-2 px-1 rounded-xl text-xs font-semibold font-mono cursor-pointer border text-center transition-[background-color,border-color,color,box-shadow] duration-150 v2-focus-ring ${
                  isCustomBudget
                    ? 'bg-[var(--v2-accent)] text-white border-[var(--v2-accent)] shadow-[0_6px_16px_-6px_rgba(11,83,191,0.45)]'
                    : 'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)] border-[var(--v2-border)] hover:bg-[var(--v2-accent-soft)] hover:border-[var(--v2-border-strong)] hover:text-[var(--v2-ink)]'
                }`}
              >
                Custom
              </button>
            </div>

            {isCustomBudget && (
              <div className="relative animate-fade-in pt-1">
                <div className="relative flex items-center rounded-xl border overflow-hidden bg-[var(--v2-surface-solid)] border-[var(--v2-control-border)] focus-within:border-[var(--v2-accent)] focus-within:ring-2 focus-within:ring-[var(--v2-accent)]/15 transition-[border-color,box-shadow]">
                  <input
                    type="number"
                    min={5}
                    max={5000}
                    step={5}
                    value={budgetUsdc}
                    onChange={(e) => {
                      const val = Number(e.target.value)
                      setBudgetUsdc(val)
                      if (maxPerTx > val) setMaxPerTx(val)
                    }}
                    className="w-full bg-transparent px-3 py-2 font-mono tabular-nums v2-tabular focus:outline-none text-base sm:text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)]"
                    placeholder="Enter custom budget in USDC"
                  />
                  <span className="pr-5 text-xs font-mono font-semibold text-[var(--v2-ink-muted)]">
                    USDC
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* 2. Session Duration Section */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className={sectionLabelCls}>
                Session duration
              </span>
              <span className={valuePillCls}>
                {durationHours === 1 ? '1 Hour' : `${durationHours} Hours`}
              </span>
            </div>

            <div className="grid grid-cols-4 gap-2 mb-2">
              {[
                { hrs: 1, label: '1h' },
                { hrs: 6, label: '6h' },
                { hrs: 12, label: '12h' },
                { hrs: 24, label: '24h' },
              ].map(({ hrs, label }) => {
                const isSelected = durationHours === hrs
                return (
                  <button
                    key={hrs}
                    type="button"
                    onClick={() => {
                      soundService.play('pop')
                      setDurationHours(hrs)
                    }}
                    className={`py-2 rounded-xl text-xs font-semibold font-mono cursor-pointer border text-center v2-tabular transition-[background-color,border-color,color,box-shadow] duration-150 v2-focus-ring ${
                      isSelected
                        ? 'bg-[var(--v2-accent)] text-white border-[var(--v2-accent)] shadow-[0_6px_16px_-6px_rgba(11,83,191,0.45)]'
                        : 'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)] border-[var(--v2-border)] hover:bg-[var(--v2-accent-soft)] hover:border-[var(--v2-border-strong)] hover:text-[var(--v2-ink)]'
                    }`}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* 3. Single-Tx Cap Section */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className={sectionLabelCls}>
                Single-tx threshold
              </span>
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-mono v2-tabular text-[var(--v2-ink-muted)]">
                  ({capPercent}% of cap)
                </span>
                <span className={valuePillCls}>
                  {maxPerTx} USDC
                </span>
              </div>
            </div>

            {/* Precision Range Slider */}
            <div className="space-y-2 pt-0.5 mb-2">
              <div className="relative group py-2 flex items-center">
                {/* Recessed Track Groove */}
                <div className="relative h-2.5 w-full rounded-full border overflow-hidden bg-[var(--v2-accent-soft)] border-[var(--v2-border)]">
                  {/* Precision tick graduation lines at 25%, 50%, 75% */}
                  <div className="absolute inset-0 pointer-events-none">
                    <div className="absolute top-0 bottom-0 left-1/4 w-[1px] bg-[var(--v2-border-strong)]" />
                    <div className="absolute top-0 bottom-0 left-2/4 w-[1px] bg-[var(--v2-border-strong)]" />
                    <div className="absolute top-0 bottom-0 left-3/4 w-[1px] bg-[var(--v2-border-strong)]" />
                  </div>

                  {/* Active Progress Fill */}
                  <div
                    className="h-full rounded-full transition-[width] duration-75 relative"
                    style={{
                      width: `${sliderProgress}%`,
                      background: 'linear-gradient(90deg, #084196 0%, #0B53BF 55%, #2775CA 100%)',
                    }}
                  />
                </div>

                {/* Thumb Knob */}
                <div
                  className="absolute top-1/2 pointer-events-none"
                  style={{
                    left: `clamp(10px, ${sliderProgress}%, calc(100% - 10px))`,
                    transform: 'translate(-50%, -50%)',
                  }}
                >
                  <div className="w-5 h-5 rounded-full flex items-center justify-center border-2 transition-transform duration-150 group-hover:scale-110 bg-[var(--v2-surface-solid)] border-[var(--v2-accent)] shadow-[0_2px_8px_-1px_rgba(11,83,191,0.38)]">
                    <div className="w-1.5 h-1.5 rounded-full bg-[var(--v2-accent)]" />
                  </div>
                </div>

                {/* Transparent Interactive Native Input */}
                <input
                  type="range"
                  min={minSliderVal}
                  max={maxSliderVal}
                  step={sliderStep}
                  value={Math.min(maxSliderVal, Math.max(minSliderVal, maxPerTx))}
                  onChange={(e) => setMaxPerTx(Math.round(Number(e.target.value) * 100) / 100)}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-20 m-0 p-0"
                  aria-label="Single transaction threshold in USDC"
                />
              </div>

              {/* Lower Control Bar: Min / Preset Chips / Max */}
              <div className="flex items-center justify-start gap-1.5 text-[11px] font-mono">
                {SINGLE_TX_PRESETS.map(({ label, ratio }) => {
                  const targetVal = computeSingleTxPresetValue(safeBudget, ratio)
                  const isSelected = Math.abs(maxPerTx - targetVal) < 1e-6
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => {
                        soundService.play('pop')
                        setMaxPerTx(targetVal)
                      }}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-medium cursor-pointer border v2-tabular transition-[background-color,border-color,color] duration-150 v2-focus-ring ${
                        isSelected
                          ? 'bg-[var(--v2-accent)] text-white border-[var(--v2-accent)]'
                          : 'text-[var(--v2-ink-muted)] border-[var(--v2-border)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] hover:text-[var(--v2-ink)]'
                      }`}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* 4. Action Filters Section */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className={sectionLabelCls}>
                Permitted actions
              </span>
              <span className="text-[11px] font-mono v2-tabular text-[var(--v2-ink-muted)]">
                {`${visibleEnabledCount} of ${ACTION_OPTIONS.length} enabled`}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {ACTION_OPTIONS.map((act) => {
                const isChecked = allowedActions.includes(act.id)
                const Icon = act.icon
                return (
                  <button
                    key={act.id}
                    type="button"
                    aria-pressed={isChecked}
                    onClick={() => {
                      soundService.play('pop')
                      handleToggleAction(act.id)
                    }}
                    className={`p-2.5 rounded-xl border text-left flex items-start gap-2.5 cursor-pointer relative transition-[background-color,border-color,color,box-shadow] duration-150 v2-focus-ring ${
                      isChecked
                        ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/35 text-[var(--v2-ink)] shadow-[0_2px_10px_-6px_rgba(11,83,191,0.22)]'
                        : 'bg-[var(--v2-surface-solid)] border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:border-[var(--v2-border-strong)] hover:bg-[var(--v2-surface-subtle)]/55'
                    }`}
                  >
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 transition-colors ${
                        isChecked
                          ? 'bg-[var(--v2-surface-solid)] border border-[var(--v2-accent)]/20 text-[var(--v2-accent)]'
                          : 'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold tracking-tight truncate">
                          {act.label}
                        </span>
                      </div>
                      <p className="text-[10px] truncate mt-0.5 text-[var(--v2-ink-muted)]">
                        {act.description}
                      </p>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* 5. Autonomous Zero-Popup Execution Toggle */}
          <div
            role="switch"
            aria-checked={autoExecute}
            tabIndex={0}
            onClick={() => {
              soundService.play('pop')
              const nextVal = !autoExecute
              setAutoExecute(nextVal)
              if (isSessionActive) {
                onToggleAutoExecute(nextVal)
                addBroadcast({
                  type: 'session',
                  title: nextVal ? 'Autonomous Mode Enabled' : 'Autonomous Mode Disabled',
                  status: 'info',
                  badgeText: nextVal ? 'Zero-Popup' : 'Manual',
                  details: {
                    sessionAction: 'update',
                    autoExecute: nextVal,
                    enclaveAddress: ephemeralAddress || sessionConfig?.sessionPublicKey,
                    userAddress: walletAddress,
                    network: 'Arc_Testnet',
                    networkMode: 'testnet',
                    sessionScope: 'copilot',
                  },
                })
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                soundService.play('pop')
                const nextVal = !autoExecute
                setAutoExecute(nextVal)
                if (isSessionActive) {
                  onToggleAutoExecute(nextVal)
                  addBroadcast({
                    type: 'session',
                    title: nextVal ? 'Autonomous Mode Enabled' : 'Autonomous Mode Disabled',
                    status: 'info',
                    badgeText: nextVal ? 'Zero-Popup' : 'Manual',
                    details: {
                      sessionAction: 'update',
                      autoExecute: nextVal,
                      enclaveAddress: ephemeralAddress || sessionConfig?.sessionPublicKey,
                      userAddress: walletAddress,
                      network: 'Arc_Testnet',
                      networkMode: 'testnet',
                      sessionScope: 'copilot',
                    },
                  })
                }
              }
            }}
            className="p-3 rounded-xl border flex items-center justify-between gap-3 cursor-pointer select-none bg-[var(--v2-surface-subtle)]/70 border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] transition-colors v2-focus-ring"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg border flex items-center justify-center flex-shrink-0 bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/15 text-[var(--v2-accent)]">
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--v2-accent)]" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold truncate text-[var(--v2-ink)]">Autonomous Mode</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] border-[var(--v2-accent)]/20">
                    Zero-Popup
                  </span>
                </div>
                <p className="text-[10px] truncate text-[var(--v2-ink-muted)]">
                  Execute authorized transactions within caps without pop-up prompts
                </p>
              </div>
            </div>

            <div
              className={`w-9 h-5 rounded-full transition-colors relative flex-shrink-0 p-0.5 ${
                autoExecute ? 'bg-[var(--v2-accent)]' : 'bg-[var(--v2-control-border)]/45'
              }`}
            >
              <div
                className={`w-4 h-4 rounded-full bg-white shadow-xs transition-transform ${autoExecute ? 'translate-x-4' : 'translate-x-0'
                  }`}
              />
            </div>
          </div>
        </div>

        {showForceReset && (
          <div className="p-3.5 my-3 rounded-xl border text-center space-y-2 animate-fade-in bg-[var(--v2-danger-soft)] border-[var(--v2-danger)]/25">
            <div className="flex items-center justify-center gap-1.5 text-xs font-semibold text-[var(--v2-danger)]">
              <AlertTriangle className="w-4 h-4 flex-shrink-0 text-[var(--v2-danger)]" />
              <span>Signing Key Not Found in Client Storage</span>
            </div>
            <p className="text-[11px] leading-relaxed font-sans text-[var(--v2-ink-muted)]">
              The ephemeral key for this session cannot be located in storage (likely created before multi-tab storage was enabled, or cleared). You can force-reset the local session policy to unlock this window and start fresh.
            </p>
            <button
              type="button"
              onClick={handleForceReset}
              className="mt-1 px-4 py-1.5 rounded-full bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-danger-soft)] text-[var(--v2-danger)] border border-[var(--v2-danger)]/35 text-xs font-semibold font-mono transition-colors cursor-pointer v2-focus-ring"
            >
              Force Reset Session Policy
            </button>
          </div>
        )}

        {/* Modal Actions Footer */}
        <div className="shrink-0 flex items-center justify-between pt-3 border-t relative z-10 border-[var(--v2-border)]">
          {isSessionActive ? (
            <button
              type="button"
              onClick={handleRevokeClick}
              disabled={isSweeping || isFunding || isSaving}
              className="flex items-center gap-1.5 text-xs font-semibold text-[var(--v2-danger)] hover:bg-[var(--v2-danger)]/15 transition-colors cursor-pointer px-3.5 py-2 rounded-full bg-[var(--v2-danger-soft)] border border-[var(--v2-danger)]/25 disabled:opacity-50 disabled:cursor-not-allowed v2-focus-ring"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Revoke Session</span>
            </button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSaveClick}
              disabled={isSaving || isFunding || isSweeping}
              className="meridian-cta-btn px-6 py-2.5 rounded-full bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white text-xs font-semibold transition-[transform,background-color,box-shadow] cursor-pointer flex items-center gap-2 shadow-[0_12px_28px_-10px_rgba(11,83,191,0.48)] disabled:opacity-50 active:scale-[0.98] v2-focus-ring"
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              {savedSuccess ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-white" />
                  <span>Activated &amp; Funded!</span>
                </>
              ) : isFunding ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
                  <span>Funding ({toFund > 0 ? toFund : budgetUsdc} USDC)...</span>
                </>
              ) : isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
                  <span>Activating Policy...</span>
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  <span>
                    {isSessionActive && enclaveBalance > 0
                      ? `Save & Top-Up (+${budgetUsdc} USDC)`
                      : `Save & Fund (${budgetUsdc} USDC)`}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

      </div>

      {/* ── YES/NO SAFETY CONFIRMATION DIALOG ── */}
      {isConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-md animate-fade-in"
          style={{ backgroundColor: 'var(--v2-scrim)' }}
          onClick={(e) => {
            e.stopPropagation()
            setIsConfirmOpen(false)
          }}
        >
          <div
            role="alertdialog"
            aria-label="Confirm updating the active session"
            className="relative w-full max-w-[24rem] rounded-2xl border p-4 sm:p-5 space-y-3.5 animate-scale-in bg-[var(--v2-surface-solid)] border-[var(--v2-border)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.22)]"
            style={{ fontFamily: 'var(--v2-font-sans)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/20 text-[var(--v2-testnet)]">
                <AlertTriangle className="w-4 h-4 text-[var(--v2-testnet)]" />
              </div>
              <div className="space-y-0.5">
                <h4 className="text-sm font-bold tracking-tight text-[var(--v2-ink)]">
                  Replace Active Session?
                </h4>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-[var(--v2-ink-muted)]">
              An active session is currently running{' '}
              {timeRemainingText && (
                <strong className="font-mono font-semibold v2-tabular text-[var(--v2-ink)]">({timeRemainingText})</strong>
              )}
              . Saving will fund an additional <strong className="font-mono font-semibold v2-tabular text-[var(--v2-ink)]">+{budgetUsdc} USDC</strong> on top of your active enclave and refresh your session caps.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--v2-border)]">
              <button
                type="button"
                onClick={() => {
                  soundService.play('cancel')
                  setIsConfirmOpen(false)
                }}
                className="px-3.5 py-1.5 rounded-full bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] text-[var(--v2-ink)] text-xs font-semibold transition-colors cursor-pointer v2-focus-ring"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  soundService.play('pop')
                  handleConfirmSave()
                }}
                disabled={isSaving}
                className="meridian-cta-btn px-4 py-1.5 rounded-full bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white text-xs font-semibold transition-[transform,background-color] cursor-pointer disabled:opacity-50 active:scale-[0.98] v2-focus-ring"
              >
                Yes, Replace
              </button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body
  )
}
