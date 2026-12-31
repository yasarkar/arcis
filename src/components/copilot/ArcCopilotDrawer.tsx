// src/components/copilot/ArcCopilotDrawer.tsx
// Floating Resizable AI Copilot Mini-Window for Arcis (Anchored Above Floating Widget)
import React, { useState, useRef, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { useClearOnWalletDisconnect } from '../../hooks/useClearOnWalletDisconnect'
import {
  X,
  Bot,
  Send,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Activity,
  RotateCcw,
  MoveDiagonal2,
  Check,
  Copy,
  Pencil,
  Volume2,
  VolumeX,
  Settings,
  SlidersHorizontal,
} from 'lucide-react'
import { EXPLORE_TOPIC_CATEGORIES, exploreTopicQuestions } from '../../hooks/useArcCopilot'
import type { CopilotMessage, CopilotStepLog, CopilotActionPayload } from '../../types/marketplace'
import type { SessionKeyConfig, SessionActionType } from '../../types/sessionKey'
import {
  getSessionTimeRemaining,
  fetchEnclaveUsdcBalance,
  getSessionKeyConfig,
  COPILOT_SESSION_UPDATED_EVENT,
  SESSION_KEY_UPDATED_EVENT,
} from '../../services/sessionKeyService'
import { getEphemeralSessionAccount } from '../../services/sessionEnclaveService'
import { playSound, soundService } from '../../services/soundService'
import { sanitizeCopilotHtml, stripCopilotHtml } from '../../utils/sanitizeCopilotHtml'
import { classifyCopilotIntent } from '../../utils/copilotIntent'
import CopilotMessageContent from './CopilotMessageContent'
import SessionKeyModal from './SessionKeyModal'
import CopilotSettingsModal from './CopilotSettingsModal'
import InlineActionCard from './InlineActionCard'
import { CopilotSlashMenu } from './CopilotSlashMenu'
import { getCopilotSlashCommands, resolveSlashCommand, type SlashCommandItem } from '../../config/copilotSlashCommands'
import { walletSettingsService, WALLET_SETTINGS_CHANGED_EVENT } from '../../services/walletSettingsService'
import type { SlippagePreset } from '../../types/walletSettings'
import type { SpeedTier } from '../../config/feeTiers'
import { logger } from '../../utils/logger'

/** Scoped logger: swallowed UI-state failures must still be visible in diagnostics. */
const log = logger.createScope('ArcCopilotDrawer')

interface ArcCopilotDrawerProps {
  isOpen: boolean
  onClose: () => void
  messages: CopilotMessage[]
  currentSteps: CopilotStepLog[]
  isAnalyzing: boolean
  sessionConfig: SessionKeyConfig
  walletAddress?: string
  provider?: any
  ucwHandlers?: any
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  onSendMessage: (query: string) => Promise<void>
  onClearChat: () => void
  onActivateSession: (params: {
    /** Explicit user consent for this session. */
    userApproved: boolean
    maxSpendUsdc?: number
    durationHours?: number
    maxPerTxUsdc?: number
    autoExecute?: boolean
    allowedActions?: SessionActionType[]
    walletAddress?: string
  }) => Promise<SessionKeyConfig>
  onRevokeSession: () => void
  onToggleAutoExecute: (enabled: boolean) => void
  onExecuteInline: (messageId: string, actionPayload: CopilotActionPayload) => Promise<void>
  /** Whether this session can actually be charged for a paid call (address + a signing payer). */
  canPayForCalls?: boolean
  networkMode?: 'testnet' | 'mainnet'
  onSwitchNetwork?: (mode: 'testnet' | 'mainnet') => void
  onNavigateToTab?: (tab: string, options?: import('../../types/marketplace').TabNavigationOptions) => void
  surface?: 'light' | 'dark'
}

const DEFAULT_WIDTH = 880
const DEFAULT_HEIGHT = 800
const MIN_WIDTH = 480
const MIN_HEIGHT = 720
const MAX_WIDTH = 1100
const MAX_HEIGHT = 920

export default function ArcCopilotDrawer({
  isOpen,
  onClose,
  messages,
  currentSteps,
  isAnalyzing,
  sessionConfig,
  walletAddress,
  provider,
  ucwHandlers,
  authSource,
  onSendMessage,
  onClearChat,
  onActivateSession,
  onRevokeSession,
  onToggleAutoExecute,
  onExecuteInline,
  canPayForCalls,
  networkMode = 'testnet',
  onSwitchNetwork,
  onNavigateToTab,
  surface = 'light',
}: ArcCopilotDrawerProps) {
  const isMainnet = networkMode === 'mainnet'
  const [inputText, setInputText] = useState<string>('')
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null)
  const [expandedStepsMap, setExpandedStepsMap] = useState<Record<string, boolean>>({})
  const [isSessionKeyModalOpen, setIsSessionKeyModalOpen] = useState<boolean>(false)
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState<boolean>(false)
  const [copilotSlippage, setCopilotSlippage] = useState<number>(() =>
    walletSettingsService.getCopilotSlippage(walletAddress)
  )
  const [copilotSlippageType, setCopilotSlippageType] = useState<SlippagePreset>(() => {
    const s = walletSettingsService.getWalletSettings(walletAddress)
    return s.copilotSlippageType || '1.0'
  })
  const [copilotCustomSlippage, setCopilotCustomSlippage] = useState<string>(() => {
    const s = walletSettingsService.getWalletSettings(walletAddress)
    return s.copilotCustomSlippage || ''
  })
  const [copilotSpeedTier, setCopilotSpeedTier] = useState<SpeedTier>(() =>
    walletSettingsService.getCopilotSpeedTier(walletAddress)
  )

  // Listen for wallet settings changes across windows/tabs/modals
  useEffect(() => {
    const handleSettingsChanged = () => {
      const s = walletSettingsService.getWalletSettings(walletAddress)
      setCopilotSlippage(s.copilotSlippage ?? 1.0)
      setCopilotSlippageType(s.copilotSlippageType || '1.0')
      setCopilotCustomSlippage(s.copilotCustomSlippage || '')
      setCopilotSpeedTier(s.copilotSpeedTier || 'fast')
    }
    window.addEventListener(WALLET_SETTINGS_CHANGED_EVENT, handleSettingsChanged)
    return () => window.removeEventListener(WALLET_SETTINGS_CHANGED_EVENT, handleSettingsChanged)
  }, [walletAddress])

  // Synchronize Enclave Vault balance for 100% parity with SessionKeyModal
  const [enclaveBalance, setEnclaveBalance] = useState<number>(0)

  useEffect(() => {
    let cancelled = false
    const updateEnclaveBal = () => {
      const fresh = getSessionKeyConfig(walletAddress, 'copilot')
      const targetPub =
        fresh.sessionPublicKey ||
        sessionConfig.sessionPublicKey ||
        getEphemeralSessionAccount(walletAddress, 'copilot')?.address
      if (targetPub) {
        fetchEnclaveUsdcBalance(targetPub)
          .then((bal) => {
            if (!cancelled) setEnclaveBalance(bal)
          })
          .catch((err) => {
            console.debug('[ArcCopilotDrawer] Failed to fetch enclave USDC balance:', err)
          })
      } else {
        if (!cancelled) setEnclaveBalance(0)
      }
    }

    updateEnclaveBal()

    if (typeof window !== 'undefined') {
      const handleEvent = (e: any) => {
        if (e?.detail && e.detail.scope && e.detail.scope !== 'copilot') return
        updateEnclaveBal()
      }
      window.addEventListener(COPILOT_SESSION_UPDATED_EVENT, updateEnclaveBal)
      window.addEventListener(SESSION_KEY_UPDATED_EVENT, handleEvent)
      return () => {
        cancelled = true
        window.removeEventListener(COPILOT_SESSION_UPDATED_EVENT, updateEnclaveBal)
        window.removeEventListener(SESSION_KEY_UPDATED_EVENT, handleEvent)
      }
    }
  }, [walletAddress, sessionConfig.sessionPublicKey, sessionConfig.isActive])

  const maxSpend = Number(sessionConfig.maxSpendUsdc) || 0
  const spent = Number(sessionConfig.spentUsdc) || 0
  const reserved = Number(sessionConfig.reservedUsdc) || 0
  const remainingBudget = Math.max(0, maxSpend - spent - reserved)
  const isSessionActive = Boolean(sessionConfig.isActive && Date.now() <= sessionConfig.expiresAt)
  const displayRemaining = isSessionActive
    ? enclaveBalance > 0
      ? enclaveBalance
      : remainingBudget
    : 0

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Systematic input clearing on wallet disconnect
  useClearOnWalletDisconnect(() => {
    setInputText('')
    setEditingText('')
    setEditingMsgId(null)
  })

  // Slash Commands State
  const [slashSelectedIdx, setSlashSelectedIdx] = useState<number>(0)
  const isSlashMode = inputText.startsWith('/')
  const slashQuery = isSlashMode ? inputText.slice(1).toLowerCase().trim() : ''
  const activeSlashCommands = getCopilotSlashCommands(networkMode)
  const filteredSlashCommands = isSlashMode
    ? activeSlashCommands.filter((c) =>
        c.command.slice(1).toLowerCase().startsWith(slashQuery)
      )
    : []
  const isSlashMenuOpen = isSlashMode && filteredSlashCommands.length > 0

  useEffect(() => {
    setSlashSelectedIdx(0)
  }, [slashQuery])

  // Sound FX State
  const [isSoundEnabled, setIsSoundEnabled] = useState<boolean>(() => soundService.isEnabled())
  const handleToggleSound = () => {
    const next = soundService.toggle()
    setIsSoundEnabled(next)
  }

  // Dynamic Spin & Reset State for Rotate-CCW
  const [isResetting, setIsResetting] = useState<boolean>(false)

  const handleResetChat = useCallback(() => {
    if (isResetting) return
    setIsResetting(true)
    playSound('pop')
    setSelectedTopicId(null)
    onClearChat()
    setTimeout(() => {
      setIsResetting(false)
    }, 650)
  }, [isResetting, onClearChat])

  /** The one way text leaves this drawer, so a slash command means the same from the menu and the Send button. */
  const submitText = async (text: string) => {
    const slash = resolveSlashCommand(text, networkMode)
    if (slash && 'directActionKey' in slash) {
      if (slash.directActionKey === 'clear') handleResetChat()
      else setIsSessionKeyModalOpen(true)
      return
    }
    // A command that only needs an explanation goes through as typed; the chat answers it.
    await onSendMessage(slash && 'prompt' in slash ? slash.prompt : text)
  }

  const handleSelectSlashCommand = async (cmd: SlashCommandItem) => {
    playSound('pop')
    const expectsParameters = cmd.syntax.includes('[')
    if (expectsParameters && !inputText.trim().includes(' ')) {
      setInputText(cmd.command + ' ')
      inputRef.current?.focus()
      return
    }

    setInputText('')
    await submitText(cmd.command)
  }

  // Message Copy and Inline Edit State
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState<string>('')

  const handleCopyMessage = async (msgId: string, text: string) => {
    try {
      playSound('pop')
      const cleanText = stripCopilotHtml(text)
      await navigator.clipboard.writeText(cleanText)
      setCopiedMsgId(msgId)
      setTimeout(() => setCopiedMsgId(null), 1800)
    } catch (err) {
      console.error('Failed to copy message:', err)
    }
  }

  const handleStartEdit = (msgId: string, content: string) => {
    const cleanText = stripCopilotHtml(content)
    setEditingMsgId(msgId)
    setEditingText(cleanText)
  }

  const handleCancelEdit = () => {
    setEditingMsgId(null)
    setEditingText('')
  }

  const handleSubmitEdit = async () => {
    if (!editingText.trim() || isAnalyzing) return
    const textToSend = editingText.trim()
    setEditingMsgId(null)
    setEditingText('')
    await submitText(textToSend)
  }


  // Resizable window state (width and height)
  const [windowSize, setWindowSize] = useState<{ width: number; height: number }>(() => {
    try {
      const saved = localStorage.getItem('arcis_window_size_v3')
      if (saved) {
        const parsed = JSON.parse(saved)
        return {
          width: Math.max(MIN_WIDTH, Math.min(window.innerWidth - 48, parsed.width || DEFAULT_WIDTH)),
          height: Math.max(MIN_HEIGHT, Math.min(window.innerHeight - 120, parsed.height || DEFAULT_HEIGHT)),
        }
      }
    } catch (e) {
      console.error(e)
    }
    const safeWidth =
      typeof window !== 'undefined' && window.innerWidth
        ? Math.max(MIN_WIDTH, Math.min(window.innerWidth - 48, DEFAULT_WIDTH))
        : DEFAULT_WIDTH
    const safeHeight =
      typeof window !== 'undefined' && window.innerHeight
        ? Math.max(MIN_HEIGHT, Math.min(window.innerHeight - 120, DEFAULT_HEIGHT))
        : DEFAULT_HEIGHT
    return { width: safeWidth, height: safeHeight }
  })

  // Dragging state for top-left corner
  const [isDragging, setIsDragging] = useState<boolean>(false)
  const dragStartRef = useRef<{ startX: number; startY: number; startW: number; startH: number }>({
    startX: 0,
    startY: 0,
    startW: DEFAULT_WIDTH,
    startH: DEFAULT_HEIGHT,
  })

  // Handle top-left resize drag with pointer events
  const handlePointerDownResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(true)
    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startW: windowSize.width,
      startH: windowSize.height,
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Fallback if setPointerCapture is unsupported in environment
    }
  }

  const handlePointerMove = useCallback(
    (e: PointerEvent) => {
      if (!isDragging) return
      const deltaX = dragStartRef.current.startX - e.clientX // moving left increases width
      const deltaY = dragStartRef.current.startY - e.clientY // moving up increases height

      const maxW = Math.min(MAX_WIDTH, window.innerWidth - 48)
      const maxH = Math.min(MAX_HEIGHT, window.innerHeight - 120)

      const newWidth = Math.max(MIN_WIDTH, Math.min(maxW, dragStartRef.current.startW + deltaX))
      const newHeight = Math.max(MIN_HEIGHT, Math.min(maxH, dragStartRef.current.startH + deltaY))

      setWindowSize({ width: newWidth, height: newHeight })
    },
    [isDragging]
  )

  const handlePointerUp = useCallback(() => {
    if (isDragging) {
      setIsDragging(false)
      try {
        localStorage.setItem('arcis_window_size_v3', JSON.stringify(windowSize))
      } catch (err) {
        // Cosmetic write: the drawer keeps its current size and only loses the remembered one, so the
        // failure is logged at warn level with that consequence instead of being swallowed.
        log.warn('Copilot drawer size could not be saved; next open falls back to the default size:', err)
      }
    }
  }, [isDragging, windowSize])

  useEffect(() => {
    if (isDragging) {
      window.addEventListener('pointermove', handlePointerMove)
      window.addEventListener('pointerup', handlePointerUp)
      window.addEventListener('pointercancel', handlePointerUp)
    } else {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerUp)
    }
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerUp)
    }
  }, [isDragging, handlePointerMove, handlePointerUp])

  // Global Escape key listener to close copilot drawer
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isSessionKeyModalOpen || isSettingsModalOpen) return
        if (editingMsgId) {
          handleCancelEdit()
          return
        }
        if (isSlashMenuOpen) {
          return
        }
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, isSessionKeyModalOpen, isSettingsModalOpen, editingMsgId, isSlashMenuOpen, onClose])

  // Auto-scroll to bottom on new message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, currentSteps, isAnalyzing])

  if (!isOpen) return null

  const canSendInput = Boolean(inputText.trim()) && (!isAnalyzing || classifyCopilotIntent(inputText).kind === 'cancel')
  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    if (!canSendInput) return
    playSound('send')
    const text = inputText
    setInputText('')
    await submitText(text)
  }

  const handleQuickPromptClick = async (promptText: string) => {
    if (isAnalyzing) return
    playSound('send')
    await onSendMessage(promptText)
  }

  const toggleSteps = (msgId: string) => {
    setExpandedStepsMap((prev) => ({
      ...prev,
      [msgId]: !prev[msgId],
    }))
  }

  const headerIconBtnCls = 'px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 border bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] v2-focus-ring'

  return createPortal(
    <div
      data-arcis-surface="light"
      role="dialog"
      aria-label="Arco AI Copilot"
      aria-modal="false"
      tabIndex={-1}
      className="fixed select-text flex flex-col rounded-3xl overflow-hidden border transition-shadow border-[var(--v2-border)] selection:bg-[#0B53BF]/15 selection:text-[var(--v2-ink)]"
      style={{
        position: 'fixed',
        bottom: '84px',
        right: '24px',
        width: `${windowSize.width}px`,
        height: `${windowSize.height}px`,
        maxHeight: 'calc(100vh - 100px)',
        // `body` is zoomed to 0.90 but `vw` is not, so the viewport is 100vw / 0.9 wide in here: 24px margin per side.
        maxWidth: 'calc(100vw / 0.9 - 48px)',
        background: 'linear-gradient(180deg, rgba(255, 255, 255, 0.95) 0%, rgba(244, 249, 255, 0.97) 100%)',
        backdropFilter: 'blur(26px) saturate(1.4)',
        WebkitBackdropFilter: 'blur(26px) saturate(1.4)',
        boxShadow: '0 28px 64px -18px rgba(11, 26, 51, 0.22), 0 12px 32px -16px rgba(11, 83, 191, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.92)',
        fontFamily: 'var(--v2-font-sans)',
        zIndex: 9990,
      }}
    >
      {/* ── TOP-LEFT RESIZE HANDLE ── */}
      <div
        onPointerDown={handlePointerDownResize}
        aria-label="Resize copilot window"
        role="separator"
        aria-orientation="vertical"
        className="absolute top-0 left-0 w-8 h-8 z-40 flex max-sm:hidden items-center justify-center cursor-nwse-resize transition-colors group select-none touch-none text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)]"
      >
        <div className="p-1 rounded-br-lg border-r border-b select-none bg-[var(--v2-surface-subtle)] group-hover:bg-[var(--v2-accent-soft)] border-[var(--v2-border)] group-hover:border-[var(--v2-accent)]/30">
          <MoveDiagonal2 className="w-3 h-3 rotate-90 transform" />
        </div>
      </div>

      {/* ── HEADER ── */}
      <div className="flex items-center justify-between gap-2 px-5 max-sm:px-3 py-3.5 border-b border-[var(--v2-border)] bg-[var(--v2-surface-solid)]">
        <div className="flex items-center gap-3 max-sm:gap-2 pl-4 max-sm:pl-0 min-w-0">
          <div className="relative shrink-0 max-[359px]:hidden">
            <div
              className="w-9 h-9 rounded-full flex items-center justify-center"
              style={{
                background: 'linear-gradient(145deg, #084196 0%, #0B53BF 52%, #2775CA 100%)',
                boxShadow: '0 6px 16px -6px rgba(11, 83, 191, 0.55), inset 0 1px 1px rgba(186, 230, 253, 0.65)',
              }}
            >
              <Bot className="w-[18px] h-[18px] text-white" />
            </div>
          </div>

          <div className="min-w-0">
            <h3 className="whitespace-nowrap text-[14px] font-semibold text-[var(--v2-ink)] tracking-[-0.015em]">
              Ask Arco
            </h3>
            <p className="text-[11px] font-mono flex max-sm:hidden items-center gap-1.5 text-[var(--v2-ink-muted)]">
              <span>{isMainnet ? 'DeFi strategist · You sign every transaction' : 'Arcis autonomous intelligence'}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 max-sm:gap-1 shrink-0">
          {/* Ask Arco Execution Settings (Slippage & Gas Fee) */}
          <button
            type="button"
            onClick={() => setIsSettingsModalOpen(true)}
            aria-label="Ask Arco transaction settings"
            className={headerIconBtnCls}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>

          {/* Session Settings */}
          <button
            onClick={() => setIsSessionKeyModalOpen(true)}
            aria-label="Session settings"
            className={headerIconBtnCls}
          >
            <Settings className="w-4 h-4" />
          </button>

          {/* Sound FX Mute/Unmute Toggle */}
          <button
            onClick={handleToggleSound}
            aria-label={isSoundEnabled ? 'Disable sound effects' : 'Enable sound effects'}
            className={`px-2 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 border v2-focus-ring ${
              isSoundEnabled
                ? 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] border-[var(--v2-accent)]/25'
                : 'bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] border-[var(--v2-border)]'
            }`}
          >
            {isSoundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          {/* Dynamic RotateCcw Reset / Clear Chat Button */}
          <button
            type="button"
            onClick={handleResetChat}
            disabled={isResetting}
            aria-label={isResetting ? 'Resetting chat...' : 'Clear chat history'}
            className={`px-2 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 border group relative v2-focus-ring ${
              isResetting
                ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/40 text-[var(--v2-accent)] ring-2 ring-[var(--v2-accent)]/20'
                : 'bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)]'
            }`}
          >
            {isResetting && (
              <span className="absolute inset-0 rounded-xl animate-pulse pointer-events-none bg-[var(--v2-accent)]/10" />
            )}
            <RotateCcw
              className={`w-4 h-4 relative z-10 transition-transform duration-300 ${
                isResetting ? 'animate-spin-ccw text-[var(--v2-accent)]' : 'group-hover:-rotate-45'
              }`}
            />
          </button>

          {/* Close copilot */}
          <button
            onClick={onClose}
            aria-label="Close copilot"
            className={headerIconBtnCls}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* ── SESSION BUDGET BAR (Only shown in Testnet when an active session is configured) ── */}
      {!isMainnet && sessionConfig.isActive && Date.now() <= sessionConfig.expiresAt && (
        <div className="px-5 py-2 border-b flex items-center justify-between text-xs bg-[var(--v2-surface-subtle)] border-[var(--v2-border)]">
          <div className="flex items-center gap-2 text-[var(--v2-ink-muted)]">
            <div className="w-1.5 h-1.5 rounded-full animate-pulse bg-[var(--v2-mainnet)]" />
            <span className="font-medium flex items-center gap-1.5">
              <span>Session Budget:</span>
            </span>
            <span className="font-mono font-bold tabular-nums v2-tabular text-[var(--v2-accent)]">
              {displayRemaining.toFixed(2)} USDC
            </span>
            <span className="text-[12px] font-mono hidden sm:inline v2-tabular text-[var(--v2-ink-muted)]">
              ({getSessionTimeRemaining(sessionConfig.expiresAt).formatted})
            </span>
          </div>
        </div>
      )}

      {/* ── CHAT MESSAGES STREAM ── */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 font-sans text-xs select-text selection:bg-[#0B53BF]/15 selection:text-[var(--v2-ink)]">
        {/* Message List */}
        {messages.map((msg, index) => (
          <div key={msg.id} className="space-y-1.5 select-text">
            <div
              className={`flex items-start gap-2.5 ${msg.role === 'user' ? 'justify-end' : 'justify-start'} ${index === 0 ? 'mt-1' : ''}`}
            >
              {/* Assistant Avatar on left */}
              {msg.role === 'assistant' && (
                <div className="w-7 h-7 rounded-full flex-shrink-0 flex items-center justify-center mt-1 select-none bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/20 text-[var(--v2-accent)]">
                  <Bot className="w-4 h-4 text-[var(--v2-accent)]" />
                </div>
              )}

              {/* Message Bubble & Controls */}
              {msg.role === 'user' ? (
                editingMsgId === msg.id ? (
                  <div className="w-full max-w-[85%] p-3 rounded-2xl border space-y-2 animate-fade-in bg-[var(--v2-surface-solid)] border-[var(--v2-accent)]/35 shadow-[0_14px_34px_-18px_rgba(11,83,191,0.22)]">
                    <textarea
                      value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault()
                          handleSubmitEdit()
                        } else if (e.key === 'Escape') {
                          handleCancelEdit()
                        }
                      }}
                      autoFocus
                      rows={Math.min(5, Math.max(2, editingText.split('\n').length))}
                      className="w-full p-2.5 rounded-xl border font-sans resize-none focus:outline-none bg-[var(--v2-surface-solid)] border-[var(--v2-control-border)] text-base sm:text-[13px] text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15"
                      placeholder="Edit your message..."
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={handleCancelEdit}
                        className="px-3 py-1 rounded-full bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] border border-[var(--v2-border)] text-xs font-semibold transition-colors cursor-pointer v2-focus-ring"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSubmitEdit}
                        disabled={!editingText.trim() || isAnalyzing}
                        className="meridian-cta-btn px-3.5 py-1 rounded-full bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] disabled:opacity-50 text-white text-xs font-semibold transition-[transform,background-color] cursor-pointer flex items-center gap-1 active:scale-95 v2-focus-ring"
                      >
                        <span>Send</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-end max-w-[85%] space-y-1 group">
                    <div
                      className="rounded-2xl p-3.5 leading-relaxed text-white rounded-br-none select-text cursor-text shadow-[0_10px_24px_-12px_rgba(11,83,191,0.45)]"
                      style={{ background: 'linear-gradient(135deg, #084196 0%, #0B53BF 100%)' }}
                    >
                      <div
                        className="whitespace-pre-wrap leading-relaxed text-[12.5px] select-text cursor-text selection:bg-white/25 selection:text-white"
                        dangerouslySetInnerHTML={{ __html: sanitizeCopilotHtml(msg.content) }}
                      />
                    </div>

                    {/* Action buttons (Copy & Edit) right underneath user bubble, aligned to the right on hover */}
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-200 pr-1 select-none">
                      {/* 1. Copy icon */}
                      <button
                        type="button"
                        onClick={() => handleCopyMessage(msg.id, msg.content)}
                        aria-label={copiedMsgId === msg.id ? 'Message copied to clipboard' : 'Copy message'}
                        className="p-1 rounded-md text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer v2-focus-ring"
                      >
                        {copiedMsgId === msg.id ? (
                          <Check className="w-3.5 h-3.5 text-[var(--v2-mainnet-text)]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {/* 2. Edit icon (Pencil) */}
                      <button
                        type="button"
                        onClick={() => handleStartEdit(msg.id, msg.content)}
                        aria-label="Edit message"
                        className="p-1 rounded-md text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer v2-focus-ring"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )
              ) : (
                /* Assistant Bubble */
                (() => {
                  const isDynamicWidthAction =
                    (msg.receipt?.actionType === 'claim' ||
                      msg.receipt?.actionType === 'withdraw' ||
                      (Array.isArray(msg.receipt?.claimedPools) && msg.receipt.claimedPools.length > 0)) ||
                    (!msg.receipt &&
                      ((msg.actionPayload?.type === 'interactive_lp_deposit' &&
                        msg.actionPayload.data?.lpMode !== 'zap') ||
                        msg.actionPayload?.type === 'interactive_lp_remove' ||
                        (msg.actionPayload?.type === 'interactive_claim_fees' &&
                          Array.isArray(msg.actionPayload.data?.claimPools) &&
                          msg.actionPayload.data.claimPools.length > 0)))

                  return (
                    <div
                      className={`min-w-0 rounded-2xl leading-relaxed ${
                        isDynamicWidthAction
                          ? 'w-min min-w-[min(100%,425px)] max-w-[min(660px,calc(100%-2.5rem))]'
                          : msg.receipt || msg.actionPayload
                            ? 'max-w-[425px]'
                            : 'max-w-[60%]'
                      } select-text cursor-text rounded-tl-none border meridian-glass-quiet text-[var(--v2-ink)] border-[var(--v2-border)] ${msg.receipt ? 'p-2 sm:p-2.5' : 'p-3.5'}`}
                    >
                  {/* Fişlerin üstündeki hazırlık mesajı işlem sonuçlandığında (başarılı/başarısız fiş durumunda) gösterilmez */}
                  {!msg.receipt && (
                    <div className="relative">
                      <CopilotMessageContent
                        content={msg.content}
                        surface={surface}
                        className="whitespace-pre-wrap leading-relaxed text-[12.5px] select-text cursor-text selection:bg-[#0B53BF]/15 selection:text-[var(--v2-ink)]"
                      />
                      {msg.isStreaming && (
                        <span className="inline-block w-2 h-3.5 ml-1 animate-pulse align-middle rounded-sm bg-[var(--v2-accent)]" />
                      )}
                    </div>
                  )}

                  {/* Step Logs Accordion */}
                  {msg.steps && msg.steps.length > 0 && (
                    <div className="mt-3 pt-2.5 border-t select-text border-[var(--v2-border)]">
                      <button
                        onClick={() => toggleSteps(msg.id)}
                        aria-expanded={expandedStepsMap[msg.id] ?? false}
                        aria-label={`Toggle execution steps (${msg.steps.length} steps)`}
                        className="flex items-center justify-between w-full text-[11px] font-semibold cursor-pointer text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] rounded-md v2-focus-ring"
                      >
                        <span className="flex items-center gap-1.5">
                          <Activity className="w-3.5 h-3.5" />
                          <span>AI Services ({msg.steps.length} steps)</span>
                        </span>
                        {expandedStepsMap[msg.id] ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {expandedStepsMap[msg.id] && (
                        <div className="space-y-1.5 mt-2 pt-1 select-text">
                          {msg.steps.map((step) => (
                            <div
                              key={step.stepNumber}
                              className="p-2 rounded-lg border text-[10px] space-y-0.5 select-text cursor-text bg-[var(--v2-surface-solid)] border-[var(--v2-border)]"
                            >
                              <div className="flex items-center justify-between font-mono select-text">
                                <span className="font-semibold select-text text-[var(--v2-ink)]">{step.serviceName}</span>
                                <span className="select-text tabular-nums v2-tabular text-[var(--v2-mainnet-text)]">${step.costUsdc} USDC • {step.durationMs}ms</span>
                              </div>
                              {step.resultSummary && (
                                <p className="select-text text-[var(--v2-ink-muted)]">{step.resultSummary}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Protocol fee tag */}
                  {msg.totalCostUsdc && (
                    <div className="mt-2 text-[10px] font-mono flex items-center justify-between select-text cursor-text text-[var(--v2-mainnet-text)]">
                      <span className="select-text">⚡ Nanopayment Fee:</span>
                      <span className="select-text tabular-nums v2-tabular">${msg.totalCostUsdc.toFixed(4)} USDC</span>
                    </div>
                  )}

                  {/* Interactive Inline Action Cards & Live Receipts */}
                  {(msg.actionPayload || msg.receipt || msg.isExecutingInline) && (
                    <InlineActionCard
                      message={msg}
                      walletAddress={walletAddress}
                      networkMode={networkMode}
                      authSource={authSource}
                      surface={surface}
                      onExecuteInline={onExecuteInline}
                      onNavigateToTab={onNavigateToTab}
                      onSwitchNetwork={onSwitchNetwork}
                      onOpenSessionSettings={() => setIsSessionKeyModalOpen(true)}
                      onOpenExecutionSettings={() => setIsSettingsModalOpen(true)}
                      onCloseDrawer={onClose}
                      onSendMessage={onSendMessage}
                    />
                  )}
                    </div>
                  )
                })()
              )}
            </div>

            {/* Explore Topics Chips placed directly below the welcome bubble */}
            {index === 0 && msg.role === 'assistant' && (
              <div className="pl-9.5 space-y-3 select-text w-full max-w-[96%]">
                <div className="text-xs font-medium text-[var(--v2-ink-muted)] select-text ml-1 mt-3">
                  <span>Explore topics</span>
                </div>

                {/* Topic Pills */}
                <div className="flex flex-wrap gap-1.5">
                  {EXPLORE_TOPIC_CATEGORIES.map((topic) => {
                    const isSelected = topic.id === selectedTopicId
                    return (
                      <button
                        key={topic.id}
                        onClick={() =>
                          setSelectedTopicId((prev) => (prev === topic.id ? null : topic.id))
                        }
                        className={`px-3 py-1 rounded-full text-[11px] font-medium cursor-pointer active:scale-95 border flex items-center gap-1 transition-[background-color,border-color,color,box-shadow] duration-150 v2-focus-ring ${
                          isSelected
                            ? 'bg-[var(--v2-accent)] text-white font-semibold border-[var(--v2-accent)] shadow-[0_6px_16px_-6px_rgba(11,83,191,0.45)]'
                            : 'bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] hover:bg-[var(--v2-accent-soft)]/50'
                        }`}
                      >
                        {topic.icon && <span className="select-none text-xs">{topic.icon}</span>}
                        <span>{topic.label}</span>
                      </button>
                    )
                  })}
                </div>

                {/* 5 Questions for the Selected Topic (only shown when a topic is selected) */}
                {selectedTopicId && (
                  <div className="space-y-1.5 pt-1 animate-fade-in">
                    {exploreTopicQuestions(selectedTopicId, canPayForCalls ?? Boolean(walletAddress), networkMode).map(
                      (q) => (
                        <button
                          key={q.id}
                          onClick={() => handleQuickPromptClick(q.prompt)}
                          disabled={isAnalyzing}
                          className="w-full text-left px-4 py-2.5 rounded-2xl border text-xs font-normal flex items-center justify-between group cursor-pointer active:scale-[0.99] disabled:opacity-50 bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)]/70 border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink)] transition-[background-color,border-color,color] duration-150 v2-focus-ring"
                        >
                          <span className="truncate pr-2">{q.title}</span>
                          <span className="text-xs transition-colors text-[var(--v2-ink-muted)] group-hover:text-[var(--v2-accent)]">
                            ›
                          </span>
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}

        {/* Loading / Typing Indicator with Robot Avatar */}
        {isAnalyzing && (
          <div className="flex items-start gap-2.5 justify-start animate-fade-in">
            {/* Assistant Avatar with glowing pulse */}
            <div className="w-7 h-7 rounded-full flex-shrink-0 flex items-center justify-center mt-1 relative bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/25">
              <Bot className="w-4 h-4 animate-pulse text-[var(--v2-accent)]" />
              <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full meridian-live-ping bg-[#0EA5E9]" />
            </div>

            {/* Speech Bubble with 4 Bouncing Wave Dots & Progress */}
            <div className="rounded-2xl p-3.5 border rounded-tl-none max-w-[85%] space-y-2 bg-[var(--v2-surface-solid)] text-[var(--v2-ink)] border-[var(--v2-accent)]/20 shadow-[0_12px_28px_-18px_rgba(11,83,191,0.22)]">
              <div className="flex items-center gap-2.5">
                <div className="flex items-center gap-1.5 py-1 px-2 rounded-full border bg-[var(--v2-surface-subtle)] border-[var(--v2-border)]">
                  <span className="w-2 h-2 rounded-full typing-dot-1 bg-[var(--v2-accent)]" />
                  <span className="w-2 h-2 rounded-full typing-dot-2 bg-[var(--v2-accent-mid)]" />
                  <span className="w-2 h-2 rounded-full typing-dot-3 bg-[#0EA5E9]" />
                  <span className="w-2 h-2 rounded-full typing-dot-4 bg-[var(--v2-accent)]" />
                </div>
                <span className="text-xs font-semibold text-[var(--v2-ink)]">
                  Arcis is preparing the answer...
                </span>
              </div>

              {/* Realtime step progress logs */}
              {currentSteps.length > 0 && (
                <div className="pt-2 border-t space-y-1.5 border-[var(--v2-border)]">
                  {currentSteps.map((step) => (
                    <div
                      key={step.stepNumber}
                      className="p-1.5 px-2.5 rounded-xl border text-[10px] flex items-center justify-between font-mono bg-[var(--v2-surface-subtle)] border-[var(--v2-border)]"
                    >
                      <span className="truncate max-w-[65%] text-[var(--v2-ink)]">{step.serviceName}</span>
                      <span className="flex-shrink-0 v2-tabular text-[var(--v2-accent)]">
                        {step.status === 'completed' ? `✓ ${step.durationMs}ms` : '⚡ Executing...'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* ── INPUT BOX ── */}
      <div className="relative p-3 border-t border-[var(--v2-border)] bg-[var(--v2-surface-solid)]">
        {/* Slash Commands Dropdown Menu */}
        <CopilotSlashMenu
          isOpen={isSlashMenuOpen}
          commands={filteredSlashCommands}
          selectedIndex={slashSelectedIdx}
          onSelectCommand={handleSelectSlashCommand}
          onHoverIndex={setSlashSelectedIdx}
          surface={surface}
        />

        <form onSubmit={handleSend} className="relative flex items-center gap-2">
          <div className="relative flex-1 flex items-center">
            <Sparkles className="w-4 h-4 absolute left-3.5 pointer-events-none text-[var(--v2-accent)]" />
            <input
              ref={inputRef}
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (isSlashMenuOpen && filteredSlashCommands.length > 0) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    setSlashSelectedIdx((prev) => (prev + 1) % filteredSlashCommands.length)
                    return
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    setSlashSelectedIdx((prev) => (prev - 1 + filteredSlashCommands.length) % filteredSlashCommands.length)
                    return
                  }
                  if (e.key === 'Tab') {
                    e.preventDefault()
                    const selected = filteredSlashCommands[slashSelectedIdx]
                    if (selected) {
                      setInputText(selected.command + ' ')
                      inputRef.current?.focus()
                    }
                    return
                  }
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    const selected = filteredSlashCommands[slashSelectedIdx]
                    if (selected) {
                      handleSelectSlashCommand(selected)
                    }
                    return
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    setInputText('')
                    return
                  }
                }
              }}
              placeholder="Type a command or open the quick menu with /"
              className="w-full pl-10 pr-3 py-2.5 rounded-full bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] hover:border-[var(--v2-ink-muted)] text-base sm:text-[13px] text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] focus:outline-none focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 transition-[border-color,box-shadow] duration-150 disabled:opacity-50"
            />
          </div>

          <button
            type="submit"
            aria-label="Send message"
            disabled={!canSendInput}
            className="meridian-cta-btn w-10 h-10 rounded-full bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] disabled:bg-[var(--v2-surface-subtle)] disabled:text-[var(--v2-ink-subtle)] text-white flex items-center justify-center transition-[transform,background-color,box-shadow] cursor-pointer disabled:cursor-not-allowed shadow-[0_8px_20px_-8px_rgba(11,83,191,0.48)] flex-shrink-0 active:scale-95 disabled:shadow-none v2-focus-ring"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>
      </div>

      {/* ── ASK ARCO EXECUTION (SLIPPAGE & GAS FEE) SETTINGS MODAL ── */}
      <CopilotSettingsModal
        surface={surface}
        isOpen={isSettingsModalOpen}
        onClose={() => setIsSettingsModalOpen(false)}
        slippage={copilotSlippage}
        slippageType={copilotSlippageType}
        customSlippage={copilotCustomSlippage}
        speedTier={copilotSpeedTier}
        onSave={(newSettings) => {
          walletSettingsService.setWalletSettings(walletAddress, {
            copilotSlippage: newSettings.slippage,
            copilotSlippageType: newSettings.slippageType,
            copilotCustomSlippage: newSettings.customSlippage,
            copilotSpeedTier: newSettings.speedTier,
          })
          setCopilotSlippage(newSettings.slippage)
          setCopilotSlippageType(newSettings.slippageType)
          setCopilotCustomSlippage(newSettings.customSlippage)
          setCopilotSpeedTier(newSettings.speedTier)
        }}
      />

      {/* ── AUTONOMOUS SESSION KEY SETTINGS MODAL ── */}
      <SessionKeyModal
        surface={surface}
        isOpen={isSessionKeyModalOpen}
        onClose={() => setIsSessionKeyModalOpen(false)}
        sessionConfig={sessionConfig}
        walletAddress={walletAddress}
        onActivateSession={onActivateSession}
        onRevokeSession={onRevokeSession}
        onToggleAutoExecute={onToggleAutoExecute}
        provider={provider}
        ucwHandlers={ucwHandlers}
        authSource={authSource}
      />
    </div>,
    document.body
  )
}
