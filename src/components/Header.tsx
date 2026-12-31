import { useState, useRef, useEffect, memo } from 'react'
import { requestFullWalletConnect } from '../config/walletConfigStore'
import { useAccount, useSwitchChain } from 'wagmi'
import {
  Wallet,
  ArrowRightLeft,
  ArrowUpRight,
  Globe,
  Coins,
  Clock,
  ExternalLink,
  Layers,
  Droplets,
  Bot,
  Sparkles,
  ChevronDown,
  Copy,
  Check,
  LogOut,
  PieChart,
  X,
  AlertTriangle,
} from 'lucide-react'
import { PinnedNetworkIcon } from './common/PinnedIcons'
import ArcisLogo from './common/ArcisLogo'
import circleTokenIcon from '../assets/Token-Icon/CIRCLE Token.svg'
import {
  getActiveArcKey,
  getArcExplorerUrl,
  getEvmChainIdsForMode,
  getNetworkByChainId,
  resolveModeCounterpartChain,
} from '../config/networks/networkRegistry'
import { ensureNetwork } from '../services/chainSwitchService'
import { useNetworkMode, type NetworkMode } from '../context/NetworkModeContext'
import { getExplorerAddressUrl } from '../config/sendConfig'
import { useMultiChainWallet } from '../hooks/useMultiChainWallet'
import { isAuthSourceAllowedInMode } from '../config/walletAuthPolicy'
import { prefetchHistory } from '../utils/history'
import { formatDisplayAddress } from '../utils/address'

type TabType = 'home' | 'unified' | 'send' | 'swap' | 'bridge' | 'pools' | 'ai-services' | 'history'

interface HeaderProps {
  activeTab: TabType
  setActiveTab: (tab: TabType) => void
  walletConnected: boolean
  walletAddress: string
  onConnect?: () => void
  onDisconnect?: () => void
  isUcwConnected?: boolean
  ucwAddress?: string
  isPasskeyConnected?: boolean
  mscaAddress?: string
  activeAuthSource?: 'passkey' | 'ucw' | 'evm' | null
  onSelectActiveAuthSource?: (source: 'passkey' | 'ucw' | 'evm') => void
  onOpenCircleAuth?: () => void
  onDisconnectUcw?: () => void
  onDisconnectPasskey?: () => void
  onOpenFaucet?: () => void
  isRestoring?: boolean
  onOpenPortfolio?: () => void
  surface?: 'light' | 'dark'
}

export function WalletNetworkModeOption({
  isTestnet,
  onToggle,
}: {
  isTestnet: boolean
  onToggle: () => void
  surface?: 'light' | 'dark'
}) {
  const label = isTestnet ? 'Switch to Mainnet' : 'Switch to Testnet'
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onToggle}
      className="w-full flex items-center gap-2 px-2.5 py-2.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer group rounded-lg text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] v2-focus-ring"
    >
      <Globe
        size={14}
        className="transition-colors shrink-0 text-[var(--v2-ink-muted)] group-hover:text-[var(--v2-accent)]"
      />
      <span>{label}</span>
    </button>
  )
}

// P08: memoized — App passes stable callbacks, so shell re-renders (prefetch
// completions, modal flags, chain prefill) skip the Header subtree. Header
// still updates via its own useAccount/useMultiChainWallet subscriptions.
function Header({
  activeTab,
  setActiveTab,
  walletConnected,
  walletAddress,
  onConnect,
  onDisconnect,
  isUcwConnected,
  ucwAddress,
  isPasskeyConnected,
  mscaAddress,
  activeAuthSource,
  onSelectActiveAuthSource,
  onDisconnectUcw,
  onDisconnectPasskey,
  onOpenFaucet,
  onOpenPortfolio,
}: HeaderProps) {
  const menuPanelClass = 'absolute left-0 right-0 top-full mt-2 w-full rounded-xl p-1.5 z-[10005] transition-[opacity,transform,background-color,border-color,box-shadow] duration-150 bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-lg animate-fade-in max-h-[calc(100vh-90px)] overflow-y-auto no-scrollbar text-[var(--v2-ink)]'
  const menuItemClass = 'w-full flex items-center justify-between px-2.5 py-2.5 rounded-lg text-xs font-medium text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer group v2-focus-ring whitespace-nowrap'
  const menuDividerClass = 'my-1 border-t border-[var(--v2-border)]'
  const menuDangerClass = 'w-full flex items-center gap-2 px-2.5 py-2.5 rounded-lg text-xs font-medium text-[var(--v2-danger)] hover:bg-[var(--v2-danger-soft)] transition-colors cursor-pointer group v2-focus-ring whitespace-nowrap'
  const iconMutedClass = 'text-[var(--v2-ink-muted)] group-hover:text-[var(--v2-accent)] transition-colors shrink-0'
  const { mode, isTestnet, isMainnet, setMode } = useNetworkMode()
  const activeArcKey = getActiveArcKey(mode)
  const activeSolanaKey = isMainnet ? 'Solana' : 'Solana_Devnet'
  const activeExplorerUrl = getArcExplorerUrl(mode)
  const modeEvmChainIds = getEvmChainIdsForMode(mode)

  const { isConnected: isEvmConnected, address: evmAddress, chain: evmChain, chainId: evmChainId, connector } = useAccount()
  const { chains } = useSwitchChain()
  const modeSwitchTargetChain = resolveModeCounterpartChain(evmChainId, mode)
  const [isSwitchingUnsupported, setIsSwitchingUnsupported] = useState(false)
  const [isPendingModeSwitch, setIsPendingModeSwitch] = useState(false)
  const modeSwitchAttemptRef = useRef(0)

  const switchEvmProviderToChain = async (
    targetChain: typeof modeSwitchTargetChain,
    trackModeSwitch = false,
  ) => {
    if (isSwitchingUnsupported) return
    const attemptId = trackModeSwitch ? ++modeSwitchAttemptRef.current : modeSwitchAttemptRef.current
    setIsSwitchingUnsupported(true)
    try {
      const provider = typeof (connector as any)?.getProvider === 'function'
        ? await (connector as any).getProvider()
        : (typeof window !== 'undefined' ? (window as any).ethereum : null)
      const result = await ensureNetwork(targetChain, provider)
      if (trackModeSwitch && !result.success && attemptId === modeSwitchAttemptRef.current) {
        setIsPendingModeSwitch(false)
      }
    } catch (err) {
      console.warn('[Header] Failed to switch EVM network:', err)
      if (trackModeSwitch && attemptId === modeSwitchAttemptRef.current) {
        setIsPendingModeSwitch(false)
      }
    } finally {
      setIsSwitchingUnsupported(false)
    }
  }

  const hideNetworkSwitcher = Boolean(isPasskeyConnected || activeAuthSource === 'passkey')

  const handleModeSwitch = (nextMode: NetworkMode) => {
    if (nextMode === mode) return
    if (hideNetworkSwitcher && nextMode === 'mainnet') return
    if (isEvmWalletConnected && evmChainId) {
      const targetChain = resolveModeCounterpartChain(evmChainId, nextMode)
      if (targetChain.id !== evmChainId) {
        // Keep the wallet pill and open dropdown mounted until the wallet confirms the new mode's chain.
        setIsPendingModeSwitch(true)
        setMode(nextMode)
        void switchEvmProviderToChain(targetChain, true)
        return
      }
    }
    setMode(nextMode)
  }
  const isEvmWalletConnected = Boolean(isEvmConnected || (walletConnected && activeAuthSource === 'evm'))
  useEffect(() => {
    if (!isPendingModeSwitch) return
    if (!isEvmWalletConnected || (evmChainId !== undefined && modeEvmChainIds.includes(evmChainId))) {
      setIsPendingModeSwitch(false)
    }
  }, [isPendingModeSwitch, isEvmWalletConnected, evmChainId, mode])
  const isUnsupportedNetwork = Boolean(
    !isPendingModeSwitch &&
    isEvmWalletConnected &&
    evmChainId &&
    chains.length > 0 &&
    (!chains.some((c) => c.id === evmChainId) || !modeEvmChainIds.includes(evmChainId))
  )

  const { solana, disconnectSolana, injective, disconnectInjective } = useMultiChainWallet()

  // Single-wallet exclusivity: Circle Group (Passkey is Testnet-only; UCW is allowed on Mainnet when configured) vs Other Group
  const isPasskeyActiveInMode = Boolean(isAuthSourceAllowedInMode('passkey', mode) && isPasskeyConnected && mscaAddress)
  const isUcwActiveInMode = Boolean(isAuthSourceAllowedInMode('ucw', mode) && isUcwConnected && ucwAddress)
  const isCircleConnected = isPasskeyActiveInMode || isUcwActiveInMode
  const isOtherConnected = Boolean(isEvmWalletConnected || (solana.isConnected && solana.address) || (injective.isConnected && injective.address))

  // In single-wallet mode, only one group is active and rendered when connected:
  const isCircleActive = isCircleConnected && (!isOtherConnected || activeAuthSource === 'passkey' || activeAuthSource === 'ucw')
  const isOtherActive = isOtherConnected && (!isCircleConnected || activeAuthSource === 'evm')

  // When no wallet is connected, show wallet connect trigger:
  const showOtherGroup = isOtherActive || (!isCircleActive && !isCircleConnected)
  const [copiedMsca, setCopiedMsca] = useState<boolean>(false)
  const [copiedUcw, setCopiedUcw] = useState<boolean>(false)
  const [copiedSol, setCopiedSol] = useState<boolean>(false)
  const [copiedInj, setCopiedInj] = useState<boolean>(false)
  const [copiedEvm, setCopiedEvm] = useState<boolean>(false)
  const [isCircleMenuOpen, setIsCircleMenuOpen] = useState<boolean>(false)
  const [isPasskeyMenuOpen, setIsPasskeyMenuOpen] = useState<boolean>(false)
  const [isEvmMenuOpen, setIsEvmMenuOpen] = useState<boolean>(false)

  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current)
    }
  }, [])

  const copyToClipboard = async (
    text: string,
    setCopied: (val: boolean) => void,
    onSuccessClose?: () => void
  ) => {
    if (!text) return
    try {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current)
      await navigator.clipboard.writeText(text)
      setCopied(true)
      copyTimeoutRef.current = setTimeout(() => {
        setCopied(false)
        if (onSuccessClose) onSuccessClose()
        copyTimeoutRef.current = null
      }, 1200)
    } catch (err) {
      console.warn('Failed to copy to clipboard:', err)
    }
  }

  const circleMenuRef = useRef<HTMLDivElement>(null)
  const passkeyMenuRef = useRef<HTMLDivElement>(null)
  const evmMenuRef = useRef<HTMLDivElement>(null)
  const circleTriggerRef = useRef<HTMLButtonElement>(null)
  const passkeyTriggerRef = useRef<HTMLButtonElement>(null)
  const evmTriggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (circleMenuRef.current && !circleMenuRef.current.contains(event.target as Node)) {
        setIsCircleMenuOpen(false)
      }
      if (passkeyMenuRef.current && !passkeyMenuRef.current.contains(event.target as Node)) {
        setIsPasskeyMenuOpen(false)
      }
      if (evmMenuRef.current && !evmMenuRef.current.contains(event.target as Node)) {
        setIsEvmMenuOpen(false)
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      if (isPasskeyMenuOpen) {
        setIsPasskeyMenuOpen(false)
        passkeyTriggerRef.current?.focus()
      } else if (isCircleMenuOpen) {
        setIsCircleMenuOpen(false)
        circleTriggerRef.current?.focus()
      } else if (isEvmMenuOpen) {
        setIsEvmMenuOpen(false)
        evmTriggerRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isPasskeyMenuOpen, isCircleMenuOpen, isEvmMenuOpen])

  const isAnyMenuOpen = isCircleMenuOpen || isPasskeyMenuOpen || isEvmMenuOpen
  const [isScrolled, setIsScrolled] = useState<boolean>(false)

  useEffect(() => {
    if (typeof window === 'undefined') {
      setIsScrolled(false)
      return
    }
    const syncScroll = () => {
      setIsScrolled(window.scrollY > 4)
    }
    syncScroll()
    window.addEventListener('scroll', syncScroll, { passive: true })
    return () => window.removeEventListener('scroll', syncScroll)
  }, [])

  const tabs = [
    { id: 'home' as const, label: 'Overview', icon: Sparkles },
    { id: 'unified' as const, label: 'Unified Balance', icon: Coins },
    { id: 'send' as const, label: 'Send', icon: ArrowUpRight },
    { id: 'swap' as const, label: 'Swap', icon: ArrowRightLeft },
    { id: 'bridge' as const, label: 'Bridge', icon: Globe },
    { id: 'pools' as const, label: isMainnet ? 'Earn & Borrow' : 'Pools', icon: Layers },
    { id: 'ai-services' as const, label: 'AI Services', icon: Bot },
    { id: 'history' as const, label: 'History', icon: Clock },
  ]

  return (
    <>
    <header
      className={`fixed top-0 left-0 right-0 ${isAnyMenuOpen ? 'z-[10002]' : 'z-50'} w-full transition-[background-color,border-color,box-shadow,backdrop-filter] duration-200 ease-out ${
        isScrolled
          ? 'bg-white/84 backdrop-blur-xl border-b border-[var(--v2-border)] shadow-[0_8px_28px_-16px_rgba(11,26,51,0.18)]'
          : 'bg-transparent border-b border-transparent'
      }`}
      style={{
        zIndex: isAnyMenuOpen ? 10002 : undefined,
      }}
    >
      {/* ── Header Container ── */}
      <div className="relative w-full px-4 sm:px-6 lg:px-8 h-16 grid grid-cols-[auto_1fr_auto] items-center gap-2 sm:gap-4">
        {/* Brand Logo — Far Left */}
        <div className="flex items-center justify-start gap-2.5 sm:gap-3 shrink-0 min-w-0 z-10">
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className="flex items-center gap-3 cursor-pointer group transition-transform active:scale-95 v2-focus-ring rounded-md"
            aria-label="Arcis Overview"
          >
            <ArcisLogo className="h-7 md:h-8 w-auto" />
          </button>
        </div>

        {/* Navigation — Light text-first bar */}
        <nav
          className="hidden xl:flex justify-self-center min-w-0 items-center gap-1"
          aria-label="Primary navigation"
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                onMouseEnter={() => {
                  if (tab.id === 'history' && walletAddress) prefetchHistory(walletAddress)
                }}
                onFocus={() => {
                  if (tab.id === 'history' && walletAddress) prefetchHistory(walletAddress)
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`px-3 py-1.5 rounded-full text-[13px] transition-colors whitespace-nowrap cursor-pointer v2-focus-ring ${
                  isActive
                    ? 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] font-semibold'
                    : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-accent-soft)]/60 font-medium'
                }`}
              >
                {tab.label}
              </button>
            )
          })}
        </nav>

        {/* Right Utility Actions & Wallet Controls — Far Right */}
        <div className="flex items-center gap-2 md:gap-2.5 justify-end shrink-0 min-w-0 z-10 col-start-3 justify-self-end">

          {/* Quick Links */}
          <div className="flex items-center gap-1.5 shrink-0">
            {isTestnet && (
              <button
                type="button"
                onClick={onOpenFaucet}
                className="flex items-center justify-center cursor-pointer rounded-lg border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors shrink-0 w-8 h-8 v2-focus-ring"
                title="Faucet — Arc Testnet"
                aria-label="Faucet — Arc Testnet"
              >
                <Droplets size={14} aria-hidden="true" style={{ opacity: 0.9 }} />
              </button>
            )}

            <a
              href={activeExplorerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden sm:flex shrink-0 items-center justify-center rounded-lg border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors w-8 h-8 v2-focus-ring"
              title={isMainnet ? 'Explorer — Arc Explorer' : 'Explorer — ArcScan'}
              aria-label={isMainnet ? 'Explorer — Arc Explorer' : 'Explorer — ArcScan'}
            >
              <ExternalLink size={14} aria-hidden="true" style={{ opacity: 0.9 }} />
            </a>
          </div>

          {/* 1. Circle Modular Passkey MSCA Connected State */}
          {isCircleActive && isPasskeyActiveInMode && mscaAddress && (
            <div className={`relative shrink-0 ${isPasskeyMenuOpen ? 'z-[10005]' : ''}`} ref={passkeyMenuRef}>
              <button
                ref={passkeyTriggerRef}
                type="button"
                aria-expanded={isPasskeyMenuOpen}
                aria-controls="passkey-wallet-menu"
                onClick={() => {
                  if (onSelectActiveAuthSource) onSelectActiveAuthSource('passkey')
                  setIsPasskeyMenuOpen((prev) => !prev)
                }}
                className="flex items-center gap-2 shrink-0 rounded-lg border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink)] px-3 py-1.5 transition-colors cursor-pointer v2-focus-ring"
              >
                <div className="w-3.5 h-3.5 rounded-full overflow-hidden shrink-0">
                  <img src={circleTokenIcon} alt="Circle" className="w-full h-full object-cover" />
                </div>
                <span className="text-xs font-semibold tracking-wide font-mono whitespace-nowrap text-[var(--v2-ink)]">
                  {formatDisplayAddress(mscaAddress)}
                </span>
                <ChevronDown
                  size={12}
                  className={`transition-transform duration-200 shrink-0 text-[var(--v2-ink-muted)] ${isPasskeyMenuOpen ? 'rotate-180' : 'opacity-70'}`}
                />
              </button>

              {/* Passkey Dropdown Menu */}
              {isPasskeyMenuOpen && (
                <div
                  id="passkey-wallet-menu"
                  className={menuPanelClass}
                  style={{ zIndex: 10005 }}
                >
                  {/* Portfolio Option */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsPasskeyMenuOpen(false)
                      if (onOpenPortfolio) onOpenPortfolio()
                    }}
                    className={`${menuItemClass} mt-0.5`}
                  >
                    <div className="flex items-center gap-2">
                      <PieChart size={14} className={iconMutedClass} />
                      <span className="font-semibold">Portfolio</span>
                    </div>
                  </button>

                  {/* Copy Address */}
                  <button
                    type="button"
                    onClick={() => {
                      void copyToClipboard(mscaAddress, setCopiedMsca, () => setIsPasskeyMenuOpen(false))
                    }}
                    className={menuItemClass}
                  >
                    <div className="flex items-center gap-2">
                      {copiedMsca ? (
                        <Check size={14} className="text-[var(--v2-mainnet-text)] shrink-0" />
                      ) : (
                        <Copy size={14} className={iconMutedClass} />
                      )}
                      <span>{copiedMsca ? 'Copied!' : 'Copy Address'}</span>
                    </div>
                  </button>

                  {/* ArcScan Explorer */}
                  <a
                    href={getExplorerAddressUrl(activeArcKey, mscaAddress, mode)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setIsPasskeyMenuOpen(false)}
                    className={menuItemClass}
                  >
                    <div className="flex items-center gap-2">
                      <ExternalLink size={14} className={iconMutedClass} />
                      <span>View on ArcScan</span>
                    </div>
                  </a>

                  <div className={menuDividerClass} />

                  {/* Log out */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsPasskeyMenuOpen(false)
                      if (onDisconnectPasskey) onDisconnectPasskey()
                    }}
                    className={menuDangerClass}
                  >
                    <LogOut size={14} className="shrink-0 group-hover:translate-x-0.5 transition-transform" />
                    <span>Log out</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 2. Circle UCW Connected State */}
          {isCircleActive && isUcwActiveInMode && ucwAddress && (
            <div className={`relative shrink-0 ${isCircleMenuOpen ? 'z-[10005]' : ''}`} ref={circleMenuRef}>
              <button
                ref={circleTriggerRef}
                type="button"
                aria-expanded={isCircleMenuOpen}
                aria-controls="circle-wallet-menu"
                onClick={() => {
                  if (onSelectActiveAuthSource) onSelectActiveAuthSource('ucw')
                  setIsCircleMenuOpen((prev) => !prev)
                }}
                className="flex items-center gap-2 shrink-0 rounded-lg border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink)] px-3 py-1.5 transition-colors cursor-pointer v2-focus-ring"
              >
                <div className="w-3.5 h-3.5 rounded-full overflow-hidden shrink-0">
                  <img src={circleTokenIcon} alt="Circle" className="w-full h-full object-cover" />
                </div>
                <span className="text-xs font-semibold tracking-wide font-mono whitespace-nowrap text-[var(--v2-ink)]">
                  {formatDisplayAddress(ucwAddress)}
                </span>
                <ChevronDown
                  size={12}
                  className={`transition-transform duration-200 shrink-0 text-[var(--v2-ink-muted)] ${isCircleMenuOpen ? 'rotate-180' : 'opacity-70'}`}
                />
              </button>

              {/* Circle UCW Dropdown Menu */}
              {isCircleMenuOpen && (
                <div
                  id="circle-wallet-menu"
                  className={menuPanelClass}
                  style={{ zIndex: 10005 }}
                >
                  {/* Portfolio Option */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsCircleMenuOpen(false)
                      if (onOpenPortfolio) onOpenPortfolio()
                    }}
                    className={`${menuItemClass} mt-0.5`}
                  >
                    <div className="flex items-center gap-2">
                      <PieChart size={14} className={iconMutedClass} />
                      <span className="font-semibold">Portfolio</span>
                    </div>
                  </button>

                  {/* Copy Address */}
                  <button
                    type="button"
                    onClick={() => {
                      void copyToClipboard(ucwAddress, setCopiedUcw, () => setIsCircleMenuOpen(false))
                    }}
                    className={menuItemClass}
                  >
                    <div className="flex items-center gap-2">
                      {copiedUcw ? (
                        <Check size={14} className="text-[var(--v2-mainnet-text)] shrink-0" />
                      ) : (
                        <Copy size={14} className={iconMutedClass} />
                      )}
                      <span>{copiedUcw ? 'Copied!' : 'Copy Address'}</span>
                    </div>
                  </button>

                  {/* Network Mode Toggle (above View on ArcScan) */}
                  {!hideNetworkSwitcher && (
                    <WalletNetworkModeOption
                      isTestnet={isTestnet}
                      onToggle={() => handleModeSwitch(isTestnet ? 'mainnet' : 'testnet')}
                    />
                  )}

                  {/* ArcScan Explorer */}
                  <a
                    href={getExplorerAddressUrl(activeArcKey, ucwAddress, mode)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setIsCircleMenuOpen(false)}
                    className={menuItemClass}
                  >
                    <div className="flex items-center gap-2">
                      <ExternalLink size={14} className={iconMutedClass} />
                      <span>View on ArcScan</span>
                    </div>
                  </a>

                  <div className={menuDividerClass} />

                  {/* Log out */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsCircleMenuOpen(false)
                      if (onDisconnectUcw) onDisconnectUcw()
                    }}
                    className={menuDangerClass}
                  >
                    <LogOut size={14} className="shrink-0 group-hover:translate-x-0.5 transition-transform" />
                    <span>Log out</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 3. Solana Connected State Badge */}
          {isOtherActive && solana.isConnected && solana.address && (
            <div className="flex items-center gap-1.5 rounded-full px-2.5 sm:px-3 py-1.5 animate-fade-in shrink-0 bg-[var(--v2-surface-solid)] border border-[var(--v2-border-strong)] shadow-sm text-[var(--v2-ink)]">
              <PinnedNetworkIcon name="solana" size={14} variant="branded" />
              <button
                type="button"
                aria-label={copiedSol ? 'Solana address copied' : 'Copy Solana address'}
                onClick={() => {
                  void copyToClipboard(solana.address, setCopiedSol)
                }}
                className="flex items-center gap-1 text-xs font-bold transition-colors cursor-pointer text-[var(--v2-ink)] hover:text-[var(--v2-accent)] v2-focus-ring rounded-sm"
              >
                <span>Sol: {solana.address.slice(0, 4)}...{solana.address.slice(-4)}</span>
                {solana.balance?.sol && (
                  <span className="text-[10px] font-mono font-medium hidden sm:inline ml-0.5 px-1.5 py-0.5 rounded-full text-[var(--v2-accent)] bg-[var(--v2-accent-soft)] border border-[var(--v2-border)]">
                    {solana.balance.isLoading ? '...' : `${solana.balance.sol} SOL`}
                  </span>
                )}
                {copiedSol ? (
                  <Check size={12} aria-hidden="true" className="text-[var(--v2-mainnet-text)] ml-0.5 shrink-0" />
                ) : (
                  <Copy size={12} aria-hidden="true" className="text-[var(--v2-ink-muted)] ml-0.5 shrink-0" />
                )}
              </button>

              <a
                href={getExplorerAddressUrl(activeSolanaKey, solana.address, mode)}
                target="_blank"
                rel="noopener noreferrer"
                className="p-0.5 transition-colors text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] v2-focus-ring rounded-sm"
                aria-label="Solana Explorer"
                title="Solana Explorer"
              >
                <ExternalLink size={11} aria-hidden="true" />
              </a>

              <button
                type="button"
                onClick={disconnectSolana}
                className="text-[11px] px-1.5 sm:px-2 py-0.5 rounded-full transition-colors ml-0.5 cursor-pointer inline-flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-danger)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-danger-soft)] v2-focus-ring"
                aria-label="Disconnect Solana"
                title="Disconnect Solana"
              >
                <span className="hidden sm:inline">Disconnect</span>
                <X size={11} aria-hidden="true" className="sm:hidden" />
              </button>
            </div>
          )}

          {/* 5. Injective Connected State Badge */}
          {isOtherActive && injective.isConnected && injective.address && (
            <div className="flex items-center gap-1.5 rounded-full px-2.5 sm:px-3 py-1.5 animate-fade-in shrink-0 bg-[var(--v2-surface-solid)] border border-[var(--v2-border-strong)] shadow-sm text-[var(--v2-ink)]">
              <PinnedNetworkIcon name="injective" size={14} variant="branded" />
              <button
                type="button"
                aria-label={copiedInj ? 'Injective address copied' : 'Copy Injective address'}
                onClick={() => {
                  void copyToClipboard(injective.address, setCopiedInj)
                }}
                className="flex items-center gap-1 text-xs font-bold transition-colors cursor-pointer text-[var(--v2-ink)] hover:text-[var(--v2-accent)] v2-focus-ring rounded-sm"
              >
                <span>Inj: {injective.address.slice(0, 4)}...{injective.address.slice(-4)}</span>
                {copiedInj ? (
                  <Check size={12} aria-hidden="true" className="text-[var(--v2-mainnet-text)] ml-0.5 shrink-0" />
                ) : (
                  <Copy size={12} aria-hidden="true" className="text-[var(--v2-ink-muted)] ml-0.5 shrink-0" />
                )}
              </button>

              <a
                href={getExplorerAddressUrl(isMainnet ? 'Injective' : 'Injective_Testnet', injective.address, mode)}
                target="_blank"
                rel="noopener noreferrer"
                className="p-0.5 transition-colors text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] v2-focus-ring rounded-sm"
                aria-label="Injective Explorer"
                title="Injective Explorer"
              >
                <ExternalLink size={11} aria-hidden="true" />
              </a>

              <button
                type="button"
                onClick={disconnectInjective}
                className="text-[11px] px-1.5 sm:px-2 py-0.5 rounded-full transition-colors ml-0.5 cursor-pointer inline-flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-danger)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-danger-soft)] v2-focus-ring"
                aria-label="Disconnect Injective"
                title="Disconnect Injective"
              >
                <span className="hidden sm:inline">Disconnect</span>
                <X size={11} aria-hidden="true" className="sm:hidden" />
              </button>
            </div>
          )}

          {/* Connect Wallet Button (Unified Multi-Chain Modal Support) */}
          {showOtherGroup && (() => {
            const effectiveAddress = evmAddress || (activeAuthSource === 'evm' ? walletAddress : '')
            if (!isEvmWalletConnected || !effectiveAddress) {
              // If Solana or Injective is connected as the active other wallet, don't show another connect trigger
              if (isOtherActive && (solana.isConnected || injective.isConnected)) {
                return null
              }
              return (
                <button
                  onClick={() => {
                    if (onConnect) {
                      onConnect()
                    } else {
                      void requestFullWalletConnect()
                    }
                  }}
                  type="button"
                  className="flex items-center justify-center gap-1.5 shrink-0 rounded-full bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white text-xs font-semibold px-3 sm:px-4 py-1.5 shadow-[0_8px_18px_-8px_rgba(11,83,191,0.5)] transition-colors cursor-pointer v2-focus-ring"
                  aria-label="Connect Wallet"
                  title="Connect Wallet"
                >
                  <Wallet className="w-3.5 h-3.5 shrink-0" />
                  <span className="inline">Connect Wallet</span>
                </button>
              )
            }

            if (isUnsupportedNetwork) {
              return (
                <button
                  onClick={() => void switchEvmProviderToChain(modeSwitchTargetChain)}
                  disabled={isSwitchingUnsupported}
                  type="button"
                  className="shrink-0 rounded-lg border border-[var(--v2-danger)]/35 bg-[var(--v2-danger-soft)] text-[var(--v2-danger)] text-xs font-semibold px-3 py-1.5 cursor-pointer disabled:opacity-70 v2-focus-ring"
                  aria-label="Switch network"
                  title={`Switch to ${modeSwitchTargetChain.name}`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <AlertTriangle size={13} aria-hidden="true" />
                    <span>Switch Network</span>
                  </span>
                </button>
              )
            }

            return (
              <div className={`relative shrink-0 ${isEvmMenuOpen ? 'z-[10005]' : ''}`} ref={evmMenuRef}>
                <button
                  ref={evmTriggerRef}
                  type="button"
                  aria-expanded={isEvmMenuOpen}
                  aria-controls="evm-wallet-menu"
                  onClick={() => {
                    if (onSelectActiveAuthSource) onSelectActiveAuthSource('evm')
                    setIsEvmMenuOpen((prev) => !prev)
                  }}
                  className="group flex items-center gap-2 transition-colors cursor-pointer select-none shrink-0 rounded-lg border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] hover:border-[var(--v2-border-strong)] px-3 py-1.5 v2-focus-ring"
                >
                  <Wallet className={`w-4 h-4 ${iconMutedClass}`} aria-hidden="true" />
                  <span className="text-xs font-semibold tracking-wide font-mono whitespace-nowrap text-[var(--v2-ink)]">
                    {formatDisplayAddress(effectiveAddress)}
                  </span>
                  <ChevronDown
                    size={12}
                    className={`transition-transform duration-200 shrink-0 ${isEvmMenuOpen ? 'rotate-180 text-[var(--v2-ink)]' : 'text-[var(--v2-ink-muted)]'}`}
                  />
                </button>

                {/* EVM Custom Dropdown Menu */}
                {isEvmMenuOpen && (
                  <div
                    id="evm-wallet-menu"
                    className={menuPanelClass}
                    style={{ zIndex: 10005 }}
                  >
                    {/* Portfolio Option */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsEvmMenuOpen(false)
                        if (onOpenPortfolio) onOpenPortfolio()
                      }}
                      className={`${menuItemClass} mt-0.5`}
                    >
                      <div className="flex items-center gap-2">
                        <PieChart size={14} className={iconMutedClass} />
                        <span className="font-semibold">Portfolio</span>
                      </div>
                    </button>

                    {/* Copy Address */}
                    <button
                      type="button"
                      onClick={() => {
                        if (effectiveAddress) {
                          void copyToClipboard(effectiveAddress, setCopiedEvm, () => setIsEvmMenuOpen(false))
                        }
                      }}
                      className={menuItemClass}
                    >
                      <div className="flex items-center gap-2">
                        {copiedEvm ? (
                          <Check size={14} className="text-[var(--v2-mainnet-text)] shrink-0" />
                        ) : (
                          <Copy size={14} className={iconMutedClass} />
                        )}
                        <span>{copiedEvm ? 'Copied!' : 'Copy Address'}</span>
                      </div>
                    </button>

                    {/* Network Mode Toggle (above View on Explorer) */}
                    {!hideNetworkSwitcher && (
                      <WalletNetworkModeOption
                        isTestnet={isTestnet}
                        onToggle={() => handleModeSwitch(isTestnet ? 'mainnet' : 'testnet')}
                      />
                    )}

                    {/* Explorer Link */}
                    {effectiveAddress && (
                      <a
                        href={getExplorerAddressUrl(
                          (evmChainId && getNetworkByChainId(evmChainId)?.key) || evmChain?.name || activeArcKey,
                          effectiveAddress,
                          mode
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => setIsEvmMenuOpen(false)}
                        className={menuItemClass}
                      >
                        <div className="flex items-center gap-2">
                          <ExternalLink size={14} className={iconMutedClass} />
                          <span>View on Explorer</span>
                        </div>
                      </a>
                    )}

                    <div className={menuDividerClass} />

                    {/* Disconnect */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsEvmMenuOpen(false)
                        if (onDisconnect) onDisconnect()
                      }}
                      className={menuDangerClass}
                    >
                      <LogOut size={14} className="shrink-0 group-hover:translate-x-0.5 transition-transform" />
                      <span>Disconnect</span>
                    </button>
                  </div>
                )}
              </div>
            )
          })()}

        </div>
      </div>

      {/* Mobile & Zoom Navigation Bar (below header on screens < xl or high zoom) */}
      <div className="relative flex xl:hidden items-center w-full bg-transparent">
        {/* mx-auto centers when space allows without clipping the left tab on overflow */}
        <div className="overflow-x-auto py-2 px-4 pr-10 md:px-6 w-full no-scrollbar flex">
          <nav className="flex shrink-0 w-max mx-auto items-center gap-1" aria-label="Mobile navigation">
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  onTouchStart={() => {
                    if (tab.id === 'history' && walletAddress) prefetchHistory(walletAddress)
                  }}
                  onMouseEnter={() => {
                    if (tab.id === 'history' && walletAddress) prefetchHistory(walletAddress)
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`px-3 py-1.5 rounded-full text-xs transition-colors whitespace-nowrap cursor-pointer v2-focus-ring ${
                    isActive
                      ? 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] font-semibold'
                      : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-white/60 font-medium'
                  }`}
                >
                  {tab.label}
                </button>
              )
            })}
          </nav>
        </div>
        {/* Subtle edge fade indicator for horizontal scroll */}
        <div
          aria-hidden="true"
          className="pointer-events-none md:hidden absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-[var(--v2-canvas)] to-transparent"
        />
      </div>
    </header>
    <div aria-hidden="true" className="h-[108px] xl:h-16 shrink-0" />
    </>
  )
}

export default memo(Header)
