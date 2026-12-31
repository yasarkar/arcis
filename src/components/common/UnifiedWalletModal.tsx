import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, ChevronRight, ExternalLink, Loader2, QrCode, Wallet, X } from 'lucide-react'
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useAccount, useConnect } from 'wagmi'
import { getActiveArcChain } from '../../config/networks/networkRegistry'
import { isSolanaProviderAllowedInMode, isUcwMainnetConfigured } from '../../config/walletAuthPolicy'
import {
  closeWalletModal,
  getIsWalletModalOpen,
  subscribeWalletConfig,
} from '../../config/walletConfigStore'
import { useNetworkMode } from '../../context/NetworkModeContext'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { usePopoverA11y } from '../history/usePopoverA11y'
import { SegmentedModeSwitch } from '../fintech/SegmentedModeSwitch'
import {
  findEip6963Provider,
  useEip6963,
  WALLET_RDNS_MAP,
  type EIP6963ProviderDetail,
} from '../../hooks/useEip6963'
import { useMultiChainWallet } from '../../hooks/useMultiChainWallet'
import { ensureNetwork } from '../../services/chainSwitchService'
import {
  SOLANA_WALLET_INSTALL_URLS,
} from '../../services/solanaWalletStorage'
import type { SolanaWalletProvider } from '../../types/multiChainWallet'
import { isUserCanceledError } from '../../utils/errorNormalizer'
import { PinnedNetworkIcon } from './PinnedIcons'

// Official wallet SVG icons from src/assets/wallets/
import backpackSvg from '../../assets/wallets/backpack.svg'
import binanceSvg from '../../assets/wallets/binance.svg'
import coinbaseSvg from '../../assets/wallets/coinbase.svg'
import metamaskSvg from '../../assets/wallets/metamask.svg'
import okxSvg from '../../assets/wallets/okx.svg'
import phantomSvg from '../../assets/wallets/phantom.svg'
import rabbySvg from '../../assets/wallets/rabby.svg'
import rainbowSvg from '../../assets/wallets/rainbow.svg'
import solflareSvg from '../../assets/wallets/solflare.svg'
import trustSvg from '../../assets/wallets/trust.svg'
import walletconnectSvg from '../../assets/wallets/walletconnect.svg'
import zerionSvg from '../../assets/wallets/zerion.svg'

interface UnifiedWalletModalProps {
  onOpenCircleAuth?: () => void
  defaultTab?: 'evm' | 'solana'
  initialSubView?: 'main' | 'other_wallets'
  forceMobile?: boolean
}

interface ModalWalletItem {
  id: string
  name: string
  icon: React.ReactNode
  isInstalled: boolean
  isNavigation?: boolean
  badgeIcon?: React.ReactNode
  installUrl?: string
}

const STORAGE_LAST_WALLET = 'arcis_last_connected_wallet'

function readStoredRecentWallet(): string | null {
  try {
    return localStorage.getItem(STORAGE_LAST_WALLET) || null
  } catch {
    return null
  }
}

export function resolveWalletKeyFromConnector(connector: any): string | null {
  if (!connector) return null
  const cId = String(connector.id || '').toLowerCase()
  const cRdns = String(connector.rdns || '').toLowerCase()
  const cName = String(connector.name || '').toLowerCase()

  if (cId.includes('walletconnect') || cName.includes('walletconnect')) {
    return 'walletconnect'
  }

  for (const [walletId, rdnsList] of Object.entries(WALLET_RDNS_MAP)) {
    const matchesRdns = rdnsList.some((r) => {
      const lower = r.toLowerCase()
      return cRdns.includes(lower) || cId.includes(lower)
    })
    if (matchesRdns || cId === walletId || cName.includes(walletId)) {
      return walletId
    }
  }

  if (connector.rdns) return String(connector.rdns)
  if (connector.id && cId !== 'injected' && !cId.includes('injected')) return String(connector.id)
  return null
}

export const EVM_WALLET_INSTALL_URLS: Record<string, string> = {
  metamask: 'https://metamask.io/download/',
  okx: 'https://www.okx.com/web3',
  phantom: 'https://phantom.app/download',
  rabby: 'https://rabby.io/',
  coinbase: 'https://www.coinbase.com/wallet',
  binance: 'https://www.binance.com/en/web3wallet',
  trust: 'https://trustwallet.com/download',
  rainbow: 'https://rainbow.me/',
  zerion: 'https://zerion.io/download',
}

/**
 * Detects whether the current browser session is running on a mobile or tablet device.
 * Supports passing a custom User-Agent string for deterministic test coverage.
 */
export function isMobileBrowser(customUserAgent?: string): boolean {
  if (typeof window === 'undefined' && !customUserAgent) return false
  const ua = customUserAgent || (typeof navigator !== 'undefined' ? (navigator.userAgent || navigator.vendor || '') : '')
  const isTouch = typeof navigator !== 'undefined' && navigator.maxTouchPoints && navigator.maxTouchPoints > 1
  return Boolean(
    /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini/i.test(ua) ||
    (Boolean(isTouch) && /Macintosh/.test(ua))
  )
}

/**
 * Returns the mobile deep link / universal link for opening a dApp directly inside
 * the corresponding mobile wallet application.
 */
export function getWalletMobileDeepLink(walletId: string, currentUrl?: string): string | null {
  const fullUrl = currentUrl || (typeof window !== 'undefined' ? window.location.href : 'https://arcis.finance/')
  const urlNoProtocol = fullUrl.replace(/^https?:\/\//i, '')

  switch (walletId) {
    case 'metamask':
      // Official MetaMask Universal Link: https://metamask.app.link/dapp/<url_no_protocol>
      return `https://metamask.app.link/dapp/${urlNoProtocol}`
    case 'phantom':
      // Official Phantom Universal Link: https://phantom.app/ul/browse/<url>?ref=<ref>
      return `https://phantom.app/ul/browse/${encodeURIComponent(fullUrl)}?ref=${encodeURIComponent(fullUrl)}`
    case 'coinbase':
      // Official Coinbase Wallet Universal Link: https://go.cb-w.com/dapp?cb_url=<encoded_url>
      return `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(fullUrl)}`
    case 'trust':
      // Official Trust Wallet Universal Link: https://link.trustwallet.com/open_url?coin_id=60&url=<encoded_url>
      return `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(fullUrl)}`
    case 'rainbow':
      // Official Rainbow Universal Link: https://rainbow.me/ul/v1/navigate?url=<encoded_url>
      return `https://rainbow.me/ul/v1/navigate?url=${encodeURIComponent(fullUrl)}`
    case 'okx':
      // Official OKX Universal Deep Link
      return `https://www.okx.com/download?deeplink=${encodeURIComponent(`okx://wallet/dapp/url?dappUrl=${encodeURIComponent(fullUrl)}`)}`
    case 'solflare':
      // Official Solflare Universal Link: https://solflare.com/ul/v1/browse/<url>?ref=<ref>
      return `https://solflare.com/ul/v1/browse/${encodeURIComponent(fullUrl)}?ref=${encodeURIComponent(fullUrl)}`
    case 'backpack':
      // Official Backpack Universal Link: https://backpack.app/ul/v1/browse/<url>
      return `https://backpack.app/ul/v1/browse/${encodeURIComponent(fullUrl)}`
    default:
      return null
  }
}

/**
 * Triggers mobile deep link navigation or falls back to standard external URL.
 */
export function openMobileWalletDeepLink(walletId: string, fallbackUrl?: string): boolean {
  if (typeof window === 'undefined') return false
  const deepLink = getWalletMobileDeepLink(walletId)
  if (deepLink) {
    try {
      window.location.href = deepLink
      return true
    } catch {
      if (fallbackUrl) {
        window.open(fallbackUrl, '_blank', 'noopener,noreferrer')
        return true
      }
    }
  } else if (fallbackUrl) {
    window.open(fallbackUrl, '_blank', 'noopener,noreferrer')
    return true
  }
  return false
}

/**
 * Normalizes wallet connection errors into user-friendly, clear English messages,
 * preventing raw RPC stack traces, viem internal error codes, or confusing technical jargon.
 */
export function formatWalletConnectError(err: unknown): string {
  if (!err) return ''

  if (isUserCanceledError(err)) {
    return 'Connection request was cancelled in your wallet. Select a wallet to try again.'
  }

  const rawMessage = typeof err === 'string'
    ? err
    : ((err as any)?.shortMessage || (err as any)?.message || (err as any)?.details || String(err))
  const lowMsg = rawMessage.toLowerCase()

  // 1. Pending request in wallet (code -32002)
  const code = (err as any)?.code ?? (err as any)?.cause?.code
  if (
    code === -32002 ||
    lowMsg.includes('already pending') ||
    lowMsg.includes('resource unavailable') ||
    lowMsg.includes('resource not available')
  ) {
    return 'A connection request is already pending in your wallet. Please check your browser extension.'
  }

  // 2. Extension / Provider not detected
  if (
    lowMsg.includes('not found') ||
    lowMsg.includes('not installed') ||
    lowMsg.includes('connectornotfound') ||
    lowMsg.includes('provider not found')
  ) {
    return 'Wallet extension was not detected. Please make sure your wallet is installed and unlocked.'
  }

  // 3. Network / Chain issue
  if (lowMsg.includes('unsupported chain') || lowMsg.includes('wrong network') || lowMsg.includes('chain not supported')) {
    return 'Unsupported network. Please switch to Arc or another supported network.'
  }

  // 4. Clean fallback without technical jargon
  return 'Connection could not be completed. Please ensure your wallet is unlocked and try again.'
}

const WALLET_ROW_CLASS =
  'w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[var(--v2-surface-subtle)]/55 hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] transition-[background-color,border-color,box-shadow] duration-150 cursor-pointer group text-left disabled:opacity-50 disabled:cursor-not-allowed v2-focus-ring'

const WALLET_ICON_FRAME_CLASS =
  'w-9 h-9 rounded-xl flex items-center justify-center bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_1px_2px_rgba(11,26,51,0.06)] shrink-0'

const WALLET_ICON_IMG_CLASS = 'w-6 h-6 rounded-lg object-contain shrink-0'

const BADGE_ACCENT_CLASS =
  'text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] border border-[var(--v2-accent)]/25 whitespace-nowrap'

const BADGE_DETECTED_CLASS =
  'text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--v2-mainnet-soft)] text-[var(--v2-mainnet-text)] border border-[var(--v2-mainnet)]/25 whitespace-nowrap'

const BADGE_INSTALL_CLASS =
  'text-[11px] font-medium text-[var(--v2-ink-muted)] group-hover:text-[var(--v2-ink)] px-2.5 py-0.5 rounded-full bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] group-hover:border-[var(--v2-border-strong)] transition-colors inline-flex items-center gap-1 whitespace-nowrap'

const ICON_BTN_CLASS =
  'w-8 h-8 rounded-full flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors cursor-pointer shrink-0 v2-focus-ring'

// Reusable official wallet icon renderer
function WalletIcon({ src, alt }: { src: string; alt: string }) {
  return (
    <img
      src={src}
      alt={alt}
      className={WALLET_ICON_IMG_CLASS}
      loading="lazy"
    />
  )
}

export const UnifiedWalletModal: React.FC<UnifiedWalletModalProps> = ({
  onOpenCircleAuth,
  defaultTab = 'evm',
  initialSubView = 'main',
  forceMobile,
}) => {
  const isMobile = forceMobile !== undefined ? forceMobile : isMobileBrowser()

  const isOpen = useSyncExternalStore(
    subscribeWalletConfig,
    getIsWalletModalOpen,
    getIsWalletModalOpen
  )

  // Apply background body scroll lock when modal is open
  useBodyScrollLock(isOpen)

  // Default to EVM as requested by the user
  const [activeTab, setActiveTab] = useState<'evm' | 'solana'>(defaultTab)
  const [subView, setSubView] = useState<'main' | 'other_wallets'>(initialSubView)
  const {
    isConnected: isEvmConnected,
    address: evmAddress,
    chainId: evmChainId,
    connector: activeConnector,
  } = useAccount()
  const { connectors, connect, isPending: isEvmPending, error: evmError, reset: resetEvmConnect } = useConnect()
  const { solana, connectSolana, isSolanaInstalled } = useMultiChainWallet()

  const [solanaInstalledState, setSolanaInstalledState] = useState<Record<string, boolean>>({})
  const [solanaConnecting, setSolanaConnecting] = useState<string | null>(null)
  const [solanaError, setSolanaError] = useState<string | null>(null)
  const [connectingWalletKey, setConnectingWalletKey] = useState<string | null>(null)

  // Track recent wallet (null until a wallet has actually been connected)
  const [recentWallet, setRecentWallet] = useState<string | null>(readStoredRecentWallet)
  const pendingWalletKeyRef = useRef<string | null>(null)
  const lastSyncedEvmIdentityRef = useRef<string | null>(null)

  const persistRecentWallet = useCallback((walletKey: string | null) => {
    if (!walletKey) return
    try {
      localStorage.setItem(STORAGE_LAST_WALLET, walletKey)
    } catch (err) {
      console.debug('[UnifiedWalletModal] Failed to persist recent wallet:', err)
    }
    setRecentWallet(walletKey)
  }, [])

  // EIP-6963 Multi-Injected Provider Discovery
  const eip6963Providers = useEip6963()

  // Match announced EIP-6963 providers (conflict-free)
  const metaMaskEip = findEip6963Provider(eip6963Providers, 'metamask')
  const rabbyEip = findEip6963Provider(eip6963Providers, 'rabby')
  const okxEip = findEip6963Provider(eip6963Providers, 'okx')
  const phantomEip = findEip6963Provider(eip6963Providers, 'phantom')
  const coinbaseEip = findEip6963Provider(eip6963Providers, 'coinbase')
  const binanceEip = findEip6963Provider(eip6963Providers, 'binance')
  const trustEip = findEip6963Provider(eip6963Providers, 'trust')
  const rainbowEip = findEip6963Provider(eip6963Providers, 'rainbow')
  const zerionEip = findEip6963Provider(eip6963Providers, 'zerion')

  // Helper to safely check window properties without throwing
  const safeCheck = (fn: () => boolean): boolean => {
    try {
      return typeof window !== 'undefined' && Boolean(fn())
    } catch {
      return false
    }
  }

  // Detect installed EVM extensions safely (EIP-6963 announced providers first, falling back to legacy window flags)
  const hasMetaMask = Boolean(metaMaskEip) || safeCheck(() => (window as any).ethereum?.isMetaMask && !(window as any).ethereum?.isRabby)
  const hasRabby = Boolean(rabbyEip) || safeCheck(() => (window as any).ethereum?.isRabby)
  const hasOkx = Boolean(okxEip) || safeCheck(() => (window as any).okxwallet || (window as any).ethereum?.isOkxWallet)
  const hasPhantomEvm = Boolean(phantomEip) || safeCheck(() => (window as any).phantom?.ethereum)
  const hasCoinbase = Boolean(coinbaseEip) || safeCheck(() => (window as any).coinbaseWalletExtension || (window as any).ethereum?.isCoinbaseWallet)
  const hasBinance = Boolean(binanceEip) || safeCheck(() =>
    (window as any).BinanceChain || (window as any).binance || (window as any).ethereum?.isBinance || (window as any).ethereum?.isBinanceWallet
  )
  const hasTrust = Boolean(trustEip) || safeCheck(() =>
    (window as any).trustwallet || (window as any).ethereum?.isTrust || (window as any).ethereum?.isTrustWallet
  )
  const hasRainbow = Boolean(rainbowEip) || safeCheck(() => (window as any).ethereum?.isRainbow)
  const hasZerion = Boolean(zerionEip) || safeCheck(() => (window as any).zerionWallet || (window as any).ethereum?.isZerion)

  // Sync recent wallet when modal opens; reset subView/mutation state only after pending connect settles
  useEffect(() => {
    if (isOpen) {
      setRecentWallet(readStoredRecentWallet())
      return
    }
    setSubView('main')
    setSolanaError(null)
    if (!isEvmPending) {
      pendingWalletKeyRef.current = null
      resetEvmConnect?.()
    }
  }, [isOpen, isEvmPending, resetEvmConnect])

  useEffect(() => {
    setSubView('main')
    setSolanaError(null)
    resetEvmConnect?.()
  }, [activeTab, resetEvmConnect])

  // Check Solana extension installation when modal opens or tab changes
  useEffect(() => {
    if (!isOpen) return
    let mounted = true
    const providers: SolanaWalletProvider[] = [
      'phantom',
      'solflare',
      'backpack',
      'okx',
      'coinbase',
      'trust',
    ]

    void Promise.all(
      providers.map(async (p) => {
        const installed = await isSolanaInstalled(p)
        return [p, installed] as const
      })
    ).then((results) => {
      if (!mounted) return
      setSolanaInstalledState(Object.fromEntries(results))
    })

    return () => {
      mounted = false
    }
  }, [isOpen, isSolanaInstalled, activeTab])

  // Escape goes back from Other Wallets before closing; traps and restores focus cleanly
  const handleDismiss = useCallback(() => {
    if (subView === 'other_wallets') {
      setSubView('main')
    } else {
      closeWalletModal()
    }
  }, [subView])
  const modalCardRef = usePopoverA11y<HTMLDivElement>(isOpen, handleDismiss)

  const { mode, isMainnet } = useNetworkMode()
  const targetArcChain = getActiveArcChain(mode)

  // Persist recent wallet on EVM connection (covering early modal close and auto-reconnect) and ensure Arc Network
  useEffect(() => {
    if (!isEvmConnected || !evmAddress) {
      lastSyncedEvmIdentityRef.current = null
      return
    }

    const evmIdentity = `${evmAddress.toLowerCase()}:${String((activeConnector as any)?.uid || (activeConnector as any)?.id || '')}`
    const isNewEvmSession = evmIdentity !== lastSyncedEvmIdentityRef.current

    if (pendingWalletKeyRef.current || (activeConnector && isNewEvmSession)) {
      const resolvedKey =
        pendingWalletKeyRef.current || resolveWalletKeyFromConnector(activeConnector)
      if (resolvedKey) {
        pendingWalletKeyRef.current = null
        lastSyncedEvmIdentityRef.current = evmIdentity
        persistRecentWallet(resolvedKey)
      }
    }

    if (isOpen) {
      closeWalletModal()

      if (evmChainId && evmChainId !== targetArcChain.id) {
        void (async () => {
          try {
            const provider = typeof (activeConnector as any)?.getProvider === 'function'
              ? ((await (activeConnector as any).getProvider()) as any)
              : ((window as any)?.ethereum ?? null)
            await ensureNetwork(targetArcChain, provider)
          } catch (err) {
            console.warn('[UnifiedWalletModal] Auto-switch to Arc Network skipped or declined:', err)
          }
        })()
      }
    }
  }, [isOpen, isEvmConnected, evmAddress, evmChainId, activeConnector, targetArcChain, persistRecentWallet])

  const handleEvmConnect = (connector: any, walletKey: string) => {
    pendingWalletKeyRef.current = walletKey
    setConnectingWalletKey(walletKey)
    connect(
      {
        connector,
        chainId: targetArcChain.id,
      },
      {
        onSuccess: async (data: any) => {
          pendingWalletKeyRef.current = null
          persistRecentWallet(walletKey)
          closeWalletModal()

          const connectedChainId = data?.chainId || evmChainId
          if (connectedChainId && connectedChainId !== targetArcChain.id) {
            try {
              const provider = typeof (connector as any)?.getProvider === 'function'
                ? ((await (connector as any).getProvider()) as any)
                : ((window as any)?.ethereum ?? null)
              await ensureNetwork(targetArcChain, provider)
            } catch (err) {
              console.warn('[UnifiedWalletModal] Auto-switch to Arc Network skipped or declined:', err)
            }
          }
        },
        onError: () => {
          pendingWalletKeyRef.current = null
        },
        onSettled: () => {
          setConnectingWalletKey(null)
        },
      }
    )
  }

  const findConnectorForWallet = (walletId: string, eipDetail?: EIP6963ProviderDetail) => {
    if (eipDetail) {
      const rdns = eipDetail.info.rdns.toLowerCase()
      const name = eipDetail.info.name.toLowerCase()
      const match = connectors.find((c) => {
        const cId = c.id.toLowerCase()
        const cRdns = ((c as any).rdns || '').toLowerCase()
        const cName = c.name.toLowerCase()
        return cId === rdns || cRdns === rdns || cName === name
      })
      if (match) return match
    }
    // Fallback to searching connectors by walletId or name
    return connectors.find(
      (c) => c.id.toLowerCase().includes(walletId) || c.name.toLowerCase().includes(walletId)
    )
  }

  const handleEvmWalletClick = (walletId: string) => {
    if (walletId === 'walletconnect') {
      const wcConnector = connectors.find(
        (c) => c.id.toLowerCase().includes('walletconnect') || c.name.toLowerCase().includes('walletconnect')
      )
      if (wcConnector) {
        handleEvmConnect(wcConnector, 'walletconnect')
        return
      }
      const fallback = connectors[0]
      if (fallback) handleEvmConnect(fallback, 'walletconnect')
      return
    }

    // 1. Direct EIP-6963 provider resolution (conflict-free)
    const matchingEip = eip6963Providers.find(
      (p) =>
        p.info.rdns.toLowerCase() === walletId.toLowerCase() ||
        (WALLET_RDNS_MAP[walletId.toLowerCase()] || []).some((r) =>
          p.info.rdns.toLowerCase().includes(r.toLowerCase())
        )
    )

    if (matchingEip) {
      const eipConnector = findConnectorForWallet(walletId, matchingEip)
      if (eipConnector) {
        handleEvmConnect(eipConnector, walletId)
        return
      }
    }

    if (walletId === 'binance') {
      const binanceConnector = connectors.find(
        (c) => c.id.toLowerCase().includes('binance') || c.name.toLowerCase().includes('binance')
      )
      if (binanceConnector) {
        handleEvmConnect(binanceConnector, 'binance')
        return
      }
      const inj = connectors.find((c) => c.id === 'injected') || connectors[0]
      if (inj && hasBinance) {
        handleEvmConnect(inj, 'binance')
        return
      }
      if (!hasBinance && typeof window !== 'undefined') {
        if (isMobile) {
          openMobileWalletDeepLink('binance', EVM_WALLET_INSTALL_URLS.binance)
          return
        }
        window.open(EVM_WALLET_INSTALL_URLS.binance, '_blank')
        return
      }
      if (inj) {
        handleEvmConnect(inj, 'binance')
        return
      }
    }

    if (walletId === 'coinbase') {
      const cbConnector = connectors.find(
        (c) => c.id.toLowerCase().includes('coinbase') || c.name.toLowerCase().includes('coinbase')
      )
      if (cbConnector) {
        handleEvmConnect(cbConnector, 'coinbase')
        return
      }
      if (!hasCoinbase && typeof window !== 'undefined') {
        if (isMobile) {
          openMobileWalletDeepLink('coinbase', EVM_WALLET_INSTALL_URLS.coinbase)
          return
        }
        window.open(EVM_WALLET_INSTALL_URLS.coinbase, '_blank')
        return
      }
      const inj = connectors.find((c) => c.id === 'injected') || connectors[0]
      if (inj) {
        handleEvmConnect(inj, 'coinbase')
        return
      }
    }

    if (walletId === 'trust') {
      const trustConnector = connectors.find(
        (c) => c.id.toLowerCase().includes('trust') || c.name.toLowerCase().includes('trust')
      )
      if (trustConnector) {
        handleEvmConnect(trustConnector, 'trust')
        return
      }
      const inj = connectors.find((c) => c.id === 'injected') || connectors[0]
      if (inj && hasTrust) {
        handleEvmConnect(inj, 'trust')
        return
      }
      if (!hasTrust && typeof window !== 'undefined') {
        if (isMobile) {
          openMobileWalletDeepLink('trust', EVM_WALLET_INSTALL_URLS.trust)
          return
        }
        window.open(EVM_WALLET_INSTALL_URLS.trust, '_blank')
        return
      }
      if (inj) {
        handleEvmConnect(inj, 'trust')
        return
      }
    }

    if (walletId === 'rainbow') {
      const rainbowConnector = connectors.find(
        (c) => c.id.toLowerCase().includes('rainbow') || c.name.toLowerCase().includes('rainbow')
      )
      if (rainbowConnector) {
        handleEvmConnect(rainbowConnector, 'rainbow')
        return
      }
      const inj = connectors.find((c) => c.id === 'injected') || connectors[0]
      if (inj && hasRainbow) {
        handleEvmConnect(inj, 'rainbow')
        return
      }
      if (!hasRainbow && typeof window !== 'undefined') {
        if (isMobile) {
          openMobileWalletDeepLink('rainbow', EVM_WALLET_INSTALL_URLS.rainbow)
          return
        }
        window.open(EVM_WALLET_INSTALL_URLS.rainbow, '_blank')
        return
      }
      if (inj) {
        handleEvmConnect(inj, 'rainbow')
        return
      }
    }

    if (walletId === 'zerion') {
      const zerionConnector = connectors.find(
        (c) => c.id.toLowerCase().includes('zerion') || c.name.toLowerCase().includes('zerion')
      )
      if (zerionConnector) {
        handleEvmConnect(zerionConnector, 'zerion')
        return
      }
      const inj = connectors.find((c) => c.id === 'injected') || connectors[0]
      if (inj && hasZerion) {
        handleEvmConnect(inj, 'zerion')
        return
      }
      if (!hasZerion && typeof window !== 'undefined') {
        if (isMobile) {
          openMobileWalletDeepLink('zerion', EVM_WALLET_INSTALL_URLS.zerion)
          return
        }
        window.open(EVM_WALLET_INSTALL_URLS.zerion, '_blank')
        return
      }
      if (inj) {
        handleEvmConnect(inj, 'zerion')
        return
      }
    }

    if (walletId === 'metamask') {
      const mmConnector = connectors.find(
        (c) => c.id.toLowerCase().includes('metamask') || c.name.toLowerCase().includes('metamask')
      )
      if (mmConnector) {
        handleEvmConnect(mmConnector, 'metamask')
        return
      }
      const inj = connectors.find((c) => c.id === 'injected') || connectors[0]
      if (inj && hasMetaMask) {
        handleEvmConnect(inj, 'metamask')
        return
      }
      if (!hasMetaMask && typeof window !== 'undefined') {
        if (isMobile) {
          openMobileWalletDeepLink('metamask', EVM_WALLET_INSTALL_URLS.metamask)
          return
        }
        window.open(EVM_WALLET_INSTALL_URLS.metamask, '_blank')
        return
      }
      if (inj) {
        handleEvmConnect(inj, 'metamask')
        return
      }
    }

    if (walletId === 'okx') {
      const okxConnector = connectors.find(
        (c) => c.id.toLowerCase().includes('okx') || c.name.toLowerCase().includes('okx')
      )
      if (okxConnector) {
        handleEvmConnect(okxConnector, 'okx')
        return
      }
      const inj = connectors.find((c) => c.id === 'injected') || connectors[0]
      if (inj && hasOkx) {
        handleEvmConnect(inj, 'okx')
        return
      }
      if (!hasOkx && typeof window !== 'undefined') {
        if (isMobile) {
          openMobileWalletDeepLink('okx', EVM_WALLET_INSTALL_URLS.okx)
          return
        }
        window.open(EVM_WALLET_INSTALL_URLS.okx, '_blank')
        return
      }
      if (inj) {
        handleEvmConnect(inj, 'okx')
        return
      }
    }

    if (walletId === 'phantom') {
      const inj = connectors.find((c) => c.id === 'injected') || connectors[0]
      if (inj && hasPhantomEvm) {
        handleEvmConnect(inj, 'phantom')
        return
      }
      if (!hasPhantomEvm && typeof window !== 'undefined') {
        if (isMobile) {
          openMobileWalletDeepLink('phantom', EVM_WALLET_INSTALL_URLS.phantom)
          return
        }
        window.open(EVM_WALLET_INSTALL_URLS.phantom, '_blank')
        return
      }
      if (inj) {
        handleEvmConnect(inj, 'phantom')
        return
      }
    }

    if (walletId === 'rabby') {
      const inj = connectors.find((c) => c.id === 'injected') || connectors[0]
      if (inj && hasRabby) {
        handleEvmConnect(inj, 'rabby')
        return
      }
      if (!hasRabby && typeof window !== 'undefined') {
        if (isMobile) {
          openMobileWalletDeepLink('rabby', EVM_WALLET_INSTALL_URLS.rabby)
          return
        }
        window.open(EVM_WALLET_INSTALL_URLS.rabby, '_blank')
        return
      }
      if (inj) {
        handleEvmConnect(inj, 'rabby')
        return
      }
    }

    // Default / Other wallets
    const genericInj = connectors.find((c) => c.id === 'injected') || connectors[0]
    if (genericInj) {
      handleEvmConnect(genericInj, walletId)
    }
  }

  const handleSolanaConnect = async (provider: SolanaWalletProvider) => {
    setSolanaError(null)
    if (!isSolanaProviderAllowedInMode(provider, mode)) {
      setSolanaError('On Mainnet, only Solflare is supported for Solana Circle Gateway signing.')
      return
    }
    setSolanaConnecting(provider)
    try {
      const res = await connectSolana(provider)
      if (res.success) {
        persistRecentWallet(`solana_${provider}`)
        closeWalletModal()
      } else {
        setSolanaError(res.error || 'Connection failed.')
      }
    } catch (err: any) {
      setSolanaError(err?.message || 'Connection failed.')
    } finally {
      setSolanaConnecting(null)
    }
  }

  const walletConnectItem: ModalWalletItem = useMemo(
    () => ({
      id: 'walletconnect',
      name: 'WalletConnect',
      icon: <WalletIcon src={walletconnectSvg} alt="WalletConnect" />,
      isInstalled: false,
      badgeIcon: isMobile ? (
        <span className={BADGE_ACCENT_CLASS}>
          Universal
        </span>
      ) : (
        <QrCode size={16} className="text-[var(--v2-ink-muted)] group-hover:text-[var(--v2-accent)] transition-colors" aria-hidden="true" />
      ),
    }),
    [isMobile]
  )

  // Helper to render official icon: preference to EIP-6963 announced icon, fallback to bundled SVG
  const renderWalletIcon = (eipDetail?: EIP6963ProviderDetail, fallbackSvg?: string, alt?: string) => {
    if (eipDetail?.info.icon) {
      return (
        <img
          src={eipDetail.info.icon}
          alt={eipDetail.info.name || alt || ''}
          className={WALLET_ICON_IMG_CLASS}
          loading="lazy"
        />
      )
    }
    return <WalletIcon src={fallbackSvg || ''} alt={alt || ''} />
  }

  // Dynamically surface any newly discovered EIP-6963 wallets not in the default list (e.g. Brave, Talisman)
  const additionalEipWallets: ModalWalletItem[] = useMemo(() => {
    const knownRdns = Object.values(WALLET_RDNS_MAP).flat().map((r) => r.toLowerCase())
    return eip6963Providers
      .filter((p) => !knownRdns.some((k) => p.info.rdns.toLowerCase().includes(k)))
      .map((p) => ({
        id: p.info.rdns,
        name: p.info.name,
        icon: (
          <img
            src={p.info.icon}
            alt={p.info.name}
            className={WALLET_ICON_IMG_CLASS}
            loading="lazy"
          />
        ),
        isInstalled: true,
      }))
  }, [eip6963Providers])

  // EVM Primary Wallets List (top-level)
  const evmWallets: ModalWalletItem[] = [
    {
      id: 'metamask',
      name: metaMaskEip?.info.name || 'MetaMask',
      icon: renderWalletIcon(metaMaskEip, metamaskSvg, 'MetaMask'),
      isInstalled: hasMetaMask,
    },
    {
      id: 'okx',
      name: okxEip?.info.name || 'OKX Wallet',
      icon: renderWalletIcon(okxEip, okxSvg, 'OKX Wallet'),
      isInstalled: hasOkx,
    },
    {
      id: 'phantom',
      name: phantomEip?.info.name || 'Phantom',
      icon: renderWalletIcon(phantomEip, phantomSvg, 'Phantom'),
      isInstalled: hasPhantomEvm,
    },
    {
      id: 'rabby',
      name: rabbyEip?.info.name || 'Rabby Wallet',
      icon: renderWalletIcon(rabbyEip, rabbySvg, 'Rabby Wallet'),
      isInstalled: hasRabby,
    },
    ...additionalEipWallets,
    {
      id: 'other',
      name: 'Other Wallets',
      icon: <Wallet size={17} className="text-[var(--v2-accent)]" aria-hidden="true" />,
      isInstalled: false,
      isNavigation: true,
      badgeIcon: <ChevronRight size={16} className="text-[var(--v2-ink-muted)] group-hover:text-[var(--v2-accent)] transition-colors" aria-hidden="true" />,
    },
  ]

  // Secondary Wallets offered under "Other Wallets"
  const otherWallets: ModalWalletItem[] = [
    {
      id: 'coinbase',
      name: coinbaseEip?.info.name || 'Coinbase Wallet',
      icon: renderWalletIcon(coinbaseEip, coinbaseSvg, 'Coinbase Wallet'),
      isInstalled: hasCoinbase,
    },
    {
      id: 'binance',
      name: binanceEip?.info.name || 'Binance Wallet',
      icon: renderWalletIcon(binanceEip, binanceSvg, 'Binance Wallet'),
      isInstalled: hasBinance,
    },
    {
      id: 'trust',
      name: trustEip?.info.name || 'Trust Wallet',
      icon: renderWalletIcon(trustEip, trustSvg, 'Trust Wallet'),
      isInstalled: hasTrust,
    },
    {
      id: 'rainbow',
      name: rainbowEip?.info.name || 'Rainbow',
      icon: renderWalletIcon(rainbowEip, rainbowSvg, 'Rainbow'),
      isInstalled: hasRainbow,
    },
    {
      id: 'zerion',
      name: zerionEip?.info.name || 'Zerion',
      icon: renderWalletIcon(zerionEip, zerionSvg, 'Zerion'),
      isInstalled: hasZerion,
    },
    walletConnectItem,
  ]

  // Solana Wallets List (Expanded with leading wallets)
  const solanaWallets: Array<{
    id: SolanaWalletProvider
    name: string
    icon: React.ReactNode
  }> = [
      {
        id: 'phantom',
        name: 'Phantom',
        icon: <WalletIcon src={phantomSvg} alt="Phantom" />,
      },
      {
        id: 'solflare',
        name: 'Solflare',
        icon: <WalletIcon src={solflareSvg} alt="Solflare" />,
      },
      {
        id: 'backpack',
        name: 'Backpack',
        icon: <WalletIcon src={backpackSvg} alt="Backpack" />,
      },
      {
        id: 'okx',
        name: 'OKX Wallet',
        icon: <WalletIcon src={okxSvg} alt="OKX Wallet" />,
      },
      {
        id: 'coinbase',
        name: 'Coinbase Wallet',
        icon: <WalletIcon src={coinbaseSvg} alt="Coinbase Wallet" />,
      },
      {
        id: 'trust',
        name: 'Trust Wallet',
        icon: <WalletIcon src={trustSvg} alt="Trust Wallet" />,
      },
    ]

  // Priority order for EVM:
  // On mobile: 1) WalletConnect, 2) Recent (if not WC), 3) Detected (installed), 4) Other options, 5) Other Wallets navigation
  // On desktop: 1) Recent, 2) Detected (installed), 3) Install, 4) Navigation (Other Wallets)
  const sortedEvmWallets = useMemo(() => {
    if (isMobile) {
      // Mobile View: WalletConnect is at the very top (#1)
      const nonWcList = evmWallets.filter((w) => w.id !== 'walletconnect' && !w.isNavigation)
      const navItem = evmWallets.find((w) => w.isNavigation)

      const sortedNonWc = [...nonWcList].sort((a, b) => {
        const aRecent = recentWallet === a.id
        const bRecent = recentWallet === b.id
        if (aRecent && !bRecent) return -1
        if (!aRecent && bRecent) return 1

        if (a.isInstalled && !b.isInstalled) return -1
        if (!a.isInstalled && b.isInstalled) return 1

        return 0
      })

      return [walletConnectItem, ...sortedNonWc, ...(navItem ? [navItem] : [])]
    }

    // Desktop View: Standard sorting
    const recentOther = otherWallets.find((w) => w.id === recentWallet)
    const baseList = recentOther
      ? [recentOther, ...evmWallets.filter((w) => w.id !== recentWallet)]
      : evmWallets

    return [...baseList].sort((a, b) => {
      if (a.isNavigation && !b.isNavigation) return 1
      if (!a.isNavigation && b.isNavigation) return -1

      const aRecent = recentWallet === a.id
      const bRecent = recentWallet === b.id
      if (aRecent && !bRecent) return -1
      if (!aRecent && bRecent) return 1

      if (a.isInstalled && !b.isInstalled) return -1
      if (!a.isInstalled && b.isInstalled) return 1

      return 0
    })
  }, [evmWallets, otherWallets, recentWallet, isMobile, walletConnectItem])

  // Priority order for Other Wallets: 1) Recent, 2) Detected, 3) Install / WalletConnect
  const sortedOtherWallets = useMemo(() => {
    const list = isMobile ? otherWallets.filter((w) => w.id !== 'walletconnect') : otherWallets
    return [...list].sort((a, b) => {
      const aRecent = recentWallet === a.id
      const bRecent = recentWallet === b.id
      if (aRecent && !bRecent) return -1
      if (!aRecent && bRecent) return 1

      if (a.isInstalled && !b.isInstalled) return -1
      if (!a.isInstalled && b.isInstalled) return 1

      return 0
    })
  }, [otherWallets, recentWallet, isMobile])

  // Priority order for Solana: 1) Recent, 2) Detected, 3) Install
  // Mainnet exposes only Gateway-verified Solana wallets (Solflare) so unsupported wallets cannot connect.
  const sortedSolanaWallets = useMemo(() => {
    const allowed = solanaWallets.filter((w) => isSolanaProviderAllowedInMode(w.id, mode))
    return [...allowed].sort((a, b) => {
      const aRecent = recentWallet === `solana_${a.id}` || recentWallet === a.id
      const bRecent = recentWallet === `solana_${b.id}` || recentWallet === b.id
      if (aRecent && !bRecent) return -1
      if (!aRecent && bRecent) return 1

      const aInstalled = Boolean(solanaInstalledState[a.id])
      const bInstalled = Boolean(solanaInstalledState[b.id])
      if (aInstalled && !bInstalled) return -1
      if (!aInstalled && bInstalled) return 1

      return 0
    })
  }, [solanaWallets, solanaInstalledState, recentWallet, mode])

  const renderWalletRow = (wallet: ModalWalletItem) => {
    const isConnecting = isEvmPending && connectingWalletKey === wallet.id
    const isRecent = recentWallet === wallet.id
    const isInstalled = wallet.isInstalled
    const installUrl = wallet.installUrl || EVM_WALLET_INSTALL_URLS[wallet.id]

    return (
      <button
        key={wallet.id}
        type="button"
        onClick={() => {
          if (wallet.isNavigation) {
            setSubView('other_wallets')
          } else if (isInstalled || wallet.id === 'walletconnect') {
            handleEvmWalletClick(wallet.id)
          } else if (isMobile) {
            openMobileWalletDeepLink(wallet.id, installUrl)
          } else if (installUrl) {
            window.open(installUrl, '_blank', 'noopener,noreferrer')
          }
        }}
        disabled={isEvmPending}
        className={WALLET_ROW_CLASS}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={
              wallet.isNavigation
                ? 'w-9 h-9 rounded-xl flex items-center justify-center bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] shrink-0'
                : WALLET_ICON_FRAME_CLASS
            }
          >
            {wallet.icon}
          </div>
          <span className="text-sm font-semibold text-[var(--v2-ink)] truncate">
            {wallet.name}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isConnecting ? (
            <Loader2 size={16} className="text-[var(--v2-accent)] animate-spin" aria-label="Connecting" />
          ) : isRecent ? (
            <span className={BADGE_ACCENT_CLASS}>Recent</span>
          ) : isInstalled ? (
            <span className={BADGE_DETECTED_CLASS}>Detected</span>
          ) : wallet.badgeIcon ? (
            wallet.badgeIcon
          ) : isMobile && getWalletMobileDeepLink(wallet.id) ? (
            <span className={`${BADGE_ACCENT_CLASS} inline-flex items-center gap-1`}>
              <span>Open App</span>
              <ExternalLink size={10} aria-hidden="true" />
            </span>
          ) : installUrl ? (
            <span className={BADGE_INSTALL_CLASS}>
              <span>Install</span>
              <ExternalLink size={10} aria-hidden="true" />
            </span>
          ) : null}
        </div>
      </button>
    )
  }

  if (!isOpen) return null

  const ucwMainnetReady = isUcwMainnetConfigured()
  const circleAuthBlockedOnMainnet = isMainnet && !ucwMainnetReady

  const modalContent = (
    <div
      data-arcis-surface="light"
      className="fixed inset-0 z-[10010] flex items-center justify-center p-4 backdrop-blur-md animate-fade-in overscroll-contain touch-none select-text"
      style={{ backgroundColor: 'var(--v2-scrim)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closeWalletModal()
        }
      }}
    >
      <div
        ref={modalCardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="unified-wallet-modal-title"
        tabIndex={-1}
        className="relative w-full max-w-[400px] sm:max-w-[420px] max-h-full overflow-y-auto touch-pan-y modal-unzoom-100 rounded-2xl p-5 sm:p-6 bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.24)] text-[var(--v2-ink)] focus:outline-none animate-scale-in"
        style={{ fontFamily: 'var(--v2-font-sans)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Bar */}
        <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-[var(--v2-border)]">
          <div className="flex items-center gap-2.5 min-w-0">
            {subView === 'other_wallets' ? (
              <button
                type="button"
                onClick={() => setSubView('main')}
                className={ICON_BTN_CLASS}
                aria-label="Back to wallets"
              >
                <ArrowLeft size={16} aria-hidden="true" />
              </button>
            ) : (
              <div className="w-9 h-9 rounded-xl flex items-center justify-center bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] shrink-0">
                <Wallet size={17} aria-hidden="true" />
              </div>
            )}
            <div className="min-w-0">
              <h2
                id="unified-wallet-modal-title"
                className="text-base font-semibold text-[var(--v2-ink)] tracking-[-0.015em] truncate"
              >
                {subView === 'other_wallets' ? 'Other Wallets' : 'Connect Wallet'}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={closeWalletModal}
            className={ICON_BTN_CLASS}
            aria-label="Close"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {/* EVM vs Solana Segmented Switcher (Visible in main view) */}
        {subView === 'main' ? (
          <SegmentedModeSwitch
            surface="light"
            className="mt-4 mb-3.5"
            activeId={activeTab}
            onChange={(id: 'evm' | 'solana') => setActiveTab(id)}
            options={[
              {
                id: 'evm',
                label: 'EVM',
                icon: <PinnedNetworkIcon name="ethereum" size={18} variant="branded" />,
              },
              {
                id: 'solana',
                label: 'Solana',
                icon: <PinnedNetworkIcon name="solana" size={18} variant="branded" />,
              },
            ]}
          />
        ) : (
          <div className="mt-4" />
        )}

        {/* EVM Error Display */}
        {activeTab === 'evm' && evmError && (
          <div
            role="alert"
            className="mb-3 p-3 rounded-xl bg-[var(--v2-danger-soft)] border border-[var(--v2-danger)]/25 flex items-start gap-2 text-[var(--v2-danger)] text-xs leading-snug"
          >
            <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>{formatWalletConnectError(evmError)}</span>
          </div>
        )}

        {/* Solana Error Display */}
        {activeTab === 'solana' && solanaError && (
          <div
            role="alert"
            className="mb-3 p-3 rounded-xl bg-[var(--v2-danger-soft)] border border-[var(--v2-danger)]/25 flex items-start gap-2 text-[var(--v2-danger)] text-xs leading-snug"
          >
            <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>{formatWalletConnectError(solanaError)}</span>
          </div>
        )}

        {/* Solana Already Connected Banner (or Testnet-only pause notice on Mainnet) */}
        {activeTab === 'solana' && solana.isConnected && isSolanaProviderAllowedInMode(solana.providerName, mode) && (
          <div
            role="status"
            className="mb-3 p-3 rounded-2xl bg-[var(--v2-mainnet-soft)] border border-[var(--v2-mainnet)]/25 flex items-center justify-between gap-2 text-xs text-[var(--v2-mainnet-text)]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 size={15} className="text-[var(--v2-mainnet)] shrink-0" aria-hidden="true" />
              <span className="truncate">
                Connected:{' '}
                <strong
                  className="font-semibold v2-tabular"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  {solana.address.slice(0, 4)}...{solana.address.slice(-4)}
                </strong>
              </span>
            </div>
            <button
              type="button"
              onClick={closeWalletModal}
              className="px-3 py-1 rounded-full bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white font-semibold text-xs transition-colors cursor-pointer shrink-0 v2-focus-ring"
            >
              Done
            </button>
          </div>
        )}
        {activeTab === 'solana' && solana.isConnected && !isSolanaProviderAllowedInMode(solana.providerName, mode) && (
          <div
            role="status"
            className="mb-3 p-3 rounded-2xl bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/25 flex items-start gap-2 text-xs text-[var(--v2-testnet)] leading-snug"
          >
            <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Your {solana.providerName} session is paused on Mainnet. Connect Solflare below for Mainnet Solana Unified Balance.
            </span>
          </div>
        )}
        {activeTab === 'solana' && isMainnet && (
          <p className="mb-2.5 px-1 text-xs text-[var(--v2-ink-muted)] leading-snug">
            Mainnet Solana Unified Balance requires Circle Gateway raw message signing, currently supported by Solflare.
          </p>
        )}

        {/* WALLETS LIST */}
        <div className="space-y-1.5 max-h-[300px] overflow-y-auto overscroll-contain pr-0.5">
          {subView === 'other_wallets' ? (
            /* Sub-screen: Other Wallets (Sorted: Recent -> Detected -> Install) */
            sortedOtherWallets.map((wallet) => renderWalletRow(wallet))
          ) : activeTab === 'evm' ? (
            /* Main EVM List (Sorted: Recent -> Detected -> Install -> Other Wallets) */
            sortedEvmWallets.map((wallet) => renderWalletRow(wallet))
          ) : (
            /* Main Solana List (Sorted: Recent -> Detected -> Install) */
            sortedSolanaWallets.map((wallet) => {
              const isInstalled = Boolean(solanaInstalledState[wallet.id])
              const isConnecting = solanaConnecting === wallet.id
              const isRecent = recentWallet === `solana_${wallet.id}` || recentWallet === wallet.id
              const installUrl = SOLANA_WALLET_INSTALL_URLS[wallet.id]

              return (
                <button
                  key={wallet.id}
                  type="button"
                  onClick={() => {
                    if (isInstalled) {
                      void handleSolanaConnect(wallet.id)
                    } else if (isMobile) {
                      openMobileWalletDeepLink(wallet.id, installUrl)
                    } else if (installUrl) {
                      window.open(installUrl, '_blank', 'noopener,noreferrer')
                    }
                  }}
                  disabled={Boolean(solanaConnecting)}
                  className={WALLET_ROW_CLASS}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={WALLET_ICON_FRAME_CLASS}>
                      {wallet.icon}
                    </div>
                    <span className="text-sm font-semibold text-[var(--v2-ink)] truncate">
                      {wallet.name}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {isConnecting ? (
                      <Loader2 size={16} className="text-[var(--v2-accent)] animate-spin" aria-label="Connecting" />
                    ) : isRecent ? (
                      <span className={BADGE_ACCENT_CLASS}>Recent</span>
                    ) : isInstalled ? (
                      <span className={BADGE_DETECTED_CLASS}>Detected</span>
                    ) : isMobile && getWalletMobileDeepLink(wallet.id) ? (
                      <span className={`${BADGE_ACCENT_CLASS} inline-flex items-center gap-1`}>
                        <span>Open App</span>
                        <ExternalLink size={10} aria-hidden="true" />
                      </span>
                    ) : installUrl ? (
                      <span className={BADGE_INSTALL_CLASS}>
                        <span>Install</span>
                        <ExternalLink size={10} aria-hidden="true" />
                      </span>
                    ) : null}
                  </div>
                </button>
              )
            })
          )}
        </div>

        {/* Divider Line: or */}
        <div className="relative flex items-center justify-center my-4">
          <div className="border-t border-[var(--v2-border)] w-full" />
          <span className="bg-[var(--v2-surface-solid)] px-3 text-xs text-[var(--v2-ink-subtle)] lowercase font-medium shrink-0">
            or
          </span>
          <div className="border-t border-[var(--v2-border)] w-full" />
        </div>

        {/* Web2 / Passkey Log In / Sign Up Button (enabled on Mainnet when VITE_CIRCLE_MAINNET_APP_ID is configured) */}
        <button
          type="button"
          disabled={circleAuthBlockedOnMainnet}
          title={
            circleAuthBlockedOnMainnet
              ? 'Circle Email & Passkey wallets are currently Testnet-only. Connect an EVM wallet or Solflare above for Mainnet.'
              : undefined
          }
          onClick={() => {
            if (circleAuthBlockedOnMainnet) return
            closeWalletModal()
            onOpenCircleAuth?.()
          }}
          className={`w-full py-3.5 px-6 rounded-full text-sm font-semibold flex items-center justify-center gap-2 select-none transition-[transform,background-color,box-shadow,color] duration-150 v2-focus-ring ${
            circleAuthBlockedOnMainnet
              ? 'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-subtle)] border border-[var(--v2-border)] cursor-not-allowed'
              : 'meridian-cta-btn bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white shadow-[0_14px_32px_-10px_rgba(11,83,191,0.48)] active:scale-[0.97] cursor-pointer'
          }`}
          aria-label="Log In / Sign Up"
        >
          <span>Log In / Sign Up</span>
          <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
        </button>
        {circleAuthBlockedOnMainnet && (
          <div
            role="status"
            className="mt-2.5 p-2.5 rounded-xl bg-[var(--v2-testnet-soft)] border border-[var(--v2-testnet)]/25 flex items-start gap-2 text-xs text-[var(--v2-testnet)] leading-snug"
          >
            <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Circle Email &amp; Passkey wallets are Testnet-only until Mainnet credentials are enabled. Use an EVM wallet or Solflare above.
            </span>
          </div>
        )}

        {/* Legal Disclaimer */}
        <p className="text-xs text-[var(--v2-ink-subtle)] text-center leading-relaxed mt-4 px-2">
          By connecting a wallet, you agree to Arcis' Terms of Service and Privacy Policy.
        </p>
      </div>
    </div>
  )

  if (typeof document !== 'undefined') {
    return createPortal(modalContent, document.body)
  }

  return modalContent
}

export default UnifiedWalletModal
