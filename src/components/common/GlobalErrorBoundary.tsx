import React, { Component, type ErrorInfo, type ReactNode } from 'react'
import {
  ShieldCheck,
  RefreshCw,
  Zap,
  Home,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  Terminal,
  ExternalLink,
  AlertCircle,
} from 'lucide-react'
import ArcisLogo from './ArcisLogo'

interface Props {
  children: ReactNode
  fallbackTitle?: string
  fallbackMessage?: string
  onReset?: () => void
  isSection?: boolean
}

interface State {
  hasError: boolean
  error: Error | null
  errorInfo: ErrorInfo | null
  copied: boolean
  showDetails: boolean
}

export class GlobalErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
    copied: false,
    showDetails: false,
  }

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      error,
      errorInfo: null,
      copied: false,
      showDetails: false,
    }
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[Arcis Resilience Guard] Intercepted runtime exception:', error, errorInfo)
    this.setState({ errorInfo })
  }

  private handleReload = () => {
    if (typeof window !== 'undefined' && window.location.search.includes('testCrash=')) {
      window.location.href = window.location.pathname
      return
    }
    window.location.reload()
  }

  private handleReset = () => {
    this.setState({
      hasError: false,
      error: null,
      errorInfo: null,
      copied: false,
      showDetails: false,
    })
    this.props.onReset?.()
  }

  private handleClearCacheAndReload = () => {
    try {
      // 1. Clear session cache
      sessionStorage.clear()

      // 2. Clear known stale wagmi/tanstack/query cache keys
      const keysToRemove: string[] = []
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)
        if (
          key &&
          (key.startsWith('wagmi.') ||
            key.startsWith('wc@') ||
            key.startsWith('tanstack') ||
            key.startsWith('REACT_QUERY') ||
            key.includes('cache') ||
            key.includes('quote') ||
            key.includes('swap'))
        ) {
          keysToRemove.push(key)
        }
      }
      keysToRemove.forEach((k) => {
        try {
          localStorage.removeItem(k)
        } catch {
          // Ignore removal errors
        }
      })

      if (typeof window !== 'undefined' && window.location.search.includes('testCrash=')) {
        window.location.href = window.location.pathname
        return
      }

      window.location.reload()
    } catch {
      window.location.reload()
    }
  }

  private handleReturnHome = () => {
    try {
      sessionStorage.clear()
      window.location.href = window.location.origin
    } catch {
      window.location.href = '/'
    }
  }

  private handleCopy = async () => {
    const errorText = [
      `==================================================`,
      `  ARCIS PROTOCOL // CLIENT DIAGNOSTIC REPORT  `,
      `==================================================`,
      `Timestamp: ${new Date().toISOString()}`,
      `Environment: ${typeof window !== 'undefined' ? window.location.hostname : 'Unknown'} (Web3 DeFi Client)`,
      `Route URL: ${typeof window !== 'undefined' ? window.location.href : 'N/A'}`,
      `User Agent: ${typeof navigator !== 'undefined' ? navigator.userAgent : 'N/A'}`,
      `Screen Viewport: ${typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : 'N/A'}`,
      ``,
      `[FAULT CLASSIFICATION]`,
      `Error Type: ${this.state.error?.name || 'Error'}`,
      `Error Message: ${this.state.error?.message || 'Unknown render exception'}`,
      ``,
      `[CALL TRACE]`,
      `${this.state.error?.stack || 'N/A'}`,
      ``,
      `[REACT COMPONENT STACK]`,
      `${this.state.errorInfo?.componentStack || 'N/A'}`,
      `==================================================`,
    ].join('\n')

    try {
      await navigator.clipboard.writeText(errorText)
      this.setState({ copied: true })
      setTimeout(() => this.setState({ copied: false }), 2500)
    } catch {
      // Fallback
    }
  }

  private handleReportIssue = () => {
    const errorTitle = `[UI Fault]: ${this.state.error?.name || 'Exception'}: ${(this.state.error?.message || '').slice(0, 50)}`
    const errorBody = [
      `### Describe the bug`,
      `An unexpected UI exception was caught by Arcis GlobalErrorBoundary.`,
      ``,
      `### Error Details`,
      `\`\`\``,
      `${this.state.error?.name || 'Error'}: ${this.state.error?.message || 'Unknown'}`,
      `\`\`\``,
      ``,
      `### Environment`,
      `- URL: ${window.location.href}`,
      `- Time: ${new Date().toISOString()}`,
      `- Browser: ${navigator.userAgent}`,
    ].join('\n')

    window.open(
      `https://github.com/yasarkar/arcis/issues/new?title=${encodeURIComponent(errorTitle)}&body=${encodeURIComponent(errorBody)}`,
      '_blank',
      'noopener,noreferrer'
    )
  }

  public render() {
    if (this.state.hasError) {
      const { isSection, fallbackTitle, fallbackMessage } = this.props
      const { error, copied, showDetails } = this.state

      // ── SECTION-LEVEL ISOLATED ERROR CARD ──
      // Used for tabs, cards or modals so one component doesn't crash the whole page
      if (isSection) {
        return (
          <div
            data-arcis-surface="light"
            className="meridian-glass w-full my-4 rounded-2xl p-5 sm:p-6 text-left relative overflow-hidden"
            style={{ fontFamily: 'var(--v2-font-sans)' }}
          >
            <div className="flex items-start gap-4 relative z-10">
              <div className="w-10 h-10 rounded-xl bg-[var(--v2-danger-soft)] border border-[var(--v2-danger)]/20 flex items-center justify-center text-[var(--v2-danger)] shrink-0">
                <AlertCircle className="w-5 h-5" />
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded-full bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] text-[10px] font-mono uppercase tracking-wider text-[var(--v2-accent)]">
                    Isolated Section
                  </span>
                  <span className="text-xs text-[var(--v2-ink-muted)] font-mono">
                    State quarantined
                  </span>
                </div>

                <h3 className="text-base font-semibold text-[var(--v2-ink)] mt-1.5 tracking-[-0.015em]">
                  {fallbackTitle || 'Component Synchronizing Issue'}
                </h3>
                <p className="text-xs text-[var(--v2-ink-muted)] mt-1 leading-relaxed">
                  {fallbackMessage ||
                    error?.message ||
                    'An unexpected client render exception occurred in this isolated widget.'}
                </p>

                <div className="mt-4 flex items-center gap-3 flex-wrap">
                  <button
                    type="button"
                    onClick={this.handleReset}
                    className="meridian-cta-btn v2-focus-ring px-4 py-2 rounded-full bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white text-xs font-semibold transition-[background-color,box-shadow] duration-150 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry Component
                  </button>
                  <button
                    type="button"
                    onClick={this.handleReload}
                    className="v2-focus-ring px-4 py-2 rounded-full bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink)] text-xs font-medium transition-[background-color,border-color,color] duration-150 flex items-center gap-1.5 cursor-pointer"
                  >
                    Reload Page
                  </button>
                </div>
              </div>
            </div>
          </div>
        )
      }

      // ── FULL-SCREEN MERIDIAN RESILIENCE SCREEN ──
      return (
        <div
          data-arcis-surface="light"
          className="meridian-operate-backdrop min-h-screen w-full text-[var(--v2-ink)] flex flex-col items-center justify-center p-4 sm:p-6 md:p-8 relative overflow-hidden select-none"
          style={{ fontFamily: 'var(--v2-font-sans)' }}
        >
          {/* Top Brand Bar */}
          <div className="w-full max-w-2xl mb-4 flex items-center justify-between px-2 relative z-10">
            <ArcisLogo variant="light" className="h-7 w-auto" />
          </div>

          {/* Main Frosted Glass Card */}
          <div className="meridian-glass relative w-full max-w-2xl rounded-2xl p-8 sm:p-10 flex flex-col items-center text-center z-10">
            {/* Shield Emblem */}
            <div className="relative mb-6 flex items-center justify-center">
              <div className="w-20 h-20 rounded-2xl bg-[var(--v2-accent-soft)] border border-[var(--v2-border-strong)] flex items-center justify-center text-[var(--v2-accent)]">
                <ShieldCheck className="w-11 h-11" />
              </div>
            </div>

            {/* Headline Titles */}
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-[-0.02em] text-[var(--v2-ink)] mb-2">
              Interface Safeguard Activated
            </h1>
            <p className="text-xs sm:text-sm text-[var(--v2-ink-muted)] max-w-lg mb-7 leading-relaxed">
              Arcis client resilience intercepted an unexpected view render anomaly. Your on-chain session has been cleanly isolated to protect interface consistency.
            </p>

            {/* Recovery Action Deck */}
            <div className="w-full flex flex-col sm:flex-row gap-3 mb-8">
              <button
                type="button"
                onClick={this.handleReload}
                className="meridian-cta-btn v2-focus-ring flex-1 py-3 px-5 rounded-full bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white text-xs sm:text-sm font-semibold transition-[background-color,box-shadow] duration-150 flex items-center justify-center gap-2 cursor-pointer group"
              >
                <RefreshCw className="w-4 h-4 transition-transform duration-300 group-hover:rotate-180" />
                <span>Reload</span>
              </button>

              <button
                type="button"
                onClick={this.handleClearCacheAndReload}
                className="v2-focus-ring py-3 px-5 rounded-full bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink)] text-xs sm:text-sm font-medium transition-[background-color,border-color,color] duration-150 flex items-center justify-center gap-2 cursor-pointer group"
                title="Clears stale RPC queries and restarts session"
              >
                <Zap className="w-4 h-4 text-[var(--v2-accent)] transition-transform duration-300 group-hover:scale-110" />
                <span>Purge Cache &amp; Restart</span>
              </button>
            </div>

            {/* Utility Links */}
            <div className="w-full flex items-center justify-between pt-1 pb-4 text-xs text-[var(--v2-ink-muted)] border-b border-[var(--v2-border)]">
              <button
                type="button"
                onClick={this.handleReturnHome}
                className="v2-focus-ring rounded-sm inline-flex items-center gap-1.5 text-sm text-[var(--v2-ink)] hover:text-[var(--v2-accent)] transition-colors cursor-pointer"
              >
                <Home className="w-3.5 h-3.5 text-[var(--v2-ink-muted)]" />
                <span>Return to Safe Hub</span>
              </button>

              <button
                type="button"
                onClick={this.handleReportIssue}
                className="v2-focus-ring rounded-sm inline-flex items-center gap-1.5 hover:text-[var(--v2-accent)] transition-colors cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Report to Arcis Protocol</span>
              </button>
            </div>

            {/* Collapsible Diagnostic Log */}
            <div className="w-full pt-4 text-left">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => this.setState((prev) => ({ showDetails: !prev.showDetails }))}
                  className="v2-focus-ring rounded-sm text-xs text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors flex items-center gap-2 cursor-pointer font-mono"
                >
                  <Terminal className="w-3.5 h-3.5 text-[var(--v2-accent)]" />
                  <span>Error Log</span>
                  {showDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                <button
                  type="button"
                  aria-label="Copy error log"
                  onClick={this.handleCopy}
                  className="v2-focus-ring rounded-sm text-sm text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] transition-colors flex items-center gap-1.5 cursor-pointer font-mono"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-[var(--v2-mainnet-text)]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              {showDetails && (
                <div className="mt-3.5 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] p-4 text-[11px] font-mono text-[var(--v2-ink-muted)] overflow-x-auto max-h-56 select-text relative">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-[var(--v2-border)] text-[10px] text-[var(--v2-ink-subtle)]">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-[var(--v2-danger)]/80 inline-block" />
                      <span className="w-2.5 h-2.5 rounded-full bg-[var(--v2-testnet)]/70 inline-block" />
                      <span className="w-2.5 h-2.5 rounded-full bg-[var(--v2-mainnet)]/80 inline-block" />
                      <span className="ml-2 text-[var(--v2-ink-muted)]">arcis-telemetry://crash-dump.log</span>
                    </div>
                    <span className="v2-tabular">{new Date().toLocaleTimeString()}</span>
                  </div>

                  <div className="text-[var(--v2-danger)] font-semibold mb-2 flex items-start gap-1.5">
                    <span className="shrink-0">&gt;</span>
                    <span>{error?.name || 'Error'}: {error?.message || 'Unknown runtime error'}</span>
                  </div>

                  {error?.stack && (
                    <div className="text-[var(--v2-ink-muted)] text-[10px] whitespace-pre-wrap leading-relaxed mt-1 pl-3 border-l border-[var(--v2-border)]">
                      {error.stack.split('\n').slice(0, 10).join('\n')}
                    </div>
                  )}

                  {this.state.errorInfo?.componentStack && (
                    <div className="mt-3 pt-2 border-t border-[var(--v2-border)] text-[var(--v2-ink-muted)] text-[10px] whitespace-pre-wrap pl-3 border-l border-[var(--v2-accent)]/30">
                      <div className="text-[var(--v2-accent)] font-semibold mb-1">// Component Stack Hierarchy:</div>
                      {this.state.errorInfo.componentStack.split('\n').slice(0, 6).join('\n')}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Subtle Bottom Watermark */}
          <div className="mt-5 text-center text-[12px] font-mono text-[var(--v2-ink-muted)] tracking-wider">
            Arcis Protocol // Decentralized Multi-Chain Stability Mesh
          </div>
        </div>
      )
    }

    return this.props.children
  }
}

/**
 * Isolated Error Boundary for specific tabs, sections or modals.
 * Prevents errors inside a tab from crashing other components.
 */
export function SectionErrorBoundary({
  children,
  title,
  message,
}: {
  children: ReactNode
  title?: string
  message?: string
}) {
  return (
    <GlobalErrorBoundary isSection fallbackTitle={title} fallbackMessage={message}>
      {children}
    </GlobalErrorBoundary>
  )
}

export default GlobalErrorBoundary
