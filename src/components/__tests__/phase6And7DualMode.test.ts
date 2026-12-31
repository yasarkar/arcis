import { describe, expect, it, vi, afterEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('wagmi', () => ({
  useAccount: () => ({ isConnected: false, address: undefined, chainId: undefined }),
  useConnect: () => ({ connect: vi.fn(), connectors: [], isPending: false }),
  useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
}))

vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>()
  return {
    ...actual,
    createPortal: (node: React.ReactNode) => node,
  }
})

import MarketplaceTab from '../marketplace/MarketplaceTab'
import CircleAuthModal from '../CircleAuthModal'
import { NetworkModeProvider } from '../../context/NetworkModeContext'
import { POST as copilotPost } from '../../../api/_routes/copilot'
import { POST as ucwPost } from '../../../api/_routes/ucw'
import {
  isAuthSourceAllowedInMode,
  resolveActiveAuthSource,
  setServerUcwMainnetConfigured,
  validateCircleBlockchainForApiKey,
} from '../../config/walletAuthPolicy'

describe('Phase 6 & 7 Dual-Mode Guards: AI Services (x402), Copilot, and Circle Auth', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    setServerUcwMainnetConfigured(null)
  })

  it('shows the x402 Testnet-Only banner and disables provider actions in MarketplaceTab on Mainnet', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const mainnetHtml = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          NetworkModeProvider,
          { initialMode: 'mainnet' },
          React.createElement(MarketplaceTab, {
            walletAddress: '0xAbCd000000000000000000000000000000001234',
            walletConnected: true,
            authSource: 'evm',
          })
        )
      )
    )

    expect(mainnetHtml).toContain('X402 NANOPAYMENTS · ARC TESTNET ONLY')
    expect(mainnetHtml).toContain('Switch to Testnet')
    expect(mainnetHtml).toContain('disabled=""')

    const testnetHtml = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(
          NetworkModeProvider,
          { initialMode: 'testnet' },
          React.createElement(MarketplaceTab, {
            walletAddress: '0xAbCd000000000000000000000000000000001234',
            walletConnected: true,
            authSource: 'evm',
          })
        )
      )
    )

    expect(testnetHtml).not.toContain('X402 NANOPAYMENTS · ARC TESTNET ONLY')
  })

  it('switches api/copilot to Mainnet Advisory prompt and strips testnet tools when networkMode="mainnet"', async () => {
    const capturedBodies: any[] = []
    const origKey = process.env.OPENROUTER_API_KEY
    const origModel = process.env.OPENROUTER_MODEL
    process.env.OPENROUTER_API_KEY = 'sk-or-test-key-1234567890abcdef'
    process.env.OPENROUTER_MODEL = 'openai/gpt-4o-mini'

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      capturedBodies.push(JSON.parse(String(init?.body || '{}')))
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Use the Mainnet Swap tab to swap USDC on Base.' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    try {
      const mainnetRes = await copilotPost(
        new Request('http://localhost:3000/api/copilot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userPrompt: 'Swap 100 USDC to ETH',
            networkMode: 'mainnet',
          }),
        })
      )
      expect(mainnetRes.status).toBe(200)
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(Array.isArray(capturedBodies[0].tools)).toBe(true)
      expect(capturedBodies[0].tools.map((t: any) => t.function.name)).toEqual([
        'execute_swap',
        'execute_bridge',
        'execute_send',
        'recommend_earn',
        'recommend_borrow',
      ])
      expect(capturedBodies[0].messages[0].content).toContain('MAINNET ADVISORY MODE')
      expect(capturedBodies[0].messages[0].content).toContain('Chain ID: 5042')

      const testnetRes = await copilotPost(
        new Request('http://localhost:3000/api/copilot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userPrompt: 'Swap 100 USDC to EURC',
            networkMode: 'testnet',
          }),
        })
      )
      expect(testnetRes.status).toBe(200)
      expect(Array.isArray(capturedBodies[1].tools)).toBe(true)
      expect(capturedBodies[1].tools.length).toBeGreaterThan(0)
    } finally {
      if (origKey === undefined) delete process.env.OPENROUTER_API_KEY
      else process.env.OPENROUTER_API_KEY = origKey
      if (origModel === undefined) delete process.env.OPENROUTER_MODEL
      else process.env.OPENROUTER_MODEL = origModel
    }
  })

  it('hides Passkey options while keeping Email/Social Circle UCW login available in CircleAuthModal on Mainnet', () => {
    const origDocument = globalThis.document
    ;(globalThis as any).document = { body: {} }
    try {
      const mainnetHtml = renderToStaticMarkup(
        React.createElement(
          NetworkModeProvider,
          { initialMode: 'mainnet' },
          React.createElement(CircleAuthModal, {
            isOpen: true,
            onClose: () => {},
            onRequestOtp: async () => ({ success: false }),
            onLoginSocial: async () => ({ success: false }),
            isLoading: false,
          })
        )
      )

      expect(mainnetHtml).toContain('Continue with Google')
      expect(mainnetHtml).not.toContain('Continue with Passkey')
      expect(mainnetHtml).not.toContain('Create new Passkey')

      const testnetHtml = renderToStaticMarkup(
        React.createElement(
          NetworkModeProvider,
          { initialMode: 'testnet' },
          React.createElement(CircleAuthModal, {
            isOpen: true,
            onClose: () => {},
            onRequestOtp: async () => ({ success: false }),
            onLoginSocial: async () => ({ success: false }),
            isLoading: false,
          })
        )
      )

      expect(testnetHtml).toContain('Continue with Passkey')
      expect(testnetHtml).toContain('Create new Passkey')
    } finally {
      ;(globalThis as any).document = origDocument
    }
  })

  it('pauses Circle UCW/Passkey in Mainnet mode and falls back to EVM or null without disconnecting', () => {
    vi.stubEnv('VITE_CIRCLE_MAINNET_APP_ID', '')
    setServerUcwMainnetConfigured(false)
    expect(isAuthSourceAllowedInMode('evm', 'mainnet')).toBe(true)
    expect(isAuthSourceAllowedInMode('ucw', 'mainnet')).toBe(false)
    expect(isAuthSourceAllowedInMode('passkey', 'mainnet')).toBe(false)
    expect(isAuthSourceAllowedInMode('ucw', 'testnet')).toBe(true)
    expect(isAuthSourceAllowedInMode('passkey', 'testnet')).toBe(true)

    // UCW-only user switches to Mainnet -> paused (null), no Testnet address leak
    expect(
      resolveActiveAuthSource({
        mode: 'mainnet',
        preferredAuthSource: 'ucw',
        isEvmConnected: false,
        evmAddress: undefined,
        isUcwConnected: true,
        ucwAddress: '0x1111111111111111111111111111111111111111',
        isPasskeyConnected: false,
        mscaAddress: '',
      })
    ).toBeNull()

    // User has both Passkey and EVM connected -> Mainnet automatically selects EVM
    expect(
      resolveActiveAuthSource({
        mode: 'mainnet',
        preferredAuthSource: 'passkey',
        isEvmConnected: true,
        evmAddress: '0x2222222222222222222222222222222222222222',
        isUcwConnected: false,
        ucwAddress: '',
        isPasskeyConnected: true,
        mscaAddress: '0x3333333333333333333333333333333333333333',
      })
    ).toBe('evm')

    // Switching back to Testnet immediately restores Passkey preference
    expect(
      resolveActiveAuthSource({
        mode: 'testnet',
        preferredAuthSource: 'passkey',
        isEvmConnected: true,
        evmAddress: '0x2222222222222222222222222222222222222222',
        isUcwConnected: false,
        ucwAddress: '',
        isPasskeyConnected: true,
        mscaAddress: '0x3333333333333333333333333333333333333333',
      })
    ).toBe('passkey')
  })

  it('rejects cross-environment Circle blockchains in api/ucw with HTTP 403 CIRCLE_ENV_MISMATCH', async () => {
    expect(validateCircleBlockchainForApiKey('ARC', 'TEST_API_KEY:abc:def').allowed).toBe(false)
    expect(validateCircleBlockchainForApiKey('BASE', 'TEST_API_KEY:abc:def').allowed).toBe(false)
    expect(validateCircleBlockchainForApiKey('ARC-TESTNET', 'TEST_API_KEY:abc:def').allowed).toBe(true)
    expect(validateCircleBlockchainForApiKey('ARC-TESTNET', 'LIVE_API_KEY:abc:def').allowed).toBe(false)
    expect(validateCircleBlockchainForApiKey('ARC', 'LIVE_API_KEY:abc:def').allowed).toBe(true)

    const origCircleKey = process.env.CIRCLE_TESTNET_API_KEY
    process.env.CIRCLE_TESTNET_API_KEY = 'TEST_API_KEY:unit:test'
    try {
      const res = await ucwPost(
        new Request('http://localhost:3000/api/ucw?action=createUserWallet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userToken: 'dummy-user-token',
            blockchain: 'BASE',
          }),
        })
      )
      expect(res.status).toBe(403)
      const json = await res.json()
      expect(json.code).toBe('CIRCLE_ENV_MISMATCH')
    } finally {
      if (origCircleKey === undefined) delete process.env.CIRCLE_TESTNET_API_KEY
      else process.env.CIRCLE_TESTNET_API_KEY = origCircleKey
    }
  })
})
