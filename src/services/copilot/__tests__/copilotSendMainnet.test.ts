import { describe, expect, it, vi, beforeEach } from 'vitest'
import { encodeAbiParameters, encodeEventTopics, parseUnits, type Hex } from 'viem'

const RECIPIENT = '0x2222222222222222222222222222222222222222'
const WALLET = '0x1111111111111111111111111111111111111111'
const TX_HASH = `0x${'c'.repeat(64)}` as Hex
const ARC_MAINNET_USDC = '0x3600000000000000000000000000000000000000'
const BASE_MAINNET_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'

const mocks = vi.hoisted(() => ({
  sendToken: vi.fn(),
  readContract: vi.fn(),
  getBalance: vi.fn(),
  getTransaction: vi.fn(),
  waitForTransactionReceipt: vi.fn(),
  getResilientPublicClient: vi.fn(),
  getEphemeralSessionAccount: vi.fn(),
  sendModularUserOperation: vi.fn(),
  resolveArcActualFeeUsdc: vi.fn(),
  addTransaction: vi.fn(),
}))

vi.mock('../../sendService', () => ({
  createViemAdapter: vi.fn().mockResolvedValue({}),
  sendToken: mocks.sendToken,
}))

vi.mock('../../rpc', () => ({
  getResilientPublicClient: mocks.getResilientPublicClient,
}))

vi.mock('../../sessionEnclaveService', () => ({
  getEphemeralSessionAccount: mocks.getEphemeralSessionAccount,
  fetchEnclaveUsdcBalance: vi.fn().mockResolvedValue(1000),
}))

vi.mock('../../modularWalletService', () => ({
  sendModularUserOperation: mocks.sendModularUserOperation,
  createModularUsdcTransferCall: vi.fn(),
  getStoredMscaAddress: () => WALLET,
}))

vi.mock('../../arcGasService', async (original) => ({
  ...(await original<typeof import('../../arcGasService')>()),
  resolveArcActualFeeUsdc: mocks.resolveArcActualFeeUsdc,
}))

vi.mock('../../../utils/history', () => ({
  addTransaction: mocks.addTransaction,
}))

vi.mock('../../tokenPriceService', () => ({
  tokenAmountToUsd: (_sym: string, amount: number) => amount,
  getLiveTokenPrices: vi.fn().mockResolvedValue({ USDC: 1, EURC: 1.08 }),
  normalizeTokenSymbol: (s: string) => s.toUpperCase(),
  DEFAULT_TOKEN_PRICES: { USDC: 1 },
}))

import { ERC20_TRANSFER_EVENT_ABI, isCopilotActionAllowedInMode } from '../copilotCommon'
import { executeCopilotSendAction } from '../copilotSendAction'
import { parseLocalIntentFallback } from '../../llmService'

function buildTransferReceipt(tokenAddress: string, amount: string) {
  const topics = encodeEventTopics({
    abi: ERC20_TRANSFER_EVENT_ABI,
    eventName: 'Transfer',
    args: {
      from: WALLET as `0x${string}`,
      to: RECIPIENT as `0x${string}`,
    },
  })
  const data = encodeAbiParameters([{ type: 'uint256' }], [parseUnits(amount, 6)])
  return {
    transactionHash: TX_HASH,
    status: 'success',
    logs: [{ address: tokenAddress, data, topics }],
  }
}

describe('Phase 2 Ask Arco Mainnet Bridge & Send', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.readContract.mockResolvedValue(parseUnits('100', 6))
    mocks.getResilientPublicClient.mockReturnValue({
      readContract: mocks.readContract,
      getBalance: mocks.getBalance,
      getTransaction: mocks.getTransaction,
      getGasPrice: async () => 1_000_000_000n,
      waitForTransactionReceipt: mocks.waitForTransactionReceipt,
    })
    mocks.sendToken.mockResolvedValue({ txHash: TX_HASH })
    mocks.resolveArcActualFeeUsdc.mockResolvedValue({
      feeUsdc: 0.0004,
      baseFeeUsdcExact: '0.0003',
      priorityFeeUsdcExact: '0.0001',
    })
  })

  it('allows bridge, send, and swap on Mainnet while keeping Vault/LP/Claim/Batch Send blocked', () => {
    expect(isCopilotActionAllowedInMode('interactive_bridge', 'mainnet')).toBe(true)
    expect(isCopilotActionAllowedInMode('bridge', 'mainnet')).toBe(true)
    expect(isCopilotActionAllowedInMode('interactive_send', 'mainnet')).toBe(true)
    expect(isCopilotActionAllowedInMode('send', 'mainnet')).toBe(true)
    expect(isCopilotActionAllowedInMode('interactive_swap', 'mainnet')).toBe(true)

    expect(isCopilotActionAllowedInMode('interactive_deposit', 'mainnet')).toBe(false)
    expect(isCopilotActionAllowedInMode('interactive_lp_deposit', 'mainnet')).toBe(false)
    expect(isCopilotActionAllowedInMode('interactive_lp_remove', 'mainnet')).toBe(false)
    expect(isCopilotActionAllowedInMode('interactive_claim_fees', 'mainnet')).toBe(false)
    expect(isCopilotActionAllowedInMode('interactive_batch_send', 'mainnet')).toBe(false)

    expect(isCopilotActionAllowedInMode('interactive_swap', 'testnet')).toBe(true)
  })

  it('blocks Testnet chains and non-Arc memos when executing Send on Mainnet', async () => {
    const testnetChainRes = await executeCopilotSendAction(
      {
        actionPayload: {
          type: 'interactive_send',
          title: 'Send 5 USDC',
          data: { amount: 5, tokenSymbol: 'USDC', recipient: RECIPIENT, chain: 'Base_Sepolia' },
        },
        activeWallet: WALLET,
        provider: {},
        networkMode: 'mainnet',
        startTime: Date.now(),
      },
      { isActive: false }
    )
    expect(testnetChainRes.status).toBe('FAILED')
    expect(mocks.sendToken).not.toHaveBeenCalled()

    const baseMemoRes = await executeCopilotSendAction(
      {
        actionPayload: {
          type: 'interactive_send',
          title: 'Send 5 USDC',
          data: { amount: 5, tokenSymbol: 'USDC', recipient: RECIPIENT, chain: 'Base', memo: 'inv-1' },
        },
        activeWallet: WALLET,
        provider: {},
        networkMode: 'mainnet',
        startTime: Date.now(),
      },
      { isActive: false }
    )
    expect(baseMemoRes.status).toBe('FAILED')
    expect(baseMemoRes.title).toBe('Memo Not Supported')
    expect(mocks.sendToken).not.toHaveBeenCalled()
  })

  it('executes Mainnet Arc & Base sends via EOA only, skipping enclave and passkey', async () => {
    mocks.waitForTransactionReceipt.mockResolvedValueOnce(buildTransferReceipt(ARC_MAINNET_USDC, '12'))
    const arcRes = await executeCopilotSendAction(
      {
        actionPayload: {
          type: 'interactive_send',
          title: 'Send 12 USDC',
          data: { amount: 12, tokenSymbol: 'USDC', recipient: RECIPIENT },
        },
        activeWallet: WALLET,
        activeMsca: WALLET,
        provider: {},
        networkMode: 'mainnet',
        startTime: Date.now(),
      },
      { isActive: true }
    )

    expect(arcRes.status).toBe('SUCCESS')
    expect(arcRes.networkMode).toBe('mainnet')
    expect(arcRes.fromChain).toBe('Arc')
    expect(arcRes.explorerUrl).toBe(`https://explorer.arc.io/tx/${TX_HASH}`)
    expect(mocks.getEphemeralSessionAccount).not.toHaveBeenCalled()
    expect(mocks.sendModularUserOperation).not.toHaveBeenCalled()
    expect(mocks.sendToken).toHaveBeenCalledWith(expect.anything(), 'Arc', 'USDC', RECIPIENT, '12')
    expect(mocks.addTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ sourceChain: 'Arc', networkMode: 'mainnet' })
    )

    mocks.waitForTransactionReceipt.mockResolvedValueOnce(buildTransferReceipt(BASE_MAINNET_USDC, '7.5'))
    const baseRes = await executeCopilotSendAction(
      {
        actionPayload: {
          type: 'interactive_send',
          title: 'Send 7.5 USDC',
          data: { amount: 7.5, tokenSymbol: 'USDC', recipient: RECIPIENT, chain: 'Base' },
        },
        activeWallet: WALLET,
        provider: {},
        networkMode: 'mainnet',
        startTime: Date.now(),
      },
      { isActive: false }
    )
    expect(baseRes.status).toBe('SUCCESS')
    expect(baseRes.fromChain).toBe('Base')
    expect(baseRes.explorerUrl).toBe(`https://basescan.org/tx/${TX_HASH}`)
    expect(baseRes.actualGasUsdc).toBeNull()
  })

  it('refuses EOA Send before wallet signing when on-chain balance is insufficient', async () => {
    mocks.readContract.mockResolvedValueOnce(parseUnits('2', 6))
    const res = await executeCopilotSendAction(
      {
        actionPayload: {
          type: 'interactive_send',
          title: 'Send 10 USDC',
          data: { amount: 10, tokenSymbol: 'USDC', recipient: RECIPIENT, chain: 'Base' },
        },
        activeWallet: WALLET,
        provider: {},
        networkMode: 'mainnet',
        startTime: Date.now(),
      },
      { isActive: false }
    )
    expect(res.status).toBe('FAILED')
    expect(res.title).toBe('Insufficient Balance')
    expect(mocks.sendToken).not.toHaveBeenCalled()
  })

  describe('native ETH', () => {
    const run = (data: Record<string, unknown> = {}, context: Record<string, unknown> = {}) => executeCopilotSendAction({
      actionPayload: { type: 'interactive_send', title: '', data: { amount: 0.001, tokenSymbol: 'ETH', recipient: RECIPIENT, chain: 'Ethereum', ...data } },
      activeWallet: WALLET, provider: {}, networkMode: 'mainnet', startTime: Date.now(), ...context,
    } as any, { isActive: false })
    const payment = { from: WALLET, to: RECIPIENT, value: parseUnits('0.001', 18) }
    beforeEach(() => {
      mocks.getBalance.mockResolvedValue(parseUnits('1', 18))
      mocks.waitForTransactionReceipt.mockResolvedValue({ transactionHash: TX_HASH, status: 'success', logs: [] })
      mocks.getTransaction.mockResolvedValue(payment)
    })

    it('sends the coin the card shows, never WETH', async () => {
      expect(await run()).toMatchObject({ status: 'SUCCESS', fromToken: 'ETH', fromChain: 'Ethereum', amountIn: 0.001 })
      expect(mocks.sendToken).toHaveBeenCalledWith(expect.anything(), 'Ethereum', 'ETH', RECIPIENT, '0.001')
      expect(mocks.readContract).not.toHaveBeenCalled()
      expect(mocks.addTransaction).toHaveBeenCalledWith(expect.objectContaining({ tokenSymbol: 'ETH', amount: '0.001' }))

      mocks.readContract.mockResolvedValue(parseUnits('1', 18))
      await run({ tokenSymbol: 'WETH' })
      expect(mocks.sendToken).toHaveBeenLastCalledWith(expect.anything(), 'Ethereum', 'WETH', RECIPIENT, '0.001')
    })

    it('needs the network fee on top of the amount before it asks the wallet', async () => {
      mocks.getBalance.mockResolvedValue(payment.value)
      expect(await run()).toMatchObject({ status: 'FAILED', title: 'Insufficient Balance' })
      expect(mocks.sendToken).not.toHaveBeenCalled()
    })

    it.each([['recipient', { to: WALLET }], ['amount', { value: 1n }], ['sender', { from: RECIPIENT }]])('reports no success when the %s differs', async (_field, change) => {
      mocks.getTransaction.mockResolvedValue({ ...payment, ...change })
      expect(await run()).toMatchObject({ status: 'FAILED', title: 'Transfer Not Verified' })
      expect(mocks.addTransaction).not.toHaveBeenCalled()
    })

    it('stays pending with its hash when the transaction cannot be read back', async () => {
      mocks.getTransaction.mockRejectedValue(new Error('rpc'))
      expect(await run()).toMatchObject({ status: 'PENDING', txHash: TX_HASH })
    })

    it('is refused where the network has no native ETH', async () => {
      expect(await run({ chain: 'Polygon' })).toMatchObject({ status: 'FAILED', title: 'Unsupported Token' })
      expect(mocks.sendToken).not.toHaveBeenCalled()
    })

    it('asks a Circle Wallet for the native coin with an empty token address', async () => {
      const executeUcwTransfer = vi.fn().mockResolvedValue({ success: true, txHash: TX_HASH })
      const ucwHandlers = { authSource: 'ucw', executeUcwTransfer }
      expect(await run({ chain: 'Base_Sepolia' }, { networkMode: 'testnet', ucwHandlers })).toMatchObject({ status: 'SUCCESS', fromToken: 'ETH' })
      expect(executeUcwTransfer).toHaveBeenCalledWith(expect.objectContaining({ tokenAddress: '', tokenSymbol: 'ETH', amount: '0.001', blockchain: 'BASE-SEPOLIA' }))
    })

    it.each(['ETH', 'USDC'])('never spends %s on Arc from a passkey wallet when the card names another network', async (tokenSymbol) => {
      const passkey = { networkMode: 'testnet', activeMsca: WALLET, ucwHandlers: { authSource: 'passkey' } }
      expect(await run({ chain: 'Base_Sepolia', tokenSymbol }, passkey)).toMatchObject({ status: 'FAILED', title: 'Network Not Supported' })
      expect(mocks.sendModularUserOperation).not.toHaveBeenCalled()
    })
  })

  it('parses Mainnet bridge intents with Mainnet defaults and prepares no card for a testnet name', () => {
    const baseBridge = parseLocalIntentFallback(
      'bridge 25 USDC to base',
      WALLET,
      undefined,
      undefined,
      undefined,
      undefined,
      'mainnet'
    )
    expect(baseBridge.actionPayload?.data?.fromChain).toBe('Arc')
    expect(baseBridge.actionPayload?.data?.toChain).toBe('Base')
    expect(baseBridge.actionPayload?.data?.networkMode).toBe('mainnet')

    const sepoliaBridge = parseLocalIntentFallback(
      'bridge 25 USDC to ethereum sepolia',
      WALLET,
      undefined,
      undefined,
      undefined,
      undefined,
      'mainnet'
    )
    expect(sepoliaBridge.actionPayload).toBeUndefined()
    expect(sepoliaBridge.message.toLowerCase()).toContain('sepolia')
  })
})
