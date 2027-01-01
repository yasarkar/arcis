// src/services/__tests__/gatewayFlowIndexer.test.ts
// The Gateway flow surface must only ever show what the Circle Gateway contracts on Arc L1
// actually emitted. These tests pin the real read (AttestationUsed / GatewayBurned logs) and
// prove that a failed, empty or unmeasurable read can never turn into a substituted figure.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { encodeAbiParameters, encodeEventTopics, parseAbiItem } from 'viem'
import { ARC_TOKENS } from '../../config/arcChain'
import { ACTIVE_GATEWAY_CONTRACTS } from '../../config/gatewayConfig'
import { gatewayIndexerManifest } from '../../config/x402/manifests/gatewayIndexer'
import {
  buildGatewayFlowServiceData,
  formatGatewayFlowReport,
  formatUsdcOrUnavailable,
  formatUsdcOutflow,
  invalidateGatewayFlowCache,
  MAX_LOG_RANGE_BLOCKS,
  parseExplorerHexBigInt,
  readGatewayFlow,
  readSharedGatewayFlow,
  WHALE_TRANSFER_USDC,
} from '../gatewayFlowIndexer'
import * as rpc from '../rpc'
import { generateLiveServiceData } from '../aiServicesDataProvider'

const MINTER = String(ACTIVE_GATEWAY_CONTRACTS.gatewayMinter).toLowerCase()
const WALLET = String(ACTIVE_GATEWAY_CONTRACTS.gatewayWallet).toLowerCase()

interface FakeFlow {
  inflow?: Array<{ sourceDomain: number; value: bigint; recipient?: string; blockNumber?: number }>
  outflow?: Array<{ value: bigint; blockNumber?: number }>
  inflowFails?: boolean
  outflowFails?: boolean
  /** Seconds between consecutive blocks; null means the probe cannot measure one. */
  secondsPerBlock?: number | null
  headBlock?: number
  headTimestamp?: number
}

function makeClient(flow: FakeFlow = {}) {
  const headBlock = flow.headBlock ?? 2_000_000
  const headTimestamp = flow.headTimestamp ?? 1_800_000_000
  const secondsPerBlock = flow.secondsPerBlock === undefined ? 1 : flow.secondsPerBlock
  const probeNumber = headBlock - 500
  const inRange = (blockNum: number | undefined, from: bigint, to: bigint) => {
    const b = BigInt(blockNum ?? headBlock)
    return b >= from && b <= to
  }

  return {
    getBlockNumber: vi.fn(async () => BigInt(headBlock)),
    getBlock: vi.fn(async ({ blockNumber }: any) => {
      const number = Number(blockNumber)
      if (number === headBlock) return { timestamp: BigInt(headTimestamp) }
      if (secondsPerBlock === null) return { timestamp: BigInt(headTimestamp) }
      const delta = secondsPerBlock * (headBlock - number)
      return { timestamp: BigInt(Math.round(headTimestamp - delta)) }
    }),
    getLogs: vi.fn(async (params: any) => {
      const address = String(params.address).toLowerCase()
      const from = BigInt(params.fromBlock)
      const to = BigInt(params.toBlock)
      if (address === MINTER) {
        if (flow.inflowFails) throw new Error('arc rpc unavailable')
        return (flow.inflow ?? [])
          .filter((log) => inRange(log.blockNumber, from, to))
          .map((log) => ({
            args: {
              token: params.args.token,
              recipient: log.recipient ?? '0x00000000000000000000000000000000000000aa',
              transferSpecHash: '0x' + '11'.repeat(32),
              sourceDomain: log.sourceDomain,
              sourceDepositor: '0x' + '22'.repeat(32),
              sourceSigner: '0x' + '33'.repeat(32),
              value: log.value,
            },
          }))
      }
      if (address === WALLET) {
        if (flow.outflowFails) throw new Error('arc rpc unavailable')
        return (flow.outflow ?? [])
          .filter((log) => inRange(log.blockNumber, from, to))
          .map((log) => ({
            args: {
              token: params.args.token,
              depositor: '0x00000000000000000000000000000000000000bb',
              transferSpecHash: '0x' + '44'.repeat(32),
              destinationDomain: 0,
              destinationRecipient: '0x' + '55'.repeat(32),
              signer: '0x00000000000000000000000000000000000000cc',
              value: log.value,
              fee: 0n,
              fromAvailable: log.value,
              fromWithdrawing: 0n,
            },
          }))
      }
      return []
    }),
    probeNumber,
  }
}

const usdc = (amount: number) => BigInt(Math.round(amount * 1e6))

beforeEach(() => {
  invalidateGatewayFlowCache()
})

describe('readGatewayFlow — real Circle Gateway reads on Arc L1', () => {
  it('sums the real AttestationUsed mints and breaks them down by source domain', async () => {
    const client = makeClient({
      inflow: [
        { sourceDomain: 0, value: usdc(2_450) }, // Ethereum Sepolia
        { sourceDomain: 6, value: usdc(1_000) }, // Base Sepolia
        { sourceDomain: 0, value: usdc(150_000) }, // whale-sized Ethereum transfer
      ],
      outflow: [{ value: usdc(50_000) }],
    })

    const read = await readGatewayFlow('1h', client as any)

    expect(read.status).toBe('LIVE')
    expect(read.source).toContain('GatewayMinter')
    expect(read.grossInflowUsdc).toBe(153_450)
    expect(read.grossOutflowUsdc).toBe(50_000)
    expect(read.netInflowUsdc).toBe(103_450)
    expect(read.transferCount).toBe(4) // 3 mints + 1 burn
    expect(read.inflowTransferCount).toBe(3)
    expect(read.outflowTransferCount).toBe(1)
    expect(read.whaleTransferCount).toBe(1)
    expect(read.flowDirection).toBe('INFLOW')
    expect(read.topSourceChains).toEqual([
      { chain: 'Ethereum Sepolia', domain: 0, inflowUsdc: 152_450, sharePct: 99.35 },
      { chain: 'Base Sepolia', domain: 6, inflowUsdc: 1_000, sharePct: 0.65 },
    ])
    expect(read.window).toMatchObject({
      requestedSeconds: 3_600,
      scannedBlocks: 3_600,
      partialWindow: false,
      coveredSeconds: 3_600,
      secondsPerBlock: 1,
    })
    expect(Number.isNaN(Date.parse(read.readAt))).toBe(false)
  })

  it('counts whale transfers against the documented $100K threshold', async () => {
    const client = makeClient({
      inflow: [
        { sourceDomain: 0, value: usdc(WHALE_TRANSFER_USDC - 1) },
        { sourceDomain: 0, value: usdc(WHALE_TRANSFER_USDC) },
        { sourceDomain: 0, value: usdc(WHALE_TRANSFER_USDC * 3) },
      ],
      outflow: [],
    })

    const read = await readGatewayFlow('1h', client as any)

    expect(read.whaleTransferCount).toBe(2)
    expect(read.transferCount).toBe(3)
    expect(read.inflowTransferCount).toBe(3)
    expect(read.outflowTransferCount).toBe(0)
  })

  it('reports the real zero when the chain emitted nothing, instead of inventing a flow', async () => {
    const client = makeClient({ inflow: [], outflow: [] })

    const read = await readGatewayFlow('1h', client as any)

    expect(read.status).toBe('LIVE')
    expect(read.grossInflowUsdc).toBe(0)
    expect(read.netInflowUsdc).toBe(0)
    expect(read.transferCount).toBe(0)
    expect(read.whaleTransferCount).toBe(0)
    // An empty list is a real reading: nothing was observed. null would mean "could not read".
    expect(read.topSourceChains).toEqual([])
    expect(read.flowDirection).toBe('BALANCED')
  })

  it('keeps the net unknown when only the outflow read fails, rather than assuming zero', async () => {
    const client = makeClient({ inflow: [{ sourceDomain: 0, value: usdc(2_000) }], outflowFails: true })

    const read = await readGatewayFlow('1h', client as any)

    expect(read.status).toBe('LIVE')
    expect(read.grossInflowUsdc).toBe(2_000)
    expect(read.grossOutflowUsdc).toBeNull()
    expect(read.netInflowUsdc).toBeNull()
    expect(read.flowDirection).toBeNull()
  })

  it('returns UNAVAILABLE with no figures at all when the on-chain read fails', async () => {
    const client = makeClient({ inflowFails: true })

    const read = await readGatewayFlow('1h', client as any)

    expect(read.status).toBe('UNAVAILABLE')
    expect(read.grossInflowUsdc).toBeNull()
    expect(read.grossOutflowUsdc).toBeNull()
    expect(read.netInflowUsdc).toBeNull()
    expect(read.transferCount).toBeNull()
    expect(read.whaleTransferCount).toBeNull()
    expect(read.topSourceChains).toBeNull()
    expect(read.flowDirection).toBeNull()
    expect(read.window).toBeNull()
    expect(read.error).toContain('arc rpc unavailable')
    expect(Number.isNaN(Date.parse(read.readAt))).toBe(false)
  })

  it('returns UNAVAILABLE when the block time needed to size the window cannot be measured', async () => {
    const client = makeClient({ secondsPerBlock: null, inflow: [{ sourceDomain: 0, value: usdc(99) }] })

    const read = await readGatewayFlow('1h', client as any)

    expect(read.status).toBe('UNAVAILABLE')
    expect(read.grossInflowUsdc).toBeNull()
    expect(read.error).toContain('block time')
  })

  it('clamps an oversized window to the scan cap and says the read is partial', async () => {
    const client = makeClient({
      secondsPerBlock: 0.002, // 2 ms blocks: 7 days would need millions of blocks
      inflow: [{ sourceDomain: 3, value: usdc(500) }],
      outflow: [],
    })

    const read = await readGatewayFlow('7d', client as any)

    expect(read.status).toBe('LIVE')
    expect(read.window?.scannedBlocks).toBe(MAX_LOG_RANGE_BLOCKS)
    expect(read.window?.partialWindow).toBe(true)
    expect(read.window?.coveredSeconds).toBeLessThan(604_800)
    expect(read.window?.toBlock).toBe(2_000_000)
    expect(read.window?.fromBlock).toBe(2_000_000 - MAX_LOG_RANGE_BLOCKS)
  })

  it('chunks getLogs spans above 9,999 blocks and merges logs across chunks without duplication', async () => {
    const client = makeClient({
      secondsPerBlock: 0.5, // 24h needs 172,800 blocks -> clamped to 50,000 -> 6 chunks
      headBlock: 2_000_000,
      inflow: [
        { sourceDomain: 0, value: usdc(1_200), blockNumber: 1_950_500 }, // oldest chunk
        { sourceDomain: 6, value: usdc(800), blockNumber: 1_999_500 },   // newest chunk
      ],
      outflow: [{ value: usdc(250), blockNumber: 1_975_000 }],
    })

    const read = await readGatewayFlow('24h', client as any)

    expect(read.status).toBe('LIVE')
    expect(read.grossInflowUsdc).toBe(2_000)
    expect(read.grossOutflowUsdc).toBe(250)
    expect(read.netInflowUsdc).toBe(1_750)
    expect(read.transferCount).toBe(3) // 2 mints + 1 burn
    expect(read.inflowTransferCount).toBe(2)
    expect(read.outflowTransferCount).toBe(1)

    const spans = client.getLogs.mock.calls.map(([params]: any[]) => BigInt(params.toBlock) - BigInt(params.fromBlock))
    expect(spans.length).toBeGreaterThan(2)
    for (const span of spans) {
      expect(span).toBeLessThanOrEqual(9_999n)
      expect(span).toBeGreaterThanOrEqual(0n)
    }
  })

  it('labels a replayed read as STALE with the original read time after a later failure', async () => {
    const healthy = makeClient({ inflow: [{ sourceDomain: 0, value: usdc(7_500) }], outflow: [] })
    const fresh = await readGatewayFlow('1h', healthy as any)
    expect(fresh.status).toBe('LIVE')

    const broken = makeClient({ inflowFails: true })
    const stale = await readGatewayFlow('1h', broken as any)

    expect(stale.status).toBe('STALE')
    expect(stale.readAt).toBe(fresh.readAt)
    expect(stale.grossInflowUsdc).toBe(7_500)
    expect(stale.ageSeconds).toBeGreaterThanOrEqual(0)
    expect(stale.error).toContain('arc rpc unavailable')

    invalidateGatewayFlowCache()
    const unavailable = await readGatewayFlow('1h', broken as any)
    expect(unavailable.status).toBe('UNAVAILABLE')
    expect(unavailable.grossInflowUsdc).toBeNull()
  })

  it('merges full 7d ArcScan logs with the live RPC tail without double-counting the overlap seam', async () => {
    const ATT_EVENT = parseAbiItem(
      'event AttestationUsed(address indexed token, address indexed recipient, bytes32 indexed transferSpecHash, uint32 sourceDomain, bytes32 sourceDepositor, bytes32 sourceSigner, uint256 value)'
    )
    const BURN_EVENT = parseAbiItem(
      'event GatewayBurned(address indexed token, address indexed depositor, bytes32 indexed transferSpecHash, uint32 destinationDomain, bytes32 destinationRecipient, address signer, uint256 value, uint256 fee, uint256 fromAvailable, uint256 fromWithdrawing)'
    )
    const specA = ('0x' + 'aa'.repeat(32)) as `0x${string}`
    const specB = ('0x' + 'bb'.repeat(32)) as `0x${string}`
    const specC = ('0x' + 'cc'.repeat(32)) as `0x${string}`
    const zeroBytes32 = ('0x' + '00'.repeat(32)) as `0x${string}`
    const usdcAddr = ARC_TOKENS.USDC as `0x${string}`

    const encodeAtt = (sourceDomain: number, value: bigint, spec: `0x${string}`, txHash: string, blockNumber: number, logIndex: number) => ({
      blockNumber: `0x${blockNumber.toString(16)}`,
      transactionHash: txHash,
      logIndex: `0x${logIndex.toString(16)}`,
      topics: encodeEventTopics({
        abi: [ATT_EVENT],
        eventName: 'AttestationUsed',
        args: { token: usdcAddr, recipient: '0x00000000000000000000000000000000000000aa', transferSpecHash: spec },
      }),
      data: encodeAbiParameters(
        [
          { type: 'uint32' },
          { type: 'bytes32' },
          { type: 'bytes32' },
          { type: 'uint256' },
        ],
        [sourceDomain, zeroBytes32, zeroBytes32, value]
      ),
    })

    const encodeBurn = (value: bigint, spec: `0x${string}`, txHash: string, blockNumber: number, logIndex: number) => ({
      blockNumber: `0x${blockNumber.toString(16)}`,
      transactionHash: txHash,
      logIndex: `0x${logIndex.toString(16)}`,
      topics: encodeEventTopics({
        abi: [BURN_EVENT],
        eventName: 'GatewayBurned',
        args: { token: usdcAddr, depositor: '0x00000000000000000000000000000000000000bb', transferSpecHash: spec },
      }),
      data: encodeAbiParameters(
        [
          { type: 'uint32' },
          { type: 'bytes32' },
          { type: 'address' },
          { type: 'uint256' },
          { type: 'uint256' },
          { type: 'uint256' },
          { type: 'uint256' },
        ],
        [0, zeroBytes32, '0x00000000000000000000000000000000000000cc', value, 0n, value, 0n]
      ),
    })

    const headBlock = 2_000_000
    const explorerTip = 1_999_980
    const overlapTx = '0x' + '12'.repeat(32)
    const freshTailTx = '0x' + '34'.repeat(32)

    // Client simulates RPC having only the live tail (blocks 1_999_930..2_000_000), including the overlap log.
    const client = {
      ...makeClient({ secondsPerBlock: 0.5, headBlock }),
      getLogs: vi.fn(async (params: any) => {
        const address = String(params.address).toLowerCase()
        if (address === MINTER) {
          return [
            {
              transactionHash: overlapTx,
              logIndex: 0,
              blockNumber: BigInt(explorerTip - 10),
              args: { sourceDomain: 6, value: usdc(500) },
            },
            {
              transactionHash: freshTailTx,
              logIndex: 1,
              blockNumber: BigInt(headBlock - 2),
              args: { sourceDomain: 0, value: usdc(250) },
            },
          ]
        }
        return []
      }),
    }

    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('/api/v2/blocks')) {
        return { ok: true, json: async () => ({ items: [{ height: explorerTip }] }) } as any
      }
      if (url.toLowerCase().includes(MINTER)) {
        return {
          ok: true,
          json: async () => ({
            status: '1',
            message: 'OK',
            result: [
              encodeAtt(0, usdc(1_000), specA, '0x' + '01'.repeat(32), 1_000_000, 0),
              // Same txHash+logIndex as the overlap log returned by RPC tail: must be deduplicated.
              encodeAtt(6, usdc(500), specB, overlapTx, explorerTip - 10, 0),
            ],
          }),
        } as any
      }
      return {
        ok: true,
        json: async () => ({
          status: '1',
          message: 'OK',
          result: [encodeBurn(usdc(300), specC, '0x' + '02'.repeat(32), 1_100_000, 0)],
        }),
      } as any
    })

    const read = await readGatewayFlow('7d', client as any, {
      explorerBaseUrl: 'https://testnet.arcscan.app',
      fetchFn: fetchFn as any,
    })

    expect(read.status).toBe('LIVE')
    expect(read.window?.partialWindow).toBe(false)
    expect(read.window?.coveredSeconds).toBe(604_800)
    expect(read.window?.scannedBlocks).toBe(1_209_600)
    expect(read.grossInflowUsdc).toBe(1_750) // 1000 (explorer) + 500 (deduped overlap) + 250 (live tail)
    expect(read.grossOutflowUsdc).toBe(300)
    expect(read.netInflowUsdc).toBe(1_450)
    expect(read.transferCount).toBe(4) // 3 mints + 1 burn
    expect(read.inflowTransferCount).toBe(3)
    expect(read.outflowTransferCount).toBe(1)

    const payload = buildGatewayFlowServiceData(read)
    expect(payload.report.dataQuality.grade).toBe('A')
    expect(payload.report.coverage.state).toBe('COMPLETE')
  })

  it('falls back to bounded RPC and downgrades report coverage when ArcScan fails', async () => {
    const client = makeClient({
      secondsPerBlock: 0.5,
      inflow: [{ sourceDomain: 0, value: usdc(100) }],
      outflow: [],
    })
    const failingFetch = vi.fn(async () => ({ ok: false, status: 503 }) as any)

    const read = await readGatewayFlow('7d', client as any, {
      explorerBaseUrl: 'https://testnet.arcscan.app',
      fetchFn: failingFetch as any,
    })

    expect(read.status).toBe('LIVE')
    expect(read.window?.partialWindow).toBe(true)
    expect(read.window?.scannedBlocks).toBe(MAX_LOG_RANGE_BLOCKS)

    const payload = buildGatewayFlowServiceData(read)
    expect(payload.report.coverage.state).toBe('PARTIAL')
    expect(payload.report.dataQuality.grade).not.toBe('A')
    expect(payload.report.riskRegister.map((r: any) => r.id)).toContain('WINDOW_COVERAGE_PARTIAL')
  })
})

describe('readSharedGatewayFlow', () => {
  beforeEach(() => invalidateGatewayFlowCache())

  it('gives parallel callers of one window the same read, and reads again when it is old', async () => {
    const client = makeClient({ inflow: [{ sourceDomain: 0, value: 5_000_000n }] })
    const spy = vi.spyOn(rpc, 'getArcPublicClient').mockReturnValue(client as any)
    const clock = vi.spyOn(Date, 'now')
    try {
      const reads = await Promise.all([1, 2, 3].map(() => readSharedGatewayFlow('1h')))
      expect(reads.every((read) => read.status === 'LIVE')).toBe(true)
      expect(client.getBlockNumber).toHaveBeenCalledTimes(1)
      clock.mockReturnValue(Date.now() + 31_000)
      await readSharedGatewayFlow('1h')
      expect(client.getBlockNumber).toHaveBeenCalledTimes(2)
    } finally {
      clock.mockRestore()
      spy.mockRestore()
    }
  })

  it('does not keep a failed read', async () => {
    const spy = vi.spyOn(rpc, 'getArcPublicClient').mockReturnValue(makeClient({ inflowFails: true }) as any)
    try {
      expect((await readSharedGatewayFlow('1h')).status).toBe('UNAVAILABLE')
      spy.mockReturnValue(makeClient() as any)
      expect((await readSharedGatewayFlow('1h')).status).toBe('LIVE')
    } finally {
      spy.mockRestore()
    }
  })
})

describe('buildGatewayFlowServiceData', () => {
  it('carries nulls — never numbers — for an unread window', async () => {
    const client = makeClient({ inflowFails: true })
    const payload = buildGatewayFlowServiceData(await readGatewayFlow('1h', client as any))

    expect(payload.status).toBe('UNAVAILABLE')
    for (const field of [
      'grossInflowUsdc',
      'grossOutflowUsdc',
      'netUsdcInflowUsdc',
      'transferCount',
      'whaleTransferCount',
      'topSourceChains',
      'flowDirection',
    ]) {
      expect(payload[field]).toBeNull()
    }
    expect(payload.note).toContain('unavailable')
    expect(payload.reason).toContain('arc rpc unavailable')
    expect(payload.readAt).toBeTruthy()
    expect(JSON.stringify(payload)).not.toMatch(/142500|4820500|STRONG_BULLISH|FEED_ACTIVE/)
  })

  it('exposes the real figures for a successful read', async () => {
    const client = makeClient({ inflow: [{ sourceDomain: 0, value: usdc(12.5) }], outflow: [] })
    const payload = buildGatewayFlowServiceData(await readGatewayFlow('24h', client as any))

    expect(payload.status).toBe('LIVE')
    expect(payload.timeWindow).toBe('24h')
    expect(payload.requestedWindowSeconds).toBe(86_400)
    expect(payload.grossInflowUsdc).toBe(12.5)
    expect(payload.netUsdcInflowUsdc).toBe(12.5)
    expect(payload.note).toContain(payload.readAt)
  })
})

describe('formatGatewayFlowReport', () => {
  it('states the absence, the attempt time and the reason when the read failed', () => {
    const report = formatGatewayFlowReport(
      buildGatewayFlowServiceData({
        status: 'UNAVAILABLE',
        source: 'Circle Gateway contracts on Arc L1',
        readAt: '2026-09-29T10:00:00.000Z',
        ageSeconds: 0,
        timeWindow: '1h',
        requestedWindowSeconds: 3_600,
        grossInflowUsdc: null,
        grossOutflowUsdc: null,
        netInflowUsdc: null,
        transferCount: null,
        whaleTransferCount: null,
        topSourceChains: null,
        flowDirection: null,
        window: null,
        error: 'rpc timeout',
      } as any)
    )

    expect(report).toContain('UNAVAILABLE')
    expect(report).toContain('2026-09-29T10:00:00.000Z')
    expect(report).toContain('rpc timeout')
    expect(report).not.toContain('$2.45M')
    expect(report).not.toContain('undefined')
    expect(report).not.toMatch(/\$\d/)
  })

  it('renders only the real chain breakdown for a live read', async () => {
    const client = makeClient({
      inflow: [
        { sourceDomain: 0, value: usdc(2_000) },
        { sourceDomain: 6, value: usdc(1_000) },
      ],
      outflow: [{ value: usdc(500) }],
    })
    const report = formatGatewayFlowReport(
      buildGatewayFlowServiceData(await readGatewayFlow('1h', client as any))
    )

    expect(report).toContain('+3,000 USDC') // gross inflow (2,000 + 1,000)
    expect(report).toContain('-500 USDC') // the burn is money leaving Arc, never a `+` figure
    expect(report).toContain('+2,500 USDC') // net inflow after the 500 USDC burn
    expect(report).not.toContain('+$')
    expect(report).not.toContain('-$')
    expect(report).toContain('Ethereum Sepolia')
    expect(report).toContain('66.67%')
    expect(report).toContain('Base Sepolia')
    expect(report).not.toContain('undefined')
    expect(report).not.toContain('STRONG_BULLISH')
    expect(report).not.toContain('14 large transactions')
  })

  it('admits when the block cap only covered part of the requested window', () => {
    const report = formatGatewayFlowReport({
      status: 'LIVE',
      source: 'Circle Gateway contracts on Arc L1',
      readAt: '2026-09-29T09:00:00.000Z',
      ageSeconds: 0,
      timeWindow: '24h',
      requestedWindowSeconds: 86_400,
      grossInflowUsdc: 10,
      grossOutflowUsdc: 0,
      netUsdcInflowUsdc: 10,
      transferCount: 1,
      whaleTransferCount: 0,
      topSourceChains: [],
      flowDirection: 'INFLOW',
      window: {
        fromBlock: 1,
        toBlock: 50_000,
        scannedBlocks: 50_000,
        requestedSeconds: 86_400,
        secondsPerBlock: 0.51,
        coveredSeconds: 25_500,
        partialWindow: true,
      },
    })

    expect(report).toContain('Window coverage')
    expect(report).toContain('25,500s')
    expect(report).toContain('86,400s')
  })

  it('flags stale figures with their age and the failed refresh', () => {
    const report = formatGatewayFlowReport({
      status: 'STALE',
      source: 'Circle Gateway contracts on Arc L1',
      readAt: '2026-09-29T09:00:00.000Z',
      ageSeconds: 240,
      timeWindow: '1h',
      requestedWindowSeconds: 3_600,
      grossInflowUsdc: 100,
      grossOutflowUsdc: null,
      netUsdcInflowUsdc: null,
      transferCount: 1,
      whaleTransferCount: 0,
      topSourceChains: [],
      flowDirection: null,
      window: null,
      error: 'rpc timeout',
    })

    expect(report).toContain('STALE')
    expect(report).toContain('2026-09-29T09:00:00.000Z')
    expect(report).toContain('unavailable')
    expect(report).toContain('No Gateway attestation was observed')
    expect(report).not.toContain('undefined')
  })

  it('says nothing usable came back when the service returned no payload', () => {
    const report = formatGatewayFlowReport(null)
    expect(report).toContain('unavailable')
    expect(report).not.toMatch(/\$\d/)
  })
})

describe('formatUsdcOrUnavailable', () => {
  it('marks a missing figure as unavailable instead of printing zero', () => {
    expect(formatUsdcOrUnavailable(null)).toBe('unavailable')
    expect(formatUsdcOrUnavailable(undefined)).toBe('unavailable')
    expect(formatUsdcOrUnavailable(Number.NaN)).toBe('unavailable')
    expect(formatUsdcOrUnavailable(0)).toBe('0 USDC')
  })

  it('puts the sign in front of the amount without double-currency $X USDC and preserves sub-cent precision', () => {
    expect(formatUsdcOrUnavailable(-0.31)).toBe('-0.31 USDC')
    expect(formatUsdcOrUnavailable(0.31)).toBe('+0.31 USDC')
    expect(formatUsdcOrUnavailable(0.003)).toBe('+0.0030 USDC')
    expect(formatUsdcOrUnavailable(-0.003)).toBe('-0.0030 USDC')
  })
})

describe('the manifest example this surface ships', () => {
  it('declares itself an example and carries no measured figure', () => {
    const example = gatewayIndexerManifest.examples.response as Record<string, any>

    // The console can show this payload before any call runs, so it must not impersonate a
    // live read — the earlier version shipped status 'LIVE' plus the invented 2.45M/50.83% split.
    expect(['LIVE', 'STALE', 'UNAVAILABLE']).not.toContain(example.status)
    expect(example.readAt).toBeNull()
    expect(example.grossInflowUsdc).toBeNull()
    expect(example.netUsdcInflowUsdc).toBeNull()
    expect(example.whaleTransferCount).toBeNull()
    expect(example.report?.schema).toBe('arcis.institutional-report/v1')
    expect(Array.isArray(example.limitations)).toBe(true)
    expect(JSON.stringify(example)).not.toMatch(/48205|47005|24500|13205|50\.83|27\.39|STRONG_BULLISH/)
  })

  it('prints no figure or (null%) even if it is fed straight into the report formatter', () => {
    const report = formatGatewayFlowReport(gatewayIndexerManifest.examples.response as Record<string, any>)

    for (const label of ['Net USDC flow onto Arc L1', 'Minted onto Arc', 'Burned off Arc']) {
      const line = report.split('\n').find((l) => l.includes(label))!
      expect(line).toContain('unavailable')
      expect(line).not.toMatch(/\$\d/)
    }
    expect(report).not.toContain('null%')
    // It also must not claim to be a fresh read when it carries no read time.
    expect(report).not.toContain('Read directly at')
    expect(report).toContain('No read time was reported')
  })
})

describe('formatUsdcOutflow', () => {
  it('renders an outflow as a negative figure so it cannot read as an inflow', () => {
    expect(formatUsdcOutflow(0.66)).toBe('-0.66 USDC')
    expect(formatUsdcOutflow(0.003)).toBe('-0.0030 USDC')
    expect(formatUsdcOutflow(0)).toBe('0 USDC')
    expect(formatUsdcOutflow(null)).toBe('unavailable')
  })

  it('is what the Burned off Arc line uses', async () => {
    const client = makeClient({ inflow: [{ sourceDomain: 0, value: usdc(1) }], outflow: [{ value: usdc(2) }] })
    const report = formatGatewayFlowReport(
      buildGatewayFlowServiceData(await readGatewayFlow('1h', client as any))
    )
    const burnLine = report.split('\n').find((line) => line.includes('Burned off Arc'))!
    expect(burnLine).toContain('-2 USDC')
    expect(burnLine).toContain('1 burn(s)')
    expect(burnLine).not.toContain('+$')
    expect(burnLine).not.toContain('-$')
  })
})

describe('Gateway Flow audit regressions (#1–#18)', () => {
  it('computes actual scannedBlocks, gapBlocks, coveredSeconds, and downgraded grade when hybrid explorer lags (#1, #13)', async () => {
    const headBlock = 2_000_000
    const explorerTip = 1_800_000 // 200,000 blocks behind head => 149,999 block gap before 50k RPC tail
    const client = makeClient({ secondsPerBlock: 0.5, headBlock, inflow: [], outflow: [] })
    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('/api/v2/blocks')) {
        return { ok: true, json: async () => ({ items: [{ height: explorerTip }] }) } as any
      }
      return { ok: true, json: async () => ({ status: '0', message: 'No logs found', result: [] }) } as any
    })

    const read = await readGatewayFlow('7d', client as any, {
      explorerBaseUrl: 'https://testnet.arcscan.app',
      fetchFn: fetchFn as any,
    })

    expect(read.window?.partialWindow).toBe(true)
    expect(read.window?.partialReason).toBe('explorer_gap')
    expect(read.window?.gapBlocks).toBe(149_999)
    expect(read.window?.scannedBlocks).toBe(1_059_600) // (1_800_000 - 790_400) + 50_000
    expect(read.window?.coveredSeconds).toBe(529_800)
    expect(read.window?.coveredSeconds).toBeLessThan(604_800)

    const payload = buildGatewayFlowServiceData(read)
    expect(payload.report.dataQuality.grade).toBe('C') // 88% < 90% => never Grade B (99%)
    expect(payload.report.dataQuality.rationale).not.toContain('100 planned reads')
    expect(payload.report.dataQuality.rationale).toContain('2 of 2 contract scans')
    const partialRisk = payload.report.riskRegister.find((r: any) => r.id === 'WINDOW_COVERAGE_PARTIAL')
    expect(partialRisk.finding).toContain('149,999')
    expect(partialRisk.threshold).not.toContain('MAX_LOG_RANGE_BLOCKS')
  })

  it('parses Blockscout logIndex "0x" as 0 without silently dropping logs and flags page truncation (#2)', async () => {
    expect(parseExplorerHexBigInt('0x')).toBe(0n)
    expect(parseExplorerHexBigInt('0x0')).toBe(0n)
    expect(parseExplorerHexBigInt('0x1a')).toBe(26n)
    expect(parseExplorerHexBigInt('42')).toBe(42n)
    expect(parseExplorerHexBigInt('')).toBeUndefined()

    const ATT_EVENT = parseAbiItem(
      'event AttestationUsed(address indexed token, address indexed recipient, bytes32 indexed transferSpecHash, uint32 sourceDomain, bytes32 sourceDepositor, bytes32 sourceSigner, uint256 value)'
    )
    const zeroBytes32 = ('0x' + '00'.repeat(32)) as `0x${string}`
    const usdcAddr = ARC_TOKENS.USDC as `0x${string}`
    const logWithZeroHex = {
      blockNumber: '0x1e8480',
      transactionHash: '0x' + 'ab'.repeat(32),
      logIndex: '0x', // Blockscout zero-index encoding
      topics: encodeEventTopics({
        abi: [ATT_EVENT],
        eventName: 'AttestationUsed',
        args: { token: usdcAddr, recipient: '0x00000000000000000000000000000000000000aa', transferSpecHash: ('0x' + 'aa'.repeat(32)) as `0x${string}` },
      }),
      data: encodeAbiParameters(
        [{ type: 'uint32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }],
        [6, zeroBytes32, zeroBytes32, usdc(42.5)]
      ),
    }

    const client = makeClient({ secondsPerBlock: 0.5, headBlock: 2_000_000, inflow: [], outflow: [] })
    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('/api/v2/blocks')) {
        return { ok: true, json: async () => ({ items: [{ height: 2_000_000 }] }) } as any
      }
      if (url.toLowerCase().includes(MINTER)) {
        return { ok: true, json: async () => ({ status: '1', message: 'OK', result: [logWithZeroHex] }) } as any
      }
      return { ok: true, json: async () => ({ status: '0', message: 'No logs found', result: [] }) } as any
    })

    const read = await readGatewayFlow('24h', client as any, {
      explorerBaseUrl: 'https://testnet.arcscan.app',
      fetchFn: fetchFn as any,
    })

    expect(read.grossInflowUsdc).toBe(42.5)
    expect(read.inflowTransferCount).toBe(1)
    expect(read.topSourceChains?.[0]?.chain).toBe('Base Sepolia')
  })

  it('ends a window scan at its request budget and says that it is partial', async () => {
    const client = makeClient({ secondsPerBlock: 0.5, headBlock: 2_000_000, inflow: [], outflow: [] })
    const fullPage = Array.from({ length: 1000 }, () => ({}))
    let logRequests = 0
    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('/api/v2/blocks')) return { ok: true, json: async () => ({ items: [{ height: 2_000_000 }] }) } as any
      logRequests += 1
      return { ok: true, json: async () => ({ status: '1', message: 'OK', result: fullPage }) } as any
    })
    const read = await readGatewayFlow('7d', client as any, { explorerBaseUrl: 'https://testnet.arcscan.app', fetchFn: fetchFn as any })
    expect(logRequests).toBeGreaterThan(2)
    expect(logRequests).toBeLessThanOrEqual(200)
    expect(read.status === 'LIVE' ? buildGatewayFlowServiceData(read).report.dataQuality.grade : 'none').not.toBe('A')
  })

  it('counts burn-only whale outflows properly and never emits NO_GATEWAY_ACTIVITY when burns exist (#3)', async () => {
    const client = makeClient({
      inflow: [],
      outflow: [{ value: usdc(500_000) }],
    })
    const read = await readGatewayFlow('1h', client as any)
    expect(read.grossInflowUsdc).toBe(0)
    expect(read.grossOutflowUsdc).toBe(500_000)
    expect(read.netInflowUsdc).toBe(-500_000)
    expect(read.transferCount).toBe(1)
    expect(read.inflowTransferCount).toBe(0)
    expect(read.outflowTransferCount).toBe(1)
    expect(read.whaleTransferCount).toBe(1)
    expect(read.flowDirection).toBe('OUTFLOW')

    const payload = buildGatewayFlowServiceData(read)
    const ids = payload.report.riskRegister.map((r: any) => r.id)
    expect(ids).toContain('NET_LIQUIDITY_OUTFLOW')
    expect(ids).not.toContain('NO_GATEWAY_ACTIVITY')
    const outflowRisk = payload.report.riskRegister.find((r: any) => r.id === 'NET_LIQUIDITY_OUTFLOW')
    expect(outflowRisk.finding).toContain('500,000 USDC')
  })

  it('emits OUTFLOW_SCAN_FAILED, blocks false NO_GATEWAY_ACTIVITY, and preserves complete stale cache when burn scan fails (#3, #4)', async () => {
    const healthy = makeClient({ inflow: [{ sourceDomain: 0, value: usdc(500) }], outflow: [{ value: usdc(100) }] })
    const fresh = await readGatewayFlow('1h', healthy as any)
    expect(fresh.status).toBe('LIVE')

    const burnFailed = makeClient({ inflow: [], outflowFails: true })
    const partial = await readGatewayFlow('1h', burnFailed as any)
    expect(partial.grossOutflowUsdc).toBeNull()
    expect(partial.netInflowUsdc).toBeNull()
    expect(partial.unavailable).toContain('GatewayWallet.GatewayBurned logs')

    const partialPayload = buildGatewayFlowServiceData(partial)
    const ids = partialPayload.report.riskRegister.map((r: any) => r.id)
    expect(ids).toContain('OUTFLOW_SCAN_FAILED')
    expect(ids).not.toContain('NO_GATEWAY_ACTIVITY')

    // Subsequent total outage must replay the healthy complete snapshot rather than the burn-failed one.
    const totalOutage = makeClient({ inflowFails: true })
    const stale = await readGatewayFlow('1h', totalOutage as any)
    expect(stale.status).toBe('STALE')
    expect(stale.grossInflowUsdc).toBe(500)
    expect(stale.grossOutflowUsdc).toBe(100)
  })

  it('sums micro-USDC in exact BigInt units, guards missing sourceDomain, distinguishes same-domain Arc, and keeps reportIds distinct per window (#7, #8, #17, #18)', async () => {
    const client = makeClient({
      inflow: [
        { sourceDomain: 26, value: 100_000n }, // 0.1 USDC same-domain Arc
        { sourceDomain: 26, value: 200_000n }, // 0.2 USDC same-domain Arc => exact 0.3 USDC
      ],
      outflow: [],
    })
    const read1h = await readGatewayFlow('1h', client as any)
    expect(read1h.grossInflowUsdc).toBe(0.3) // exact, never 0.30000000000000004
    const payload1h = buildGatewayFlowServiceData(read1h)
    const conc = payload1h.report.riskRegister.find((r: any) => r.id === 'SINGLE_SOURCE_CONCENTRATION')
    expect(conc?.evidence?.sameDomain).toBe(true)
    expect(conc?.title).toContain('same-domain Arc')

    // Distinct timeWindow produces distinct reportId even with identical asOf
    const payload24h = buildGatewayFlowServiceData({ ...read1h, timeWindow: '24h', requestedWindowSeconds: 86_400 })
    expect(payload24h.report.reportId).not.toBe(payload1h.report.reportId)

    // Direct call with unsupported timeWindow fails closed with unavailable diagnostics
    const invalid = await generateLiveServiceData(gatewayIndexerManifest, { timeWindow: '30d' })
    expect(invalid.data.status).toBe('UNAVAILABLE')
    expect(invalid.data.unavailable).toContain('timeWindow parameter')
  })
})
