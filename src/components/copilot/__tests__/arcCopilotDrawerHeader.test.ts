if (typeof (globalThis as any).document === 'undefined') {
  ;(globalThis as any).document = { body: {} }
}
if (typeof (globalThis as any).localStorage === 'undefined') {
  ;(globalThis as any).localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  }
}

import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('react-dom', async () => {
  const actual = await vi.importActual<typeof import('react-dom')>('react-dom')
  return {
    ...actual,
    createPortal: (children: React.ReactNode) => children,
  }
})

const mockPlaySound = vi.fn()
vi.mock('../../../services/soundService', () => ({
  playSound: (...args: any[]) => mockPlaySound(...args),
  soundService: { isEnabled: () => true, toggle: () => false, isMuted: () => false, toggleMute: vi.fn() },
}))

vi.mock('../../../hooks/useClearOnWalletDisconnect', () => ({
  useClearOnWalletDisconnect: vi.fn(),
}))

import ArcCopilotDrawer from '../ArcCopilotDrawer'
import { createArcisWelcomeMessage } from '../../../config/copilotTopics'
import type { SessionKeyConfig } from '../../../types/sessionKey'

describe('ArcCopilotDrawer Header & Dynamic Rotate-CCW Layer', () => {
  const baseSessionConfig: SessionKeyConfig = {
    sessionId: 'mock-session-id',
    sessionPublicKey: '0xmocksessionpubkey',
    expiresAt: Date.now() + 3_600_000,
    maxSpendUsdc: 100,
    spentUsdc: 0,
    maxPerTxUsdc: 50,
    allowedActions: [],
    isActive: false,
    autoExecute: false,
    createdAt: Date.now(),
  }

  it('renders Ask Arco title, bot indicator, and autonomous-intelligence subtitle', () => {
    const html = renderToStaticMarkup(
      React.createElement(ArcCopilotDrawer, {
        isOpen: true,
        onClose: () => {},
        messages: [],
        currentSteps: [],
        isAnalyzing: false,
        sessionConfig: baseSessionConfig,
        onSendMessage: async () => {},
        onClearChat: () => {},
        onActivateSession: async () => baseSessionConfig,
        onRevokeSession: () => {},
        onToggleAutoExecute: () => {},
        onExecuteInline: async () => {},
      })
    )

    expect(html).toContain('Ask Arco')
    expect(html).toContain('lucide-bot')
    expect(html).toContain('Arcis autonomous intelligence')
    // Phones: the panel is measured against the zoomed body, and the title gives way before the buttons do.
    expect(html).toContain('max-width:calc(100vw / 0.9 - 48px)')
    expect(html).toMatch(/shrink-0">\s*<button[^>]*aria-label="Ask Arco transaction settings"/)
  })

  it('renders dynamic RotateCcw reset button with title, aria-label, and visual layer', () => {
    const html = renderToStaticMarkup(
      React.createElement(ArcCopilotDrawer, {
        isOpen: true,
        onClose: () => {},
        messages: [],
        currentSteps: [],
        isAnalyzing: false,
        sessionConfig: baseSessionConfig,
        onSendMessage: async () => {},
        onClearChat: () => {},
        onActivateSession: async () => baseSessionConfig,
        onRevokeSession: () => {},
        onToggleAutoExecute: () => {},
        onExecuteInline: async () => {},
      })
    )

    // Verify the reset button's accessible label and RotateCcw icon
    expect(html).toContain('Clear chat history')
    expect(html).toContain('lucide-rotate-ccw')
    // Verify dynamic visual layer styling (Meridian rounded-xl control)
    expect(html).toContain('hover:bg-[var(--v2-accent-soft)]')
  })

  it('renders Session Budget value accurately in the header when session is active', () => {
    const activeConfig: SessionKeyConfig = {
      ...baseSessionConfig,
      isActive: true,
      maxSpendUsdc: 100,
      spentUsdc: 25,
      reservedUsdc: 0,
      expiresAt: Date.now() + 3_600_000,
    }

    const html = renderToStaticMarkup(
      React.createElement(ArcCopilotDrawer, {
        isOpen: true,
        onClose: () => {},
        messages: [],
        currentSteps: [],
        isAnalyzing: false,
        sessionConfig: activeConfig,
        onSendMessage: async () => {},
        onClearChat: () => {},
        onActivateSession: async () => activeConfig,
        onRevokeSession: () => {},
        onToggleAutoExecute: () => {},
        onExecuteInline: async () => {},
      })
    )

    expect(html).toContain('Session Budget:')
    // 100 - 25 = 75.00 USDC
    expect(html).toContain('75.00 USDC')
  })

  it('renders with increased initial default width (880px) on initial opening', () => {
    const html = renderToStaticMarkup(
      React.createElement(ArcCopilotDrawer, {
        isOpen: true,
        onClose: () => {},
        messages: [],
        currentSteps: [],
        isAnalyzing: false,
        sessionConfig: baseSessionConfig,
        onSendMessage: async () => {},
        onClearChat: () => {},
        onActivateSession: async () => baseSessionConfig,
        onRevokeSession: () => {},
        onToggleAutoExecute: () => {},
        onExecuteInline: async () => {},
      })
    )

    // Verify initial width is 880px
    expect(html).toContain('width:880px')
  })

  it('presents Mainnet supported operations as an Arco chat message without a Testnet Mode bar or button', () => {
    const html = renderToStaticMarkup(
      React.createElement(ArcCopilotDrawer, {
        isOpen: true,
        onClose: () => {},
        messages: [createArcisWelcomeMessage('mainnet')],
        currentSteps: [],
        isAnalyzing: false,
        sessionConfig: baseSessionConfig,
        networkMode: 'mainnet',
        onSendMessage: async () => {},
        onClearChat: () => {},
        onActivateSession: async () => baseSessionConfig,
        onRevokeSession: () => {},
        onToggleAutoExecute: () => {},
        onExecuteInline: async () => {},
      })
    )

    expect(html).not.toContain('Testnet Mode')
    expect(html).not.toContain('Mainnet supports')
    expect(html).toContain('Bridge, Send &amp; Swap')
    expect(html).toContain('Earn / Borrow')
  })
})
