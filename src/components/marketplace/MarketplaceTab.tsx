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
    <p className="text-[11px] leading-relaxed normal-case tracking-normal text-left text-white/90">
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
            background: 'linear-gradient(135deg, rgba(233, 161, 63, 0.1) 0%, rgba(16, 18, 30, 0.92) 60%)',
            borderColor: 'rgba(233, 161, 63, 0.32)',
          }}
        >
          <div className="space-y-1 min-w-0">
            <div
              className="text-[10px] font-bold uppercase tracking-[0.14em] flex items-center gap-2"
              style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--secondary-colors--blockstream-gold, #e9a13f)' }}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[#e9a13f]" />
              <span>X402 NANOPAYMENTS · ARC TESTNET ONLY</span>
            </div>
            <p className="text-xs sm:text-[13px] text-white/80 leading-relaxed" style={{ fontFamily: 'var(--font-app)' }}>
              x402 Gateway Nanopayments settlement (<code className="text-white/95 font-mono text-[11px]">eip155:5042002</code>) and provider listings currently run on Arc Testnet. In Mainnet mode this catalog is read-only to prevent cross-network signatures.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              soundService.play('pop')
              setMode('testnet')
            }}
            className="shrink-0 px-4 py-2 rounded-full text-xs font-semibold tracking-wide text-black transition-all hover:brightness-110 active:scale-[0.98] cursor-pointer"
            style={{
              fontFamily: 'var(--font-app)',
              background: 'var(--secondary-colors--blockstream-gold, #e9a13f)',
            }}
          >
            Switch to Testnet
          </button>
        </div>
      )}

      {/* ── HERO BANNER & STATS (DESIGN.md: .ub-hero-card) ── */}
      <div
        className="ub-hero-card z-30 hover:z-40 focus-within:z-40"
        style={{ overflow: 'visible' }}
      >
        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-x-6 gap-y-6 items-center">
          {/* Left Wing: Narrative & Protocol Entry Points */}
          <div className="space-y-4 flex flex-col justify-center lg:col-span-6">
            {/* Headline in Outfit */}
            <h1
              className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-white tracking-tight leading-snug"
              style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
            >
              Autonomous Intelligence <br />
              <span className="text-gradient">Pay-Per-Call Micropayments</span>
            </h1>

            {/* Narrative Subtitle in Inter */}
            <p
              className="text-xs sm:text-sm leading-relaxed max-w-xl"
              style={{ color: 'var(--fp-3, rgba(255, 255, 255, 0.65))', fontFamily: 'var(--font-app)' }}
            >
              Zero monthly subscriptions, zero API key management. Direct on-chain autonomous execution settling on Arc Testnet via Circle Gateway x402 with sub-second finality.
            </p>
            <p
              className="text-[10px] sm:text-[11px] leading-relaxed max-w-xl"
              style={{ color: 'var(--fp-4, rgba(255, 255, 255, 0.45))', fontFamily: 'var(--fonts--space-mono)' }}
            >
              Payer scope: external EOA or Circle Wallet (UCW EOA). Passkey wallets cannot authorize a Gateway nanopayment yet.
            </p>

            {/* Quick Action Buttons */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                disabled={isMainnet}
                title={isMainnet ? 'Switch to Testnet to access x402 Provider Hub' : undefined}
                onClick={() => {
                  if (isMainnet) return
                  soundService.play('pop')
                  setIsProviderHubOpen(true)
                }}
                className={`py-2.5 px-4 rounded-full font-semibold text-xs tracking-wide transition-all duration-200 flex items-center justify-center gap-2 select-none text-white ${
                  isMainnet
                    ? 'opacity-45 cursor-not-allowed'
                    : 'hover:scale-[1.01] hover:brightness-110 active:scale-[0.98] cursor-pointer'
                }`}
                style={{
                  fontFamily: 'var(--font-app)',
                  background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)',
                  boxShadow: '0 6px 24px rgba(152, 150, 255, 0.3)',
                }}
              >
                <PiggyBank className="w-3.5 h-3.5 text-white" />
                <span>Provider Hub & Earnings</span>
              </button>

              <button
                disabled={isMainnet}
                title={isMainnet ? 'Switch to Testnet to register an x402 AI Service' : undefined}
                onClick={() => {
                  if (isMainnet) return
                  soundService.play('pop')
                  setIsRegisterModalOpen(true)
                }}
                className={`py-2.5 px-4 rounded-full font-semibold text-xs tracking-wide transition-all duration-200 flex items-center justify-center gap-2 select-none text-white ${
                  isMainnet
                    ? 'opacity-45 cursor-not-allowed'
                    : 'hover:scale-[1.01] hover:brightness-110 active:scale-[0.98] cursor-pointer'
                }`}
                style={{
                  fontFamily: 'var(--font-app)',
                  background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)',
                  boxShadow: '0 6px 24px rgba(152, 150, 255, 0.3)',
                }}
              >
                <Plus className="w-3.5 h-3.5 text-white" />
                <span>List Your AI Service</span>
              </button>
            </div>
          </div>

          {/* Right Wing: Session Envelope & Live Ecosystem Stats */}
          <div className="space-y-3 lg:col-span-6 flex flex-col justify-center">
            {/* Compact Session Envelope (positioned directly above the 2x2 stat boxes) */}
            <div className="p-3 sm:p-3.5 rounded-2xl bg-white/[0.03] border border-white/5 hover:border-white/10 transition-all duration-300">
              <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
                {/* Kalan Limit / Tüm Limit (Yalnızca aktif oturumda gösterilir) */}
                <div className={`flex min-w-0 ${sessionIsActive ? 'flex-col' : 'items-center my-auto'}`}>
                  <span className="arc-eyebrow text-[10px] text-[var(--fp-4)]">Session Envelope</span>
                  {sessionIsActive && (
                    <div className="flex items-baseline gap-1.5 mt-0.5">
                      <span
                        className="text-base sm:text-lg font-bold tabular-nums text-white"
                        style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                      >
                        {remainingUsdc.toFixed(2)}
                      </span>
                      <span className="text-xs text-[var(--fp-4)] font-mono">
                        / {effectiveMaxSpend.toFixed(2)} USDC
                      </span>
                    </div>
                  )}
                </div>

                {/* Kalan Süre, Active'lik Durumu & Ayarlar Butonu */}
                <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
                  {/* Kalan Süre */}
                  <div
                    className="flex items-center gap-1.5 text-[11px] font-mono text-[var(--fp-3)] bg-white/[0.02] border border-white/5 px-2.5 py-1 rounded-lg"
                  >
                    <Clock className="w-3.5 h-3.5 text-[var(--secondary-colors--sky-sync)]" />
                    <span>{sessionIsActive && sessionTimeRemaining ? sessionTimeRemaining : '—'}</span>
                  </div>

                  {/* Active'lik Durumu */}
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-mono uppercase tracking-wider border ${sessionIsActive
                      ? 'border-[var(--earned-green)]/30 bg-[var(--earned-green)]/10 text-[var(--earned-green)]'
                      : 'border-white/10 bg-white/[0.04] text-[var(--fp-4)]'
                      }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${sessionIsActive
                        ? 'bg-[var(--earned-green)] animate-pulse shadow-[0_0_6px_rgba(1,208,98,0.6)]'
                        : 'bg-[var(--fp-4)]'
                        }`}
                    />
                    {sessionIsActive ? 'Active' : 'Inactive'}
                  </span>

                  {/* Ayarlar Butonu */}
                  <button
                    onClick={() => {
                      soundService.play('pop')
                      setIsSessionModalOpen(true)
                    }}
                    className="p-1.5 sm:p-2 rounded-lg bg-white/[0.04] border border-white/10 hover:border-white/20 hover:bg-white/[0.08] text-white/70 hover:text-white transition-all cursor-pointer flex items-center justify-center shrink-0"
                    aria-label="Open session envelope settings"
                  >
                    <Settings className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Live Ecosystem Stats Grid (2x2) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-">
              <div
                className="relative hover:z-30 focus-within:z-30 p-2.5 rounded-2xl bg-white/[0.03] border border-white/5 hover:border-[var(--secondary-colors--sky-sync)]/30 transition-all duration-300"
              >
                <div className="arc-eyebrow text-[11px] flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-[var(--secondary-colors--sky-sync)]" />
                    <span>Paid Calls</span>
                  </span>
                  <InfoTooltip
                    position="top"
                    align="end"
                    maxWidth={320}
                    iconClassName="w-3.5 h-3.5 text-white/35 hover:text-[var(--secondary-colors--sky-sync)] cursor-help transition-colors"
                    content={
                      <HeroStatTooltipContent
                        summary="Total x402 service calls whose payment was accepted by Circle Gateway and whose output passed validation. Voided or failed calls are never counted. Values come from the shared server ledger and refresh every 30 seconds."
                      />
                    }
                  />
                </div>
                <div
                  className="text-lg font-bold text-white mt-1.5 tabular-nums"
                  style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                  aria-label={paidCallsValue ? `Paid calls: ${paidCallsValue}` : 'Paid calls: unavailable'}
                >
                  {paidCallsValue ?? '—'}
                </div>
              </div>

              <div
                className="relative hover:z-30 focus-within:z-30 p-3.5 rounded-2xl bg-white/[0.03] border border-white/5 hover:border-[var(--earned-green)]/30 transition-all duration-300"
              >
                <div className="arc-eyebrow text-[11px] flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-[var(--earned-green)]" />
                    <span>Avg Latency</span>
                    <div className="ub-live-badge px-1 py-0.5">
                      <svg className="ub-ecg-svg" viewBox="0 0 35 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M0 8h10l3-5 4 13 4-15 3 10 3-3h10" className="ub-ecg-path-bg" />
                        <path d="M0 8h10l3-5 4 13 4-15 3 10 3-3h10" className="ub-ecg-path-pulse" />
                      </svg>
                    </div>
                  </span>
                  <InfoTooltip
                    position="top"
                    align="end"
                    maxWidth={320}
                    iconClassName="w-3.5 h-3.5 text-white/35 hover:text-[var(--earned-green)] cursor-help transition-colors"
                    content={
                      <HeroStatTooltipContent
                        summary="Average round-trip response time of 3 sequential eth_blockNumber pings to Arc Testnet RPC nodes. Measured server-side so every visitor sees the same reading. Re-measured every 60 seconds and refreshed every 30 seconds."
                      />
                    }
                  />
                </div>
                <div className="flex items-center justify-between mt-1.5">
                  <span
                    className="text-lg font-bold tabular-nums"
                    style={{
                      fontFamily: 'var(--fonts--space-grotesk)',
                      color: 'var(--earned-green)',
                    }}
                    aria-label={latencyValue ? `Average latency: ${latencyValue}` : 'Average latency: unavailable'}
                  >
                    {latencyValue ?? '—'}
                  </span>
                </div>
              </div>

              <div
                className="relative hover:z-30 focus-within:z-30 p-3.5 rounded-2xl bg-white/[0.03] border border-white/5 hover:border-[var(--secondary-colors--blockstream-gold)]/30 transition-all duration-300"
              >
                <div className="arc-eyebrow text-[11px] flex items-center justify-between gap-2 text-[var(--secondary-colors--blockstream-gold)]">
                  <span className="flex items-center gap-1.5">
                    <PiggyBank className="w-3.5 h-3.5 text-[var(--secondary-colors--blockstream-gold)]" />
                    <span>User Savings</span>
                  </span>
                  <InfoTooltip
                    position="top"
                    align="end"
                    maxWidth={320}
                    iconClassName="w-3.5 h-3.5 text-white/35 hover:text-[var(--secondary-colors--blockstream-gold)] cursor-help transition-colors"
                    content={
                      <HeroStatTooltipContent
                        summary={`Estimated protocol-wide savings across all accepted calls compared to a fixed $${WEB2_CALL_BASELINE_USD.toFixed(2)} per-call Web2 API baseline. Derived from the shared settlement ledger as accepted calls × $${WEB2_CALL_BASELINE_USD.toFixed(2)} minus total USDC paid. Refreshes every 30 seconds.`}
                      />
                    }
                  />
                </div>
                <div
                  className="text-lg font-bold mt-1.5 tabular-nums text-[var(--secondary-colors--blockstream-gold)]"
                  style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                  aria-label={userSavingsValue ? `User savings: $${userSavingsValue}` : 'User savings: unavailable'}
                >
                  {userSavingsValue ? `$${userSavingsValue}` : '—'}
                </div>
              </div>

              <div
                className="relative hover:z-30 focus-within:z-30 p-3.5 rounded-2xl bg-white/[0.03] border border-white/5 hover:border-[var(--purple-1)]/30 transition-all duration-300"
              >
                <div className="arc-eyebrow text-[11px] flex items-center justify-between gap-2 text-[var(--purple-1)]">
                  <span className="flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[var(--purple-1)]" />
                    <span>Protocol Fee ({protocolFeeBps / 100}%)</span>
                  </span>
                  <InfoTooltip
                    position="top"
                    align="end"
                    maxWidth={320}
                    iconClassName="w-3.5 h-3.5 text-white/35 hover:text-[var(--purple-1)] cursor-help transition-colors"
                    content={
                      <HeroStatTooltipContent
                        summary={`Cumulative protocol fee earned across settled x402 calls, calculated as ${protocolFeeBps / 100}% of gross USDC volume. Held in the protocol treasury until service providers withdraw net earnings. Refreshes every 30 seconds from the shared ledger.`}
                      />
                    }
                  />
                </div>
                <div
                  className="text-lg font-bold mt-1.5 tabular-nums text-[var(--purple-1)]"
                  style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                  aria-label={protocolFeeValue ? `Protocol fee: ${protocolFeeValue}` : 'Protocol fee: unavailable'}
                >
                  {protocolFeeValue ?? '—'}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── UNIFIED FILTER & SEARCH COMMAND BAR (DESIGN.md: .glass-panel & .ub-action-btn) ── */}
      <div className={`glass-panel rounded-2xl p-2.5 sm:p-3 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 shadow-xl relative transition-all duration-200 ${isSortOpen ? 'z-30' : 'z-20'}`}>
        {/* Left Group: Search Input + Segmented Buttons */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 min-w-0">
          {/* Quick Search Input */}
          <div className="relative w-full sm:w-72 md:w-80 lg:w-72 xl:w-80 flex-shrink-0">
            <Search className="w-4 h-4 text-white/40 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search AI services by name or tag..."
              className="w-full h-9 pl-9 pr-9 rounded-xl border border-white/10 text-xs text-white placeholder-white/40 focus:outline-none focus:border-[var(--purple-1)] focus:ring-1 focus:ring-[var(--purple-1)]/30 transition font-medium"
              style={{ background: 'rgba(9, 11, 20, 0.85)' }}
            />
            {searchQuery && (
              <button
                onClick={() => {
                  soundService.play('pop')
                  setSearchQuery('')
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-white/40 hover:text-white hover:bg-white/10 transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Source Segmented Control (All / Community) */}
          <div
            className="flex items-center gap-1 p-1 h-9 rounded-xl border border-white/10 text-xs flex-shrink-0 overflow-x-auto"
            style={{ background: 'rgba(9, 11, 20, 0.85)' }}
          >
            <button
              onClick={() => {
                soundService.play('pop')
                setFilterCommunity('all')
              }}
              className={`flex items-center gap-1.5 px-3 h-full rounded-lg transition font-medium text-xs cursor-pointer ${filterCommunity === 'all'
                ? 'text-white shadow-sm font-semibold border border-white/20'
                : 'text-white/60 hover:text-white hover:bg-white/5 border border-transparent'
                }`}
              style={filterCommunity === 'all' ? { background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)' } : undefined}
            >
              <Globe className="w-3 h-3 text-[var(--secondary-colors--sky-sync)]" />
              <span>All</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${filterCommunity === 'all' ? 'bg-white/20 text-white' : 'bg-white/5 text-white/50'
                  }`}
              >
                {services.length}
              </span>
            </button>

            <button
              onClick={() => {
                soundService.play('pop')
                setFilterCommunity('community')
              }}
              className={`flex items-center gap-1.5 px-3 h-full rounded-lg transition font-medium text-xs cursor-pointer ${filterCommunity === 'community'
                ? 'text-white shadow-sm font-semibold border border-white/20'
                : 'text-white/60 hover:text-white hover:bg-white/5 border border-transparent'
                }`}
              style={filterCommunity === 'community' ? { background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)' } : undefined}
            >
              <Users className="w-3 h-3 text-[var(--secondary-colors--sky-sync)]" />
              <span>Community</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${filterCommunity === 'community' ? 'bg-white/20 text-white' : 'bg-white/5 text-white/50'
                  }`}
              >
                {communityCount}
              </span>
            </button>
          </div>
        </div>

        {/* Right Group: Sort Select + Live Sync Status */}
        <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap justify-end flex-shrink-0">
          {/* Theme-Tailored Custom Sort Dropdown */}
          <div className={`relative ${isSortOpen ? 'z-50' : 'z-10'}`} ref={sortDropdownRef}>
            <button
              type="button"
              onClick={() => {
                soundService.play('pop')
                setIsSortOpen((prev) => !prev)
              }}
              aria-haspopup="listbox"
              aria-expanded={isSortOpen}
              className={`h-9 px-3 rounded-xl border flex items-center gap-2 text-xs transition-all duration-200 cursor-pointer select-none ${sortBy !== 'default'
                ? 'border-[var(--purple-1)]/50 bg-[var(--purple-1)]/10 text-white shadow-[0_0_14px_rgba(152,150,255,0.18)]'
                : 'border-white/10 text-white/80 hover:text-white hover:border-white/20'
                }`}
              style={{
                background: sortBy !== 'default' ? undefined : 'rgba(9, 11, 20, 0.85)',
                fontFamily: 'var(--fonts--space-mono)',
              }}
            >
              <ActiveSortIcon
                className={`w-3.5 h-3.5 ${sortBy !== 'default' ? 'text-[var(--purple-1)]' : 'text-white/50'
                  }`}
              />
              <span className="font-medium whitespace-nowrap">{currentSortConfig.label}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-white/40 transition-transform duration-200 ${isSortOpen ? 'rotate-180 text-[var(--purple-1)]' : ''
                  }`}
              />
            </button>

            {isSortOpen && (
              <div
                role="listbox"
                className="absolute left-1/2 -translate-x-1/2 top-full mt-1.5 z-50 w-64 sm:w-72 max-w-[calc(100vw-2rem)] rounded-2xl p-2 shadow-2xl backdrop-blur-2xl animate-fade-in"
                style={{
                  background: 'rgba(12, 15, 26, 0.98)',
                  border: '1px solid rgba(152, 150, 255, 0.25)',
                  boxShadow: '0 20px 48px -8px rgba(0, 0, 0, 0.8), 0 0 1px 1px rgba(255, 255, 255, 0.06)',
                  fontFamily: 'var(--fonts--space-mono)',
                }}
              >
                <div className="px-3 py-2 text-[10px] text-[var(--secondary-colors--sky-sync)] font-semibold uppercase tracking-wider border-b border-white/[0.06] flex items-center justify-between mb-1.5">
                  <span>Sort Catalog</span>                </div>
                <div className="space-y-1">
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
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs transition-all cursor-pointer select-none text-left ${isSelected
                          ? 'bg-[var(--purple-1)]/15 text-white border border-[var(--purple-1)]/30 shadow-[0_0_12px_rgba(152,150,255,0.15)] font-semibold'
                          : 'text-white/70 hover:text-white hover:bg-white/[0.06] border border-transparent'
                          }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <IconComp
                            className={`w-3.5 h-3.5 flex-shrink-0 ${isSelected ? 'text-[var(--purple-1)]' : 'text-white/40'
                              }`}
                          />
                          <span className="truncate">{opt.label}</span>
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                          {opt.badge && (
                            <span
                              className="text-[9px] px-1.5 py-0.5 rounded font-mono border"
                              style={{
                                backgroundColor: STATUS_TONES.info.pillBg,
                                color: STATUS_TONES.info.accent,
                                borderColor: STATUS_TONES.info.pillBorder,
                              }}
                            >
                              {opt.badge}
                            </span>
                          )}
                          {isSelected && <Check className="w-3.5 h-3.5 text-[var(--purple-1)]" />}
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
                className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75"
                style={{
                  backgroundColor: isProbing
                    ? 'var(--color-brand-accent)'
                    : 'var(--earned-green)',
                }}
              />
              <span
                className="relative inline-flex rounded-full h-2 w-2"
                style={{
                  backgroundColor: isProbing
                    ? 'var(--color-brand-accent)'
                    : 'var(--earned-green)',
                }}
              />
            </span>
            <span
              className="font-mono text-[10px] tracking-wider"
              style={{
                color: isProbing
                  ? 'var(--secondary-colors--sky-sync)'
                  : 'var(--earned-green)',
              }}
            >
              {isProbing ? 'PROBING...' : 'LIVE'}
            </span>
          </div>
        </div>
      </div>

      {/* ── ACTIVE CATEGORY FILTER PILLS (only categories with live services) ── */}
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
            className={`px-3 py-1.5 rounded-full text-[11px] font-medium whitespace-nowrap transition-all cursor-pointer border ${
              selectedCategory === 'All'
                ? 'text-white border-[var(--purple-1)]/50 bg-[var(--purple-1)]/15 shadow-[0_0_12px_rgba(152,150,255,0.18)]'
                : 'text-white/60 border-white/10 bg-white/[0.02] hover:text-white hover:border-white/20'
            }`}
            style={{ fontFamily: 'var(--fonts--space-mono)' }}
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
                className={`px-3 py-1.5 rounded-full text-[11px] font-medium whitespace-nowrap transition-all cursor-pointer border ${
                  isActive
                    ? 'text-white border-[var(--purple-1)]/50 bg-[var(--purple-1)]/15 shadow-[0_0_12px_rgba(152,150,255,0.18)]'
                    : 'text-white/60 border-white/10 bg-white/[0.02] hover:text-white hover:border-white/20'
                }`}
                style={{ fontFamily: 'var(--fonts--space-mono)' }}
              >
                {cat.label} ({count})
              </button>
            )
          })}
        </div>
      )}

      {/* ── SERVICE CARDS GRID (DESIGN.md: Heading-First Obsidian Cards) ── */}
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
              ? 'rgba(255, 255, 255, 0.55)'
              : reliability.successRatePct >= 95
                ? 'var(--earned-green)'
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
              className="ai-service-card flex flex-col justify-between group cursor-pointer text-left"
            >
              {/* Subtle top ambient edge on hover */}
              <div
                className="pointer-events-none absolute top-0 left-6 right-6 h-[1px] opacity-40 group-hover:opacity-100 transition-opacity duration-300"
                style={{
                  background:
                    'linear-gradient(90deg, transparent 0%, var(--purple-1) 50%, transparent 100%)',
                }}
              />

              <div className="space-y-4">
                {/* Top Meta Bar: Eyebrow Category + USDC Price Capsule */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                    <span
                      className="text-[10px] font-semibold uppercase px-2.5 py-1 rounded-full border truncate"
                      style={{
                        fontFamily: 'var(--fonts--space-mono)',
                        color: STATUS_TONES.info.accent,
                        backgroundColor: STATUS_TONES.info.bg,
                        borderColor: STATUS_TONES.info.border,
                        letterSpacing: '1px',
                      }}
                    >
                      {getCategoryLabel(service.category)}
                    </span>
                    {service.listing.kind === 'community' && (
                      <StatusBadge tone="pending" label="Community" size="xs" showIcon={false} />
                    )}
                  </div>

                  {/* Clean Corporate USDC Price Tag */}
                  <div
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-white/10 shadow-sm transition-all group-hover:border-[var(--purple-1)]/45 shrink-0"
                    style={{ background: 'rgba(8, 10, 18, 0.88)' }}
                  >
                    <img
                      src={UsdcIcon}
                      alt="USDC"
                      className="w-4 h-4 rounded-full flex-shrink-0 object-contain"
                    />
                    <div className="flex items-baseline gap-1">
                      <span
                        className="font-bold text-white tracking-tight tabular-nums text-sm"
                        style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                      >
                        {service.pricing.priceUsdc}
                      </span>
                      <span
                        className="text-[10px] font-semibold text-[var(--secondary-colors--sky-sync)] uppercase tracking-wider"
                        style={{ fontFamily: 'var(--fonts--space-mono)' }}
                      >
                        USDC
                      </span>
                      <span className="text-[10px] text-white/40 font-normal">/call</span>
                    </div>
                  </div>
                </div>

                {/* Prominent Heading & Narrative */}
                <div className="space-y-1.5">
                  <h3
                    className="text-lg sm:text-[19px] font-bold text-white tracking-tight leading-snug group-hover:text-[var(--purple-8)] transition-colors"
                    style={{ fontFamily: 'var(--font-display, Outfit, sans-serif)' }}
                  >
                    {service.name}
                  </h3>
                  <p
                    className="text-xs line-clamp-2 leading-relaxed"
                    style={{
                      color: 'var(--fp-3, rgba(255, 255, 255, 0.65))',
                      fontFamily: 'var(--font-app)',
                    }}
                  >
                    {service.description}
                  </p>
                </div>

                {/* Supported Coins Icon Strip */}
                {tokenSymbols.length > 0 && (
                  <div
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-white/[0.06]"
                    style={{ backgroundColor: 'rgba(8, 10, 18, 0.62)' }}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <TokenPairIcons symbols={tokenSymbols} size={16} />
                      <span
                        className="text-[10px] font-mono text-white/75 truncate"
                        style={{ fontFamily: 'var(--fonts--space-mono)' }}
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
                      className="px-2 py-0.5 rounded-md text-[10px] font-mono border"
                      style={{
                        fontFamily: 'var(--fonts--space-mono)',
                        backgroundColor: 'rgba(255, 255, 255, 0.025)',
                        borderColor: 'rgba(172, 198, 233, 0.14)',
                        color: 'var(--secondary-colors--sky-sync)',
                      }}
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              </div>

              {/* Card Footer: Metrics & Launch Agent Action */}
              <div className="mt-5 space-y-3 pt-3.5 border-t border-white/[0.07]">
                {/* Live Performance Metrics */}
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5 text-white/65">
                    <span className="relative flex h-2 w-2">
                      <span
                        className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75"
                        style={{ backgroundColor: healthTone.accent }}
                      />
                      <span
                        className="relative inline-flex rounded-full h-2 w-2"
                        style={{ backgroundColor: healthTone.accent }}
                      />
                    </span>
                    <span style={{ fontFamily: 'var(--fonts--space-mono)' }}>
                      Ping:{' '}
                      <strong className="text-white tabular-nums">
                        {pingMeasured ? `${telemetry.latencyMs}ms` : '—'}
                      </strong>
                    </span>
                  </div>

                  <Tooltip content={reliabilityTooltip} position="top" align="end" maxWidth={260}>
                    <div className="flex items-center gap-1.5 text-white/65 cursor-help">
                      <TrendingUp
                        className="w-3.5 h-3.5"
                        style={{ color: successColor }}
                      />
                      <span style={{ fontFamily: 'var(--fonts--space-mono)' }}>
                        Success:{' '}
                        <strong
                          className="tabular-nums"
                          style={{ color: successColor }}
                        >
                          {reliability.successRatePct !== null ? `${reliability.successRatePct}%` : '—'}
                        </strong>
                      </span>
                    </div>
                  </Tooltip>
                </div>

                {/* Live Server SLA & Provider Score Row (null -> — until measured) */}
                <Tooltip content={reliabilityTooltip} position="top" align="center" maxWidth={280}>
                  <div
                    className="flex items-center justify-between gap-2 text-[10px] text-white/50 tabular-nums cursor-help"
                    style={{ fontFamily: 'var(--fonts--space-mono)' }}
                  >
                    <span>
                      p95:{' '}
                      <strong className="text-white/80">
                        {reliability.p95LatencyMs !== null ? `${reliability.p95LatencyMs}ms` : '—'}
                      </strong>
                    </span>
                    <span>
                      Uptime:{' '}
                      <strong className="text-white/80">
                        {reliability.uptimePct !== null ? `${reliability.uptimePct}%` : '—'}
                      </strong>
                    </span>
                    <span>
                      Score:{' '}
                      <strong className="text-white/80">
                        {reliability.reputationScore !== null ? `${reliability.reputationScore}/100` : '—'}
                      </strong>
                    </span>
                  </div>
                </Tooltip>

                {telemetry.lastFailure && (
                  <div
                    className="px-2.5 py-1.5 rounded-lg border text-[10px] leading-snug truncate"
                    style={{
                      fontFamily: 'var(--fonts--space-mono)',
                      color: STATUS_TONES.error.fg,
                      backgroundColor: STATUS_TONES.error.bg,
                      borderColor: STATUS_TONES.error.border,
                    }}
                    title={telemetry.lastFailure.detail || telemetry.lastFailure.label}
                  >
                    Last call voided: {telemetry.lastFailure.label}
                  </div>
                )}

                {/* Card Action Button */}
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    openService(service)
                  }}
                  className="ai-focus-ring w-full py-3 px-4 rounded-full font-semibold text-xs tracking-wide transition-all duration-200 flex items-center justify-center gap-2 select-none text-white hover:scale-[1.01] hover:brightness-110 active:scale-[0.98] cursor-pointer"
                  style={{
                    fontFamily: 'var(--font-app)',
                    background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)',
                    boxShadow: '0 6px 24px rgba(152, 150, 255, 0.28)',
                  }}
                >
                  <Zap className="w-3.5 h-3.5 text-white" />
                  <span>LAUNCH AGENT</span>
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {displayedServices.length === 0 && (
        <div className="glass-panel py-16 text-center space-y-2 p-8 rounded-2xl">
          <Search className="w-10 h-10 mx-auto text-white/20" />
          <p className="text-sm font-semibold text-white">No x402 AI services match your search or filters.</p>
          <p className="text-xs text-white/50">Try adjusting keywords, selecting another category, or resetting all filters.</p>
          <button
            onClick={() => {
              soundService.play('pop')
              setSelectedCategory('All')
              setSearchQuery('')
              setFilterCommunity('all')
              setSortBy('default')
            }}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-full text-xs font-semibold tracking-wide transition-all duration-200 text-white hover:scale-[1.01] hover:brightness-110 active:scale-[0.98] cursor-pointer mt-5"
            style={{
              fontFamily: 'var(--font-app)',
              background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)',
              boxShadow: '0 6px 24px rgba(152, 150, 255, 0.3)',
            }}
          >
            <RefreshCw className="w-3.5 h-3.5 text-white" />
            <span>RESET ALL FILTERS</span>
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
