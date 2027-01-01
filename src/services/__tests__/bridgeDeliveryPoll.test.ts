// src/services/__tests__/bridgeDeliveryPoll.test.ts
//
// Regression guard for the background CCTP/Gateway destination polls.
//
// Before the registry existed, a burn was tracked by two independent
// `(async () => { … })()` loops (the happy path and the failure-recovery path)
// and neither could be stopped: closing the modal left up to 300 × 3s of work
// running against a receipt nobody was looking at. The contract here is:
//
//   1. One poll per delivery — a second `track` joins instead of duplicating.
//   2. Cancellable — the runner sees `signal.aborted` and the key is freed.
//   3. A joiner can never cancel the owner's poll.
//   4. A failing runner is contained and still releases its key.

import { describe, it, expect, afterEach, vi } from 'vitest'
import {
  trackBridgeDelivery,
  isBridgeDeliveryTracked,
  cancelAllBridgeDeliveries,
  resetBridgeDeliveryTracking,
} from '../bridgeDeliveryPoll'
import { applyConfirmedDelivery, isSameDelivery, pollDestinationDelivery } from '../bridge/bridgeDeliveryTracker'

/** Lets the tracked runner's promise chain advance a few macrotasks. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('bridge delivery poll registry', () => {
  afterEach(() => {
    resetBridgeDeliveryTracking()
  })

  it('runs one poll per delivery and makes an identical delivery join it', async () => {
    const starts: string[] = []

    const owner = trackBridgeDelivery('cctp:0xabc', async () => {
      starts.push('owner')
      await flush()
    })
    const joiner = trackBridgeDelivery('cctp:0xabc', async () => {
      starts.push('joiner')
    })

    expect(owner.alreadyTracked).toBe(false)
    expect(joiner.alreadyTracked).toBe(true)
    expect(isBridgeDeliveryTracked('cctp:0xabc')).toBe(true)

    await flush()
    expect(starts).toEqual(['owner'])
  })

  it('aborts a cancelled delivery and frees its key for a later poll', async () => {
    let signalSeen: AbortSignal | null = null

    const handle = trackBridgeDelivery('cctp:0xdef', async (signal) => {
      signalSeen = signal
      await flush()
    })

    handle.cancel()
    await flush()

    expect((signalSeen as AbortSignal | null)?.aborted).toBe(true)
    expect(isBridgeDeliveryTracked('cctp:0xdef')).toBe(false)

    // The key is released, so the same burn can be tracked again (e.g. the user
    // reopens the modal while the mint is still in flight).
    const restarted = trackBridgeDelivery('cctp:0xdef', async () => {})
    expect(restarted.alreadyTracked).toBe(false)
    restarted.cancel()
  })

  it('treats a joiner cancel as a no-op so it cannot stop the owner poll', async () => {
    let ownerSignal: AbortSignal | null = null

    const owner = trackBridgeDelivery('gateway:transfer-1', async (signal) => {
      ownerSignal = signal
      await flush()
      await flush()
    })
    const joiner = trackBridgeDelivery('gateway:transfer-1', async () => {})

    joiner.cancel()
    await flush()

    expect((ownerSignal as AbortSignal | null)?.aborted).toBe(false)
    expect(isBridgeDeliveryTracked('gateway:transfer-1')).toBe(true)

    owner.cancel()
    await flush()
    expect(isBridgeDeliveryTracked('gateway:transfer-1')).toBe(false)
  })

  it('contains a failing runner without throwing or leaking the key', async () => {
    expect(() =>
      trackBridgeDelivery('cctp:0xfailed', async () => {
        throw new Error('runner failed')
      })
    ).not.toThrow()

    await flush()
    expect(isBridgeDeliveryTracked('cctp:0xfailed')).toBe(false)
  })

  it('aborts every tracked delivery on cancelAll (wallet disconnect)', async () => {
    const signals: AbortSignal[] = []

    trackBridgeDelivery('cctp:0x1', async (signal) => {
      signals.push(signal)
      await flush()
    })
    trackBridgeDelivery('gateway:transfer-2', async (signal) => {
      signals.push(signal)
      await flush()
    })

    cancelAllBridgeDeliveries()
    await flush()

    expect(signals).toHaveLength(2)
    expect(signals.every((signal) => signal.aborted)).toBe(true)
    expect(isBridgeDeliveryTracked('cctp:0x1')).toBe(false)
    expect(isBridgeDeliveryTracked('gateway:transfer-2')).toBe(false)
  })

  it('always publishes destExplorerUrl on destination confirmation for both direct and gateway bridges', async () => {
    const destHash = '0x' + 'd'.repeat(64)
    const burnHash = '0x' + 'b'.repeat(64)

    for (const isGateway of [false, true]) {
      const updateBroadcast = vi.fn()
      const setIsBridgePending = vi.fn()
      const setSuccessReceipt = vi.fn()
      const onSuccess = vi.fn()

      await applyConfirmedDelivery({
        isGateway,
        burnTxHash: burnHash,
        destTxHash: destHash,
        sourceChain: 'Arc_Testnet',
        destChain: 'Base_Sepolia',
        targetRecipient: '0x1111111111111111111111111111111111111111',
        amount: '10',
        deliveredTokenSymbol: 'USDC',
        deliveredTokenIcon: undefined,
        connectedAddress: '0x1111111111111111111111111111111111111111',
        isPrivateBridge: false,
        broadcastId: 'bridge-1',
        networkMode: 'testnet',
        receivedAmount: '10',
        destFee: '0.01 USDC',
        setSuccessReceipt,
        setIsBridgePending,
        updateBroadcast,
        onSuccess,
      })

      expect(updateBroadcast).toHaveBeenCalledWith(
        'bridge-1',
        expect.objectContaining({
          status: 'success',
          badgeText: 'Confirmed',
          details: expect.objectContaining({
            network: 'Base_Sepolia',
            txHash: destHash,
            destTxHash: destHash,
            explorerUrl: `https://sepolia.basescan.org/tx/${destHash}`,
            destExplorerUrl: `https://sepolia.basescan.org/tx/${destHash}`,
          }),
        })
      )
      const details = updateBroadcast.mock.calls[0][1].details
      expect(details.sourceExplorerUrl).toBeUndefined()
      expect(details.sourceTxHash).toBeUndefined()
    }
  })

  it('marks bridge broadcast as Failed when destination tx hash cannot resolve an explorer link', async () => {
    const updateBroadcast = vi.fn()
    const setIsBridgePending = vi.fn()

    await applyConfirmedDelivery({
      isGateway: false,
      destTxHash: '',
      sourceChain: 'Arc_Testnet',
      destChain: 'Base_Sepolia',
      targetRecipient: '0x1111111111111111111111111111111111111111',
      amount: '10',
      deliveredTokenSymbol: 'USDC',
      deliveredTokenIcon: undefined,
      connectedAddress: '0x1111111111111111111111111111111111111111',
      isPrivateBridge: false,
      broadcastId: 'bridge-fail',
      networkMode: 'testnet',
      setSuccessReceipt: vi.fn(),
      setIsBridgePending,
      updateBroadcast,
      onSuccess: vi.fn(),
    })

    expect(setIsBridgePending).toHaveBeenCalledWith(false)
    expect(updateBroadcast).toHaveBeenCalledWith(
      'bridge-fail',
      expect.objectContaining({
        status: 'failed',
        badgeText: 'Failed',
      })
    )
  })
})

describe('server tracking', () => {
  const wallet = '0x1111111111111111111111111111111111111111'
  const burnTxHash = `0x${'a'.repeat(64)}`
  const destTxHash = `0x${'b'.repeat(64)}`
  const params = () => ({
    isGateway: false, burnTxHash, sourceChain: 'Arc', destChain: 'Base', targetRecipient: wallet, amount: '10',
    deliveredTokenSymbol: 'USDC', connectedAddress: wallet, isPrivateBridge: true, broadcastId: 'b', networkMode: 'mainnet',
    signal: new AbortController().signal, setSuccessReceipt: vi.fn(), setIsBridgePending: vi.fn(), updateBroadcast: vi.fn(), onSuccess: vi.fn(),
  }) as any
  const delivery = {
    deliveryKey: `cctp:${burnTxHash}`, sourceChain: 'Arc', destChain: 'Base', amount: '10', tokenSymbol: 'USDC', recipientAddress: wallet,
    status: 'confirmed', stage: 'confirmed', destTxHash, receivedAmount: '9.9', destFee: '0.01 USDC',
  } as any

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('reads only a record of the bridge on screen', () => {
    expect(isSameDelivery(params(), delivery)).toBe(true)
    for (const over of [
      { deliveryKey: `cctp:${destTxHash}` }, { sourceChain: 'Base' }, { destChain: 'Ethereum' }, { amount: '1' }, { tokenSymbol: 'EURC' },
      { recipientAddress: '0x2222222222222222222222222222222222222222' },
    ]) expect(isSameDelivery(params(), { ...delivery, ...over }), JSON.stringify(over)).toBe(false)
  })

  it('registers a private bridge as private and waits for a burn the server cannot see yet', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: false, code: 'SOURCE_NOT_FOUND' }), { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, delivery }), { status: 200 }))
      .mockImplementation(async () => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const p = params()
    const done = pollDestinationDelivery(p)
    await vi.advanceTimersByTimeAsync(3000)
    await done
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/bridge')).toHaveLength(2)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ isPrivate: true, burnTxHash })
    expect(p.onSuccess).toHaveBeenCalledWith('10', destTxHash)
  })
})
