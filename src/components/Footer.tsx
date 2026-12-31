import React, { useState, useRef, useEffect, memo } from 'react'
import { useClearOnWalletDisconnect } from '../hooks/useClearOnWalletDisconnect'
import {
  Mail,
  ArrowUp,
} from 'lucide-react'
import { ARC_METADATA } from '../config/arcChain'
import { getArcExplorerUrl } from '../config/networks/networkRegistry'
import { useNetworkMode } from '../context/NetworkModeContext'
import ArcisLogo from './common/ArcisLogo'
import { logger } from '../utils/logger'

/** Scoped logger: a swallowed localStorage failure must still be visible in diagnostics. */
const log = logger.createScope('Footer')

type TabType = 'home' | 'unified' | 'send' | 'swap' | 'bridge' | 'pools' | 'ai-services' | 'history'

interface FooterProps {
  onNavigate?: (tab: TabType) => void
  onOpenFaucet?: () => void
  surface?: 'light' | 'dark'
}

const BACK_TO_TOP_MS = 1200

// P08: memoized — both props are stable callbacks, so shell re-renders skip Footer.
function Footer({ onNavigate, onOpenFaucet }: FooterProps) {
  const { mode, isMainnet } = useNetworkMode()
  const activeExplorerUrl = getArcExplorerUrl(mode)
  const [email, setEmail] = useState('')
  const [isSubscribed, setIsSubscribed] = useState(false)
  const cancelScrollRef = useRef<(() => void) | null>(null)
  const subscribeResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearSubscribeTimer = () => {
    if (subscribeResetTimerRef.current !== null) {
      clearTimeout(subscribeResetTimerRef.current)
      subscribeResetTimerRef.current = null
    }
  }

  useEffect(() => () => {
    cancelScrollRef.current?.()
    clearSubscribeTimer()
  }, [])

  // Systematic input clearing on wallet disconnect
  useClearOnWalletDisconnect(() => {
    clearSubscribeTimer()
    setEmail('')
    setIsSubscribed(false)
  })

  const handleNav = (tab: TabType) => {
    if (onNavigate) {
      onNavigate(tab)
      const reduced =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })
    }
  }

  const handleSubscribe = (e: React.FormEvent) => {
    e.preventDefault()
    if (!email || !email.includes('@')) return

    try {
      // Store in localStorage for persistent demo state
      const existing = JSON.parse(localStorage.getItem('arcis_subscribers') || '[]')
      if (!existing.includes(email)) {
        existing.push(email)
        localStorage.setItem('arcis_subscribers', JSON.stringify(existing))
      }
    } catch (err) {
      // The write failed (quota, disabled storage, corrupt payload): the user still sees the
      // "Joined" confirmation, so the lost demo record must not disappear from the logs too.
      log.warn('Subscriber email could not be persisted to localStorage; the confirmation is not durable:', err)
    }

    setIsSubscribed(true)
    setEmail('')

    // Reset Joined button and confirmation message after 30 seconds
    clearSubscribeTimer()
    subscribeResetTimerRef.current = setTimeout(() => {
      subscribeResetTimerRef.current = null
      setIsSubscribed(false)
    }, 30000)
  }

  const handleBackToTop = () => {
    if (typeof window === 'undefined') return
    cancelScrollRef.current?.()
    const startY = window.scrollY
    if (startY <= 0) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      window.scrollTo({ top: 0, behavior: 'auto' })
      return
    }

    let rafId: number | null = null
    const stop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
        rafId = null
      }
      window.removeEventListener('wheel', stop)
      window.removeEventListener('touchstart', stop)
      window.removeEventListener('keydown', stop)
      if (cancelScrollRef.current === stop) cancelScrollRef.current = null
    }

    cancelScrollRef.current = stop
    window.addEventListener('wheel', stop, { passive: true })
    window.addEventListener('touchstart', stop, { passive: true })
    window.addEventListener('keydown', stop, { passive: true })

    const startTime = performance.now()
    const tick = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - startTime) / BACK_TO_TOP_MS))
      const eased = progress < 0.5 ? 4 * progress ** 3 : 1 - Math.pow(-2 * progress + 2, 3) / 2
      window.scrollTo({ top: startY * (1 - eased), behavior: 'auto' })
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick)
      } else {
        stop()
      }
    }
    rafId = window.requestAnimationFrame(tick)
  }

  return (
    <footer className="w-full border-t border-[var(--v2-border)] bg-white/80 backdrop-blur-2xl text-[var(--v2-ink)] mt-auto relative z-10">
      {/* Top Luminous Hairline */}
      <div
        aria-hidden="true"
        className="absolute top-0 left-1/2 -translate-x-1/2 w-5/6 h-[1px] bg-gradient-to-r from-transparent via-[var(--v2-accent)]/35 to-transparent pointer-events-none"
      />

      <div className="w-full max-w-[1380px] mx-auto px-4 sm:px-6 md:px-8 py-12 md:py-14 flex flex-col gap-10">
        {/* Top 4-Column Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-8 lg:gap-10">

          {/* Column 1: Brand & Description (4 cols) */}
          <div className="lg:col-span-4 flex flex-col gap-4">
            <button
              type="button"
              onClick={() => handleNav('home')}
              className="flex items-center gap-3 w-fit cursor-pointer group v2-focus-ring rounded-md"
              aria-label="Arcis Overview"
            >
              <ArcisLogo className="h-9 w-auto" />
            </button>

            <p className="text-sm font-normal leading-relaxed max-w-sm text-[var(--v2-ink-muted)]">
              Stablecoin liquidity, cross-chain settlement, and on-chain yield built natively on Arc Layer-1.
            </p>
          </div>

          {/* Column 2: Product (2 cols) */}
          <div className="lg:col-span-2 flex flex-col gap-3">
            <h2 className="text-xs font-semibold text-[var(--v2-ink)]">
              Product
            </h2>
            <ul className="flex flex-col gap-2 text-sm text-[var(--v2-ink-muted)]">
              <li>
                <button
                  type="button"
                  onClick={() => handleNav('unified')}
                  className="transition-colors cursor-pointer text-left hover:text-[var(--v2-accent)] v2-focus-ring rounded-sm"
                >
                  Unified Balance
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => handleNav('send')}
                  className="transition-colors cursor-pointer text-left hover:text-[var(--v2-accent)] v2-focus-ring rounded-sm"
                >
                  Send
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => handleNav('swap')}
                  className="transition-colors cursor-pointer text-left hover:text-[var(--v2-accent)] v2-focus-ring rounded-sm"
                >
                  Swap
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => handleNav('bridge')}
                  className="transition-colors cursor-pointer text-left hover:text-[var(--v2-accent)] v2-focus-ring rounded-sm"
                >
                  Bridge
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => handleNav('pools')}
                  className="transition-colors cursor-pointer text-left hover:text-[var(--v2-accent)] v2-focus-ring rounded-sm"
                >
                  {isMainnet ? 'Earn & Borrow' : 'Pools'}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => handleNav('ai-services')}
                  className="transition-colors cursor-pointer text-left hover:text-[var(--v2-accent)] v2-focus-ring rounded-sm"
                >
                  AI Services
                </button>
              </li>
            </ul>
          </div>

          {/* Column 3: Resources (2 cols) */}
          <div className="lg:col-span-2 flex flex-col gap-3">
            <h2 className="text-xs font-semibold text-[var(--v2-ink)]">
              Resources
            </h2>
            <ul className="flex flex-col gap-2 text-sm text-[var(--v2-ink-muted)]">
              <li>
                <a
                  href={activeExplorerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="transition-colors inline-flex items-center gap-1 hover:text-[var(--v2-accent)] v2-focus-ring rounded-sm"
                >
                  <span>Explorer</span>
                </a>
              </li>
              <li>
                <a
                  href="https://docs.arc.io"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="transition-colors inline-flex items-center gap-1 hover:text-[var(--v2-accent)] v2-focus-ring rounded-sm"
                >
                  <span>Docs</span>
                </a>
              </li>
              {!isMainnet && (
                <li>
                  {onOpenFaucet ? (
                    <button
                      type="button"
                      onClick={onOpenFaucet}
                      className="transition-colors inline-flex items-center gap-1 hover:text-[var(--v2-accent)] v2-focus-ring rounded-sm cursor-pointer text-left"
                    >
                      <span>Faucet</span>
                    </button>
                  ) : (
                    <a
                      href={ARC_METADATA.faucetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="transition-colors inline-flex items-center gap-1 hover:text-[var(--v2-accent)] v2-focus-ring rounded-sm"
                    >
                      <span>Faucet</span>
                    </a>
                  )}
                </li>
              )}
            </ul>
          </div>

          {/* Column 4: Updates (4 cols) */}
          <div className="lg:col-span-4 flex flex-col gap-3">
            <h2 className="text-xs font-semibold text-[var(--v2-ink)]">
              Updates
            </h2>

            <p className="text-xs leading-relaxed max-w-sm text-[var(--v2-ink-muted)]">
              Get protocol releases, market additions, and Arcis updates delivered to your inbox.
            </p>

            <form onSubmit={handleSubscribe} className="flex flex-col gap-2 mt-1 max-w-sm">
              <div className="flex items-stretch overflow-hidden rounded-full border border-[var(--v2-border)] focus-within:border-[var(--v2-accent)] focus-within:ring-2 focus-within:ring-[var(--v2-accent)]/15 bg-[var(--v2-surface-subtle)] transition-colors">
                <div className="pl-4 pr-1 flex items-center pointer-events-none text-[var(--v2-ink-subtle)]">
                  <Mail size={14} aria-hidden="true" />
                </div>
                <label htmlFor="footer-email" className="sr-only">
                  Email address
                </label>
                <input
                  id="footer-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  spellCheck={false}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                  disabled={isSubscribed}
                  className="flex-1 py-2.5 px-2 bg-transparent text-base sm:text-[13px] focus:outline-none disabled:opacity-60 min-w-0 text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)]"
                />
                <button
                  type="submit"
                  disabled={isSubscribed}
                  className={`py-2 px-4 rounded-full text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed my-1 mr-1 v2-focus-ring ${
                    isSubscribed
                      ? 'bg-[var(--v2-mainnet-soft)] text-[var(--v2-mainnet-text)]'
                      : 'bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white'
                  }`}
                >
                  {isSubscribed ? (
                    <span className="font-semibold text-[var(--v2-mainnet-text)]">
                      Joined
                    </span>
                  ) : (
                    <span>Subscribe</span>
                  )}
                </button>
              </div>

              <p
                role="status"
                aria-live="polite"
                className={
                  isSubscribed
                    ? 'text-xs flex items-center gap-1 animate-fade-in text-[var(--v2-mainnet-text)] font-medium'
                    : 'sr-only'
                }
              >
                {isSubscribed ? 'You are subscribed to Arcis updates' : ''}
              </p>

              <p className="text-xs leading-normal max-w-sm text-[var(--v2-ink-subtle)]">
                By subscribing, you agree to receive email updates from Arcis Protocol. Unsubscribe anytime.
              </p>
            </form>
          </div>

        </div>

        {/* Bottom Horizontal Bar */}
        <div className="border-t border-[var(--v2-border)] pt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[var(--v2-ink-subtle)]">
          <span>© 2026 Arcis Protocol. Built on Arc Layer-1.</span>
          <div className="flex flex-wrap items-center gap-4">
            <span
              className="inline-flex items-center gap-2 text-xs font-medium text-[var(--v2-ink)] v2-tabular"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${isMainnet ? 'bg-[var(--v2-mainnet)]' : 'bg-[var(--v2-testnet)]'}`}
              />
              <span>{isMainnet ? 'Arc Mainnet · 5042' : 'Arc Testnet · 5042002'}</span>
            </span>
            <button
              type="button"
              onClick={handleBackToTop}
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] transition-colors cursor-pointer v2-focus-ring rounded-full px-2.5 py-1 hover:bg-[var(--v2-accent-soft)]/60"
            >
              <span>Back to top</span>
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

      </div>
    </footer>
  )
}

export default memo(Footer)
