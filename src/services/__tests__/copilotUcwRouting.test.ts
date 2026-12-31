// src/services/__tests__/copilotUcwRouting.test.ts
// Verifies that Ask Arco routes transactions through the Circle UCW executors when UCW is the
// active auth source, and never silently signs from a passkey/session/injected EOA wallet.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { executeDirectCopilotAction } from '../copilotExecutionService'
import { executeBridge } from '../bridgeService'
import {
  sendModularUserOperation,
  createModularUsdcTransferCall,
  getModularPublicClient,
  getStoredMscaAddress,
} from '../modularWalletService'
import { sendToken } from '../sendService'
import { sendTokenWithMemo } from '../memoService'
import { deductSessionSpend, getSessionKeyConfig } from '../sessionKeyService'
import { readSessionSpendLedger } from '../sessionSpendLedger'
import { MEMO_ABI, MEMO_CONTRACT_ADDRESS } from '../../config/memoConfig'
import { addTransaction } from '../../utils/history'
import { executeSwap, getSwapEstimate } from '../swapService'
import { ARC_TOKENS } from '../../config/arcChain'
import {
  POOL_CONTRACTS,
  STABLE_SWAP_ABI,
  POOL_VERSION_V4,
  POOL_DEFAULT_SLIPPAGE_BPS,
  poolMinOut,
} from '../../config/poolsConfig'
import { encodeAbiParameters, encodeEventTopics, encodeFunctionData, parseUnits, decodeFunctionData } from 'viem'
import { getResilientPublicClient } from '../rpc'
import { resolveArcNativeRoute } from '../swapService'

vi.mock('../modularWalletService', () => ({
  getStoredMscaAddress: vi.fn(() => ''),
  sendModularUserOperation: vi.fn(),
  createModularUsdcTransferCall: vi.fn(),
  getModularPublicClient: vi.fn(),
  arcTestnetChain: { id: 5042002, name: 'Arc Testnet' },
}))

vi.mock('../sendService', () => ({
  createViemAdapter: vi.fn(),
  createHeadlessSessionAdapter: vi.fn(),
  sendToken: vi.fn(),
}))

vi.mock('../memoService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../memoService')>()
  return {
    ...actual,
    sendTokenWithMemo: vi.fn(),
  }
})

vi.mock('../swapService', () => ({
  getSwapEstimate: vi.fn(),
  executeSwap: vi.fn(),
  resolveArcNativeRoute: vi.fn(),
}))

vi.mock('../rpc', () => ({
  getResilientPublicClient: vi.fn(() => ({
    getBalance: vi.fn().mockResolvedValue(100_000_000n),
    readContract: vi.fn().mockResolvedValue(100_000_000_000n),
    waitForTransactionReceipt: vi.fn().mockResolvedValue({
      transactionHash: TX_HASH,
      status: 'success',
      gasUsed: 21_000n,
      effectiveGasPrice: 20_000_000_000n,
    }),
  })),
}))
vi.mock('../bridgeService', () => ({ executeBridge: vi.fn() }))
vi.mock('../bridgeUcwService', () => ({ executeUcwBridgeTransfer: vi.fn() }))
vi.mock('../../utils/history', () => ({ addTransaction: vi.fn() }))
vi.mock('../../utils/poolVolumeUtils', () => ({ recordClientSwapVolume: vi.fn() }))

vi.mock('../sessionKeyService', () => ({
  getSessionKeyConfig: vi.fn(() => ({
    isActive: false,
    autoExecute: false,
    ephemeralPrivateKey: undefined,
    expiresAt: Date.now() + 3_600_000,
    maxSpendUsdc: 100,
    spentUsdc: 0,
    maxPerTxUsdc: 50,
    allowedActions: [],
  })),
  verifySessionLimits: vi.fn(() => ({ allowed: false, reason: 'Session inactive' })),
  deductSessionSpend: vi.fn(),
}))

const UCW_WALLET = '0x1111111111111111111111111111111111111111'
const RECIPIENT = '0x5f8f4cc0403332fc9c22a23222ddb9b267bf2e70'
const TX_HASH = `0x${'a'.repeat(64)}`
const TRANSFER_ABI = [{
  type: 'event', name: 'Transfer',
  inputs: [
    { type: 'address', indexed: true, name: 'from' },
    { type: 'address', indexed: true, name: 'to' },
    { type: 'uint256', indexed: false, name: 'value' },
  ],
}] as const

function mockConfirmedTransfer(tokenSymbol = 'USDC', amount = '10') {
  const decimals = tokenSymbol === 'cirBTC' ? 8 : 6
  const tokenAddress = ARC_TOKENS[tokenSymbol as keyof typeof ARC_TOKENS]
  const topics = encodeEventTopics({ abi: TRANSFER_ABI, eventName: 'Transfer', args: { from: UCW_WALLET as `0x${string}`, to: RECIPIENT as `0x${string}` } })
  const data = encodeAbiParameters([{ type: 'uint256' }], [parseUnits(amount, decimals)])
  vi.mocked(getResilientPublicClient).mockReturnValue({
    readContract: vi.fn().mockResolvedValue(100_000_000_000n),
    waitForTransactionReceipt: vi.fn().mockResolvedValue({ transactionHash: TX_HASH, status: 'success', logs: [{ address: tokenAddress, topics, data }] }),
  } as any)
}

const SWAPPED_ABI = [{
  type: 'event', name: 'Swapped',
  inputs: [
    { type: 'address', indexed: true, name: 'user' },
    { type: 'address', indexed: false, name: 'tokenIn' },
    { type: 'uint256', indexed: false, name: 'amountIn' },
    { type: 'uint256', indexed: false, name: 'amountOut' },
  ],
}] as const

function mockConfirmedSwapOutput(amountOut: string) {
  const route = {
    poolAddress: POOL_CONTRACTS.STABLE_SWAP_POOL,
    tokenInAddr: POOL_CONTRACTS.USDC,
    tokenOutAddr: POOL_CONTRACTS.EURC,
    decIn: 6,
    decOut: 6,
  }
  vi.mocked(resolveArcNativeRoute).mockReturnValue(route as any)
  const topics = encodeEventTopics({ abi: SWAPPED_ABI, eventName: 'Swapped', args: { user: UCW_WALLET as `0x${string}` } })
  const data = encodeAbiParameters(
    [{ type: 'address' }, { type: 'uint256' }, { type: 'uint256' }],
    [POOL_CONTRACTS.USDC, parseUnits('10', 6), parseUnits(amountOut, 6)]
  )
  vi.mocked(getResilientPublicClient).mockReturnValue({
    readContract: vi.fn().mockResolvedValue(100_000_000_000n),
    waitForTransactionReceipt: vi.fn().mockResolvedValue({
      transactionHash: TX_HASH,
      status: 'success',
      logs: [{ address: POOL_CONTRACTS.STABLE_SWAP_POOL, topics, data }],
    }),
  } as any)
}

const DEPOSIT_ABI = [{
  type: 'event', name: 'Deposit',
  inputs: [
    { name: 'sender', type: 'address', indexed: true },
    { name: 'owner', type: 'address', indexed: true },
    { name: 'assets', type: 'uint256', indexed: false },
    { name: 'shares', type: 'uint256', indexed: false },
  ],
}] as const

function mockConfirmedDeposit(amount = '1') {
  const topics = encodeEventTopics({
    abi: DEPOSIT_ABI,
    eventName: 'Deposit',
    args: { sender: UCW_WALLET as `0x${string}`, owner: UCW_WALLET as `0x${string}` },
  })
  const data = encodeAbiParameters(
    [{ type: 'uint256' }, { type: 'uint256' }],
    // Vault shares have 9 decimals and are worth more than 1 USDC each (measured 2026-12-25).
    [parseUnits(amount, 6), (parseUnits(amount, 9) * 941_730n) / 1_000_000n]
  )
  vi.mocked(getResilientPublicClient).mockReturnValue({
    readContract: vi.fn().mockImplementation((params: any) => {
      if (params.functionName === 'allowance') return Promise.resolve(0n)
      if (params.functionName === 'balanceOf') return Promise.resolve(100_000_000_000n)
      return Promise.resolve(100_000_000_000n)
    }),
    waitForTransactionReceipt: vi.fn().mockResolvedValue({
      transactionHash: TX_HASH,
      status: 'success',
      gasUsed: 42_000n,
      effectiveGasPrice: 20_000_000_000n,
      logs: [{ address: POOL_CONTRACTS.YIELD_VAULT, topics, data }],
    }),
  } as any)
}

describe('Ask Arco → Circle UCW routing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getStoredMscaAddress).mockReturnValue('')
    vi.mocked(getSessionKeyConfig).mockReturnValue({
      isActive: false,
      autoExecute: false,
      ephemeralPrivateKey: undefined,
      expiresAt: Date.now() + 3_600_000,
      maxSpendUsdc: 100,
      spentUsdc: 0,
      maxPerTxUsdc: 50,
      allowedActions: [],
    } as any)
    vi.mocked(getModularPublicClient).mockReturnValue({
      getTransactionReceipt: vi.fn().mockResolvedValue({
        transactionHash: TX_HASH,
        status: 'success',
        gasUsed: 21_000n,
        effectiveGasPrice: 20_000_000_000n,
      }),
    } as any)
    vi.mocked(getResilientPublicClient).mockReturnValue({
      getBalance: vi.fn().mockResolvedValue(100_000_000n),
      readContract: vi.fn().mockResolvedValue(100_000_000_000n),
      waitForTransactionReceipt: vi.fn().mockResolvedValue({
        transactionHash: TX_HASH,
        status: 'success',
        logs: [],
      }),
    } as any)
    vi.unstubAllGlobals()
  })

  it('executes a send through executeUcwTransfer instead of the passkey/session path', async () => {
    mockConfirmedTransfer()
    const executeUcwTransfer = vi.fn().mockResolvedValue({ success: true, txHash: TX_HASH })

    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_send',
        title: '',
        data: { recipient: RECIPIENT, amount: 10, tokenSymbol: 'USDC' },
      },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw', executeUcwTransfer, executeUcwContract: vi.fn() }
    )

    expect(receipt.status).toBe('SUCCESS')
    expect(receipt.txHash).toBe(TX_HASH)
    // Gas is omitted when the fee RPC cannot provide receipt gas fields; no estimate is reported as paid.
    expect(receipt.actualGasUsdc).toBeNull()
    expect(receipt.gasUsdc).toBe(0)
    expect(executeUcwTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        destinationAddress: RECIPIENT,
        amount: '10',
        tokenSymbol: 'USDC',
        tokenAddress: '', // Arc Testnet native USDC
        blockchain: 'ARC-TESTNET',
      })
    )
    expect(sendModularUserOperation).not.toHaveBeenCalled()
  })

  it('fails clearly instead of falling back to window.ethereum when UCW handlers are missing', async () => {
    vi.stubGlobal('window', { ethereum: { request: vi.fn() } })

    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_send',
        title: '',
        data: { recipient: RECIPIENT, amount: 10, tokenSymbol: 'USDC' },
      },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw' }
    )

    expect(receipt.status).toBe('FAILED')
    expect(receipt.errorMessage).toContain('Circle UCW')
    expect(sendToken).not.toHaveBeenCalled()
    expect(sendModularUserOperation).not.toHaveBeenCalled()
  })

  it.each([10, 50, 100, 200])('keeps %s bps and exact card minimum across UCW, EOA and passkey', async slippageBps => {
    const minimum = ((9_500_000n * BigInt(10000 - slippageBps)) / 10000n).toString()
    const minReceived = `${minimum.slice(0, -6)}.${minimum.slice(-6)}`
    const action = { type: 'interactive_swap' as const, title: '', data: { fromToken: 'USDC', toToken: 'EURC', amount: 10, slippageBps, minReceived } }
    for (const mode of ['ucw', 'evm', 'passkey'] as const) {
      vi.mocked(executeSwap).mockClear()
      vi.mocked(sendModularUserOperation).mockClear()
      mockConfirmedSwapOutput('9.5')
      vi.mocked(getSwapEstimate).mockResolvedValue({ estimatedOutput: '9.5', stopLimit: minReceived, rate: '0.95', fees: [] })
      vi.mocked(executeSwap).mockResolvedValue({ status: 'DONE', sourceTxHash: TX_HASH })
      vi.mocked(getStoredMscaAddress).mockReturnValue(mode === 'passkey' ? UCW_WALLET : '')
      vi.mocked(sendModularUserOperation).mockResolvedValue({ success: true, txHash: TX_HASH })
      const receipt = await executeDirectCopilotAction(action, UCW_WALLET, mode === 'evm' ? { request: vi.fn() } : undefined, undefined,
        mode === 'ucw' ? { authSource: 'ucw', executeUcwContract: vi.fn() } : undefined)
      expect(receipt.status).toBe('SUCCESS')
      expect(getSwapEstimate).toHaveBeenCalledWith(expect.objectContaining({ slippageBps }))
      if (mode === 'passkey') {
        const call = vi.mocked(sendModularUserOperation).mock.calls[0][0].calls[1]
        if (!call.data) throw new Error('Missing swap calldata')
        const decoded = decodeFunctionData({ abi: STABLE_SWAP_ABI, data: call.data })
        expect(decoded.args?.[3]).toBe(BigInt(minimum))
        expect(executeSwap).not.toHaveBeenCalled()
      } else {
        expect(executeSwap).toHaveBeenCalledWith(expect.objectContaining({ slippageBps, minimumOutput: minReceived }))
        expect(sendModularUserOperation).not.toHaveBeenCalled()
      }
    }
  })

  it.each(['ucw', 'evm', 'passkey'] as const)('rejects a worse refresh before %s signing', async mode => {
    mockConfirmedSwapOutput('9.5')
    vi.mocked(getSwapEstimate).mockResolvedValue({ estimatedOutput: '9', stopLimit: '8.91', rate: '0.9', fees: [] })
    vi.mocked(getStoredMscaAddress).mockReturnValue(mode === 'passkey' ? UCW_WALLET : '')
    const receipt = await executeDirectCopilotAction({ type: 'interactive_swap', title: '', data: {
      fromToken: 'USDC', toToken: 'EURC', amount: 10, slippageBps: 100, minReceived: '9.405',
    } }, UCW_WALLET, mode === 'evm' ? { request: vi.fn() } : undefined, undefined,
      mode === 'ucw' ? { authSource: 'ucw', executeUcwContract: vi.fn() } : undefined)
    expect(receipt.status).toBe('FAILED')
    expect(receipt.errorMessage).toContain('approved minimum')
    expect(executeSwap).not.toHaveBeenCalled()
    expect(sendModularUserOperation).not.toHaveBeenCalled()
  })

  it('reports the exact output from the matching successful on-chain swap event, not the quote', async () => {
    mockConfirmedSwapOutput('9.42')
    vi.mocked(getSwapEstimate).mockResolvedValue({
      estimatedOutput: '9.5',
      rate: '0.95',
      stopLimit: '0',
      fees: [],
    })
    vi.mocked(executeSwap).mockResolvedValue({ status: 'DONE', sourceTxHash: TX_HASH })
    const executeUcwContract = vi.fn()

    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_swap',
        title: '',
        data: { fromToken: 'USDC', toToken: 'EURC', amount: 10, slippageBps: 100, minReceived: '9.405' },
      },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw', executeUcwContract }
    )

    expect(receipt.status).toBe('SUCCESS')
    expect(receipt.txHash).toBe(TX_HASH)
    expect(receipt.amountOut).toBe(9.42)
    expect(receipt.amountOut).not.toBe(9.5)
    expect(executeSwap).toHaveBeenCalledWith(
      expect.objectContaining({
        authSource: 'ucw',
        executeUcwContract,
        recipientAddress: UCW_WALLET,
      })
    )
    expect(sendModularUserOperation).not.toHaveBeenCalled()
  })

  it('uses EOA swap output and fee from receipt evidence rather than its quote or synthetic gas', async () => {
    mockConfirmedSwapOutput('9.42')
    vi.mocked(getSwapEstimate).mockResolvedValue({ estimatedOutput: '9.5', rate: '0.95', stopLimit: '0', fees: [] })
    vi.mocked(executeSwap).mockResolvedValue({ status: 'DONE', sourceTxHash: TX_HASH })

    const receipt = await executeDirectCopilotAction(
      { type: 'interactive_swap', title: '', data: { fromToken: 'USDC', toToken: 'EURC', amount: 10, slippageBps: 100, minReceived: '9.405' } },
      UCW_WALLET,
      { request: vi.fn() }
    )

    expect(receipt.status).toBe('SUCCESS')
    expect(receipt.amountOut).toBe(9.42)
    expect(receipt.actualGasUsdc).toBeNull()
    expect(receipt.gasUsdc).toBe(0)
  })

  it('rejects swap precision that cannot be represented by the input token', async () => {
    vi.mocked(resolveArcNativeRoute).mockReturnValue({
      poolAddress: POOL_CONTRACTS.STABLE_SWAP_POOL,
      tokenInAddr: POOL_CONTRACTS.USDC,
      tokenOutAddr: POOL_CONTRACTS.EURC,
      decIn: 6,
      decOut: 6,
    } as any)
    const receipt = await executeDirectCopilotAction(
      { type: 'interactive_swap', title: '', data: { fromToken: 'USDC', toToken: 'EURC', amount: 1.0000001 } },
      UCW_WALLET
    )
    expect(receipt.status).toBe('FAILED')
    expect(receipt.title).toBe('Invalid Swap Amount')
  })

  it('keeps a mined successful swap PENDING until its matching pool output event is verified', async () => {
    vi.mocked(resolveArcNativeRoute).mockReturnValue({
      poolAddress: POOL_CONTRACTS.STABLE_SWAP_POOL,
      tokenInAddr: POOL_CONTRACTS.USDC,
      tokenOutAddr: POOL_CONTRACTS.EURC,
      decIn: 6,
      decOut: 6,
    } as any)
    vi.mocked(getSwapEstimate).mockResolvedValue({ estimatedOutput: '9.5', rate: '0.95', stopLimit: '0', fees: [] })
    vi.mocked(executeSwap).mockResolvedValue({ status: 'DONE', sourceTxHash: TX_HASH })
    vi.mocked(getResilientPublicClient).mockReturnValue({
      waitForTransactionReceipt: vi.fn().mockResolvedValue({ transactionHash: TX_HASH, status: 'success', logs: [] }),
    } as any)

    const receipt = await executeDirectCopilotAction(
      { type: 'interactive_swap', title: '', data: { fromToken: 'USDC', toToken: 'EURC', amount: 10, slippageBps: 100, minReceived: '9.405' } },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw', executeUcwContract: vi.fn() }
    )

    expect(receipt.status).toBe('PENDING')
    expect(receipt.title).toContain('Output Verification Pending')
    expect(receipt.amountOut).toBeUndefined()
  })

  it('rejects a successful transaction with no exact Transfer event without recording spend/history', async () => {
    const executeUcwTransfer = vi.fn().mockResolvedValue({ success: true, txHash: TX_HASH })
    const receipt = await executeDirectCopilotAction(
      { type: 'interactive_send', title: '', data: { recipient: RECIPIENT, amount: 10, tokenSymbol: 'USDC' } },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw', executeUcwTransfer }
    )

    expect(receipt.status).toBe('FAILED')
    expect(receipt.title).toBe('Transfer Not Verified')
    expect(deductSessionSpend).not.toHaveBeenCalled()
    expect(addTransaction).not.toHaveBeenCalled()
  })

  it('returns PENDING without spending budget/history when the UCW receipt is unavailable', async () => {
    vi.mocked(getResilientPublicClient).mockReturnValue({
      getBalance: vi.fn().mockResolvedValue(100_000_000n),
      readContract: vi.fn().mockResolvedValue(100_000_000_000n),
      waitForTransactionReceipt: vi.fn().mockRejectedValue(new Error('receipt timeout')),
    } as any)
    const executeUcwTransfer = vi.fn().mockResolvedValue({ success: true, txHash: TX_HASH })

    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_send',
        title: '',
        data: { recipient: RECIPIENT, amount: 10, tokenSymbol: 'USDC' },
      },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw', executeUcwTransfer }
    )

    expect(receipt.status).toBe('PENDING')
    expect(receipt.txHash).toBe(TX_HASH)
    expect(deductSessionSpend).not.toHaveBeenCalled()
    expect(addTransaction).not.toHaveBeenCalled()
    expect(sendModularUserOperation).not.toHaveBeenCalled()
  })

  it('canonicalizes a cirBTC UCW send and passes its real Arc ERC-20 address', async () => {
    mockConfirmedTransfer('cirBTC', '0.0001')
    const executeUcwTransfer = vi.fn().mockResolvedValue({ success: true, txHash: TX_HASH })

    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_send',
        title: '',
        // The model may return the upper-case form; the executor must canonicalize it to cirBTC.
        data: { recipient: RECIPIENT, amount: 0.0001, tokenSymbol: 'CIRBTC' },
      },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw', executeUcwTransfer, executeUcwContract: vi.fn() }
    )

    expect(receipt.status).toBe('SUCCESS')
    expect(receipt.fromToken).toBe('cirBTC')
    expect(executeUcwTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        tokenSymbol: 'cirBTC',
        // Never '' — an empty address means a native USDC transfer on Arc.
        tokenAddress: ARC_TOKENS.cirBTC,
        blockchain: 'ARC-TESTNET',
      })
    )
  })

  it('refuses a WBTC send outright so UCW never falls back to a native USDC transfer', async () => {
    const executeUcwTransfer = vi.fn()

    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_send',
        title: '',
        data: { recipient: RECIPIENT, amount: 0.0001, tokenSymbol: 'WBTC' },
      },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw', executeUcwTransfer, executeUcwContract: vi.fn() }
    )

    expect(receipt.status).toBe('FAILED')
    expect(receipt.errorMessage).toContain('WBTC is not available on Arc.')
    expect(executeUcwTransfer).not.toHaveBeenCalled()
    expect(sendToken).not.toHaveBeenCalled()
  })

  it.each([['0.0001', 0.0001], ['0.00000001', 0.00000001]] as const)('moves %s cirBTC as exact ERC-20 units from the passkey wallet', async (decimal, amount) => {
    mockConfirmedTransfer('cirBTC', decimal)
    vi.mocked(getStoredMscaAddress).mockReturnValue(UCW_WALLET)
    vi.mocked(sendModularUserOperation).mockResolvedValue({ success: true, txHash: TX_HASH })

    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_send',
        title: '',
        data: { recipient: RECIPIENT, amount, tokenSymbol: 'cirBTC' },
      },
      UCW_WALLET
    )

    expect(receipt.status).toBe('SUCCESS')
    expect(receipt.fromToken).toBe('cirBTC')
    // The native USDC transfer helper must never be used for a non-USDC asset.
    expect(createModularUsdcTransferCall).not.toHaveBeenCalled()
    const [{ calls }] = vi.mocked(sendModularUserOperation).mock.calls[0]
    expect(calls[0].to).toBe(ARC_TOKENS.cirBTC)
    expect(calls[0].data).toBe(encodeFunctionData({
      abi: [{ type: 'function', name: 'transfer', stateMutability: 'nonpayable', inputs: [{ type: 'address', name: 'to' }, { type: 'uint256', name: 'value' }], outputs: [{ type: 'bool' }] }],
      functionName: 'transfer', args: [RECIPIENT, parseUnits(decimal, 8)],
    }))
  })

  it('refuses a zero-address and a self transfer before touching any signer', async () => {
    const executeUcwTransfer = vi.fn()
    const base = { authSource: 'ucw' as const, executeUcwTransfer, executeUcwContract: vi.fn() }

    const zero = await executeDirectCopilotAction(
      { type: 'interactive_send', title: '', data: { recipient: '0x0000000000000000000000000000000000000000', amount: 10, tokenSymbol: 'USDC' } },
      UCW_WALLET,
      undefined,
      undefined,
      base
    )
    expect(zero.status).toBe('FAILED')
    expect(zero.errorMessage).toMatch(/zero address/i)

    const self = await executeDirectCopilotAction(
      { type: 'interactive_send', title: '', data: { recipient: UCW_WALLET, amount: 10, tokenSymbol: 'USDC' } },
      UCW_WALLET,
      undefined,
      undefined,
      base
    )
    expect(self.status).toBe('FAILED')
    expect(self.errorMessage).toMatch(/own wallet/i)
    expect(executeUcwTransfer).not.toHaveBeenCalled()
  })

  it('refuses a zero amount instead of sending the old silent default of 1', async () => {
    const executeUcwTransfer = vi.fn()
    const receipt = await executeDirectCopilotAction(
      { type: 'interactive_send', title: '', data: { recipient: RECIPIENT, amount: 0, tokenSymbol: 'USDC' } },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw', executeUcwTransfer, executeUcwContract: vi.fn() }
    )

    expect(receipt.status).toBe('FAILED')
    expect(receipt.title).toBe('Invalid Transfer Amount')
    expect(executeUcwTransfer).not.toHaveBeenCalled()
  })

  it('refuses a memo on a Circle UCW transfer instead of dropping it silently', async () => {
    const executeUcwTransfer = vi.fn()
    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_send',
        title: '',
        data: { recipient: RECIPIENT, amount: 10, tokenSymbol: 'USDC', memo: 'Invoice #7' },
      },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw', executeUcwTransfer, executeUcwContract: vi.fn() }
    )

    expect(receipt.status).toBe('FAILED')
    expect(receipt.errorMessage).toMatch(/Memos cannot be attached/i)
    expect(executeUcwTransfer).not.toHaveBeenCalled()
  })

  it('routes yield vault deposit through Circle UCW with token approve and deposit challenges', async () => {
    mockConfirmedDeposit('1')
    const executeUcwContract = vi.fn().mockImplementation(async (params: any) => {
      if (params.abiFunctionSignature?.startsWith('approve')) {
        return { success: true, txHash: TX_HASH }
      }
      if (params.abiFunctionSignature?.startsWith('deposit')) {
        return { success: true, txHash: TX_HASH }
      }
      return { success: false, error: 'Unknown function' }
    })

    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_deposit',
        title: 'Deposit 1 USDC into YieldVault',
        data: { amount: 1 },
      },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw', executeUcwContract }
    )

    expect(receipt.status).toBe('SUCCESS')
    expect(receipt.actionType).toBe('deposit')
    expect(receipt.amountIn).toBe(1)
    expect(receipt.toToken).toBe('af-USDC')
    expect(receipt.amountOut).toBe(0.94173)
    expect(executeUcwContract).toHaveBeenCalledTimes(2)
    // 1st call: approve USDC
    expect(executeUcwContract).toHaveBeenNthCalledWith(1, expect.objectContaining({
      contractAddress: POOL_CONTRACTS.USDC,
      abiFunctionSignature: 'approve(address,uint256)',
      abiParameters: [POOL_CONTRACTS.YIELD_VAULT, parseUnits('1', 6).toString()],
      blockchain: 'ARC-TESTNET',
    }))
    // 2nd call: deposit into Yield Vault. On V4 this goes through the guarded entrypoint
    // (H4): min-shares derived from the live previewDeposit quote (the mock returns
    // 100_000_000_000n) with the clamped slippage band. The V3 fallback keeps the plain call.
    expect(executeUcwContract).toHaveBeenNthCalledWith(2, expect.objectContaining({
      contractAddress: POOL_CONTRACTS.YIELD_VAULT,
      abiFunctionSignature: POOL_VERSION_V4
        ? 'depositWithMinShares(uint256,address,uint256)'
        : 'deposit(uint256,address)',
      abiParameters: POOL_VERSION_V4
        ? [
            parseUnits('1', 6).toString(),
            UCW_WALLET,
            poolMinOut(100_000_000_000n, POOL_DEFAULT_SLIPPAGE_BPS).toString(),
          ]
        : [parseUnits('1', 6).toString(), UCW_WALLET],
      blockchain: 'ARC-TESTNET',
    }))
  })

  it('skips token approve challenge when UCW wallet already has sufficient allowance', async () => {
    mockConfirmedDeposit('1')
    // Mock allowance returning sufficient balance
    vi.mocked(getResilientPublicClient).mockReturnValue({
      readContract: vi.fn().mockImplementation((params: any) => {
        if (params.functionName === 'allowance') return Promise.resolve(parseUnits('100', 6))
        if (params.functionName === 'balanceOf') return Promise.resolve(parseUnits('100', 6))
        return Promise.resolve(100_000_000_000n)
      }),
      waitForTransactionReceipt: vi.fn().mockResolvedValue({
        transactionHash: TX_HASH,
        status: 'success',
        gasUsed: 42_000n,
        effectiveGasPrice: 20_000_000_000n,
        logs: [{
          address: POOL_CONTRACTS.YIELD_VAULT,
          topics: encodeEventTopics({ abi: DEPOSIT_ABI, eventName: 'Deposit', args: { sender: UCW_WALLET as `0x${string}`, owner: UCW_WALLET as `0x${string}` } }),
          data: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [parseUnits('1', 6), parseUnits('1', 6)]),
        }],
      }),
    } as any)

    const executeUcwContract = vi.fn().mockResolvedValue({ success: true, txHash: TX_HASH })

    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_deposit',
        title: 'Deposit 1 USDC into YieldVault',
        data: { amount: 1 },
      },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw', executeUcwContract }
    )

    expect(receipt.status).toBe('SUCCESS')
    // Only deposit challenge was issued; approve was skipped
    expect(executeUcwContract).toHaveBeenCalledTimes(1)
    expect(executeUcwContract).toHaveBeenCalledWith(expect.objectContaining({
      contractAddress: POOL_CONTRACTS.YIELD_VAULT,
      abiFunctionSignature: POOL_VERSION_V4
        ? 'depositWithMinShares(uint256,address,uint256)'
        : 'deposit(uint256,address)',
    }))
  })

  it('rejects deposit when on-chain USDC balance is insufficient', async () => {
    vi.mocked(getResilientPublicClient).mockReturnValue({
      readContract: vi.fn().mockResolvedValue(0n),
    } as any)

    const executeUcwContract = vi.fn()
    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_deposit',
        title: 'Deposit 1 USDC into YieldVault',
        data: { amount: 1 },
      },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw', executeUcwContract }
    )

    expect(receipt.status).toBe('FAILED')
    expect(receipt.errorMessage).toContain('Insufficient USDC balance')
    expect(executeUcwContract).not.toHaveBeenCalled()
  })

  it('refuses a bridge pair this app cannot complete, before any signer runs', async () => {
    // The assistant can name any pair; only the shared route matrix decides what
    // the app can actually deliver. Solana has a CCTP domain but no route here.
    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_bridge',
        title: '',
        data: { fromChain: 'Solana Devnet', toChain: 'Arc Testnet', amount: 5, recipient: RECIPIENT },
      },
      UCW_WALLET,
      { request: vi.fn() }
    )

    expect(receipt.status).toBe('FAILED')
    expect(receipt.title).toBe('Route Not Supported')
    expect(receipt.errorMessage).toContain('No transaction was sent')
    expect(executeBridge).not.toHaveBeenCalled()
  })

  it('still executes a pair the matrix supports', async () => {
    vi.mocked(executeBridge).mockResolvedValue({
      state: 'success',
      burnTxHash: TX_HASH,
      mintTxHash: TX_HASH,
      steps: [],
    })

    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_bridge',
        title: '',
        data: { fromChain: 'Arc Testnet', toChain: 'Base Sepolia', amount: 5, recipient: RECIPIENT },
      },
      UCW_WALLET,
      { request: vi.fn() }
    )

    expect(executeBridge).toHaveBeenCalledTimes(1)
    expect(receipt.actionType).toBe('bridge')
  })

  it('does not route EOA vault deposit to Passkey/MSCA when a stale cached MSCA address exists (ARCO-03)', async () => {
    const STALE_MSCA = '0x9999999999999999999999999999999999999999'
    vi.mocked(getStoredMscaAddress).mockReturnValue(STALE_MSCA)
    mockConfirmedDeposit('1')

    const mockProvider = {
      request: vi.fn().mockImplementation(async ({ method }: { method: string }) => {
        if (method === 'eth_chainId') return '0x4cef52' // 5042002 (Arc Testnet)
        if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [UCW_WALLET]
        if (method === 'eth_sendTransaction') return TX_HASH
        return null
      }),
    }

    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_deposit',
        title: 'Deposit 1 USDC into YieldVault',
        data: { amount: 1 },
      },
      UCW_WALLET,
      mockProvider,
      undefined,
      { authSource: 'evm' }
    )

    expect(sendModularUserOperation).not.toHaveBeenCalled()
    expect(mockProvider.request.mock.calls.some(([arg]) => arg?.method === 'eth_sendTransaction')).toBe(true)
    expect(receipt.status).toBe('SUCCESS')
  })

  it('releases canceled reservation on revision 1 and executes cleanly on revision 2 with exact 1x committed spend (ARCO-04)', async () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)) },
      removeItem: (k: string) => { store.delete(k) },
      clear: () => { store.clear() },
    })

    vi.mocked(getSessionKeyConfig).mockReturnValue({
      sessionId: 'sess-arco-04',
      isActive: true,
      autoExecute: false,
      expiresAt: Date.now() + 3_600_000,
      maxSpendUsdc: 100,
      spentUsdc: 0,
      reservedUsdc: 0,
      maxPerTxUsdc: 50,
      allowedActions: ['send'],
    } as any)

    mockConfirmedTransfer('USDC', '10')
    const executeUcwTransfer = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'User rejected the request' })
      .mockResolvedValueOnce({ success: true, txHash: TX_HASH })

    const baseDraft = {
      type: 'interactive_send' as const,
      title: 'Send 10 USDC',
      draftId: 'arco-04-retry-draft',
      data: { recipient: RECIPIENT, amount: 10, tokenSymbol: 'USDC' },
    }

    // Attempt 1 (revision 1): user cancels -> ledger releases reservation
    const attempt1 = await executeDirectCopilotAction(
      { ...baseDraft, revision: 1 },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw', executeUcwTransfer }
    )
    expect(attempt1.status).toBe('FAILED')
    expect(executeUcwTransfer).toHaveBeenCalledTimes(1)
    expect(readSessionSpendLedger(UCW_WALLET).reservations['arco-04-retry-draft:1']?.state).toBe('released')

    // Re-calling with same revision 1 stays idempotent and does NOT enter signer
    const sameRev = await executeDirectCopilotAction(
      { ...baseDraft, revision: 1 },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw', executeUcwTransfer }
    )
    expect(sameRev.status).toBe('FAILED')
    expect(executeUcwTransfer).toHaveBeenCalledTimes(1)

    // Attempt 2 (revision 2, as produced by Try Again): enters signer, succeeds, and commits 1x spend
    const attempt2 = await executeDirectCopilotAction(
      { ...baseDraft, revision: 2 },
      UCW_WALLET,
      undefined,
      undefined,
      { authSource: 'ucw', executeUcwTransfer }
    )
    expect(attempt2.status).toBe('SUCCESS')
    expect(attempt2.txHash).toBe(TX_HASH)
    expect(executeUcwTransfer).toHaveBeenCalledTimes(2)
    const ledger = readSessionSpendLedger(UCW_WALLET)
    expect(ledger.reservations['arco-04-retry-draft:2']?.state).toBe('committed')
    expect(ledger.spentBySession['sess-arco-04']).toBe(10_000_000)
  })

  it('routes Passkey/MSCA send with memo through Memo.memo(...) contract (ARCO-05)', async () => {
    mockConfirmedTransfer('USDC', '10')
    vi.mocked(getStoredMscaAddress).mockReturnValue(UCW_WALLET)
    vi.mocked(sendModularUserOperation).mockResolvedValue({ success: true, txHash: TX_HASH })

    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_send',
        title: 'Send 10 USDC with memo',
        data: { recipient: RECIPIENT, amount: 10, tokenSymbol: 'USDC', memo: 'Payroll Oct' },
      },
      UCW_WALLET
    )

    expect(receipt.status).toBe('SUCCESS')
    expect(receipt.memo).toBe('Payroll Oct')
    expect(createModularUsdcTransferCall).not.toHaveBeenCalled()
    const [{ calls }] = vi.mocked(sendModularUserOperation).mock.calls[0]
    expect(String(calls[0].to).toLowerCase()).toBe(MEMO_CONTRACT_ADDRESS.toLowerCase())
    const decoded = decodeFunctionData({ abi: MEMO_ABI, data: calls[0].data! })
    expect(decoded.functionName).toBe('memo')
    expect(String((decoded.args as any)[0]).toLowerCase()).toBe(ARC_TOKENS.USDC.toLowerCase())
  })

  it('routes EOA send with memo through sendTokenWithMemo instead of plain sendToken (ARCO-05)', async () => {
    mockConfirmedTransfer('EURC', '10')
    vi.mocked(sendTokenWithMemo).mockResolvedValue({
      txHash: TX_HASH as `0x${string}`,
      blockNumber: 123n,
      memoId: `0x${'1'.repeat(64)}` as `0x${string}`,
      memoIndex: 7n,
      memoText: 'Invoice #99',
      sender: UCW_WALLET as `0x${string}`,
      target: ARC_TOKENS.EURC as `0x${string}`,
    })

    const mockProvider = { request: vi.fn() }
    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_send',
        title: 'Send 10 EURC with memo',
        data: { recipient: RECIPIENT, amount: 10, tokenSymbol: 'EURC', memo: 'Invoice #99' },
      },
      UCW_WALLET,
      mockProvider,
      undefined,
      { authSource: 'evm' }
    )

    expect(receipt.status).toBe('SUCCESS')
    expect(receipt.memo).toBe('Invoice #99')
    expect(sendToken).not.toHaveBeenCalled()
    expect(sendTokenWithMemo).toHaveBeenCalledWith(
      mockProvider,
      expect.objectContaining({
        tokenAddress: ARC_TOKENS.EURC,
        decimals: 6,
        recipient: RECIPIENT,
        amount: '10',
        memoText: 'Invoice #99',
      })
    )
    expect(addTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'send',
        memo: 'Invoice #99',
        memoIndex: 7,
      })
    )
  })

  it('returns CANCELED receipt when user rejects EOA vault deposit in wallet (ARCO-07)', async () => {
    mockConfirmedDeposit('5')
    const mockProvider = {
      request: vi.fn().mockImplementation(async ({ method }: { method: string }) => {
        if (method === 'eth_chainId') return '0x4cef52'
        if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [UCW_WALLET]
        if (method === 'eth_sendTransaction') {
          const err: any = new Error('User rejected the request.')
          err.code = 4001
          throw err
        }
        return null
      }),
    }

    const receipt = await executeDirectCopilotAction(
      {
        type: 'interactive_deposit',
        title: 'Deposit 5 USDC into YieldVault',
        data: { amount: 5 },
      },
      UCW_WALLET,
      mockProvider,
      undefined,
      { authSource: 'evm' }
    )

    expect(receipt.status).toBe('CANCELED')
    expect(receipt.title).toBe('Deposit Cancelled')
    expect(addTransaction).not.toHaveBeenCalled()
  })

  it('skips redundant EOA approve when allowance is sufficient, calls onSubmission, and records history type as deposit (ARCO-07)', async () => {
    const { executeCopilotDepositAction } = await import('../copilot/copilotDepositAction')
    vi.mocked(getResilientPublicClient).mockReturnValue({
      readContract: vi.fn().mockImplementation((params: any) => {
        if (params.functionName === 'allowance') return Promise.resolve(parseUnits('50', 6))
        if (params.functionName === 'balanceOf') return Promise.resolve(parseUnits('100', 6))
        return Promise.resolve(parseUnits('5', 6))
      }),
      waitForTransactionReceipt: vi.fn().mockResolvedValue({
        transactionHash: TX_HASH,
        status: 'success',
        gasUsed: 55_000n,
        effectiveGasPrice: 20_000_000_000n,
        logs: [{
          address: POOL_CONTRACTS.YIELD_VAULT,
          topics: encodeEventTopics({
            abi: DEPOSIT_ABI,
            eventName: 'Deposit',
            args: { sender: UCW_WALLET as `0x${string}`, owner: UCW_WALLET as `0x${string}` },
          }),
          data: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [parseUnits('5', 6), parseUnits('5', 6)]),
        }],
      }),
    } as any)

    const sendCalls: any[] = []
    const mockProvider = {
      request: vi.fn().mockImplementation(async (req: { method: string; params?: any[] }) => {
        if (req.method === 'eth_chainId') return '0x4cef52'
        if (req.method === 'eth_accounts' || req.method === 'eth_requestAccounts') return [UCW_WALLET]
        if (req.method === 'eth_sendTransaction') {
          sendCalls.push(req.params?.[0])
          return TX_HASH
        }
        return null
      }),
    }
    const onSubmission = vi.fn()

    const receipt = await executeCopilotDepositAction(
      {
        actionPayload: {
          type: 'interactive_deposit',
          title: 'Deposit 5 USDC into YieldVault',
          data: { amount: 5 },
        },
        activeWallet: UCW_WALLET,
        provider: mockProvider,
        ucwHandlers: { authSource: 'evm' },
        onSubmission,
        startTime: Date.now(),
      },
      { isActive: false }
    )

    expect(receipt.status).toBe('SUCCESS')
    expect(sendCalls).toHaveLength(1)
    expect(String(sendCalls[0]?.to).toLowerCase()).toBe(POOL_CONTRACTS.YIELD_VAULT.toLowerCase())
    expect(onSubmission).toHaveBeenCalledTimes(1)
    expect(onSubmission).toHaveBeenCalledWith({ txHash: TX_HASH, phase: 'spend' })
    expect(addTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'deposit',
        txHash: TX_HASH,
        recipient: POOL_CONTRACTS.YIELD_VAULT,
      })
    )
  })

  it('calls onSubmission for both approval and spend when EOA allowance is zero (ARCO-07)', async () => {
    const { executeCopilotDepositAction } = await import('../copilot/copilotDepositAction')
    const APPROVE_HASH = `0x${'b'.repeat(64)}`
    vi.mocked(getResilientPublicClient).mockReturnValue({
      readContract: vi.fn().mockImplementation((params: any) => {
        if (params.functionName === 'allowance') return Promise.resolve(0n)
        if (params.functionName === 'balanceOf') return Promise.resolve(parseUnits('100', 6))
        return Promise.resolve(parseUnits('5', 6))
      }),
      waitForTransactionReceipt: vi.fn().mockImplementation(({ hash }: { hash: string }) => {
        if (hash === APPROVE_HASH) {
          return Promise.resolve({ transactionHash: APPROVE_HASH, status: 'success', logs: [] })
        }
        return Promise.resolve({
          transactionHash: TX_HASH,
          status: 'success',
          gasUsed: 55_000n,
          effectiveGasPrice: 20_000_000_000n,
          logs: [{
            address: POOL_CONTRACTS.YIELD_VAULT,
            topics: encodeEventTopics({
              abi: DEPOSIT_ABI,
              eventName: 'Deposit',
              args: { sender: UCW_WALLET as `0x${string}`, owner: UCW_WALLET as `0x${string}` },
            }),
            data: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [parseUnits('5', 6), parseUnits('5', 6)]),
          }],
        })
      }),
    } as any)

    let txIndex = 0
    const mockProvider = {
      request: vi.fn().mockImplementation(async ({ method }: { method: string }) => {
        if (method === 'eth_chainId') return '0x4cef52'
        if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [UCW_WALLET]
        if (method === 'eth_sendTransaction') {
          txIndex += 1
          return txIndex === 1 ? APPROVE_HASH : TX_HASH
        }
        return null
      }),
    }
    const onSubmission = vi.fn()

    const receipt = await executeCopilotDepositAction(
      {
        actionPayload: {
          type: 'interactive_deposit',
          title: 'Deposit 5 USDC into YieldVault',
          data: { amount: 5 },
        },
        activeWallet: UCW_WALLET,
        provider: mockProvider,
        ucwHandlers: { authSource: 'evm' },
        onSubmission,
        startTime: Date.now(),
      },
      { isActive: false }
    )

    expect(receipt.status).toBe('SUCCESS')
    expect(txIndex).toBe(2)
    expect(onSubmission).toHaveBeenNthCalledWith(1, { txHash: APPROVE_HASH, phase: 'approval' })
    expect(onSubmission).toHaveBeenNthCalledWith(2, { txHash: TX_HASH, phase: 'spend' })
    expect(addTransaction).toHaveBeenCalledWith(expect.objectContaining({ type: 'deposit' }))
  })
})

