import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PublicKey, SystemProgram } from '@solana/web3.js'

vi.mock('wagmi', () => ({
  useAccount: () => ({ chainId: undefined, connector: undefined }),
}))
vi.mock('../../components/BroadcastNotification', () => ({
  useBroadcast: () => ({ addBroadcast: vi.fn(() => 'b-1'), updateBroadcast: vi.fn() }),
}))

import {
  buildSolanaGatewayDepositInstruction,
  getSolanaConfigForMode,
  parseSolanaUsdcAmount,
  SOLANA_GATEWAY_WALLET_PROGRAMS,
  SPL_TOKEN_PROGRAM_ID,
  withSolanaRpcFailover,
} from '../solanaWalletService'
import {
  isSolanaProviderAllowedInMode,
  resolveActiveSolanaSession,
} from '../../config/walletAuthPolicy'
import {
  completeSolanaRemoveFund,
  initiateSolanaRemoveFund,
  spendSolanaUnifiedBalance,
} from '../solanaGatewayService'
import { fetchGatewayBalancesData } from '../../hooks/useGatewayBalance'
import DepositPanel from '../../components/unified/DepositPanel'

// Valid base58 Solana public key (SystemProgram / deterministic test key)
const TEST_SOL_OWNER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const TEST_EVM_WALLET = '0x1111111111111111111111111111111111111111'

describe('Solana GatewayWallet deposit instruction & dual-mode config', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('resolves mainnet and testnet Solana RPC, USDC mint, and GatewayWallet program IDs', () => {
    const main = getSolanaConfigForMode('mainnet')
    const test = getSolanaConfigForMode('testnet')

    expect(main.chainKey).toBe('Solana')
    expect(main.gatewayWalletProgramId).toBe(SOLANA_GATEWAY_WALLET_PROGRAMS.mainnet)
    expect(main.usdcMint).toBe('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')

    expect(test.chainKey).toBe('Solana_Devnet')
    expect(test.gatewayWalletProgramId).toBe(SOLANA_GATEWAY_WALLET_PROGRAMS.testnet)
    expect(test.usdcMint).not.toBe(main.usdcMint)
  })

  it('parses valid USDC amounts to u64 subunits and rejects invalid inputs', () => {
    expect(parseSolanaUsdcAmount('12.345678')).toBe(12_345_678n)
    expect(parseSolanaUsdcAmount('100')).toBe(100_000_000n)
    expect(() => parseSolanaUsdcAmount('0')).toThrow()
    expect(() => parseSolanaUsdcAmount('-5')).toThrow()
    expect(() => parseSolanaUsdcAmount('1.1234567')).toThrow()
  })

  it('builds the exact 11-account Anchor deposit instruction matching the live Mainnet IDL', async () => {
    const ix = await buildSolanaGatewayDepositInstruction({
      ownerAddress: TEST_SOL_OWNER,
      amount: '12.5',
      mode: 'mainnet',
    })

    expect(ix.programId.toBase58()).toBe(SOLANA_GATEWAY_WALLET_PROGRAMS.mainnet)

    // 10-byte data: [22, 0] + u64 LE (12_500_000)
    expect(ix.data.length).toBe(10)
    expect(ix.data[0]).toBe(22)
    expect(ix.data[1]).toBe(0)
    const view = new DataView(ix.data.buffer, ix.data.byteOffset, ix.data.byteLength)
    expect(view.getBigUint64(2, true)).toBe(12_500_000n)

    // Exact 11 ordered accounts + signer/writable flags
    expect(ix.keys).toHaveLength(11)
    expect(ix.keys[0]).toMatchObject({ pubkey: new PublicKey(TEST_SOL_OWNER), isSigner: true, isWritable: true })
    expect(ix.keys[1]).toMatchObject({ pubkey: new PublicKey(TEST_SOL_OWNER), isSigner: true, isWritable: false })
    expect(ix.keys[2].isWritable).toBe(false) // gateway_wallet
    expect(ix.keys[3].isWritable).toBe(true) // owner_token_account
    expect(ix.keys[4].isWritable).toBe(true) // custody_token_account
    expect(ix.keys[5].isWritable).toBe(true) // deposit
    expect(ix.keys[6].isWritable).toBe(false) // depositor_denylist
    expect(ix.keys[7].pubkey.toBase58()).toBe(SPL_TOKEN_PROGRAM_ID)
    expect(ix.keys[8].pubkey.toBase58()).toBe(SystemProgram.programId.toBase58())
    expect(ix.keys[9].isWritable).toBe(false) // event_authority
    expect(ix.keys[10].pubkey.toBase58()).toBe(SOLANA_GATEWAY_WALLET_PROGRAMS.mainnet)
  })

  it('merges EVM and Solana mainnet Gateway balances into one unified total', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: any, init: any) => {
        const body = JSON.parse(String(init.body))
        const isSol = body.sources.every((s: any) => s.domain === 5)
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({
            token: 'USDC',
            balances: isSol
              ? [{ domain: 5, depositor: TEST_SOL_OWNER, balance: '30.500000' }]
              : [
                  { domain: 26, depositor: TEST_EVM_WALLET, balance: '70.000000' },
                  { domain: 6, depositor: TEST_EVM_WALLET, balance: '10.250000' },
                ],
          }),
        }
      })
    )

    const result = await fetchGatewayBalancesData(TEST_EVM_WALLET, 'mainnet', TEST_SOL_OWNER)
    expect(result.totalBalance).toBe('110.75')
    expect(result.balances.find((b) => b.chainKey === 'Solana')?.balance).toBe('30.50')
    expect(result.balances.find((b) => b.chainKey === 'Arc')?.balance).toBe('70.00')
    expect(result.balances.find((b) => b.chainKey === 'Base')?.balance).toBe('10.25')
  })

  it('renders DepositPanel for a Solflare Mainnet wallet with its live USDC balance', () => {
    const html = renderToStaticMarkup(
      React.createElement(DepositPanel, {
        walletAddress: '',
        walletConnected: false,
        activeAuthSource: null,
        walletBalances: {},
        walletBalancesLoading: false,
        walletBalancesFetching: false,
        walletBalancesReady: false,
        solanaAddress: TEST_SOL_OWNER,
        solanaProvider: 'solflare',
        solanaBalances: { sol: '1.2500', usdc: '45.00', isLoading: false },
        networkMode: 'mainnet',
        onRefetchWalletBalances: vi.fn(),
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      }) as any
    )

    expect(html).toContain('Solana')
    expect(html).toContain('45.00 USDC')
    expect(html).toContain('DEPOSIT USDC TO GATEWAY')
    expect(html).not.toContain('currently supported on Testnet only')
  })

  it('enforces Solflare-only Solana policy on Mainnet while keeping all providers on Testnet', () => {
    expect(isSolanaProviderAllowedInMode('solflare', 'mainnet')).toBe(true)
    expect(isSolanaProviderAllowedInMode('phantom', 'mainnet')).toBe(false)
    expect(isSolanaProviderAllowedInMode('backpack', 'mainnet')).toBe(false)
    expect(isSolanaProviderAllowedInMode('okx', 'mainnet')).toBe(false)
    expect(isSolanaProviderAllowedInMode('phantom', 'testnet')).toBe(true)
    expect(isSolanaProviderAllowedInMode('solflare', 'testnet')).toBe(true)

    // Non-Solflare sessions are paused (not exposed) on Mainnet
    const paused = resolveActiveSolanaSession(
      { isConnected: true, address: TEST_SOL_OWNER, providerName: 'phantom' },
      'mainnet'
    )
    expect(paused).toEqual({ address: '', providerName: 'phantom', isPausedForMode: true })

    // Solflare remains active on Mainnet
    const active = resolveActiveSolanaSession(
      { isConnected: true, address: TEST_SOL_OWNER, providerName: 'solflare' },
      'mainnet'
    )
    expect(active).toEqual({ address: TEST_SOL_OWNER, providerName: 'solflare', isPausedForMode: false })

    // DepositPanel must not expose Phantom balance/chain on Mainnet
    const blockedHtml = renderToStaticMarkup(
      React.createElement(DepositPanel, {
        walletAddress: '',
        walletConnected: false,
        activeAuthSource: null,
        walletBalances: {},
        walletBalancesLoading: false,
        walletBalancesFetching: false,
        walletBalancesReady: false,
        solanaAddress: TEST_SOL_OWNER,
        solanaProvider: 'phantom',
        solanaBalances: { sol: '1.2500', usdc: '45.00', isLoading: false },
        networkMode: 'mainnet',
        onRefetchWalletBalances: vi.fn(),
        onClose: vi.fn(),
        onSuccess: vi.fn(),
      }) as any
    )
    expect(blockedHtml).not.toContain('45.00 USDC')
  })

  it('provides ordered Mainnet Solana RPC fallbacks and fails over when primary RPC fails', async () => {
    const main = getSolanaConfigForMode('mainnet')
    expect(main.rpcUrls.length).toBeGreaterThanOrEqual(2)

    const attempts: string[] = []
    const value = await withSolanaRpcFailover(
      ['https://bad-rpc.example.com', 'https://good-rpc.example.com'],
      async (_conn, url) => {
        attempts.push(url)
        if (url.includes('bad-rpc')) throw new Error('403 Forbidden')
        return 'ok-from-fallback'
      }
    )

    expect(value).toBe('ok-from-fallback')
    expect(attempts).toEqual(['https://bad-rpc.example.com', 'https://good-rpc.example.com'])
  })

  it('refuses unsupported Solana providers on Mainnet in solanaGatewayService spend and recovery flows', async () => {
    await expect(
      spendSolanaUnifiedBalance({
        providerType: 'phantom',
        ownerAddress: TEST_SOL_OWNER,
        amount: '5.00',
        destinationChain: 'Arc',
        recipientAddress: TEST_EVM_WALLET,
        mode: 'mainnet',
      })
    ).rejects.toThrow(/Solflare/i)

    await expect(
      initiateSolanaRemoveFund({
        providerType: 'phantom',
        ownerAddress: TEST_SOL_OWNER,
        amount: '5.00',
        mode: 'mainnet',
      })
    ).rejects.toThrow(/Solflare/i)

    await expect(
      completeSolanaRemoveFund({
        providerType: 'phantom',
        ownerAddress: TEST_SOL_OWNER,
        mode: 'mainnet',
      })
    ).rejects.toThrow(/Solflare/i)
  })
})
