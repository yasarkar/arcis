import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useClearOnWalletDisconnect } from '../../hooks/useClearOnWalletDisconnect'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { Search, X, Check, Plus, ArrowLeft, Loader2, AlertCircle, Trash2, Star } from 'lucide-react'
import { PinnedTokenIcon, PinnedNetworkIcon } from '../common/PinnedIcons'
import { ChainIcon } from '../common/ChainIcon'
import { Tooltip } from '../common/Tooltip'
import type { ChainItem } from './ChainSelectorModal'
import { formatUnits, erc20Abi, isAddress } from 'viem'
import { getResilientPublicClient, resilientReadContract } from '../../services/rpc'
import { sortSwapTokensByUsdValue } from '../../utils/swapAmountUtils'
import { cleanTokenSymbol } from '../../utils/tokenSymbol'
import {
  getStoredCustomTokens,
  saveCustomToken,
  type StoredCustomToken,
} from '../../utils/customTokensStorage'

import type { TokenAmountDisplay } from '../../utils/tokenAmountDisplay'

export interface TokenItem {
  symbol: string
  name: string
  icon?: string
  web3TokenSymbol?: string
  balance?: string
  balanceDisplay?: TokenAmountDisplay
  usdValue?: number
  address?: string
  isNative?: boolean
  chainKey?: string
  chainName?: string
}

export const ALL_CHAINS_KEY = '__all__'

export interface CustomTokenInfo {
  address: string
  symbol: string
  decimals: number
  balance: string
}

interface TokenSelectorModalProps {
  isOpen: boolean
  onClose: () => void
  tokens: TokenItem[]
  selectedToken: string
  sortByUsdValue?: boolean
  onSelectToken: (symbol: string, chainKey?: string) => void
  /** Shows an "import custom ERC-20" entry that activates custom-token mode. */
  onSelectCustom?: () => void
  /** Dedicated callback when user imports and selects a custom token from within the modal */
  onSelectCustomToken?: (token: CustomTokenInfo) => void
  title?: string
  /** Current network key (e.g. 'Arc_Testnet') for verifying custom ERC-20 contracts */
  chainKey?: string
  /** Connected wallet address for checking user's custom token balance */
  connectedAddress?: string
  /** Currently active custom token info, if already selected */
  selectedCustomToken?: CustomTokenInfo | null
  /** Optional network list to render an integrated chain switcher inside the modal */
  chains?: ChainItem[]
  selectedChain?: string
  onSelectChain?: (chainKey: string) => void
  /** Optional source chain key to surface a quick "Same Chain" shortcut below "All Chains" */
  sameChainKey?: string
  surface?: 'light' | 'dark'
}

export function validateCustomErc20Metadata(
  symbol: unknown,
  decimals: unknown,
): { symbol: string; decimals: number } | null {
  const cleanSymbol = cleanTokenSymbol(symbol)
  const dec = Number(decimals)
  if (!cleanSymbol || !Number.isInteger(dec) || dec < 0 || dec > 18) {
    return null
  }
  return { symbol: cleanSymbol, decimals: dec }
}

function chainTooltipText(chain: ChainItem, starred: boolean): string {
  if (chain.disabled) return chain.disabledReason || `${chain.name} is unavailable for this route`
  return starred ? 'Right-click to unstar' : 'Right-click to star'
}

function formatTokenBalance(raw: bigint, decimals: number): string {
  const formatted = formatUnits(raw, decimals)
  const [whole, frac] = formatted.split('.')
  if (!frac) return whole
  const trimmed = frac.slice(0, Math.min(decimals, 6)).replace(/0+$/, '')
  return trimmed ? `${whole}.${trimmed}` : whole
}

function formatUsdValue(usd?: number): string | undefined {
  if (usd === undefined || !Number.isFinite(usd) || usd <= 0) return undefined
  if (usd < 0.01) return '< $0.01'
  return `$${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function formatShortAddress(address?: string, isNative?: boolean): string | undefined {
  if (address && address.length >= 10) return `${address.slice(0, 4)}...${address.slice(-4)}`
  if (isNative) return '0x00...0000'
  return undefined
}

function hasPositiveBalance(balance?: string): boolean {
  if (!balance) return false
  const cleaned = balance.replace(/,/g, '').replace(/^</, '').trim()
  const num = Number.parseFloat(cleaned)
  return Number.isFinite(num) && num > 0
}

const STARRED_CHAINS_STORAGE_KEY = 'arcis:swap:starred-chains:v1'
const CHAIN_TOOLTIP_DELAY_MS = 400
export const DEFAULT_STARRED_CHAINS = ['Arc', 'Base', 'Ethereum', 'Arbitrum']
const QUICK_TOKEN_ORDER = ['ETH', 'USDC', 'USDT', 'WETH', 'EURC', 'WBTC', 'cirBTC']

export function toggleStarredChain(list: string[], chainKey: string): string[] {
  return list.includes(chainKey)
    ? list.filter((c) => c !== chainKey)
    : [...list, chainKey]
}

function loadStarredChains(): string[] {
  if (typeof window === 'undefined') return DEFAULT_STARRED_CHAINS
  try {
    const raw = window.localStorage.getItem(STARRED_CHAINS_STORAGE_KEY)
    if (!raw) return DEFAULT_STARRED_CHAINS
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')) {
      return parsed
    }
  } catch {
    // Ignore storage access or malformed JSON errors
  }
  return DEFAULT_STARRED_CHAINS
}

function saveStarredChains(chains: string[]): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STARRED_CHAINS_STORAGE_KEY, JSON.stringify(chains))
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export const TokenSelectorModal: React.FC<TokenSelectorModalProps> = ({
  isOpen,
  onClose,
  tokens,
  selectedToken,
  sortByUsdValue = false,
  onSelectToken,
  onSelectCustom,
  onSelectCustomToken,
  title = 'Select a token',
  chainKey = 'Arc_Testnet',
  connectedAddress,
  selectedCustomToken,
  chains,
  selectedChain,
  onSelectChain,
  sameChainKey,
  surface = 'light',
}) => {
  const [view, setView] = useState<'list' | 'custom'>('list')
  const [search, setSearch] = useState('')
  const [chainSearch, setChainSearch] = useState('')
  const [starredChains, setStarredChains] = useState<string[]>(() => loadStarredChains())
  const [chainContextMenu, setChainContextMenu] = useState<{
    chain: string
    section: 'popular' | 'all'
    bounds: React.CSSProperties
  } | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const chainMenuActionRef = useRef<HTMLButtonElement>(null)
  const customInputRef = useRef<HTMLInputElement>(null)

  useBodyScrollLock(isOpen)

  const [customAddress, setCustomAddress] = useState('')
  const [isInspecting, setIsInspecting] = useState(false)
  const [inspectionResult, setInspectionResult] = useState<CustomTokenInfo | null>(null)
  const [inspectionError, setInspectionError] = useState<string | null>(null)

  const [storedTokens, setStoredTokens] = useState<StoredCustomToken[]>([])
  const [storedBalances, setStoredBalances] = useState<Record<string, string>>({})

  // Load stored custom tokens for active chain
  useEffect(() => {
    if (isOpen) {
      setStoredTokens(getStoredCustomTokens(chainKey))
    }
  }, [isOpen, chainKey])

  // Fetch live wallet balances for stored custom tokens on active chain
  useEffect(() => {
    if (!isOpen || storedTokens.length === 0 || !connectedAddress || !isAddress(connectedAddress)) {
      return
    }

    let isMounted = true
    const fetchStoredBalances = async () => {
      try {
        const client = getResilientPublicClient(chainKey)
        const entries = await Promise.allSettled(
          storedTokens.map(async (t) => {
            const bal = await resilientReadContract(client, {
              address: t.address as `0x${string}`,
              abi: erc20Abi,
              functionName: 'balanceOf',
              args: [connectedAddress as `0x${string}`],
            })
            return {
              address: t.address,
              balance: formatTokenBalance(bal as bigint, t.decimals),
            }
          })
        )

        if (isMounted) {
          const map: Record<string, string> = {}
          entries.forEach((res, i) => {
            if (res.status === 'fulfilled') {
              map[res.value.address] = res.value.balance
            } else {
              map[storedTokens[i].address] = '0.00'
            }
          })
          setStoredBalances(map)
        }
      } catch (err) {
        console.warn('[TokenSelectorModal] Error fetching stored tokens balance:', err)
      }
    }

    fetchStoredBalances()
    return () => {
      isMounted = false
    }
  }, [isOpen, chainKey, connectedAddress, storedTokens])

  useClearOnWalletDisconnect(() => {
    setSearch('')
    setCustomAddress('')
    setInspectionResult(null)
    setInspectionError(null)
    setView('list')
    setChainSearch('')
    setChainContextMenu(null)
  })

  useEffect(() => {
    if (isOpen) {
      setSearch('')
      setChainSearch('')
      setChainContextMenu(null)
      setView('list')
      setInspectionError(null)
      if (selectedCustomToken) {
        setCustomAddress(selectedCustomToken.address)
        setInspectionResult(selectedCustomToken)
      } else {
        setCustomAddress('')
        setInspectionResult(null)
      }
      const timer = setTimeout(() => searchInputRef.current?.focus(), 50)
      return () => clearTimeout(timer)
    }
  }, [isOpen, selectedCustomToken])

  useEffect(() => {
    if (view === 'custom') {
      const timer = setTimeout(() => customInputRef.current?.focus(), 50)
      return () => clearTimeout(timer)
    }
  }, [view])

  useEffect(() => {
    if (!chainContextMenu) return
    const closeMenu = () => setChainContextMenu(null)
    window.addEventListener('resize', closeMenu)
    return () => window.removeEventListener('resize', closeMenu)
  }, [chainContextMenu])

  // ESC key to close
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        if (chainContextMenu) {
          setChainContextMenu(null)
        } else if (view === 'custom') {
          setView('list')
        } else {
          onClose()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose, view, chainContextMenu])

  // Custom ERC-20 live inspection effect
  useEffect(() => {
    if (!isOpen || view !== 'custom') return

    const trimmed = customAddress.trim()
    if (!trimmed) {
      setInspectionResult(null)
      setInspectionError(null)
      setIsInspecting(false)
      return
    }

    if (!isAddress(trimmed)) {
      setInspectionResult(null)
      setInspectionError('Invalid address format. Enter a 42-character 0x hex address.')
      setIsInspecting(false)
      return
    }

    let isMounted = true
    setIsInspecting(true)
    setInspectionError(null)

    const timer = setTimeout(async () => {
      try {
        const client = getResilientPublicClient(chainKey)
        const [symbol, decimals, balance] = await Promise.all([
          resilientReadContract(client, {
            address: trimmed as `0x${string}`,
            abi: erc20Abi,
            functionName: 'symbol',
          }),
          resilientReadContract(client, {
            address: trimmed as `0x${string}`,
            abi: erc20Abi,
            functionName: 'decimals',
          }),
          connectedAddress && isAddress(connectedAddress)
            ? resilientReadContract(client, {
                address: trimmed as `0x${string}`,
                abi: erc20Abi,
                functionName: 'balanceOf',
                args: [connectedAddress as `0x${string}`],
              })
            : Promise.resolve(0n),
        ])

        if (isMounted) {
          const valid = validateCustomErc20Metadata(symbol, decimals)
          if (!valid) {
            setInspectionResult(null)
            setInspectionError('Token contract returned unsupported decimals (must be 0–18) or a symbol with hidden or look-alike characters.')
            setIsInspecting(false)
            return
          }
          const formattedBal = formatTokenBalance(balance as bigint, valid.decimals)
          setInspectionResult({
            address: trimmed,
            symbol: valid.symbol,
            decimals: valid.decimals,
            balance: formattedBal,
          })
          setIsInspecting(false)
        }
      } catch (err) {
        if (isMounted) {
          console.error('[TokenSelectorModal] ERC-20 inspection failed:', err)
          setInspectionResult(null)
          setInspectionError('Could not verify ERC-20 contract on this network. Please check the contract address.')
          setIsInspecting(false)
        }
      }
    }, 350)

    return () => {
      isMounted = false
      clearTimeout(timer)
    }
  }, [customAddress, chainKey, connectedAddress, view, isOpen])

  if (!isOpen || typeof document === 'undefined') return null

  const trimmedSearch = search.trim()
  const isSearchAddress = isAddress(trimmedSearch)

  const orderedTokens = sortByUsdValue ? sortSwapTokensByUsdValue(tokens) : tokens
  const filteredTokens = orderedTokens.filter((t) => {
    const query = trimmedSearch.toLowerCase()
    return (
      t.symbol.toLowerCase().includes(query) ||
      t.name.toLowerCase().includes(query)
    )
  })

  const activeChainKey = selectedChain || chainKey
  const isAllChains = activeChainKey === ALL_CHAINS_KEY
  const activeChainName = isAllChains
    ? 'All Chains'
    : (chains?.find((c) => c.chain === activeChainKey)?.name || activeChainKey.replace(/_/g, ' '))
  const hasChainSwitcher = Boolean(chains && chains.length > 0 && onSelectChain)
  const chainQuery = chainSearch.trim().toLowerCase()
  const showAllChainsOption = !chainQuery || 'all chains'.includes(chainQuery)
  const sameChainItem = sameChainKey ? chains?.find((c) => c.chain === sameChainKey) : undefined
  const showSameChainOption = Boolean(
    sameChainItem &&
    (!chainQuery ||
      'same chain'.includes(chainQuery) ||
      sameChainItem.name.toLowerCase().includes(chainQuery) ||
      Boolean(sameChainItem.shortName && sameChainItem.shortName.toLowerCase().includes(chainQuery)))
  )
  const filteredChains = (chains || []).filter((c) => {
    if (!chainQuery) return true
    return (
      c.name.toLowerCase().includes(chainQuery) ||
      c.chain.toLowerCase().includes(chainQuery) ||
      Boolean(c.shortName && c.shortName.toLowerCase().includes(chainQuery))
    )
  })
  const featuredChains = starredChains
    .map((key) => filteredChains.find((c) => c.chain === key))
    .filter((c): c is ChainItem => Boolean(c))

  const openChainContextMenu = (
    e: React.MouseEvent<HTMLElement>,
    chain: string,
    section: 'popular' | 'all',
  ) => {
    e.preventDefault()
    e.stopPropagation()
    const row = e.currentTarget
    const rect = row.getBoundingClientRect()
    const next = row.nextElementSibling?.getBoundingClientRect()
    // DOM rectangles include the body's CSS zoom, but fixed coordinates don't.
    const zoom = parseFloat(window.getComputedStyle(document.body).zoom) || 1
    const height = (next?.height ?? rect.height) / zoom
    const below = next ? next.top / zoom : rect.bottom / zoom + 2
    const top = below + height <= window.innerHeight / zoom
      ? below
      : Math.max(0, rect.top / zoom - height - 2)
    setChainContextMenu({
      chain,
      section,
      bounds: { left: rect.left / zoom, top, width: rect.width / zoom, height },
    })
  }

  const handleToggleStarChain = (chain: string) => {
    setStarredChains((prev) => {
      const next = toggleStarredChain(prev, chain)
      saveStarredChains(next)
      return next
    })
    setChainContextMenu(null)
  }
  const alphabeticalChains = [...filteredChains].sort((a, b) => {
    if (Boolean(a.disabled) !== Boolean(b.disabled)) return a.disabled ? 1 : -1
    return a.name.localeCompare(b.name)
  })
  const quickTokens = hasChainSwitcher
    ? [
        ...QUICK_TOKEN_ORDER
          .map((sym) => tokens.find((t) => t.symbol.toUpperCase() === sym.toUpperCase()))
          .filter((t): t is TokenItem => Boolean(t)),
        ...tokens.filter((t) => !QUICK_TOKEN_ORDER.some((sym) => sym.toUpperCase() === t.symbol.toUpperCase())),
      ].slice(0, 4)
    : []
  const ownedTokens = hasChainSwitcher ? filteredTokens.filter((t) => hasPositiveBalance(t.balance)) : []
  const otherTokens = hasChainSwitcher ? filteredTokens.filter((t) => !hasPositiveBalance(t.balance)) : filteredTokens
  const chainDisplayName = activeChainName
  const supportsCustom = Boolean((onSelectCustomToken || onSelectCustom) && !isAllChains)

  const filteredStoredTokens = supportsCustom
    ? storedTokens.filter((st) => {
        if (sortByUsdValue && tokens.some((token) => token.address?.toLowerCase() === st.address.toLowerCase())) return false
        const query = trimmedSearch.toLowerCase()
        return (
          st.symbol.toLowerCase().includes(query) ||
          st.address.toLowerCase().includes(query) ||
          (st.name && st.name.toLowerCase().includes(query))
        )
      })
    : []

  const customTokenRows = (
    <>
      {/* Stored Custom Tokens */}
      {supportsCustom &&
        filteredStoredTokens.map((st) => {
          const isSelected =
            (selectedCustomToken &&
              selectedCustomToken.address.toLowerCase() === st.address.toLowerCase()) ||
            selectedToken === st.symbol
          const bal =
            storedBalances[st.address] ||
            (selectedCustomToken?.address.toLowerCase() === st.address.toLowerCase()
              ? selectedCustomToken.balance
              : '0.00')

          return (
            <div
              key={st.address}
              onClick={() => {
                if (onSelectCustomToken) {
                  onSelectCustomToken({
                    address: st.address,
                    symbol: st.symbol,
                    decimals: st.decimals,
                    balance: bal,
                  })
                } else {
                  onSelectToken(st.symbol)
                }
                onClose()
              }}
              className={`group w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between cursor-pointer transition-colors ${
                isSelected
                  ? 'bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/25 text-[var(--v2-ink)]'
                  : 'hover:bg-[var(--v2-surface-subtle)] border border-transparent text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)]'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-7 h-7 rounded-full border flex items-center justify-center font-bold text-xs shrink-0 bg-[var(--v2-accent-soft)] border-[var(--v2-border-strong)] text-[var(--v2-accent)]">
                  T
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-xs flex items-center gap-1.5 truncate text-[var(--v2-ink)]">
                    <span>{st.symbol}</span>
                    <span className="text-[9px] px-1.5 py-0.5 rounded font-medium shrink-0 bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] border border-[var(--v2-accent)]/20">
                      Custom
                    </span>
                  </div>
                  <div className="text-[10px] font-mono truncate text-[var(--v2-ink-muted)]">
                    {st.address.slice(0, 6)}...{st.address.slice(-4)}
                  </div>
                </div>
              </div>
            </div>
          )
        })}

      {/* In-flight selected custom token if not in stored list */}
      {supportsCustom &&
        selectedCustomToken &&
        !storedTokens.some(
          (st) => st.address.toLowerCase() === selectedCustomToken.address.toLowerCase()
        ) && (
          <button
            type="button"
            onClick={() => {
              onSelectToken(selectedCustomToken.symbol)
              onClose()
            }}
            className={`w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between cursor-pointer transition-colors v2-focus-ring ${
              selectedToken === selectedCustomToken.symbol
                ? 'bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/25 text-[var(--v2-ink)]'
                : 'hover:bg-[var(--v2-surface-subtle)] border border-transparent text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)]'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-7 h-7 rounded-full border flex items-center justify-center font-bold text-xs shrink-0 bg-[var(--v2-accent-soft)] border-[var(--v2-border-strong)] text-[var(--v2-accent)]">
                T
              </div>
              <div className="min-w-0">
                <div className="font-semibold text-xs flex items-center gap-1.5 truncate text-[var(--v2-ink)]">
                  <span>{selectedCustomToken.symbol}</span>
                  <span className="text-[9px] px-1.5 py-0.5 rounded font-medium shrink-0 bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] border border-[var(--v2-accent)]/20">
                    Custom
                  </span>
                </div>
                <div className="text-[10px] font-mono truncate text-[var(--v2-ink-muted)]">
                  {selectedCustomToken.address.slice(0, 6)}...{selectedCustomToken.address.slice(-4)}
                </div>
              </div>
            </div>

            <div className="text-right flex items-center gap-2 shrink-0 ml-2">
              <div className="text-xs font-medium v2-tabular text-[var(--v2-ink-muted)]">
                {selectedCustomToken.balance}
              </div>
              {selectedToken === selectedCustomToken.symbol && (
                <Check className="w-4 h-4 text-[var(--v2-accent)]" />
              )}
            </div>
          </button>
        )}
    </>
  )

  return createPortal(
    <div
      data-arcis-surface="light"
      className="fixed inset-0 z-[300] flex items-center justify-center p-4 animate-fade-in overscroll-contain touch-none backdrop-blur-md"
      style={{ backgroundColor: 'var(--v2-scrim)' }}
      onClickCapture={(e) => {
        if (!chainContextMenu || chainMenuActionRef.current?.contains(e.target as Node)) return
        // Consume the dismissal click before it selects a token or closes the modal.
        e.preventDefault()
        e.stopPropagation()
        setChainContextMenu(null)
      }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={view === 'custom' ? 'Import Custom Token' : title}
        className={`w-full ${hasChainSwitcher && view === 'list' ? 'max-w-[780px]' : 'max-w-[400px]'} p-5 relative border flex flex-col space-y-4 animate-scale-in modal-unzoom-100 rounded-2xl bg-[var(--v2-surface-solid)] border-[var(--v2-border)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.22)]`}
        style={{ fontFamily: 'var(--v2-font-sans)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {view === 'custom' ? (
          <>
            {/* Custom Token View Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[var(--v2-border)]">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Back to token list"
                  onClick={() => {
                    setView('list')
                    setInspectionError(null)
                  }}
                  className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors v2-focus-ring"
                  title="Back to token list"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <h3 className="text-base font-semibold text-[var(--v2-ink)] tracking-[-0.015em]">
                  Import Custom Token
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close token selector"
                onClick={onClose}
                className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors v2-focus-ring"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Network Notice */}
            <div className="flex items-center justify-between px-3 py-2 rounded-xl border text-[11px] bg-[var(--v2-surface-subtle)]/75 border-[var(--v2-border)] text-[var(--v2-ink-muted)]">
              <span>Active Network</span>
              <div className="flex items-center gap-1.5 font-semibold text-[var(--v2-accent)]">
                <div className="w-3.5 h-3.5 rounded-full overflow-hidden flex items-center justify-center shrink-0">
                  <ChainIcon
                    chainKeyOrIconId={chainKey}
                    name={chainDisplayName}
                    size={14}
                    className="rounded-full"
                  />
                </div>
                <span>{chainDisplayName}</span>
              </div>
            </div>

            {/* Contract Address Input */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[var(--v2-ink-muted)]">
                Contract Address
              </label>
              <div className="relative">
                <input
                  ref={customInputRef}
                  type="text"
                  placeholder="0x..."
                  value={customAddress}
                  onChange={(e) => setCustomAddress(e.target.value.trim())}
                  className="w-full rounded-xl px-3.5 py-2.5 text-base sm:text-xs font-mono text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] hover:border-[var(--v2-ink-muted)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 focus:outline-none transition-[border-color,box-shadow] duration-150 pr-14"
                />
                {customAddress && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomAddress('')
                      setInspectionResult(null)
                      setInspectionError(null)
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs px-1.5 py-0.5 rounded cursor-pointer transition-colors text-[var(--v2-ink-muted)] hover:text-[var(--v2-danger)] v2-focus-ring"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {/* Inspection Status / Preview Card */}
            {isInspecting && (
              <div className="p-3.5 rounded-2xl border flex items-center gap-2.5 text-xs animate-fade-in bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/25 text-[var(--v2-accent)]">
                <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[var(--v2-accent)]" />
                <span>Querying ERC-20 contract properties...</span>
              </div>
            )}

            {inspectionError && !isInspecting && (
              <div
                role="alert"
                className="p-3.5 rounded-2xl border flex items-start gap-2.5 text-xs animate-fade-in bg-[var(--v2-danger-soft)] border-[var(--v2-danger)]/25 text-[var(--v2-danger)]"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{inspectionError}</span>
              </div>
            )}

            {inspectionResult && !isInspecting && (
              <div className="p-3.5 rounded-2xl border space-y-2.5 animate-fade-in bg-[var(--v2-surface-subtle)]/75 border-[var(--v2-border-strong)]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-full border flex items-center justify-center font-bold text-sm shrink-0 bg-[var(--v2-accent-soft)] border-[var(--v2-border-strong)] text-[var(--v2-accent)]">
                      T
                    </div>
                    <div>
                      <div className="font-semibold text-xs text-[var(--v2-ink)]">
                        {inspectionResult.symbol}
                      </div>
                      <div className="text-[10px] text-[var(--v2-ink-muted)]">
                        {inspectionResult.decimals} decimals
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-[var(--v2-ink-muted)]">Wallet Balance</div>
                    <div className="text-xs font-semibold v2-tabular text-[var(--v2-ink)]">
                      {inspectionResult.balance} {inspectionResult.symbol}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Submit / Action Button */}
            <div className="pt-2">
              <button
                type="button"
                disabled={!inspectionResult || isInspecting}
                onClick={() => {
                  if (inspectionResult) {
                    saveCustomToken({
                      address: inspectionResult.address,
                      symbol: inspectionResult.symbol,
                      decimals: inspectionResult.decimals,
                      chainKey,
                    })
                    setStoredTokens(getStoredCustomTokens(chainKey))
                    if (onSelectCustomToken) {
                      onSelectCustomToken(inspectionResult)
                    } else if (onSelectCustom) {
                      onSelectCustom()
                    }
                    onClose()
                  }
                }}
                className={`w-full py-3 font-semibold text-xs flex items-center justify-center gap-2 rounded-full transition-[transform,background-color,box-shadow,color] duration-150 v2-focus-ring ${
                  inspectionResult && !isInspecting
                    ? 'meridian-cta-btn bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white shadow-[0_12px_24px_-10px_rgba(11,83,191,0.48)] cursor-pointer'
                    : 'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-subtle)] border border-[var(--v2-border)] cursor-not-allowed'
                }`}
              >
                {inspectionResult
                  ? `Import ${inspectionResult.symbol}`
                  : 'Enter Valid Contract Address'}
              </button>
            </div>
          </>
        ) : (
          <>
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[var(--v2-border)]">
              <h3 className="text-base font-semibold text-[var(--v2-ink)] tracking-[-0.015em]">
                {title}
              </h3>
              <button
                type="button"
                aria-label="Close token selector"
                onClick={onClose}
                className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors v2-focus-ring"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className={hasChainSwitcher ? 'flex flex-col sm:flex-row gap-4 min-h-0' : 'flex flex-col space-y-4'}>
              {/* Left Pane: Chains Sidebar */}
              {hasChainSwitcher && onSelectChain && (
                <div className="sm:w-[260px] shrink-0 rounded-2xl border p-2.5 flex flex-col gap-2 bg-[var(--v2-surface-subtle)]/60 border-[var(--v2-border)]">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--v2-ink-muted)]" />
                    <input
                      type="text"
                      placeholder="Search chains"
                      value={chainSearch}
                      onChange={(e) => setChainSearch(e.target.value)}
                      className="w-full rounded-xl pl-8 pr-3 py-2 text-base sm:text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] hover:border-[var(--v2-ink-muted)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 focus:outline-none transition-[border-color,box-shadow] duration-150"
                    />
                  </div>

                  <div
                    onScroll={() => chainContextMenu && setChainContextMenu(null)}
                    className="max-h-[200px] sm:max-h-[450px] overflow-y-auto overscroll-contain space-y-1 pr-0.5"
                  >
                    {showAllChainsOption && (
                      <button
                        type="button"
                        onClick={() => onSelectChain(ALL_CHAINS_KEY)}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left border cursor-pointer transition-colors v2-focus-ring ${
                          isAllChains
                            ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/25 text-[var(--v2-ink)]'
                            : 'border-transparent hover:bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)]'
                        }`}
                      >
                        <div
                          aria-hidden="true"
                          className="w-6 h-6 rounded-md border p-[1px] grid grid-cols-2 grid-rows-2 shrink-0 overflow-hidden bg-[var(--v2-surface-solid)] border-[var(--v2-border)]"
                        >
                          <span className="flex items-center justify-center rounded-[2px] overflow-hidden">
                            <ChainIcon chainKeyOrIconId="Arc" name="Arc" size={12} className="rounded-[2px]" />
                          </span>
                          <span className="flex items-center justify-center rounded-[2px] overflow-hidden">
                            <ChainIcon chainKeyOrIconId="Ethereum" name="Ethereum" size={12} className="rounded-[2px]" />
                          </span>
                          <span className="flex items-center justify-center rounded-[2px] overflow-hidden">
                            <ChainIcon chainKeyOrIconId="Base" name="Base" size={12} className="rounded-[2px]" />
                          </span>
                          <span className="flex items-center justify-center rounded-[2px] overflow-hidden">
                            <ChainIcon chainKeyOrIconId="Solana" name="Solana" size={12} className="rounded-[2px]" />
                          </span>
                        </div>
                        <span className="text-[14px] font-medium truncate">All Chains</span>
                      </button>
                    )}

                    {showSameChainOption && sameChainItem && (
                      <button
                        type="button"
                        onClick={() => onSelectChain(sameChainItem.chain)}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left border cursor-pointer transition-colors v2-focus-ring ${
                          activeChainKey === sameChainItem.chain
                            ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/25 text-[var(--v2-ink)]'
                            : 'border-transparent hover:bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-5 h-5 rounded-full overflow-hidden flex items-center justify-center shrink-0">
                            <ChainIcon
                              chainKeyOrIconId={sameChainItem.chain}
                              name={sameChainItem.name}
                              size={20}
                              className="rounded-full"
                            />
                          </div>
                          <span className="text-[14px] font-medium truncate">Same Chain</span>
                        </div>
                      </button>
                    )}

                    {featuredChains.length > 0 && (
                      <div className="pb-1.5">
                        <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium text-[var(--v2-accent)]">
                          <Star className="w-3 h-3 fill-[var(--v2-accent)] text-[var(--v2-accent)]" />
                          <span>Popular Chains</span>
                        </div>
                        <div className="space-y-0.5">
                          {featuredChains.map((c) => {
                            const isActive = activeChainKey === c.chain
                            const isContextTarget = chainContextMenu?.chain === c.chain && chainContextMenu.section === 'popular'
                            return (
                              <div
                                key={`featured-${c.chain}`}
                                onContextMenu={(e) => openChainContextMenu(e, c.chain, 'popular')}
                              >
                                <Tooltip
                                  surface={surface}
                                  content={chainTooltipText(c, true)}
                                  hoverDelayMs={CHAIN_TOOLTIP_DELAY_MS}
                                  portal
                                  className={c.disabled ? 'w-full align-top cursor-not-allowed' : 'w-full align-top'}
                                  align="start"
                                  contentClassName={chainContextMenu ? 'invisible' : ''}
                                >
                                  <button
                                    type="button"
                                    disabled={c.disabled}
                                    onClick={() => {
                                      if (c.disabled) return
                                      onSelectChain(c.chain)
                                    }}
                                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left border transition-colors v2-focus-ring ${
                                      isContextTarget
                                        ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/60 ring-1 ring-[var(--v2-accent)]/30 text-[var(--v2-ink)]'
                                        : c.disabled
                                          ? 'pointer-events-none opacity-45 border-transparent text-[var(--v2-ink-muted)]'
                                          : isActive
                                            ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/25 text-[var(--v2-ink)] cursor-pointer'
                                            : 'border-transparent hover:bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] cursor-pointer'
                                    }`}
                                  >
                                    <div className="w-5 h-5 rounded-full overflow-hidden flex items-center justify-center shrink-0">
                                      <ChainIcon chainKeyOrIconId={c.chain} name={c.name} size={20} className="rounded-full" />
                                    </div>
                                    <span className="text-xs font-medium truncate">{c.name}</span>
                                  </button>
                                </Tooltip>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    <div>
                      <div className="px-2 py-1 text-[11px] font-medium text-[var(--v2-ink-muted)]">
                        Chains A-Z
                      </div>
                      <div className="space-y-0.5">
                        {alphabeticalChains.length === 0 ? (
                          <div className="px-2.5 py-4 text-center text-[14px] text-[var(--v2-ink-muted)]">
                            No chains found.
                          </div>
                        ) : (
                          alphabeticalChains.map((c) => {
                            const isActive = activeChainKey === c.chain
                            const isFeatured = starredChains.includes(c.chain)
                            const isContextTarget = chainContextMenu?.chain === c.chain && chainContextMenu.section === 'all'
                            return (
                              <div
                                key={c.chain}
                                onContextMenu={(e) => openChainContextMenu(e, c.chain, 'all')}
                              >
                                <Tooltip
                                  surface={surface}
                                  content={chainTooltipText(c, isFeatured)}
                                  hoverDelayMs={CHAIN_TOOLTIP_DELAY_MS}
                                  portal
                                  className={c.disabled ? 'w-full align-top cursor-not-allowed' : 'w-full align-top'}
                                  align="start"
                                  contentClassName={chainContextMenu ? 'invisible' : ''}
                                >
                                  <button
                                    type="button"
                                    disabled={c.disabled}
                                    onClick={() => {
                                      if (c.disabled) return
                                      onSelectChain(c.chain)
                                    }}
                                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left border transition-colors v2-focus-ring ${
                                      isContextTarget
                                        ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/60 ring-1 ring-[var(--v2-accent)]/30 text-[var(--v2-ink)]'
                                        : c.disabled
                                          ? 'pointer-events-none opacity-45 border-transparent text-[var(--v2-ink-muted)]'
                                          : isActive
                                            ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/25 text-[var(--v2-ink)] cursor-pointer'
                                            : 'border-transparent hover:bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] cursor-pointer'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <div className="w-5 h-5 rounded-full overflow-hidden flex items-center justify-center shrink-0">
                                        <ChainIcon chainKeyOrIconId={c.chain} name={c.name} size={24} className="rounded-full" />
                                      </div>
                                      <span className="text-[14px] font-medium truncate">{c.name}</span>
                                    </div>
                                    {isFeatured && (
                                      <Star className="w-3 h-3 shrink-0 fill-[var(--v2-accent)] text-[var(--v2-accent)]" />
                                    )}
                                  </button>
                                </Tooltip>
                              </div>
                            )
                          })
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Right Pane: Token Search, Quick Pills & List */}
              <div className={hasChainSwitcher ? 'flex-1 min-w-0 flex flex-col gap-3' : 'flex flex-col space-y-4'}>
                {/* Search Input */}
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--v2-ink-muted)]" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    placeholder="Search for a token or paste address"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="w-full rounded-xl pl-9.5 pr-4 py-2.5 text-base sm:text-xs text-[var(--v2-ink)] placeholder:text-[var(--v2-ink-subtle)] bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] hover:border-[var(--v2-ink-muted)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 focus:outline-none transition-[border-color,box-shadow] duration-150"
                  />
                </div>

                {/* Quick-Select Token Pills */}
                {hasChainSwitcher && quickTokens.length > 0 && !trimmedSearch && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {quickTokens.map((t) => {
                      const rowChainKey = t.chainKey || (isAllChains ? 'Arc' : activeChainKey)
                      const rowChainName = t.chainName || activeChainName
                      const isSelected = !isAllChains && selectedToken === t.symbol
                      return (
                        <button
                          key={`quick-${rowChainKey}-${t.symbol}`}
                          type="button"
                          onClick={() => {
                            onSelectToken(t.symbol, t.chainKey)
                            onClose()
                          }}
                          className={`inline-flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-full border cursor-pointer transition-colors v2-focus-ring ${
                            isSelected
                              ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/35 text-[var(--v2-accent)]'
                              : 'bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink)]'
                          }`}
                        >
                          <span className="relative inline-flex shrink-0">
                            {t.icon ? (
                              <img src={t.icon} alt={t.symbol} className="w-6 h-6 object-contain rounded-full" />
                            ) : t.web3TokenSymbol ? (
                              <span className="w-6 h-6 rounded-full overflow-hidden flex items-center justify-center">
                                <PinnedTokenIcon symbol={t.web3TokenSymbol} variant="branded" size={24} className="rounded-full" />
                              </span>
                            ) : (
                              <span className="w-6 h-6 rounded-full flex items-center justify-center font-bold text-[10px] bg-[var(--v2-accent-soft)] text-[var(--v2-accent)]">
                                {t.symbol.slice(0, 2)}
                              </span>
                            )}
                            <span
                              aria-hidden="true"
                              className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full ring-1 flex items-center justify-center overflow-hidden bg-[var(--v2-surface-solid)] ring-[var(--v2-surface-solid)]"
                            >
                              <ChainIcon chainKeyOrIconId={rowChainKey} name={rowChainName} size={12} className="rounded-full" />
                            </span>
                          </span>
                          <span className="text-xs font-semibold">{t.symbol}</span>
                        </button>
                      )
                    })}
                  </div>
                )}

                {/* Fast detected contract card when address is pasted in search */}
                {isSearchAddress && supportsCustom && (
                  <div className="p-3 rounded-2xl border flex items-center justify-between animate-fade-in bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/25">
                    <div className="min-w-0 pr-2">
                      <div className="text-xs font-semibold text-[var(--v2-ink)]">ERC-20 Address Detected</div>
                      <div className="text-[10px] font-mono truncate text-[var(--v2-accent)]">{trimmedSearch}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomAddress(trimmedSearch)
                        setView('custom')
                      }}
                      className="px-3 py-1.5 text-white text-xs font-semibold shrink-0 cursor-pointer rounded-full bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] transition-colors v2-focus-ring"
                    >
                      Inspect
                    </button>
                  </div>
                )}

                {/* Custom ERC-20 import entry */}
                {supportsCustom && (
                  <button
                    type="button"
                    onClick={() => {
                      setView('custom')
                      setInspectionError(null)
                    }}
                    className="w-full px-4 py-2 rounded-xl border border-dashed text-[11px] cursor-pointer flex items-center justify-between group border-[var(--v2-border-strong)] hover:border-[var(--v2-accent)] hover:bg-[var(--v2-accent-soft)]/50 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] transition-colors v2-focus-ring"
                  >
                    <div className="flex items-center gap-2.5">
                      <Plus className="w-3.5 h-3.5 group-hover:rotate-90 transition-transform text-[var(--v2-accent)]" />
                      <span>Import custom ERC-20 contract…</span>
                    </div>
                  </button>
                )}

                {/* Token List */}
                <div className={`${hasChainSwitcher ? 'max-h-[390px]' : 'max-h-[300px]'} overflow-y-auto overscroll-contain space-y-1 pr-1`}>
                  {!sortByUsdValue && customTokenRows}

                  {filteredTokens.length === 0 &&
                  filteredStoredTokens.length === 0 &&
                  (!selectedCustomToken || !supportsCustom) ? (
                    <div className="py-8 text-center text-xs text-[var(--v2-ink-muted)]">
                      No tokens found.
                    </div>
                  ) : (
                    <>
                      {ownedTokens.length > 0 && (
                        <div className="px-2 pt-0.5 pb-1 text-[11px] font-medium text-[var(--v2-ink-muted)]">
                          Your Tokens
                        </div>
                      )}
                      {(ownedTokens.length > 0 ? [
                        { key: 'owned', heading: null, items: ownedTokens },
                        ...(otherTokens.length > 0 ? [{ key: 'all', heading: 'Tokens', items: otherTokens }] : []),
                      ] : [
                        { key: 'all', heading: hasChainSwitcher ? 'Tokens' : null, items: otherTokens },
                      ]).map((section) => (
                        <React.Fragment key={section.key}>
                          {section.heading && (
                            <div className="px-2 pt-2 pb-1 text-[11px] font-medium text-[var(--v2-ink-muted)]">
                              {section.heading}
                            </div>
                          )}
                          {section.items.map((t) => {
                            const rowChainKey = t.chainKey || (isAllChains ? 'Arc' : activeChainKey)
                            const rowChainName = t.chainName || activeChainName
                            const isSelected = !isAllChains && selectedToken === t.symbol
                            const usdLabel = formatUsdValue(t.usdValue)
                            const shortAddr = hasChainSwitcher ? formatShortAddress(t.address, t.isNative) : undefined
                            const iconSize = hasChainSwitcher ? 'w-9 h-9' : 'w-7 h-7'
                            const iconPx = hasChainSwitcher ? 36 : 28
                            return (
                              <button
                                key={`${rowChainKey}:${t.symbol}`}
                                type="button"
                                onClick={() => {
                                  onSelectToken(t.symbol, t.chainKey)
                                  onClose()
                                }}
                                className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-2 cursor-pointer transition-colors v2-focus-ring ${
                                  isSelected
                                    ? 'bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/25 text-[var(--v2-ink)]'
                                    : 'hover:bg-[var(--v2-surface-subtle)] border border-transparent text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)]'
                                }`}
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <span className="relative inline-flex shrink-0">
                                    {t.icon ? (
                                      <img src={t.icon} alt={t.symbol} className={`${iconSize} object-contain rounded-full shrink-0`} />
                                    ) : t.web3TokenSymbol ? (
                                      <div className={`${iconSize} rounded-full overflow-hidden flex items-center justify-center shrink-0`}>
                                        {t.web3TokenSymbol === 's' || t.web3TokenSymbol === 'sonic' ? (
                                          <PinnedNetworkIcon name="sonic" variant="mono" size={24} className="text-[var(--v2-ink)]" />
                                        ) : t.web3TokenSymbol === 'xpl' || t.web3TokenSymbol === 'plasma' ? (
                                          <PinnedTokenIcon symbol="xpl" variant="mono" size={24} className="text-[var(--v2-ink)]" />
                                        ) : t.web3TokenSymbol === 'okb' || t.web3TokenSymbol === 'xlayer' || t.web3TokenSymbol === 'x-layer' ? (
                                          <PinnedTokenIcon symbol="okb" variant="mono" size={24} className="text-[var(--v2-ink)]" />
                                        ) : (
                                          <PinnedTokenIcon
                                            symbol={t.web3TokenSymbol}
                                            variant="branded"
                                            size={iconPx}
                                            className="rounded-full"
                                          />
                                        )}
                                      </div>
                                    ) : (
                                      <div className={`${iconSize} rounded-full flex items-center justify-center font-bold text-xs bg-[var(--v2-accent-soft)] text-[var(--v2-accent)]`}>
                                        {t.symbol.slice(0, 2)}
                                      </div>
                                    )}
                                    {hasChainSwitcher && (
                                      <span
                                        aria-hidden="true"
                                        className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full ring-2 flex items-center justify-center overflow-hidden bg-[var(--v2-surface-solid)] ring-[var(--v2-surface-solid)]"
                                      >
                                        <ChainIcon chainKeyOrIconId={rowChainKey} name={rowChainName} size={14} className="rounded-full" />
                                      </span>
                                    )}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-semibold text-xs sm:text-[13px] leading-tight truncate text-[var(--v2-ink)]">
                                        {t.symbol}
                                      </span>
                                      {hasChainSwitcher && !isAllChains && t.isNative && (
                                        <span className="px-1.5 py-0.5 rounded-md border text-[9px] font-medium leading-none shrink-0 bg-[var(--v2-surface-subtle)] border-[var(--v2-border)] text-[var(--v2-ink-muted)]">
                                          Gas Token
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] leading-tight truncate mt-0.5 text-[var(--v2-ink-muted)]">
                                      {isAllChains && t.chainName ? `${t.chainName} · ` : ''}{t.name}{shortAddr ? ` · ${shortAddr}` : ''}
                                    </div>
                                  </div>
                                </div>

                                <div className="text-right flex items-center gap-2 shrink-0">
                                  {(t.balanceDisplay || t.balance !== undefined) && (
                                    <div className="flex flex-col items-end v2-tabular" title={t.balanceDisplay?.exact}>
                                      {usdLabel && (
                                        <span className="text-xs font-semibold leading-tight text-[var(--v2-ink)]">
                                          {usdLabel}
                                        </span>
                                      )}
                                      <span
                                        className={`${
                                          usdLabel
                                            ? 'text-[11px] text-[var(--v2-ink-muted)]'
                                            : 'text-xs font-medium text-[var(--v2-ink)]'
                                        } leading-tight`}
                                      >
                                        {t.balanceDisplay?.text ?? t.balance}
                                      </span>
                                    </div>
                                  )}
                          
                                </div>
                              </button>
                            )
                          })}
                        </React.Fragment>
                      ))}
                    </>
                  )}
                  {sortByUsdValue && customTokenRows}
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Right-click context menu for starring/unstarring chains */}
      {chainContextMenu && (
        <div
          role="menu"
          style={chainContextMenu.bounds}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-[350] rounded-xl p-0.5 border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] shadow-[0_18px_40px_-14px_rgba(11,26,51,0.22)] animate-scale-in"
        >
          {(() => {
            const isStarred = starredChains.includes(chainContextMenu.chain)
            return (
              <button
                ref={chainMenuActionRef}
                type="button"
                role="menuitem"
                onClick={() => handleToggleStarChain(chainContextMenu.chain)}
                className="w-full h-full flex items-center gap-2.5 px-3 rounded-xl text-xs font-medium text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer v2-focus-ring"
              >
                <Star
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isStarred ? 'text-[var(--v2-ink-muted)]' : 'fill-[var(--v2-accent)] text-[var(--v2-accent)]'
                  }`}
                />
                <span>{isStarred ? 'Unstar chain' : 'Star chain'}</span>
              </button>
            )
          })()}
        </div>
      )}
    </div>,
    document.body
  )
}
