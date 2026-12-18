import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeAbiParameters, encodeEventTopics, parseAbi, zeroAddress, type Hex } from 'viem'
import { CCTP_CONTRACTS, MAINNET_NETWORKS } from '../../src/config/networks/networkRegistry.js'

const mockGetTransactionReceipt = vi.fn()
const mockGetBlockNumber = vi.fn()
const mockGetLogs = vi.fn()

vi.mock('viem', async (importOriginal) => {
  const actual = await importOriginal<typeof import('viem')>()
  return {
    ...actual,
    createPublicClient: vi.fn(() => ({
      getTransactionReceipt: mockGetTransactionReceipt,
      getBlockNumber: mockGetBlockNumber,
      getLogs: mockGetLogs,
    })),
  }
})

const savedRecords: any[] = []
vi.mock('../_utils/bridgeTracking.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../_utils/bridgeTracking.js')>()
  return {
    ...actual,
    getBridgeDelivery: vi.fn(async () => null),
    saveBridgeDelivery: vi.fn(async (record: any) => {
      savedRecords.push(structuredClone(record))
      return true
    }),
  }
})

const mockSettleServerBridgeHistory = vi.fn(async (_params?: any) => undefined)
vi.mock('../_utils/historyStore.js', () => ({
  settleServerBridgeHistory: (params: any) => mockSettleServerBridgeHistory(params),
}))

import { probeBridgeDeliveryStep } from '../../workflows/bridgeDeliverySteps.js'

const MINT_AND_WITHDRAW_ABI = parseAbi([
  'event MintAndWithdraw(address indexed mintRecipient, uint256 amount, address indexed mintToken, uint256 feeCollected)',
])

const ERC20_TRANSFER_ABI = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
])

describe('bridgeDeliverySteps — Mainnet & non-Gateway CCTP support (P0-3)', () => {
  const recipient = '0x1111111111111111111111111111111111111111'
  const burnTxHash = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  const destTxHash = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'

  beforeEach(() => {
    savedRecords.length = 0
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('tracks a Mainnet non-Gateway CCTP v2 bridge (Arc -> Monad) against production Iris and Monad contracts', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        messages: [
          {
            status: 'complete',
            forwardTxHash: destTxHash,
            decodedMessage: {
              sourceDomain: '26',
              destinationDomain: '15',
              nonce: '0x01',
              messageBody: '0x1234',
              decodedMessageBody: {
                mintRecipient: recipient,
                burnToken: MAINNET_NETWORKS.Arc.tokens.USDC,
                amount: '10000000',
              },
            },
          },
        ],
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const monadUsdc = MAINNET_NETWORKS.Monad.tokens.USDC as Hex
    const topics = encodeEventTopics({
      abi: MINT_AND_WITHDRAW_ABI,
      eventName: 'MintAndWithdraw',
      args: {
        mintRecipient: recipient as Hex,
        mintToken: monadUsdc,
      },
    })
    const data = encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'uint256' }],
      [10_000_000n, 0n]
    )

    mockGetTransactionReceipt.mockResolvedValueOnce({
      status: 'success',
      transactionHash: destTxHash,
      gasUsed: 100_000n,
      effectiveGasPrice: 1_000_000_000n,
      logs: [
        {
          address: CCTP_CONTRACTS.mainnet.tokenMessenger,
          topics,
          data,
        },
      ],
    })

    const result = await probeBridgeDeliveryStep({
      deliveryKey: `cctp:${burnTxHash}`,
      mode: 'direct',
      sourceChain: 'Arc',
      destChain: 'Monad',
      amount: '10',
      tokenSymbol: 'USDC',
      recipientAddress: recipient,
      userAddress: recipient,
      burnTxHash,
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String((fetchMock.mock.calls[0] as any)[0])).toBe(
      `https://iris-api.circle.com/v2/messages/26?transactionHash=${burnTxHash}`
    )
    expect(result).toMatchObject({
      done: true,
      status: 'confirmed',
      stage: 'confirmed',
      destTxHash,
      receivedAmount: '10',
    })
    expect(savedRecords.at(-1)?.destExplorerUrl).toBe(`https://monadscan.com/tx/${destTxHash}`)
  })

  it('tracks a Mainnet Gateway bridge (Arc -> Base) against production Gateway API and Base Mainnet USDC', async () => {
    const transferId = 'gw_mainnet_transfer_123'
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        status: 'confirmed',
        forwardingDetails: { transactionHash: destTxHash },
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const baseUsdc = MAINNET_NETWORKS.Base.tokens.USDC as Hex
    const topics = encodeEventTopics({
      abi: ERC20_TRANSFER_ABI,
      eventName: 'Transfer',
      args: {
        from: zeroAddress,
        to: recipient as Hex,
      },
    })
    const data = encodeAbiParameters([{ type: 'uint256' }], [25_000_000n])

    mockGetTransactionReceipt.mockResolvedValueOnce({
      status: 'success',
      transactionHash: destTxHash,
      gasUsed: 80_000n,
      effectiveGasPrice: 100_000_000n,
      logs: [
        {
          address: baseUsdc,
          topics,
          data,
        },
      ],
    })

    const result = await probeBridgeDeliveryStep({
      deliveryKey: `gateway:${transferId}`,
      mode: 'gateway',
      sourceChain: 'Arc',
      destChain: 'Base',
      amount: '25',
      tokenSymbol: 'USDC',
      recipientAddress: recipient,
      userAddress: recipient,
      gatewayTransferId: transferId,
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String((fetchMock.mock.calls[0] as any)[0])).toBe(
      `https://gateway-api.circle.com/v1/transfer/${transferId}`
    )
    expect(result).toMatchObject({
      done: true,
      status: 'confirmed',
      stage: 'confirmed',
      destTxHash,
      receivedAmount: '25',
    })
    expect(savedRecords.at(-1)?.destExplorerUrl).toBe(`https://basescan.org/tx/${destTxHash}`)
  })

  it('keeps Testnet CCTP bridges scoped to sandbox Iris API', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ messages: [] }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await probeBridgeDeliveryStep({
      deliveryKey: `cctp:${burnTxHash}`,
      mode: 'direct',
      sourceChain: 'Arc_Testnet',
      destChain: 'Base_Sepolia',
      amount: '5',
      tokenSymbol: 'USDC',
      recipientAddress: recipient,
      userAddress: recipient,
      burnTxHash,
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String((fetchMock.mock.calls[0] as any)[0])).toBe(
      `https://iris-api-sandbox.circle.com/v2/messages/26?transactionHash=${burnTxHash}`
    )
    expect(result.done).toBe(false)
    expect(result.status).toBe('pending')
  })

  it('uses Edge Mainnet non-CREATE2 MessageTransmitterV2 and TokenMessengerV2 contracts (P0-4)', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        messages: [
          {
            status: 'complete',
            decodedMessage: {
              sourceDomain: '26',
              destinationDomain: '28',
              nonce: '0x02',
              messageBody: '0x5678',
              decodedMessageBody: {
                mintRecipient: recipient,
                burnToken: MAINNET_NETWORKS.Arc.tokens.USDC,
                amount: '15000000',
              },
            },
          },
        ],
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    mockGetBlockNumber.mockResolvedValueOnce(50_000n)
    mockGetLogs.mockResolvedValueOnce([
      {
        transactionHash: destTxHash,
        args: { messageBody: '0x5678' },
      },
    ])

    const edgeUsdc = MAINNET_NETWORKS.Edge.tokens.USDC as Hex
    const topics = encodeEventTopics({
      abi: MINT_AND_WITHDRAW_ABI,
      eventName: 'MintAndWithdraw',
      args: {
        mintRecipient: recipient as Hex,
        mintToken: edgeUsdc,
      },
    })
    const data = encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'uint256' }],
      [15_000_000n, 0n]
    )

    mockGetTransactionReceipt.mockResolvedValueOnce({
      status: 'success',
      transactionHash: destTxHash,
      gasUsed: 120_000n,
      effectiveGasPrice: 1_000_000_000n,
      logs: [
        {
          address: MAINNET_NETWORKS.Edge.cctpContracts!.tokenMessenger,
          topics,
          data,
        },
      ],
    })

    const result = await probeBridgeDeliveryStep({
      deliveryKey: `cctp:${burnTxHash}`,
      mode: 'direct',
      sourceChain: 'Arc',
      destChain: 'Edge',
      amount: '15',
      tokenSymbol: 'USDC',
      recipientAddress: recipient,
      userAddress: recipient,
      burnTxHash,
    })

    expect(mockGetLogs).toHaveBeenCalledWith(
      expect.objectContaining({
        address: '0x5b61381Fc9e58E70EfC13a4A97516997019198ee',
      })
    )
    expect(result).toMatchObject({
      done: true,
      status: 'confirmed',
      stage: 'confirmed',
      destTxHash,
      receivedAmount: '15',
    })
    expect(mockSettleServerBridgeHistory).toHaveBeenCalledWith(
      expect.objectContaining({ networkMode: 'mainnet', destChain: 'Edge' })
    )
  })

  it('matches forwarded Mainnet burn amounts exactly via expectedMaxFeeUnits and preserves networkMode', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        messages: [
          {
            status: 'complete',
            forwardTxHash: destTxHash,
            decodedMessage: {
              sourceDomain: '26',
              destinationDomain: '0',
              nonce: '0x03',
              messageBody: '0x5678',
              decodedMessageBody: {
                mintRecipient: recipient,
                burnToken: MAINNET_NETWORKS.Arc.tokens.USDC,
                // 5 USDC user amount + 3.5 USDC reserved Ethereum L1 forwarder fee (> 10% + 1 USDC tolerance)
                amount: '8500000',
              },
            },
          },
        ],
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const ethUsdc = MAINNET_NETWORKS.Ethereum.tokens.USDC as Hex
    const topics = encodeEventTopics({
      abi: MINT_AND_WITHDRAW_ABI,
      eventName: 'MintAndWithdraw',
      args: {
        mintRecipient: recipient as Hex,
        mintToken: ethUsdc,
      },
    })
    const data = encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'uint256' }],
      [5_000_000n, 3_500_000n]
    )

    mockGetTransactionReceipt.mockResolvedValueOnce({
      status: 'success',
      transactionHash: destTxHash,
      gasUsed: 120_000n,
      effectiveGasPrice: 20_000_000_000n,
      logs: [
        {
          address: CCTP_CONTRACTS.mainnet.tokenMessenger,
          topics,
          data,
        },
      ],
    })

    const result = await probeBridgeDeliveryStep({
      deliveryKey: `cctp:${burnTxHash}`,
      mode: 'direct',
      networkMode: 'mainnet',
      sourceChain: 'Arc',
      destChain: 'Ethereum',
      amount: '5',
      tokenSymbol: 'USDC',
      expectedMaxFeeUnits: '3500000',
      recipientAddress: recipient,
      userAddress: recipient,
      burnTxHash,
    })

    expect(result).toMatchObject({
      done: true,
      status: 'confirmed',
      destTxHash,
      receivedAmount: '5',
    })
    expect(savedRecords.at(-1)).toMatchObject({
      networkMode: 'mainnet',
      expectedMaxFeeUnits: '3500000',
    })
    expect(mockSettleServerBridgeHistory).toHaveBeenCalledWith(
      expect.objectContaining({ networkMode: 'mainnet', destChain: 'Ethereum' })
    )
  })

  it('retries eth_getLogs with a 99-block window when a public RPC rejects a 999-block range (Edge/X_Layer)', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        messages: [
          {
            status: 'complete',
            decodedMessage: {
              sourceDomain: '26',
              destinationDomain: '28',
              nonce: '0x04',
              messageBody: '0x9999',
              decodedMessageBody: {
                mintRecipient: recipient,
                burnToken: MAINNET_NETWORKS.Arc.tokens.USDC,
                amount: '15000000',
              },
            },
          },
        ],
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    mockGetBlockNumber.mockResolvedValueOnce(50_000n)
    mockGetLogs
      .mockRejectedValueOnce(new Error('You can make eth_getLogs requests with up to a 100 block range'))
      .mockResolvedValueOnce([
        {
          transactionHash: destTxHash,
          args: { messageBody: '0x9999' },
        },
      ])

    const edgeUsdc = MAINNET_NETWORKS.Edge.tokens.USDC as Hex
    const topics = encodeEventTopics({
      abi: MINT_AND_WITHDRAW_ABI,
      eventName: 'MintAndWithdraw',
      args: {
        mintRecipient: recipient as Hex,
        mintToken: edgeUsdc,
      },
    })
    const data = encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'uint256' }],
      [15_000_000n, 0n]
    )

    mockGetTransactionReceipt.mockResolvedValueOnce({
      status: 'success',
      transactionHash: destTxHash,
      gasUsed: 120_000n,
      effectiveGasPrice: 1_000_000_000n,
      logs: [
        {
          address: MAINNET_NETWORKS.Edge.cctpContracts!.tokenMessenger,
          topics,
          data,
        },
      ],
    })

    const result = await probeBridgeDeliveryStep({
      deliveryKey: `cctp:${burnTxHash}`,
      mode: 'direct',
      networkMode: 'mainnet',
      sourceChain: 'Arc',
      destChain: 'Edge',
      amount: '15',
      tokenSymbol: 'USDC',
      recipientAddress: recipient,
      userAddress: recipient,
      burnTxHash,
    })

    expect(mockGetLogs).toHaveBeenCalledTimes(2)
    expect(mockGetLogs).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        fromBlock: 48_000n,
        toBlock: 48_099n,
      })
    )
    expect(result).toMatchObject({
      done: true,
      status: 'confirmed',
      destTxHash,
      receivedAmount: '15',
    })
  })
})
