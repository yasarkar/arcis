// src/components/unified/__tests__/depositPanelRender.test.ts
// Server-render smoke test for the extracted Gateway deposit panel: the form, its
// keyboard-accessible chain selector and the decimal amount input must render together.

import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('wagmi', () => ({
  useAccount: () => ({ chainId: 5042002, connector: undefined }),
}))
vi.mock('../../BroadcastNotification', () => ({
  useBroadcast: () => ({ addBroadcast: vi.fn(() => 'broadcast-1'), updateBroadcast: vi.fn() }),
}))
vi.mock('../../../services/gatewayService', () => ({
  depositToGateway: vi.fn(),
  resolvePaidNetworkFee: vi.fn(),
}))
vi.mock('../../../services/chainSwitchService', () => ({ ensureNetwork: vi.fn() }))
vi.mock('../../../services/rpc', () => ({
  getResilientPublicClient: vi.fn(),
  resilientWaitForReceipt: vi.fn(),
}))
vi.mock('../../../services/gatewayUcwService', () => ({
  mapChainKeyToCircleBlockchain: vi.fn((key: string) => key),
}))
vi.mock('../../../hooks/useAutoSwitchArcChain', () => ({ setAutoSwitchPaused: vi.fn() }))
vi.mock('../../../utils/errorNormalizer', () => ({
  normalizeAppError: vi.fn((err: unknown) => ({
    message: String(err),
    isCanceled: false,
    title: '',
  })),
}))

import DepositPanel from '../DepositPanel'

function renderPanel(overrides: Record<string, unknown> = {}) {
  return renderToStaticMarkup(
    React.createElement(DepositPanel, {
      walletAddress: '0x0000000000000000000000000000000000000001',
      walletConnected: true,
      activeAuthSource: 'evm',
      walletBalances: {},
      walletBalancesLoading: false,
      walletBalancesFetching: false,
      walletBalancesReady: true,
      onRefetchWalletBalances: vi.fn(),
      onClose: vi.fn(),
      onSuccess: vi.fn(),
      ...overrides,
    }) as any
  )
}

describe('DepositPanel render', () => {
  it('renders the deposit form with an accessible chain selector and decimal amount input', () => {
    const markup = renderPanel()

    expect(markup).toContain('Network')
    expect(markup).toContain('Amount')
    expect(markup).toContain('Deposit USDC to Gateway')
    expect(markup).toContain('ub-select-trigger')
    expect(markup).toContain('aria-haspopup="listbox"')
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).toContain('inputMode="decimal"')
    expect(markup).toContain('id="ub-deposit-amount"')
    expect(markup).toContain('aria-describedby="ub-deposit-amount-available"')
    // Chain menu is closed until the user opens it.
    expect(markup).not.toContain('role="listbox"')
    // MAX is disabled while the available balance is zero/loading.
    expect(markup).toContain('disabled')
  })

  it('does not attempt a network switch label when the wallet already sits on the deposit chain', () => {
    const markup = renderPanel()
    expect(markup).not.toContain('&amp; deposit')
    expect(markup).not.toContain('Switch to ')
  })

  it('blocks Passkey deposits on Mainnet with a Testnet-only alert and disabled submit button', () => {
    const markup = renderPanel({
      networkMode: 'mainnet',
      activeAuthSource: 'passkey',
      walletBalances: {
        Arc: { chainKey: 'Arc', chainName: 'Arc', usdc: '50.00', nativeAmount: '50.00', nativeSymbol: 'USDC', nativeName: 'USDC', loading: false },
      },
    })
    expect(markup).toContain('Passkey wallets are currently supported on Testnet only')
    expect(markup).toMatch(/<button type="submit" disabled=""/)
  })

  it('blocks unconfigured Circle UCW deposits on Mainnet with a config notice, and allows UCW when VITE_CIRCLE_MAINNET_APP_ID is set', () => {
    try {
      vi.stubEnv('VITE_CIRCLE_MAINNET_APP_ID', '')
      const blockedMarkup = renderPanel({
        networkMode: 'mainnet',
        activeAuthSource: 'ucw',
        walletBalances: {
          Arc: { chainKey: 'Arc', chainName: 'Arc', usdc: '50.00', nativeAmount: '50.00', nativeSymbol: 'USDC', nativeName: 'USDC', loading: false },
        },
      })
      expect(blockedMarkup).toContain('Circle Email wallet Mainnet is not configured yet')
      expect(blockedMarkup).not.toContain('currently supported on Testnet only')
      expect(blockedMarkup).toMatch(/<button type="submit" disabled=""/)

      vi.stubEnv('VITE_CIRCLE_MAINNET_APP_ID', 'mainnet-app-id-test')
      const allowedMarkup = renderPanel({
        networkMode: 'mainnet',
        activeAuthSource: 'ucw',
        walletBalances: {
          Arc: { chainKey: 'Arc', chainName: 'Arc', usdc: '50.00', nativeAmount: '50.00', nativeSymbol: 'USDC', nativeName: 'USDC', loading: false },
        },
      })
      expect(allowedMarkup).not.toContain('role="alert"')
      expect(allowedMarkup).not.toMatch(/<button type="submit" disabled=""/)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('allows EVM wallet deposits on Mainnet without the testnet-only auth warning', () => {
    const markup = renderPanel({
      networkMode: 'mainnet',
      activeAuthSource: 'evm',
    })
    expect(markup).not.toContain('currently supported on Testnet only')
  })

  it('meets minimum hit-target classes on MAX and Close controls', () => {
    const markup = renderPanel()
    expect(markup).toContain('min-h-[28px]')
    expect(markup).toContain('text-xs font-semibold')
    expect(markup).toContain('w-10 h-10 sm:w-9 sm:h-9')
  })

  it('renders quick percentage chips and 2-step settlement indicator', () => {
    const markup = renderPanel()
    expect(markup).toContain('25%')
    expect(markup).toContain('50%')
    expect(markup).toContain('75%')
    expect(markup.indexOf('id="ub-deposit-amount"')).toBeLessThan(markup.indexOf('Quick deposit amounts'))
    expect(markup).toContain('On-chain deposit · instant')
    expect(markup).toContain('Gateway indexing · ~30–60s')
    expect(markup).not.toContain('New unified balance')
  })
})
