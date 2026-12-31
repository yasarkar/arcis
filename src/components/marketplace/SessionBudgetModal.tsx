// src/components/marketplace/SessionBudgetModal.tsx
// Session Budget & Enclave Manager for Arcis x402 AI Services
// Styled with the USDC Liquid Meridian daylight design system (`--v2-*` tokens).
// Creates and manages an ephemeral Session Enclave EOA in client memory.
// Enables zero-click autonomous payments signed by the enclave key on Arc Testnet.
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  Zap,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { createWalletClient, custom, encodeFunctionData, parseUnits, type Address } from 'viem'
import { ensureNetwork } from '../../services/chainSwitchService'
import { arcTestnet } from '../../config/arcChain'
import { ACTIVE_ARC_KEY, getExplorerAddressUrl } from '../../config/networks/networkRegistry'
import { ERC20_ABI, POOL_CONTRACTS } from '../../config/poolsConfig'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { getStoredMscaAddress, sendModularUserOperation } from '../../services/modularWalletService'
import { getResilientPublicClient } from '../../services/rpc'
import {
  activateSessionKey,
  fetchEnclaveUsdcBalance,
  generateEphemeralSessionAccount,
  getEphemeralSessionAccount,
  getSessionKeyConfig,
  getSessionTimeRemaining,
  MARKETPLACE_SESSION_UPDATED_EVENT,
  revokeSessionKey,
  SESSION_KEY_UPDATED_EVENT,
  sweepEnclaveUsdc,
  toggleSessionAutoExecute,
} from '../../services/sessionKeyService'
import { soundService } from '../../services/soundService'
import { formatErrorMessage, isUserCanceledError } from '../../utils/errorNormalizer'
import { useBroadcast } from '../BroadcastNotification'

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

interface SessionBudgetModalProps {
  isOpen: boolean
  onClose: () => void
  walletAddress?: string
  provider?: any
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  ucwHandlers?: any
  onBudgetUpdated?: (newMax: number) => void
}

export default function SessionBudgetModal({
  isOpen,
  onClose,
  walletAddress,
  provider,
  authSource,
  ucwHandlers,
  onBudgetUpdated,
}: SessionBudgetModalProps) {
  const { addBroadcast, updateBroadcast } = useBroadcast()
  const [config, setConfig] = useState(() => getSessionKeyConfig(walletAddress, 'marketplace'))
  const [customBudget, setCustomBudget] = useState<string>('2.00')
  const [isCustomBudget, setIsCustomBudget] = useState<boolean>(false)
  const [selectedDuration, setSelectedDuration] = useState<number>(24)
  const [autoExecute, setAutoExecute] = useState<boolean>(() => {
    const initial = getSessionKeyConfig(walletAddress, 'marketplace')
    return initial.autoExecute ?? false
  })
  const [copiedKey, setCopiedKey] = useState<boolean>(false)
  const [enclaveBalance, setEnclaveBalance] = useState<number>(0)
  const [isFunding, setIsFunding] = useState<boolean>(false)
  const [isSaving, setIsSaving] = useState<boolean>(false)
  const [savedSuccess, setSavedSuccess] = useState<boolean>(false)
  const [resetSuccessNotice, setResetSuccessNotice] = useState<boolean>(false)
  const [isSweeping, setIsSweeping] = useState<boolean>(false)
  const [showForceReset, setShowForceReset] = useState<boolean>(false)

  // Listen for marketplace session key updates
  useEffect(() => {
    const handleUpdate = (e: any) => {
      if (e?.detail) {
        if (e.detail.scope && e.detail.scope !== 'marketplace') return
        if (!e.detail.walletAddress || !walletAddress || e.detail.walletAddress.toLowerCase() === walletAddress.toLowerCase()) {
          setConfig(e.detail)
          if (typeof e.detail.autoExecute === 'boolean') {
            setAutoExecute(e.detail.autoExecute)
          }
        }
      } else {
        const fresh = getSessionKeyConfig(walletAddress, 'marketplace')
        setConfig(fresh)
        setAutoExecute(fresh.autoExecute ?? false)
      }
    }
    window.addEventListener(MARKETPLACE_SESSION_UPDATED_EVENT, handleUpdate)
    window.addEventListener(SESSION_KEY_UPDATED_EVENT, handleUpdate)
    return () => {
      window.removeEventListener(MARKETPLACE_SESSION_UPDATED_EVENT, handleUpdate)
      window.removeEventListener(SESSION_KEY_UPDATED_EVENT, handleUpdate)
    }
  }, [walletAddress])

  // Standard body scroll lock
  useBodyScrollLock(isOpen)

  // Accessibility: Close on Escape key (unless funding or sweeping enclave)
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isFunding && !isSweeping) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose, isFunding, isSweeping])

  // Sync on modal open and query live enclave balance
  useEffect(() => {
    if (isOpen) {
      setShowForceReset(false)
      const conf = getSessionKeyConfig(walletAddress, 'marketplace')
      setConfig(conf)
      setAutoExecute(conf.autoExecute ?? false)
      const currentMax = conf.maxSpendUsdc || 2
      setCustomBudget(currentMax.toString())
      setIsCustomBudget(![1, 2, 5, 10].includes(currentMax))
      if (conf.sessionPublicKey) {
        fetchEnclaveUsdcBalance(conf.sessionPublicKey).then((bal) => {
          setEnclaveBalance(bal)
        })
      } else {
        setEnclaveBalance(0)
      }
    }
  }, [isOpen, walletAddress])

  // Time remaining live countdown ticker
  const [timeRemainingText, setTimeRemainingText] = useState<string>('')

  useEffect(() => {
    if (!isOpen) return
    const updateCountdown = () => {
      const stats = getSessionTimeRemaining(config.expiresAt)
      setTimeRemainingText(stats.formatted)
    }
    updateCountdown()
    const interval = setInterval(updateCountdown, 1000)
    return () => clearInterval(interval)
  }, [isOpen, config.expiresAt])

  if (!isOpen) return null

  const handleCopyAddress = () => {
    if (!config.sessionPublicKey) return
    navigator.clipboard.writeText(config.sessionPublicKey)
    soundService.play('pop')
    setCopiedKey(true)
    setTimeout(() => setCopiedKey(false), 2000)
  }

  const handleActivateAndFund = async (budgetUsdc: number, durationHours: number) => {
    if (isFunding || isSweeping || isSaving) return

    // 1. Resolve or generate ephemeral account for marketplace scope
    let account = getEphemeralSessionAccount(walletAddress, 'marketplace')
    if (!account && walletAddress) {
      try {
        const gen = generateEphemeralSessionAccount(walletAddress, 'marketplace')
        account = gen.account
      } catch (genErr) {
        console.error('Failed to generate ephemeral marketplace account:', genErr)
      }
    }

    const pubKey = account?.address || config.sessionPublicKey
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
          sessionScope: 'marketplace',
          budgetUsdc,
        },
      })
      return
    }

    const targetAmount = budgetUsdc
    const amountToFund = !isSessionActive || enclaveBalance <= 0
      ? targetAmount
      : Math.max(0, targetAmount - enclaveBalance)

    let broadcastId: string | null = null
    let fundingTxHash: string | undefined = undefined
    let fundingChallengeId: string | undefined = undefined

    // 2. FUNDING TRANSACTION FIRST (if funding needed)
    if (amountToFund > 0) {
      setIsFunding(true)
      soundService.play('pop')

      broadcastId = addBroadcast({
        type: 'session',
        title: isSessionActive ? 'Updating Enclave Budget' : 'Funding Session Enclave',
        status: 'pending',
        badgeText: 'Transferring',
        details: {
          sessionAction: isSessionActive ? 'update' : 'fund',
          amount: amountToFund.toFixed(2),
          tokenSymbol: 'USDC',
          network: 'Arc_Testnet',
          networkMode: 'testnet',
          enclaveAddress: pubKey,
          userAddress: walletAddress,
          durationHours,
          budgetUsdc: targetAmount,
          autoExecute,
          sessionScope: 'marketplace',
        },
      })

      try {
        if (authSource === 'ucw') {
          const transferFn = ucwHandlers?.executeTransfer || ucwHandlers?.executeUcwTransfer
          if (transferFn) {
            const res = await transferFn({
              destinationAddress: pubKey,
              recipient: pubKey,
              amount: String(amountToFund),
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
                    sessionAction: isSessionActive ? 'update' : 'fund',
                    amount: amountToFund.toFixed(2),
                    tokenSymbol: 'USDC',
                    network: 'Arc_Testnet',
                    networkMode: 'testnet',
                    enclaveAddress: pubKey,
                    userAddress: walletAddress,
                    durationHours,
                    budgetUsdc: targetAmount,
                    autoExecute,
                    sessionScope: 'marketplace',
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
                  args: [pubKey as Address, parseUnits(amountToFund.toString(), 6)],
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
                  sessionAction: isSessionActive ? 'update' : 'fund',
                  amount: amountToFund.toFixed(2),
                  tokenSymbol: 'USDC',
                  network: 'Arc_Testnet',
                  enclaveAddress: pubKey,
                  userAddress: walletAddress,
                  durationHours,
                  budgetUsdc: targetAmount,
                  autoExecute,
                  sessionScope: 'marketplace',
                  txHash: res.txHash,
                },
              })
            }
          }
        } else {
          const effectiveProvider = provider || (typeof window !== 'undefined' ? (window as any).ethereum : undefined)
          if (effectiveProvider) {
            const switchRes = await ensureNetwork(arcTestnet, effectiveProvider)
            if (!switchRes.success) {
              throw new Error(
                switchRes.error || 'Please switch your wallet to Arc Testnet (Chain ID: 5042002) to fund the session.'
              )
            }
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
                args: [pubKey as Address, parseUnits(amountToFund.toString(), 6)],
              }),
            })
            fundingTxHash = hash
            if (broadcastId) {
              updateBroadcast(broadcastId, {
                badgeText: 'Confirming',
                details: {
                  sessionAction: isSessionActive ? 'update' : 'fund',
                  amount: amountToFund.toFixed(2),
                  tokenSymbol: 'USDC',
                  network: 'Arc_Testnet',
                  networkMode: 'testnet',
                  enclaveAddress: pubKey,
                  userAddress: walletAddress,
                  durationHours,
                  budgetUsdc: targetAmount,
                  autoExecute,
                  sessionScope: 'marketplace',
                  txHash: hash,
                },
              })
            }
            const resilientClient = getResilientPublicClient('Arc_Testnet')
            await resilientClient.waitForTransactionReceipt({ hash, timeout: 30000 })
          } else {
            throw new Error('No connected wallet provider available for funding.')
          }
        }

        const updatedBal = await fetchEnclaveUsdcBalance(pubKey)
        setEnclaveBalance(updatedBal)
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

    // 3. ACTIVATION PHASE
    setIsSaving(true)
    const isResetOnly = isSessionActive && amountToFund <= 0

    if (broadcastId) {
      updateBroadcast(broadcastId, {
        badgeText: 'Activating',
      })
    } else {
      broadcastId = addBroadcast({
        type: 'session',
        title: isResetOnly ? 'Updating Session Policy' : 'Activating Session Policy',
        status: 'pending',
        badgeText: 'Activating',
        details: {
          sessionAction: 'update',
          budgetUsdc: targetAmount,
          durationHours,
          autoExecute,
          enclaveAddress: pubKey,
          userAddress: walletAddress,
          network: 'Arc_Testnet',
          networkMode: 'testnet',
          sessionScope: 'marketplace',
        },
      })
    }

    try {
      const updated = await activateSessionKey({
        userApproved: true,
        maxSpendUsdc: targetAmount,
        durationHours,
        autoExecute,
        enableEnclave: true,
        allowedActions: ['ai_service'],
        mscaAddress: walletAddress || getStoredMscaAddress() || undefined,
        walletAddress,
        scope: 'marketplace',
      })
      setConfig(updated)
      setAutoExecute(updated.autoExecute ?? false)
      if (onBudgetUpdated) onBudgetUpdated(targetAmount)
      soundService.play('success')
      setSavedSuccess(true)
      if (isResetOnly) {
        setResetSuccessNotice(true)
      }

      if (broadcastId) {
        updateBroadcast(broadcastId, {
          status: 'success',
          title: isResetOnly ? 'Session Policy Updated' : (isSessionActive ? 'Session Budget Updated' : 'Session Activated & Funded'),
          badgeText: 'Success',
          details: {
            sessionAction: isSessionActive ? 'update' : 'fund',
            amount: amountToFund > 0 ? amountToFund.toFixed(2) : undefined,
            budgetUsdc: targetAmount,
            durationHours,
            autoExecute: updated.autoExecute ?? autoExecute,
            enclaveAddress: updated.sessionPublicKey || pubKey,
            userAddress: walletAddress,
            network: 'Arc_Testnet',
            networkMode: 'testnet',
            sessionScope: 'marketplace',
            txHash: fundingTxHash,
          },
          txPoller:
            amountToFund > 0 && !fundingTxHash && fundingChallengeId && ucwHandlers?.pollChallengeTx
              ? () => ucwHandlers.pollChallengeTx(fundingChallengeId, 'ARC-TESTNET')
              : undefined,
          onTxResolved:
            amountToFund > 0 && !fundingTxHash && fundingChallengeId && ucwHandlers?.pollChallengeTx
              ? () => {
                  void fetchEnclaveUsdcBalance(updated.sessionPublicKey || pubKey)
                    .then((bal) => setEnclaveBalance(bal))
                    .catch((err) => console.warn('Failed to refresh session balance after funding:', err))
                }
              : undefined,
        })
      }

      const bal = await fetchEnclaveUsdcBalance(updated.sessionPublicKey)
      setEnclaveBalance(bal)

      setTimeout(() => {
        setSavedSuccess(false)
        setResetSuccessNotice(false)
      }, 3000)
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

  const handleRevoke = async () => {
    soundService.play('pop')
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
          sessionScope: 'marketplace',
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
        enclaveAddress: config.sessionPublicKey,
        userAddress: walletAddress,
        network: 'Arc_Testnet',
        networkMode: 'testnet',
        sessionScope: 'marketplace',
      },
    })

    setIsSweeping(true)
    try {
      const sweepRes = await sweepEnclaveUsdc(walletAddress, walletAddress, 'marketplace', config.sessionPublicKey)
      if (sweepRes.success) {
        soundService.play('success')
        setEnclaveBalance(0)
        const hasSweptFunds = sweepRes.sweptAmountUsdc > 0

        updateBroadcast(broadcastId, {
          status: 'success',
          title: hasSweptFunds ? 'Enclave Funds Swept' : 'Session Revoked',
          badgeText: 'Success',
          details: {
            sessionAction: 'sweep',
            amount: hasSweptFunds ? sweepRes.sweptAmountUsdc.toFixed(2) : '0.00',
            tokenSymbol: 'USDC',
            enclaveAddress: config.sessionPublicKey,
            userAddress: walletAddress,
            network: 'Arc_Testnet',
            networkMode: 'testnet',
            sessionScope: 'marketplace',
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
      console.error('Sweep before revoke failed', err)
      soundService.play('error')
      const errMsg = `Sweep error: ${err?.message || 'Sweep failed'}`
      setIsSweeping(false)
      setShowForceReset(true)

      updateBroadcast(broadcastId, {
        status: 'failed',
        badgeText: 'Failed',
        message: errMsg,
      })
      return
    } finally {
      setIsSweeping(false)
    }

    setShowForceReset(false)
    const revoked = revokeSessionKey(walletAddress, 'marketplace', config.sessionPublicKey)
    setConfig(revoked)
    setAutoExecute(revoked.autoExecute ?? false)
    setEnclaveBalance(0)
  }

  const handleForceReset = () => {
    soundService.play('cancel')
    const revoked = revokeSessionKey(walletAddress, 'marketplace', config.sessionPublicKey)
    setConfig(revoked)
    setAutoExecute(revoked.autoExecute ?? false)
    setEnclaveBalance(0)
    setShowForceReset(false)

    addBroadcast({
      type: 'session',
      title: 'Session Policy Reset',
      status: 'canceled',
      badgeText: 'Reset',
      details: {
        sessionAction: 'reset',
        enclaveAddress: config.sessionPublicKey,
        userAddress: walletAddress,
        network: 'Arc_Testnet',
        networkMode: 'testnet',
        sessionScope: 'marketplace',
      },
      message: 'Local session policy was force-reset. Enclave key was cleared from memory.',
    })
  }

  const handleToggleAuto = () => {
    soundService.play('pop')
    const nextVal = !autoExecute
    setAutoExecute(nextVal)
    if (isSessionActive) {
      const updated = toggleSessionAutoExecute(nextVal, walletAddress, 'marketplace')
      setConfig(updated)

      addBroadcast({
        type: 'session',
        title: nextVal ? 'Autonomous Mode Enabled' : 'Autonomous Mode Disabled',
        status: 'info',
        badgeText: nextVal ? 'Zero-Popup' : 'Manual',
        details: {
          sessionAction: 'update',
          autoExecute: nextVal,
          enclaveAddress: config.sessionPublicKey,
          userAddress: walletAddress,
          network: 'Arc_Testnet',
          networkMode: 'testnet',
          sessionScope: 'marketplace',
        },
      })
    }
  }

  const remainingUsdc = Math.max(0, config.maxSpendUsdc - config.spentUsdc)
  const spentRatio = config.maxSpendUsdc > 0 ? Math.min(1, Math.max(0, config.spentUsdc / config.maxSpendUsdc)) : 0
  const remainingRatio = config.maxSpendUsdc > 0 ? Math.min(1, Math.max(0, remainingUsdc / config.maxSpendUsdc)) : 0
  const isExpired = Date.now() > config.expiresAt
  const isSessionActive = Boolean(config.isActive && !isExpired)
  const spentPercent = config.maxSpendUsdc > 0 ? Math.min(100, Math.round((config.spentUsdc / config.maxSpendUsdc) * 100)) : 0
  const targetBudget = parseFloat(customBudget) || 1.0
  const amountToFund = !isSessionActive || enclaveBalance <= 0
    ? targetBudget
    : Math.max(0, targetBudget - enclaveBalance)

  return createPortal(
    <div
      data-arcis-surface="light"
      role="dialog"
      aria-modal="true"
      aria-label="Session Key & Autonomous Enclave"
      className="fixed inset-0 z-[10010] flex items-center justify-center p-3 sm:p-5 overflow-y-auto overscroll-contain touch-none"
    >
      <div
        className="fixed inset-0 bg-[var(--v2-scrim)] backdrop-blur-sm transition-opacity duration-200 animate-fade-in"
        onClick={onClose}
      />

      <div
        className="modal-unzoom-100 relative w-full max-w-xl rounded-2xl overflow-hidden my-auto flex flex-col z-10 bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.22),0_8px_24px_-12px_rgba(11,83,191,0.14)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="h-[2px] w-full"
          style={{
            background: 'linear-gradient(90deg, transparent 0%, #0B53BF 50%, #2775CA 100%)',
          }}
        />

        {/* Header */}
        <div className="relative px-6 py-5 border-b border-[var(--v2-border)] bg-[var(--v2-canvas)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl border border-[var(--v2-border)] bg-[var(--v2-accent-soft)] flex items-center justify-center text-[var(--v2-accent)] shrink-0">
              <Zap className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3
                className="text-base sm:text-lg font-semibold text-[var(--v2-ink)] tracking-[-0.02em] truncate"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                Session Key &amp; Autonomous Enclave
              </h3>
              <span
                className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--v2-accent-hover)]"
                style={{ fontFamily: 'var(--v2-font-mono)' }}
              >
                Arcis x402 · Session authority
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              soundService.play('pop')
              onClose()
            }}
            className="v2-focus-ring w-8 h-8 rounded-lg bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] hover:bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors flex items-center justify-center cursor-pointer shrink-0"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="relative p-6 space-y-5 overflow-y-auto max-h-[82vh]">
          {/* Cockpit HUD Ribbon */}
          <div className="p-5 rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-canvas)] relative overflow-hidden">
            <div
              className={`flex items-center justify-between gap-2 min-h-[15px] ${
                isSessionActive ? 'pb-3.5 border-b border-[var(--v2-border)]' : ''
              }`}
            >
              <div className="flex items-center gap-2">
                {isSessionActive ? (
                  <div
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-[11px] font-semibold tracking-wider uppercase border leading-none select-none flex-shrink-0"
                    style={{
                      fontFamily: 'var(--v2-font-mono)',
                      color: 'var(--v2-mainnet-text)',
                      backgroundColor: 'var(--v2-mainnet-soft)',
                      borderColor: 'rgba(12, 138, 97, 0.24)',
                    }}
                  >
                    <span className="w-2 h-2 rounded-full bg-[var(--v2-mainnet)] flex-shrink-0" aria-hidden="true" />
                    <span className="leading-none">ACTIVE SESSION</span>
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
                  <div
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-[11px] font-semibold tracking-wider uppercase text-[var(--v2-ink-muted)] bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] leading-none select-none flex-shrink-0"
                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                  >
                    <span className="w-2 h-2 rounded-full bg-[var(--v2-rail-dot)] flex-shrink-0" aria-hidden="true" />
                    <span className="leading-none">INACTIVE SESSION</span>
                  </div>
                )}
              </div>

              {isSessionActive ? (
                <div
                  className="text-xs text-[var(--v2-accent-hover)] flex items-center gap-1.5 leading-none flex-shrink-0"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  <Clock className="w-3.5 h-3.5 text-[var(--v2-accent)] flex-shrink-0" />
                  <span className="v2-tabular font-semibold leading-none">{timeRemainingText}</span>
                </div>
              ) : (
                <span className="text-[11px] text-[var(--v2-ink-muted)]" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                  No active policy
                </span>
              )}
            </div>

            {isSessionActive && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-4">
                <div className="p-3.5 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] space-y-1">
                  <span
                    className="text-[10px] font-semibold uppercase tracking-wider text-[var(--v2-ink-muted)] block truncate"
                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                  >
                    REMAINING
                  </span>
                  <div
                    className="text-lg sm:text-xl font-semibold text-[var(--v2-ink)] v2-tabular flex items-baseline gap-1"
                    style={{ fontFamily: 'var(--v2-font-sans)' }}
                  >
                    <span>{remainingUsdc.toFixed(2)}</span>{' '}
                    <span className="text-xs text-[var(--v2-ink-muted)] font-medium" style={{ fontFamily: 'var(--v2-font-mono)' }}>USDC</span>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] space-y-1">
                  <span
                    className="text-[10px] font-semibold uppercase tracking-wider text-[var(--v2-ink-muted)] block truncate"
                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                  >
                    TOTAL ENVELOPE
                  </span>
                  <div
                    className="text-lg sm:text-xl font-semibold text-[var(--v2-ink)] v2-tabular flex items-baseline gap-1"
                    style={{ fontFamily: 'var(--v2-font-sans)' }}
                  >
                    <span>{config.maxSpendUsdc.toFixed(2)}</span>{' '}
                    <span className="text-xs text-[var(--v2-ink-muted)] font-medium" style={{ fontFamily: 'var(--v2-font-mono)' }}>USDC</span>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] space-y-1">
                  <span
                    className="text-[10px] font-semibold uppercase tracking-wider text-[var(--v2-ink-muted)] block truncate"
                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                  >
                    SPENT VOLUME
                  </span>
                  <div
                    className="text-lg sm:text-xl font-semibold text-[var(--v2-ink)] v2-tabular flex items-baseline gap-1"
                    style={{ fontFamily: 'var(--v2-font-sans)' }}
                  >
                    <span>{config.spentUsdc.toFixed(4)}</span>{' '}
                    <span className="text-xs text-[var(--v2-ink-muted)] font-medium" style={{ fontFamily: 'var(--v2-font-mono)' }}>USDC</span>
                  </div>
                </div>
              </div>
            )}

            {isSessionActive && config.maxSpendUsdc > 0 && (
              <div className="space-y-2 pt-3.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[var(--v2-ink-muted)] font-medium">Envelope Usage</span>
                  <span className="text-[var(--v2-ink-muted)] v2-tabular" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                    <span className="text-[var(--v2-ink)] font-semibold">
                      {Math.max(0, 100 - spentPercent)}%
                    </span>{' '}
                    available
                  </span>
                </div>

                <div
                  className="relative h-1.5 w-full rounded-full bg-[rgba(11,83,191,0.10)] overflow-hidden"
                  role="progressbar"
                  aria-label="Session envelope progress"
                  aria-valuemin={0}
                  aria-valuemax={config.maxSpendUsdc > 0 ? config.maxSpendUsdc : 1}
                  aria-valuenow={remainingUsdc}
                >
                  <div
                    className="h-full rounded-full transition-[width] duration-700 ease-out"
                    style={{
                      width: `${Math.min(100, Math.max(0, remainingRatio * 100))}%`,
                      background: 'linear-gradient(90deg, #0B53BF 0%, #2775CA 100%)',
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Ephemeral Identity & Cryptographic Enclave Card */}
          {isSessionActive && config.sessionPublicKey && (
            <div className="p-5 rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-canvas)] space-y-3.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className="text-[11px] font-semibold uppercase tracking-wider text-[var(--v2-ink)]"
                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                  >
                    Session enclave
                  </span>
                  {enclaveBalance > 0 ? (
                    <span
                      className="px-2.5 py-0.5 rounded-full border border-[rgba(12,138,97,0.24)] bg-[var(--v2-mainnet-soft)] text-[10px] font-semibold uppercase text-[var(--v2-mainnet-text)] flex items-center gap-1.5"
                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--v2-mainnet)]" aria-hidden="true" />
                      Active &amp; Funded
                    </span>
                  ) : (
                    <span
                      className="px-2.5 py-0.5 rounded-full border text-[10px] font-semibold uppercase flex items-center gap-1.5"
                      style={{
                        fontFamily: 'var(--v2-font-mono)',
                        borderColor: 'rgba(163, 81, 10, 0.24)',
                        backgroundColor: 'var(--v2-testnet-soft)',
                        color: 'var(--v2-testnet)',
                      }}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--v2-testnet)]" aria-hidden="true" />
                      Active (Exhausted)
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 p-3 rounded-xl border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] text-xs" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                <span className="text-[var(--v2-ink)] truncate font-semibold tracking-wide">
                  {config.sessionPublicKey}
                </span>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button
                    type="button"
                    onClick={handleCopyAddress}
                    className="v2-focus-ring p-1.5 rounded-lg text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer"
                    title="Copy enclave public address"
                    aria-label="Copy enclave public address"
                  >
                    {copiedKey ? <Check className="w-3.5 h-3.5 text-[var(--v2-mainnet)]" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                  <a
                    href={getExplorerAddressUrl(ACTIVE_ARC_KEY, config.sessionPublicKey)}
                    target="_blank"
                    rel="noreferrer"
                    className="v2-focus-ring p-1.5 rounded-lg text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:bg-[var(--v2-surface-subtle)] transition-colors"
                    title="Inspect on ArcScan"
                    aria-label="Inspect on ArcScan"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>

              <p className="text-xs text-[var(--v2-ink-muted)] leading-relaxed">
                The ephemeral private key resides strictly in client memory. When revoked, remaining funds are automatically swept back to your wallet.
              </p>
            </div>
          )}

          {/* Configuration Controls & Duration Stepper */}
          <div className="p-5 rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-canvas)] space-y-4 text-xs">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  className="text-[11px] font-semibold tracking-wider text-[var(--v2-ink-muted)] uppercase"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  SPEND ENVELOPE
                </label>
                <span
                  className="text-xs font-semibold px-2.5 py-0.5 rounded-full v2-tabular bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] text-[var(--v2-accent-hover)]"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  {customBudget} USDC
                </span>
              </div>

              <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
                {[1, 2, 5, 10].map((amt) => {
                  const isSelected = !isCustomBudget && parseFloat(customBudget) === amt
                  return (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => {
                        soundService.play('pop')
                        setIsCustomBudget(false)
                        setCustomBudget(amt.toString())
                      }}
                      className={`v2-focus-ring py-2 px-1 rounded-xl text-xs font-semibold transition-[background-color,border-color,color] duration-150 cursor-pointer border text-center v2-tabular ${
                        isSelected
                          ? 'text-[var(--v2-accent-hover)] border-[var(--v2-accent)] bg-[var(--v2-accent-soft)]'
                          : 'bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)] border-[var(--v2-border)] hover:text-[var(--v2-ink)] hover:border-[var(--v2-border-strong)]'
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
                  className={`v2-focus-ring py-2 px-1 rounded-xl text-xs font-semibold transition-[background-color,border-color,color] duration-150 cursor-pointer border text-center ${
                    isCustomBudget
                      ? 'text-[var(--v2-accent-hover)] border-[var(--v2-accent)] bg-[var(--v2-accent-soft)]'
                      : 'bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)] border-[var(--v2-border)] hover:text-[var(--v2-ink)] hover:border-[var(--v2-border-strong)]'
                  }`}
                >
                  Custom
                </button>
              </div>

              {isCustomBudget && (
                <div className="relative animate-fade-in pt-1">
                  <div className="relative flex items-center rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] focus-within:border-[var(--v2-accent)] focus-within:ring-2 focus-within:ring-[var(--v2-accent)]/15 transition-[border-color,box-shadow] duration-150 overflow-hidden">
                    <input
                      type="number"
                      min="0.10"
                      step="0.50"
                      value={customBudget}
                      onChange={(e) => setCustomBudget(e.target.value)}
                      placeholder="Enter custom budget in USDC"
                      className="w-full bg-transparent px-3 py-2 text-base sm:text-[13px] text-[var(--v2-ink)] v2-tabular focus:outline-none"
                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                    />
                    <span
                      className="pr-4 text-xs text-[var(--v2-ink-muted)] font-semibold"
                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                    >
                      USDC
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2 pt-3 border-t border-[var(--v2-border)]">
              <div className="flex items-center justify-between gap-2">
                <label
                  className="text-[11px] font-semibold tracking-wider text-[var(--v2-ink-muted)] uppercase block"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  Session duration
                </label>
                <span
                  className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] text-[var(--v2-accent-hover)]"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  {selectedDuration === 1 ? '1 Hour' : selectedDuration === 168 ? '7 Days' : `${selectedDuration} Hours`}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {[
                  { hours: 1, label: '1 Hour' },
                  { hours: 6, label: '6 Hours' },
                  { hours: 24, label: '24 Hours' },
                  { hours: 168, label: '7 Days' },
                ].map((dur) => (
                  <button
                    key={dur.hours}
                    type="button"
                    onClick={() => {
                      soundService.play('pop')
                      setSelectedDuration(dur.hours)
                    }}
                    className={`v2-focus-ring py-2.5 px-2 rounded-xl text-xs font-semibold border transition-[background-color,border-color,color] duration-150 cursor-pointer text-center ${
                      selectedDuration === dur.hours
                        ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)] text-[var(--v2-accent-hover)]'
                        : 'bg-[var(--v2-surface-solid)] border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:border-[var(--v2-border-strong)]'
                    }`}
                  >
                    {dur.label}
                  </button>
                ))}
              </div>
            </div>

            <div
              role="switch"
              aria-checked={autoExecute}
              tabIndex={0}
              onClick={handleToggleAuto}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  handleToggleAuto()
                }
              }}
              className="v2-focus-ring p-3.5 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] transition-colors flex items-center justify-between gap-3 cursor-pointer select-none"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] flex items-center justify-center flex-shrink-0 text-[var(--v2-accent)]">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[var(--v2-ink)] truncate">Autonomous Mode</span>
                    <span
                      className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] border border-[var(--v2-border)]"
                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                    >
                      Zero-Popup
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--v2-ink-muted)] truncate">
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
                  className={`w-4 h-4 rounded-full bg-white shadow-sm transition-transform duration-150 ${
                    autoExecute ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </div>
            </div>
          </div>

          {showForceReset && (
            <div
              role="alert"
              className="p-3.5 my-3 rounded-xl border text-center space-y-2 animate-fade-in"
              style={{
                backgroundColor: 'var(--v2-danger-soft)',
                borderColor: 'rgba(200, 30, 30, 0.24)',
              }}
            >
              <div className="flex items-center justify-center gap-1.5 text-xs font-semibold text-[var(--v2-danger)]">
                <AlertTriangle className="w-4 h-4 flex-shrink-0 text-[var(--v2-danger)]" />
                <span>Signing key not found in client storage</span>
              </div>
              <p className="text-[11px] text-[var(--v2-ink-muted)] leading-relaxed">
                The ephemeral key for this session cannot be located in storage (likely created before multi-tab storage was enabled, or cleared). You can force-reset the local session policy to unlock this window and start fresh.
              </p>
              <button
                type="button"
                onClick={handleForceReset}
                className="v2-focus-ring mt-1 px-4 py-1.5 rounded-full border border-[rgba(200,30,30,0.28)] bg-[var(--v2-surface-solid)] text-[var(--v2-danger)] hover:bg-[var(--v2-danger-soft)] text-xs font-semibold transition-colors cursor-pointer"
              >
                Force reset session policy
              </button>
            </div>
          )}

          <div className="pt-2 flex items-center justify-between gap-3">
            {isSessionActive && config.sessionPublicKey ? (
              <button
                type="button"
                onClick={handleRevoke}
                disabled={isSweeping || isFunding || isSaving || !config.sessionPublicKey}
                className="v2-focus-ring flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer px-4 py-2 rounded-full border border-[rgba(200,30,30,0.26)] bg-[var(--v2-danger-soft)] text-[var(--v2-danger)] hover:bg-[var(--v2-danger)] hover:text-white disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Revoke session</span>
              </button>
            ) : (
              <div />
            )}

            <button
              type="button"
              onClick={() => handleActivateAndFund(targetBudget, selectedDuration)}
              disabled={isFunding || isSweeping || isSaving}
              className={`v2-focus-ring px-6 py-2.5 rounded-full font-semibold text-xs tracking-wide transition-[transform,background-color,box-shadow,opacity] duration-150 flex items-center gap-2 select-none ${
                !(isFunding || isSweeping || isSaving)
                  ? 'meridian-cta-btn bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white shadow-[0_12px_28px_-10px_rgba(11,83,191,0.48)] active:scale-[0.97] cursor-pointer'
                  : 'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)] border border-[var(--v2-border)] cursor-not-allowed'
              }`}
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              {savedSuccess ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-[var(--v2-mainnet)]" />
                  <span>{resetSuccessNotice ? 'Session Updated!' : 'Activated & Funded!'}</span>
                </>
              ) : isFunding ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Funding ({amountToFund > 0 ? amountToFund : targetBudget} USDC)...</span>
                </>
              ) : isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Activating Policy...</span>
                </>
              ) : (
                <>
                  {isSessionActive ? <RefreshCw className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                  <span>
                    {isSessionActive
                      ? (amountToFund > 0 ? `UPDATE SESSION (+${amountToFund.toFixed(2)} USDC)` : 'UPDATE SESSION')
                      : `ACTIVATE SESSION & FUND (${targetBudget} USDC)`}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
