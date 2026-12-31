// High-fidelity Multi-Chain Portfolio Slide-over Drawer for Circle User-Controlled & Modular Wallets.
import { useState, useEffect, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useBodyScrollLock } from '../hooks/useBodyScrollLock'
import {
  X,
  RotateCw,
  Search,
  Filter,
  Wallet,
} from 'lucide-react'
import { useWalletTestnetBalances } from '../hooks/useWalletTestnetBalances'
import { useLiveTokenPrices } from '../hooks/useLiveTokenPrices'
import { useNetworkMode } from '../context/NetworkModeContext'
import {
  calculatePortfolioStats,
  calculateAggregatedAssets,
  filterAndSortChains,
  getChainTotalUsd,
} from '../services/portfolio'
import { PortfolioOverviewCard, PortfolioChainCard } from './portfolio'

export interface PortfolioDrawerProps {
  isOpen: boolean
  onClose: () => void
  walletAddress: string
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  onNavigateToTab?: (tab: string, chainKey?: string) => void
  onOpenFaucet?: () => void
}

export default function PortfolioDrawer({
  isOpen,
  onClose,
  walletAddress,
  onNavigateToTab,
}: PortfolioDrawerProps) {
  const { mode: networkMode } = useNetworkMode()
  const [searchQuery, setSearchQuery] = useState<string>('')
  const [onlyNonZero, setOnlyNonZero] = useState<boolean>(false)

  // Privacy mode: hide/mask balances across entire portfolio
  const [hideBalances, setHideBalances] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('arcis_portfolio_hide_balances') === 'true'
    }
    return false
  })

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('arcis_portfolio_hide_balances', String(hideBalances))
    }
  }, [hideBalances])

  // Set of expanded chain keys for click-to-toggle accordion
  const [expandedChains, setExpandedChains] = useState<Record<string, boolean>>({})

  const toggleChain = (chainKey: string) => {
    setExpandedChains((prev) => ({
      ...prev,
      [chainKey]: !prev[chainKey],
    }))
  }

  // Drawer container ref for keyboard navigation & focus
  const drawerRef = useRef<HTMLDivElement>(null)

  // Smooth slide-over entry and exit animation state
  const [shouldRender, setShouldRender] = useState(isOpen)
  const [isVisible, setIsVisible] = useState(false)

  useEffect(() => {
    if (isOpen) {
      setExpandedChains({})
      setShouldRender(true)
      let frame2: number
      const frame1 = requestAnimationFrame(() => {
        frame2 = requestAnimationFrame(() => {
          setIsVisible(true)
        })
      })
      return () => {
        cancelAnimationFrame(frame1)
        if (frame2) cancelAnimationFrame(frame2)
      }
    } else {
      setIsVisible(false)
      const timer = setTimeout(() => {
        setShouldRender(false)
        setExpandedChains({})
      }, 350)
      return () => clearTimeout(timer)
    }
  }, [isOpen])

  // Reset expanded chain accordions when switching between Testnet and Mainnet
  useEffect(() => {
    setExpandedChains({})
  }, [networkMode])

  // Fetch all multi-chain balances for the user address in the active environment
  const { walletBalances, loading, isFetching: isFetchingBalances, refetch: refetchBalances } =
    useWalletTestnetBalances(walletAddress, { networkMode, enabled: isOpen })

  // Live prices for fiat conversions
  const { data: prices, refetch: refetchPrices, isFetching: isFetchingPrices } = useLiveTokenPrices()

  const isRefreshing = isFetchingBalances || isFetchingPrices

  const handleRefresh = async () => {
    try {
      await Promise.allSettled([refetchBalances(), refetchPrices()])
    } catch (err) {
      console.warn('[PortfolioDrawer] Refresh error:', err)
    }
  }

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  // Prevent body scroll when drawer is open
  useBodyScrollLock(shouldRender)

  // Calculate aggregated portfolio metrics for the active environment
  const portfolioStats = useMemo(() => {
    return calculatePortfolioStats(walletBalances, prices, networkMode)
  }, [walletBalances, prices, networkMode])

  // Comprehensive multi-chain breakdown across ALL coins present in the network dropdowns
  const aggregatedAssets = useMemo(() => {
    return calculateAggregatedAssets(portfolioStats, prices)
  }, [portfolioStats, prices])

  // All chains filtered and sorted from highest balance to lowest
  const chainList = useMemo(() => {
    return filterAndSortChains({
      walletBalances,
      searchQuery,
      onlyNonZero,
      prices,
      networkMode,
    })
  }, [walletBalances, searchQuery, onlyNonZero, prices, networkMode])

  if (!shouldRender) return null

  return createPortal(
    <div
      data-arcis-surface="light"
      className="fixed inset-0 z-[50000] flex justify-end overflow-hidden"
      style={{ zIndex: 50000, fontFamily: 'var(--v2-font-sans)' }}
      aria-modal="true"
      aria-labelledby="portfolio-drawer-title"
      role="dialog"
    >
      {/* Dimmed Backdrop with Blur (matches settings modals) */}
      <div
        className={`fixed inset-0 backdrop-blur-md transition-opacity duration-300 ease-out ${
          isVisible ? 'opacity-100' : 'opacity-0'
        }`}
        style={{ backgroundColor: 'var(--v2-scrim)' }}
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Slide-over Drawer Panel */}
      <div
        ref={drawerRef}
        className={`relative w-full max-w-[550px] h-full flex flex-col bg-[var(--v2-canvas)] border-l border-[var(--v2-border)] shadow-[-16px_0_48px_rgba(11,26,51,0.14)] text-[var(--v2-ink)] z-10 transform transition-transform duration-300 ${
          isVisible ? 'translate-x-0' : 'translate-x-full'
        }`}
        style={{
          transitionTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)',
          willChange: 'transform',
        }}
      >
        {/* ── Top Header ── */}
        <div className="relative px-6 pt-5 pb-4 border-b border-[var(--v2-border)] flex items-center justify-between shrink-0 bg-[var(--v2-surface-solid)]/92 backdrop-blur-xl">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/20 text-[var(--v2-accent)] shrink-0">
              <Wallet className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="portfolio-drawer-title"
                className="text-base font-semibold text-[var(--v2-ink)] tracking-[-0.015em] truncate"
              >
                Portfolio
              </h2>
              <p className="text-xs text-[var(--v2-ink-muted)] truncate">
                Multi-Chain Assets &amp; Real-time Balances
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isRefreshing}
              title="Bakiyeleri ve Fiyatları Yenile"
              aria-label="Bakiyeleri ve Fiyatları Yenile"
              className="w-8 h-8 rounded-lg flex items-center justify-center border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:border-[var(--v2-border-strong)] hover:bg-[var(--v2-surface-subtle)] transition-[color,background-color,border-color] duration-150 cursor-pointer disabled:opacity-50 v2-focus-ring"
            >
              <RotateCw size={15} className={isRefreshing ? 'animate-spin text-[var(--v2-accent)]' : ''} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-8 h-8 rounded-lg flex items-center justify-center border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:border-[var(--v2-border-strong)] hover:bg-[var(--v2-surface-subtle)] transition-[color,background-color,border-color] duration-150 cursor-pointer v2-focus-ring"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* ── Scrollable Body ── */}
        <div className="flex-1 overflow-y-auto custom-scrollbar px-6 sm:px-7 py-5 space-y-5">
          {/* ── Total Portfolio Value Card ── */}
          <PortfolioOverviewCard
            totalUsd={portfolioStats.totalUsd}
            hideBalances={hideBalances}
            onToggleHideBalances={() => setHideBalances((prev) => !prev)}
            displayedAssets={aggregatedAssets}
            shouldRender={shouldRender}
          />

          {/* ── Search & Filter Controls ── */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--v2-ink-subtle)] pointer-events-none" aria-hidden="true" />
              <input
                type="text"
                placeholder="Search Networks..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2.5 bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] focus:border-[var(--v2-accent)] rounded-xl text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] transition-[border-color,box-shadow] duration-150 v2-focus-ring"
              />
            </div>

            <button
              type="button"
              onClick={() => setOnlyNonZero((prev) => !prev)}
              aria-pressed={onlyNonZero}
              className={`flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-medium border transition-[background-color,border-color,color] duration-150 cursor-pointer shrink-0 v2-focus-ring v2-tabular ${
                onlyNonZero
                  ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/35 text-[var(--v2-accent)]'
                  : 'bg-[var(--v2-surface-solid)] border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:border-[var(--v2-border-strong)]'
              }`}
            >
              <Filter size={12} aria-hidden="true" />
              <span>Assets ({portfolioStats.chainsWithBalance})</span>
            </button>
          </div>

          {/* ── Supported Networks & Assets List ── */}
          <div className="space-y-3">
            {loading && Object.keys(walletBalances).length === 0 ? (
              <div className="py-12 flex flex-col items-center justify-center gap-3 text-[var(--v2-ink-muted)]">
                <RotateCw size={22} className="animate-spin text-[var(--v2-accent)]" aria-hidden="true" />
                <span className="text-xs font-medium">Scanning Networks</span>
              </div>
            ) : chainList.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--v2-ink-muted)] bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] rounded-2xl">
                Cannot Found Networks
              </div>
            ) : (
              chainList.map((chainKey) => {
                const chainData = walletBalances[chainKey]
                const isExpanded = Boolean(expandedChains[chainKey])
                const chainTotalUsd = getChainTotalUsd(chainKey, walletBalances, prices)

                return (
                  <PortfolioChainCard
                    key={chainKey}
                    chainKey={chainKey}
                    chainData={chainData}
                    isExpanded={isExpanded}
                    onToggle={() => toggleChain(chainKey)}
                    chainTotalUsd={chainTotalUsd}
                    prices={prices}
                    hideBalances={hideBalances}
                    onNavigateToTab={onNavigateToTab}
                    onClose={onClose}
                  />
                )
              })
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
