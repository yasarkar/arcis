import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionKeyConfig } from '../../../types/sessionKey'

const harness = vi.hoisted(() => ({ input: '', portal: undefined as React.ReactNode }))
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>()
  return { ...actual, useState: (initial: any) => actual.useState(initial === '' ? harness.input : initial) }
})
vi.mock('react-dom', () => ({ createPortal: (children: React.ReactNode) => { harness.portal = children; return children } }))
vi.mock('../../../hooks/useClearOnWalletDisconnect', () => ({ useClearOnWalletDisconnect: vi.fn() }))
vi.mock('../../../services/soundService', () => ({ playSound: vi.fn(), soundService: { isEnabled: () => false, isMuted: () => true } }))

import ArcCopilotDrawer from '../ArcCopilotDrawer'
import { COPILOT_SLASH_COMMANDS, getCopilotSlashCommands, resolveSlashCommand } from '../../../config/copilotSlashCommands'

function findElement(node: React.ReactNode, predicate: (element: React.ReactElement<any>) => boolean): React.ReactElement<any> | undefined {
  for (const child of React.Children.toArray(node)) {
    if (!React.isValidElement<{ children?: React.ReactNode }>(child)) continue
    if (predicate(child)) return child
    const found = findElement(child.props.children, predicate)
    if (found) return found
  }
  return undefined
}

afterEach(() => { vi.unstubAllGlobals(); harness.portal = undefined })

describe('Ask Arco slash command selection on Enter & Tab', () => {
  it('selects /strategy and executes template prompt when pressing Enter on /str', async () => {
    harness.input = '/str'
    vi.stubGlobal('document', { body: {} })
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
    const send = vi.fn(async () => {})
    const session = { isActive: false, expiresAt: 0 } as SessionKeyConfig

    renderToStaticMarkup(React.createElement(ArcCopilotDrawer, {
      isOpen: true,
      onClose: vi.fn(),
      messages: [],
      currentSteps: [],
      isAnalyzing: false,
      sessionConfig: session,
      onSendMessage: send,
      onClearChat: vi.fn(),
      onActivateSession: async () => session,
      onRevokeSession: vi.fn(),
      onToggleAutoExecute: vi.fn(),
      onExecuteInline: async () => {},
    }))

    const textbox = findElement(harness.portal, e => e.type === 'input' && e.props.placeholder?.startsWith('Type a command'))!
    expect(textbox).toBeDefined()

    const preventDefault = vi.fn()
    textbox.props.onKeyDown({ key: 'Enter', preventDefault })

    // Must prevent default form submission (which would send raw /str)
    expect(preventDefault).toHaveBeenCalled()

    // Must send the resolved /strategy prompt to the agent instead of /str
    expect(send).toHaveBeenCalledWith('Analyze my wallet portfolio and propose the optimal DeFi yield strategy.')
    expect(send).not.toHaveBeenCalledWith('/str')
  })

  it('populates command with trailing space when Tab is pressed on /str', async () => {
    harness.input = '/str'
    vi.stubGlobal('document', { body: {} })
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
    const send = vi.fn(async () => {})
    const session = { isActive: false, expiresAt: 0 } as SessionKeyConfig

    renderToStaticMarkup(React.createElement(ArcCopilotDrawer, {
      isOpen: true,
      onClose: vi.fn(),
      messages: [],
      currentSteps: [],
      isAnalyzing: false,
      sessionConfig: session,
      onSendMessage: send,
      onClearChat: vi.fn(),
      onActivateSession: async () => session,
      onRevokeSession: vi.fn(),
      onToggleAutoExecute: vi.fn(),
      onExecuteInline: async () => {},
    }))

    const textbox = findElement(harness.portal, e => e.type === 'input' && e.props.placeholder?.startsWith('Type a command'))!
    const preventDefault = vi.fn()
    textbox.props.onKeyDown({ key: 'Tab', preventDefault })

    expect(preventDefault).toHaveBeenCalled()
    // Tab autocompletes, should not immediately dispatch to agent
    expect(send).not.toHaveBeenCalled()
  })

  it('does not dispatch immediately for parameterized commands like /sw on Enter, instead keeps it in input', async () => {
    harness.input = '/sw'
    vi.stubGlobal('document', { body: {} })
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
    const send = vi.fn(async () => {})
    const session = { isActive: false, expiresAt: 0 } as SessionKeyConfig

    renderToStaticMarkup(React.createElement(ArcCopilotDrawer, {
      isOpen: true,
      onClose: vi.fn(),
      messages: [],
      currentSteps: [],
      isAnalyzing: false,
      sessionConfig: session,
      onSendMessage: send,
      onClearChat: vi.fn(),
      onActivateSession: async () => session,
      onRevokeSession: vi.fn(),
      onToggleAutoExecute: vi.fn(),
      onExecuteInline: async () => {},
    }))

    const textbox = findElement(harness.portal, e => e.type === 'input' && e.props.placeholder?.startsWith('Type a command'))!
    const preventDefault = vi.fn()
    textbox.props.onKeyDown({ key: 'Enter', preventDefault })

    expect(preventDefault).toHaveBeenCalled()
    // /swap expects parameters, so it must not send immediately to agent
    expect(send).not.toHaveBeenCalled()
  })

  it('filters slash commands strictly by command name prefix (ignoring descriptions and categories)', () => {
    harness.input = '/a'
    vi.stubGlobal('document', { body: {} })
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
    const session = { isActive: false, expiresAt: 0 } as SessionKeyConfig

    const html = renderToStaticMarkup(React.createElement(ArcCopilotDrawer, {
      isOpen: true,
      onClose: vi.fn(),
      messages: [],
      currentSteps: [],
      isAnalyzing: false,
      sessionConfig: session,
      onSendMessage: vi.fn(async () => {}),
      onClearChat: vi.fn(),
      onActivateSession: async () => session,
      onRevokeSession: vi.fn(),
      onToggleAutoExecute: vi.fn(),
      onExecuteInline: async () => {},
    }))

    expect(html).toContain('/arbitrage')
    expect(html).not.toContain('/strategy')
    expect(html).not.toContain('/swap')
    expect(html).not.toContain('/vault')
    expect(html).not.toContain('/clear')
  })

  it('keeps every slash command syntax aligned with its command name and omits removed commands (ARCO-11)', () => {
    for (const item of COPILOT_SLASH_COMMANDS) {
      expect(item.syntax.startsWith(item.command)).toBe(true)
    }
    const addLp = COPILOT_SLASH_COMMANDS.find((c) => c.command === '/add-lp')
    expect(addLp?.syntax).toBe('/add-lp [amount] [pool]')
    const commands = COPILOT_SLASH_COMMANDS.map((c) => c.command)
    expect(commands).not.toContain('/faucet')
    expect(commands).not.toContain('/gateway')
    expect(commands).not.toContain('/settings')
  })

  it.each([
    ['/claim', 'Claim all fees'],
    ['/strategy ', 'Analyze my wallet portfolio and propose the optimal DeFi yield strategy.'],
    ['/swap 10 USDC to EURC', '/swap 10 USDC to EURC'],
    // Only the chat can answer this one, so it goes through as typed.
    ['/swap', '/swap'],
    ['hello', 'hello'],
  ])('the Send button resolves %s like the menu does', async (typed, sent) => {
    harness.input = typed
    vi.stubGlobal('document', { body: {} })
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
    const send = vi.fn(async () => {})
    const session = { isActive: false, expiresAt: 0 } as SessionKeyConfig
    renderToStaticMarkup(React.createElement(ArcCopilotDrawer, {
      isOpen: true, onClose: vi.fn(), messages: [], currentSteps: [], isAnalyzing: false, sessionConfig: session,
      onSendMessage: send, onClearChat: vi.fn(), onActivateSession: async () => session, onRevokeSession: vi.fn(),
      onToggleAutoExecute: vi.fn(), onExecuteInline: async () => {},
    }))
    await findElement(harness.portal, e => e.type === 'form')!.props.onSubmit({ preventDefault: vi.fn() })
    expect(send).toHaveBeenCalledExactlyOnceWith(sent)
  })

  it('resolves slash commands per network and never widens a named pool to all pools', () => {
    expect(resolveSlashCommand('/claim USDC/EURC')).toEqual({ prompt: 'Claim fees from USDC/EURC' })
    expect(resolveSlashCommand('/CLEAR')).toEqual({ directActionKey: 'clear' })
    expect(resolveSlashCommand('/earn 100 USDC', 'mainnet')).toEqual({ prompt: 'Deposit 100 USDC into an earn vault' })
    expect(resolveSlashCommand('/vault 100 USDC', 'mainnet')).toEqual({ prompt: 'Deposit 100 USDC into an earn vault' })
    expect(resolveSlashCommand('/earn')).toMatchObject({ message: expect.stringContaining('works only on Mainnet') })
    expect(resolveSlashCommand('swap 10 USDC to EURC')).toBeNull()
    for (const mode of ['testnet', 'mainnet'] as const) {
      for (const item of getCopilotSlashCommands(mode)) {
        const bare = resolveSlashCommand(item.command, mode)!
        // A command without details runs, or says how to write it.
        if ('message' in bare) expect(bare.message).toContain(item.syntax)
      }
    }
  })

  it('scopes slash commands to Mainnet by omitting Testnet-only commands and adding /earn & /borrow', () => {
    const testnetCommands = COPILOT_SLASH_COMMANDS.map((c) => c.command)
    expect(testnetCommands).not.toContain('/earn')
    expect(testnetCommands).not.toContain('/borrow')

    const mainnetItems = getCopilotSlashCommands('mainnet')
    for (const item of mainnetItems) {
      expect(item.syntax.startsWith(item.command)).toBe(true)
    }
    const mainnetCommands = mainnetItems.map((c) => c.command)
    expect(mainnetCommands).toContain('/strategy')
    expect(mainnetCommands).toContain('/bridge')
    expect(mainnetCommands).toContain('/swap')
    expect(mainnetCommands).toContain('/send')
    expect(mainnetCommands).toContain('/earn')
    expect(mainnetCommands).toContain('/borrow')
    expect(mainnetCommands).not.toContain('/vault')
    expect(mainnetCommands).not.toContain('/add-lp')
    expect(mainnetCommands).not.toContain('/remove-lp')
    expect(mainnetCommands).not.toContain('/claim')
    expect(mainnetCommands).not.toContain('/arbitrage')
    expect(mainnetCommands).not.toContain('/session')
  })
})

