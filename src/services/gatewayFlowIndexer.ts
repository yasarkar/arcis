// src/services/gatewayFlowIndexer.ts
// Single owner of the "USDC moving into Arc L1 through Circle Gateway" read.
//
// Real source (no off-chain indexer, no invented feed): the Circle Gateway contracts
// deployed on Arc L1 itself, read with `getLogs` through the existing resilient Arc
// RPC provider.
//
//   • GatewayMinter -> `AttestationUsed(token, recipient, transferSpecHash, sourceDomain, …)`
//     is emitted whenever a signed Gateway attestation mints USDC onto Arc. It carries the
//     source domain and the minted value, so it is both the mint total and the real
//     per-source-domain breakdown. Reports therefore say "minted onto Arc", not "inflow from
//     another chain": the contract can also settle a same-domain (domain 26) transfer.
//   • GatewayWallet -> `GatewayBurned(token, depositor, transferSpecHash, destinationDomain, …)`
//     is emitted whenever USDC is burned on Arc to be minted on another domain (outflow).
//
// Nothing in this module invents a figure. A read that fails is reported as UNAVAILABLE,
// a read that only covers part of the requested window says so, and a previously successful
// read that is served after a later failure is labelled STALE — every case carries `readAt`.
//
// `buildGatewayFlowServiceData` attaches the shared institutional envelope
// (`x402/institutionalReport.ts`) to every payload: read coverage, freshness, a data-quality
// grade and a graded register of the window-truncation, flow-direction and source-concentration
// findings, each with its evidence, threshold and remediation.

import {
  decodeEventLog,
  formatUnits,
  padHex,
  parseAbiItem,
  toEventSelector,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { ARC_METADATA, ARC_TOKENS, arcActiveChain } from '../config/arcChain.js'
import {
  ACTIVE_GATEWAY_CONTRACTS,
  DOMAIN_TO_CHAIN,
  GATEWAY_CHAIN_NAMES,
} from '../config/gatewayConfig.js'
import { getArcPublicClient } from './rpc/index.js'
import {
  buildInstitutionalReport,
  formatInstitutionalReportHeader,
  formatRiskRegisterLines,
  institutionalRisk,
  type InstitutionalReport,
  type InstitutionalRisk,
} from './x402/institutionalReport.js'

export const GATEWAY_FLOW_SERVICE_ID = 'arc-cross-chain-gateway-flow-indexer'

export type GatewayFlowWindow = '1h' | '24h' | '7d'

export const GATEWAY_FLOW_SOURCE =
  'Circle Gateway contracts on Arc L1: GatewayMinter.AttestationUsed + GatewayWallet.GatewayBurned logs'

export const GATEWAY_FLOW_WINDOW_SECONDS: Record<GatewayFlowWindow, number> = {
  '1h': 3_600,
  '24h': 86_400,
  '7d': 604_800,
}

/** A single transfer at or above this size is counted as an institutional/whale transfer. */
export const WHALE_TRANSFER_USDC = 100_000
const WHALE_TRANSFER_MICROS = BigInt(WHALE_TRANSFER_USDC) * 1_000_000n

/** Upper bound on how many blocks a single pure-RPC `getLogs` fallback scan may cover. */
export const MAX_LOG_RANGE_BLOCKS = 50_000

/** Upper bound on how many blocks an explorer-backed multi-day scan may cover (~30+ days at 0.5s/block). */
export const MAX_HYBRID_LOG_RANGE_BLOCKS = 5_000_000

/** Arc Testnet RPC rejects eth_getLogs spans above 10,000 blocks (inclusive), so chunk at <= 9,999 span. */
export const MAX_SINGLE_LOG_SPAN = 9_999n

/** Bounded RPC chunk concurrency to avoid -32005 rate limit errors on burst scans. */
const RPC_LOG_CHUNK_CONCURRENCY = 3

/** Bounded explorer request concurrency so recursive splits never burst-trigger HTTP 429s. */
const EXPLORER_LOG_CONCURRENCY = 3

/** Blockscout/Etherscan `module=logs&action=getLogs` result cap per query; splits range if reached. */
const EXPLORER_LOG_PAGE_LIMIT = 1_000

/** Max binary-split depth for explorer range subdivision before flagging truncation. */
const EXPLORER_MAX_SPLIT_DEPTH = 14

/** Limits of one window scan. A scan that reaches them reports a truncated window, not an error. */
const EXPLORER_MAX_REQUESTS = 200
const EXPLORER_MAX_SCAN_MS = 30_000

/** Overlap blocks between explorer index and live RPC tail so boundary logs are never missed. */
const HYBRID_TAIL_OVERLAP_BLOCKS = 50n

/** Timeout for explorer index HTTP requests before falling back to direct RPC. */
const EXPLORER_TIMEOUT_MS = 8_000

/** Blocks sampled to measure the chain's real block time before choosing a range. */
const BLOCK_TIME_PROBE_BLOCKS = 500

/** How long a successful read may be replayed as STALE after a later failure. */
const STALE_WINDOW_MS = 30 * 60 * 1000

export const USDC_DECIMALS = 6

const ATTESTATION_USED_EVENT = parseAbiItem(
  'event AttestationUsed(address indexed token, address indexed recipient, bytes32 indexed transferSpecHash, uint32 sourceDomain, bytes32 sourceDepositor, bytes32 sourceSigner, uint256 value)'
)

const GATEWAY_BURNED_EVENT = parseAbiItem(
  'event GatewayBurned(address indexed token, address indexed depositor, bytes32 indexed transferSpecHash, uint32 destinationDomain, bytes32 destinationRecipient, address signer, uint256 value, uint256 fee, uint256 fromAvailable, uint256 fromWithdrawing)'
)

export interface GatewayFlowChainShare {
  chain: string
  domain: number
  inflowUsdc: number
  sharePct: number
}

export type GatewayFlowPartialReason =
  | 'block_cap'
  | 'explorer_gap'
  | 'explorer_truncated'
  | 'genesis_cap'
  | 'decode_errors'
  | 'time_drift'

export interface GatewayFlowWindowInfo {
  fromBlock: number
  toBlock: number
  scannedBlocks: number
  requestedSeconds: number
  /** Measured seconds per block over the probe span, null when it could not be measured. */
  secondsPerBlock: number | null
  /** Seconds the scan actually covers, verified against on-chain timestamps when available. */
  coveredSeconds: number
  /** True when the scan did not cover the full requested window cleanly. */
  partialWindow: boolean
  /** Blocks skipped in the middle when the explorer index lagged beyond the RPC tail cap. */
  gapBlocks?: number
  /** Why coverage is partial, when partialWindow is true. */
  partialReason?: GatewayFlowPartialReason | null
}

export interface GatewayFlowRead {
  status: 'LIVE' | 'STALE' | 'UNAVAILABLE'
  source: string
  /** ISO timestamp of the read that produced these figures. */
  readAt: string
  ageSeconds: number
  timeWindow: GatewayFlowWindow
  requestedWindowSeconds: number
  grossInflowUsdc: number | null
  grossOutflowUsdc: number | null
  netInflowUsdc: number | null
  transferCount: number | null
  inflowTransferCount?: number | null
  outflowTransferCount?: number | null
  whaleTransferCount: number | null
  topSourceChains: GatewayFlowChainShare[] | null
  flowDirection: 'INFLOW' | 'OUTFLOW' | 'BALANCED' | null
  window: GatewayFlowWindowInfo | null
  /** Named missing on-chain readings when any required read failed. */
  unavailable?: string[]
  /** Present whenever a figure is missing or the figures are stale. */
  error?: string
}

interface RawGatewayFlow {
  grossInflowUsdc: number
  grossOutflowUsdc: number | null
  netInflowUsdc: number | null
  transferCount: number
  inflowTransferCount: number
  outflowTransferCount: number | null
  whaleTransferCount: number
  topSourceChains: GatewayFlowChainShare[]
  window: GatewayFlowWindowInfo
  unavailable: string[]
}

const staleCache = new Map<GatewayFlowWindow, { snapshot: RawGatewayFlow; readAt: number }>()

/** One window scan can take hundreds of requests, so callers within this time share its result. */
const SHARED_READ_MS = 30_000
const sharedReads = new Map<GatewayFlowWindow, { read: Promise<GatewayFlowRead>; finishedAt: number | null }>()

/** Clears the replay cache (used by tests and by callers that need a hard refresh). */
export function invalidateGatewayFlowCache(): void {
  staleCache.clear()
  sharedReads.clear()
}

function microsToUsdc(raw: bigint): number {
  const numeric = Number(formatUnits(raw, USDC_DECIMALS))
  return Number.isFinite(numeric) ? numeric : 0
}

function logValueMicros(log: any): bigint {
  const value = log?.args?.value
  return typeof value === 'bigint' && value >= 0n ? value : 0n
}

function chainLabel(domain: number): string {
  if (!Number.isInteger(domain) || domain < 0) return 'Unknown source domain'
  const chainKey = DOMAIN_TO_CHAIN[domain]
  if (!chainKey) return `Unknown domain ${domain}`
  return GATEWAY_CHAIN_NAMES[chainKey] || chainKey
}

export interface GatewayFlowReadOptions {
  /** Overrides the ArcScan explorer base URL; pass `null` to force pure-RPC scanning. */
  explorerBaseUrl?: string | null
  /** Custom fetch implementation for testing explorer hybrid reads without network calls. */
  fetchFn?: typeof fetch
}

interface ResolvedWindow {
  toBlock: bigint
  fromBlock: bigint
  headTimestamp: bigint
  blocksNeeded: number
  secondsPerBlock: number
  measuredSpanSeconds: number | null
  info: GatewayFlowWindowInfo
}

function buildWindowInfo(
  fromBlock: bigint,
  toBlock: bigint,
  blocksNeeded: number,
  requestedSeconds: number,
  secondsPerBlock: number,
  opts?: {
    actualScannedBlocks?: number
    gapBlocks?: number
    partialReason?: GatewayFlowPartialReason | null
    measuredSpanSeconds?: number | null
  }
): GatewayFlowWindowInfo {
  const spanBlocks = Math.max(1, Number(toBlock - fromBlock))
  const gapBlocks = Math.max(0, opts?.gapBlocks ?? 0)
  const scannedBlocks = Math.max(
    1,
    opts?.actualScannedBlocks !== undefined ? opts.actualScannedBlocks : spanBlocks
  )
  const cappedByBlocks = scannedBlocks < blocksNeeded
  const hitGenesis = fromBlock === 0n && spanBlocks < blocksNeeded
  const hasGap = gapBlocks > 0
  const measuredSpan =
    typeof opts?.measuredSpanSeconds === 'number' &&
    Number.isFinite(opts.measuredSpanSeconds) &&
    opts.measuredSpanSeconds > 0
      ? Math.round(opts.measuredSpanSeconds)
      : null

  // When no gap/truncation happened and we measured the real start block timestamp, detect
  // material block-time drift (>5% short of requestedSeconds) instead of blindly claiming 100%.
  const hasTimeDrift =
    !hasGap &&
    !cappedByBlocks &&
    measuredSpan !== null &&
    measuredSpan < Math.floor(requestedSeconds * 0.95)

  const explicitReason = opts?.partialReason ?? null
  const partialWindow =
    Boolean(explicitReason) || hasGap || cappedByBlocks || hasTimeDrift

  const partialReason: GatewayFlowPartialReason | null = !partialWindow
    ? null
    : explicitReason ??
      (hasGap
        ? 'explorer_gap'
        : hitGenesis
          ? 'genesis_cap'
          : cappedByBlocks
            ? 'block_cap'
            : hasTimeDrift
              ? 'time_drift'
              : 'block_cap')

  let coveredSeconds: number
  if (hasGap) {
    coveredSeconds = Math.min(requestedSeconds, Math.round(scannedBlocks * secondsPerBlock))
  } else if (measuredSpan !== null) {
    coveredSeconds = Math.min(requestedSeconds, measuredSpan)
  } else if (partialWindow) {
    coveredSeconds = Math.min(requestedSeconds, Math.round(scannedBlocks * secondsPerBlock))
  } else {
    coveredSeconds = requestedSeconds
  }

  return {
    fromBlock: Number(fromBlock),
    toBlock: Number(toBlock),
    scannedBlocks,
    requestedSeconds,
    secondsPerBlock,
    coveredSeconds,
    partialWindow,
    ...(gapBlocks > 0 ? { gapBlocks } : {}),
    ...(partialReason ? { partialReason } : {}),
  }
}

/**
 * Measures the real block time and resolves the [fromBlock, toBlock] range that best covers
 * the requested window without exceeding the active scan block cap.
 */
async function resolveWindow(
  client: PublicClient,
  requestedSeconds: number,
  maxBlocks: number = MAX_LOG_RANGE_BLOCKS
): Promise<ResolvedWindow> {
  const toBlock = await client.getBlockNumber()
  const head = await client.getBlock({ blockNumber: toBlock })

  if (toBlock <= BigInt(BLOCK_TIME_PROBE_BLOCKS)) {
    throw new Error('Arc L1 chain history is too short to measure a block time for this window.')
  }

  const probeNumber = toBlock - BigInt(BLOCK_TIME_PROBE_BLOCKS)
  const probe = await client.getBlock({ blockNumber: probeNumber })
  const elapsedSeconds = Number(head.timestamp - probe.timestamp)
  const spanBlocks = Number(toBlock - probeNumber)
  const secondsPerBlock = elapsedSeconds > 0 && spanBlocks > 0 ? elapsedSeconds / spanBlocks : null

  if (!secondsPerBlock) {
    throw new Error('Could not measure the Arc L1 block time required to size the requested window.')
  }

  const blocksNeeded = Math.ceil(requestedSeconds / secondsPerBlock)
  const cappedBlocks = Math.max(1, Math.min(blocksNeeded, maxBlocks))
  const fromBlock = toBlock > BigInt(cappedBlocks) ? toBlock - BigInt(cappedBlocks) : 0n

  // Verify the actual elapsed timestamp at `fromBlock` with one extra header read so short-term
  // block-time jitter over the 500-block probe cannot silently misstate multi-day coverage.
  let measuredSpanSeconds: number | null = null
  if (fromBlock === probeNumber) {
    measuredSpanSeconds = elapsedSeconds
  } else if (fromBlock < toBlock) {
    try {
      const startBlock = await client.getBlock({ blockNumber: fromBlock })
      if (startBlock && typeof startBlock.timestamp === 'bigint' && startBlock.timestamp < head.timestamp) {
        measuredSpanSeconds = Number(head.timestamp - startBlock.timestamp)
      }
    } catch {
      // Non-fatal: fall back to probe-derived secondsPerBlock estimation.
    }
  }

  return {
    toBlock,
    fromBlock,
    headTimestamp: head.timestamp,
    blocksNeeded,
    secondsPerBlock,
    measuredSpanSeconds,
    info: buildWindowInfo(fromBlock, toBlock, blocksNeeded, requestedSeconds, secondsPerBlock, {
      measuredSpanSeconds,
    }),
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return []
  const results = new Array<R>(items.length)
  let nextIndex = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++
      results[idx] = await worker(items[idx])
    }
  })
  await Promise.all(workers)
  return results
}

async function fetchLogsInChunks(
  client: PublicClient,
  params: {
    address: Address
    event: typeof ATTESTATION_USED_EVENT | typeof GATEWAY_BURNED_EVENT
    args: { token: Address }
    fromBlock: bigint
    toBlock: bigint
  }
) {
  if (params.fromBlock > params.toBlock) return []
  const chunks: Array<{ start: bigint; end: bigint }> = []
  let cursor = params.fromBlock
  while (cursor <= params.toBlock) {
    const end = cursor + MAX_SINGLE_LOG_SPAN < params.toBlock ? cursor + MAX_SINGLE_LOG_SPAN : params.toBlock
    chunks.push({ start: cursor, end })
    cursor = end + 1n
  }
  const results = await mapWithConcurrency(chunks, RPC_LOG_CHUNK_CONCURRENCY, ({ start, end }) =>
    client.getLogs({
      address: params.address,
      event: params.event as any,
      args: params.args,
      fromBlock: start,
      toBlock: end,
    })
  )
  return results.flat()
}

interface ExplorerRawLog {
  blockNumber?: string
  transactionHash?: string
  logIndex?: string
  data?: string
  topics?: string[]
}

interface ExplorerLogsFetchResult {
  logs: any[]
  truncated: boolean
  decodeFailures: number
}

/**
 * Blockscout/Etherscan `action=getLogs` encodes zero values (especially `logIndex: 0`) as `"0x"`
 * with stripped leading zeroes; `BigInt("0x")` throws SyntaxError in JS, which previously caused
 * valid index-0 logs to be silently dropped.
 */
export function parseExplorerHexBigInt(raw: unknown): bigint | undefined {
  if (typeof raw === 'bigint') return raw
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw >= 0 ? BigInt(raw) : undefined
  }
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (/^0x$/i.test(trimmed)) return 0n
  if (/^0x[0-9a-f]+$/i.test(trimmed) || /^\d+$/.test(trimmed)) {
    return BigInt(trimmed)
  }
  return undefined
}

function createConcurrencyLimiter(maxConcurrent: number) {
  let active = 0
  const queue: Array<() => void> = []
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= maxConcurrent) {
      await new Promise<void>((resolve) => queue.push(resolve))
    }
    active += 1
    try {
      return await task()
    } finally {
      active -= 1
      const next = queue.shift()
      if (next) next()
    }
  }
}

/** Shared by every scan in this process, so parallel callers do not multiply the explorer load. */
const explorerLimiter = createConcurrencyLimiter(EXPLORER_LOG_CONCURRENCY)

interface ExplorerBudget {
  requestsLeft: number
  deadline: number
}

/** Reserves the two requests of a split, or answers `false` when the scan has used its budget. */
function reserveSplit(budget: ExplorerBudget): boolean {
  if (budget.requestsLeft < 2 || Date.now() > budget.deadline) return false
  budget.requestsLeft -= 2
  return true
}

async function fetchJsonWithTimeout(
  url: string,
  fetchFn: typeof fetch,
  timeoutMs: number = EXPLORER_TIMEOUT_MS
): Promise<any> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchFn(url, { signal: controller.signal })
    if (!res.ok) {
      throw new Error(`Explorer HTTP ${res.status}`)
    }
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

async function fetchExplorerIndexedBlock(
  explorerBaseUrl: string,
  fetchFn: typeof fetch
): Promise<bigint> {
  const base = explorerBaseUrl.replace(/\/+$/, '')
  const json = await fetchJsonWithTimeout(`${base}/api/v2/blocks?type=block`, fetchFn)
  const height = json?.items?.[0]?.height
  const parsed = typeof height === 'number' || typeof height === 'string' ? Number(height) : Number.NaN
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error('Explorer did not report a valid latest block height.')
  }
  return BigInt(parsed)
}

async function fetchExplorerLogsRecursive(
  explorerBaseUrl: string,
  fetchFn: typeof fetch,
  params: {
    address: Address
    event: typeof ATTESTATION_USED_EVENT | typeof GATEWAY_BURNED_EVENT
    token: Address
    fromBlock: bigint
    toBlock: bigint
  },
  budget: ExplorerBudget,
  depth = 0
): Promise<ExplorerLogsFetchResult> {
  if (params.fromBlock > params.toBlock) {
    return { logs: [], truncated: false, decodeFailures: 0 }
  }
  const base = explorerBaseUrl.replace(/\/+$/, '')
  const eventSig =
    params.event === ATTESTATION_USED_EVENT
      ? 'AttestationUsed(address,address,bytes32,uint32,bytes32,bytes32,uint256)'
      : 'GatewayBurned(address,address,bytes32,uint32,bytes32,address,uint256,uint256,uint256,uint256)'
  const topic0 = toEventSelector(eventSig)
  const topic1 = padHex(params.token, { size: 32 }).toLowerCase()

  const query = new URLSearchParams({
    module: 'logs',
    action: 'getLogs',
    fromBlock: params.fromBlock.toString(),
    toBlock: params.toBlock.toString(),
    address: params.address,
    topic0,
    topic0_1_opr: 'and',
    topic1,
  })

  const json = await explorerLimiter(() => fetchJsonWithTimeout(`${base}/api?${query.toString()}`, fetchFn))
  const message = typeof json?.message === 'string' ? json.message : ''
  const result = json?.result

  if (json?.status === '0') {
    if (message.toLowerCase().includes('no logs found') && Array.isArray(result) && result.length === 0) {
      return { logs: [], truncated: false, decodeFailures: 0 }
    }
    throw new Error(message || 'Explorer getLogs returned an error.')
  }

  if (!Array.isArray(result)) {
    throw new Error('Explorer getLogs returned an invalid result payload.')
  }

  // Blockscout/Etherscan caps `getLogs` at 1,000 entries per call; split with bounded concurrency.
  let truncated = false
  if (result.length >= EXPLORER_LOG_PAGE_LIMIT) {
    if (params.fromBlock < params.toBlock && depth < EXPLORER_MAX_SPLIT_DEPTH && reserveSplit(budget)) {
      const mid = params.fromBlock + (params.toBlock - params.fromBlock) / 2n
      const [left, right] = await Promise.all([
        fetchExplorerLogsRecursive(explorerBaseUrl, fetchFn, { ...params, toBlock: mid }, budget, depth + 1),
        fetchExplorerLogsRecursive(explorerBaseUrl, fetchFn, { ...params, fromBlock: mid + 1n }, budget, depth + 1),
      ])
      return {
        logs: [...left.logs, ...right.logs],
        truncated: left.truncated || right.truncated,
        decodeFailures: left.decodeFailures + right.decodeFailures,
      }
    }
    // Max depth, a single block with >= 1,000 logs or a used budget: surface truncation honestly.
    truncated = true
  }

  const decoded: any[] = []
  let decodeFailures = 0
  for (const item of result as ExplorerRawLog[]) {
    if (!Array.isArray(item.topics) || item.topics.length === 0 || typeof item.data !== 'string') {
      decodeFailures += 1
      continue
    }
    try {
      const parsed = decodeEventLog({
        abi: [params.event],
        data: item.data as Hex,
        topics: item.topics as [Hex, ...Hex[]],
      })
      const parsedBlock = parseExplorerHexBigInt(item.blockNumber)
      const parsedLogIndex = parseExplorerHexBigInt(item.logIndex)
      decoded.push({
        args: parsed.args,
        blockNumber: parsedBlock,
        transactionHash: item.transactionHash,
        logIndex: parsedLogIndex !== undefined ? Number(parsedLogIndex) : undefined,
      })
    } catch {
      decodeFailures += 1
    }
  }
  return { logs: decoded, truncated, decodeFailures }
}

function deduplicateLogs(logs: any[]): any[] {
  const seen = new Set<string>()
  const unique: any[] = []
  for (let i = 0; i < logs.length; i++) {
    const log = logs[i]
    const txHash = typeof log?.transactionHash === 'string' ? log.transactionHash.toLowerCase() : null
    const logIndex = log?.logIndex !== undefined && log?.logIndex !== null ? String(log.logIndex) : null
    if (txHash && logIndex !== null) {
      const key = `${txHash}:${logIndex}`
      if (seen.has(key)) continue
      seen.add(key)
    }
    unique.push(log)
  }
  return unique
}

function shouldUseHybridExplorer(
  client: PublicClient,
  requestedSeconds: number,
  options?: GatewayFlowReadOptions
): string | null {
  if (options?.explorerBaseUrl === null) return null
  if (typeof options?.explorerBaseUrl === 'string' && options.explorerBaseUrl.trim()) {
    return options.explorerBaseUrl.trim()
  }
  // Only engage the external ArcScan explorer automatically for multi-hour/day windows
  // when running against a real viem PublicClient (not unit-test mock clients).
  if (requestedSeconds <= GATEWAY_FLOW_WINDOW_SECONDS['1h']) return null
  const isRealViemClient = typeof (client as any)?.request === 'function' && Boolean((client as any)?.chain?.id)
  if (!isRealViemClient) return null
  return ARC_METADATA.explorerUrl || null
}

async function readFreshGatewayFlow(
  timeWindow: GatewayFlowWindow,
  client: PublicClient,
  options?: GatewayFlowReadOptions
): Promise<RawGatewayFlow> {
  const requestedSeconds = GATEWAY_FLOW_WINDOW_SECONDS[timeWindow]
  const explorerBaseUrl = shouldUseHybridExplorer(client, requestedSeconds, options)
  const fetchFn = options?.fetchFn ?? globalThis.fetch
  const usdc = ARC_TOKENS.USDC as Address

  let resolved: ResolvedWindow
  let inflowLogs: any[]
  let burnLogs: any[] | null

  if (explorerBaseUrl && typeof fetchFn === 'function') {
    resolved = await resolveWindow(client, requestedSeconds, MAX_HYBRID_LOG_RANGE_BLOCKS)

    if (resolved.blocksNeeded <= Number(MAX_SINGLE_LOG_SPAN)) {
      // Short enough to fit in a single direct RPC eth_getLogs call.
      ;[inflowLogs, burnLogs] = await Promise.all([
        fetchLogsInChunks(client, {
          address: ACTIVE_GATEWAY_CONTRACTS.gatewayMinter,
          event: ATTESTATION_USED_EVENT,
          args: { token: usdc },
          fromBlock: resolved.fromBlock,
          toBlock: resolved.toBlock,
        }),
        fetchLogsInChunks(client, {
          address: ACTIVE_GATEWAY_CONTRACTS.gatewayWallet,
          event: GATEWAY_BURNED_EVENT,
          args: { token: usdc },
          fromBlock: resolved.fromBlock,
          toBlock: resolved.toBlock,
        }).catch(() => null),
      ])
    } else {
      try {
        const explorerHead = await fetchExplorerIndexedBlock(explorerBaseUrl, fetchFn)
        const explorerTo = explorerHead < resolved.toBlock ? explorerHead : resolved.toBlock
        const budget: ExplorerBudget = {
          requestsLeft: EXPLORER_MAX_REQUESTS - 2,
          deadline: Date.now() + EXPLORER_MAX_SCAN_MS,
        }

        const uncappedTailFrom =
          explorerTo >= resolved.fromBlock
            ? explorerTo > resolved.fromBlock + HYBRID_TAIL_OVERLAP_BLOCKS
              ? explorerTo - HYBRID_TAIL_OVERLAP_BLOCKS
              : resolved.fromBlock
            : resolved.fromBlock

        const maxTailStart =
          resolved.toBlock > BigInt(MAX_LOG_RANGE_BLOCKS)
            ? resolved.toBlock - BigInt(MAX_LOG_RANGE_BLOCKS)
            : 0n
        const tailFrom = uncappedTailFrom < maxTailStart ? maxTailStart : uncappedTailFrom
        const hasUncoveredGap = explorerTo < tailFrom && tailFrom > resolved.fromBlock

        const [expInflowRes, tailInflow, expBurnRes, tailBurn] = await Promise.all([
          explorerTo >= resolved.fromBlock
            ? fetchExplorerLogsRecursive(
                explorerBaseUrl,
                fetchFn,
                {
                  address: ACTIVE_GATEWAY_CONTRACTS.gatewayMinter,
                  event: ATTESTATION_USED_EVENT,
                  token: usdc,
                  fromBlock: resolved.fromBlock,
                  toBlock: explorerTo,
                },
                budget
              )
            : Promise.resolve<ExplorerLogsFetchResult>({ logs: [], truncated: false, decodeFailures: 0 }),
          tailFrom <= resolved.toBlock
            ? fetchLogsInChunks(client, {
                address: ACTIVE_GATEWAY_CONTRACTS.gatewayMinter,
                event: ATTESTATION_USED_EVENT,
                args: { token: usdc },
                fromBlock: tailFrom,
                toBlock: resolved.toBlock,
              })
            : Promise.resolve([]),
          explorerTo >= resolved.fromBlock
            ? fetchExplorerLogsRecursive(
                explorerBaseUrl,
                fetchFn,
                {
                  address: ACTIVE_GATEWAY_CONTRACTS.gatewayWallet,
                  event: GATEWAY_BURNED_EVENT,
                  token: usdc,
                  fromBlock: resolved.fromBlock,
                  toBlock: explorerTo,
                },
                budget
              ).catch(() => null)
            : Promise.resolve<ExplorerLogsFetchResult>({ logs: [], truncated: false, decodeFailures: 0 }),
          tailFrom <= resolved.toBlock
            ? fetchLogsInChunks(client, {
                address: ACTIVE_GATEWAY_CONTRACTS.gatewayWallet,
                event: GATEWAY_BURNED_EVENT,
                args: { token: usdc },
                fromBlock: tailFrom,
                toBlock: resolved.toBlock,
              }).catch(() => null)
            : Promise.resolve([]),
        ])

        inflowLogs = deduplicateLogs([...expInflowRes.logs, ...tailInflow])
        // Never mix a partial RPC-only burn tail with a full multi-day explorer inflow scan.
        burnLogs =
          expBurnRes === null || tailBurn === null
            ? null
            : deduplicateLogs([...expBurnRes.logs, ...tailBurn])

        const explorerTruncated = expInflowRes.truncated || Boolean(expBurnRes?.truncated)
        const totalDecodeFailures = expInflowRes.decodeFailures + (expBurnRes?.decodeFailures ?? 0)

        if (hasUncoveredGap || explorerTruncated || totalDecodeFailures > 0) {
          const explorerSpan =
            explorerTo >= resolved.fromBlock ? Number(explorerTo - resolved.fromBlock) : 0
          const tailSpan =
            tailFrom <= resolved.toBlock ? Number(resolved.toBlock - tailFrom) : 0
          const actualScannedBlocks = hasUncoveredGap
            ? Math.max(1, explorerSpan + tailSpan)
            : resolved.info.scannedBlocks
          const gapStart = explorerTo >= resolved.fromBlock ? explorerTo + 1n : resolved.fromBlock
          const gapBlocks = hasUncoveredGap && tailFrom > gapStart ? Number(tailFrom - gapStart) : 0
          const partialReason: GatewayFlowPartialReason = hasUncoveredGap
            ? 'explorer_gap'
            : explorerTruncated
              ? 'explorer_truncated'
              : 'decode_errors'

          resolved = {
            ...resolved,
            info: buildWindowInfo(
              resolved.fromBlock,
              resolved.toBlock,
              resolved.blocksNeeded,
              requestedSeconds,
              resolved.secondsPerBlock,
              {
                actualScannedBlocks,
                gapBlocks,
                partialReason,
                measuredSpanSeconds: hasUncoveredGap ? null : resolved.measuredSpanSeconds,
              }
            ),
          }
        }
      } catch {
        // Explorer unavailable: fall back cleanly to the bounded pure-RPC window.
        const fallbackBlocks = Math.max(1, Math.min(resolved.blocksNeeded, MAX_LOG_RANGE_BLOCKS))
        const fallbackFrom =
          resolved.toBlock > BigInt(fallbackBlocks) ? resolved.toBlock - BigInt(fallbackBlocks) : 0n
        let fallbackMeasuredSpan: number | null = null
        try {
          const fallbackStartBlock = await client.getBlock({ blockNumber: fallbackFrom })
          if (
            fallbackStartBlock &&
            typeof fallbackStartBlock.timestamp === 'bigint' &&
            fallbackStartBlock.timestamp < resolved.headTimestamp
          ) {
            fallbackMeasuredSpan = Number(resolved.headTimestamp - fallbackStartBlock.timestamp)
          }
        } catch {
          // Non-fatal: fall back to probe-derived secondsPerBlock.
        }
        resolved = {
          ...resolved,
          fromBlock: fallbackFrom,
          info: buildWindowInfo(
            fallbackFrom,
            resolved.toBlock,
            resolved.blocksNeeded,
            requestedSeconds,
            resolved.secondsPerBlock,
            { measuredSpanSeconds: fallbackMeasuredSpan }
          ),
        }
        ;[inflowLogs, burnLogs] = await Promise.all([
          fetchLogsInChunks(client, {
            address: ACTIVE_GATEWAY_CONTRACTS.gatewayMinter,
            event: ATTESTATION_USED_EVENT,
            args: { token: usdc },
            fromBlock: fallbackFrom,
            toBlock: resolved.toBlock,
          }),
          fetchLogsInChunks(client, {
            address: ACTIVE_GATEWAY_CONTRACTS.gatewayWallet,
            event: GATEWAY_BURNED_EVENT,
            args: { token: usdc },
            fromBlock: fallbackFrom,
            toBlock: resolved.toBlock,
          }).catch(() => null),
        ])
      }
    }
  } else {
    resolved = await resolveWindow(client, requestedSeconds, MAX_LOG_RANGE_BLOCKS)
    // The outflow read is a second, independent fact. If it fails we report it as unknown
    // rather than assuming zero, so the net figure stays honest (null) too.
    ;[inflowLogs, burnLogs] = await Promise.all([
      fetchLogsInChunks(client, {
        address: ACTIVE_GATEWAY_CONTRACTS.gatewayMinter,
        event: ATTESTATION_USED_EVENT,
        args: { token: usdc },
        fromBlock: resolved.fromBlock,
        toBlock: resolved.toBlock,
      }),
      fetchLogsInChunks(client, {
        address: ACTIVE_GATEWAY_CONTRACTS.gatewayWallet,
        event: GATEWAY_BURNED_EVENT,
        args: { token: usdc },
        fromBlock: resolved.fromBlock,
        toBlock: resolved.toBlock,
      }).catch(() => null),
    ])
  }

  const info = resolved.info

  // Exact BigInt micro-USDC accumulation eliminates floating-point drift across large windows.
  let grossInflowMicros = 0n
  let whaleTransferCount = 0
  const perDomainMicros = new Map<number, bigint>()

  for (const log of inflowLogs) {
    const rawMicros = logValueMicros(log)
    grossInflowMicros += rawMicros
    if (rawMicros >= WHALE_TRANSFER_MICROS) whaleTransferCount += 1
    const rawDomain = (log as any).args?.sourceDomain
    const parsedDomain =
      typeof rawDomain === 'number' || typeof rawDomain === 'bigint' ? Number(rawDomain) : Number.NaN
    const domain = Number.isInteger(parsedDomain) && parsedDomain >= 0 ? parsedDomain : -1
    perDomainMicros.set(domain, (perDomainMicros.get(domain) ?? 0n) + rawMicros)
  }

  const topSourceChains: GatewayFlowChainShare[] = [...perDomainMicros.entries()]
    .map(([domain, domainMicros]) => ({
      chain: chainLabel(domain),
      domain,
      inflowUsdc: microsToUsdc(domainMicros),
      sharePct:
        grossInflowMicros > 0n
          ? Number(((Number(domainMicros) / Number(grossInflowMicros)) * 100).toFixed(2))
          : 0,
    }))
    .sort((a, b) => b.inflowUsdc - a.inflowUsdc)

  let grossOutflowMicros: bigint | null = null
  if (burnLogs !== null) {
    let burnSum = 0n
    for (const log of burnLogs) {
      const rawMicros = logValueMicros(log)
      burnSum += rawMicros
      if (rawMicros >= WHALE_TRANSFER_MICROS) whaleTransferCount += 1
    }
    grossOutflowMicros = burnSum
  }

  const grossInflowUsdc = microsToUsdc(grossInflowMicros)
  const grossOutflowUsdc = grossOutflowMicros === null ? null : microsToUsdc(grossOutflowMicros)
  const netInflowUsdc =
    grossOutflowMicros === null ? null : microsToUsdc(grossInflowMicros - grossOutflowMicros)

  const inflowTransferCount = inflowLogs.length
  const outflowTransferCount = burnLogs === null ? null : burnLogs.length
  const transferCount = inflowTransferCount + (outflowTransferCount ?? 0)
  const unavailable = burnLogs === null ? ['GatewayWallet.GatewayBurned logs'] : []

  return {
    grossInflowUsdc,
    grossOutflowUsdc,
    netInflowUsdc,
    transferCount,
    inflowTransferCount,
    outflowTransferCount,
    whaleTransferCount,
    topSourceChains,
    window: info,
    unavailable,
  }
}

function directionOf(net: number): 'INFLOW' | 'OUTFLOW' | 'BALANCED' {
  if (net > 0) return 'INFLOW'
  if (net < 0) return 'OUTFLOW'
  return 'BALANCED'
}

function inferUnavailableMeasurements(message: string): string[] {
  if (/block time|chain history/i.test(message)) {
    return ['Arc L1 block time probe']
  }
  if (/timewindow|window/i.test(message)) {
    return ['timeWindow parameter']
  }
  return ['GatewayMinter.AttestationUsed logs', 'GatewayWallet.GatewayBurned logs']
}

/**
 * `readGatewayFlow` for request handlers: callers that ask for the same window at the same time, or
 * within `SHARED_READ_MS`, get one read. Only a complete read is kept; a failed one is tried again.
 */
export async function readSharedGatewayFlow(timeWindow: GatewayFlowWindow): Promise<GatewayFlowRead> {
  const shared = sharedReads.get(timeWindow)
  if (shared && (shared.finishedAt === null || Date.now() - shared.finishedAt < SHARED_READ_MS)) {
    const read = await shared.read
    return read.status === 'LIVE'
      ? { ...read, ageSeconds: Math.max(0, Math.round((Date.now() - Date.parse(read.readAt)) / 1000)) }
      : read
  }
  const entry = { read: readGatewayFlow(timeWindow), finishedAt: null as number | null }
  sharedReads.set(timeWindow, entry)
  const read = await entry.read
  if (read.status === 'LIVE') entry.finishedAt = Date.now()
  else if (sharedReads.get(timeWindow) === entry) sharedReads.delete(timeWindow)
  return read
}

/**
 * Reads the real Gateway flow for a window. Never throws: failures come back as
 * UNAVAILABLE (or STALE when a recent successful read exists for the same window).
 */
export async function readGatewayFlow(
  timeWindow: GatewayFlowWindow,
  client: PublicClient = getArcPublicClient(),
  options?: GatewayFlowReadOptions
): Promise<GatewayFlowRead> {
  const requestedWindowSeconds = GATEWAY_FLOW_WINDOW_SECONDS[timeWindow]
  const attemptedAt = Date.now()

  try {
    const fresh = await readFreshGatewayFlow(timeWindow, client, options)
    const readAt = Date.now()
    // Never overwrite a healthy complete snapshot with a degraded partial/outflow-failed read
    // while the healthy snapshot is still inside the replay window.
    const existing = staleCache.get(timeWindow)
    const freshIsComplete = fresh.grossOutflowUsdc !== null && !fresh.window.partialWindow
    const existingIsComplete = Boolean(
      existing &&
        existing.snapshot.grossOutflowUsdc !== null &&
        !existing.snapshot.window.partialWindow &&
        readAt - existing.readAt <= STALE_WINDOW_MS
    )
    if (freshIsComplete || !existingIsComplete) {
      staleCache.set(timeWindow, { snapshot: fresh, readAt })
    }

    const netUsdcInflowUsdc = fresh.netInflowUsdc

    return {
      status: 'LIVE',
      source: GATEWAY_FLOW_SOURCE,
      readAt: new Date(readAt).toISOString(),
      ageSeconds: 0,
      timeWindow,
      requestedWindowSeconds,
      ...fresh,
      netInflowUsdc: netUsdcInflowUsdc,
      flowDirection: netUsdcInflowUsdc === null ? null : directionOf(netUsdcInflowUsdc),
    }
  } catch (err: any) {
    const message = err?.shortMessage || err?.message || 'Gateway flow read failed.'

    const cached = staleCache.get(timeWindow)
    if (cached && attemptedAt - cached.readAt <= STALE_WINDOW_MS) {
      const netUsdcInflowUsdc = cached.snapshot.netInflowUsdc

      return {
        status: 'STALE',
        source: GATEWAY_FLOW_SOURCE,
        readAt: new Date(cached.readAt).toISOString(),
        ageSeconds: Math.round((attemptedAt - cached.readAt) / 1000),
        timeWindow,
        requestedWindowSeconds,
        ...cached.snapshot,
        netInflowUsdc: netUsdcInflowUsdc,
        flowDirection: netUsdcInflowUsdc === null ? null : directionOf(netUsdcInflowUsdc),
        error: message,
      }
    }

    return {
      status: 'UNAVAILABLE',
      source: GATEWAY_FLOW_SOURCE,
      readAt: new Date(attemptedAt).toISOString(),
      ageSeconds: 0,
      timeWindow,
      requestedWindowSeconds,
      grossInflowUsdc: null,
      grossOutflowUsdc: null,
      netInflowUsdc: null,
      transferCount: null,
      inflowTransferCount: null,
      outflowTransferCount: null,
      whaleTransferCount: null,
      topSourceChains: null,
      flowDirection: null,
      window: null,
      unavailable: inferUnavailableMeasurements(message),
      error: message,
    }
  }
}

function describePartialReason(win: GatewayFlowWindowInfo): { finding: string; threshold: string } {
  const scanned = win.scannedBlocks.toLocaleString('en-US')
  const covered = win.coveredSeconds.toLocaleString('en-US')
  const requested = win.requestedSeconds.toLocaleString('en-US')
  if (win.partialReason === 'explorer_gap') {
    const gap = typeof win.gapBlocks === 'number' ? win.gapBlocks.toLocaleString('en-US') : 'an unknown number of'
    return {
      finding: `The explorer index lagged behind the live RPC tail cap, leaving an unscanned gap of ${gap} blocks; scanned coverage is ${scanned} blocks (~${covered}s of ${requested}s).`,
      threshold: 'Explorer indexed height must stay within the bounded RPC tail window for seamless multi-day coverage.',
    }
  }
  if (win.partialReason === 'explorer_truncated') {
    return {
      finding: `The explorer log index hit its per-query result cap before all subdivisions completed across ${scanned} blocks (~${covered}s of ${requested}s), so totals may undercount high-activity intervals.`,
      threshold: 'Every explorer subdivision must return fewer than 1,000 logs to guarantee zero page truncation.',
    }
  }
  if (win.partialReason === 'decode_errors') {
    return {
      finding: `One or more explorer log entries failed ABI decoding across ${scanned} blocks (~${covered}s of ${requested}s), so totals may omit malformed records.`,
      threshold: 'All matched Gateway logs must decode cleanly against the contract ABI.',
    }
  }
  if (win.partialReason === 'genesis_cap') {
    return {
      finding: `Arc L1 chain history reached block 0 after ${scanned} blocks (~${covered}s of the requested ${requested}s).`,
      threshold: 'Full requested time span requires sufficient chain block history.',
    }
  }
  if (win.partialReason === 'time_drift') {
    return {
      finding: `Verified block timestamps across ${scanned} blocks span ~${covered}s of the requested ${requested}s due to block-time variance.`,
      threshold: 'Verified start-to-head timestamp span must cover at least 95% of the requested window.',
    }
  }
  return {
    finding: `The scan covered ${scanned} blocks (~${covered}s) of the requested ${requested}s due to the bounded RPC block-range cap, so totals undercount the full window.`,
    threshold: `Direct RPC fallback scans are bounded to ${MAX_LOG_RANGE_BLOCKS.toLocaleString('en-US')} blocks per query.`,
  }
}

/**
 * Formats a positive/unsigned USDC magnitude with sub-cent precision (4-6 decimals under 0.01 USDC)
 * so nanopayment-scale transfers never round to "0" or "0.00".
 */
export function formatUsdcMagnitude(value: number): string {
  const abs = Math.abs(value)
  if (abs === 0) return '0'
  if (abs < 0.01) {
    return abs.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 6 })
  }
  return abs.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

/**
 * Maps a read onto the x402 service response. This is the only place the Gateway flow
 * payload shape is defined, so callers cannot reintroduce a substituted figure.
 */
export function buildGatewayFlowServiceData(read: GatewayFlowRead): Record<string, any> {
  const available = read.status !== 'UNAVAILABLE'

  // Two planned scans: mint side (AttestationUsed) and burn side (GatewayBurned). When the
  // burn scan failed or the block window was partial, downgrade coverage proportionally so a
  // partial scan never claims Grade A (100% coverage).
  const hasOutflow = read.grossOutflowUsdc !== null
  let expectedReads = 2
  let measuredReads = available ? (hasOutflow ? 2 : 1) : 0
  let timeCoveragePct: number | null = null

  if (
    available &&
    read.window?.partialWindow &&
    read.window.requestedSeconds > 0 &&
    Number.isFinite(read.window.coveredSeconds)
  ) {
    const timeCoverageRatio = Math.max(0, Math.min(1, read.window.coveredSeconds / read.window.requestedSeconds))
    timeCoveragePct = Number((timeCoverageRatio * 100).toFixed(1))
    const scanFactor = hasOutflow ? 1 : 0.5
    expectedReads = 100
    measuredReads = Math.max(1, Math.min(99, Math.round(timeCoverageRatio * scanFactor * 100)))
  }

  const risks: InstitutionalRisk[] = []

  if (!available) {
    risks.push(
      institutionalRisk({
        id: 'GATEWAY_FLOW_READ_FAILED',
        category: 'DATA_QUALITY',
        severity: 'HIGH',
        title: 'The Gateway flow scan returned nothing',
        finding: `${read.error || 'The on-chain read returned nothing usable'}, so no inflow, outflow or per-chain figure is published.`,
        evidence: { measuredReads, expectedReads, error: read.error ?? null },
        threshold: 'Both the mint and burn scans must return before a flow figure is published.',
        remediation:
          'Re-run once the Arc RPC answers. A failed scan is never replaced with a cached or estimated figure beyond the stale-replay window.',
      })
    )
  }

  if (available && !hasOutflow) {
    risks.push(
      institutionalRisk({
        id: 'OUTFLOW_SCAN_FAILED',
        category: 'DATA_QUALITY',
        severity: 'HIGH',
        title: 'Outbound burn scan failed — net flow withheld',
        finding:
          'GatewayMinter mints were read, but the GatewayWallet.GatewayBurned outflow scan failed, so gross outflow, net flow, and flow direction are withheld rather than assumed zero.',
        evidence: {
          grossInflowUsdc: read.grossInflowUsdc,
          grossOutflowUsdc: null,
          netUsdcInflowUsdc: null,
        },
        threshold: 'Both AttestationUsed (mint) and GatewayBurned (burn) scans must succeed to publish net flow.',
        remediation:
          'Re-run the query once Arc RPC/explorer stability recovers to obtain verified outbound burn and net flow figures.',
      })
    )
  }

  if (read.status === 'STALE') {
    risks.push(
      institutionalRisk({
        id: 'GATEWAY_FLOW_STALE',
        category: 'DATA_QUALITY',
        severity: 'MEDIUM',
        title: 'Served flow figures are a replay, not a fresh read',
        finding: `The live refresh failed, so these figures replay the last successful read from ${read.readAt} (${read.ageSeconds} second(s) old).`,
        evidence: { ageSeconds: read.ageSeconds, readAt: read.readAt, error: read.error ?? null },
        threshold: 'When a live refresh fails, the last successful read may be replayed as STALE for up to 30 minutes.',
        remediation:
          'Treat the figures as historical until a live refresh succeeds; the report stamps the original read time so staleness is explicit.',
      })
    )
  }

  if (read.window?.partialWindow) {
    const partialCopy = describePartialReason(read.window)
    risks.push(
      institutionalRisk({
        id: 'WINDOW_COVERAGE_PARTIAL',
        category: 'DATA_QUALITY',
        severity: 'MEDIUM',
        title: 'The scanned block range is shorter than the requested window',
        finding: partialCopy.finding,
        evidence: {
          scannedBlocks: read.window.scannedBlocks,
          coveredSeconds: read.window.coveredSeconds,
          requestedSeconds: read.window.requestedSeconds,
          gapBlocks: read.window.gapBlocks ?? 0,
          partialReason: read.window.partialReason ?? 'block_cap',
        },
        threshold: partialCopy.threshold,
        remediation:
          'Shorten the requested window or compare consecutive calls; the reported totals describe the covered span only.',
      })
    )
  }

  if (read.flowDirection === 'OUTFLOW') {
    const absNet = Math.abs(read.netInflowUsdc ?? 0)
    risks.push(
      institutionalRisk({
        id: 'NET_LIQUIDITY_OUTFLOW',
        category: 'MARKET_STRUCTURE',
        severity: 'LOW',
        title: 'Net USDC left Arc during the window',
        finding: `Burns exceeded mints by ${formatUsdcMagnitude(absNet)} USDC over the measured window.`,
        evidence: {
          netUsdcInflowUsdc: read.netInflowUsdc,
          grossInflowUsdc: read.grossInflowUsdc,
          grossOutflowUsdc: read.grossOutflowUsdc,
        },
        threshold: 'Net flow (minted − burned) < 0.',
        remediation:
          'The report states the measured direction and does not attribute a motive to any transfer.',
      })
    )
  }

  if (read.flowDirection === 'INFLOW' && (read.netInflowUsdc ?? 0) > 0) {
    risks.push(
      institutionalRisk({
        id: 'GATEWAY_NET_INFLOW',
        category: 'MARKET_STRUCTURE',
        severity: 'INFO',
        title: 'Positive Net Liquidity Inflow to Arc',
        finding: `Mints exceeded burns by ${formatUsdcMagnitude(read.netInflowUsdc ?? 0)} USDC over the measured window.`,
        evidence: {
          netUsdcInflowUsdc: read.netInflowUsdc,
          grossInflowUsdc: read.grossInflowUsdc,
          grossOutflowUsdc: read.grossOutflowUsdc,
        },
        threshold: 'Net flow (minted − burned) > 0.',
        remediation:
          'The report quantifies net Circle Gateway mints over burns; it does not verify DEX pool depth or advise a trade.',
      })
    )
  }

  const inflowCount = read.inflowTransferCount ?? read.transferCount ?? 0
  const topShare = read.topSourceChains?.[0]
  if (
    topShare &&
    typeof topShare.sharePct === 'number' &&
    topShare.sharePct >= 80 &&
    inflowCount >= 2
  ) {
    const isSameDomainArc = topShare.domain === ARC_METADATA.cctpDomain
    risks.push(
      institutionalRisk({
        id: 'SINGLE_SOURCE_CONCENTRATION',
        category: 'CONCENTRATION',
        severity: 'LOW',
        title: isSameDomainArc
          ? 'Mints came primarily from same-domain Arc settlements'
          : 'Inflows came primarily from one source chain',
        finding: isSameDomainArc
          ? `${topShare.chain} (same-domain settlement, domain ${topShare.domain}) accounts for ${topShare.sharePct}% of the USDC minted onto Arc in this window.`
          : `${topShare.chain} accounts for ${topShare.sharePct}% of the USDC minted onto Arc in this window.`,
        evidence: {
          sourceChain: topShare.chain,
          sourceDomain: topShare.domain,
          sharePct: topShare.sharePct,
          inflowUsdc: topShare.inflowUsdc,
          sameDomain: isSameDomainArc,
        },
        threshold: 'Leading source-domain share >= 80% of measured minted USDC across at least 2 mint transfers.',
        remediation:
          'A single-source window is a measured network-wide fact for this timeframe only; it is not a routing recommendation.',
      })
    )
  }

  const outflowCount = read.outflowTransferCount ?? (hasOutflow && (read.grossOutflowUsdc ?? 0) > 0 ? 1 : 0)
  const totalObservedZero =
    available &&
    hasOutflow &&
    inflowCount === 0 &&
    outflowCount === 0 &&
    (read.grossInflowUsdc ?? 0) === 0 &&
    (read.grossOutflowUsdc ?? 0) === 0

  if (totalObservedZero) {
    risks.push(
      institutionalRisk({
        id: 'NO_GATEWAY_ACTIVITY',
        category: 'COMPOSITION',
        severity: 'INFO',
        title: 'No Gateway transfer was observed in the window',
        finding: 'No AttestationUsed or GatewayBurned log matched the scanned range, so every figure is a true zero for that span.',
        evidence: { transferCount: 0, scannedBlocks: read.window?.scannedBlocks ?? null },
        threshold: null,
        remediation:
          'Widen the window or re-check after block production; zero activity is reported as zero, not as unavailability.',
      })
    )
  }

  const report: InstitutionalReport = buildInstitutionalReport({
    kind: 'GATEWAY_FLOW',
    serviceId: GATEWAY_FLOW_SERVICE_ID,
    title: 'Cross-Chain Gateway Flow Report',
    subject: { type: 'NETWORK', identifier: `${arcActiveChain.name} (${read.timeWindow})` },
    issuedAt: Date.now(),
    asOf: read.readAt,
    freshness: {
      state: read.status === 'LIVE' ? 'CURRENT' : read.status === 'STALE' ? 'STALE' : 'UNKNOWN',
      ageSeconds: available ? read.ageSeconds : null,
    },
    coverage: { measuredReads, expectedReads },
    risks,
    methodology: [
      'GatewayMinter.AttestationUsed logs are the mint side (USDC arriving on Arc) and GatewayWallet.GatewayBurned logs are the burn side (USDC leaving Arc), summed in exact micro-USDC BigInt units.',
      'Short windows (1h) scan directly via Arc L1 RPC eth_getLogs; multi-day windows (24h, 7d) query the ArcScan log index and merge the live RPC tail, falling back to bounded RPC chunks if needed.',
      'Net flow is signed minted − burned (principal value excluding Gateway burn fees), so a negative net is printed as an outflow rather than as an absolute figure.',
      'Transfer and whale counts (>= 100,000 USDC) include both mint and burn events; per-source-chain shares come from AttestationUsed.sourceDomain and are never extrapolated beyond the scanned window.',
    ],
    limitations: [
      'Only Circle Gateway contract activity is measured; USDC moved by other rails (direct CCTP v2 burns, exchange transfers) is outside this report.',
      'Direct RPC fallback scans and explorer lag can cover fewer seconds than requested and disclose the exact covered span in the window block.',
      'The report quantifies liquidity migration; it does not identify counterparties, verify DEX pool depth, or attribute intent to any transfer.',
    ],
  })

  // Replace the synthetic "X of 100 planned reads" phrasing with an honest scan + time-coverage
  // explanation whenever partial-window scaling was applied.
  if (timeCoveragePct !== null && read.window?.partialWindow) {
    report.dataQuality.rationale = `${hasOutflow ? 2 : 1} of 2 contract scans returned across ${timeCoveragePct}% of the requested ${read.timeWindow} window (${read.window.scannedBlocks.toLocaleString('en-US')} blocks covered).`
  }

  const unavailable =
    Array.isArray(read.unavailable) && read.unavailable.length > 0
      ? read.unavailable
      : !available
        ? inferUnavailableMeasurements(read.error || '')
        : !hasOutflow
          ? ['GatewayWallet.GatewayBurned logs']
          : []

  return {
    report,
    limitations: report.limitations,
    unavailable,
    status: read.status,
    source: read.source,
    readAt: read.readAt,
    ageSeconds: read.ageSeconds,
    timeWindow: read.timeWindow,
    requestedWindowSeconds: read.requestedWindowSeconds,
    grossInflowUsdc: read.grossInflowUsdc,
    grossOutflowUsdc: read.grossOutflowUsdc,
    netUsdcInflowUsdc: read.netInflowUsdc,
    transferCount: read.transferCount,
    inflowTransferCount: read.inflowTransferCount ?? null,
    outflowTransferCount: read.outflowTransferCount ?? null,
    whaleTransferCount: read.whaleTransferCount,
    // null (not an empty list) means "we could not read this", which answers must say out loud.
    topSourceChains: read.topSourceChains,
    flowDirection: read.flowDirection,
    window: read.window,
    note: available
      ? read.status === 'STALE'
        ? `Live Gateway flow feed could not be refreshed; showing the last successful on-chain read from ${read.readAt}.`
        : !hasOutflow
          ? `Read GatewayMinter mints on ${arcActiveChain.name} at ${read.readAt}; outbound burn scan failed so net flow is withheld.`
          : `Read directly from the Circle Gateway contracts on ${arcActiveChain.name} at ${read.readAt}.`
      : `Gateway flow data is unavailable: ${read.error}`,
    ...(!available ? { reason: read.error || 'The on-chain Gateway log read failed.' } : {}),
    ...(read.error ? { error: read.error } : {}),
  }
}

/**
 * Formats a USDC figure for display, or an explicit absence marker. Uses exact USDC units
 * (never "$X USDC") and preserves 4-6 decimal places under 0.01 USDC so small transfers never
 * render as "+0 USDC".
 */
export function formatUsdcOrUnavailable(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'unavailable'
  const magnitude = formatUsdcMagnitude(value)
  if (value > 0) return `+${magnitude} USDC`
  if (value < 0) return `-${magnitude} USDC`
  return '0 USDC'
}

/**
 * Formats an outflow so it can never read as an inflow. The GatewayBurned figure is money
 * leaving Arc, so it is printed as a negative amount rather than a bare (or worse, `+`) number.
 */
export function formatUsdcOutflow(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'unavailable'
  return formatUsdcOrUnavailable(value === 0 ? 0 : -Math.abs(value))
}

function countOrUnavailable(value: number | null | undefined): string {
  return value === null || value === undefined ? 'unavailable' : String(value)
}

const WINDOW_LABEL: Record<GatewayFlowWindow, string> = {
  '1h': 'last 1 hour',
  '24h': 'last 24 hours',
  '7d': 'last 7 days',
}

/**
 * Renders the human-readable report from the mapped payload. Every line is derived from
 * the payload, so a fabricated number cannot be introduced by a caller without changing
 * this single function.
 */
export function formatGatewayFlowReport(data: Record<string, any> | null | undefined): string {
  if (!data || typeof data !== 'object') {
    return (
      'Circle Gateway flow report unavailable: the Gateway flow service returned no data. ' +
      'No inflow figure is shown because none could be read from Arc L1.'
    )
  }

  const timeWindow: GatewayFlowWindow =
    data.timeWindow === '24h' || data.timeWindow === '7d' ? data.timeWindow : '1h'
  const readAt = typeof data.readAt === 'string' ? data.readAt : 'unknown'
  const source = typeof data.source === 'string' ? data.source : 'unknown source'
  const reportHeader = formatInstitutionalReportHeader(data.report)
  const registerLines = formatRiskRegisterLines(data.report)

  if (data.status === 'UNAVAILABLE') {
    return [
      ...(reportHeader ? [reportHeader, ''] : []),
      `Circle Gateway USDC flow report (${WINDOW_LABEL[timeWindow]}): UNAVAILABLE`,
      '',
      `• Source read: ${source}`,
      `• Attempted at: ${readAt}`,
      `• Reason: ${data.error || 'the on-chain read returned nothing usable'}`,
      ...(registerLines.length > 0 ? ['', ...registerLines] : []),
      '',
      'No inflow, outflow, whale or sentiment figure is shown because none could be read from Arc L1.',
    ].join('\n')
  }

  const chains: GatewayFlowChainShare[] = Array.isArray(data.topSourceChains)
    ? data.topSourceChains
    : []
  const isStale = data.status === 'STALE'
  const mintCount = data.inflowTransferCount ?? data.transferCount
  const burnCountText =
    typeof data.outflowTransferCount === 'number' && Number.isFinite(data.outflowTransferCount)
      ? ` across ${data.outflowTransferCount} burn(s)`
      : ''

  const lines: string[] = [
    ...(reportHeader ? [reportHeader, ''] : []),
    `Circle Gateway USDC flow report (${WINDOW_LABEL[timeWindow]})${isStale ? ' — STALE' : ''}:`,
    '',
    `• Net USDC flow onto Arc L1 (minted - burned): ${formatUsdcOrUnavailable(data.netUsdcInflowUsdc)}`,
    `• Minted onto Arc (AttestationUsed): ${formatUsdcOrUnavailable(data.grossInflowUsdc)} across ${countOrUnavailable(mintCount)} attestation(s)`,
    `• Burned off Arc (GatewayBurned): ${formatUsdcOutflow(data.grossOutflowUsdc)}${burnCountText}`,
    `• Large transfers (>= ${WHALE_TRANSFER_USDC.toLocaleString('en-US')} USDC each): ${countOrUnavailable(data.whaleTransferCount)}`,
    `• Direction: ${typeof data.flowDirection === 'string' ? data.flowDirection : 'unavailable'}`,
    '',
    'Top source blockchains (from AttestationUsed.sourceDomain):',
  ]

  if (data.topSourceChains === null) {
    lines.push('• unavailable — the on-chain read failed, so no per-chain breakdown exists.')
  } else if (chains.length === 0) {
    lines.push('• No Gateway attestation was observed on Arc L1 in this window.')
  } else {
    chains.forEach((entry, index) => {
      const shareText =
        typeof entry?.sharePct === 'number' && Number.isFinite(entry.sharePct)
          ? `${entry.sharePct}%`
          : 'unavailable'
      lines.push(
        `${index + 1}. ${entry.chain} — ${formatUsdcOrUnavailable(entry.inflowUsdc)} (${shareText})`
      )
    })
  }

  if (data.window && data.window.partialWindow) {
    const partialCopy = describePartialReason(data.window as GatewayFlowWindowInfo)
    lines.push('', `Window coverage: ${partialCopy.finding}`)
  }

  if (isStale) {
    lines.push(
      '',
      `Figures are from the last successful on-chain read at ${readAt} (${countOrUnavailable(data.ageSeconds)}s old); the newest refresh failed: ${data.error || 'unknown error'}`
    )
  } else {
    lines.push(
      '',
      readAt === 'unknown'
        ? 'No read time was reported for this payload, so it is not presented as a fresh read.'
        : `Read directly at ${readAt}.`,
      `Source: ${source}`
    )
  }

  if (registerLines.length > 0) {
    lines.push('', ...registerLines)
  }

  return lines.join('\n')
}
