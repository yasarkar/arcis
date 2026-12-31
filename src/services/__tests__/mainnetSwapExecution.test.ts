import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MainnetSwapQuote } from '../mainnetSwapService'
import { estimateMainnetSwapPriorityTiers } from '../swap/mainnetSwapPriority'

const {
  mockEnsureNetwork,
  mockReadContract,
  mockMulticall,
  mockWaitForReceipt,
  mockWriteContract,
  mockSendTransaction,
  mockCall,
  mockSimulateCalls,
  mockEstimateFees,
  mockGetBalance,
} = vi.hoisted(() => ({
  mockEnsureNetwork: vi.fn(),
  mockReadContract: vi.fn(),
  mockMulticall: vi.fn(),
  mockWaitForReceipt: vi.fn(),
  mockWriteContract: vi.fn(),
  mockSendTransaction: vi.fn(),
  mockCall: vi.fn(),
  mockSimulateCalls: vi.fn(),
  mockEstimateFees: vi.fn(),
  mockGetBalance: vi.fn(),
}))

vi.mock('viem', async (importOriginal) => {
  const actual = await importOriginal<typeof import('viem')>()
  return {
    ...actual,
    createWalletClient: vi.fn(() => ({
      writeContract: mockWriteContract,
      sendTransaction: mockSendTransaction,
    })),
  }
})

vi.mock('../chainSwitchService', () => ({
  ensureNetwork: mockEnsureNetwork,
}))

vi.mock('../rpc', () => ({
  getResilientPublicClient: vi.fn(() => ({ call: mockCall, simulateCalls: mockSimulateCalls, estimateFeesPerGas: mockEstimateFees })),
  resilientGetBalance: mockGetBalance,
  resilientMulticall: mockMulticall,
  resilientReadContract: mockReadContract,
  resilientWaitForReceipt: mockWaitForReceipt,
}))

import { encodeAbiParameters, encodeEventTopics, encodeFunctionData, erc20Abi, parseAbi, zeroAddress } from 'viem'
import {
  executeMainnetSwap,
  isFreshQuoteWithinApprovedMinimum,
  parseOptionalGasLimit,
  extractMainnetSwapReceiptActuals,
  resolveMainnetSlippageBps,
  getMainnetSwapTokensForChain,
  fetchMainnetSwapChainTokenBalances,
  fetchMainnetSwapNetworkBalance,
  resolveMainnetSwapBalanceToken,
} from '../mainnetSwapService'

const WALLET = '0xAbCd000000000000000000000000000000001234' as const
const mockProvider = (chainId = 8453) => ({
  request: vi.fn(async ({ method }: { method: string }) => (method === 'eth_accounts' ? [WALLET] : `0x${chainId.toString(16)}`)),
})
const APPROVE_HASH = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const SWAP_HASH = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'

const LIFI_TEST_ABI = parseAbi([
  'struct SwapData { address callTo; address approveTo; address sendingAssetId; address receivingAssetId; uint256 fromAmount; bytes callData; bool requiresDeposit; }',
  'function swapTokensSingleV3ERC20ToNative(bytes32 _transactionId, string _integrator, string _referrer, address payable _receiver, uint256 _minAmountOut, SwapData _swapData)',
])

const makeBaseLifiCalldata = (txIdByte: string) =>
  encodeFunctionData({
    abi: LIFI_TEST_ABI,
    functionName: 'swapTokensSingleV3ERC20ToNative',
    args: [
      `0x${txIdByte.repeat(32)}` as `0x${string}`,
      'arcis-protocol',
      '',
      WALLET.toLowerCase() as `0x${string}`,
      2_985_000_000_000_000n,
      {
        callTo: '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE',
        approveTo: '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE',
        sendingAssetId: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
        receivingAssetId: zeroAddress,
        fromAmount: 10_000_000n,
        callData: '0x',
        requiresDeposit: false,
      },
    ],
  })

const BASE_ERC20_QUOTE: MainnetSwapQuote = {
  chainId: 8453,
  chainKey: 'Base',
  fromToken: {
    symbol: 'USDC',
    name: 'USD Coin',
    address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    decimals: 6,
    isNative: false,
  },
  toToken: {
    symbol: 'ETH',
    name: 'Ethereum',
    address: '0x0000000000000000000000000000000000000000',
    decimals: 18,
    isNative: true,
  },
  fromAmount: '10',
  fromAmountBaseUnits: '10000000',
  toAmount: '3000000000000000',
  toAmountFormatted: '0.003',
  toAmountMin: '2985000000000000',
  toAmountMinFormatted: '0.002985',
  approvalAddress: '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE',
  toolName: 'Uniswap',
  executionDurationSec: 12,
  gasCostUsd: 0.05,
  fromAmountUsd: 10,
  toAmountUsd: 9.98,
  transactionRequest: {
    to: '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE',
    data: makeBaseLifiCalldata('11'),
    value: '0x0',
  },
}

describe('executeMainnetSwap receipt status verification', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockEnsureNetwork.mockResolvedValue({ success: true })
    mockReadContract.mockResolvedValue(0n)
    mockWriteContract.mockResolvedValue(APPROVE_HASH)
    mockSendTransaction.mockResolvedValue(SWAP_HASH)
    mockSimulateCalls.mockRejectedValue(Object.assign(new Error('Method not found'), { code: -32601 }))
  })

  it('throws and never broadcasts the swap when token approval reverts on-chain', async () => {
    mockWaitForReceipt.mockResolvedValueOnce({
      status: 'reverted',
      transactionHash: APPROVE_HASH,
    })

    await expect(
      executeMainnetSwap({
        provider: mockProvider(),
        quote: BASE_ERC20_QUOTE,
        walletAddress: WALLET,
      })
    ).rejects.toThrow(/approval.*reverted/i)

    expect(mockWriteContract).toHaveBeenCalledTimes(1)
    expect(mockSendTransaction).not.toHaveBeenCalled()
  })

  it('returns pending (approve stage) and never broadcasts the swap when approval receipt is unknown', async () => {
    mockWaitForReceipt.mockResolvedValueOnce({
      status: 'unknown',
      transactionHash: APPROVE_HASH,
    })

    const res = await executeMainnetSwap({
      provider: mockProvider(),
      quote: BASE_ERC20_QUOTE,
      walletAddress: WALLET,
    })

    expect(res.status).toBe('pending')
    expect(res.pendingStage).toBe('approve')
    expect(res.txHash).toBe(APPROVE_HASH)
    expect(mockSendTransaction).not.toHaveBeenCalled()
  })

  it('uses fresh source-chain priority fees for approval and swap', async () => {
    mockEstimateFees
      .mockResolvedValueOnce({ maxFeePerGas: 100n, maxPriorityFeePerGas: 20n })
      .mockResolvedValueOnce({ maxFeePerGas: 200n, maxPriorityFeePerGas: 40n })
    mockWaitForReceipt.mockResolvedValueOnce({ status: 'success' }).mockResolvedValueOnce({ status: 'unknown' })

    await executeMainnetSwap({
      provider: { request: vi.fn(async ({ method }) => method === 'eth_accounts' ? [WALLET] : '0x2105') },
      quote: BASE_ERC20_QUOTE,
      walletAddress: WALLET,
      speedTier: 'turbo',
    })

    expect(mockWriteContract).toHaveBeenCalledWith(expect.objectContaining({
      maxFeePerGas: 110n, maxPriorityFeePerGas: 30n,
    }))
    expect(mockSendTransaction).toHaveBeenCalledWith(expect.objectContaining({
      maxFeePerGas: 220n, maxPriorityFeePerGas: 60n,
    }))
  })

  it('stops before wallet approval if the requested priority cannot be estimated', async () => {
    mockEstimateFees.mockRejectedValueOnce(new Error('RPC unavailable'))

    await expect(executeMainnetSwap({
      provider: mockProvider(),
      quote: BASE_ERC20_QUOTE,
      walletAddress: WALLET,
      speedTier: 'fast',
    })).rejects.toThrow('Network priority fees are unavailable')
    expect(mockWriteContract).not.toHaveBeenCalled()
    expect(mockSendTransaction).not.toHaveBeenCalled()
  })

  it('reports the source network estimate when its RPC supplies no priority tip', async () => {
    mockEstimateFees.mockResolvedValue({ maxFeePerGas: 30_000_000n, maxPriorityFeePerGas: 0n })

    const base = await estimateMainnetSwapPriorityTiers({ estimateFeesPerGas: mockEstimateFees }, 'Base')
    expect(base).toEqual({
      standard: { maxFeePerGas: 30_000_000n, maxPriorityFeePerGas: 0n },
      fast: null,
      turbo: null,
    })

    mockEstimateFees.mockResolvedValue({ maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 0n })
    const arc = await estimateMainnetSwapPriorityTiers({ estimateFeesPerGas: mockEstimateFees }, 'Arc')
    expect(arc.fast).toEqual({ maxFeePerGas: 21_250_000_000n, maxPriorityFeePerGas: 1_250_000_000n })
  })

  it('prepares only the chosen route after approval and simulates it before broadcasting', async () => {
    mockWaitForReceipt.mockResolvedValueOnce({ status: 'success' }).mockResolvedValueOnce({ status: 'unknown' })
    const request = vi.fn(async ({ method }) => method === 'eth_accounts' ? [WALLET] : '0x2105')
    const updatedData = makeBaseLifiCalldata('22')
    const updatedTx = { ...BASE_ERC20_QUOTE.transactionRequest, data: updatedData }
    const prepareTransaction = vi.fn(async () => updatedTx)
    const onSubmitted = vi.fn()
    await executeMainnetSwap({
      provider: { request }, quote: BASE_ERC20_QUOTE, walletAddress: WALLET, prepareTransaction, onSubmitted,
    })
    expect(prepareTransaction).toHaveBeenCalledWith(true)
    expect(mockCall).toHaveBeenCalledWith(expect.objectContaining({ data: updatedData }))
    expect(mockSendTransaction).toHaveBeenCalledWith(expect.objectContaining({ data: updatedData }))
    expect(onSubmitted.mock.calls).toEqual([['approve', APPROVE_HASH], ['swap', SWAP_HASH]])
  })

  it('blocks a swap when renewed terms after approval no longer match', async () => {
    mockWaitForReceipt.mockResolvedValueOnce({ status: 'success' })
    const request = vi.fn(async ({ method }) => method === 'eth_accounts' ? [WALLET] : '0x2105')
    await expect(executeMainnetSwap({
      provider: { request }, quote: BASE_ERC20_QUOTE, walletAddress: WALLET,
      prepareTransaction: async () => { throw new Error('Review the updated quote.') },
    })).rejects.toThrow('Review the updated quote.')
    expect(mockWriteContract).toHaveBeenCalledOnce()
    expect(mockSendTransaction).not.toHaveBeenCalled()
  })

  it('throws when the swap transaction reverts on-chain instead of reporting success', async () => {
    mockReadContract.mockResolvedValue(10_000_000n) // already approved
    mockWaitForReceipt.mockResolvedValueOnce({
      status: 'reverted',
      transactionHash: SWAP_HASH,
    })

    await expect(
      executeMainnetSwap({
        provider: mockProvider(),
        quote: BASE_ERC20_QUOTE,
        walletAddress: WALLET,
      })
    ).rejects.toThrow(/swap.*reverted/i)

    expect(mockSendTransaction).toHaveBeenCalledTimes(1)
  })

  it('returns pending (swap stage) when the swap receipt is unknown/timed out', async () => {
    mockReadContract.mockResolvedValue(10_000_000n)
    mockWaitForReceipt.mockResolvedValueOnce({
      status: 'unknown',
      transactionHash: SWAP_HASH,
    })

    const res = await executeMainnetSwap({
      provider: mockProvider(),
      quote: BASE_ERC20_QUOTE,
      walletAddress: WALLET,
    })

    expect(res.status).toBe('pending')
    expect(res.pendingStage).toBe('swap')
    expect(res.txHash).toBe(SWAP_HASH)
  })

  it('returns success only when both approval and swap receipts confirm success', async () => {
    mockWaitForReceipt
      .mockResolvedValueOnce({ status: 'success', transactionHash: APPROVE_HASH })
      .mockResolvedValueOnce({ status: 'success', transactionHash: SWAP_HASH })

    const res = await executeMainnetSwap({
      provider: mockProvider(),
      quote: BASE_ERC20_QUOTE,
      walletAddress: WALLET,
    })

    expect(res.status).toBe('success')
    expect(res.txHash).toBe(SWAP_HASH)
    expect(res.approveTxHash).toBe(APPROVE_HASH)
    // The receipt shows no transfer to the wallet, so the output is still the quote and says so.
    expect(res).toMatchObject({ amountOut: '0.003', isAmountOutQuoted: true })
  })

  it('forwards a valid transactionRequest.gasLimit to walletClient.sendTransaction', async () => {
    mockReadContract.mockResolvedValue(10_000_000n)
    mockWaitForReceipt.mockResolvedValueOnce({ status: 'success', transactionHash: SWAP_HASH })

    await executeMainnetSwap({
      provider: mockProvider(),
      quote: {
        ...BASE_ERC20_QUOTE,
        transactionRequest: {
          ...BASE_ERC20_QUOTE.transactionRequest,
          gasLimit: '0x3d090', // 250_000
        },
      },
      walletAddress: WALLET,
    })

    expect(mockSendTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ gas: 250_000n })
    )
  })
})

describe('Mainnet fresh-quote slippage guard & gasLimit parser', () => {
  it('allows a fresh quote at or above the approved minimum output and rejects drops below it', () => {
    expect(
      isFreshQuoteWithinApprovedMinimum(
        { toAmountMin: '2985000000000000' },
        { toAmount: '2990000000000000' }
      )
    ).toBe(true)

    expect(
      isFreshQuoteWithinApprovedMinimum(
        { toAmountMin: '2985000000000000' },
        { toAmount: '2985000000000000' }
      )
    ).toBe(true)

    expect(
      isFreshQuoteWithinApprovedMinimum(
        { toAmountMin: '2985000000000000' },
        { toAmount: '2984999999999999' }
      )
    ).toBe(false)

    expect(
      isFreshQuoteWithinApprovedMinimum({ toAmountMin: '0' }, { toAmount: '100' })
    ).toBe(false)
  })

  it('parses valid hex and decimal gas limits and ignores zero or malformed values', () => {
    expect(parseOptionalGasLimit('0x5208')).toBe(21_000n)
    expect(parseOptionalGasLimit('300000')).toBe(300_000n)
    expect(parseOptionalGasLimit('0')).toBeUndefined()
    expect(parseOptionalGasLimit('not-a-number')).toBeUndefined()
    expect(parseOptionalGasLimit(undefined)).toBeUndefined()
  })
})

describe('extractMainnetSwapReceiptActuals', () => {
  const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as const
  const OTHER_TOKEN = '0x4200000000000000000000000000000000000006' as const
  const ROUTER = '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE' as const

  const makeTransferLog = (token: `0x${string}`, from: `0x${string}`, to: `0x${string}`, value: bigint) => ({
    address: token,
    topics: encodeEventTopics({
      abi: erc20Abi,
      eventName: 'Transfer',
      args: { from: from.toLowerCase() as `0x${string}`, to: to.toLowerCase() as `0x${string}` },
    }),
    data: encodeAbiParameters([{ type: 'uint256' }], [value]),
  })

  it('extracts summed ERC-20 Transfer output to recipient and exact L2+L1 gas fee from receipt', () => {
    const actuals = extractMainnetSwapReceiptActuals({
      receipt: {
        gasUsed: 150_000n,
        effectiveGasPrice: 1_000_000_000n, // 1 gwei -> 0.00015 ETH
        l1Fee: 50_000_000_000_000n, // 0.00005 ETH -> total 0.0002 ETH
        logs: [
          // Unrelated token transfer to recipient (must be ignored)
          makeTransferLog(OTHER_TOKEN, ROUTER, WALLET as `0x${string}`, 999_000_000n) as any,
          // Target token transfer to someone else (must be ignored)
          makeTransferLog(BASE_USDC, ROUTER, ROUTER, 5_000_000n) as any,
          // Two split hops of target USDC to recipient: 6.25 + 3.80 = 10.05 USDC
          makeTransferLog(BASE_USDC, ROUTER, WALLET as `0x${string}`, 6_250_000n) as any,
          makeTransferLog(BASE_USDC, ROUTER, WALLET as `0x${string}`, 3_800_000n) as any,
        ],
      },
      chainKey: 'Base',
      toToken: {
        symbol: 'USDC',
        name: 'USD Coin',
        address: BASE_USDC,
        decimals: 6,
        isNative: false,
      },
      recipientAddress: WALLET,
    })

    expect(actuals.actualAmountOut).toBe('10.05')
    expect(actuals.networkFeeSymbol).toBe('ETH')
    expect(actuals.networkFeeAmount).toBe('0.0002')
    expect(actuals.networkFeeDisplay).toBe('0.0002 ETH')
  })

  it('extracts gas fee and falls back cleanly for native outputs without ERC-20 Transfer logs', async () => {
    mockReadContract.mockResolvedValue(10_000_000n)
    mockWaitForReceipt.mockResolvedValueOnce({
      status: 'success',
      transactionHash: SWAP_HASH,
      receipt: {
        gasUsed: 120_000n,
        effectiveGasPrice: 50_000_000n, // 0.000006 ETH (< 0.00001)
        logs: [],
      },
    })

    const res = await executeMainnetSwap({
      provider: mockProvider(),
      quote: BASE_ERC20_QUOTE, // toToken is native ETH
      walletAddress: WALLET,
    })

    expect(res.status).toBe('success')
    expect(res.amountOut).toBe(BASE_ERC20_QUOTE.toAmountFormatted)
    expect(res.feeSymbol).toBe('ETH')
    expect(res.feeAmount).toBe('0.000006')
    expect(res.networkFee).toBe('0.000006 ETH')
  })

  it('preserves exact on-chain precision on Ethereum, L2, OP-Stack (l1Fee + operatorFee), and legacy gasPrice receipts', () => {
    const ETH_NATIVE = {
      symbol: 'ETH',
      name: 'Ethereum',
      address: '0x0000000000000000000000000000000000000000' as const,
      decimals: 18,
      isNative: true,
    }

    // 1. Ethereum Mainnet: 184,321 gas * 0.134717 gwei = 0.000024831172157 ETH (no 5-dec rounding)
    const ethActuals = extractMainnetSwapReceiptActuals({
      receipt: {
        gasUsed: 184_321n,
        effectiveGasPrice: 134_717_000n,
        logs: [],
      },
      chainKey: 'Ethereum',
      toToken: ETH_NATIVE,
      recipientAddress: WALLET,
    })
    expect(ethActuals.networkFeeSymbol).toBe('ETH')
    expect(ethActuals.networkFeeAmount).toBe('0.000024831172157')
    expect(ethActuals.networkFeeDisplay).toBe('0.00002483 ETH')

    // 2. Arbitrum / low-gas L2: 0.0000003841 ETH (never masked as < 0.00001 ETH)
    const arbActuals = extractMainnetSwapReceiptActuals({
      receipt: {
        gasUsed: 384_100n,
        effectiveGasPrice: 1_000_000n, // 0.001 gwei
        logs: [],
      },
      chainKey: 'Arbitrum',
      toToken: ETH_NATIVE,
      recipientAddress: WALLET,
    })
    expect(arbActuals.networkFeeDisplay).toBe('0.0000003841 ETH')

    // 3. OP-Stack (Base): L2 execution + hex l1Fee + hex operatorFee
    const opActuals = extractMainnetSwapReceiptActuals({
      receipt: {
        gasUsed: 100_000n,
        effectiveGasPrice: 10_000_000n, // 0.000001 ETH
        l1Fee: '0x2e90edd000' as any, // 200_000_000_000n = 0.0000002 ETH
        operatorFee: '0x174876e800' as any, // 100_000_000_000n = 0.0000001 ETH
        logs: [],
      },
      chainKey: 'Base',
      toToken: ETH_NATIVE,
      recipientAddress: WALLET,
    })
    expect(opActuals.networkFeeAmount).toBe('0.0000013')
    expect(opActuals.networkFeeDisplay).toBe('0.0000013 ETH')

    // 4. Legacy receipt with gasPrice fallback when effectiveGasPrice is absent
    const legacyActuals = extractMainnetSwapReceiptActuals({
      receipt: {
        gasUsed: 21_000n,
        effectiveGasPrice: undefined as any,
        gasPrice: 30_000_000_000n, // 30 gwei -> 0.00063 POL
        logs: [],
      },
      chainKey: 'Polygon',
      toToken: ETH_NATIVE,
      recipientAddress: WALLET,
    })
    expect(legacyActuals.networkFeeSymbol).toBe('POL')
    expect(legacyActuals.networkFeeDisplay).toBe('0.00063 POL')
  })
})

describe('resolveMainnetSlippageBps', () => {
  it('resolves presets and custom values into integer basis points clamped to 0.05% – 5.0%', () => {
    expect(resolveMainnetSlippageBps('0.1')).toBe(10)
    expect(resolveMainnetSlippageBps('0.5')).toBe(50)
    expect(resolveMainnetSlippageBps('1.0')).toBe(100)
    expect(resolveMainnetSlippageBps('2.0')).toBe(200)
    expect(resolveMainnetSlippageBps('custom', '1.75')).toBe(175)
    expect(resolveMainnetSlippageBps('custom', '2,5')).toBe(250)
    expect(resolveMainnetSlippageBps('custom', '0.01')).toBe(5) // floor 0.05%
    expect(resolveMainnetSlippageBps('custom', '12')).toBe(500) // ceiling 5.0%
    expect(resolveMainnetSlippageBps('custom', '')).toBe(50) // fallback 0.5%
    expect(resolveMainnetSlippageBps('custom', 'abc')).toBe(50)
  })
})

describe('Expanded mainnet swap token list & active-chain multicall balances', () => {
  it('matches the pay token on each network without confusing native ETH, WETH, and other gas tokens', () => {
    const ethereumTokens = getMainnetSwapTokensForChain('Ethereum')
    const eth = ethereumTokens.find((token) => token.symbol === 'ETH')!
    const usdc = ethereumTokens.find((token) => token.symbol === 'USDC')!

    expect(resolveMainnetSwapBalanceToken('Ethereum', 'Base', eth)).toMatchObject({ symbol: 'ETH', isNative: true })
    expect(resolveMainnetSwapBalanceToken('Ethereum', 'Polygon', eth)).toBeUndefined()
    expect(resolveMainnetSwapBalanceToken('Ethereum', 'Arc', eth)).toBeUndefined()
    expect(resolveMainnetSwapBalanceToken('Ethereum', 'Base', usdc)?.address).toBe(BASE_ERC20_QUOTE.fromToken.address)
    expect(resolveMainnetSwapBalanceToken('Ethereum', 'Base', { ...usdc, isCustom: true })).toBeUndefined()
  })

  it('reads native balances from the row wallet and leaves failed ERC-20 reads blank', async () => {
    const eth = getMainnetSwapTokensForChain('Base').find((token) => token.symbol === 'ETH')!
    mockGetBalance.mockResolvedValueOnce(2_345_678_000_000_000_000n)
    await expect(fetchMainnetSwapNetworkBalance('Base', WALLET, eth)).resolves.toBe('2.345678')
    expect(mockGetBalance).toHaveBeenCalledWith(expect.anything(), { address: WALLET })

    mockMulticall.mockResolvedValueOnce([{ status: 'failure' }])
    await expect(fetchMainnetSwapNetworkBalance('Base', WALLET, BASE_ERC20_QUOTE.fromToken)).resolves.toBeNull()
  })

  it('exposes expanded verified ERC-20 tokens (USDT, WETH, WBTC/cbBTC, DAI) across major mainnet chains', () => {
    const ethSymbols = getMainnetSwapTokensForChain('Ethereum').map((t) => t.symbol)
    expect(ethSymbols).toEqual(expect.arrayContaining(['USDC', 'USDT', 'EURC', 'WETH', 'WBTC', 'DAI', 'ETH']))

    const baseTokens = getMainnetSwapTokensForChain('Base')
    expect(baseTokens.map((t) => t.symbol)).toEqual(
      expect.arrayContaining(['USDC', 'USDT', 'EURC', 'WETH', 'cbBTC', 'DAI', 'ETH'])
    )
    expect(baseTokens.find((t) => t.symbol === 'cbBTC')?.decimals).toBe(8)

    const polSymbols = getMainnetSwapTokensForChain('Polygon').map((t) => t.symbol)
    expect(polSymbols).toEqual(expect.arrayContaining(['USDC', 'USDT', 'WETH', 'WBTC', 'DAI', 'POL']))

    const arbSymbols = getMainnetSwapTokensForChain('Arbitrum').map((t) => t.symbol)
    expect(arbSymbols).toEqual(expect.arrayContaining(['USDC', 'USDT', 'WETH', 'WBTC', 'DAI', 'ETH']))

    const avaxSymbols = getMainnetSwapTokensForChain('Avalanche').map((t) => t.symbol)
    expect(avaxSymbols).toEqual(expect.arrayContaining(['USDC', 'USDT', 'EURC', 'WETH', 'WBTC', 'AVAX']))
  })

  it('batches active-chain ERC-20 balance reads in one multicall and formats by token decimals', async () => {
    const baseTokens = getMainnetSwapTokensForChain('Base')
    const erc20s = baseTokens.filter((t) => !t.isNative)
    mockMulticall.mockResolvedValueOnce(
      erc20s.map((t) => {
        if (t.symbol === 'USDT') return { status: 'success', result: 125_456_789n } // 125.456789 -> 125.45
        if (t.symbol === 'cbBTC') return { status: 'success', result: 12_345_678n } // 0.12345678 -> 0.12345
        if (t.symbol === 'DAI') return { status: 'success', result: 50_123456789012345678n } // 50.1234
        return { status: 'success', result: 0n }
      })
    )

    const balances = await fetchMainnetSwapChainTokenBalances('Base', WALLET, baseTokens)
    expect(mockMulticall).toHaveBeenCalledTimes(1)

    const usdt = baseTokens.find((t) => t.symbol === 'USDT')!
    const cbbtc = baseTokens.find((t) => t.symbol === 'cbBTC')!
    const dai = baseTokens.find((t) => t.symbol === 'DAI')!

    expect(balances[usdt.address.toLowerCase()]).toBe('125.45')
    expect(balances[cbbtc.address.toLowerCase()]).toBe('0.12345')
    expect(balances[dai.address.toLowerCase()]).toBe('50.1234')
  })

  it('blocks swap broadcast when on-chain simulateCalls output falls below quote.toAmountMin', async () => {
    mockReadContract.mockResolvedValue(10_000_000n)
    mockSimulateCalls.mockResolvedValueOnce({
      results: [
        { status: 'success', result: 1_000_000_000_000_000n },
        { status: 'success', result: undefined },
        { status: 'success', result: 3_000_000_000_000_000n }, // delta = 2.0e15 < 2.985e15 minOut
      ],
    })
    const request = vi.fn(async ({ method }) => method === 'eth_accounts' ? [WALLET] : '0x2105')
    await expect(executeMainnetSwap({
      provider: { request },
      quote: BASE_ERC20_QUOTE,
      walletAddress: WALLET,
      prepareTransaction: async () => BASE_ERC20_QUOTE.transactionRequest,
    })).rejects.toThrow(/Simulated output is below your minimum received amount/i)
    expect(mockSendTransaction).not.toHaveBeenCalled()
  })

  it('broadcasts swap without fallback eth_call when simulateCalls proves received output meets toAmountMin', async () => {
    mockReadContract.mockResolvedValue(10_000_000n)
    mockWaitForReceipt.mockResolvedValueOnce({ status: 'unknown' })
    mockSimulateCalls.mockResolvedValueOnce({
      results: [
        { status: 'success', result: 1_000_000_000_000_000n },
        { status: 'success', result: undefined },
        { status: 'success', result: 4_000_000_000_000_000n }, // delta = 3.0e15 >= 2.985e15
      ],
    })
    const request = vi.fn(async ({ method }) => method === 'eth_accounts' ? [WALLET] : '0x2105')
    await executeMainnetSwap({
      provider: { request },
      quote: BASE_ERC20_QUOTE,
      walletAddress: WALLET,
      prepareTransaction: async () => BASE_ERC20_QUOTE.transactionRequest,
    })
    expect(mockCall).not.toHaveBeenCalled()
    expect(mockSendTransaction).toHaveBeenCalledTimes(1)
  })

  it('fails closed on unrecognized LI.FI selector when RPC lacks eth_simulateV1', async () => {
    mockReadContract.mockResolvedValue(10_000_000n)
    const request = vi.fn(async ({ method }) => method === 'eth_accounts' ? [WALLET] : '0x2105')
    await expect(executeMainnetSwap({
      provider: { request },
      quote: BASE_ERC20_QUOTE,
      walletAddress: WALLET,
      prepareTransaction: async () => ({ ...BASE_ERC20_QUOTE.transactionRequest, data: '0xdeadbeef00000000' }),
    })).rejects.toThrow(/calldata could not be verified.*simulation is unavailable/i)
    expect(mockCall).not.toHaveBeenCalled()
    expect(mockSendTransaction).not.toHaveBeenCalled()
  })

  it('allows unrecognized LI.FI selector only when simulateCalls proves received output meets toAmountMin', async () => {
    mockReadContract.mockResolvedValue(10_000_000n)
    mockWaitForReceipt.mockResolvedValueOnce({ status: 'unknown' })
    mockSimulateCalls.mockResolvedValueOnce({
      results: [
        { status: 'success', result: 1_000_000_000_000_000n },
        { status: 'success', result: undefined },
        { status: 'success', result: 4_000_000_000_000_000n },
      ],
    })
    const request = vi.fn(async ({ method }) => method === 'eth_accounts' ? [WALLET] : '0x2105')
    await executeMainnetSwap({
      provider: { request },
      quote: BASE_ERC20_QUOTE,
      walletAddress: WALLET,
      prepareTransaction: async () => ({ ...BASE_ERC20_QUOTE.transactionRequest, data: '0xdeadbeef00000000' }),
    })
    expect(mockCall).not.toHaveBeenCalled()
    expect(mockSendTransaction).toHaveBeenCalledTimes(1)
  })

  it('fails closed immediately on unrecognized selector for De¹ and Uniswap even if simulateCalls is available', async () => {
    mockReadContract.mockResolvedValue(10_000_000n)
    const request = vi.fn(async ({ method }) => method === 'eth_accounts' ? [WALLET] : '0x13b2')
    const cases = [
      { source: 'de1' as const, router: '0x6352a56caadc4f1e25cd6c75970fa768a3304e64' as const, spender: '0x6352a56caadc4f1e25cd6c75970fa768a3304e64' as const },
      { source: 'uniswap' as const, router: '0x8702463e73f74d0b6765abceb314ef07acb92650' as const, spender: '0x000000000022d473030f116ddee9f6b43ac78ba3' as const },
    ]
    for (const { source, router, spender } of cases) {
      await expect(executeMainnetSwap({
        provider: { request },
        quote: {
          ...BASE_ERC20_QUOTE,
          chainId: 5042,
          chainKey: 'Arc',
          approvalAddress: spender,
          external: { request: { source } },
        } as unknown as MainnetSwapQuote,
        walletAddress: WALLET,
        prepareTransaction: async () => ({ to: router, data: '0xdeadbeef00000000', value: '0x0' }),
      })).rejects.toThrow(/unrecognized swap calldata selector/i)
    }
    expect(mockSimulateCalls).not.toHaveBeenCalled()
    expect(mockSendTransaction).not.toHaveBeenCalled()
  })

  it('enforces client-side router, approval spender, and msg.value for ExternalSwapQuote (MSW-05)', async () => {
    const ATTACKER = '0x1111111111111111111111111111111111111111' as const
    const DE1_ROUTER = '0x6352a56caadc4f1e25cd6c75970fa768a3304e64' as const
    const request = vi.fn(async ({ method }) => method === 'eth_accounts' ? [WALLET] : '0x13b2')
    const arcDe1Quote = {
      ...BASE_ERC20_QUOTE,
      chainId: 5042,
      chainKey: 'Arc',
      approvalAddress: DE1_ROUTER,
      external: { request: { source: 'de1' as const } },
    } as unknown as MainnetSwapQuote

    // 1. Tampered approvalAddress -> blocked BEFORE any ERC-20 approve tx is sent
    await expect(executeMainnetSwap({
      provider: { request },
      quote: { ...arcDe1Quote, approvalAddress: ATTACKER },
      walletAddress: WALLET,
    })).rejects.toThrow(/approval spender does not match/i)
    expect(mockWriteContract).not.toHaveBeenCalled()

    // 2. Tampered transaction `to` address on external quote -> blocked
    mockReadContract.mockResolvedValue(10_000_000n)
    await expect(executeMainnetSwap({
      provider: { request },
      quote: arcDe1Quote,
      walletAddress: WALLET,
      prepareTransaction: async () => ({ to: ATTACKER, data: '0x90411a3200000000', value: '0x0' }),
    })).rejects.toThrow(/does not match the verified router or value/i)

    // 3. Non-zero msg.value on ERC-20 input -> blocked
    await expect(executeMainnetSwap({
      provider: { request },
      quote: arcDe1Quote,
      walletAddress: WALLET,
      prepareTransaction: async () => ({ to: DE1_ROUTER, data: '0x90411a3200000000', value: '0x1' }),
    })).rejects.toThrow(/does not match the verified router or value/i)

    // 4. Uniswap quote on wrong chain (Base instead of Arc) -> blocked
    await expect(executeMainnetSwap({
      provider: { request },
      quote: { ...BASE_ERC20_QUOTE, external: { request: { source: 'uniswap' as const } } } as unknown as MainnetSwapQuote,
      walletAddress: WALLET,
    })).rejects.toThrow(/unsupported swap router/i)
    expect(mockSendTransaction).not.toHaveBeenCalled()
  })

  it('verifies cross-chain LI.FI calldata client-side and blocks tampered destination receiver or unknown selector (MSW-04)', async () => {
    const crossAbi = parseAbi([
      'struct BridgeData { bytes32 transactionId; string bridge; string integrator; address referrer; address sendingAssetId; address receiver; uint256 minAmount; uint256 destinationChainId; bool hasSourceSwaps; bool hasDestinationCall; }',
      'struct RelayDepositoryData { bytes32 orderId; address refundTo; }',
      'function startBridgeTokensViaRelayDepository(BridgeData _bridgeData, RelayDepositoryData _relayData)',
    ])
    const crossQuote = {
      ...BASE_ERC20_QUOTE,
      toToken: {
        symbol: 'USDC', name: 'USD Coin',
        address: '0x3600000000000000000000000000000000000000' as const,
        decimals: 6, isNative: false,
      },
      toAmount: '9980000', toAmountMin: '9950000',
      external: { bridge: 'relaydepository', request: { source: 'lifi' as const, destination: 'Arc' } },
    } as unknown as MainnetSwapQuote

    mockReadContract.mockResolvedValue(10_000_000n)
    const request = vi.fn(async ({ method }) => method === 'eth_accounts' ? [WALLET] : '0x2105')

    // 1. Tampered receiver in BridgeData -> rejected before eth_call / sendTransaction
    const tamperedReceiver = encodeFunctionData({
      abi: crossAbi,
      functionName: 'startBridgeTokensViaRelayDepository',
      args: [
        {
          transactionId: `0x${'11'.repeat(32)}`, bridge: 'relaydepository', integrator: 'arcis-protocol',
          referrer: zeroAddress, sendingAssetId: BASE_ERC20_QUOTE.fromToken.address,
          receiver: '0x1111111111111111111111111111111111111111',
          minAmount: 10_000_000n, destinationChainId: 5042n, hasSourceSwaps: false, hasDestinationCall: false,
        },
        { orderId: `0x${'ab'.repeat(32)}`, refundTo: WALLET.toLowerCase() as `0x${string}` },
      ],
    })
    await expect(executeMainnetSwap({
      provider: { request }, quote: crossQuote, walletAddress: WALLET,
      prepareTransaction: async () => ({ ...BASE_ERC20_QUOTE.transactionRequest, data: tamperedReceiver }),
    })).rejects.toThrow(/recipient does not match/i)

    // 2. Unknown cross-chain selector -> rejected fail-closed
    await expect(executeMainnetSwap({
      provider: { request }, quote: crossQuote, walletAddress: WALLET,
      prepareTransaction: async () => ({ ...BASE_ERC20_QUOTE.transactionRequest, data: '0xdeadbeef00000000' }),
    })).rejects.toThrow(/unrecognized swap calldata selector/i)
    expect(mockCall).not.toHaveBeenCalled()
    expect(mockSendTransaction).not.toHaveBeenCalled()

    // 3. Valid cross-chain BridgeData -> verified and broadcast
    const validCross = encodeFunctionData({
      abi: crossAbi,
      functionName: 'startBridgeTokensViaRelayDepository',
      args: [
        {
          transactionId: `0x${'11'.repeat(32)}`, bridge: 'relaydepository', integrator: 'arcis-protocol',
          referrer: zeroAddress, sendingAssetId: BASE_ERC20_QUOTE.fromToken.address,
          receiver: WALLET.toLowerCase() as `0x${string}`,
          minAmount: 10_000_000n, destinationChainId: 5042n, hasSourceSwaps: false, hasDestinationCall: false,
        },
        { orderId: `0x${'ab'.repeat(32)}`, refundTo: WALLET.toLowerCase() as `0x${string}` },
      ],
    })
    mockWaitForReceipt.mockResolvedValueOnce({ status: 'unknown' })
    await executeMainnetSwap({
      provider: { request }, quote: crossQuote, walletAddress: WALLET,
      prepareTransaction: async () => ({ ...BASE_ERC20_QUOTE.transactionRequest, data: validCross }),
    })
    expect(mockCall).toHaveBeenCalledTimes(1)
    expect(mockSendTransaction).toHaveBeenCalledTimes(1)
  })

  it('resets Ethereum Mainnet USDT allowance to 0 before approving a higher amount (MSW-07)', async () => {
    const ETH_USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7' as const
    const ETH_ROUTER = '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE' as const
    const RESET_HASH = '0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
    const ethUsdtCalldata = encodeFunctionData({
      abi: LIFI_TEST_ABI,
      functionName: 'swapTokensSingleV3ERC20ToNative',
      args: [
        `0x${'33'.repeat(32)}`, 'arcis-protocol', '', WALLET.toLowerCase() as `0x${string}`, 2_985_000_000_000_000n,
        { callTo: ETH_ROUTER, approveTo: ETH_ROUTER, sendingAssetId: ETH_USDT, receivingAssetId: zeroAddress, fromAmount: 10_000_000n, callData: '0x', requiresDeposit: false },
      ],
    })
    const ethUsdtQuote: MainnetSwapQuote = {
      ...BASE_ERC20_QUOTE,
      chainId: 1,
      chainKey: 'Ethereum',
      fromToken: { symbol: 'USDT', name: 'Tether USD', address: ETH_USDT, decimals: 6, isNative: false },
      approvalAddress: ETH_ROUTER,
      transactionRequest: { to: ETH_ROUTER, data: ethUsdtCalldata, value: '0x0' },
    }
    mockReadContract.mockResolvedValueOnce(5_000_000n) // non-zero existing allowance < 10_000_000n
    mockWriteContract.mockResolvedValueOnce(RESET_HASH).mockResolvedValueOnce(APPROVE_HASH)
    mockWaitForReceipt
      .mockResolvedValueOnce({ status: 'success', transactionHash: RESET_HASH })
      .mockResolvedValueOnce({ status: 'success', transactionHash: APPROVE_HASH })
      .mockResolvedValueOnce({ status: 'success', transactionHash: SWAP_HASH })

    const res = await executeMainnetSwap({
      provider: mockProvider(1),
      quote: ethUsdtQuote,
      walletAddress: WALLET,
    })

    expect(res.status).toBe('success')
    expect(mockWriteContract).toHaveBeenCalledTimes(2)
    expect(mockWriteContract.mock.calls[0][0]).toMatchObject({ address: ETH_USDT, functionName: 'approve', args: [ETH_ROUTER, 0n] })
    expect(mockWriteContract.mock.calls[1][0]).toMatchObject({ address: ETH_USDT, functionName: 'approve', args: [ETH_ROUTER, 10_000_000n] })
    expect(mockSendTransaction).toHaveBeenCalledTimes(1)
  })

  it('auto-detects non-standard ERC-20 tokens that require zero-reset when direct approve simulation reverts (MSW-07)', async () => {
    const RESET_HASH = '0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd'
    mockReadContract.mockResolvedValueOnce(2_000_000n) // non-zero allowance < 10_000_000n
    mockCall
      .mockRejectedValueOnce(new Error('execution reverted')) // direct approve(needed) reverts
      .mockResolvedValueOnce({ data: '0x' }) // approve(0n) succeeds
    mockWriteContract.mockResolvedValueOnce(RESET_HASH).mockResolvedValueOnce(APPROVE_HASH)
    mockWaitForReceipt
      .mockResolvedValueOnce({ status: 'success', transactionHash: RESET_HASH })
      .mockResolvedValueOnce({ status: 'success', transactionHash: APPROVE_HASH })
      .mockResolvedValueOnce({ status: 'unknown', transactionHash: SWAP_HASH })

    await executeMainnetSwap({
      provider: mockProvider(),
      quote: BASE_ERC20_QUOTE,
      walletAddress: WALLET,
    })

    expect(mockWriteContract).toHaveBeenCalledTimes(2)
    expect(mockWriteContract.mock.calls[0][0].args[1]).toBe(0n)
    expect(mockWriteContract.mock.calls[1][0].args[1]).toBe(10_000_000n)
  })

  it('applies baseFeePerGas: 0n and gasPrice: 0n in simulateCalls when Arc output is ERC-20 USDC (MSW-09)', async () => {
    const ARC_USDC = '0x3600000000000000000000000000000000000000' as const
    const ARC_EURC = '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1' as const
    const ARC_ROUTER = '0xa4072583658fae592a3506a42431cb6316a8d40b' as const
    const arcSwapAbi = parseAbi([
      'struct SwapData { address callTo; address approveTo; address sendingAssetId; address receivingAssetId; uint256 fromAmount; bytes callData; bool requiresDeposit; }',
      'function swapTokensSingleV3ERC20ToERC20(bytes32 _transactionId, string _integrator, string _referrer, address payable _receiver, uint256 _minAmountOut, SwapData _swapData)',
    ])
    const arcCalldata = encodeFunctionData({
      abi: arcSwapAbi,
      functionName: 'swapTokensSingleV3ERC20ToERC20',
      args: [
        `0x${'44'.repeat(32)}`, 'arcis-protocol', '', WALLET.toLowerCase() as `0x${string}`, 5_200_000n,
        { callTo: ARC_ROUTER, approveTo: ARC_ROUTER, sendingAssetId: ARC_EURC, receivingAssetId: ARC_USDC, fromAmount: 5_000_000n, callData: '0x', requiresDeposit: false },
      ],
    })
    const arcEurcToUsdcQuote: MainnetSwapQuote = {
      ...BASE_ERC20_QUOTE,
      chainId: 5042,
      chainKey: 'Arc',
      fromToken: { symbol: 'EURC', name: 'Euro Coin', address: ARC_EURC, decimals: 6, isNative: false },
      toToken: { symbol: 'USDC', name: 'USD Coin', address: ARC_USDC, decimals: 6, isNative: false },
      fromAmount: '5',
      fromAmountBaseUnits: '5000000',
      toAmount: '5250000',
      toAmountFormatted: '5.25',
      toAmountMin: '5200000',
      toAmountMinFormatted: '5.2',
      approvalAddress: ARC_ROUTER,
      transactionRequest: { to: ARC_ROUTER, data: arcCalldata, value: '0x0' },
    }
    mockReadContract.mockResolvedValueOnce(5_000_000n)
    mockWaitForReceipt.mockResolvedValueOnce({ status: 'unknown' })
    mockSimulateCalls.mockResolvedValueOnce({
      results: [
        { status: 'success', result: 1_000_000n },
        { status: 'success', result: undefined },
        { status: 'success', result: 6_250_000n },
      ],
    })
    const request = vi.fn(async ({ method }) => method === 'eth_accounts' ? [WALLET] : '0x13b2')
    await executeMainnetSwap({
      provider: { request },
      quote: arcEurcToUsdcQuote,
      walletAddress: WALLET,
      prepareTransaction: async () => arcEurcToUsdcQuote.transactionRequest,
    })

    expect(mockSimulateCalls).toHaveBeenCalledWith(expect.objectContaining({
      blockOverrides: { baseFeePerGas: 0n },
      calls: expect.arrayContaining([
        expect.objectContaining({ to: ARC_ROUTER, data: arcCalldata, gasPrice: 0n }),
      ]),
    }))
    expect(mockSendTransaction).toHaveBeenCalledTimes(1)
  })
})
