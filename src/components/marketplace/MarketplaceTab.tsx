import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  Clock,
  Globe,
  PiggyBank,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  TrendingUp,
  Users,
  X,
  Zap,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import UsdcIcon from '../../assets/Token-Icon/USDC Token.svg'
import { getCategoryLabel, SERVICE_CATEGORIES } from '../../config/x402/categories'
import { OFFICIAL_MANIFESTS } from '../../config/x402/manifests'
import { useMarketplaceServices } from '../../hooks/useMarketplaceServices'
import { usePlatformStats } from '../../hooks/usePlatformStats'
import { useServiceTelemetry } from '../../hooks/useServiceTelemetry'
import { useSharedLatency } from '../../hooks/useSharedLatency'
import type { CopilotUcwHandlers } from '../../services/copilot/copilotCommon'
import {
  deriveMarketplaceHeroStats,
  WEB2_CALL_BASELINE_USD,
} from '../../services/marketplaceHeroStats'
import { deriveServiceReliability, enrichManifestWithLiveStats } from '../../services/serviceStats'
import {
  getSessionKeyConfig,
  MARKETPLACE_SESSION_UPDATED_EVENT,
  SESSION_KEY_UPDATED_EVENT
} from '../../services/sessionKeyService'
import { soundService } from '../../services/soundService'
import type { UcwTypedDataChallenge } from '../../services/x402/ucwPaymentSigner'
import { useNetworkMode } from '../../context/NetworkModeContext'
import type { x402Service } from '../../types/marketplace'
import type { SessionKeyConfig } from '../../types/sessionKey'
import { getServiceTokenSymbols, STATUS_TONES } from './marketplaceDesign'
import { InfoTooltip, Tooltip } from '../common/Tooltip'
import { StatusBadge, TokenPairIcons } from './MarketplaceVisualPrimitives'
import ProviderHubModal from './ProviderHubModal'
import RegisterServiceModal from './RegisterServiceModal'
import ServicePlaygroundModal from './ServicePlaygroundModal'
import SessionBudgetModal from './SessionBudgetModal'
type SortByOption = 'default' | 'price_asc' | 'price_desc' | 'latency_asc' | 'name_asc'

/** Concise popover explaining metric source, calculation, and refresh cadence. */
function HeroStatTooltipContent({ summary }: { summary: string }) {
  return (
    <p className="text-[11px] leading-relaxed normal-case tracking-normal text-left text-[var(--v2-ink)]">
      {summary}
    </p>
  )
}

const SORT_OPTIONS: Array<{
  value: SortByOption
  label: string
  icon: typeof Sparkles
  badge?: string
}> = [
    { value: 'default', label: 'Default Order', icon: Sparkles },
    { value: 'price_asc', label: 'Price: Low to High', icon: ArrowDown },
    { value: 'price_desc', label: 'Price: High to Low', icon: ArrowUp },
    { value: 'latency_asc', label: 'Latency: Fastest', icon: Zap, badge: 'LIVE' },
    { value: 'name_asc', label: 'Name: A to Z', icon: ArrowUpDown },
  ]

interface MarketplaceTabProps {
  walletAddress?: string
  walletConnected?: boolean
  provider?: any
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  /** Circle Wallet typed-data challenge signer; enables paid calls from a UCW EOA. */
  ucwSignTypedData?: UcwTypedDataChallenge
  /** UCW executors for the post-call action card (swap/send), so payer parity is not lost there. */
  ucwHandlers?: CopilotUcwHandlers
  onNavigate?: (tab: string, options?: import('../../types/marketplace').TabNavigationOptions) => void
}

export default function MarketplaceTab({
  walletAddress,
  walletConnected: _walletConnected,
  provider,
  authSource,
  ucwSignTypedData,
  ucwHandlers,
  onNavigate,
}: MarketplaceTabProps) {
  const { isMainnet, setMode } = useNetworkMode()

  const {
    services,
    filteredServices,
    selectedCategory,
    setSelectedCategory,
    searchQuery,
    setSearchQuery,
    filterCommunity,
    setFilterCommunity,
    activeService,
    isPlaygroundOpen,
    isExecuting,
    executionResult,
    sessionBudget,
    openPlayground,
    closePlayground,
    runService,
    handleResetBudget,
    isProviderHubOpen,
    setIsProviderHubOpen,
    isRegisterModalOpen,
    setIsRegisterModalOpen,
    registerService,
  } = useMarketplaceServices(walletAddress, provider, authSource, ucwSignTypedData)

  const [isSessionModalOpen, setIsSessionModalOpen] = useState<boolean>(false)

  // Every financial figure on the card is derived from the shared settlement ledger through one
  // module, so the numbers cannot disagree about their source or about what an outage means.
  // `unavailable` renders as a dash: a counter outage must not look like "zero calls" or "zero
  // savings" to a visitor.
  const { snapshot: platformStats } = usePlatformStats()

  // The displayed fee must be the fee the settlement path actually deducts. It is read from the
  // official manifests (all 0 today) instead of a hardcoded marketing percentage.
  const protocolFeeBps = useMemo(
    () => Math.max(0, ...OFFICIAL_MANIFESTS.map((manifest) => manifest.pricing.protocolFeeBps ?? 0)),
    []
  )

  const heroStats = useMemo(
    () => deriveMarketplaceHeroStats(platformStats, protocolFeeBps),
    [platformStats, protocolFeeBps]
  )

  const paidCallsValue = useMemo(
    () => (heroStats.paidCalls === null ? null : heroStats.paidCalls.toLocaleString()),
    [heroStats.paidCalls]
  )

  // Savings are the ledger's own totals compared against the Web2 baseline, so this is a
  // protocol-wide figure rather than the visitor's own spending history.
  const userSavingsValue = useMemo(
    () =>
      heroStats.userSavingsUsd === null
        ? null
        : heroStats.userSavingsUsd.toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }),
    [heroStats.userSavingsUsd]
  )

  // A per-call fee at these prices is a few hundredths of a cent, so six decimals keep the figure
  // from reading as a structural zero.
  const protocolFeeValue = useMemo(
    () =>
      heroStats.protocolFeeUsdc === null
        ? null
        : `${heroStats.protocolFeeUsdc.toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 6,
        })} USDC`,
    [heroStats.protocolFeeUsdc]
  )

  // The autonomous authority is the Session Key, scoped specifically to 'marketplace'
  const [sessionConfig, setSessionConfig] = useState<SessionKeyConfig>(() =>
    getSessionKeyConfig(walletAddress, 'marketplace')
  )
  useEffect(() => {
    const syncSessionConfig = (e?: any) => {
      if (e?.detail && e.detail.scope && e.detail.scope !== 'marketplace') return
      setSessionConfig(getSessionKeyConfig(walletAddress, 'marketplace'))
    }
    syncSessionConfig()
    window.addEventListener(MARKETPLACE_SESSION_UPDATED_EVENT, syncSessionConfig)
    window.addEventListener(SESSION_KEY_UPDATED_EVENT, syncSessionConfig)
    return () => {
      window.removeEventListener(MARKETPLACE_SESSION_UPDATED_EVENT, syncSessionConfig)
      window.removeEventListener(SESSION_KEY_UPDATED_EVENT, syncSessionConfig)
    }
  }, [walletAddress])

  const sessionIsActive = sessionConfig.isActive && Date.now() <= sessionConfig.expiresAt

  const sessionTimeRemaining = useMemo(() => {
    if (!sessionIsActive || !sessionConfig.expiresAt) return null
    const diff = sessionConfig.expiresAt - Date.now()
    if (diff <= 0) return 'Expired'
    const hours = Math.floor(diff / (1000 * 60 * 60))
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60))
    if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h left`
    if (hours > 0) return `${hours}h ${minutes}m left`
    return `${minutes}m left`
  }, [sessionIsActive, sessionConfig.expiresAt])

  const {
    telemetryMap,
    isProbing,
    getServiceTelemetry,
  } = useServiceTelemetry(services)

  // One server-measured reading, shared by every visitor. A per-browser probe average would let two
  // people read different numbers off the same protocol card, so an unreadable probe renders a dash
  // instead of falling back to this browser's own measurement.
  const { snapshot: sharedLatency } = useSharedLatency()
  const latencyValue = useMemo(() => {
    if (!sharedLatency || sharedLatency.source === 'unavailable' || sharedLatency.avgLatencyMs === null) {
      return null
    }
    return `${sharedLatency.avgLatencyMs} ms`
  }, [sharedLatency])

  // Sorting and Displayed Services State
  const [sortBy, setSortBy] = useState<SortByOption>('default')
  const [isSortOpen, setIsSortOpen] = useState(false)
  const sortDropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (sortDropdownRef.current && !sortDropdownRef.current.contains(event.target as Node)) {
        setIsSortOpen(false)
      }
    }
    if (isSortOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isSortOpen])

  const currentSortConfig = useMemo(
    () => SORT_OPTIONS.find((s) => s.value === sortBy) || SORT_OPTIONS[0],
    [sortBy]
  )
  const ActiveSortIcon = currentSortConfig.icon

  const communityCount = useMemo(() => services.filter((s) => s.listing.kind === 'community').length, [services])

  // Show only categories that actually contain at least one listed service, preventing empty tabs.
  const activeCategories = useMemo(() => {
    const present = new Set(services.map((s) => s.category))
    return SERVICE_CATEGORIES.filter((cat) => present.has(cat.id))
  }, [services])

  const displayedServices = useMemo(() => {
    const list = filteredServices.map((svc) => enrichManifestWithLiveStats(svc, platformStats))
    if (sortBy === 'price_asc') {
      list.sort((a, b) => a.pricing.priceUsdc - b.pricing.priceUsdc)
    } else if (sortBy === 'price_desc') {
      list.sort((a, b) => b.pricing.priceUsdc - a.pricing.priceUsdc)
    } else if (sortBy === 'latency_asc') {
      const resolveMeasuredLatency = (svc: x402Service): number => {
        const probe = telemetryMap[svc.id]
        if (probe && (probe.hasMeasuredLatency || probe.sampleCount > 0)) return probe.latencyMs
        return svc.sla?.p95LatencyMs ?? Number.POSITIVE_INFINITY
      }
      list.sort((a, b) => resolveMeasuredLatency(a) - resolveMeasuredLatency(b))
    } else if (sortBy === 'name_asc') {
      list.sort((a, b) => a.name.localeCompare(b.name))
    }
    return list
  }, [filteredServices, sortBy, telemetryMap, platformStats])

  const isFiltered = searchQuery !== '' || filterCommunity !== 'all' || sortBy !== 'default'

  // Envelope figures for remaining / total cap display.
  const effectiveMaxSpend = sessionIsActive ? sessionConfig.maxSpendUsdc || 0 : 0
  const effectiveSpent = sessionIsActive ? sessionConfig.spentUsdc || 0 : 0
  const remainingUsdc = Math.max(0, effectiveMaxSpend - effectiveSpent)

  // Close testnet-only provider/registration modals when switching to Mainnet
  useEffect(() => {
    if (isMainnet) {
      setIsProviderHubOpen(false)
      setIsRegisterModalOpen(false)
    }
  }, [isMainnet, setIsProviderHubOpen, setIsRegisterModalOpen])

  /** Opens a service playground starting from the service's own defaults. */
  const openService = (service: x402Service) => {
    soundService.play('pop')
    openPlayground(service)
  }

  /** Blocks x402 paid execution (eip155:5042002) while the app is in Mainnet mode. */
  const handleRunService = async (service: x402Service, params: Record<string, any>) => {
    if (isMainnet) {
      return {
        success: false,
        serviceId: service.id,
        error: 'x402 paid execution settles on Arc Testnet (eip155:5042002). Switch to Testnet in the header to run paid AI Services.',
      }
    }
    return runService(service, params)
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {isMainnet && (
        <div
          className="rounded-2xl px-4 py-3.5 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border"
          style={{
            backgroundColor: 'var(--v2-testnet-soft)',
            borderColor: 'rgba(163, 81, 10, 0.28)',
          }}
        >
          <div className="space-y-1 min-w-0">
            <div
              className="text-[11px] font-semibold uppercase tracking-[0.1em] flex items-center gap-2"
              style={{ fontFamily: 'var(--v2-font-mono)', color: 'var(--v2-testnet)' }}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--v2-testnet)] shrink-0" aria-hidden="true" />
              <span>X402 NANOPAYMENTS · ARC TESTNET ONLY</span>
            </div>
            <p className="text-xs sm:text-[13px] text-[var(--v2-ink-muted)] leading-relaxed" style={{ fontFamily: 'var(--v2-font-sans)' }}>
              x402 Gateway Nanopayments settlement (<code className="text-[var(--v2-ink)] bg-white/75 border border-[rgba(163,81,10,0.2)] rounded px-1 py-0.5 text-[11px]" style={{ fontFamily: 'var(--v2-font-mono)' }}>eip155:5042002</code>) and provider listings currently run on Arc Testnet. In Mainnet mode this catalog is read-only to prevent cross-network signatures.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              soundService.play('pop')
              setMode('testnet')
            }}
            className="v2-focus-ring shrink-0 px-4 py-2 rounded-full text-xs font-semibold tracking-wide text-white bg-[var(--v2-testnet)] hover:brightness-110 transition-[transform,filter] duration-150 active:scale-[0.98] cursor-pointer"
            style={{ fontFamily: 'var(--v2-font-sans)' }}
          >
            Switch to Testnet
          </button>
        </div>
      )}

      {/* ── HERO BANNER & STATS (USDC Liquid Meridian Operate-mode glass) ── */}
      <div
        className="meridian-glass rounded-2xl p-5 sm:p-7 relative z-30 hover:z-40 focus-within:z-40"
        style={{ overflow: 'visible' }}
      >
        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-x-8 gap-y-6 items-center">
          {/* Left Wing: Narrative & Protocol Entry Points */}
          <div className="space-y-4 flex flex-col justify-center lg:col-span-6">
            <h1
              className="text-2xl sm:text-3xl lg:text-[2.5rem] font-semibold text-[var(--v2-ink)] tracking-[-0.03em] leading-[1.08] text-balance"
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              Autonomous intelligence <br />
              <span className="bg-gradient-to-r from-[#0B53BF] to-[#2775CA] bg-clip-text text-transparent">
                Pay-per-call micropayments
              </span>
            </h1>

            <p
              className="text-sm sm:text-[15px] leading-relaxed max-w-[48ch] text-[var(--v2-ink-muted)] text-pretty"
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              Zero monthly subscriptions, zero API key management. Direct on-chain autonomous execution settling on Arc via Circle Gateway x402 with sub-second finality.
            </p>
            <p
              className="text-[11px] leading-relaxed max-w-xl text-[var(--v2-ink-muted)]"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              Payer scope: external EOA or Circle Wallet (UCW EOA). Passkey wallets cannot authorize a Gateway nanopayment yet.
            </p>

            {/* Quick Action Buttons */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                disabled={isMainnet}
                title={isMainnet ? 'Switch to Testnet to access x402 Provider Hub' : undefined}
                onClick={() => {
                  if (isMainnet) return
                  soundService.play('pop')
                  setIsProviderHubOpen(true)
                }}
                className={`v2-focus-ring py-2.5 px-5 rounded-full font-semibold text-xs sm:text-[13px] transition-[transform,background-color,box-shadow,opacity] duration-150 flex items-center justify-center gap-2 select-none ${
                  isMainnet
                    ? 'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)] border border-[var(--v2-border)] opacity-60 cursor-not-allowed'
                    : 'meridian-cta-btn bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white shadow-[0_12px_28px_-10px_rgba(11,83,191,0.5)] active:scale-[0.97] cursor-pointer'
                }`}
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                <PiggyBank className="w-3.5 h-3.5" />
                <span>Provider Hub &amp; Earnings</span>
              </button>

              <button
                type="button"
                disabled={isMainnet}
                title={isMainnet ? 'Switch to Testnet to register an x402 AI Service' : undefined}
                onClick={() => {
                  if (isMainnet) return
                  soundService.play('pop')
                  setIsRegisterModalOpen(true)
                }}
                className={`v2-focus-ring py-2.5 px-5 rounded-full font-semibold text-xs sm:text-[13px] transition-[transform,background-color,border-color,opacity] duration-150 flex items-center justify-center gap-2 select-none ${
                  isMainnet
                    ? 'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)] border border-[var(--v2-border)] opacity-60 cursor-not-allowed'
                    : 'meridian-glass meridian-glass-btn text-[var(--v2-ink)] active:scale-[0.97] cursor-pointer'
                }`}
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                <Plus className="w-3.5 h-3.5 text-[var(--v2-accent)]" />
                <span>List Your AI Service</span>
              </button>
            </div>
          </div>

          {/* Right Wing: Session Envelope & Live Ecosystem Stats */}
          <div className="space-y-3 lg:col-span-6 flex flex-col justify-center">
            {/* Compact Session Envelope */}
            <div className="meridian-glass-quiet rounded-2xl p-3.5 transition-[border-color,background-color] duration-200">
              <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
                <div className={`flex min-w-0 ${sessionIsActive ? 'flex-col' : 'items-center my-auto'}`}>
                  <span
                    className="text-[11px] font-semibold text-[var(--v2-ink-muted)]"
                    style={{ fontFamily: 'var(--v2-font-sans)' }}
                  >
                    Session envelope
                  </span>
                  {sessionIsActive && (
                    <div className="flex items-baseline gap-1.5 mt-0.5">
                      <span
                        className="text-base sm:text-lg font-semibold v2-tabular text-[var(--v2-ink)]"
                        style={{ fontFamily: 'var(--v2-font-sans)' }}
                      >
                        {remainingUsdc.toFixed(2)}
                      </span>
                      <span
                        className="text-xs text-[var(--v2-ink-muted)] v2-tabular"
                        style={{ fontFamily: 'var(--v2-font-mono)' }}
                      >
                        / {effectiveMaxSpend.toFixed(2)} USDC
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
                  <div
                    className="flex items-center gap-1.5 text-[11px] text-[var(--v2-ink-muted)] bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] px-2.5 py-1 rounded-lg v2-tabular"
                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                  >
                    <Clock className="w-3.5 h-3.5 text-[var(--v2-accent)]" />
                    <span>{sessionIsActive && sessionTimeRemaining ? sessionTimeRemaining : '—'}</span>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border ${
                      sessionIsActive
                        ? 'border-[rgba(12,138,97,0.24)] bg-[var(--v2-mainnet-soft)] text-[var(--v2-mainnet-text)]'
                        : 'border-[var(--v2-border)] bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)]'
                    }`}
                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                  >
                    <span className="relative flex h-1.5 w-1.5">
                      {sessionIsActive && (
                        <span className="meridian-live-ping absolute inline-flex h-full w-full rounded-full bg-[var(--v2-mainnet)]" />
                      )}
                      <span
                        className={`relative inline-flex rounded-full h-1.5 w-1.5 ${
                          sessionIsActive ? 'bg-[var(--v2-mainnet)]' : 'bg-[var(--v2-rail-dot)]'
                        }`}
                      />
                    </span>
                    {sessionIsActive ? 'Active' : 'Inactive'}
                  </span>

                  <button
                    type="button"
                    onClick={() => {
                      soundService.play('pop')
                      setIsSessionModalOpen(true)
                    }}
                    className="v2-focus-ring p-1.5 sm:p-2 rounded-lg bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] transition-[background-color,border-color,color] duration-150 cursor-pointer flex items-center justify-center shrink-0"
                    aria-label="Open session envelope settings"
                  >
                    <Settings className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Live Ecosystem Stats Grid (2x2) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="meridian-glass-quiet relative hover:z-30 focus-within:z-30 p-3.5 rounded-2xl transition-[border-color] duration-200 hover:border-[var(--v2-border-strong)]">
                <div className="text-xs font-medium text-[var(--v2-ink-muted)] flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-[var(--v2-accent-mid)]" />
                    <span>Paid calls</span>
                  </span>
                  <InfoTooltip
                    surface="light"
                    position="top"
                    align="end"
                    maxWidth={320}
                    iconClassName="w-3.5 h-3.5 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] cursor-help transition-colors"
                    content={
                      <HeroStatTooltipContent
                        summary="Total x402 service calls whose payment was accepted by Circle Gateway and whose output passed validation. Voided or failed calls are never counted. Values come from the shared server ledger and refresh every 30 seconds."
                      />
                    }
                  />
                </div>
                <div
                  className="text-xl font-semibold text-[var(--v2-ink)] mt-1.5 v2-tabular tracking-tight"
                  style={{ fontFamily: 'var(--v2-font-sans)' }}
                  aria-label={paidCallsValue ? `Paid calls: ${paidCallsValue}` : 'Paid calls: unavailable'}
                >
                  {paidCallsValue ?? '—'}
                </div>
              </div>

              <div className="meridian-glass-quiet relative hover:z-30 focus-within:z-30 p-3.5 rounded-2xl transition-[border-color] duration-200 hover:border-[rgba(12,138,97,0.3)]">
                <div className="text-xs font-medium text-[var(--v2-ink-muted)] flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[var(--v2-mainnet)]" />
                    <span>Avg latency</span>
                    <span className="ub-live-badge px-1 py-0.5" aria-hidden="true">
                      <svg className="ub-ecg-svg" viewBox="0 0 35 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M0 8h10l3-5 4 13 4-15 3 10 3-3h10" className="ub-ecg-path-bg" />
                        <path d="M0 8h10l3-5 4 13 4-15 3 10 3-3h10" className="ub-ecg-path-pulse" />
                      </svg>
                    </span>
                  </span>
                  <InfoTooltip
                    surface="light"
                    position="top"
                    align="end"
                    maxWidth={320}
                    iconClassName="w-3.5 h-3.5 text-[var(--v2-ink-muted)] hover:text-[var(--v2-mainnet-text)] cursor-help transition-colors"
                    content={
                      <HeroStatTooltipContent
                        summary="Average round-trip response time of 3 sequential eth_blockNumber pings to Arc Testnet RPC nodes. Measured server-side so every visitor sees the same reading. Re-measured every 60 seconds and refreshed every 30 seconds."
                      />
                    }
                  />
                </div>
                <div className="flex items-center justify-between mt-1.5">
                  <span
                    className="text-xl font-semibold v2-tabular tracking-tight text-[var(--v2-mainnet-text)]"
                    style={{ fontFamily: 'var(--v2-font-sans)' }}
                    aria-label={latencyValue ? `Average latency: ${latencyValue}` : 'Average latency: unavailable'}
                  >
                    {latencyValue ?? '—'}
                  </span>
                </div>
              </div>

              <div className="meridian-glass-quiet relative hover:z-30 focus-within:z-30 p-3.5 rounded-2xl transition-[border-color] duration-200 hover:border-[rgba(163,81,10,0.28)]">
                <div className="text-xs font-medium text-[var(--v2-ink-muted)] flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <PiggyBank className="w-3.5 h-3.5 text-[var(--v2-testnet)]" />
                    <span>User savings</span>
                  </span>
                  <InfoTooltip
                    surface="light"
                    position="top"
                    align="end"
                    maxWidth={320}
                    iconClassName="w-3.5 h-3.5 text-[var(--v2-ink-muted)] hover:text-[var(--v2-testnet)] cursor-help transition-colors"
                    content={
                      <HeroStatTooltipContent
                        summary={`Estimated protocol-wide savings across all accepted calls compared to a fixed $${WEB2_CALL_BASELINE_USD.toFixed(2)} per-call Web2 API baseline. Derived from the shared settlement ledger as accepted calls × $${WEB2_CALL_BASELINE_USD.toFixed(2)} minus total USDC paid. Refreshes every 30 seconds.`}
                      />
                    }
                  />
                </div>
                <div
                  className="text-xl font-semibold mt-1.5 v2-tabular tracking-tight text-[var(--v2-testnet)]"
                  style={{ fontFamily: 'var(--v2-font-sans)' }}
                  aria-label={userSavingsValue ? `User savings: $${userSavingsValue}` : 'User savings: unavailable'}
                >
                  {userSavingsValue ? `$${userSavingsValue}` : '—'}
                </div>
              </div>

              <div className="meridian-glass-quiet relative hover:z-30 focus-within:z-30 p-3.5 rounded-2xl transition-[border-color] duration-200 hover:border-[var(--v2-border-strong)]">
                <div className="text-xs font-medium text-[var(--v2-ink-muted)] flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[var(--v2-accent)]" />
                    <span>Protocol fee ({protocolFeeBps / 100}%)</span>
                  </span>
                  <InfoTooltip
                    surface="light"
                    position="top"
                    align="end"
                    maxWidth={320}
                    iconClassName="w-3.5 h-3.5 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] cursor-help transition-colors"
                    content={
                      <HeroStatTooltipContent
                        summary={`Cumulative protocol fee earned across settled x402 calls, calculated as ${protocolFeeBps / 100}% of gross USDC volume. Held in the protocol treasury until service providers withdraw net earnings. Refreshes every 30 seconds from the shared ledger.`}
                      />
                    }
                  />
                </div>
                <div
                  className="text-xl font-semibold mt-1.5 v2-tabular tracking-tight text-[var(--v2-accent-hover)]"
                  style={{ fontFamily: 'var(--v2-font-sans)' }}
                  aria-label={protocolFeeValue ? `Protocol fee: ${protocolFeeValue}` : 'Protocol fee: unavailable'}
                >
                  {protocolFeeValue ?? '—'}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── UNIFIED FILTER & SEARCH COMMAND BAR ── */}
      <div className={`meridian-glass rounded-2xl p-2.5 sm:p-3 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 relative ${isSortOpen ? 'z-30' : 'z-20'}`}>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 min-w-0">
          {/* Quick Search Input */}
          <div className="relative w-full sm:w-72 md:w-80 lg:w-72 xl:w-80 flex-shrink-0">
            <Search className="w-4 h-4 text-[var(--v2-ink-subtle)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search AI services by name or tag..."
              className="v2-focus-ring w-full h-9 pl-9 pr-9 rounded-xl border border-[var(--v2-control-border)] bg-[var(--v2-surface-solid)] text-base sm:text-[13px] text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 transition-[border-color,box-shadow] duration-150 font-medium"
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  soundService.play('pop')
                  setSearchQuery('')
                }}
                className="v2-focus-ring absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-[var(--v2-ink-subtle)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Source Segmented Control (All / Community) */}
          <div
            className="flex items-center gap-1 p-1 h-9 rounded-xl border border-[var(--v2-border)] bg-[var(--v2-surface-subtle)] text-xs flex-shrink-0 overflow-x-auto"
          >
            <button
              type="button"
              onClick={() => {
                soundService.play('pop')
                setFilterCommunity('all')
              }}
              className={`v2-focus-ring flex items-center gap-1.5 px-3 h-full rounded-lg transition-[background-color,color,box-shadow] duration-150 font-medium text-xs cursor-pointer ${
                filterCommunity === 'all'
                  ? 'bg-[var(--v2-accent)] text-white shadow-[0_4px_12px_-4px_rgba(11,83,191,0.45)] font-semibold'
                  : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-surface-solid)]/80'
              }`}
            >
              <Globe className={`w-3.5 h-3.5 ${filterCommunity === 'all' ? 'text-white/90' : 'text-[var(--v2-accent-mid)]'}`} />
              <span>All</span>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded-full v2-tabular leading-none ${
                  filterCommunity === 'all'
                    ? 'bg-white/20 text-white'
                    : 'bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)]'
                }`}
                style={{ fontFamily: 'var(--v2-font-mono)' }}
              >
                {services.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundService.play('pop')
                setFilterCommunity('community')
              }}
              className={`v2-focus-ring flex items-center gap-1.5 px-3 h-full rounded-lg transition-[background-color,color,box-shadow] duration-150 font-medium text-xs cursor-pointer ${
                filterCommunity === 'community'
                  ? 'bg-[var(--v2-accent)] text-white shadow-[0_4px_12px_-4px_rgba(11,83,191,0.45)] font-semibold'
                  : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-surface-solid)]/80'
              }`}
            >
              <Users className={`w-3.5 h-3.5 ${filterCommunity === 'community' ? 'text-white/90' : 'text-[var(--v2-accent-mid)]'}`} />
              <span>Community</span>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded-full v2-tabular leading-none ${
                  filterCommunity === 'community'
                    ? 'bg-white/20 text-white'
                    : 'bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)]'
                }`}
                style={{ fontFamily: 'var(--v2-font-mono)' }}
              >
                {communityCount}
              </span>
            </button>
          </div>
        </div>

        {/* Right Group: Sort Select + Live Sync Status */}
        <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap justify-end flex-shrink-0">
          <div className={`relative ${isSortOpen ? 'z-50' : 'z-10'}`} ref={sortDropdownRef}>
            <button
              type="button"
              onClick={() => {
                soundService.play('pop')
                setIsSortOpen((prev) => !prev)
              }}
              aria-haspopup="listbox"
              aria-expanded={isSortOpen}
              className={`v2-focus-ring h-9 px-3 rounded-xl border flex items-center gap-2 text-xs transition-[background-color,border-color,color,box-shadow] duration-150 cursor-pointer select-none ${
                sortBy !== 'default'
                  ? 'border-[var(--v2-accent)]/45 bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] font-semibold'
                  : 'border-[var(--v2-control-border)] bg-[var(--v2-surface-solid)] text-[var(--v2-ink)] hover:border-[var(--v2-ink-muted)]'
              }`}
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              <ActiveSortIcon
                className={`w-3.5 h-3.5 ${sortBy !== 'default' ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-subtle)]'}`}
              />
              <span className="font-medium whitespace-nowrap">{currentSortConfig.label}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[var(--v2-ink-muted)] transition-transform duration-200 ${
                  isSortOpen ? 'rotate-180 text-[var(--v2-accent)]' : ''
                }`}
              />
            </button>

            {isSortOpen && (
              <div
                role="listbox"
                className="absolute right-0 lg:left-1/2 lg:-translate-x-1/2 lg:right-auto top-full mt-1.5 z-50 w-64 sm:w-72 max-w-[calc(100vw-2rem)] rounded-xl p-1.5 bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-lg animate-fade-in"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                <div className="px-3 py-1.5 text-[11px] text-[var(--v2-ink-muted)] font-semibold border-b border-[var(--v2-border)] mb-1">
                  Sort catalog
                </div>
                <div className="space-y-0.5">
                  {SORT_OPTIONS.map((opt) => {
                    const isSelected = sortBy === opt.value
                    const IconComp = opt.icon
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => {
                          soundService.play('pop')
                          setSortBy(opt.value)
                          setIsSortOpen(false)
                        }}
                        className={`v2-focus-ring w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-[background-color,color,border-color] duration-150 cursor-pointer select-none text-left ${
                          isSelected
                            ? 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] border border-[var(--v2-border)] font-semibold'
                            : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] border border-transparent'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <IconComp
                            className={`w-3.5 h-3.5 flex-shrink-0 ${
                              isSelected ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-subtle)]'
                            }`}
                          />
                          <span className="truncate">{opt.label}</span>
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                          {opt.badge && (
                            <span
                              className="text-[10px] px-1.5 py-0.5 rounded font-medium border"
                              style={{
                                fontFamily: 'var(--v2-font-mono)',
                                backgroundColor: STATUS_TONES.info.pillBg,
                                color: STATUS_TONES.info.accent,
                                borderColor: STATUS_TONES.info.pillBorder,
                              }}
                            >
                              {opt.badge}
                            </span>
                          )}
                          {isSelected && <Check className="w-3.5 h-3.5 text-[var(--v2-accent)]" />}
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Live Network Auto-Sync Status Indicator */}
          <div
            className="ub-live-badge h-9 px-3 gap-2"
            style={
              isProbing
                ? {
                    color: STATUS_TONES.pending.fg,
                    backgroundColor: STATUS_TONES.pending.bg,
                    borderColor: STATUS_TONES.pending.border,
                  }
                : undefined
            }
          >
            <span className="relative flex h-2 w-2">
              <span
                className="meridian-live-ping absolute inline-flex h-full w-full rounded-full"
                style={{
                  backgroundColor: isProbing ? 'var(--v2-accent)' : 'var(--v2-mainnet)',
                }}
              />
              <span
                className="relative inline-flex rounded-full h-2 w-2"
                style={{
                  backgroundColor: isProbing ? 'var(--v2-accent)' : 'var(--v2-mainnet)',
                }}
              />
            </span>
            <span
              className="text-[10px] font-semibold tracking-wider"
              style={{
                fontFamily: 'var(--v2-font-mono)',
                color: isProbing ? 'var(--v2-accent-hover)' : 'var(--v2-mainnet-text)',
              }}
            >
              {isProbing ? 'PROBING...' : 'LIVE'}
            </span>
          </div>
        </div>
      </div>

      {/* ── ACTIVE CATEGORY FILTER PILLS ── */}
      {activeCategories.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar" role="tablist" aria-label="Filter AI services by category">
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategory === 'All'}
            onClick={() => {
              soundService.play('pop')
              setSelectedCategory('All')
            }}
            className={`v2-focus-ring px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-[background-color,border-color,color] duration-150 cursor-pointer border v2-tabular ${
              selectedCategory === 'All'
                ? 'text-[var(--v2-accent-hover)] border-[rgba(11,83,191,0.3)] bg-[var(--v2-accent-soft)] font-semibold'
                : 'text-[var(--v2-ink-muted)] border-[var(--v2-border)] bg-[var(--v2-surface-solid)]/80 hover:text-[var(--v2-ink)] hover:border-[var(--v2-border-strong)]'
            }`}
            style={{ fontFamily: 'var(--v2-font-sans)' }}
          >
            All ({services.length})
          </button>
          {activeCategories.map((cat) => {
            const count = services.filter((s) => s.category === cat.id).length
            const isActive = selectedCategory === cat.id
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => {
                  soundService.play('pop')
                  setSelectedCategory(cat.id)
                }}
                className={`v2-focus-ring px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-[background-color,border-color,color] duration-150 cursor-pointer border v2-tabular ${
                  isActive
                    ? 'text-[var(--v2-accent-hover)] border-[rgba(11,83,191,0.3)] bg-[var(--v2-accent-soft)] font-semibold'
                    : 'text-[var(--v2-ink-muted)] border-[var(--v2-border)] bg-[var(--v2-surface-solid)]/80 hover:text-[var(--v2-ink)] hover:border-[var(--v2-border-strong)]'
                }`}
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                {cat.label} ({count})
              </button>
            )
          })}
        </div>
      )}

      {/* ── SERVICE CARDS GRID (USDC Liquid Meridian interactive glass tiles) ── */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 relative z-0">
        {displayedServices.map((service) => {
          const telemetry = getServiceTelemetry(service)
          const reliability = deriveServiceReliability(
            platformStats,
            service.id,
            service.provider.address
          )
          const pingMeasured = Boolean(telemetry.hasMeasuredLatency || telemetry.sampleCount > 0)
          const tokenSymbols = getServiceTokenSymbols(service)
          const healthTone =
            telemetry.status === 'offline'
              ? STATUS_TONES.error
              : telemetry.status === 'degraded'
                ? STATUS_TONES.cancelled
                : STATUS_TONES.success
          const successColor =
            reliability.successRatePct === null
              ? 'var(--v2-ink-muted)'
              : reliability.successRatePct >= 95
                ? 'var(--v2-mainnet-text)'
                : reliability.successRatePct >= 80
                  ? STATUS_TONES.cancelled.accent
                  : STATUS_TONES.error.accent
          const liveTelemetryExtras = [
            reliability.p95LatencyMs !== null ? `p95 exec: ${reliability.p95LatencyMs}ms` : null,
            reliability.uptimePct !== null ? `Uptime: ${reliability.uptimePct}%` : null,
            reliability.reputationScore !== null ? `Provider score: ${reliability.reputationScore}/100` : null,
          ].filter(Boolean)
          const extrasSuffix = liveTelemetryExtras.length > 0 ? ` · ${liveTelemetryExtras.join(' · ')}` : ''
          const reliabilityTooltip =
            reliability.totalCalls === null
              ? 'Shared server execution stats are currently unavailable.'
              : reliability.totalCalls === 0
                ? `No completed server executions yet.${extrasSuffix}`
                : `Live server executions across all users: ${reliability.acceptedCalls} succeeded, ${reliability.failedCalls} failed (${reliability.totalCalls} total)${extrasSuffix}.`

          return (
            <div
              key={service.id}
              onClick={() => openService(service)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  openService(service)
                }
              }}
              className="meridian-tile v2-focus-ring rounded-2xl group cursor-pointer text-left h-full"
            >
              <div className="meridian-tile-surface meridian-glass rounded-2xl p-5 sm:p-6 flex flex-col justify-between h-full">
                <div className="space-y-4">
                  {/* Top Meta Bar: Category Pill + USDC Price Capsule */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                      <span
                        className="text-[10px] font-semibold uppercase px-2.5 py-1 rounded-full border truncate tracking-[0.06em]"
                        style={{
                          fontFamily: 'var(--v2-font-mono)',
                          color: STATUS_TONES.info.accent,
                          backgroundColor: STATUS_TONES.info.pillBg,
                          borderColor: STATUS_TONES.info.pillBorder,
                        }}
                      >
                        {getCategoryLabel(service.category)}
                      </span>
                      {service.listing.kind === 'community' && (
                        <StatusBadge tone="pending" label="Community" size="xs" showIcon={false} />
                      )}
                    </div>

                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] shrink-0">
                      <img
                        src={UsdcIcon}
                        alt="USDC"
                        className="w-4 h-4 rounded-full flex-shrink-0 object-contain"
                      />
                      <div className="flex items-baseline gap-1">
                        <span
                          className="font-semibold text-[var(--v2-ink)] tracking-tight v2-tabular text-sm"
                          style={{ fontFamily: 'var(--v2-font-sans)' }}
                        >
                          {service.pricing.priceUsdc}
                        </span>
                        <span
                          className="text-[10px] font-semibold text-[var(--v2-accent-hover)] uppercase"
                          style={{ fontFamily: 'var(--v2-font-mono)' }}
                        >
                          USDC
                        </span>
                        <span className="text-[10px] text-[var(--v2-ink-subtle)]">/call</span>
                      </div>
                    </div>
                  </div>

                  {/* Title & Narrative */}
                  <div className="space-y-1.5">
                    <h3
                      className="text-lg font-semibold text-[var(--v2-ink)] tracking-[-0.02em] leading-snug group-hover:text-[var(--v2-accent)] transition-colors duration-150"
                      style={{ fontFamily: 'var(--v2-font-sans)' }}
                    >
                      {service.name}
                    </h3>
                    <p
                      className="text-xs sm:text-[13px] line-clamp-2 leading-relaxed text-[var(--v2-ink-muted)]"
                      style={{ fontFamily: 'var(--v2-font-sans)' }}
                    >
                      {service.description}
                    </p>
                  </div>

                  {/* Supported Coins Icon Strip */}
                  {tokenSymbols.length > 0 && (
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]/75">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <TokenPairIcons symbols={tokenSymbols} size={16} />
                        <span
                          className="text-[11px] font-medium text-[var(--v2-ink-muted)] truncate"
                          style={{ fontFamily: 'var(--v2-font-mono)' }}
                        >
                          {tokenSymbols.join(' · ')}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Tags */}
                  <div className="flex flex-wrap gap-1.5">
                    {service.tags.map((tag) => (
                      <span
                        key={tag}
                        className="px-2 py-0.5 rounded-md text-[10px] font-medium border border-[var(--v2-border)] bg-[var(--v2-surface-solid)]/80 text-[var(--v2-ink-muted)]"
                        style={{ fontFamily: 'var(--v2-font-mono)' }}
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Card Footer: Metrics & Launch Action */}
                <div className="mt-5 space-y-3 pt-3.5 border-t border-[var(--v2-border)]">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 text-[var(--v2-ink-muted)]">
                      <span className="relative flex h-2 w-2">
                        <span
                          className="meridian-live-ping absolute inline-flex h-full w-full rounded-full"
                          style={{ backgroundColor: healthTone.dot }}
                        />
                        <span
                          className="relative inline-flex rounded-full h-2 w-2"
                          style={{ backgroundColor: healthTone.dot }}
                        />
                      </span>
                      <span style={{ fontFamily: 'var(--v2-font-mono)' }}>
                        Ping:{' '}
                        <strong className="text-[var(--v2-ink)] font-semibold v2-tabular">
                          {pingMeasured ? `${telemetry.latencyMs}ms` : '—'}
                        </strong>
                      </span>
                    </div>

                    <Tooltip surface="light" content={reliabilityTooltip} position="top" align="end" maxWidth={260}>
                      <div className="flex items-center gap-1.5 text-[var(--v2-ink-muted)] cursor-help">
                        <TrendingUp
                          className="w-3.5 h-3.5"
                          style={{ color: successColor }}
                        />
                        <span style={{ fontFamily: 'var(--v2-font-mono)' }}>
                          Success:{' '}
                          <strong className="v2-tabular font-semibold" style={{ color: successColor }}>
                            {reliability.successRatePct !== null ? `${reliability.successRatePct}%` : '—'}
                          </strong>
                        </span>
                      </div>
                    </Tooltip>
                  </div>

                  <Tooltip surface="light" content={reliabilityTooltip} position="top" align="center" maxWidth={280}>
                    <div
                      className="flex items-center justify-between gap-2 text-[11px] text-[var(--v2-ink-muted)] v2-tabular cursor-help"
                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                    >
                      <span>
                        p95:{' '}
                        <strong className="text-[var(--v2-ink)] font-medium">
                          {reliability.p95LatencyMs !== null ? `${reliability.p95LatencyMs}ms` : '—'}
                        </strong>
                      </span>
                      <span>
                        Uptime:{' '}
                        <strong className="text-[var(--v2-ink)] font-medium">
                          {reliability.uptimePct !== null ? `${reliability.uptimePct}%` : '—'}
                        </strong>
                      </span>
                      <span>
                        Score:{' '}
                        <strong className="text-[var(--v2-ink)] font-medium">
                          {reliability.reputationScore !== null ? `${reliability.reputationScore}/100` : '—'}
                        </strong>
                      </span>
                    </div>
                  </Tooltip>

                  {telemetry.lastFailure && (
                    <div
                      className="px-2.5 py-1.5 rounded-lg border text-[11px] leading-snug truncate"
                      style={{
                        fontFamily: 'var(--v2-font-mono)',
                        color: STATUS_TONES.error.fg,
                        backgroundColor: STATUS_TONES.error.bg,
                        borderColor: STATUS_TONES.error.border,
                      }}
                      title={telemetry.lastFailure.detail || telemetry.lastFailure.label}
                    >
                      Last call voided: {telemetry.lastFailure.label}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      openService(service)
                    }}
                    className="meridian-cta-btn v2-focus-ring w-full py-2.5 px-4 rounded-full font-semibold text-xs sm:text-[13px] transition-[transform,background-color,box-shadow] duration-150 flex items-center justify-center gap-2 select-none text-white bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] shadow-[0_10px_24px_-10px_rgba(11,83,191,0.48)] active:scale-[0.98] cursor-pointer"
                    style={{ fontFamily: 'var(--v2-font-sans)' }}
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>Launch agent</span>
                  </button>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {displayedServices.length === 0 && (
        <div className="meridian-glass py-16 text-center space-y-2 p-8 rounded-2xl">
          <Search className="w-10 h-10 mx-auto text-[var(--v2-ink-muted)] opacity-45" />
          <p className="text-sm font-semibold text-[var(--v2-ink)]">No x402 AI services match your search or filters.</p>
          <p className="text-xs text-[var(--v2-ink-muted)]">Try adjusting keywords, selecting another category, or resetting all filters.</p>
          <button
            type="button"
            onClick={() => {
              soundService.play('pop')
              setSelectedCategory('All')
              setSearchQuery('')
              setFilterCommunity('all')
              setSortBy('default')
            }}
            className="meridian-cta-btn v2-focus-ring inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-semibold transition-[transform,background-color,box-shadow] duration-150 text-white bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] shadow-[0_12px_28px_-10px_rgba(11,83,191,0.48)] active:scale-[0.97] cursor-pointer mt-5"
            style={{ fontFamily: 'var(--v2-font-sans)' }}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reset all filters</span>
          </button>
        </div>
      )}

      {/* ── PROVIDER HUB MODAL ── */}
      <ProviderHubModal
        isOpen={isProviderHubOpen}
        onClose={() => setIsProviderHubOpen(false)}
        walletAddress={walletAddress}
        provider={provider}
        authSource={authSource}
        ucwSignTypedData={ucwSignTypedData}
        services={services}
        onOpenRegister={() => setIsRegisterModalOpen(true)}
      />

      {/* ── REGISTER SERVICE MODAL ── */}
      <RegisterServiceModal
        isOpen={isRegisterModalOpen}
        onClose={() => setIsRegisterModalOpen(false)}
        walletAddress={walletAddress}
        provider={provider}
        authSource={authSource}
        ucwSignTypedData={ucwSignTypedData}
        onRegisterService={registerService}
      />

      {/* ── INTERACTIVE PLAYGROUND MODAL ── */}
      <ServicePlaygroundModal
        isOpen={isPlaygroundOpen}
        onClose={closePlayground}
        service={activeService}
        isExecuting={isExecuting}
        executionResult={executionResult}
        onExecute={handleRunService}
        sessionBudget={sessionBudget}
        walletAddress={walletAddress}
        authSource={authSource}
        ucwSignerAvailable={Boolean(ucwSignTypedData)}
        ucwHandlers={ucwHandlers}
        onNavigateTab={onNavigate}
      />

      {/* ── SESSION BUDGET & KEY MANAGER MODAL (ADR-004) ── */}
      <SessionBudgetModal
        isOpen={isSessionModalOpen}
        onClose={() => setIsSessionModalOpen(false)}
        walletAddress={walletAddress}
        provider={provider}
        authSource={authSource}
        ucwHandlers={ucwHandlers}
        onBudgetUpdated={(newMax) => {
          handleResetBudget(newMax)
        }}
      />
    </div>
  )
}
