import { afterEach, describe, expect, it, vi } from 'vitest'

const listWalletsMock = vi.fn()
const createTransactionMock = vi.fn()
const createContractExecutionChallengeMock = vi.fn()
const getWalletTokenBalanceMock = vi.fn()
const getUserChallengeMock = vi.fn()
const getTransactionMock = vi.fn()

vi.mock('@circle-fin/user-controlled-wallets', () => ({
  initiateUserControlledWalletsClient: () => ({
    listWallets: listWalletsMock,
    createTransaction: createTransactionMock,
    createUserTransactionContractExecutionChallenge: createContractExecutionChallengeMock,
    getWalletTokenBalance: getWalletTokenBalanceMock,
    getUserChallenge: getUserChallengeMock,
    getTransaction: getTransactionMock,
  }),
}))

import { POST } from '../_routes/ucw.js'

describe('api/ucw createTransfer Mainnet guards', () => {
  const originalMainnetKey = process.env.CIRCLE_MAINNET_API_KEY

  afterEach(() => {
    vi.restoreAllMocks()
    listWalletsMock.mockReset()
    createTransactionMock.mockReset()
    createContractExecutionChallengeMock.mockReset()
    getWalletTokenBalanceMock.mockReset()
    getUserChallengeMock.mockReset()
    getTransactionMock.mockReset()
    if (originalMainnetKey === undefined) delete process.env.CIRCLE_MAINNET_API_KEY
    else process.env.CIRCLE_MAINNET_API_KEY = originalMainnetKey
  })

  it('returns 409 NO_WALLET_FOR_BLOCKCHAIN instead of falling back to another chain wallet', async () => {
    process.env.CIRCLE_MAINNET_API_KEY = 'LIVE_API_KEY:test:secret'
    listWalletsMock.mockResolvedValue({
      data: {
        wallets: [
          { id: 'eth-wallet-1', address: '0x1111111111111111111111111111111111111111', blockchain: 'ETH' },
        ],
      },
    })

    const req = new Request('http://localhost:3000/api/ucw?action=createTransfer&networkMode=mainnet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userToken: 'secret-user-token-never-log',
        destinationAddress: '0x2222222222222222222222222222222222222222',
        amount: '1.00',
        blockchain: 'BASE',
        tokenSymbol: 'USDC',
        networkMode: 'mainnet',
      }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(409)
    expect(body.code).toBe('NO_WALLET_FOR_BLOCKCHAIN')
    expect(createTransactionMock).not.toHaveBeenCalled()
  })

  it('never logs userToken when creating a transfer challenge', async () => {
    process.env.CIRCLE_MAINNET_API_KEY = 'LIVE_API_KEY:test:secret'
    listWalletsMock.mockResolvedValue({
      data: {
        wallets: [
          { id: 'base-wallet-1', address: '0x1111111111111111111111111111111111111111', blockchain: 'BASE' },
        ],
      },
    })
    getWalletTokenBalanceMock.mockResolvedValue({ data: { tokenBalances: [] } })
    createTransactionMock.mockResolvedValue({ data: { challengeId: 'ch-123' } })

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const secretToken = 'secret-live-user-token-xyz987'

    const req = new Request('http://localhost:3000/api/ucw?action=createTransfer&networkMode=mainnet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userToken: secretToken,
        destinationAddress: '0x2222222222222222222222222222222222222222',
        amount: '1.00',
        blockchain: 'BASE',
        tokenSymbol: 'USDC',
        networkMode: 'mainnet',
      }),
    })

    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(createTransactionMock).toHaveBeenCalledTimes(1)

    const allLogged = logSpy.mock.calls.map((args) => JSON.stringify(args)).join('\n')
    expect(allLogged).not.toContain(secretToken)
  })

  it('returns Base58 Solana txHash from pollTransactionHash and fetches SOL wallet balances', async () => {
    process.env.CIRCLE_MAINNET_API_KEY = 'LIVE_API_KEY:test:secret'
    const solSig = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
    getUserChallengeMock.mockResolvedValue({ data: { challenge: { correlationIds: ['tx-sol-1'] } } })
    getTransactionMock.mockResolvedValue({
      data: {
        transaction: {
          id: 'tx-sol-1',
          txHash: solSig,
          state: 'CONFIRMED',
          blockchain: 'SOL',
          operation: 'TRANSFER',
        },
      },
    })

    const pollReq = new Request('http://localhost:3000/api/ucw?action=pollTransactionHash&networkMode=mainnet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userToken: 'tok-sol',
        challengeId: 'ch-sol',
        blockchain: 'SOL',
        networkMode: 'mainnet',
      }),
    })
    const pollRes = await POST(pollReq)
    const pollBody = await pollRes.json()
    expect(pollRes.status).toBe(200)
    expect(pollBody.txHash).toBe(solSig)

    listWalletsMock.mockResolvedValue({
      data: {
        wallets: [{ id: 'sol-wallet-1', address: 'So11111111111111111111111111111111111111112', blockchain: 'SOL' }],
      },
    })
    getWalletTokenBalanceMock.mockResolvedValue({
      data: {
        tokenBalances: [{ token: { symbol: 'USDC', tokenAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' }, amount: '25.5' }],
      },
    })

    const balReq = new Request('http://localhost:3000/api/ucw?action=getWalletBalances&networkMode=mainnet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userToken: 'tok-sol', blockchain: 'SOL', networkMode: 'mainnet' }),
    })
    const balRes = await POST(balReq)
    const balBody = await balRes.json()
    expect(balRes.status).toBe(200)
    expect(balBody.exists).toBe(true)
    expect(balBody.balances).toHaveLength(1)
  })

  it('forwards validated feeLevel (LOW / MEDIUM / HIGH) on createContractExecution and defaults invalid values to MEDIUM', async () => {
    const originalTestnetKey = process.env.CIRCLE_TESTNET_API_KEY
    process.env.CIRCLE_TESTNET_API_KEY = 'TEST_API_KEY:test:secret'
    try {
      listWalletsMock.mockResolvedValue({
        data: {
          wallets: [
            { id: 'arc-wallet-1', address: '0x1111111111111111111111111111111111111111', blockchain: 'ARC-TESTNET' },
          ],
        },
      })
      createContractExecutionChallengeMock.mockResolvedValue({ data: { challengeId: 'ch-exec-1' } })

      const cases: Array<{ input?: string; expected: 'LOW' | 'MEDIUM' | 'HIGH' }> = [
        { input: 'LOW', expected: 'LOW' },
        { input: 'HIGH', expected: 'HIGH' },
        { input: 'high', expected: 'HIGH' },
        { input: 'INVALID', expected: 'MEDIUM' },
        { input: undefined, expected: 'MEDIUM' },
      ]

      for (const { input, expected } of cases) {
        createContractExecutionChallengeMock.mockClear()
        const req = new Request('http://localhost:3000/api/ucw?action=createContractExecution&networkMode=testnet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userToken: 'tok-exec',
            contractAddress: '0x2222222222222222222222222222222222222222',
            callData: '0x12345678',
            blockchain: 'ARC-TESTNET',
            ...(input !== undefined ? { feeLevel: input } : {}),
            networkMode: 'testnet',
          }),
        })
        const res = await POST(req)
        expect(res.status).toBe(200)
        expect(createContractExecutionChallengeMock).toHaveBeenCalledWith(
          expect.objectContaining({
            fee: {
              type: 'level',
              config: { feeLevel: expected },
            },
          })
        )
      }
    } finally {
      if (originalTestnetKey === undefined) delete process.env.CIRCLE_TESTNET_API_KEY
      else process.env.CIRCLE_TESTNET_API_KEY = originalTestnetKey
    }
  })
})
