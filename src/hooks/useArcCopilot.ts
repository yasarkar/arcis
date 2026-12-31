// Hook for managing Arcis AI Copilot (Autonomous Agent Orchestrator & Knowledge Hub)
import { useState, useCallback, useEffect, useRef } from 'react'
import { arcTestnet } from '../config/arcChain'
import { ARC_SERVICES_REGISTRY } from '../config/servicesRegistry'
import { PAID_REPORT_SERVICE, type CopilotTopicId } from '../config/copilotTopicAnswers'
import { networkDetailsAnswer, topicAnswer } from '../config/copilotTopicAnswersTr'
import { toTurkishReply } from '../config/copilotRepliesTr'
import { conversationLanguage, type CopilotLanguage } from '../utils/copilotLanguage'
import { executeX402Call, hasVerifiedX402Settlement, isServiceDataAvailable, isSuccessfulX402ServiceResult } from '../services/x402Client'
import { getLivePortfolioSnapshot } from '../services/portfolioContextService'
import { asksAboutOwnPortfolio } from '../utils/portfolioPrompt'
import { resolveSlashCommand } from '../config/copilotSlashCommands'
import {
  getSessionKeyConfig,
  activateSessionKey as activateSessionKeyService,
  revokeSessionKey as revokeSessionKeyService,
  toggleSessionAutoExecute as toggleAutoExecuteService,
  verifySessionLimits,
  setActiveWalletForSession,
  COPILOT_SESSION_UPDATED_EVENT,
  SESSION_KEY_UPDATED_EVENT,
} from '../services/sessionKeyService'
import type { CopilotUcwHandlers } from '../services/copilotExecutionService'
import { isCopilotActionAllowedInMode } from '../services/copilot/copilotCommon'
import { resolveX402Payer } from '../services/x402/ucwPaymentSigner'
import { getEphemeralSessionAccount } from '../services/sessionEnclaveService'
import { getGatewayTotalBalance } from '../services/gatewayService'
import { tokenAmountToUsd } from '../services/tokenPriceService'
import {
  formatGatewayFlowReport,
  formatUsdcOrUnavailable,
  GATEWAY_FLOW_SOURCE,
} from '../services/gatewayFlowIndexer'
import {
  formatInstitutionalReportHeader,
  formatRiskRegisterLines,
} from '../services/x402/institutionalReport'
import type { CopilotMessage, CopilotStepLog, CopilotActionPayload, CopilotActionType, NextStepOffer, PaidReportOffer, PaidReportRequest, TabNavigationOptions } from '../types/marketplace'
import type { SessionKeyConfig, SessionActionType, InlineExecutionReceipt } from '../types/sessionKey'
import { formatCopilotError, canceledActionTitle } from '../utils/errorUtils'
import { formatX402FailureNote } from '../utils/x402FailureDiagnosis'
import { readCopilotSteps, type CopilotStep } from '../utils/copilotSteps'
import { classifyCopilotIntent, copilotActionIntent, invalidateCopilotDrafts, isOpenPaidReport, refuseMemoForCircleWallet } from '../utils/copilotIntent'
import { readRecipientNames } from '../utils/copilotRecipients'
import { completeSendCommand } from '../utils/copilotSendAnswer'
import {
  WALLET_SETTINGS_CHANGED_EVENT,
  normalizeWalletAddressKey,
  walletSettingsService,
} from '../services/walletSettingsService'
import {
  isSettingsSyncableDraft,
  syncDraftWithExecutionSettings,
} from '../services/copilot/copilotDraftSync'

const FLOW_PERIOD_LABEL = {
  '1h': 'Period: the last hour / Dönem: son 1 saat.',
  '24h': 'Period: the last 24 hours / Dönem: son 24 saat.',
  '7d': 'Period: the last 7 days / Dönem: son 7 gün.',
} as const

function normalizeActionType(type?: CopilotActionType | string): SessionActionType {
  if (!type) return 'send'
  if (type === 'trade' || type.includes('swap')) return 'swap'
  if (type === 'zap' || type.includes('deposit')) return 'deposit'
  if (type.includes('bridge')) return 'bridge'
  return 'send'
}

/** Computes the USD equivalent of a Copilot action payload for session limit checks. */
function estimateActionSpendUsd(action: CopilotActionPayload): number {
  const actionType = normalizeActionType(action.type)
  const data = action.data || {}
  if (action.type === 'interactive_lp_deposit') {
    const tokenA = String(data.tokenA || 'USDC')
    const amountA = Number(data.amountA ?? data.amount) || 0
    const usdA = tokenAmountToUsd(tokenA, amountA)
    const usdB =
      data.lpMode === 'dual' && data.tokenB && Number(data.amountB) > 0
        ? tokenAmountToUsd(String(data.tokenB), Number(data.amountB))
        : 0
    return usdA + usdB
  }
  const amount = Number(data.amount) || 0
  const tokenForLimit =
    actionType === 'swap'
      ? String(data.fromToken || 'USDC')
      : actionType === 'send'
        ? String(data.tokenSymbol || data.token || 'USDC')
        : 'USDC'
  return tokenAmountToUsd(tokenForLimit, amount)
}

const formatUsdReportValue = (value: unknown): string =>
  typeof value === 'number' && Number.isFinite(value)
    ? `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : 'unavailable'

const formatPctReportValue = (value: unknown): string =>
  typeof value === 'number' && Number.isFinite(value) ? `${value}%` : 'unavailable'

/** A paid call is billable once Gateway accepts it, not only after final reconciliation. */
const isPaidOrSettled = (result: any): boolean =>
  Boolean(result?.success && (hasVerifiedX402Settlement(result) || result?.payment?.status === 'settlement_pending'))

export function isTransactionalAction(type?: CopilotActionType | string): boolean {
  if (!type) return false
  const t = type.toLowerCase()
  // Claims and withdrawals return the user's own funds to the same wallet, so they spend no session budget.
  if (['unsupported_bridge', 'bridge_preview', 'interactive_claim_fees', 'interactive_lp_remove', 'interactive_vault_withdraw'].includes(t)) return false
  return (
    t === 'trade' ||
    t === 'zap' ||
    t === 'bridge' ||
    t === 'send' ||
    t.startsWith('interactive_') ||
    t.includes('swap') ||
    t.includes('deposit') ||
    t.includes('bridge') ||
    t.includes('send')
  )
}

import {
  isArbitrageScanQuery,
  type TopicQuestion,
  type TopicCategory,
  EXPLORE_TOPIC_CATEGORIES,
  QUICK_PROMPTS,
  createArcisWelcomeMessage,
  createArcoWelcomeMessage,
  isGatewayFlowReportQuery,
  resolveGatewayFlowTimeWindow,
  isActionOrStrategyIntent, isPortfolioAnalysisQuery,
  exploreTopicQuestions, isTopicPrompt, isPureEducationalQuery,
} from '../config/copilotTopics'

export {
  type TopicQuestion,
  type TopicCategory,
  EXPLORE_TOPIC_CATEGORIES,
  QUICK_PROMPTS,
  createArcisWelcomeMessage,
  createArcoWelcomeMessage,
  isGatewayFlowReportQuery,
  resolveGatewayFlowTimeWindow,
  isActionOrStrategyIntent, isPortfolioAnalysisQuery,
  exploreTopicQuestions, isTopicPrompt, isPureEducationalQuery,
}


export function useArcCopilot(
  walletAddress?: string,
  provider?: any,
  ucwHandlers?: CopilotUcwHandlers,
  initialOpen = false,
  networkMode: 'testnet' | 'mainnet' = 'testnet',
  onOpenTab?: (tab: string, options?: TabNavigationOptions) => void
) {
  const isMainnet = networkMode === 'mainnet'
  const [isOpen, setIsOpen] = useState<boolean>(initialOpen)
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false)
  const [currentSteps, setCurrentSteps] = useState<CopilotStepLog[]>([])
  const [messages, setMessages] = useState<CopilotMessage[]>(() => [createArcisWelcomeMessage(networkMode)])

  // Paid x402 calls: an injected EOA signs its own EIP-3009 authorization; a Circle Wallet
  // (created as an EOA) signs through Circle's typed-data challenge. Passkey/MSCA smart
  // accounts cannot produce such a signature, so they require a funded Session Enclave.
  const [sessionConfig, setSessionConfig] = useState<SessionKeyConfig>(() => getSessionKeyConfig(walletAddress, 'copilot'))
  const nowMs = Date.now()
  const marketplaceSessionConfig = getSessionKeyConfig(walletAddress, 'marketplace')
  const activeMarketplaceEnclave =
    marketplaceSessionConfig.isActive &&
    marketplaceSessionConfig.sessionPublicKey &&
    nowMs <= marketplaceSessionConfig.expiresAt
      ? getEphemeralSessionAccount(walletAddress, 'marketplace')
      : null
  const activeCopilotEnclave =
    sessionConfig.isActive &&
    sessionConfig.sessionPublicKey &&
    nowMs <= sessionConfig.expiresAt
      ? getEphemeralSessionAccount(walletAddress, 'copilot')
      : null
  const sessionEnclaveAccount = activeMarketplaceEnclave || activeCopilotEnclave

  const paidCallPayer = resolveX402Payer(ucwHandlers?.authSource, ucwHandlers?.signTypedData)
  const hasPaidCallPayer = paidCallPayer !== null || Boolean(sessionEnclaveAccount)
  // x402 paid calls settle on Arc Testnet (5042002); disable paid execution in Mainnet mode.
  const canPayForCalls = !isMainnet && Boolean(walletAddress) && hasPaidCallPayer

  // Prefer session_eoa only when the enclave actually holds enough Circle Gateway USDC
  // (or when no primary EOA/UCW payer exists, e.g. Passkey/MSCA); otherwise fall back
  // to the connected primary EOA / Circle UCW payer so a native-USDC-only Copilot
  // enclave never blocks paid x402 queries.
  /** x402 settles on Arc Testnet only: on Mainnet no paid request may leave, not even a priced probe. */
  const refusePaidCallOnMainnet = (): boolean => {
    if (!isMainnet) return false
    addMessage({
      id: 'assistant-paid-mainnet-' + Date.now(),
      role: 'assistant',
      content: '<strong>Paid analysis is Testnet-only / Ücretli analiz yalnızca Testnet\'te.</strong>\n\nNothing was charged. Switch to Testnet in the header to run it. / Ücret alınmadı. Çalıştırmak için üst menüden Testnet\'e geçin.',
      timestamp: Date.now(),
    })
    setCurrentSteps([])
    return true
  }
  const resolveEffectivePaidCallPayer = async (requiredUsdc: number) => {
    if (isMainnet) return null
    if (sessionEnclaveAccount) {
      if (!paidCallPayer) {
        return { kind: 'session_eoa' as const, signer: undefined }
      }
      try {
        const enclaveGatewayBal = Number(await getGatewayTotalBalance(sessionEnclaveAccount.address))
        if (Number.isFinite(enclaveGatewayBal) && enclaveGatewayBal > 0 && enclaveGatewayBal >= requiredUsdc) {
          return { kind: 'session_eoa' as const, signer: undefined }
        }
      } catch {
        // Fall back safely to the primary EOA / Circle UCW payer if Gateway balance lookup fails
      }
    }
    return paidCallPayer
  }
  type PaidCallPayer = NonNullable<Awaited<ReturnType<typeof resolveEffectivePaidCallPayer>>>
  const payerAddressOf = (payer: PaidCallPayer): string =>
    (payer.kind === 'session_eoa' ? sessionEnclaveAccount?.address : walletAddress) || ''
  const pendingActionRef = useRef<CopilotActionPayload | null>(null)
  const queryBusyRef = useRef<boolean>(false)
  /** The last message when it was a send command; the next one may only fill in what it lacks. */
  const askedSendRef = useRef<string | undefined>(undefined)
  /** Follows what the user writes; a chip, a slash command or a bare amount keeps the last language. */
  const replyLanguageRef = useRef<CopilotLanguage>('en')
  const queryGenerationRef = useRef<number>(0)
  const queryAbortRef = useRef<AbortController | null>(null)
  // Separate from network generations: protects cards that are still being streamed.
  const draftGenerationRef = useRef(0)
  const settingsSyncSeqRef = useRef(0)
  const currentDraftRef = useRef<CopilotActionPayload | null>(null)
  /** A message with several steps: `current` is the step whose card (`draftId`) is open; `next` waits for its button. */
  const stepPlanRef = useRef<{ steps: CopilotStep[]; current: number; draftId?: string; next?: { messageId: string; prompt: string } } | null>(null)
  const messagesRef = useRef<CopilotMessage[]>(messages)
  messagesRef.current = messages
  const activeStreamRef = useRef<{
    msgId: string
    fullContent: string
    actionPayload?: CopilotActionPayload
    draftGeneration: number
    cancel: () => void
  } | null>(null)

  const flushActiveStream = (options?: { discardActionPayload?: boolean }) => {
    const active = activeStreamRef.current
    if (!active) return
    activeStreamRef.current = null
    active.cancel()
    const attachAction =
      !options?.discardActionPayload && active.draftGeneration === draftGenerationRef.current
        ? active.actionPayload
        : undefined
    const applyFlush = (prev: CopilotMessage[]) =>
      prev.map((m) =>
        m.id === active.msgId
          ? {
              ...m,
              content: active.fullContent,
              isStreaming: false,
              actionPayload: attachAction,
            }
          : m
      )
    messagesRef.current = applyFlush(messagesRef.current)
    setMessages(applyFlush)
  }

  const invalidateDrafts = () => {
    draftGenerationRef.current += 1
    settingsSyncSeqRef.current += 1
    currentDraftRef.current = null
    pendingActionRef.current = null
    stepPlanRef.current = null
    flushActiveStream({ discardActionPayload: true })
    messagesRef.current = invalidateCopilotDrafts(messagesRef.current)
    setMessages(invalidateCopilotDrafts)
  }

  /** Drops open drafts and any answer still on its way: both were prepared for the previous wallet or network. */
  const abandonPreviousContext = () => {
    invalidateDrafts()
    askedSendRef.current = undefined
    queryGenerationRef.current += 1
    queryAbortRef.current?.abort()
    queryAbortRef.current = null
    queryBusyRef.current = false
    setIsAnalyzing(false)
    setCurrentSteps([])
  }

  // Invalidate in-flight query tasks and pending actions when the connected wallet changes
  const prevWalletRef = useRef<string | undefined>(walletAddress)
  useEffect(() => {
    if (prevWalletRef.current !== walletAddress) {
      prevWalletRef.current = walletAddress
      abandonPreviousContext()
      setSessionConfig(getSessionKeyConfig(walletAddress, 'copilot'))
    }
  }, [walletAddress])

  // A draft, or an answer still being prepared, belongs to the network it was asked on.
  const prevModeRef = useRef(networkMode)
  useEffect(() => {
    if (prevModeRef.current !== networkMode) {
      prevModeRef.current = networkMode
      abandonPreviousContext()
      const updatedWelcome = createArcisWelcomeMessage(networkMode)
      const refreshWelcome = (prev: CopilotMessage[]) =>
        prev.map((m) => (m.id.startsWith('welcome-') ? { ...updatedWelcome, id: m.id } : m))
      messagesRef.current = refreshWelcome(messagesRef.current)
      setMessages(refreshWelcome)
    }
  }, [networkMode])

  const toggleOpen = useCallback(() => {
    setIsOpen((prev) => !prev)
  }, [])

  const streamAssistantMessage = async (msg: CopilotMessage): Promise<void> => {
    // Finish any prior active stream before starting a new one so two typewriter loops never overlap
    flushActiveStream()
    setIsAnalyzing(false)
    const currentGeneration = queryGenerationRef.current
    const draftGeneration = draftGenerationRef.current
    const fullContent = msg.content
    const msgId = msg.id

    // 1. Insert initial message placeholder with isStreaming = true and holding actionPayload
    const initialMsg: CopilotMessage = {
      ...msg,
      content: '',
      isStreaming: true,
      actionPayload: undefined,
    }

    messagesRef.current = [...messagesRef.current, initialMsg]
    setMessages((prev) => [...prev, initialMsg])

    let canceled = false
    let activeTimer: ReturnType<typeof setTimeout> | null = null
    const streamHandle = {
      msgId,
      fullContent,
      actionPayload: msg.actionPayload,
      draftGeneration,
      cancel: () => {
        canceled = true
        if (activeTimer !== null) {
          clearTimeout(activeTimer)
          activeTimer = null
        }
      },
    }
    activeStreamRef.current = streamHandle

    // 2. High-performance, organic typewriter cadence (24 chars batch with natural pauses)
    const chunkSize = 24
    const delayMs = 30

    let currentText = ''
    let i = 0

    while (i < fullContent.length) {
      if (canceled || currentGeneration !== queryGenerationRef.current) {
        if (activeStreamRef.current === streamHandle) activeStreamRef.current = null
        return
      }

      // If we encounter an HTML tag (e.g. <strong>, <code>), consume the entire tag atomically
      if (fullContent[i] === '<') {
        const closingIdx = fullContent.indexOf('>', i)
        if (closingIdx !== -1) {
          currentText += fullContent.slice(i, closingIdx + 1)
          i = closingIdx + 1
        } else {
          currentText += fullContent.slice(i, i + chunkSize)
          i += chunkSize
        }
      } else {
        currentText += fullContent.slice(i, i + chunkSize)
        i += chunkSize
      }

      const textToSet = currentText
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, content: textToSet } : m))
      )

      // Subtle natural breathing pause on sentence ends and line breaks
      const lastChar = currentText.slice(-1)
      const isPauseChar = lastChar === '.' || lastChar === '!' || lastChar === '?' || lastChar === '\n'
      const currentDelay = isPauseChar ? 45 : delayMs

      await new Promise<void>((resolve) => {
        activeTimer = setTimeout(() => {
          activeTimer = null
          resolve()
        }, currentDelay)
      })
    }

    if (canceled || currentGeneration !== queryGenerationRef.current) {
      if (activeStreamRef.current === streamHandle) activeStreamRef.current = null
      return
    }
    if (activeStreamRef.current === streamHandle) activeStreamRef.current = null

    // 3. Finished streaming: reveal full content, stop cursor, attach actionPayload
    const finalize = (prev: CopilotMessage[]) =>
      prev.map((m) =>
        m.id === msgId
          ? {
              ...m,
              content: fullContent,
              isStreaming: false,
              actionPayload: draftGeneration === draftGenerationRef.current ? msg.actionPayload : undefined,
            }
          : m
      )
    messagesRef.current = finalize(messagesRef.current)
    setMessages(finalize)
  }

  /** Our own replies are written in English and shown in the user's language; the card title follows `language`. */
  const localized = (msg: CopilotMessage): CopilotMessage =>
    msg.role === 'assistant' && replyLanguageRef.current === 'tr'
      ? { ...msg, language: 'tr', content: toTurkishReply(msg.content) }
      : msg

  const addMessage = (msg: CopilotMessage) => {
    if (msg.role === 'assistant' && msg.content) {
      streamAssistantMessage(localized(msg))
    } else {
      setMessages((prev) => [...prev, msg])
    }
  }

  const triggerResumeIfPending = useCallback((activeConfig: SessionKeyConfig) => {
    if (activeConfig.isActive && Date.now() <= activeConfig.expiresAt && pendingActionRef.current) {
      const pending = pendingActionRef.current
      const pendingType = normalizeActionType(pending.type)
      const limitCheck = verifySessionLimits(pendingType, estimateActionSpendUsd(pending), walletAddress)
      if (!limitCheck.allowed) return

      pendingActionRef.current = null
      const pendingName =
        pending.type.includes('swap') || pending.type === 'trade'
          ? 'Swap'
          : pending.type === 'interactive_lp_deposit'
            ? 'LP Deposit'
            : pending.type.includes('deposit') || pending.type === 'zap'
              ? 'Vault Deposit'
              : pending.type.includes('bridge')
                ? 'Bridge'
                : 'Send'

      const resumeMsg: CopilotMessage = {
        id: 'assistant-resume-' + Date.now(),
        role: 'assistant',
        content: `✅ Session Settings are now active! Ready to proceed with your ${pendingName} transaction:`,
        timestamp: Date.now(),
        actionPayload: pending,
      }
      addMessage(resumeMsg)
    }
  }, [walletAddress])

  const syncActiveDraftWithSession = useCallback((activeConfig: SessionKeyConfig) => {
    if (pendingActionRef.current) return
    const activeDraft = currentDraftRef.current
    if (!activeDraft || !isTransactionalAction(activeDraft.type)) return

    const isSessionActive = activeConfig.isActive && Date.now() <= activeConfig.expiresAt
    const actionType = normalizeActionType(activeDraft.type)

    if (!isSessionActive) {
      setMessages(invalidateCopilotDrafts)
      pendingActionRef.current = activeDraft
      const blockedMsg: CopilotMessage = {
        id: 'assistant-session-req-' + Date.now(),
        role: 'assistant',
        content: `⚠️ Active session required to execute this transaction. Please set up your Session Settings first.`,
        timestamp: Date.now(),
        actionPayload: {
          type: 'configure_session',
          title: 'Set Up Session Settings',
          data: {
            pendingAction: activeDraft,
            reason: 'Active session required',
            actionType,
          },
        },
      }
      addMessage(blockedMsg)
      return
    }

    const check = verifySessionLimits(actionType, estimateActionSpendUsd(activeDraft), walletAddress)
    if (!check.allowed) {
      setMessages(invalidateCopilotDrafts)
      pendingActionRef.current = activeDraft
      const actionName = actionType.charAt(0).toUpperCase() + actionType.slice(1)
      const reasonMsg = check.reason?.includes('not authorized')
        ? `The "${actionName}" operation is not allowed for this active session. Please check your session settings to grant permission for ${actionName}s.`
        : `${check.reason} Please adjust your session budget or limits in the Session Settings.`

      const limitMsg: CopilotMessage = {
        id: 'assistant-session-limit-' + Date.now(),
        role: 'assistant',
        content: `⚠️ ${reasonMsg}`,
        timestamp: Date.now(),
        actionPayload: {
          type: 'configure_session',
          title: 'Open Session Settings',
          data: {
            pendingAction: activeDraft,
            reason: reasonMsg,
            actionType,
          },
        },
      }
      addMessage(limitMsg)
    }
  }, [walletAddress])

  useEffect(() => {
    setActiveWalletForSession(walletAddress)
    const fresh = getSessionKeyConfig(walletAddress, 'copilot')
    setSessionConfig(fresh)

    const handleSessionUpdate = (e: any) => {
      if (e?.detail) {
        if (e.detail.scope && e.detail.scope !== 'copilot') return
        if (!e.detail.walletAddress || !walletAddress || e.detail.walletAddress.toLowerCase() === walletAddress.toLowerCase()) {
          setSessionConfig(e.detail)
          if (pendingActionRef.current) {
            triggerResumeIfPending(e.detail)
          } else {
            syncActiveDraftWithSession(e.detail)
          }
        }
      } else {
        const updatedFresh = getSessionKeyConfig(walletAddress, 'copilot')
        setSessionConfig(updatedFresh)
        if (pendingActionRef.current) {
          triggerResumeIfPending(updatedFresh)
        } else {
          syncActiveDraftWithSession(updatedFresh)
        }
      }
    }

    if (typeof window !== 'undefined') {
      window.addEventListener(COPILOT_SESSION_UPDATED_EVENT, handleSessionUpdate)
      window.addEventListener(SESSION_KEY_UPDATED_EVENT, handleSessionUpdate)
      return () => {
        window.removeEventListener(COPILOT_SESSION_UPDATED_EVENT, handleSessionUpdate)
        window.removeEventListener(SESSION_KEY_UPDATED_EVENT, handleSessionUpdate)
      }
    }
  }, [isOpen, walletAddress, triggerResumeIfPending, syncActiveDraftWithSession])

  // Real-time sync of active Confirm cards when Ask Arco execution settings (slippage / gas speed tier) change.
  useEffect(() => {
    if (typeof window === 'undefined') return

    const handleWalletSettingsChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ walletAddress?: string }>).detail
      if (
        detail?.walletAddress &&
        normalizeWalletAddressKey(detail.walletAddress) !== normalizeWalletAddressKey(walletAddress)
      ) {
        return
      }

      const activeDraft = currentDraftRef.current
      // Use isSettingsSyncableDraft (not isTransactionalAction) so session-spend-exempt
      // drafts such as interactive_lp_remove and interactive_claim_fees also live-sync.
      if (!isSettingsSyncableDraft(activeDraft)) return

      const seq = ++settingsSyncSeqRef.current
      const targetDraftId = activeDraft.draftId
      const targetRevision = activeDraft.revision
      const copilotSlippage = walletSettingsService.getCopilotSlippage(walletAddress)
      const copilotSpeedTier = walletSettingsService.getCopilotSpeedTier(walletAddress)

      void syncDraftWithExecutionSettings(
        activeDraft,
        { copilotSlippage, copilotSpeedTier },
        walletAddress,
        networkMode
      ).then((updatedDraft) => {
        if (!updatedDraft) return
        if (seq !== settingsSyncSeqRef.current) return
        if (
          !currentDraftRef.current ||
          currentDraftRef.current.draftId !== targetDraftId ||
          currentDraftRef.current.revision !== targetRevision
        ) {
          return
        }

        currentDraftRef.current = updatedDraft
        if (
          pendingActionRef.current &&
          pendingActionRef.current.draftId === targetDraftId &&
          pendingActionRef.current.revision === targetRevision
        ) {
          pendingActionRef.current = updatedDraft
        }

        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.receipt || msg.isExecutingInline || !msg.actionPayload) return msg
            if (
              targetDraftId !== undefined &&
              (msg.actionPayload.draftId !== targetDraftId ||
                msg.actionPayload.revision !== targetRevision)
            ) {
              return msg
            }
            if (targetDraftId === undefined && msg.actionPayload !== activeDraft) {
              return msg
            }
            return { ...msg, actionPayload: updatedDraft }
          })
        )
      }).catch(() => {
        // Keep existing draft intact if settings sync fails unexpectedly
      })
    }

    window.addEventListener(WALLET_SETTINGS_CHANGED_EVENT, handleWalletSettingsChanged)
    return () => {
      window.removeEventListener(WALLET_SETTINGS_CHANGED_EVENT, handleWalletSettingsChanged)
    }
  }, [walletAddress, networkMode])

  const activateSession = async (params: {
    /** Explicit user consent for this session; without it the session stays inactive. */
    userApproved: boolean
    maxSpendUsdc?: number
    durationHours?: number
    maxPerTxUsdc?: number
    autoExecute?: boolean
    allowedActions?: SessionActionType[]
    walletAddress?: string
    enableEnclave?: boolean
    scope?: 'copilot' | 'marketplace'
  }) => {
    const updated = await activateSessionKeyService({
      ...params,
      walletAddress: params.walletAddress || walletAddress,
      scope: params.scope || 'copilot',
    })
    setSessionConfig(updated)
    triggerResumeIfPending(updated)
    return updated
  }

  const revokeSession = () => {
    const updated = revokeSessionKeyService(walletAddress, 'copilot')
    setSessionConfig(updated)
    return updated
  }

  const toggleAutoExecute = (enabled: boolean) => {
    const updated = toggleAutoExecuteService(enabled, walletAddress, 'copilot')
    setSessionConfig(updated)
    return updated
  }

  // Execute an action directly inside the chat window
  // Tracks inline actions currently being broadcast, so a double-click can never send twice.
  const inFlightExecutionsRef = useRef<Set<string>>(new Set())

  const executeInlineAction = async (msgId: string, actionPayload: CopilotActionPayload) => {
    if (actionPayload?.type === 'paid_report') return answerPaidReport(msgId, actionPayload.data?.choice)
    if (actionPayload?.type === 'next_step') return prepareNextStep(msgId)
    if (isMainnet && isTransactionalAction(actionPayload?.type) && !isCopilotActionAllowedInMode(actionPayload?.type, networkMode)) {
      const blockedMainnetMsg: CopilotMessage = {
        id: 'assistant-mainnet-guard-' + Date.now(),
        role: 'assistant',
        content:
          '<strong>Mainnet Mode</strong><br/><br/>Ask Arco supports <strong>Bridge</strong>, <strong>Send</strong>, and <strong>Swap</strong> on Mainnet with explicit wallet confirmation. Execute Earn/Borrow directly from the <strong>Pools (Earn / Borrow)</strong> tab, or switch to Testnet in the header.',
        timestamp: Date.now(),
      }
      setMessages((prev) => [...prev, localized(blockedMainnetMsg)])
      return
    }
    if (inFlightExecutionsRef.current.has(msgId)) return
    if (copilotActionIntent(actionPayload) && (!currentDraftRef.current ||
      actionPayload.draftId !== currentDraftRef.current.draftId ||
      actionPayload.revision !== currentDraftRef.current.revision)) return

    // ARCO-04: When retrying a safely released FAILED or CANCELED card ("Try Again"), advance the
    // draft revision so the immutable session spend ledger admits a fresh reservation instead of
    // short-circuiting with the prior released receipt. SUCCESS and PENDING receipts are never
    // eligible here (their currentDraftRef is already cleared and their status is excluded).
    const existingMsg = messagesRef.current.find((m) => m.id === msgId)
    const isRetryAfterFailure =
      existingMsg?.receipt?.status === 'FAILED' || existingMsg?.receipt?.status === 'CANCELED'
    const effectiveActionPayload: CopilotActionPayload = {
      ...(isRetryAfterFailure && copilotActionIntent(actionPayload)
        ? {
            ...actionPayload,
            draftId: actionPayload.draftId || crypto.randomUUID(),
            revision: (actionPayload.revision || 1) + 1,
          }
        : actionPayload),
      data: {
        ...actionPayload.data,
        networkMode,
      },
    }

    if (isRetryAfterFailure && copilotActionIntent(effectiveActionPayload)) {
      currentDraftRef.current = effectiveActionPayload
    }

    const liveConfig = getSessionKeyConfig(walletAddress, 'copilot')
    const isSessionActive = liveConfig.isActive && Date.now() <= liveConfig.expiresAt

    // Session keys and their limits are Testnet-only. On Mainnet the connected wallet approves every
    // transaction itself, so a missing, expired or small Testnet session must not block it.
    if (!isMainnet && isTransactionalAction(effectiveActionPayload?.type)) {
      if (!isSessionActive) {
        pendingActionRef.current = effectiveActionPayload
        if (isRetryAfterFailure) {
          setMessages((prev) =>
            prev.map((msg) => (msg.id === msgId ? { ...msg, actionPayload: effectiveActionPayload } : msg))
          )
        }
        const blockedMsg: CopilotMessage = {
          id: 'assistant-session-req-' + Date.now(),
          role: 'assistant',
          content: `⚠️ Active session required to execute this transaction. Please set up your Session Settings first.`,
          timestamp: Date.now(),
          actionPayload: {
            type: 'configure_session',
            title: 'Set Up Session Settings',
            data: {
              pendingAction: effectiveActionPayload,
              reason: 'Active session required',
            },
          },
        }
        addMessage(blockedMsg)
        return
      }

      const actionType = normalizeActionType(effectiveActionPayload.type)
      const check = verifySessionLimits(actionType, estimateActionSpendUsd(effectiveActionPayload), walletAddress)

      if (!check.allowed) {
        pendingActionRef.current = effectiveActionPayload
        if (isRetryAfterFailure) {
          setMessages((prev) =>
            prev.map((msg) => (msg.id === msgId ? { ...msg, actionPayload: effectiveActionPayload } : msg))
          )
        }
        const actionName = actionType.charAt(0).toUpperCase() + actionType.slice(1)
        const reasonMsg = check.reason?.includes('not authorized')
          ? `The "${actionName}" operation is not allowed for this active session. Please check your session settings to grant permission for ${actionName}s.`
          : `${check.reason} Please adjust your session budget or limits in the Session Settings.`

        const assistantMsg: CopilotMessage = {
          id: 'assistant-session-limit-' + Date.now(),
          role: 'assistant',
          content: `⚠️ ${reasonMsg}`,
          timestamp: Date.now(),
          actionPayload: {
            type: 'configure_session',
            title: 'Open Session Settings',
            data: {
              pendingAction: effectiveActionPayload,
              reason: reasonMsg,
              actionType,
            },
          },
        }
        addMessage(assistantMsg)
        return
      }
    }
    inFlightExecutionsRef.current.add(msgId)

    setMessages((prev) =>
      prev.map((msg) =>
        msg.id === msgId
          ? {
              ...msg,
              actionPayload: effectiveActionPayload,
              receipt: undefined,
              isExecutingInline: true,
              executionState: 'routing',
            }
          : msg
      )
    )

    try {
      const { executeDirectCopilotAction } = await import('../services/copilotExecutionService')
      const receipt = await executeDirectCopilotAction(
        effectiveActionPayload,
        walletAddress,
        provider,
        (progressState) => {
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === msgId
                ? { ...msg, executionState: progressState }
                : msg
            )
          )
        },
        ucwHandlers,
        networkMode
      )

      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === msgId
            ? {
                ...msg,
                isExecutingInline: false,
                executionState: receipt.status === 'SUCCESS' ? 'confirmed' : receipt.status === 'PENDING' ? 'pending' : 'failed',
                receipt,
              }
            : msg
        )
      )

      if (receipt.status === 'SUCCESS' || receipt.status === 'PENDING') {
        currentDraftRef.current = null
        await offerNextStep(effectiveActionPayload, receipt)
      }
      setSessionConfig(getSessionKeyConfig(walletAddress, 'copilot'))
    } catch (err: any) {
      const cleanErr = formatCopilotError(err)
      const dynamicActionType: InlineExecutionReceipt['actionType'] =
        effectiveActionPayload?.type === 'interactive_claim_fees'
          ? 'claim'
          : effectiveActionPayload?.type === 'interactive_lp_remove' || effectiveActionPayload?.type === 'interactive_vault_withdraw'
            ? 'withdraw'
            : normalizeActionType(effectiveActionPayload?.type)
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === msgId
            ? {
                ...msg,
                isExecutingInline: false,
                executionState: 'failed',
                receipt: {
                  id: `rcpt_err_${Date.now()}`,
                  actionType: dynamicActionType,
                  title: cleanErr.isCanceled ? canceledActionTitle(dynamicActionType) : cleanErr.title,
                  status: cleanErr.isCanceled ? 'CANCELED' : 'FAILED',
                  txHash: '',
                  gasUsdc: 0,
                  settlementLatencyMs: 0,
                  timestamp: Date.now(),
                  errorMessage: cleanErr.message,
                },
              }              : msg
        )
      )
    } finally {
      inFlightExecutionsRef.current.delete(msgId)
    }
  }

  // Helper to dispatch query to LLM / Local Semantic NLP Engine and handle Session Key Auto-Execution
  const handleLLMIntent = async (
    queryText: string,
    portfolioSnapshot?: any,
    signal?: AbortSignal,
    historySnapshot?: CopilotMessage[]
  ): Promise<CopilotActionPayload | undefined> => {
    const generation = queryGenerationRef.current
    try {
      const { queryArcisLLM } = await import('../services/llmService')
      let llmResult = await queryArcisLLM(
        queryText,
        walletAddress,
        historySnapshot ?? messagesRef.current,
        portfolioSnapshot,
        signal,
        networkMode
      )
      if (llmResult.actionPayload?.type === 'interactive_bridge' || llmResult.actionPayload?.type === 'bridge') {
        const { checkBridgeDraft } = await import('../services/copilot/copilotSpendCheck')
        llmResult = await checkBridgeDraft(llmResult, walletAddress, networkMode, ucwHandlers?.authSource)
        if (llmResult.actionPayload) {
          const { attachBridgeFeePreview } = await import('../services/copilot/copilotBridgeFeePreview')
          llmResult = {
            ...llmResult,
            actionPayload: await attachBridgeFeePreview(llmResult.actionPayload, networkMode, walletAddress),
          }
        }
      }
      llmResult = refuseMemoForCircleWallet(llmResult, ucwHandlers?.authSource)
      if (signal?.aborted || generation !== queryGenerationRef.current) return
      const assistantMsgId = 'assistant-' + Date.now()
      let action = llmResult.actionPayload
      if (isMainnet && action && (action.type === 'interactive_swap' || action.type === 'trade')) {
        const { attachMainnetSwapPreviewQuote } = await import('../services/copilot/copilotSwapAction')
        const quoted = await attachMainnetSwapPreviewQuote(action, walletAddress, signal)
        if (!quoted.ok) {
          addMessage({
            id: assistantMsgId,
            role: 'assistant',
            content: `<strong>Live Mainnet swap quote unavailable.</strong><br/><br/>${quoted.error}`,
            timestamp: Date.now(),
          })
          return
        }
        action = quoted.actionPayload
      }
      if (isMainnet && action && (action.type === 'interactive_earn_preview' || action.type === 'interactive_borrow_preview')) {
        const { attachMainnetPoolsPreview } = await import('../services/copilot/copilotMainnetPoolsPreview')
        const preview = await attachMainnetPoolsPreview(action, walletAddress, queryText)
        if (!preview.ok) {
          addMessage({
            id: assistantMsgId,
            role: 'assistant',
            content: preview.message ?? `<strong>Live Mainnet Pools preview unavailable.</strong><br/><br/>${preview.error}`,
            timestamp: Date.now(),
          })
          return
        }
        action = preview.actionPayload
      }
      // Any newly prepared transaction supersedes unsubmitted cards, never receipts/in-flight work.
      if (action && copilotActionIntent(action)) {
        const plan = stepPlanRef.current
        invalidateDrafts()
        currentDraftRef.current = action
        // A corrected card is still the same step, so the steps after it stay.
        if (plan?.draftId && plan.draftId === action.draftId) stepPlanRef.current = plan
      }

      const liveConfig = getSessionKeyConfig(walletAddress, 'copilot')
      const isSessionActive = !isMainnet && liveConfig.isActive && Date.now() <= liveConfig.expiresAt
      const intent = classifyCopilotIntent(queryText)
      const isExplicitCommand = intent.kind === 'command' || intent.kind === 'correction'

      if (action && isTransactionalAction(action.type)) {
        if (!isMainnet && !isSessionActive && isExplicitCommand) {
          pendingActionRef.current = action
          const actionName =
            action.type.includes('swap') || action.type === 'trade'
              ? 'Swap'
              : action.type === 'interactive_lp_deposit'
                ? 'LP Deposit'
                : action.type.includes('deposit') || action.type === 'zap'
                  ? 'Vault Deposit'
                  : action.type.includes('bridge')
                    ? 'Bridge'
                    : 'Send'

          const assistantMsg: CopilotMessage = {
            id: assistantMsgId,
            role: 'assistant',
            content: `${llmResult.message ? `${llmResult.message}\n\n` : ''}⚠️ Please set up your Session Settings before executing ${actionName} and other on-chain transactions. Once configured with your spend limits and duration, Arco can process your transactions safely.`,
            timestamp: Date.now(),
            actionPayload: {
              type: 'configure_session',
              title: 'Set Up Session Settings',
              data: {
                pendingAction: action,
                reason: 'Active session required',
                actionType: normalizeActionType(action.type),
              },
            },
          }
          addMessage(assistantMsg)
          return action
        }

        const actionType = normalizeActionType(action.type)

        if (isSessionActive) {
          const check = verifySessionLimits(actionType, estimateActionSpendUsd(action), walletAddress)
          if (!check.allowed) {
            pendingActionRef.current = action
            const actionName = actionType.charAt(0).toUpperCase() + actionType.slice(1)
            const reasonMsg = check.reason?.includes('not authorized')
              ? `The "${actionName}" operation is not allowed for this active session. Please check your session settings to grant permission for ${actionName}s.`
              : `${check.reason} Please adjust your session budget or limits in the Session Settings.`

            const assistantMsg: CopilotMessage = {
              id: 'assistant-session-limit-' + Date.now(),
              role: 'assistant',
              content: `⚠️ ${reasonMsg}`,
              timestamp: Date.now(),
              actionPayload: {
                type: 'configure_session',
                title: 'Open Session Settings',
                data: {
                  pendingAction: action,
                  reason: reasonMsg,
                  actionType,
                },
              },
            }
            addMessage(assistantMsg)
            return action
          }
        }

        // Always present the Confirm card template before executing any transactional command.
        const assistantMsg: CopilotMessage = {
          id: assistantMsgId,
          role: 'assistant',
          content: llmResult.message,
          timestamp: Date.now(),
          actionPayload: action,
        }
        addMessage(assistantMsg)
      } else {
        const assistantMsg: CopilotMessage = {
          id: assistantMsgId,
          role: 'assistant',
          content: llmResult.message,
          timestamp: Date.now(),
          actionPayload: action,
          ...((intent.kind === 'correction' || llmResult.keepsDraft) && (!action || action.type === 'switch_network') && Boolean(currentDraftRef.current)
            ? { preservesActiveDraft: true }
            : {}),
        }
        addMessage(assistantMsg)
        if (llmResult.openTab && onOpenTab) {
          onOpenTab(llmResult.openTab.tab, llmResult.openTab.options)
          setIsOpen(false)
        }
      }
      return action
    } catch (err: any) {
      if (signal?.aborted || err?.name === 'AbortError' || generation !== queryGenerationRef.current) {
        return
      }
      console.error('LLM Intent Execution Error:', err)
      const assistantMsg: CopilotMessage = {
        id: 'assistant-' + Date.now(),
        role: 'assistant',
        content: `I encountered an error processing your query. Please try again or select one of the suggested topics above.`,
        timestamp: Date.now(),
      }
      addMessage(assistantMsg)
    }
  }

  /** Live balances of the connected wallet on the active network. */
  const readPortfolio = async () => {
    const snapshot = await getLivePortfolioSnapshot(walletAddress, networkMode)
    if (!isMainnet || !walletAddress) return snapshot
    return import('../services/copilot/copilotMainnetPoolsPreview')
      .then((m) => m.enrichMainnetPortfolioSummary(snapshot, walletAddress))
      .catch(() => snapshot)
  }

  /** Opens the card of the first step only. A step that cannot be read stops the whole message before that. */
  const startSteps = async (steps: CopilotStep[], signal: AbortSignal, history: CopilotMessage[]): Promise<void> => {
    const generation = queryGenerationRef.current
    const { checkCopilotSteps, quoteStep } = await import('../services/copilot/copilotStepPlan')
    if (generation !== queryGenerationRef.current) return
    const reply = (content: string) =>
      addMessage({ id: 'assistant-steps-' + Date.now(), role: 'assistant', content, timestamp: Date.now() })
    const check = checkCopilotSteps(steps, walletAddress, networkMode, ucwHandlers?.authSource)
    if (!check.ok) return reply(check.message)
    const portfolio = await readPortfolio()
    if (generation !== queryGenerationRef.current) return
    const list = steps.map((step, index) => `${index + 1}. ${quoteStep(step.text)}`).join('\n')
    reply(`<strong>Your request has ${steps.length} steps.</strong>\n\n${list}\n\nEach step gets its own card, and you confirm each one yourself. The next step is offered here after the one before it is confirmed on-chain.`)
    const action = await handleLLMIntent(steps[0].text, portfolio, signal, history)
    if (action) stepPlanRef.current = { steps, current: 0, draftId: action.draftId }
  }

  /** After a step of a longer message: offers the next one as a button. It prepares nothing by itself. */
  const offerNextStep = async (payload: CopilotActionPayload, receipt: InlineExecutionReceipt): Promise<void> => {
    const plan = stepPlanRef.current
    if (!plan?.draftId || plan.next || plan.draftId !== payload.draftId) return
    const index = plan.current + 1
    const step = plan.steps[index]
    const { nextCopilotStep, quoteStep } = await import('../services/copilot/copilotStepPlan')
    // Another command, a cancellation or a network change may have replaced the plan meanwhile.
    if (stepPlanRef.current !== plan) return
    const next = nextCopilotStep(step, index + 1, payload, receipt, walletAddress, networkMode)
    const messageId = 'assistant-next-step-' + Date.now()
    if (!next.ok) {
      stepPlanRef.current = null
      addMessage({ id: messageId, role: 'assistant', content: next.message, timestamp: Date.now() })
      return
    }
    const offer: NextStepOffer = { number: index + 1, total: plan.steps.length, text: quoteStep(step.text), ...(next.received ? { received: next.received } : {}) }
    stepPlanRef.current = { ...plan, next: { messageId, prompt: next.prompt } }
    addMessage({
      id: messageId,
      role: 'assistant',
      content: `Step ${index} is confirmed. Step ${index + 1} is waiting: the button prepares its card, and nothing is sent until you confirm that card too.`,
      timestamp: Date.now(),
      actionPayload: { type: 'next_step', title: 'Next Step', data: offer },
    })
  }

  /** The button of a `next_step` card. If the card cannot be prepared, the button stays, so it can be tried again. */
  const prepareNextStep = async (msgId: string): Promise<void> => {
    const plan = stepPlanRef.current
    if (!plan?.next || plan.next.messageId !== msgId || queryBusyRef.current) return
    const { steps, current, next } = plan
    queryBusyRef.current = true
    setIsAnalyzing(true)
    const generation = queryGenerationRef.current
    const abortController = new AbortController()
    queryAbortRef.current = abortController
    try {
      flushActiveStream()
      const portfolio = await readPortfolio()
      if (generation !== queryGenerationRef.current) return
      const action = await handleLLMIntent(next.prompt, portfolio, abortController.signal, messagesRef.current)
      if (!action) return
      const index = current + 1
      stepPlanRef.current = index + 1 < steps.length ? { steps, current: index, draftId: action.draftId } : null
      const close = (list: CopilotMessage[]) => list.map((m) => (m.id === msgId ? { ...m, actionPayload: undefined } : m))
      messagesRef.current = close(messagesRef.current)
      setMessages(close)
    } catch (err) {
      console.error('[useArcCopilot] next step error:', err)
    } finally {
      queryBusyRef.current = false
      setIsAnalyzing(false)
    }
  }

  // Paid analysis/reporting agents: a portfolio query buys a measured risk report and, when
  // that measurement exists, a narrative around it. A vault query buys the vault position
  // report. Both flows show each paid step, its cost and the running total.
  const runPaidPortfolioAnalysis = async (targetAddress: string, payer: PaidCallPayer): Promise<void> => {
    const steps: CopilotStepLog[] = []
    let totalCost = 0
    const riskService = ARC_SERVICES_REGISTRY.find((s) => s.id === PAID_REPORT_SERVICE.portfolio)
    if (!riskService) return

    steps.push({
      stepNumber: 1,
      serviceId: riskService.id,
      serviceName: riskService.name,
      status: 'executing',
      costUsdc: 0,
      durationMs: 0,
      detail: 'Reading Arc wallet tokens, Yield Vault, 6 LP pools, multi-chain gas, and optional Circle Gateway balance...',
    })
    setCurrentSteps([...steps])

    let risk: any
    try {
      risk = await executeX402Call(
        riskService,
        { address: targetAddress, includeGatewayBalance: true },
        walletAddress,
        provider,
        payer.kind,
        payer.signer
      )
    } catch (err: any) {
      steps[0].status = 'failed'
      steps[0].resultSummary = err?.message || 'Portfolio risk call failed.'
      setCurrentSteps([...steps])
      addMessage({
        id: 'assistant-' + Date.now(),
        role: 'assistant',
        content: `Portfolio risk analysis failed before a measurement was returned: ${err?.message || 'unknown error'}.`,
        timestamp: Date.now(),
        steps: [...steps],
      })
      return
    }

    const riskPaid = isPaidOrSettled(risk)
    if (riskPaid) {
      totalCost += risk.costUsdc
      steps[0].costUsdc = risk.costUsdc
    }
    const riskData = risk?.data as any
    const riskUsable = isServiceDataAvailable(risk)
    steps[0].durationMs = risk?.executionTimeMs || 0
    steps[0].status = riskUsable ? 'completed' : 'failed'
    steps[0].resultSummary = riskUsable
      ? `Measured ${formatUsdReportValue(riskData?.totalUsd)} across ${Array.isArray(riskData?.holdings) ? riskData.holdings.length : 0} assets.`
      : `No measurement returned: ${risk?.error || riskData?.reason || 'service data unavailable'}`
    setCurrentSteps([...steps])

    if (!riskUsable) {
      const unavailable = Array.isArray(riskData?.unavailable) ? riskData.unavailable.join(', ') : null
      const riskNote = formatX402FailureNote(risk)
      addMessage({
        id: 'assistant-' + Date.now(),
        role: 'assistant',
        content: `Portfolio risk analysis could not measure this wallet.${unavailable ? `\n\n• <strong>Unavailable:</strong> ${unavailable}` : ''}${riskData?.reason ? `\n\n${riskData.reason}` : ''}${riskNote ? `\n\n${riskNote}` : ''}\n\nNo charge was incurred on an unmeasured portfolio.${riskPaid ? `\n\nPayment: ${risk.costUsdc} USDC for the failed measurement; Gateway acceptance is not final settlement.` : ''}`,
        timestamp: Date.now(),
        steps: [...steps],
        ...(totalCost > 0 ? { totalCostUsdc: totalCost } : {}),
      })
      return
    }

    const measured = riskData || {}
    const riskFlags: string[] = Array.isArray(measured?.riskFlags) ? measured.riskFlags : []

    const lines: string[] = []
    lines.push('Paid portfolio analysis completed — measured facts below, analysis only; no transaction was executed.')

    // The measured risk call carries the institutional envelope; render its identity and its
    // graded register so severity, evidence and thresholds are visible.
    const riskReportHeader = formatInstitutionalReportHeader(riskData?.report)
    if (riskReportHeader) lines.push(riskReportHeader)

    const defi = measured?.defiPositions
    const defiSummaryLine =
      defi &&
      ((typeof defi.totalDefiUsd === 'number' && defi.totalDefiUsd > 0) ||
        (typeof defi.totalPendingFeesUsd === 'number' && defi.totalPendingFeesUsd > 0) ||
        (typeof defi.vault?.pendingYieldUsdc === 'number' && defi.vault.pendingYieldUsdc > 0))
        ? `• <strong>DeFi positions:</strong> Vault ${formatUsdReportValue(defi.totalVaultUsd)} · LP Pools ${formatUsdReportValue(defi.totalLpUsd)} (${Array.isArray(defi.lpPools) ? defi.lpPools.length : 0} active)${
            typeof defi.totalPendingFeesUsd === 'number' && defi.totalPendingFeesUsd > 0
              ? ` · Pending LP fees ${formatUsdReportValue(defi.totalPendingFeesUsd)}`
              : ''
          }`
        : null

    lines.push(
      [
        `• <strong>Measured total:</strong> ${formatUsdReportValue(measured?.totalUsd)}`,
        `• <strong>Concentration:</strong> ${formatPctReportValue(measured?.concentrationPct)}`,
        `• <strong>Stablecoin share:</strong> ${formatPctReportValue(measured?.stablecoinSharePct)}`,
        `• <strong>Gateway balance:</strong> ${formatUsdReportValue(measured?.gatewayBalanceUsdc)}`,
        ...(defiSummaryLine ? [defiSummaryLine] : []),
        `• <strong>Risk flags:</strong> ${riskFlags.length > 0 ? riskFlags.map((flag) => flag.replace(/_/g, ' ')).join(', ') : 'none reported'}`,
      ].join('\n')
    )

    const riskRegisterLines = formatRiskRegisterLines(riskData?.report, 4)
    if (riskRegisterLines.length > 0) lines.push(riskRegisterLines.join('\n'))

    if (totalCost > 0) {
      lines.push(
        `Payment: ${totalCost.toFixed(3)} USDC across ${steps.filter((step) => step.costUsdc > 0).length} paid call(s). Gateway acceptance is not final settlement; provider accounting stays pending until reconciliation.`
      )
    }
    addMessage({
      id: 'assistant-' + Date.now(),
      role: 'assistant',
      content: lines.join('\n\n'),
      timestamp: Date.now(),
      steps: [...steps],
      ...(totalCost > 0 ? { totalCostUsdc: totalCost } : {}),
      actionPayload: { type: 'ai-services', title: 'Open AI Services Catalog', data: {} },
    })
  }

  const runPaidArbitrageScan = async (payer: PaidCallPayer): Promise<void> => {
    const steps: CopilotStepLog[] = []
    let totalCost = 0
    // Single-step Arc Pool Spread Scanner (no wasted pre-call)
    const scannerService = ARC_SERVICES_REGISTRY.find((s) => s.id === PAID_REPORT_SERVICE.arbitrage)
    if (!scannerService) return
    steps.push({
      stepNumber: 1,
      serviceId: scannerService.id,
      serviceName: scannerService.name,
      status: 'executing',
      costUsdc: 0,
      durationMs: 0,
      detail: 'Scanning all 6 Arc pools against live external oracles and Arc gas...',
    })
    setCurrentSteps([...steps])

    const r2 = await executeX402Call(
      scannerService,
      { pair: 'ALL_POOLS', tradeSizeUsdc: 25000, minNetProfitPct: 0.35 },
      walletAddress,
      provider,
      payer.kind,
      payer.signer
    )
    if (!isSuccessfulX402ServiceResult(r2)) {
      const verifiedSettlement = hasVerifiedX402Settlement(r2)
      const acceptedPayment = r2.payment?.status === 'settlement_pending' && r2.success
      const failureNote = acceptedPayment ? null : formatX402FailureNote(r2)
      steps[0].status = 'failed'
      steps[0].costUsdc = acceptedPayment || verifiedSettlement ? r2.costUsdc : 0
      steps[0].durationMs = r2.executionTimeMs
      steps[0].resultSummary = acceptedPayment
        ? `Gateway accepted ${r2.costUsdc} USDC; provider settlement remains pending reconciliation.`
        : isServiceDataAvailable(r2)
          ? `No verified settlement: ${r2.error || 'paid service response could not be verified'}`
          : `Service data unavailable: ${r2.error || 'no usable service result was returned'}`
      if (verifiedSettlement || acceptedPayment) totalCost += r2.costUsdc
      setCurrentSteps([...steps])
      addMessage({
        id: 'assistant-' + Date.now(),
        role: 'assistant',
        content: `Pool spread scan could not be completed. ${r2.error || 'A usable service response and Gateway payment acceptance were not both confirmed.'} No trade action was created.${failureNote ? `\n\n${failureNote}` : ''}`,
        timestamp: Date.now(),
        steps: [...steps],
        ...(totalCost > 0 ? { totalCostUsdc: totalCost } : {}),
      })
      return
    }
    totalCost += r2.costUsdc
    steps[0].costUsdc = r2.costUsdc
    const r2Data = r2.data as any
    steps[0].status = 'completed'
    steps[0].durationMs = r2.executionTimeMs
    steps[0].resultSummary = r2.payment?.status === 'settlement_pending' ? `Gateway accepted payment; provider settlement pending. Result: ${r2Data?.status || 'analysis returned'}.` : `Verified paid response: ${r2Data?.status || 'analysis returned'}.`
    setCurrentSteps([...steps])

    const best = r2Data?.bestRoute
    const unitSuffix = typeof best?.quoteUnit === 'string' && best.quoteUnit ? ` ${best.quoteUnit}` : ''
    const buyVal = best?.buyPrice ?? best?.buyPriceUsdc ?? 'Unavailable'
    const sellVal = best?.sellPrice ?? best?.sellPriceUsdc ?? 'Unavailable'
    const hasQuotedEdge =
      typeof best?.quotedNetEdgeUsdc === 'number' && Number.isFinite(best.quotedNetEdgeUsdc)
    const netEdgeLine = hasQuotedEdge
      ? `• <strong>Live quoted net edge (after AMM slippage & gas):</strong> ${best.quotedNetEdgeUsdc > 0 ? '+' : ''}${best.quotedNetEdgeUsdc} USDC (${best.quotedNetEdgePct > 0 ? '+' : ''}${best.quotedNetEdgePct ?? 0}%)`
      : `• <strong>Estimated spot net difference (pre-slippage):</strong> ${best?.netProfitUsdc ?? 'Unavailable'} USDC (${best?.netProfitPct ?? 'Unavailable'}%)`
    const ratingSuffix =
      typeof r2Data?.opportunityVerdict?.rating === 'number'
        ? `\n• <strong>Suitability rating:</strong> ${r2Data.opportunityVerdict.rating.toFixed(1)}/5`
        : ''
    const slippageBlocked =
      Array.isArray(r2Data?.riskRegister) &&
      r2Data.riskRegister.some((entry: any) => entry?.id === 'SLIPPAGE_ABSORBS_SPREAD')

    const assistantMsg: CopilotMessage = {
      id: 'assistant-' + Date.now(),
      role: 'assistant',
      content: r2Data?.status === 'OPPORTUNITY_DETECTED'
        ? `Pool spread analysis completed (estimates only; no trade was executed):

• <strong>Buy side / rate:</strong> ${best?.buyDex ?? 'Unavailable'} @ ${buyVal}${unitSuffix}
• <strong>Sell side / rate:</strong> ${best?.sellDex ?? 'Unavailable'} @ ${sellVal}${unitSuffix}
• <strong>Estimated gross spot spread:</strong> ${best?.grossSpreadPct ?? 'Unavailable'}%
• <strong>Estimated gas:</strong> ${best?.estimatedGasCostUsdc ?? 'Unavailable'} USDC
${netEdgeLine}${ratingSuffix}

This is advisory analysis only; no trade or relayer protection was executed.`
        : slippageBlocked && best
          ? `Spot spread was detected on ${best.pair ?? 'Arc pools'} (${best.grossSpreadPct ?? 'Unavailable'}%), but live AMM slippage, LP fees, and Arc gas absorbed the spread (${best.quotedNetEdgeUsdc ?? 'Unavailable'} USDC / ${best.quotedNetEdgePct ?? 'Unavailable'}%). No trade was executed.`
          : `No pool spread above the requested threshold was reported. The services returned analysis only; no trade was executed.`,
      timestamp: Date.now(),
      steps: [...steps],
      totalCostUsdc: totalCost,
    }
    addMessage(assistantMsg)
  }

  const runPaidFlowReport = async (flowWindow: '1h' | '24h' | '7d', payer: PaidCallPayer): Promise<void> => {
    const steps: CopilotStepLog[] = []
    let totalCost = 0
    const s = ARC_SERVICES_REGISTRY.find((service) => service.id === PAID_REPORT_SERVICE['gateway-flow'])!
    steps.push({
      stepNumber: 1,
      serviceId: s.id,
      serviceName: s.name,
      status: 'executing',
      costUsdc: 0,
      durationMs: 0,
      detail: 'Reading Circle Gateway AttestationUsed / GatewayBurned logs on Arc L1...',
    })
    setCurrentSteps([...steps])

    const r = await executeX402Call(s, { timeWindow: flowWindow }, walletAddress, provider, payer.kind, payer.signer)
    const settlementVerified = hasVerifiedX402Settlement(r)
    const paymentAccepted = r.payment?.status === 'settlement_pending' && r.success
    const serviceAvailable = isSuccessfulX402ServiceResult(r)
    const rData = serviceAvailable ? (r.data as any) : null
    if (settlementVerified || paymentAccepted) {
      totalCost += r.costUsdc
      steps[0].costUsdc = r.costUsdc
    }

    // The report is rendered only from a usable result accompanied by verified settlement.
    // Otherwise state that it is unavailable; never present unverified data or catalog pricing.
    const flowReport = serviceAvailable
      ? `${paymentAccepted ? 'Circle Gateway accepted this testnet payment; provider settlement is pending reconciliation.\n\n' : ''}${formatGatewayFlowReport(rData)}`
      : formatGatewayFlowReport({
          status: 'UNAVAILABLE',
          timeWindow: flowWindow,
          readAt: new Date().toISOString(),
          source: GATEWAY_FLOW_SOURCE,
          error: r.error || 'paid service data or trusted settlement could not be verified',
        })

    const flowNote = serviceAvailable ? null : formatX402FailureNote(r)
    steps[0].status = serviceAvailable ? 'completed' : 'failed'
    steps[0].durationMs = r.executionTimeMs
    steps[0].resultSummary = serviceAvailable
      ? `${paymentAccepted ? 'Gateway accepted; settlement pending. ' : ''}Gateway net flow: ${formatUsdcOrUnavailable(rData?.netUsdcInflowUsdc)}`
      : `Unavailable: ${r.error || 'paid service data or trusted settlement could not be verified'}`
    setCurrentSteps([...steps])

    const assistantMsg: CopilotMessage = {
      id: 'assistant-' + Date.now(),
      role: 'assistant',
      content: flowNote ? `${flowReport}\n\n${flowNote}` : flowReport,
      timestamp: Date.now(),
      steps: [...steps],
      totalCostUsdc: totalCost,
    }
    addMessage(assistantMsg)
  }

  /** Shows what a report costs and who would pay. No request leaves and nothing is signed until "Buy". */
  const offerPaidReport = async (request: PaidReportRequest, question: string, note = ''): Promise<void> => {
    if (refusePaidCallOnMainnet()) return
    const reply = (content: string, actionPayload?: CopilotActionPayload) =>
      addMessage({ id: 'assistant-paid-' + Date.now(), role: 'assistant', content, timestamp: Date.now(), actionPayload })
    const service = ARC_SERVICES_REGISTRY.find((entry) => entry.id === PAID_REPORT_SERVICE[request.kind])
    if (!service) return reply('This paid report is not listed in the catalog, so no paid call was made.')
    const priceUsdc = service.pricing.priceUsdc
    if (!walletAddress) {
      return reply(`Connect a wallet first: <strong>${service.name}</strong> costs ${priceUsdc} USDC per call, paid by an injected wallet or a Circle Wallet. Nothing was charged.`)
    }
    const generation = queryGenerationRef.current
    const payer = hasPaidCallPayer ? await resolveEffectivePaidCallPayer(priceUsdc) : null
    if (generation !== queryGenerationRef.current) return
    if (!payer) {
      return reply('Circle Gateway paid calls require an external EOA or an active Circle Wallet signing session (or a funded Session Enclave); passkey/MSCA wallets alone are unsupported. Nothing was charged.')
    }
    const offer: PaidReportOffer = {
      request,
      serviceName: service.name,
      priceUsdc,
      payerKind: payer.kind,
      payerAddress: payerAddressOf(payer),
      question,
      // The free summary reads the connected wallet, so it cannot stand in for a report on another address.
      freeSummary: request.kind === 'portfolio' && request.address.toLowerCase() === walletAddress.toLowerCase(),
    }
    // The period is part of what is bought, and an unsupported one ("son 3 gün") falls back to an hour.
    const period = request.kind === 'gateway-flow' ? FLOW_PERIOD_LABEL[request.timeWindow] : ''
    reply(
      `${note}<strong>This report costs ${priceUsdc} USDC / Bu rapor ${priceUsdc} USDC.</strong>${period ? `\n\n${period}` : ''}\n\nNothing is charged until you press Buy. / Satın al düğmesine basmadan ücret alınmaz.`,
      { type: 'paid_report', title: service.name, data: offer }
    )
  }

  /** Runs the choice made on a paid report card. The stored card decides, never the caller's copy of it. */
  const answerPaidReport = async (msgId: string, choice: PaidReportOffer['choice']): Promise<void> => {
    const card = messagesRef.current.find((message) => message.id === msgId)?.actionPayload
    if (!choice || !card || !isOpenPaidReport(card) || queryBusyRef.current) return
    const offer = card.data as PaidReportOffer
    const closeCard = (messages: CopilotMessage[]) =>
      messages.map((message) =>
        message.id === msgId ? { ...message, actionPayload: { ...card, data: { ...offer, choice } } } : message
      )
    messagesRef.current = closeCard(messagesRef.current)
    setMessages(closeCard)
    if (choice === 'dismiss') return

    queryBusyRef.current = true
    setIsAnalyzing(true)
    const generation = queryGenerationRef.current
    const abortController = new AbortController()
    queryAbortRef.current = abortController
    try {
      if (choice === 'free') {
        const snapshot = await getLivePortfolioSnapshot(walletAddress, networkMode)
        if (generation === queryGenerationRef.current) await handleLLMIntent(offer.question, snapshot, abortController.signal)
        return
      }
      if (refusePaidCallOnMainnet()) return
      const payer = hasPaidCallPayer ? await resolveEffectivePaidCallPayer(offer.priceUsdc) : null
      if (generation !== queryGenerationRef.current) return
      if (!payer || payer.kind !== offer.payerKind || payerAddressOf(payer).toLowerCase() !== offer.payerAddress.toLowerCase()) {
        // Approval covered one paying account; another one needs its own.
        await offerPaidReport(offer.request, offer.question, 'The paying account changed, so nothing was charged. / Ödeyen hesap değişti, ücret alınmadı.\n\n')
        return
      }
      const { request } = offer
      if (request.kind === 'portfolio') await runPaidPortfolioAnalysis(request.address, payer)
      else if (request.kind === 'arbitrage') await runPaidArbitrageScan(payer)
      else await runPaidFlowReport(request.timeWindow, payer)
    } catch (err) {
      console.error('[useArcCopilot] Paid report error:', err)
      addMessage({
        id: 'assistant-' + Date.now(),
        role: 'assistant',
        content: 'The report could not be completed. Check your payment history before buying it again. / Rapor tamamlanamadı. Yeniden satın almadan önce ödeme geçmişinizi kontrol edin.',
        timestamp: Date.now(),
      })
    } finally {
      queryBusyRef.current = false
      setIsAnalyzing(false)
      setCurrentSteps([])
    }
  }

  // Orchestrate execution of natural language query or quick prompt
  const executeQuery = async (typedText: string) => {
    if (!typedText.trim()) return
    replyLanguageRef.current = conversationLanguage(typedText, messagesRef.current) ?? replyLanguageRef.current
    const slash = resolveSlashCommand(typedText, networkMode)
    if (slash && 'message' in slash) {
      if (queryBusyRef.current) return
      flushActiveStream()
      addMessage({ id: 'user-' + Date.now(), role: 'user', content: typedText, timestamp: Date.now() })
      addMessage({
        id: 'assistant-slash-' + Date.now(), role: 'assistant', content: slash.message, timestamp: Date.now(),
        ...(currentDraftRef.current ? { preservesActiveDraft: true } : {}),
      })
      return
    }
    const writtenText = slash && 'prompt' in slash ? slash.prompt : typedText
    // A saved name becomes its address before anything else reads it; the chat keeps the user's own words.
    // An address or an amount that answers "to whom?" or "how much?" completes the command it was asked about.
    const askedText = completeSendCommand(askedSendRef.current, writtenText) ?? writtenText
    const queryText = readRecipientNames(askedText).text
    const intent = classifyCopilotIntent(queryText)
    // Cancellation must work while a provider response is still in flight.
    if (intent.kind === 'cancel') {
      queryGenerationRef.current += 1
      queryAbortRef.current?.abort()
      askedSendRef.current = undefined
      invalidateDrafts()
      addMessage({ id: 'user-' + Date.now(), role: 'user', content: writtenText, timestamp: Date.now() })
      addMessage({ id: 'assistant-cancel-' + Date.now(), role: 'assistant', content: intent.message, timestamp: Date.now() })
      setCurrentSteps([])
      return
    }
    if (queryBusyRef.current) return
    queryBusyRef.current = true
    askedSendRef.current = intent.kind === 'command' && intent.action === 'send' ? askedText : undefined
    setIsAnalyzing(true)

    const currentGeneration = queryGenerationRef.current
    const abortController = new AbortController()
    queryAbortRef.current = abortController

    try {
      // Flush any still-streaming assistant reply so its actionPayload is immediately visible
      // to multi-turn corrections and no two typewriter loops overlap.
      flushActiveStream()
      const historyBeforeTurn = messagesRef.current
      const userMsgId = 'user-' + Date.now()
      const userMsg: CopilotMessage = {
        id: userMsgId,
        role: 'user',
        content: writtenText,
        timestamp: Date.now(),
      }
      addMessage(userMsg)
      // Only a fresh transaction command immediately supersedes existing drafts;
      // a correction invalidates the prior draft only once a valid revised action is prepared.
      const steps = readCopilotSteps(askedText)
      if (intent.kind === 'command' || steps) invalidateDrafts()
      if (steps) {
        await startSteps(steps, abortController.signal, historyBeforeTurn)
        setCurrentSteps([])
        return
      }
      if (intent.kind === 'app' && intent.command.kind !== 'balance') {
        await handleLLMIntent(queryText, undefined, abortController.signal, historyBeforeTurn)
        setCurrentSteps([])
        return
      }
      // A request for a portfolio report is offered with its price before the generic read-only gate.
      // A question about the portfolio ("portföyümün riski nedir?") is answered for free below.
      const isPortfolioTopic = isPortfolioAnalysisQuery(queryText) && intent.kind === 'other'
      const isPortfolioQuestion = isPortfolioTopic && Boolean(intent.question)
      // Mainnet sells no report, so the connected wallet gets the free summary; another address still needs the paid agent.
      const isFreeMainnetSummary = isMainnet && isPortfolioTopic && asksAboutOwnPortfolio(queryText)
      if (isPortfolioTopic && !isPortfolioQuestion && !isFreeMainnetSummary) {
        const reportAddress = queryText.match(/0x[a-fA-F0-9]{40}/)?.[0] || walletAddress || ''
        await offerPaidReport({ kind: 'portfolio', address: reportAddress }, queryText)
        setCurrentSteps([])
        return
      }
      if (intent.kind === 'ambiguous' || (intent.kind === 'read-only' && !intent.question && !isTopicPrompt(queryText) && !isPureEducationalQuery(queryText))) {
        addMessage({
          id: 'assistant-' + Date.now(), role: 'assistant', content: intent.message, timestamp: Date.now(),
          // The reply only asks what was meant, so the open card stays editable.
          ...(intent.kind === 'ambiguous' && currentDraftRef.current ? { preservesActiveDraft: true } : {}),
        })
        setCurrentSteps([])
        return
      }

      // Fetch live on-chain portfolio snapshot scoped to the active networkMode
      const portfolioSnapshot = await readPortfolio()
      if (currentGeneration !== queryGenerationRef.current) return

      // 0. PRIORITY ACTION & STRATEGY ROUTING
      // If the query is an action, swap, bridge, deposit, faucet,
      // or multi-turn correction, directly dispatch to the LLM / Local NLP Engine.
      // Free questions go to the assistant, never through the keyword routes below, some of which buy a report.
      const isOpenQuestion = intent.kind === 'read-only' && intent.question
      const isTransaction = intent.kind === 'command' || intent.kind === 'correction'
      const isKnownTopic = isTopicPrompt(queryText) || isPureEducationalQuery(queryText)
      if (intent.kind === 'app' || isPortfolioQuestion || isFreeMainnetSummary || isActionOrStrategyIntent(queryText) || ((isOpenQuestion || isTransaction) && !isKnownTopic)) {
        await handleLLMIntent(queryText, portfolioSnapshot, abortController.signal, historyBeforeTurn)
        setCurrentSteps([])
        return
      }

    const q = queryText.toLowerCase()
    const answerTopic = (topic: CopilotTopicId) => addMessage({
      id: 'assistant-' + Date.now(),
      role: 'assistant',
      content: topicAnswer(topic, networkMode, replyLanguageRef.current),
      timestamp: Date.now(),
    })

    // ─────────────────────────────────────────────────────────────
    // 1. GETTING STARTED HANDLERS
    // ─────────────────────────────────────────────────────────────

    if (
      q.includes('what makes it unique on arc l1') ||
      q.includes('what is arcis')
    ) {
      answerTopic('whatIsArcis')
    } else if (
      q.includes('connect my wallet and get started') ||
      q.includes('get testnet usdc') ||
      q.includes('start without paying eth gas') ||
      q.includes('connect my wallet')
    ) {
      answerTopic('gettingStarted')
    } else if (
      q.includes('bring usdc from ethereum') ||
      q.includes('bring usdc from') ||
      q.includes('bring usdc to arc') ||
      q.includes('transfer usdc from')
    ) {
      answerTopic('bringUsdc')
    } else if (
      q.includes('core defi modules') ||
      q.includes('core features i can use on arcis') ||
      q.includes('core features') ||
      q.includes('main modules')
    ) {
      answerTopic('modules')
    } else if (
      q.includes('what can i do directly through ask arco') ||
      q.includes('what can i do directly through arco') ||
      q.includes('what can ask arco do') ||
      q.includes('ask arco copilot')
    ) {
      answerTopic('askArco')
    } else if (
      q.includes('why does arc l1 use usdc') ||
      q.includes('native gas token instead of eth') ||
      q.includes('native gas token')
    ) {
      answerTopic('usdcGas')
    } else if (
      q.includes('how does <500ms finality protect') ||
      q.includes('500ms finality') ||
      q.includes('sub-second finality')
    ) {
      answerTopic('finality')
    }

    // ─────────────────────────────────────────────────────────────
    // 2. SWAPPING HANDLERS
    // ─────────────────────────────────────────────────────────────
    else if (
      q.includes('how do token swaps work') ||
      (q.includes('token swaps work') && (q.includes('arcis')))
    ) {
      answerTopic('swapHow')
    } else if (
      q.includes('trading fees and gas costs for swaps') ||
      q.includes('trading fees and gas costs') ||
      q.includes('trading fees')
    ) {
      answerTopic('swapFees')
    } else if (
      q.includes('split-routing protect large trades') ||
      q.includes('split-routing eliminate price impact') ||
      q.includes('split-routing eliminate slippage') ||
      q.includes('how does split-routing')
    ) {
      answerTopic('splitRouting')
    } else if (
      q.includes('which tokens can i swap on arc l1') ||
      q.includes('which tokens are supported') ||
      q.includes('which token pairs are supported') ||
      q.includes('token pairs are supported')
    ) {
      answerTopic('swapTokens')
    } else if (
      q.includes('customize slippage tolerance') ||
      q.includes('execute fast swaps') ||
      q.includes('how do i customize slippage') ||
      q.includes('fast swaps via ask arco')
    ) {
      answerTopic('slippage')
    } else if (
      q.includes('gasless eip-3009 swaps') ||
      q.includes('eip-3009 authorization') ||
      q.includes('0 gas in wallet')
    ) {
      answerTopic('noRelayer')
    }

    // ─────────────────────────────────────────────────────────────
    // 3. YIELD & POOLS HANDLERS
    // ─────────────────────────────────────────────────────────────
    else if (
      q.includes('earn ~8.42% apy') ||
      q.includes('earn 8.42% apy') ||
      q.includes('8.42% apy') ||
      q.includes('real-yield vault (af-usdc)') ||
      q.includes('real-yield vault')
    ) {
      answerTopic('vaultYield')
    } else if (
      q.includes('where does the protocol yield come from') ||
      q.includes('zero token inflation') ||
      q.includes('protocol yield come from')
    ) {
      answerTopic('yieldSource')
    } else if (
      q.includes('deposit usdc to start earning') ||
      q.includes('deposit usdc to start earning streaming') ||
      q.includes('how do i deposit usdc')
    ) {
      answerTopic('vaultDeposit')
    } else if (
      q.includes('lockup periods or withdrawal fees') ||
      q.includes('what is af-usdc and how do i redeem') ||
      q.includes('what is af-usdc') ||
      q.includes('af-usdc')
    ) {
      answerTopic('vaultShare')
    }
      else if (
        q.includes('yield options compare') ||
        q.includes('vaults compare') ||
        q.includes('single-sided vault vs lp pools')
      ) {
        answerTopic('yieldCompare')
      }


    // ─────────────────────────────────────────────────────────────
    // 4. AI SERVICES HANDLERS
    // ─────────────────────────────────────────────────────────────
    else if (
      q.includes('x402 nanopayments protocol work') ||
      q.includes('http 402')
    ) {
      answerTopic('paidCalls')
    } else if (
      q.includes('scan live arc dex pools') ||
      q.includes('highest arbitrage spread') ||
      q.includes('arbitrage') ||
      isArbitrageScanQuery(q)
    ) {
      await offerPaidReport({ kind: 'arbitrage' }, queryText)
    } else if (
      q.includes('micro-pricing rates for x402') ||
      q.includes('micro-pricing rates')
    ) {
      answerTopic('paidPricing')
    } else if (
      q.includes('monetize their own ai models') ||
      q.includes('monetize their own ai services') ||
      q.includes('list & monetize')
    ) {
      answerTopic('sellServices')
    }
      else if (
        q.includes('which x402 ai service')
      ) {
        answerTopic('chooseService')
      }

      // ─────────────── 4B. SEND & PAYMENTS HANDLERS ───────────────
      else if (
        q.includes('send tokens on arc l1') ||
        q.includes('how do i send tokens') ||
        (q.includes('sub-second finality') && q.includes('send'))
      ) {
        answerTopic('sendTokens')
      } else if (q.includes('transaction memos')) {
        answerTopic('memos')
      } else if (q.includes('fees does arcis charge')) {
        answerTopic('sendFees')
      } else if (q.includes('gasless sending') || q.includes('need eth to send')) {
        answerTopic('sendGas')
      } else if (
        q.includes('send usdc cross-chain') ||
        q.includes('sepolia or base via the gateway') ||
        (q.includes('cross-chain') && q.includes('gateway') && q.includes('send'))
      ) {
        answerTopic('crossChainSend')
      }


    // ─────────────────────────────────────────────────────────────
    // 5. CIRCLE GATEWAY HANDLERS
    // ─────────────────────────────────────────────────────────────
    else if (
      q.includes('what is circle gateway and unified') ||
      q.includes('circle gateway and unified cross-chain balance')
    ) {
      answerTopic('gatewayWhat')
    } else if (
      q.includes('how are cross-chain usdc inflows tracked') ||
      q.includes('inflows tracked on arc l1')
    ) {
      answerTopic('inflows')
    } else if (isGatewayFlowReportQuery(q)) {
      await offerPaidReport({ kind: 'gateway-flow', timeWindow: resolveGatewayFlowTimeWindow(q) }, queryText)
    } else if (
      q.includes('instant cross-chain transfer work') ||
      q.includes('0 bridge waiting')
    ) {
      answerTopic('gatewayInstant')
    } else if (
      q.includes('deposit funds into gateway from sepolia') ||
      q.includes('deposit funds into gateway')
    ) {
      answerTopic('gatewayDeposit')
    }
      else if (
        q.includes('unified gateway balance')
      ) {
        answerTopic('gatewayChains')
      }


    // ─────────────────────────────────────────────────────────────
    // 6. FAQ HANDLERS
    // ─────────────────────────────────────────────────────────────
    else if (
      q.includes('non-custodial and secure') ||
      q.includes('audits arcis') ||
      q.includes('secure')
    ) {
      answerTopic('security')
    } else if (
      q.includes('network details for arc') ||
      q.includes('rpc & chain id') ||
      q.includes(arcTestnet.id.toString())
    ) {
      addMessage({
        id: 'assistant-' + Date.now(),
        role: 'assistant',
        // A question that names a network is answered for that network, whatever the mode is.
        content: networkDetailsAnswer(
          q.includes('testnet') || q.includes(arcTestnet.id.toString()) ? 'testnet' : q.includes('mainnet') ? 'mainnet' : networkMode,
          replyLanguageRef.current
        ),
        timestamp: Date.now(),
      })
    } else if (
      q.includes('session budget and how does it protect') ||
      q.includes('session budget')
    ) {
      answerTopic('session')
    }
      else if (
        q.includes('privacy encryption') ||
        q.includes('aps privacy lock')
      ) {
        answerTopic('aps')
      } else if (
        q.includes('revenue share')
      ) {
        answerTopic('revenueShare')
      }


    else if (isMainnet && (q.includes('how does borrow work') || q.includes('health factor'))) {
      answerTopic('borrow')
    } else if (isMainnet && q.includes('how do earn vaults work')) {
      answerTopic('vaultYield')
    } else if (isMainnet && q.includes('ai services available on mainnet')) {
      answerTopic('paidCalls')
    }

    // ─────────────────────────────────────────────────────────────
    // FALLBACK: AI COPILOT LLM & SMART LOCAL NLP INTENT PARSER
    // ─────────────────────────────────────────────────────────────
    else {
      await handleLLMIntent(queryText, portfolioSnapshot, abortController.signal, historyBeforeTurn)
    }

    setCurrentSteps([])
  } catch (err) {
    console.error('[useArcCopilot] executeQuery error:', err)
  } finally {
    queryBusyRef.current = false
    setIsAnalyzing(false)
  }
}

  const clearChat = () => {
    invalidateDrafts()
    queryGenerationRef.current += 1
    queryAbortRef.current?.abort()
    queryAbortRef.current = null
    queryBusyRef.current = false
    setIsAnalyzing(false)
    pendingActionRef.current = null
    const initial = [createArcisWelcomeMessage(networkMode)]
    messagesRef.current = initial
    setMessages(initial)
  }

  return {
    isOpen,
    toggleOpen,
    setIsOpen,
    isAnalyzing,
    canPayForCalls,
    messages,
    currentSteps,
    sessionConfig,
    executeInlineAction,
    activateSession,
    revokeSession,
    toggleAutoExecute,
    executeQuery,
    clearChat,
  }
}
