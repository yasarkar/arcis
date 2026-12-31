import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>()
  return {
    ...actual,
    createPortal: (node: React.ReactNode) => node,
  }
})
vi.mock('../../../services/soundService', () => ({
  playSound: vi.fn(),
  soundService: { isEnabled: () => false, toggle: () => true, play: vi.fn(), isMuted: () => true },
}))
vi.mock('../../../hooks/useClearOnWalletDisconnect', () => ({
  useClearOnWalletDisconnect: vi.fn(),
}))
vi.mock('../../../services/modularWalletService', () => ({
  getModularPublicClient: () => null,
}))
vi.mock('../../../services/arcGasService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/arcGasService')>()
  return {
    ...actual,
    arcTransferFeeFallbackUsdc: () => '0.00053',
    resolveArcActualFeeUsdc: vi.fn().mockResolvedValue({
      feeUsdc: null,
      baseFeeUsdcExact: null,
      priorityFeeUsdcExact: null,
    }),
  }
})

import ArcCopilotDrawer from '../ArcCopilotDrawer'
import CopilotMessageContent from '../CopilotMessageContent'
import CopilotSettingsModal from '../CopilotSettingsModal'
import { CopilotSlashMenu } from '../CopilotSlashMenu'
import CopilotSuccessReceipt from '../CopilotSuccessReceipt'
import { CopilotNetworkBadge, CopilotTokenIcon } from '../CopilotTokenIcon'
import InlineActionCard from '../InlineActionCard'
import { SessionCustodyNotice } from '../SessionCustodyNotice'
import SessionKeyModal from '../SessionKeyModal'
import { createArcisWelcomeMessage } from '../../../config/copilotTopics'
import { getCopilotSlashCommands } from '../../../config/copilotSlashCommands'
import type { CopilotMessage } from '../../../types/marketplace'
import type { InlineExecutionReceipt, SessionKeyConfig } from '../../../types/sessionKey'

const TEST_WALLET = '0x1111111111111111111111111111111111111111'
const OTHER_WALLET = '0x2222222222222222222222222222222222222222'
const TX_HASH = `0x${'ab'.repeat(32)}`

const ACTIVE_SESSION: SessionKeyConfig = {
  sessionId: 'sess-light-1',
  sessionPublicKey: OTHER_WALLET,
  expiresAt: Date.now() + 3_600_000,
  maxSpendUsdc: 100,
  spentUsdc: 25,
  reservedUsdc: 0,
  maxPerTxUsdc: 50,
  allowedActions: ['swap', 'send'],
  isActive: true,
  autoExecute: true,
  createdAt: Date.now(),
}

function assertNoLegacyDarkTokens(html: string) {
  expect(html).not.toContain('transition-all')
  expect(html).not.toContain('bg-[#0f111a]')
  expect(html).not.toContain('bg-[#090a0f]')
  expect(html).not.toContain('bg-[#161926]')
  expect(html).not.toContain('bg-[#07080d]')
  expect(html).not.toContain('#9896ff')
  expect(html).not.toContain('#7c3aed')
  expect(html).not.toContain('text-slate-')
  expect(html).not.toContain('text-indigo-')
  expect(html).not.toContain('bg-indigo-')
  expect(html).not.toContain('border-indigo-')
  expect(html).not.toContain('text-purple-')
  expect(html).not.toContain('bg-rose-950')
  expect(html).not.toContain('bg-amber-500/10')
  expect(html).not.toContain('arc-eyebrow')
  expect(html).not.toContain('var(--purple-1)')
  expect(html).not.toContain('var(--secondary-colors--')
  expect(html).not.toContain('var(--fonts--')
}

function renderInlineCard(msg: CopilotMessage, mode: 'mainnet' | 'testnet' = 'testnet'): string {
  return renderToStaticMarkup(
    React.createElement(InlineActionCard, {
      message: msg,
      walletAddress: TEST_WALLET,
      networkMode: mode,
      authSource: 'evm',
      surface: 'light',
      onExecuteInline: async () => {},
      onCloseDrawer: () => {},
      onNavigateToTab: () => {},
      onSwitchNetwork: () => {},
      onOpenSessionSettings: () => {},
      onOpenExecutionSettings: () => {},
      onSendMessage: () => {},
    }),
  )
}

describe('Ask Arco USDC Liquid Meridian light surface', () => {
  beforeAll(() => {
    vi.stubGlobal('document', { body: {} })
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
  })

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it('renders ArcCopilotDrawer in light mode on both Mainnet and Testnet without dark classes', () => {
    for (const mode of ['mainnet', 'testnet'] as const) {
      const html = renderToStaticMarkup(
        React.createElement(ArcCopilotDrawer, {
          surface: 'light',
          isOpen: true,
          onClose: () => {},
          messages: [
            createArcisWelcomeMessage(mode),
            {
              id: 'u-1',
              role: 'user',
              content: 'check balance',
              timestamp: Date.now(),
            },
            {
              id: 'a-1',
              role: 'assistant',
              content: 'Balance on [[network:Arc]] [[token:USDC]] 10.00 USDC',
              timestamp: Date.now(),
              steps: [{ stepNumber: 1, serviceId: 'portfolio', serviceName: 'Portfolio', costUsdc: 0, durationMs: 42, status: 'completed', detail: 'Read balances', resultSummary: 'ok' }],
              totalCostUsdc: 0.005,
            },
          ],
          currentSteps: [{ stepNumber: 1, serviceId: 'quote', serviceName: 'Quote', costUsdc: 0, durationMs: 12, status: 'executing', detail: 'Fetching quote' }],
          isAnalyzing: true,
          sessionConfig: ACTIVE_SESSION,
          networkMode: mode,
          walletAddress: TEST_WALLET,
          onSendMessage: async () => {},
          onClearChat: () => {},
          onActivateSession: async () => ACTIVE_SESSION,
          onRevokeSession: () => {},
          onToggleAutoExecute: () => {},
          onExecuteInline: async () => {},
        }),
      )

      expect(html).toContain('data-arcis-surface="light"')
      expect(html).toContain('meridian-glass-quiet')
      expect(html).toContain('meridian-cta-btn')
      expect(html).toContain('Explore topics')
      expect(html).toContain('v2-focus-ring')
      expect(html).toContain('max-width:calc(100vw / 0.9 - 48px)')
      assertNoLegacyDarkTokens(html)
    }
  })

  it('defaults ArcCopilotDrawer to light Meridian surface when surface is omitted', () => {
    const html = renderToStaticMarkup(
      React.createElement(ArcCopilotDrawer, {
        isOpen: true,
        onClose: () => {},
        messages: [],
        currentSteps: [],
        isAnalyzing: false,
        sessionConfig: ACTIVE_SESSION,
        onSendMessage: async () => {},
        onClearChat: () => {},
        onActivateSession: async () => ACTIVE_SESSION,
        onRevokeSession: () => {},
        onToggleAutoExecute: () => {},
        onExecuteInline: async () => {},
      }),
    )

    expect(html).toContain('data-arcis-surface="light"')
    assertNoLegacyDarkTokens(html)
  })

  it('renders CopilotSlashMenu, CopilotSettingsModal, SessionKeyModal, message badges, and custody notice in light mode', () => {
    const slashHtml = renderToStaticMarkup(
      React.createElement(CopilotSlashMenu, {
        surface: 'light',
        isOpen: true,
        commands: getCopilotSlashCommands('mainnet'),
        selectedIndex: 0,
        onSelectCommand: () => {},
        onHoverIndex: () => {},
      }),
    )
    expect(slashHtml).toContain('Quick commands')
    expect(slashHtml).toContain('var(--v2-accent-soft)')
    assertNoLegacyDarkTokens(slashHtml)

    const settingsHtml = renderToStaticMarkup(
      React.createElement(CopilotSettingsModal, {
        surface: 'light',
        isOpen: true,
        onClose: () => {},
        slippage: 1.0,
        slippageType: '1.0',
        customSlippage: '',
        speedTier: 'fast',
        onSave: () => {},
      }),
    )
    expect(settingsHtml).toContain('data-arcis-surface="light"')
    expect(settingsHtml).toContain('modal-unzoom-100')
    expect(settingsHtml).toContain('Slippage tolerance')
    expect(settingsHtml).toContain('meridian-cta-btn')
    assertNoLegacyDarkTokens(settingsHtml)

    const sessionHtml = renderToStaticMarkup(
      React.createElement(SessionKeyModal, {
        surface: 'light',
        isOpen: true,
        onClose: () => {},
        sessionConfig: ACTIVE_SESSION,
        walletAddress: TEST_WALLET,
        onActivateSession: async () => ACTIVE_SESSION,
        onRevokeSession: () => {},
        onToggleAutoExecute: () => {},
      }),
    )
    expect(sessionHtml).toContain('data-arcis-surface="light"')
    expect(sessionHtml).toContain('modal-unzoom-100')
    expect(sessionHtml).toContain('Active session')
    expect(sessionHtml).toContain('Session enclave')
    expect(sessionHtml).toContain('meridian-cta-btn')
    assertNoLegacyDarkTokens(sessionHtml)

    const contentHtml = renderToStaticMarkup(
      React.createElement(CopilotMessageContent, {
        surface: 'light',
        content: 'Net [[network:Base]] token [[token:UNKNOWN]] [[token:af-USDC]]',
      }),
    )
    assertNoLegacyDarkTokens(contentHtml)

    const badgeHtml = renderToStaticMarkup(
      React.createElement(CopilotNetworkBadge, { chainName: 'Base', surface: 'light', iconOnly: true }),
    )
    const tokenHtml = renderToStaticMarkup(
      React.createElement(CopilotTokenIcon, { symbol: 'UNKNOWN', surface: 'light' }),
    )
    const custodyHtml = renderToStaticMarkup(
      React.createElement(SessionCustodyNotice, {
        surface: 'light',
        custody: { sessionAddress: OTHER_WALLET, tokenSymbol: 'EURC', tokenAddress: TEST_WALLET },
        owner: TEST_WALLET,
      }),
    )
    assertNoLegacyDarkTokens(badgeHtml + tokenHtml + custodyHtml)
    expect(custodyHtml).toContain('var(--v2-testnet-soft)')
  })

  it('renders CopilotSuccessReceipt and all InlineActionCard states in light mode without dark tokens', () => {
    const baseReceipt: InlineExecutionReceipt = {
      id: 'rcpt-light-1',
      actionType: 'send',
      title: 'Send Completed Successfully',
      status: 'SUCCESS',
      txHash: TX_HASH,
      amountIn: 10,
      fromToken: 'USDC',
      recipient: OTHER_WALLET,
      gasUsdc: 0.0005,
      actualGasUsdc: 0.0005,
      settlementLatencyMs: 650,
      timestamp: Date.now(),
    }

    const receiptHtml = renderToStaticMarkup(
      React.createElement(CopilotSuccessReceipt, { receipt: baseReceipt, surface: 'light', networkMode: 'mainnet' }),
    )
    expect(receiptHtml).toContain('var(--v2-mainnet-soft)')
    expect(receiptHtml).toContain('meridian-cta-btn')
    assertNoLegacyDarkTokens(receiptHtml)

    const cardCases: Array<[string, CopilotMessage, 'mainnet' | 'testnet']> = [
      ['executing', { id: 'e', role: 'assistant', content: '', timestamp: 1, isExecutingInline: true, executionState: 'routing' }, 'testnet'],
      ['pending', { id: 'p', role: 'assistant', content: '', timestamp: 1, receipt: { ...baseReceipt, actionType: 'bridge', status: 'PENDING', fromChain: 'Arc', toChain: 'Base', sourceTxHash: TX_HASH } }, 'mainnet'],
      ['canceled', { id: 'c', role: 'assistant', content: '', timestamp: 1, receipt: { ...baseReceipt, status: 'CANCELED', txHash: '', errorMessage: 'User canceled.' }, actionPayload: { type: 'interactive_send', title: 'Send', data: { amount: 10, tokenSymbol: 'USDC', recipient: OTHER_WALLET } } }, 'testnet'],
      ['failed', { id: 'f', role: 'assistant', content: '', timestamp: 1, receipt: { ...baseReceipt, status: 'FAILED', txHash: '', errorMessage: 'Insufficient balance.' } }, 'testnet'],
      ['swap', { id: 's', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'interactive_swap', title: 'Swap', data: { fromToken: 'USDC', toToken: 'EURC', amount: 10, estimatedOut: 9.2, minReceived: '9.1', slippageBps: 50, estimatedFeeUsdc: 0.001 } } }, 'testnet'],
      ['deposit', { id: 'd', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'interactive_deposit', title: 'Deposit', data: { amount: 50, tokenSymbol: 'USDC' } } }, 'testnet'],
      ['lp_deposit', { id: 'lp', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'interactive_lp_deposit', title: 'LP', data: { lpMode: 'dual', poolName: 'USDC / EURC', tokenA: 'USDC', tokenB: 'EURC', amountA: 10, amountB: 9, minLpSharesRaw: '100', slippageBps: 50, estimatedFeeUsdc: 0.001, impermanentLossRisk: 'Zero' } } }, 'testnet'],
      ['claim', { id: 'cl', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'interactive_claim_fees', title: 'Claim', data: { claimPools: [{ poolId: 'usdc-eurc', poolName: 'USDC / EURC', poolAddress: TEST_WALLET, isVault: false, tokenA: 'USDC', feeADecimal: '0.1', feeARaw: '100000', tokenB: 'EURC', feeBDecimal: '0.2', feeBRaw: '200000', estimatedUsd: 0.3 }], totalClaimableUsd: 0.3, estimatedFeeUsdc: 0.001 } } }, 'testnet'],
      ['lp_remove', { id: 'lr', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'interactive_lp_remove', title: 'Remove', data: { poolName: 'USDC / EURC', tokenA: 'USDC', tokenB: 'EURC', lpAmountRaw: '10', lpAmountDecimal: '10', minOutARaw: '1', minOutA: '1', minOutB: '1', estimatedOutA: '1.1', estimatedOutB: '1.1', slippageBps: 50, removePercent: 50, estimatedFeeUsdc: 0.001 } } }, 'testnet'],
      ['vault_withdraw', { id: 'vw', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'interactive_vault_withdraw', title: 'Withdraw', data: { sharesRaw: '10', sharesDecimal: '10', minAssetsRaw: '10', minAssets: '10', amountDecimal: '10', positionUsdc: '20', withdrawPercent: 50, slippageBps: 50, estimatedFeeUsdc: 0.001 } } }, 'testnet'],
      ['bridge', { id: 'br', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'interactive_bridge', title: 'Bridge', data: { amount: 25, fromChain: 'Arc', toChain: 'Base', tokenSymbol: 'USDC' } } }, 'mainnet'],
      ['send', { id: 'sn', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'interactive_send', title: 'Send', data: { amount: 12, tokenSymbol: 'USDC', recipient: OTHER_WALLET, network: 'Arc', memo: 'Invoice' } } }, 'mainnet'],
      ['configure_session', { id: 'cs', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'configure_session', title: 'Open Session Settings', data: {} } }, 'testnet'],
      ['unsupported_bridge', { id: 'ub', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'unsupported_bridge', title: 'Unsupported Bridge Asset', data: { token: 'WETH' } } }, 'testnet'],
      ['earn_preview', { id: 'ep', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'interactive_earn_preview', title: 'Earn', data: { asset: 'USDC', protocol: 'morpho', vaultName: 'USDC Vault', mode: 'deposit', apyPct: 5.2, amount: 100 } } }, 'mainnet'],
      ['borrow_preview', { id: 'bp', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'interactive_borrow_preview', title: 'Borrow', data: { asset: 'USDC', collateral: 'WETH', protocol: 'aave', borrowAprPct: 3.8, lltvPct: 80, amount: 50 } } }, 'mainnet'],
      ['gateway_preview', { id: 'gp', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'gateway_preview', title: 'Gateway Deposit', data: { action: 'deposit', chainKey: 'Arc', network: 'Arc', networkMode: 'mainnet', amount: 20 } } }, 'mainnet'],
      ['bridge_preview', { id: 'bpr', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'bridge_preview', title: 'Bridge EURC', data: { token: 'EURC', fromChain: 'Arc', toChain: 'Base', fromChainKey: 'Arc', toChainKey: 'Base', networkMode: 'mainnet', amount: 15 } } }, 'mainnet'],
      ['transfer_list', { id: 'tl', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'transfer_list', title: 'Transfer List', data: { tokenSymbol: 'USDC', network: 'Arc', chainKey: 'Arc', networkMode: 'mainnet', totalDecimal: '30', items: [{ recipient: OTHER_WALLET, amount: '30' }] } } }, 'mainnet'],
      ['paid_report', { id: 'pr', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'paid_report', title: 'Paid Report', data: { serviceName: 'Risk Report', priceUsdc: '0.05', payerKind: 'external_eoa', payerAddress: TEST_WALLET, request: { kind: 'portfolio', address: TEST_WALLET } } } }, 'testnet'],
      ['next_step', { id: 'ns', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'next_step', title: 'Next Step', data: { number: 2, total: 2, text: 'send 10 USDC to Alice', received: '10 USDC' } } }, 'testnet'],
      ['switch_network', { id: 'sw', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'switch_network', title: 'Switch to Arc Mainnet', data: { networkMode: 'mainnet' } } }, 'testnet'],
      ['ai_services', { id: 'ai', role: 'assistant', content: '', timestamp: 1, actionPayload: { type: 'ai-services', title: 'Open AI Services Tab', data: {} } }, 'testnet'],
    ]

    for (const [label, msg, mode] of cardCases) {
      const html = renderInlineCard(msg, mode)
      try {
        assertNoLegacyDarkTokens(html)
      } catch (err) {
        throw new Error(`Card "${label}" leaked legacy dark token: ${(err as Error).message}`)
      }
    }
  })
})
