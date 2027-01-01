import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bridgeMessage, gatewayMintReceipt, irisMessage, mintReceipt, SPEC_HASH, type BurnSpec } from './helpers/bridgeFixtures.js'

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

const recipient = '0x1111111111111111111111111111111111111111'
const stranger = '0x2222222222222222222222222222222222222222'
const burnTxHash = `0x${'a'.repeat(64)}`
const destTxHash = `0x${'b'.repeat(64)}`
const otherTxHash = `0x${'c'.repeat(64)}`

const burn = (over: Partial<BurnSpec> = {}): BurnSpec => ({
  from: 'Arc', to: 'Monad', amount: 10_000_000n, recipient, sender: recipient, nonce: 1n, ...over,
})
const atSource = (spec: BurnSpec) => bridgeMessage({ ...spec, nonce: undefined, feeExecuted: undefined })
const probe = (spec: BurnSpec, over: Record<string, unknown> = {}) =>
  probeBridgeDeliveryStep({
    deliveryKey: `cctp:${burnTxHash}`, mode: 'direct', sourceChain: spec.from, destChain: spec.to, amount: '10', tokenSymbol: 'USDC',
    recipientAddress: recipient, userAddress: recipient, burnTxHash, partiesVerified: true, sourceMessage: atSource(spec), ...over,
  })
const stubApi = (json: unknown) => {
  const mock = vi.fn(async (..._args: unknown[]) => ({ ok: true, status: 200, json: async () => json }))
  vi.stubGlobal('fetch', mock)
  return mock
}

describe('bridgeDeliverySteps — Mainnet & non-Gateway CCTP support (P0-3)', () => {
  beforeEach(() => {
    savedRecords.length = 0
    vi.clearAllMocks()
    for (const mock of [mockGetTransactionReceipt, mockGetBlockNumber, mockGetLogs]) mock.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('tracks a Mainnet non-Gateway CCTP v2 bridge (Arc -> Monad) against production Iris and Monad contracts', async () => {
    const spec = burn()
    const fetchMock = stubApi({ messages: [irisMessage(spec, { forwardTxHash: destTxHash })] })
    mockGetTransactionReceipt.mockResolvedValue(mintReceipt(destTxHash, spec))

    expect(await probe(spec)).toMatchObject({ done: true, status: 'confirmed', stage: 'confirmed', destTxHash, receivedAmount: '10' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toBe(`https://iris-api.circle.com/v2/messages/26?transactionHash=${burnTxHash}`)
    expect(savedRecords.at(-1)?.destExplorerUrl).toBe(`https://monadscan.com/tx/${destTxHash}`)
  })

  it('does not confirm with a mint of another bridge, whoever names it', async () => {
    const spec = burn()
    // Same recipient and amount, but an older message.
    mockGetTransactionReceipt.mockResolvedValue(mintReceipt(otherTxHash, { ...spec, nonce: 9n }))
    mockGetBlockNumber.mockResolvedValue(50_000n)
    mockGetLogs.mockResolvedValue([])

    stubApi({ messages: [irisMessage(spec)] })
    expect(await probe(spec, { mintTxHash: otherTxHash })).toMatchObject({ done: false, status: 'pending' })
    expect(mockGetTransactionReceipt).toHaveBeenCalled()

    // Circle's answer about a different burn is not read as ours either.
    stubApi({ messages: [irisMessage(burn({ sender: stranger }), { forwardTxHash: destTxHash })] })
    expect(await probe(spec)).toMatchObject({ done: false, status: 'pending' })
    expect(mockSettleServerBridgeHistory).not.toHaveBeenCalled()
  })

  it('stops at once for a record without a verified source message', async () => {
    const fetchMock = stubApi({ messages: [] })
    expect(await probe(burn(), { sourceMessage: undefined })).toMatchObject({ done: true, status: 'pending' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  describe('Gateway', () => {
    const transferId = 'gw_mainnet_transfer_123'
    const mint = { to: 'Base', mode: 'mainnet' as const, recipient, depositor: recipient, amount: 25_000_000n }
    const gateway = () => probeBridgeDeliveryStep({
      deliveryKey: `gateway:${transferId}`, mode: 'gateway', sourceChain: 'Arc', destChain: 'Base', amount: '25', tokenSymbol: 'USDC',
      recipientAddress: recipient, userAddress: recipient, gatewayTransferId: transferId,
    })
    const details = { status: 'confirmed', transactionHash: destTxHash, burnIntents: [{ transferSpecHash: SPEC_HASH }] }

    it('tracks a Mainnet Gateway bridge (Arc -> Base) against production Gateway API and Base Mainnet USDC', async () => {
      const fetchMock = stubApi(details)
      mockGetTransactionReceipt.mockResolvedValue(gatewayMintReceipt(destTxHash, mint))

      expect(await gateway()).toMatchObject({ done: true, status: 'confirmed', stage: 'confirmed', destTxHash, receivedAmount: '25' })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(String(fetchMock.mock.calls[0][0])).toBe(`https://gateway-api.circle.com/v1/transfer/${transferId}`)
      expect(savedRecords.at(-1)?.destExplorerUrl).toBe(`https://basescan.org/tx/${destTxHash}`)
      expect(savedRecords.at(-1)).toMatchObject({ partiesVerified: true, userAddress: recipient })
      expect(mockSettleServerBridgeHistory).toHaveBeenCalledOnce()
    })

    it('writes no history row for a wallet that did not pay', async () => {
      stubApi(details)
      mockGetTransactionReceipt.mockResolvedValue(gatewayMintReceipt(destTxHash, { ...mint, depositor: stranger }))
      expect(await gateway()).toMatchObject({ status: 'confirmed' })
      expect(savedRecords.at(-1).partiesVerified).toBeUndefined()
      expect(savedRecords.at(-1).userAddress).toBeUndefined()
      expect(mockSettleServerBridgeHistory).not.toHaveBeenCalled()
    })
  })

  it('keeps Testnet CCTP bridges scoped to sandbox Iris API', async () => {
    const fetchMock = stubApi({ messages: [] })
    const result = await probe(burn({ from: 'Arc_Testnet', to: 'Base_Sepolia' }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toBe(`https://iris-api-sandbox.circle.com/v2/messages/26?transactionHash=${burnTxHash}`)
    expect(result.done).toBe(false)
    expect(result.status).toBe('pending')
  })

  it('uses Edge Mainnet non-CREATE2 MessageTransmitterV2 and TokenMessengerV2 contracts (P0-4)', async () => {
    const spec = burn({ to: 'Edge', nonce: 2n })
    stubApi({ messages: [irisMessage(spec)] })
    mockGetBlockNumber.mockResolvedValue(50_000n)
    mockGetLogs.mockResolvedValue([{ transactionHash: destTxHash }])
    mockGetTransactionReceipt.mockResolvedValue(mintReceipt(destTxHash, spec))

    expect(await probe(spec)).toMatchObject({ done: true, status: 'confirmed', stage: 'confirmed', destTxHash, receivedAmount: '10' })
    expect(mockGetLogs).toHaveBeenCalledWith(expect.objectContaining({ address: '0x5b61381Fc9e58E70EfC13a4A97516997019198ee' }))
    expect(mockSettleServerBridgeHistory).toHaveBeenCalledWith(expect.objectContaining({ networkMode: 'mainnet', destChain: 'Edge' }))
  })

  it('settles a forwarded Mainnet burn with the amount that arrived and preserves networkMode', async () => {
    // 5 USDC for the user + 3.5 USDC reserved for the Ethereum forwarder.
    const spec = burn({ to: 'Ethereum', amount: 8_500_000n, maxFee: 3_500_000n, feeExecuted: 3_500_000n, nonce: 3n })
    stubApi({ messages: [irisMessage(spec, { forwardTxHash: destTxHash })] })
    mockGetTransactionReceipt.mockResolvedValue(mintReceipt(destTxHash, spec))

    const result = await probe(spec, { networkMode: 'mainnet', amount: '5', expectedMaxFeeUnits: '3500000', isPrivate: true })
    expect(result).toMatchObject({ done: true, status: 'confirmed', destTxHash, receivedAmount: '5' })
    expect(savedRecords.at(-1)).toMatchObject({ networkMode: 'mainnet', expectedMaxFeeUnits: '3500000' })
    expect(mockSettleServerBridgeHistory).toHaveBeenCalledWith(
      expect.objectContaining({ networkMode: 'mainnet', destChain: 'Ethereum', isPrivate: true })
    )
  })

  it('retries eth_getLogs with a 99-block window when a public RPC rejects a 999-block range (Edge/X_Layer)', async () => {
    const spec = burn({ to: 'Edge', nonce: 4n })
    stubApi({ messages: [irisMessage(spec)] })
    mockGetBlockNumber.mockResolvedValue(50_000n)
    mockGetLogs
      .mockRejectedValueOnce(new Error('You can make eth_getLogs requests with up to a 100 block range'))
      .mockResolvedValueOnce([{ transactionHash: destTxHash }])
    mockGetTransactionReceipt.mockResolvedValue(mintReceipt(destTxHash, spec))

    expect(await probe(spec, { networkMode: 'mainnet' })).toMatchObject({ done: true, status: 'confirmed', destTxHash, receivedAmount: '10' })
    expect(mockGetLogs).toHaveBeenCalledTimes(2)
    expect(mockGetLogs).toHaveBeenNthCalledWith(2, expect.objectContaining({ fromBlock: 48_000n, toBlock: 48_099n }))
  })

  it('scans the same blocks again when a found receipt could not be read', async () => {
    const spec = burn({ to: 'Edge' })
    stubApi({ messages: [irisMessage(spec)] })
    mockGetBlockNumber.mockResolvedValue(50_000n)
    mockGetLogs.mockResolvedValue([{ transactionHash: destTxHash }])
    mockGetTransactionReceipt.mockRejectedValue(new Error('rpc down'))
    expect(await probe(spec)).toMatchObject({ done: false })
    expect(savedRecords.at(-1).lastScannedBlock).toBeUndefined()
  })
})
