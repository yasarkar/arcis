import React, { useState, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { useBodyScrollLock } from '../hooks/useBodyScrollLock'
import { useClearOnWalletDisconnect } from '../hooks/useClearOnWalletDisconnect'
import {
  X,
  Droplets,
  ExternalLink,
  AlertCircle,
  RefreshCw,
  Check,
  Sparkles,
  ChevronDown,
  Clipboard,
} from 'lucide-react'
import { ChainIcon } from './common/ChainIcon'
import { isAddress } from 'viem'
import CircleIcon from '../assets/Token-Icon/CIRCLE Token.svg'
import UsdcIcon from '../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../assets/Token-Icon/EURC Token.svg'
import { getChainIconId } from '../config/chainMeta'
import { ARC_METADATA } from '../config/arcChain'
import { CIRCLE_FAUCET_CHAIN_KEYS, TESTNET_NETWORKS } from '../config/networks/networkRegistry'

interface FaucetModalProps {
  isOpen: boolean
  onClose: () => void
  connectedAddress?: string
  onSuccess?: () => void
}

interface NativeTokenConfig {
  iconId: string
  name: string
  primaryColor: string
  gradient: string
  borderColor: string
  glowColor: string
  badgeColor: string
}

const NATIVE_TOKEN_CONFIG: Record<string, NativeTokenConfig> = {
  ETH: {
    iconId: 'ethereum',
    name: 'ETH',
    primaryColor: '#0B53BF',
    gradient: 'linear-gradient(135deg, rgba(11, 83, 191, 0.14) 0%, rgba(39, 117, 202, 0.08) 100%)',
    borderColor: 'rgba(11, 83, 191, 0.28)',
    glowColor: 'rgba(11, 83, 191, 0.14)',
    badgeColor: '#084196',
  },
  POL: {
    iconId: 'polygon-amoy',
    name: 'POL',
    primaryColor: '#2775CA',
    gradient: 'linear-gradient(135deg, rgba(39, 117, 202, 0.14) 0%, rgba(11, 83, 191, 0.08) 100%)',
    borderColor: 'rgba(39, 117, 202, 0.28)',
    glowColor: 'rgba(39, 117, 202, 0.14)',
    badgeColor: '#0B53BF',
  },
  AVAX: {
    iconId: 'avalanche-fuji',
    name: 'AVAX',
    primaryColor: '#C81E1E',
    gradient: 'linear-gradient(135deg, rgba(200, 30, 30, 0.12) 0%, rgba(200, 30, 30, 0.06) 100%)',
    borderColor: 'rgba(200, 30, 30, 0.25)',
    glowColor: 'rgba(200, 30, 30, 0.12)',
    badgeColor: '#C81E1E',
  },
  SOL: {
    iconId: 'solana',
    name: 'SOL',
    primaryColor: '#0C8A61',
    gradient: 'linear-gradient(135deg, rgba(12, 138, 97, 0.14) 0%, rgba(12, 138, 97, 0.06) 100%)',
    borderColor: 'rgba(12, 138, 97, 0.28)',
    glowColor: 'rgba(12, 138, 97, 0.12)',
    badgeColor: '#087351',
  },
}

interface FaucetNetwork {
  id: string
  name: string
  blockchainCode: string
  iconId: string
  nativeSymbol: string
  isSolana?: boolean
}

const SUPPORTED_FAUCET_NETWORKS: FaucetNetwork[] = CIRCLE_FAUCET_CHAIN_KEYS.flatMap((key) => {
  const net = TESTNET_NETWORKS[key]
  if (!net?.circleBlockchain) return []
  return [
    {
      id: net.circleBlockchain.toLowerCase(),
      name: net.name,
      blockchainCode: net.circleBlockchain,
      iconId: net.ui.iconId,
      nativeSymbol: net.nativeCurrency.symbol,
      ...(net.ui.isSolana ? { isSolana: true } : {}),
    },
  ]
})

const isValidEvmAddress = (addr: string): boolean => {
  if (!addr) return false
  const trimmed = addr.trim()
  return isAddress(trimmed) || /^0x[a-fA-F0-9]{40}$/.test(trimmed)
}

export default function FaucetModal({
  isOpen,
  onClose,
  connectedAddress = '',
  onSuccess,
}: FaucetModalProps) {
  const [recipientAddress, setRecipientAddress] = useState(connectedAddress)
  const [recipientError, setRecipientError] = useState<string | null>(null)
  const [selectedNetwork, setSelectedNetwork] = useState<FaucetNetwork>(
    SUPPORTED_FAUCET_NETWORKS[0]
  )
  const [isNetworkDropdownOpen, setIsNetworkDropdownOpen] = useState(false)

  // Token options
  const [requestUsdc, setRequestUsdc] = useState(true)
  const [requestEurc, setRequestEurc] = useState(false)
  const [requestNative, setRequestNative] = useState(true)

  // States
  const [isLoading, setIsLoading] = useState(false)

  // Systematic input and state clearing on wallet disconnect
  const resetFormInputs = useCallback(() => {
    setRecipientAddress('')
    setRecipientError(null)
    setIsLoading(false)
  }, [])

  useClearOnWalletDisconnect(resetFormInputs)

  // Standard body scroll lock
  useBodyScrollLock(isOpen)

  // Accessibility: Close on Escape key (unless request is in flight)
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isLoading) {
        if (isNetworkDropdownOpen) {
          setIsNetworkDropdownOpen(false)
        } else {
          onClose()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose, isLoading, isNetworkDropdownOpen])

  const isArcChain =
    selectedNetwork.blockchainCode === 'ARC-TESTNET' ||
    selectedNetwork.id === 'arc-testnet'

  const nativeConfig =
    NATIVE_TOKEN_CONFIG[selectedNetwork.nativeSymbol] || NATIVE_TOKEN_CONFIG['ETH']

  const isRecipientValid = recipientAddress
    ? selectedNetwork.isSolana
      ? recipientAddress.trim().length >= 32
      : isValidEvmAddress(recipientAddress)
    : false

  // Synchronize connected address when modal opens or connected address changes
  useEffect(() => {
    if (isOpen && connectedAddress) {
      setRecipientAddress(connectedAddress)
      setRecipientError(null)
    } else if (!connectedAddress) {
      resetFormInputs()
    }
  }, [isOpen, connectedAddress, resetFormInputs])

  if (!isOpen) return null

  const handlePasteAddress = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (text) {
        const val = text.trim()
        setRecipientAddress(val)
        if (!selectedNetwork.isSolana && !isValidEvmAddress(val)) {
          setRecipientError('Please enter a valid EVM address (e.g. 0x...).')
        } else {
          setRecipientError(null)
        }
      }
    } catch {
      // Fallback
    }
  }

  const handleUseConnected = () => {
    if (connectedAddress) {
      setRecipientAddress(connectedAddress)
      setRecipientError(null)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    const trimmedAddress = recipientAddress.trim()
    if (!trimmedAddress) {
      setRecipientError('Recipient address is required.')
      return
    }

    if (!selectedNetwork.isSolana && !isValidEvmAddress(trimmedAddress)) {
      setRecipientError('Please enter a valid EVM address (42-character 0x string).')
      return
    }

    const isArc =
      selectedNetwork.blockchainCode === 'ARC-TESTNET' ||
      selectedNetwork.id === 'arc-testnet'

    if (isArc) {
      if (!requestUsdc && !requestEurc) {
        setRecipientError('Please select USDC or EURC to request.')
        return
      }
    } else {
      if (!requestUsdc && !requestEurc && !requestNative) {
        setRecipientError('Please select at least one token to request.')
        return
      }
    }

    setIsLoading(true)
    setRecipientError(null)

    try {
      const response = await fetch('/api/faucet', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          address: trimmedAddress,
          blockchain: selectedNetwork.blockchainCode,
          usdc: requestUsdc,
          eurc: requestEurc,
          native: isArc ? requestUsdc : requestNative,
        }),
      })

      const result = await response.json()

      if (!response.ok || !result.success) {
        const errorDetail =
          result.error ||
          result.message ||
          result.details?.message ||
          'Failed to request testnet tokens.'

        setRecipientError(errorDetail)
        return
      }

      if (onSuccess) {
        onSuccess()
      }
    } catch (err: any) {
      console.error('Faucet request error:', err)
      const errMessage =
        err.message || 'An error occurred while connecting to the server.'

      setRecipientError(errMessage)
    } finally {
      setIsLoading(false)
    }
  }

  const modalContent = (
    <div
      data-arcis-surface="light"
      role="dialog"
      aria-modal="true"
      aria-labelledby="faucet-modal-title"
      className="modal-unzoom-100 fixed inset-0 z-[999] flex items-center justify-center p-4 sm:p-6 overflow-y-auto backdrop-blur-sm overscroll-contain touch-none"
      style={{ backgroundColor: 'var(--v2-scrim)', fontFamily: 'var(--v2-font-sans)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isLoading) {
          onClose()
        }
      }}
    >
      {/* Modal Container */}
      <div
        className="relative w-full max-w-lg rounded-3xl overflow-hidden border border-[var(--v2-border)] bg-[var(--v2-surface-solid)]"
        style={{
          boxShadow: '0 28px 64px -16px rgba(11, 26, 51, 0.22), 0 8px 24px -12px rgba(11, 83, 191, 0.14)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Subtle sapphire top glow */}
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-3/4 h-20 bg-gradient-to-r from-[#0EA5E9]/10 via-[#2775CA]/14 to-[#0B53BF]/10 blur-2xl pointer-events-none" />

        {/* Modal Header */}
        <div className="relative flex items-center justify-between px-6 pt-6 pb-4 border-b border-[var(--v2-border)]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] text-[var(--v2-accent)]">
              <Droplets className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3
                  id="faucet-modal-title"
                  className="text-base font-semibold text-[var(--v2-ink)] tracking-[-0.015em]"
                >
                  Request Testnet Tokens
                </h3>
              </div>
              <p className="text-xs text-[var(--v2-ink-muted)]">
                Claim Testnet USDC, EURC, cirBTC and Native gas tokens directly.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isLoading}
            aria-label="Close faucet modal"
            className="text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] p-2 rounded-full hover:bg-[var(--v2-surface-subtle)] transition-[background-color,color] duration-150 cursor-pointer disabled:opacity-50 v2-focus-ring"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Form Body with Frosted Glass Overlay */}
        <div className="relative p-6">
          {/* Underlying Form (Frosted / Blurred) */}
          <form onSubmit={handleSubmit} className="space-y-5 opacity-30 blur-[3px] pointer-events-none select-none" tabIndex={-1} aria-hidden="true">
            {/* 1. Recipient Address Section */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label className="block text-xs font-semibold text-[var(--v2-ink-muted)] ml-1">
                  Recipient address
                </label>
              </div>

              <div className="relative flex items-center">
                <input
                  type="text"
                  disabled
                  value={recipientAddress || '0x...'}
                  placeholder="0x..."
                  className="w-full rounded-xl pl-4 pr-16 py-3 text-xs md:text-sm font-mono text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)]"
                />
              </div>
            </div>

            {/* 2. Target Blockchain Network Selector */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-[var(--v2-ink-muted)] mb-1.5 ml-1">
                Chain
              </label>

              <div className="relative">
                <div className="w-full flex items-center justify-between px-4 py-3 rounded-xl border border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]">
                  <div className="flex items-center gap-3">
                    <div className="w-6 h-6 rounded-full flex items-center justify-center p-0.5 overflow-hidden bg-[var(--v2-surface-solid)] border border-[var(--v2-border)]">
                      <ChainIcon
                        chainKeyOrIconId={selectedNetwork.name || selectedNetwork.iconId}
                        name={selectedNetwork.name}
                        size={18}
                      />
                    </div>
                    <div className="text-sm font-semibold text-[var(--v2-ink)]">
                      {selectedNetwork.name}
                    </div>
                  </div>
                  <ChevronDown className="w-4 h-4 text-[var(--v2-ink-muted)]" />
                </div>
              </div>
            </div>

            {/* 3. Token Selection Chips */}
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col items-center gap-2 p-4 rounded-2xl border border-[var(--v2-border-strong)] bg-[var(--v2-accent-soft)]">
                <img src={UsdcIcon} alt="USDC" className="w-7 h-7 object-contain" />
                <span className="text-xs font-semibold text-[var(--v2-ink)]">USDC</span>
              </div>

              <div className="flex flex-col items-center gap-2 p-4 rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]">
                <img src={EurcIcon} alt="EURC" className="w-7 h-7 object-contain" />
                <span className="text-xs font-semibold text-[var(--v2-ink)]">EURC</span>
              </div>
            </div>

            {/* Submit Action Button */}
            <div className="w-full flex items-center justify-center gap-2 py-3.5 px-6 rounded-full text-sm font-semibold text-white bg-[var(--v2-accent)]">
              <Droplets className="w-4 h-4 text-white" />
              <span>Request Tokens</span>
            </div>
          </form>

          {/* Frosted Glass Overlay Card with "Coming Soon" */}
          <div className="meridian-glass absolute inset-3 sm:inset-4 rounded-2xl flex flex-col items-center justify-center p-6 text-center z-20 overflow-hidden">
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-48 h-32 bg-[#2775CA]/12 rounded-full blur-3xl pointer-events-none" />

            <div className="relative flex flex-col items-center gap-3 max-w-xs">
              <h4 className="text-2xl sm:text-3xl font-semibold tracking-[-0.02em] text-[var(--v2-ink)]">
                Coming soon..
              </h4>

              <p className="text-xs text-[var(--v2-ink-muted)] leading-relaxed">
                Direct in-app faucet streaming will be available soon. Please use the official Circle Faucet link below for Testnet tokens.
              </p>
            </div>
          </div>
        </div>

        {/* Modal Bottom / Fallback Section: Official Circle Faucet */}
        <div className="px-6 py-4 border-t border-[var(--v2-border)] bg-[var(--v2-canvas)] flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-left w-full sm:w-auto">
            <img src={CircleIcon} alt="Circle" className="w-5 h-5 object-contain flex-shrink-0" />
            <div className="text-[11px] text-[var(--v2-ink-muted)]">
              <span className="text-[var(--v2-ink)] font-semibold block">Official Circle Faucet</span>
              For manual requests and additional networks
            </div>
          </div>

          <a
            href={ARC_METADATA.faucetUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden md:inline-flex ub-action-btn v2-focus-ring"
            title="Official Circle Faucet"
          >
            <span>Official Circle Faucet</span>
            <ExternalLink className="w-3.5 h-3.5 opacity-70" />
          </a>
        </div>
      </div>
    </div>
  )

  return createPortal(modalContent, document.body)
}
