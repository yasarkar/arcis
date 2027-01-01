// src/services/serviceTelemetryService.ts
// Real-Time Telemetry & Health Probe Engine for Arcis AI Services
// Measures physical network latency, Arc Testnet RPC round-trip times,
// and records real execution success rates with rolling-window averages.

import { ARC_METADATA } from '../config/arcChain'
import { ACTIVE_ARC_RPCS } from './rpc/rpcConfig'
import type { x402Service } from '../types/marketplace'

export interface ServiceTelemetryRecord {
  latencyMs: number
  success: boolean
  timestamp: number
}

/**
 * Why the most recent paid call was voided. Kept on the service's telemetry so its catalog card
 * can name the reason (a cleared field means the last call succeeded, not that nothing failed).
 */
export interface ServiceLastFailure {
  kind: string
  label: string
  detail: string
  at: number
}

export interface ServiceTelemetryData {
  serviceId: string
  latencyMs: number
  hasMeasuredLatency?: boolean
  successRate: number
  sampleCount: number
  lastProbeTime: number
  status: 'online' | 'degraded' | 'offline'
  isProbing: boolean
  probeTarget?: 'endpoint' | 'rpc'
  history: ServiceTelemetryRecord[]
  lastFailure?: ServiceLastFailure | null
}

const STORAGE_KEY = 'arcis_live_service_telemetry_v3'
const MAX_HISTORY_WINDOW = 30
const PROBE_TIMEOUT_MS = 4500

type TelemetryListener = (telemetryMap: Record<string, ServiceTelemetryData>) => void

class ServiceTelemetryService {
  // A Map, because a service id is chosen by its provider and must never name an object property.
  private telemetryMap = new Map<string, ServiceTelemetryData>()
  private listeners: Set<TelemetryListener> = new Set()
  private autoProbeTimer: any = null
  private isProbingAll: boolean = false

  constructor() {
    this.loadFromStorage()
  }

  /**
   * Subscribe to live telemetry updates
   */
  public subscribe(listener: TelemetryListener): () => void {
    this.listeners.add(listener)
    listener(this.snapshot())
    return () => this.listeners.delete(listener)
  }

  private snapshot(): Record<string, ServiceTelemetryData> {
    return Object.fromEntries(this.telemetryMap)
  }

  private notify() {
    const copy = this.snapshot()
    this.listeners.forEach((listener) => {
      try {
        listener(copy)
      } catch (err) {
        console.error('[TelemetryService] Error notifying listener:', err)
      }
    })
    this.saveToStorage()
  }

  private loadFromStorage() {
    try {
      const stored = localStorage.getItem(STORAGE_KEY)
      if (stored) {
        const entries = Object.entries(JSON.parse(stored) as Record<string, ServiceTelemetryData>)
        this.telemetryMap = new Map(entries.filter(([, entry]) => Array.isArray(entry?.history)))
      }
    } catch {
      this.telemetryMap = new Map()
    }
  }

  private saveToStorage() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.snapshot()))
    } catch {
      // Ignore quota errors
    }
  }

  /**
   * Ensures a service entry exists without seeding fake SLA values or probe samples
   */
  public getOrCreateServiceTelemetry(
    serviceId: string,
    defaultLatencyMs = 0,
    defaultSuccessRate = 0
  ): ServiceTelemetryData {
    const existing = this.telemetryMap.get(serviceId)
    if (existing) return existing
    const created: ServiceTelemetryData = {
      serviceId,
      latencyMs: defaultLatencyMs,
      hasMeasuredLatency: false,
      successRate: defaultSuccessRate,
      sampleCount: 0,
      lastProbeTime: Date.now(),
      status: 'online',
      isProbing: false,
      history: [],
    }
    this.telemetryMap.set(serviceId, created)
    return created
  }

  /**
   * Records a genuine execution made through x402Client (updates lastFailure & local status only;
   * global success rate is computed server-side and Ping stays isolated to network probes).
   */
  public recordExecution(
    serviceId: string,
    measuredLatencyMs: number,
    success: boolean,
    failure?: { kind: string; label: string; detail: string } | null
  ) {
    const entry = this.getOrCreateServiceTelemetry(serviceId, 0, 0)

    // A successful call clears the previous reason; a probe must not overwrite it, so this is only
    // written by real executions (which is what `recordExecution` records).
    if (success) {
      entry.lastFailure = null
      if (entry.history.length === 0) entry.status = 'online'
      else this.recomputeMetrics(entry)
    } else {
      if (failure) entry.lastFailure = { ...failure, at: Date.now() }
      entry.status = 'degraded'
    }

    this.notify()
  }

  /**
   * Performs a physical network probe to measure real latency to the service endpoint or Arc RPC
   */
  public async probeService(service: x402Service): Promise<ServiceTelemetryData> {
    const endpoint = service.healthcheckUrl || service.serve.path || service.upstream?.url || ''
    const isCommunity = service.listing.kind === 'community'

    const entry = this.getOrCreateServiceTelemetry(service.id)

    entry.isProbing = true
    this.notify()

    const startTime = performance.now()
    let probeSuccess = true
    let measuredLatency = 0

    let probeTarget: 'endpoint' | 'rpc' = 'endpoint'

    try {
      const primaryRpc = ACTIVE_ARC_RPCS[0] || ARC_METADATA.rpcHttpUrl

      // Case 1: Internal Tollgate route (e.g. /api/x402/:id)
      if (endpoint.startsWith('/')) {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
        const probeStart = performance.now()
        try {
          const res = await fetch(endpoint, {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
          })
          clearTimeout(timer)
          measuredLatency = Math.round(performance.now() - probeStart)
          probeTarget = 'endpoint'
          if (res.ok && endpoint.includes('/x402/health/')) {
            try {
              const body = await res.json()
              probeSuccess = body?.status === 'ready'
            } catch {
              probeSuccess = true
            }
          } else {
            probeSuccess = res.status === 402 || res.ok
          }
        } catch {
          clearTimeout(timer)
          measuredLatency = Math.round(performance.now() - probeStart)
          probeTarget = 'endpoint'
          probeSuccess = false
        }
      } else if (isCommunity && endpoint.startsWith('http')) {
        // Case 2: Custom community service with external HTTP URL
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
        try {
          await fetch(endpoint, {
            method: 'HEAD',
            mode: 'no-cors',
            signal: controller.signal,
          })
          clearTimeout(timer)
          measuredLatency = Math.round(performance.now() - startTime)
          probeTarget = 'endpoint'
          probeSuccess = true
        } catch {
          clearTimeout(timer)
          measuredLatency = Math.round(performance.now() - startTime)
          probeTarget = 'endpoint'
          probeSuccess = false
        }
      } else {
        // Case 3: Arc-native on-chain AI Agent — measure true physical RPC RTT to Arc Testnet
        const rpcRtt = await this.pingArcRpc(primaryRpc)
        measuredLatency = Math.round(rpcRtt)
        probeTarget = 'rpc'
      }
    } catch (err) {
      console.warn(`[TelemetryService] Probe failed for ${service.id}:`, err)
      probeSuccess = false
      measuredLatency = Math.round(performance.now() - startTime)
    }

    entry.isProbing = false
    entry.lastProbeTime = Date.now()
    entry.probeTarget = probeTarget

    // Add to history
    entry.history.push({
      latencyMs: measuredLatency,
      success: probeSuccess,
      timestamp: Date.now(),
    })

    if (entry.history.length > MAX_HISTORY_WINDOW) {
      entry.history = entry.history.slice(-MAX_HISTORY_WINDOW)
    }

    this.recomputeMetrics(entry)
    this.notify()
    return entry
  }

  /**
   * Pings Arc Testnet RPC with eth_blockNumber to measure genuine physical round-trip time
   */
  private async pingArcRpc(rpcUrl: string): Promise<number> {
    const start = performance.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)

    try {
      const res = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          method: 'eth_blockNumber',
          params: [],
          id: Date.now(),
        }),
        signal: controller.signal,
      })
      clearTimeout(timer)

      if (!res.ok) {
        throw new Error(`RPC responded with HTTP ${res.status}`)
      }

      await res.json()
      return Math.round(performance.now() - start)
    } catch (err) {
      clearTimeout(timer)
      throw err
    }
  }

  /**
   * Probes all services sequentially with small delay to avoid flooding
   */
  public async probeAllServices(services: x402Service[]) {
    if (this.isProbingAll) return
    this.isProbingAll = true

    try {
      for (const svc of services) {
        await this.probeService(svc)
        // Stagger requests by 60ms
        await new Promise((r) => setTimeout(r, 60))
      }
    } finally {
      this.isProbingAll = false
    }
  }

  /**
   * Starts periodic background probing every 20 seconds with visibility awareness
   */
  public startAutoProbing(services: x402Service[], intervalMs = 20000) {
    if (this.autoProbeTimer) return

    // Run immediate initial probe
    this.probeAllServices(services)

    this.autoProbeTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        this.probeAllServices(services)
      }
    }, intervalMs)

    // Re-probe immediately when user switches back to the tab
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        this.probeAllServices(services)
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }

  public stopAutoProbing() {
    if (this.autoProbeTimer) {
      clearInterval(this.autoProbeTimer)
      this.autoProbeTimer = null
    }
  }

  private recomputeMetrics(entry: ServiceTelemetryData) {
    if (entry.history.length === 0) return

    // Calculate rolling average latency across real network probes
    const sumLatency = entry.history.reduce((acc, h) => acc + h.latencyMs, 0)
    entry.latencyMs = Math.round(sumLatency / entry.history.length)
    entry.hasMeasuredLatency = true

    // Calculate rolling probe uptime rate (used for endpoint status classification only)
    const successCount = entry.history.filter((h) => h.success).length
    entry.successRate = Number(((successCount / entry.history.length) * 100).toFixed(1))
    entry.sampleCount = entry.history.length

    // Determine status
    const recentFailures = entry.history.slice(-5).filter((h) => !h.success).length
    if (recentFailures >= 3) {
      entry.status = 'offline'
    } else if (recentFailures >= 1 || entry.latencyMs > 500) {
      entry.status = 'degraded'
    } else {
      entry.status = 'online'
    }
  }
}

export const serviceTelemetryService = new ServiceTelemetryService()
