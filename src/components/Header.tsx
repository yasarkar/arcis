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
} from 'lucide-react'
import { PinnedNetworkIcon } from './common/PinnedIcons'
import customLogo from '../assets/Arcis-Icon.svg'
import walletIcon from '../assets/Wallet-Icon.svg'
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
  const { mode, isTestnet, isMainnet, setMode } = useNetworkMode()
  const activeArcKey = getActiveArcKey(mode)
  const activeSolanaKey = isMainnet ? 'Solana' : 'Solana_Devnet'
  const activeExplorerUrl = getArcExplorerUrl(mode)
  const modeEvmChainIds = getEvmChainIdsForMode(mode)

  const { isConnected: isEvmConnected, address: evmAddress, chain: evmChain, chainId: evmChainId, connector } = useAccount()
  const { chains } = useSwitchChain()
  const modeSwitchTargetChain = resolveModeCounterpartChain(evmChainId, mode)
  const [isSwitchingUnsupported, setIsSwitchingUnsupported] = useState(false)

  const switchEvmProviderToChain = async (targetChain: typeof modeSwitchTargetChain) => {
    if (isSwitchingUnsupported) return
    setIsSwitchingUnsupported(true)
    try {
      const provider = typeof (connector as any)?.getProvider === 'function'
        ? await (connector as any).getProvider()
        : (typeof window !== 'undefined' ? (window as any).ethereum : null)
      await ensureNetwork(targetChain, provider)
    } finally {
      setIsSwitchingUnsupported(false)
    }
  }

  const hideNetworkSwitcher = Boolean(isPasskeyConnected || activeAuthSource === 'passkey')

  const handleModeSwitch = (nextMode: NetworkMode) => {
    if (nextMode === mode) return
    if (hideNetworkSwitcher && nextMode === 'mainnet') return
    setMode(nextMode)
    if (isEvmWalletConnected && evmChainId) {
      const targetChain = resolveModeCounterpartChain(evmChainId, nextMode)
      if (targetChain.id !== evmChainId) {
        void switchEvmProviderToChain(targetChain)
      }
    }
  }
  const isEvmWalletConnected = Boolean(isEvmConnected || (walletConnected && activeAuthSource === 'evm'))
  const isUnsupportedNetwork = Boolean(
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
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const isAnyMenuOpen = isCircleMenuOpen || isPasskeyMenuOpen || isEvmMenuOpen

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
    <header
      className={`sticky top-3 ${isAnyMenuOpen ? 'z-[10002]' : 'z-50'
        } px-3 sm:px-6 md:px-8 lg:px-10 xl:px-12 w-full max-w-[1920px] 2xl:max-w-full mx-auto transition-all duration-300`}
      style={{
        zIndex: isAnyMenuOpen ? 10002 : undefined,
      }}
    >
      {/* ── FLOATING GLASS CAPSULE ISLAND (AAVE LUXURY NAV - EXPANDED WIDTH) ── */}
      <div
        className="relative w-full flex items-center justify-between px-4 py-2.5 md:px-8 md:py-3.5 rounded-full transition-all duration-300"
        style={{
          background: 'rgba(16, 18, 30, 0.82)',
          backdropFilter: 'blur(28px)',
          WebkitBackdropFilter: 'blur(28px)',
          border: '1px solid rgba(255, 255, 255, 0.08)',
          boxShadow: '0 0 0 1px rgba(255, 255, 255, 0.04), 0 12px 36px -4px rgba(0, 0, 0, 0.5), 0 2px 8px rgba(0, 0, 0, 0.2)'
        }}
      >
        {/* Brand Logo + Network Environment Switcher — Far Left */}
        <div className="flex items-center justify-start gap-2.5 sm:gap-3 shrink-0 min-w-0 z-10">
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className="flex items-center gap-3 cursor-pointer group focus:outline-none transition-transform active:scale-95"
          >
            <img
              src={customLogo}
              alt="Arcis Logo"
              className="h-8 md:h-9 w-auto object-contain transition-all duration-200 group-hover:brightness-110 group-hover:scale-105"
            />
          </button>

          {/* Direct Testnet / Mainnet Segmented Switcher (hidden during Testnet-only Passkey sessions) */}
          {!hideNetworkSwitcher && (
            <div
              role="group"
              aria-label="Network environment"
              className="flex items-center p-0.5 rounded-full backdrop-blur-xl shrink-0"
              style={{
                background: 'rgba(255, 255, 255, 0.035)',
                border: '1px solid rgba(255, 255, 255, 0.07)',
                boxShadow: 'inset 0 1px 2px rgba(0, 0, 0, 0.25)',
              }}
            >
              <button
                type="button"
                onClick={() => handleModeSwitch('testnet')}
                aria-pressed={isTestnet}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] transition-all duration-200 cursor-pointer whitespace-nowrap"
                style={{
                  fontFamily: 'var(--fonts--space-mono)',
                  fontWeight: isTestnet ? 600 : 400,
                  letterSpacing: '0.4px',
                  color: isTestnet ? 'var(--base-colors--white)' : 'var(--fp-4)',
                  background: isTestnet ? 'rgba(233, 161, 63, 0.16)' : 'transparent',
                  border: isTestnet ? '1px solid rgba(233, 161, 63, 0.4)' : '1px solid transparent',
                }}
              >
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{
                    background: isTestnet ? 'var(--secondary-colors--blockstream-gold)' : 'var(--fp-4)',
                    boxShadow: isTestnet ? '0 0 6px rgba(233, 161, 63, 0.7)' : 'none',
                  }}
                />
                <span>Testnet</span>
              </button>

              <button
                type="button"
                onClick={() => handleModeSwitch('mainnet')}
                aria-pressed={isMainnet}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] transition-all duration-200 cursor-pointer whitespace-nowrap"
                style={{
                  fontFamily: 'var(--fonts--space-mono)',
                  fontWeight: isMainnet ? 600 : 400,
                  letterSpacing: '0.4px',
                  color: isMainnet ? 'var(--base-colors--white)' : 'var(--fp-4)',
                  background: isMainnet ? 'rgba(1, 208, 98, 0.16)' : 'transparent',
                  border: isMainnet ? '1px solid rgba(1, 208, 98, 0.42)' : '1px solid transparent',
                }}
              >
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{
                    background: isMainnet ? 'var(--earned-green)' : 'var(--fp-4)',
                    boxShadow: isMainnet ? '0 0 6px rgba(1, 208, 98, 0.75)' : 'none',
                  }}
                />
                <span>Mainnet</span>
              </button>
            </div>
          )}
        </div>

        {/* Aave Segmented Capsule Navigation — Exact Center */}
        <nav
          className="hidden xl:flex absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 items-center justify-center p-1 rounded-full backdrop-blur-xl z-0 pointer-events-auto"
          style={{
            background: 'rgba(255, 255, 255, 0.035)',
            border: '1px solid rgba(255, 255, 255, 0.06)',
            boxShadow: 'inset 0 1px 2px rgba(0, 0, 0, 0.2)'
          }}
        >
          <div className="flex items-center gap-0.5 2xl:gap-1">
            {tabs.map((tab) => {
              const Icon = tab.icon
              const isActive = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className="relative flex items-center gap-1.5 2xl:gap-2 px-2.5 2xl:px-3.5 py-1.5 rounded-full text-xs transition-all duration-200 cursor-pointer group whitespace-nowrap"
                  style={{
                    fontFamily: 'var(--font-app)',
                    fontWeight: isActive ? 600 : 500,
                    letterSpacing: '0.2px',
                    color: isActive ? '#ffffff' : 'var(--fp-3)',
                    background: isActive
                      ? 'linear-gradient(135deg, rgba(152, 150, 255, 0.2) 0%, rgba(99, 102, 241, 0.25) 100%)'
                      : 'transparent',
                    border: isActive
                      ? '1px solid rgba(152, 150, 255, 0.35)'
                      : '1px solid transparent',
                    boxShadow: isActive
                      ? '0 2px 12px rgba(152, 150, 255, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.15)'
                      : 'none',
                  }}
                  onMouseEnter={e => {
                    if (tab.id === 'history' && walletAddress) {
                      prefetchHistory(walletAddress)
                    }
                    if (!isActive) {
                      e.currentTarget.style.color = '#ffffff'
                      e.currentTarget.style.background = 'rgba(255, 255, 255, 0.06)'
                    }
                  }}
                  onFocus={() => {
                    if (tab.id === 'history' && walletAddress) {
                      prefetchHistory(walletAddress)
                    }
                  }}
                  onMouseLeave={e => {
                    if (!isActive) {
                      e.currentTarget.style.color = 'var(--fp-3)'
                      e.currentTarget.style.background = 'transparent'
                    }
                  }}
                >
                  <Icon
                    className="w-3.5 h-3.5 transition-transform duration-200 group-hover:scale-110"
                    style={{
                      color: isActive ? 'var(--purple-1)' : 'var(--fp-4)',
                      filter: isActive ? 'drop-shadow(0 0 6px rgba(152, 150, 255, 0.5))' : 'none'
                    }}
                  />
                  <span>{tab.label}</span>
                </button>
              )
            })}
          </div>
        </nav>

        {/* Right Utility Actions & Wallet Controls — Far Right */}
        <div className="flex items-center gap-2 md:gap-3 justify-end shrink-0 min-w-0 ml-auto z-10">

          {/* Quick Links */}
          <div className="flex items-center gap-1.5 shrink-0">
            {isTestnet && (
              <button
                type="button"
                onClick={onOpenFaucet}
                className="ub-action-btn flex items-center justify-center gap-1.5 cursor-pointer hover:border-indigo-400/50 hover:text-indigo-200 transition-all shrink-0 px-2.5 3xl:px-3 py-1.5"
                style={{ fontSize: 11 }}
                aria-label="Arc Testnet Faucet"
              >
                <span className="hidden 3xl:inline">Faucet</span>
                <Droplets size={14} style={{ opacity: 0.8 }} />
              </button>
            )}

            <a
              href={activeExplorerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden md:flex ub-action-btn shrink-0 items-center justify-center gap-1.5 px-2.5 3xl:px-3 py-1.5"
              style={{ fontSize: 11 }}
              aria-label="ArcScan Explorer"
            >
              <span className="hidden 3xl:inline">Explorer</span>
              <ExternalLink size={14} style={{ opacity: 0.8 }} />
            </a>
          </div>

          {/* 1. Circle Modular Passkey MSCA Connected State */}
          {isCircleActive && isPasskeyActiveInMode && mscaAddress && (
            <div className={`relative shrink-0 ${isPasskeyMenuOpen ? 'z-[10005]' : ''}`} ref={passkeyMenuRef}>
              <button
                type="button"
                onClick={() => {
                  if (onSelectActiveAuthSource) onSelectActiveAuthSource('passkey')
                  setIsPasskeyMenuOpen((prev) => !prev)
                }}
                className="ub-action-btn primary w-auto shrink-0 px-3 py-1.5"
              >
                <div className="w-3.5 h-3.5 rounded-full overflow-hidden shrink-0">
                  <img src={circleTokenIcon} alt="Circle" className="w-full h-full object-cover" />
                </div>
                <span className="text-xs font-semibold tracking-wide text-white font-mono whitespace-nowrap">
                  {formatDisplayAddress(mscaAddress)}
                </span>
                <ChevronDown
                  size={12}
                  className={`text-white transition-transform duration-200 shrink-0 ${isPasskeyMenuOpen ? 'rotate-180 text-blue-100' : 'opacity-70'
                    }`}
                />
              </button>

              {/* Passkey Dropdown Menu */}
              {isPasskeyMenuOpen && (
                <div
                  className="absolute right-0 top-full mt-2 w-48 rounded-2xl p-1.5 z-[10005] transition-all duration-150 backdrop-blur-2xl shadow-2xl animate-fade-in max-h-[calc(100vh-90px)] overflow-y-auto no-scrollbar"
                  style={{
                    background: 'rgba(13, 17, 28, 0.96)',
                    border: '1px solid rgba(59, 130, 246, 0.25)',
                    boxShadow: '0 20px 40px -10px rgba(0, 0, 0, 0.8), 0 0 24px rgba(59, 130, 246, 0.15)',
                    zIndex: 10005,
                  }}
                >
                  {/* Portfolio Option */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsPasskeyMenuOpen(false)
                      if (onOpenPortfolio) onOpenPortfolio()
                    }}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium text-slate-200 hover:text-white hover:bg-white/[0.08] transition-all cursor-pointer group mt-1"
                  >
                    <div className="flex items-center gap-2.5">
                      <PieChart size={14} className="text-slate-400 group-hover:text-indigo-400 transition-colors shrink-0" />
                      <span className="font-semibold text-slate-100">Portfolio</span>
                    </div>
                  </button>

                  {/* Copy Address */}
                  <button
                    type="button"
                    onClick={() => {
                      void copyToClipboard(mscaAddress, setCopiedMsca, () => setIsPasskeyMenuOpen(false))
                    }}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium text-slate-200 hover:text-white hover:bg-white/[0.08] transition-all cursor-pointer group mt-1"
                  >
                    <div className="flex items-center gap-2.5">
                      {copiedMsca ? (
                        <Check size={14} className="text-emerald-400 shrink-0" />
                      ) : (
                        <Copy size={14} className="text-slate-400 group-hover:text-indigo-400 transition-colors shrink-0" />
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
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium text-slate-200 hover:text-white hover:bg-white/[0.08] transition-all cursor-pointer group"
                  >
                    <div className="flex items-center gap-2.5">
                      <ExternalLink size={14} className="text-slate-400 group-hover:text-indigo-400 transition-colors shrink-0" />
                      <span>View on ArcScan</span>
                    </div>
                  </a>

                  <div className="my-1 border-t border-white/[0.08]" />

                  {/* Log out */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsPasskeyMenuOpen(false)
                      if (onDisconnectPasskey) onDisconnectPasskey()
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 transition-all cursor-pointer group"
                  >
                    <LogOut size={14} className="text-rose-400 group-hover:translate-x-0.5 transition-transform shrink-0" />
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
                type="button"
                onClick={() => {
                  if (onSelectActiveAuthSource) onSelectActiveAuthSource('ucw')
                  setIsCircleMenuOpen((prev) => !prev)
                }}
                className="ub-action-btn primary w-auto shrink-0 px-3 py-1.5"
              >
                <div className="w-3.5 h-3.5 rounded-full overflow-hidden shrink-0">
                  <img src={circleTokenIcon} alt="Circle" className="w-full h-full object-cover" />
                </div>
                <span className="text-xs font-semibold tracking-wide text-white font-mono whitespace-nowrap">
                  {formatDisplayAddress(ucwAddress)}
                </span>
                <ChevronDown
                  size={12}
                  className={`text-white transition-transform duration-200 shrink-0 ${isCircleMenuOpen ? 'rotate-180 text-blue-100' : 'opacity-70'
                    }`}
                />
              </button>

              {/* Circle UCW Dropdown Menu */}
              {isCircleMenuOpen && (
                <div
                  className="absolute right-0 top-full mt-2 w-48 rounded-2xl p-1.5 z-[10005] transition-all duration-150 backdrop-blur-2xl shadow-2xl animate-fade-in max-h-[calc(100vh-90px)] overflow-y-auto no-scrollbar"
                  style={{
                    background: 'rgba(13, 17, 28, 0.96)',
                    border: '1px solid rgba(59, 130, 246, 0.25)',
                    boxShadow: '0 20px 40px -10px rgba(0, 0, 0, 0.8), 0 0 24px rgba(59, 130, 246, 0.15)',
                    zIndex: 10005,
                  }}
                >
                  {/* Portfolio Option */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsCircleMenuOpen(false)
                      if (onOpenPortfolio) onOpenPortfolio()
                    }}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium text-slate-200 hover:text-white hover:bg-white/[0.08] transition-all cursor-pointer group mt-1"
                  >
                    <div className="flex items-center gap-2.5">
                      <PieChart size={14} className="text-slate-400 group-hover:text-indigo-400 transition-colors shrink-0" />
                      <span className="font-semibold text-slate-100">Portfolio</span>
                    </div>
                  </button>

                  {/* Copy Address */}
                  <button
                    type="button"
                    onClick={() => {
                      void copyToClipboard(ucwAddress, setCopiedUcw, () => setIsCircleMenuOpen(false))
                    }}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium text-slate-200 hover:text-white hover:bg-white/[0.08] transition-all cursor-pointer group mt-1"
                  >
                    <div className="flex items-center gap-2.5">
                      {copiedUcw ? (
                        <Check size={14} className="text-slate-400 shrink-0" />
                      ) : (
                        <Copy size={14} className="text-slate-400 group-hover:text-indigo-400 transition-colors shrink-0" />
                      )}
                      <span>{copiedUcw ? 'Copied!' : 'Copy Address'}</span>
                    </div>
                  </button>

                  {/* ArcScan Explorer */}
                  <a
                    href={getExplorerAddressUrl(activeArcKey, ucwAddress, mode)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setIsCircleMenuOpen(false)}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium text-slate-200 hover:text-white hover:bg-white/[0.08] transition-all cursor-pointer group"
                  >
                    <div className="flex items-center gap-2.5">
                      <ExternalLink size={14} className="text-slate-400 group-hover:text-indigo-400 transition-colors shrink-0" />
                      <span>View on ArcScan</span>
                    </div>
                  </a>

                  <div className="my-1 border-t border-white/[0.08]" />

                  {/* Log out */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsCircleMenuOpen(false)
                      if (onDisconnectUcw) onDisconnectUcw()
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 transition-all cursor-pointer group"
                  >
                    <LogOut size={14} className="text-rose-400 group-hover:translate-x-0.5 transition-transform shrink-0" />
                    <span>Log out</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 3. Solana Connected State Badge */}
          {isOtherActive && solana.isConnected && solana.address && (
            <div
              className="flex items-center gap-1.5 rounded-full px-2.5 sm:px-3 py-1.5 transition-all animate-fade-in shrink-0"
              style={{
                background: 'rgba(168, 85, 247, 0.15)',
                border: '1px solid rgba(168, 85, 247, 0.45)',
                boxShadow: '0 2px 12px rgba(168, 85, 247, 0.25)'
              }}
            >
              <PinnedNetworkIcon name="solana" size={14} variant="branded" />
              <button
                type="button"
                onClick={() => {
                  void copyToClipboard(solana.address, setCopiedSol)
                }}
                className="flex items-center gap-1 text-xs font-bold text-purple-200 hover:text-white transition cursor-pointer"
              >
                <span>Sol: {solana.address.slice(0, 4)}...{solana.address.slice(-4)}</span>
                {solana.balance?.sol && (
                  <span className="text-[10px] text-purple-300/90 font-mono font-medium hidden sm:inline ml-0.5 px-1.5 py-0.2 rounded-full bg-purple-500/20 border border-purple-500/30">
                    {solana.balance.isLoading ? '...' : `${solana.balance.sol} SOL`}
                  </span>
                )}
                {copiedSol ? (
                  <span className="text-[10px] text-emerald-400 font-bold ml-0.5">✓</span>
                ) : (
                  <span className="text-[10px] text-purple-400 opacity-60 hover:opacity-100">📋</span>
                )}
              </button>

              <a
                href={getExplorerAddressUrl(activeSolanaKey, solana.address, mode)}
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-400 hover:text-purple-300 p-0.5 transition"
                title="Solana Explorer"
              >
                <ExternalLink size={11} />
              </a>

              <button
                onClick={disconnectSolana}
                className="text-[11px] text-slate-300 hover:text-white bg-slate-800/90 hover:bg-slate-700 px-1.5 sm:px-2 py-0.5 rounded-full transition ml-0.5 cursor-pointer"
                title="Disconnect Solana"
              >
                <span className="hidden sm:inline">Disconnect</span>
                <span className="sm:hidden font-mono text-[10px]">✕</span>
              </button>
            </div>
          )}

          {/* 5. Injective Connected State Badge */}
          {isOtherActive && injective.isConnected && injective.address && (
            <div
              className="flex items-center gap-1.5 rounded-full px-2.5 sm:px-3 py-1.5 transition-all animate-fade-in shrink-0"
              style={{
                background: 'rgba(59, 130, 246, 0.15)',
                border: '1px solid rgba(59, 130, 246, 0.45)',
                boxShadow: '0 2px 12px rgba(59, 130, 246, 0.25)'
              }}
            >
              <PinnedNetworkIcon name="injective" size={14} variant="branded" />
              <button
                type="button"
                onClick={() => {
                  void copyToClipboard(injective.address, setCopiedInj)
                }}
                className="flex items-center gap-1 text-xs font-bold text-blue-200 hover:text-white transition cursor-pointer"
              >
                <span>Inj: {injective.address.slice(0, 4)}...{injective.address.slice(-4)}</span>
                {copiedInj ? (
                  <span className="text-[10px] text-emerald-400 font-bold ml-0.5">✓</span>
                ) : (
                  <span className="text-[10px] text-blue-400 opacity-60 hover:opacity-100">📋</span>
                )}
              </button>

              <a
                href={getExplorerAddressUrl(isMainnet ? 'Injective' : 'Injective_Testnet', injective.address, mode)}
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-400 hover:text-blue-300 p-0.5 transition"
                title="Injective Explorer"
              >
                <ExternalLink size={11} />
              </a>

              <button
                onClick={disconnectInjective}
                className="text-[11px] text-slate-300 hover:text-white bg-slate-800/90 hover:bg-slate-700 px-1.5 sm:px-2 py-0.5 rounded-full transition ml-0.5 cursor-pointer"
                title="Disconnect Injective"
              >
                <span className="hidden sm:inline">Disconnect</span>
                <span className="sm:hidden font-mono text-[10px]">✕</span>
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
                  className="ub-action-btn flex items-center justify-center gap-1.5 shrink-0 px-2.5 3xl:px-3.5 py-1.5 cursor-pointer"
                  aria-label="Connect Wallet"
                  title="Connect Wallet"
                >
                  <Wallet className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden 3xl:inline">Connect Wallet</span>
                </button>
              )
            }

            if (isUnsupportedNetwork) {
              return (
                <button
                  onClick={() => void switchEvmProviderToChain(modeSwitchTargetChain)}
                  disabled={isSwitchingUnsupported}
                  type="button"
                  className="ub-action-btn shrink-0 px-3 py-1.5 cursor-pointer disabled:opacity-70"
                  style={{
                    background: 'rgba(239, 68, 68, 0.15)',
                    borderColor: 'rgba(239, 68, 68, 0.4)',
                    color: '#f87171',
                  }}
                  aria-label="Wrong network"
                  title={`Switch to ${modeSwitchTargetChain.name}`}
                >
                  {isSwitchingUnsupported ? 'Switching...' : '⚠️ Switch Network'}
                </button>
              )
            }

            return (
              <div className={`relative shrink-0 ${isEvmMenuOpen ? 'z-[10005]' : ''}`} ref={evmMenuRef}>
                <button
                  type="button"
                  onClick={() => {
                    if (onSelectActiveAuthSource) onSelectActiveAuthSource('evm')
                    setIsEvmMenuOpen((prev) => !prev)
                  }}
                  className="ub-action-btn gap-2 transition-all duration-200 cursor-pointer select-none shrink-0 px-3 py-1.5"
                >
                  <img src={walletIcon} alt="Wallet Icon" className="w-4 h-4 object-contain shrink-0" />
                  <span className="text-xs font-semibold tracking-wide text-white font-mono whitespace-nowrap">
                    {formatDisplayAddress(effectiveAddress)}
                  </span>
                  <ChevronDown
                    size={12}
                    className={`transition-transform duration-200 shrink-0 ${isEvmMenuOpen ? 'rotate-180 text-white' : 'opacity-70 text-slate-400'
                      }`}
                  />
                </button>

                {/* EVM Custom Dropdown Menu */}
                {isEvmMenuOpen && (
                  <div
                    className="absolute right-0 top-full mt-2 w-48 rounded-2xl p-1.5 z-[10005] transition-all duration-150 backdrop-blur-2xl shadow-2xl animate-fade-in max-h-[calc(100vh-90px)] overflow-y-auto no-scrollbar"
                    style={{
                      background: 'rgba(13, 17, 28, 0.96)',
                      border: '1px solid rgba(99, 102, 241, 0.25)',
                      boxShadow: '0 20px 40px -10px rgba(0, 0, 0, 0.8), 0 0 24px rgba(99, 102, 241, 0.15)',
                      zIndex: 10005,
                    }}
                  >
                    {/* Portfolio Option */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsEvmMenuOpen(false)
                        if (onOpenPortfolio) onOpenPortfolio()
                      }}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium text-slate-200 hover:text-white hover:bg-white/[0.08] transition-all cursor-pointer group mt-1"
                    >
                      <div className="flex items-center gap-2.5">
                        <PieChart size={14} className="text-slate-400 group-hover:text-indigo-400 transition-colors shrink-0" />
                        <span className="font-semibold text-slate-100">Portfolio</span>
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
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium text-slate-200 hover:text-white hover:bg-white/[0.08] transition-all cursor-pointer group"
                    >
                      <div className="flex items-center gap-2.5">
                        {copiedEvm ? (
                          <Check size={14} className="text-emerald-400 shrink-0" />
                        ) : (
                          <Copy size={14} className="text-slate-400 group-hover:text-indigo-400 transition-colors shrink-0" />
                        )}
                        <span>{copiedEvm ? 'Copied!' : 'Copy Address'}</span>
                      </div>
                    </button>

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
                        className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium text-slate-200 hover:text-white hover:bg-white/[0.08] transition-all cursor-pointer group"
                      >
                        <div className="flex items-center gap-2.5">
                          <ExternalLink size={14} className="text-slate-400 group-hover:text-indigo-400 transition-colors shrink-0" />
                          <span>View on Explorer</span>
                        </div>
                      </a>
                    )}

                    <div className="my-1 border-t border-white/[0.08]" />

                    {/* Disconnect */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsEvmMenuOpen(false)
                        if (onDisconnect) onDisconnect()
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 transition-all cursor-pointer group"
                    >
                      <LogOut size={14} className="text-rose-400 group-hover:translate-x-0.5 transition-transform shrink-0" />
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
      <div className="relative flex xl:hidden items-center justify-center mt-2.5 w-full">
        <div className="overflow-x-auto py-1 px-1 w-full no-scrollbar flex justify-start sm:justify-center">
          <nav
            className="flex shrink-0 w-max items-center gap-1 p-1 rounded-full backdrop-blur-xl"
            style={{
              background: 'rgba(16, 18, 30, 0.85)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              boxShadow: '0 4px 16px rgba(0, 0, 0, 0.3)'
            }}
          >
            {tabs.map((tab) => {
              const Icon = tab.icon
              const isActive = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  onTouchStart={() => {
                    if (tab.id === 'history' && walletAddress) {
                      prefetchHistory(walletAddress)
                    }
                  }}
                  onMouseEnter={() => {
                    if (tab.id === 'history' && walletAddress) {
                      prefetchHistory(walletAddress)
                    }
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs transition-all whitespace-nowrap cursor-pointer"
                  style={{
                    fontFamily: 'var(--font-app)',
                    fontWeight: isActive ? 600 : 500,
                    color: isActive ? '#ffffff' : 'var(--fp-3)',
                    background: isActive
                      ? 'linear-gradient(135deg, rgba(152, 150, 255, 0.25) 0%, rgba(99, 102, 241, 0.3) 100%)'
                      : 'transparent',
                    border: isActive ? '1px solid rgba(152, 150, 255, 0.35)' : '1px solid transparent',
                  }}
                >
                  <Icon className="w-3.5 h-3.5" style={{ color: isActive ? 'var(--purple-1)' : 'var(--fp-4)' }} />
                  <span>{tab.label}</span>
                </button>
              )
            })}
          </nav>
        </div>
        {/* Subtle edge fade indicator for horizontal scroll */}
        <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-[#0d111c] to-transparent rounded-r-full" />
      </div>
    </header>
  )
}

export default memo(Header)
