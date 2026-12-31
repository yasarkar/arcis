import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useAccount } from 'wagmi'
import { useClearOnWalletDisconnect } from '../hooks/useClearOnWalletDisconnect'
import {
  Clock,
  Activity,
  ArrowRightLeft,
  Globe,
  Bot,
  RotateCcw,
  RefreshCw,
  Download,
  ChevronDown,
  FileSpreadsheet,
  FileJson,
} from 'lucide-react'
import {
  historyDisplayTxHash,
  resolveHistoryItemMode,
  type HistoryItem,
} from '../utils/history'
import { useWalletHistory } from '../hooks/useWalletHistory'
import { DEFAULT_TOKEN_PRICES, normalizeTokenSymbol } from '../services/tokenPriceService'
import { useLiveTokenPrices } from '../hooks/useLiveTokenPrices'
import { usePrivacy } from '../hooks/usePrivacy'
import { requestFullWalletConnect } from '../config/walletConfigStore'
import { ReceiptModal } from './ReceiptModal'
import { ChainIcon } from './common/ChainIcon'
import { getChainIconId } from '../config/chainMeta'
import { getActiveArcKey, getNetwork, type NetworkMode } from '../config/networks/networkRegistry'
import { useNetworkMode } from '../context/NetworkModeContext'
import {
  HistoryFilterToolbar,
  HistoryTableHeader,
  HistoryTableRow,
  HistoryPagination,
  type HistoryFilterType,
  type HistorySortField,
  type HistorySortDirection,
  formatDisplayDate,
  formatChain,
  getItemRawAmount,
  getItemUsdcValue,
  isDisplayableHistoryItem,
  isProviderClaimEntry,
  resolveHistoricalUsdValue,
  sortHistoryItems,
  getRelativeTime,
  readHistoryUrlState,
  writeHistoryUrlState,
  parseMultiFilterParam,
  serializeMultiFilterParam,
  matchesHistoryActionFilter,
  downloadHistory,
  HistoryCard,
  HistoryQuickPreviewPopover,
  HistoryEmptyState,
  type HistoryExportFormat,
} from './history'

/** Value for a `datetime-local` input at a given timestamp (local time with seconds). */
const toDatetimeLocal = (timestamp: number) => {
  const date = new Date(timestamp)
  const pad = (value: number) => value.toString().padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

interface HistoryTableProps {
  walletAddress?: string
}

/** Determines whether a history row belongs to the active Testnet or Mainnet environment. */
export function isHistoryItemInMode(
  item: Pick<HistoryItem, 'networkMode' | 'sourceChain' | 'destChain'>,
  mode: NetworkMode
): boolean {
  return resolveHistoryItemMode(item) === mode
}

/** Default network filter options shown in History for each environment. */
export function getDefaultHistoryNetworksForMode(mode: NetworkMode): Array<{ id: string; name: string; rawKey: string }> {
  if (mode === 'mainnet') {
    return [
      { id: 'arc', name: 'Arc', rawKey: 'Arc' },
      { id: 'base', name: 'Base', rawKey: 'Base' },
      { id: 'ethereum', name: 'Ethereum', rawKey: 'Ethereum' },
      { id: 'avalanche', name: 'Avalanche', rawKey: 'Avalanche' },
      { id: 'arbitrum', name: 'Arbitrum One', rawKey: 'Arbitrum' },
      { id: 'optimism', name: 'OP Mainnet', rawKey: 'Optimism' },
      { id: 'polygon', name: 'Polygon PoS', rawKey: 'Polygon' },
      { id: 'solana', name: 'Solana', rawKey: 'Solana' },
    ]
  }
  return [
    { id: 'arc', name: 'Arc Testnet', rawKey: 'Arc_Testnet' },
    { id: 'base', name: 'Base Sepolia', rawKey: 'Base_Sepolia' },
    { id: 'ethereum', name: 'Ethereum Sepolia', rawKey: 'Ethereum_Sepolia' },
    { id: 'avalanche', name: 'Avalanche Fuji', rawKey: 'Avalanche_Fuji' },
    { id: 'arbitrum', name: 'Arbitrum Sepolia', rawKey: 'Arbitrum_Sepolia' },
    { id: 'optimism', name: 'Optimism Sepolia', rawKey: 'Optimism_Sepolia' },
    { id: 'polygon', name: 'Polygon Amoy', rawKey: 'Polygon_Amoy_Testnet' },
    { id: 'solana', name: 'Solana Devnet', rawKey: 'Solana_Devnet' },
  ]
}

export default function HistoryTable({ walletAddress }: HistoryTableProps = {}) {
  const { mode: networkMode, isMainnet } = useNetworkMode()
  const defaultArcKey = getActiveArcKey(networkMode)
  const defaultArcName = isMainnet ? 'Arc' : 'Arc Testnet'

  const { address: wagmiAddress } = useAccount()
  const activeWalletAddress = (walletAddress !== undefined ? walletAddress : (wagmiAddress || '')).toLowerCase().trim()

  const { isPrivate: globalPrivate, settings } = usePrivacy()

  // P1-1: filters are hydrated from the URL, so a reload, the back button or a
  // shared link restores the same view.
  const [initialUrlState] = useState(readHistoryUrlState)

  const {
    history,
    isLoading,
    isRefreshing,
    fetchError,
    lastSyncedAt,
    refresh: refreshWalletHistory,
  } = useWalletHistory(activeWalletAddress)
  const [activeActionFilters, setActiveActionFilters] = useState<HistoryFilterType[]>(
    () => parseMultiFilterParam(initialUrlState.type) as HistoryFilterType[]
  )
  const [searchTerm, setSearchTerm] = useState(initialUrlState.q)
  // P1-6: without a debounce every keystroke re-filters the whole table.
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState(initialUrlState.q)
  const [hoveredRecipient, setHoveredRecipient] = useState<string | null>(null)
  const [timeFormat, setTimeFormat] = useState<'relative' | 'utc'>(initialUrlState.timeFormat)
  const handleToggleTimeFormat = useCallback(() => {
    setTimeFormat((prev) => (prev === 'relative' ? 'utc' : 'relative'))
  }, [])
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const copyTimerRef = useRef<number | null>(null)
  const [previewState, setPreviewState] = useState<{ item: HistoryItem; anchorEl: HTMLElement } | null>(null)

  const handleTogglePreview = useCallback((item: HistoryItem, anchorEl: HTMLElement) => {
    setPreviewState((prev) => (prev?.item.id === item.id ? null : { item, anchorEl }))
  }, [])

  const handleClosePreview = useCallback(() => {
    setPreviewState(null)
  }, [])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const handleCopy = useCallback(async (value: string, copyKey: string) => {
    if (!value) return
    try {
      await navigator.clipboard?.writeText(value)
      setCopiedId(copyKey)
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId((current) => (current === copyKey ? null : current))
      }, 2000)
    } catch {
      // Clipboard API unavailable (non-secure context or denied permission)
    }
  }, [])

  // Live prices convert EURC / wETH / cirBTC rows into USDC-equivalent values for
  // the amount filter and amount sort. `DEFAULT_TOKEN_PRICES` covers the first paint.
  const { data: livePrices } = useLiveTokenPrices()
  const priceMap = livePrices || DEFAULT_TOKEN_PRICES

  // Receipt Modal state
  const [selectedReceiptItem, setSelectedReceiptItem] = useState<HistoryItem | null>(null)
  const [isReceiptModalOpen, setIsReceiptModalOpen] = useState(false)
  // P1-1: `?tx=<hash>` deep-links one transaction's receipt.
  const [deepLinkedTx, setDeepLinkedTx] = useState<string | null>(initialUrlState.tx)

  // Column Sorting state - unified atomic state for instant, two-directional toggle
  const [{ sortField, sortDirection }, setSortState] = useState<{
    sortField: HistorySortField
    sortDirection: HistorySortDirection
  }>({
    sortField: initialUrlState.sortField,
    sortDirection: initialUrlState.sortDirection,
  })

  const handleSort = useCallback((field: HistorySortField) => {
    setSortState((prev) => ({
      sortField: field,
      sortDirection:
        prev.sortField === field
          ? prev.sortDirection === 'desc'
            ? 'asc'
            : 'desc'
          : 'desc',
    }))
  }, [])


  // Network filter modal state
  const [showNetworkFilter, setShowNetworkFilter] = useState(false)
  const [activeNetworkFilters, setActiveNetworkFilters] = useState<string[]>(
    () => parseMultiFilterParam(initialUrlState.network)
  )

  // Type filter modal state
  const [showTypeFilter, setShowTypeFilter] = useState(false)

  // Time filter modal states
  const [showTimeFilter, setShowTimeFilter] = useState(false)
  const [timePreset, setTimePreset] = useState<string | null>(null)
  const [fromDate, setFromDate] = useState(
    initialUrlState.from !== undefined ? toDatetimeLocal(initialUrlState.from) : ''
  )
  const [toDate, setToDate] = useState(
    initialUrlState.to !== undefined ? toDatetimeLocal(initialUrlState.to) : ''
  )
  const [activeTimeFilter, setActiveTimeFilter] = useState<{ from?: number; to?: number } | null>(
    initialUrlState.from !== undefined || initialUrlState.to !== undefined
      ? { from: initialUrlState.from, to: initialUrlState.to }
      : null
  )
  const [activePickerTarget, setActivePickerTarget] = useState<'from' | 'to' | null>(null)

  // Amount filter modal states
  const [showAmountFilter, setShowAmountFilter] = useState(false)
  const [amountPreset, setAmountPreset] = useState<string | null>(null)
  const [minAmount, setMinAmount] = useState(
    initialUrlState.min !== undefined ? String(initialUrlState.min) : ''
  )
  const [maxAmount, setMaxAmount] = useState(
    initialUrlState.max !== undefined ? String(initialUrlState.max) : ''
  )
  const [activeAmountFilter, setActiveAmountFilter] = useState<{ min?: number; max?: number } | null>(
    initialUrlState.min !== undefined || initialUrlState.max !== undefined
      ? { min: initialUrlState.min, max: initialUrlState.max }
      : null
  )

  // USD Value filter modal states
  const [showValueFilter, setShowValueFilter] = useState(false)
  const [valuePreset, setValuePreset] = useState<string | null>(null)
  const [minValue, setMinValue] = useState(
    initialUrlState.vmin !== undefined ? String(initialUrlState.vmin) : ''
  )
  const [maxValue, setMaxValue] = useState(
    initialUrlState.vmax !== undefined ? String(initialUrlState.vmax) : ''
  )
  const [activeValueFilter, setActiveValueFilter] = useState<{ min?: number; max?: number } | null>(
    initialUrlState.vmin !== undefined || initialUrlState.vmax !== undefined
      ? { min: initialUrlState.vmin, max: initialUrlState.vmax }
      : null
  )

  // Recipient filter modal states
  const [showRecipientFilter, setShowRecipientFilter] = useState(false)
  const [recipientSearch, setRecipientSearch] = useState(initialUrlState.recipient)
  const [activeRecipientFilter, setActiveRecipientFilter] = useState<string | null>(
    initialUrlState.recipient || null
  )

  // Pagination state (10 rows per page by default, 10/25/50/100 selectable)
  const [currentPage, setCurrentPage] = useState(initialUrlState.page)
  const [pageSize, setPageSize] = useState(initialUrlState.pageSize)

  // Systematic input and state clearing on wallet disconnect
  const resetFormInputs = useCallback(() => {
    setSearchTerm('')
    setDebouncedSearchTerm('')
    setDeepLinkedTx(null)
    setFromDate('')
    setToDate('')
    setMinAmount('')
    setMaxAmount('')
    setMinValue('')
    setMaxValue('')
    setRecipientSearch('')
    setActiveTimeFilter(null)
    setActiveAmountFilter(null)
    setActiveValueFilter(null)
    setActiveRecipientFilter(null)
    setTimePreset(null)
    setAmountPreset(null)
    setValuePreset(null)
    setShowNetworkFilter(false)
    setShowTimeFilter(false)
    setShowAmountFilter(false)
    setShowValueFilter(false)
    setShowTypeFilter(false)
    setShowRecipientFilter(false)
    setActiveActionFilters([])
    setActiveNetworkFilters([])
    setPreviewState(null)
    setSelectedReceiptItem(null)
    setIsReceiptModalOpen(false)
    setSortState({ sortField: 'time', sortDirection: 'desc' })
    setCurrentPage(1)
  }, [])

  useClearOnWalletDisconnect(resetFormInputs)

  // Clear filters when a wallet DISCONNECTS, not on a first load without one:
  // wiping on mount would discard filters hydrated from a shared URL before the
  // visitor has connected.
  const hadWalletRef = useRef(false)
  useEffect(() => {
    if (activeWalletAddress) {
      hadWalletRef.current = true
      return
    }
    if (hadWalletRef.current) {
      hadWalletRef.current = false
      resetFormInputs()
    }
  }, [activeWalletAddress, resetFormInputs])

  // ── URL state (P1-1) ─────────────────────────────────────────────────────────
  // `filtersRef` lets popstate distinguish a filter change (which resets to page 1)
  // from a page-only change (which must be restored exactly).
  const filtersRef = useRef({
    type: serializeMultiFilterParam(activeActionFilters),
    network: serializeMultiFilterParam(activeNetworkFilters),
    q: debouncedSearchTerm,
    from: activeTimeFilter?.from,
    to: activeTimeFilter?.to,
    min: activeAmountFilter?.min,
    max: activeAmountFilter?.max,
    vmin: activeValueFilter?.min,
    vmax: activeValueFilter?.max,
    recipient: activeRecipientFilter || '',
    sortField,
    sortDirection,
  })
  filtersRef.current = {
    type: serializeMultiFilterParam(activeActionFilters),
    network: serializeMultiFilterParam(activeNetworkFilters),
    q: debouncedSearchTerm,
    from: activeTimeFilter?.from,
    to: activeTimeFilter?.to,
    min: activeAmountFilter?.min,
    max: activeAmountFilter?.max,
    vmin: activeValueFilter?.min,
    vmax: activeValueFilter?.max,
    recipient: activeRecipientFilter || '',
    sortField,
    sortDirection,
  }
  const pendingRestorePageRef = useRef<number | null>(null)

  // Back/forward must rebuild the filter set, not just the page number.
  useEffect(() => {
    const applyUrlState = () => {
      const next = readHistoryUrlState()
      const prev = filtersRef.current
      const filtersChanged =
        next.type !== prev.type ||
        next.network !== prev.network ||
        next.q !== prev.q ||
        next.from !== prev.from ||
        next.to !== prev.to ||
        next.min !== prev.min ||
        next.max !== prev.max ||
        next.vmin !== prev.vmin ||
        next.vmax !== prev.vmax ||
        next.recipient !== prev.recipient ||
        next.sortField !== prev.sortField ||
        next.sortDirection !== prev.sortDirection

      if (filtersChanged) pendingRestorePageRef.current = next.page
      else setCurrentPage(next.page)

      setActiveActionFilters(parseMultiFilterParam(next.type) as HistoryFilterType[])
      setActiveNetworkFilters(parseMultiFilterParam(next.network))
      setSearchTerm(next.q)
      setDebouncedSearchTerm(next.q)
      setActiveTimeFilter(
        next.from !== undefined || next.to !== undefined ? { from: next.from, to: next.to } : null
      )
      setFromDate(next.from !== undefined ? toDatetimeLocal(next.from) : '')
      setToDate(next.to !== undefined ? toDatetimeLocal(next.to) : '')
      setTimePreset(null)
      setActiveAmountFilter(
        next.min !== undefined || next.max !== undefined ? { min: next.min, max: next.max } : null
      )
      setMinAmount(next.min !== undefined ? String(next.min) : '')
      setMaxAmount(next.max !== undefined ? String(next.max) : '')
      setAmountPreset(null)
      setActiveValueFilter(
        next.vmin !== undefined || next.vmax !== undefined ? { min: next.vmin, max: next.vmax } : null
      )
      setMinValue(next.vmin !== undefined ? String(next.vmin) : '')
      setMaxValue(next.vmax !== undefined ? String(next.vmax) : '')
      setValuePreset(null)
      setActiveRecipientFilter(next.recipient || null)
      setRecipientSearch(next.recipient)
      setSortState({ sortField: next.sortField, sortDirection: next.sortDirection })
      setPageSize(next.pageSize)
      setTimeFormat(next.timeFormat)
      if (next.tx) {
        setDeepLinkedTx(next.tx)
      } else {
        setDeepLinkedTx(null)
        setIsReceiptModalOpen(false)
        setSelectedReceiptItem(null)
      }
    }

    window.addEventListener('popstate', applyUrlState)
    return () => window.removeEventListener('popstate', applyUrlState)
  }, [])

  // Mirror the filter set into the URL (replaceState; no history spam).
  useEffect(() => {
    const timer = setTimeout(() => {
      writeHistoryUrlState({
        type: serializeMultiFilterParam(activeActionFilters),
        network: serializeMultiFilterParam(activeNetworkFilters),
        q: debouncedSearchTerm,
        from: activeTimeFilter?.from,
        to: activeTimeFilter?.to,
        min: activeAmountFilter?.min,
        max: activeAmountFilter?.max,
        vmin: activeValueFilter?.min,
        vmax: activeValueFilter?.max,
        recipient: activeRecipientFilter || '',
        sortField,
        sortDirection,
        page: currentPage,
        pageSize,
        timeFormat,
        tx: deepLinkedTx,
      })
    }, 250)
    return () => clearTimeout(timer)
  }, [
    activeActionFilters,
    activeNetworkFilters,
    debouncedSearchTerm,
    activeTimeFilter,
    activeAmountFilter,
    activeValueFilter,
    activeRecipientFilter,
    sortField,
    sortDirection,
    currentPage,
    pageSize,
    timeFormat,
    deepLinkedTx,
  ])

  // P1-6: debounce the search box before re-filtering.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearchTerm(searchTerm), 200)
    return () => clearTimeout(timer)
  }, [searchTerm])

  // Reset to page 1 whenever a filter or the sort order changes — except when the
  // change came from popstate, where the URL's page must win.
  useEffect(() => {
    if (pendingRestorePageRef.current !== null) {
      const page = pendingRestorePageRef.current
      pendingRestorePageRef.current = null
      setCurrentPage(page)
      return
    }
    setCurrentPage(1)
  }, [debouncedSearchTerm, activeActionFilters, activeNetworkFilters, activeAmountFilter, activeValueFilter, activeTimeFilter, activeRecipientFilter, sortField, sortDirection])

  // ── Freshness (P1-2) ─────────────────────────────────────────────────────────
  // "Just now" must age on its own; re-render once a minute while relative time is shown.
  const [, setClockTick] = useState(0)
  useEffect(() => {
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      setClockTick((tick) => tick + 1)
    }, 60_000)
    return () => clearInterval(interval)
  }, [])

  // `?tx=` deep link: open that transaction's receipt once the row is available.
  useEffect(() => {
    if (!deepLinkedTx || isReceiptModalOpen) return
    const target = deepLinkedTx.toLowerCase()
    const match = history.find(
      (item) =>
        item.txHash?.toLowerCase() === target ||
        item.destTxHash?.toLowerCase() === target
    )
    if (match) {
      setSelectedReceiptItem(match)
      setIsReceiptModalOpen(true)
    }
  }, [deepLinkedTx, history, isReceiptModalOpen])

  const handleRetryFetch = useCallback(() => {
    if (!activeWalletAddress) return
    void refreshWalletHistory()
  }, [activeWalletAddress, refreshWalletHistory])

  // P1-2: a manual refresh keeps the current rows visible (no skeleton) and spins the icon.
  const handleRefresh = useCallback(() => {
    if (!activeWalletAddress) return
    void refreshWalletHistory()
  }, [activeWalletAddress, refreshWalletHistory])

  const handlePageSizeChange = useCallback((size: number) => {
    setPageSize(size)
    setCurrentPage(1)
  }, [])

  // P1-1: opening a receipt makes it shareable (`?tx=`); closing clears the deep link.
  const openReceipt = useCallback((item: HistoryItem) => {
    setSelectedReceiptItem(item)
    setIsReceiptModalOpen(true)
    setDeepLinkedTx(historyDisplayTxHash(item))
  }, [])

  // Close filter popovers on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      if (
        !target.closest('.filter-popover-container') &&
        !target.closest('.calendar-picker-popover')
      ) {
        setShowNetworkFilter(false)
        setShowTimeFilter(false)
        setShowAmountFilter(false)
        setShowValueFilter(false)
        setShowTypeFilter(false)
        setShowRecipientFilter(false)
        setActivePickerTarget(null)
      }
    }
    window.addEventListener('click', handleOutsideClick)
    return () => window.removeEventListener('click', handleOutsideClick)
  }, [])

  // Preset Handlers
  const handleTimePresetSelect = (presetId: string) => {
    setTimePreset(presetId)
    const now = Date.now()
    let fromTs = 0
    let toTs = now

    if (presetId === '1h') {
      fromTs = now - 3600 * 1000
    } else if (presetId === '24h') {
      fromTs = now - 24 * 3600 * 1000
    } else if (presetId === '7d') {
      fromTs = now - 7 * 24 * 3600 * 1000
    } else if (presetId === 'first1h') {
      const inMode = history.filter((item) => isHistoryItemInMode(item, networkMode))
      if (inMode.length > 0) {
        const sorted = [...inMode].sort((a, b) => a.timestamp - b.timestamp)
        fromTs = sorted[0].timestamp
        toTs = fromTs + 3600 * 1000
      } else {
        fromTs = now - 3600 * 1000
      }
    }

    setFromDate(toDatetimeLocal(fromTs))
    setToDate(toDatetimeLocal(toTs))
  }

  const handleApplyTimeFilter = () => {
    const fromTs = fromDate ? new Date(fromDate).getTime() : undefined
    const toTs = toDate ? new Date(toDate).getTime() : undefined
    if (fromTs || toTs) {
      setActiveTimeFilter({ from: fromTs, to: toTs })
    } else {
      setActiveTimeFilter(null)
    }
    setShowTimeFilter(false)
  }

  const handleResetTimeFilter = useCallback(() => {
    setFromDate('')
    setToDate('')
    setTimePreset(null)
    setActiveTimeFilter(null)
    setShowTimeFilter(false)
  }, [])

  const handleAmountPresetSelect = (presetId: string) => {
    setAmountPreset(presetId)
    if (presetId === '<10') {
      setMinAmount('')
      setMaxAmount('10')
    } else if (presetId === '10-100') {
      setMinAmount('10')
      setMaxAmount('100')
    } else if (presetId === '100-1000') {
      setMinAmount('100')
      setMaxAmount('1000')
    } else if (presetId === '>1000') {
      setMinAmount('1000')
      setMaxAmount('')
    }
  }

  const parseRangeBound = (raw: string): number | undefined => {
    if (raw.trim() === '') return undefined
    const parsed = parseFloat(raw)
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
  }

  const normalizeRange = (minVal?: number, maxVal?: number): { min?: number; max?: number } | null => {
    if (minVal === undefined && maxVal === undefined) return null
    if (minVal !== undefined && maxVal !== undefined && minVal > maxVal) {
      return { min: maxVal, max: minVal }
    }
    return { min: minVal, max: maxVal }
  }

  const handleApplyAmountFilter = () => {
    const range = normalizeRange(parseRangeBound(minAmount), parseRangeBound(maxAmount))
    setActiveAmountFilter(range)
    if (range) {
      setMinAmount(range.min !== undefined ? String(range.min) : '')
      setMaxAmount(range.max !== undefined ? String(range.max) : '')
    }
    setShowAmountFilter(false)
  }

  const handleResetAmountFilter = useCallback(() => {
    setMinAmount('')
    setMaxAmount('')
    setAmountPreset(null)
    setActiveAmountFilter(null)
    setShowAmountFilter(false)
  }, [])

  const handleValuePresetSelect = (presetId: string) => {
    setValuePreset(presetId)
    if (presetId === '1-100') {
      setMinValue('1')
      setMaxValue('100')
    } else if (presetId === '100-500') {
      setMinValue('100')
      setMaxValue('500')
    } else if (presetId === '500-1000') {
      setMinValue('500')
      setMaxValue('1000')
    } else if (presetId === '>1000') {
      setMinValue('1000')
      setMaxValue('')
    }
  }

  const handleApplyValueFilter = () => {
    const range = normalizeRange(parseRangeBound(minValue), parseRangeBound(maxValue))
    setActiveValueFilter(range)
    if (range) {
      setMinValue(range.min !== undefined ? String(range.min) : '')
      setMaxValue(range.max !== undefined ? String(range.max) : '')
    }
    setShowValueFilter(false)
  }

  const handleResetValueFilter = useCallback(() => {
    setMinValue('')
    setMaxValue('')
    setValuePreset(null)
    setActiveValueFilter(null)
    setShowValueFilter(false)
  }, [])

  const handleApplyRecipientFilter = () => {
    if (recipientSearch.trim()) {
      setActiveRecipientFilter(recipientSearch.trim())
    } else {
      setActiveRecipientFilter(null)
    }
    setShowRecipientFilter(false)
  }

  const handleResetRecipientFilter = useCallback(() => {
    setRecipientSearch('')
    setActiveRecipientFilter(null)
    setShowRecipientFilter(false)
  }, [])

  const handleToggleNetworkFilter = useCallback((netId: string) => {
    setActiveNetworkFilters((prev) =>
      prev.includes(netId) ? prev.filter((item) => item !== netId) : [...prev, netId]
    )
  }, [])

  const handleClearNetworkFilters = useCallback(() => {
    setActiveNetworkFilters([])
  }, [])

  const handleToggleActionFilter = useCallback((action: HistoryFilterType) => {
    setActiveActionFilters((prev) =>
      prev.includes(action) ? prev.filter((item) => item !== action) : [...prev, action]
    )
  }, [])

  const handleClearActionFilters = useCallback(() => {
    setActiveActionFilters([])
  }, [])

  const handleClearAllFilters = useCallback(() => {
    setSearchTerm('')
    setActiveActionFilters([])
    setActiveNetworkFilters([])
    handleResetAmountFilter()
    handleResetValueFilter()
    handleResetTimeFilter()
    handleResetRecipientFilter()
  }, [handleResetAmountFilter, handleResetValueFilter, handleResetTimeFilter, handleResetRecipientFilter])

  const activeFilterCount = [
    searchTerm.trim() !== '',
    activeActionFilters.length > 0,
    activeNetworkFilters.length > 0,
    activeAmountFilter !== null,
    activeValueFilter !== null,
    activeTimeFilter !== null,
    activeRecipientFilter !== null,
  ].filter(Boolean).length

  const hasActiveFilters = activeFilterCount > 0

  const amountLabel = useMemo(() => {
    if (!activeAmountFilter) return null
    const { min, max } = activeAmountFilter
    if (min !== undefined && max !== undefined) {
      return `${min} - ${max} USDC`
    }
    if (min !== undefined) {
      return `≥ ${min} USDC`
    }
    if (max !== undefined) {
      return `≤ ${max} USDC`
    }
    return null
  }, [activeAmountFilter])

  const valueLabel = useMemo(() => {
    if (!activeValueFilter) return null
    const { min, max } = activeValueFilter
    if (min !== undefined && max !== undefined) {
      return `$${min} - $${max}`
    }
    if (min !== undefined) {
      return `≥ $${min}`
    }
    if (max !== undefined) {
      return `≤ $${max}`
    }
    return null
  }, [activeValueFilter])

  const timeLabel = useMemo(() => {
    if (!activeTimeFilter) return null
    if (timePreset === '1h') return 'Last 1 Hour'
    if (timePreset === '24h') return 'Last 24 Hours'
    if (timePreset === '7d') return 'Last 7 Days'
    if (timePreset === 'first1h') return 'First 1 Hour'

    const { from, to } = activeTimeFilter
    if (from && to) {
      const fromStr = new Date(from).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      const toStr = new Date(to).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      return `${fromStr} - ${toStr}`
    }
    if (from) {
      return `From ${new Date(from).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
    }
    if (to) {
      return `Until ${new Date(to).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
    }
    return 'Custom Range'
  }, [activeTimeFilter, timePreset])

  // Reset stale network/action filters, preview & open receipt when switching between Testnet and Mainnet
  const prevNetworkModeRef = useRef(networkMode)
  useEffect(() => {
    if (prevNetworkModeRef.current === networkMode) return
    prevNetworkModeRef.current = networkMode
    setActiveNetworkFilters([])
    setActiveActionFilters([])
    setShowNetworkFilter(false)
    setShowTypeFilter(false)
    setPreviewState(null)
    setDeepLinkedTx(null)
    setIsReceiptModalOpen(false)
    setSelectedReceiptItem(null)
    setCurrentPage(1)
  }, [networkMode])

  const modeHistory = useMemo(
    () => (history || []).filter((item) => isHistoryItemInMode(item, networkMode)),
    [history, networkMode]
  )

  // Records this view can ever show in the active mode (settled rows for the active wallet).
  // Kept apart from `filteredHistory` so the empty state distinguishes empty mode history from
  // filters that matched nothing.
  const settledHistoryCount = useMemo(
    () => modeHistory.filter((item) => isDisplayableHistoryItem(item, activeWalletAddress)).length,
    [modeHistory, activeWalletAddress]
  )

  const filterFacets = useMemo(() => {
    const networkCounts: Record<string, number> = {}
    const actionCounts: Record<string, number> = {}
    let totalCount = 0
    let selectedNetworkCount = 0
    let selectedActionCount = 0

    for (const item of modeHistory) {
      if (!isDisplayableHistoryItem(item, activeWalletAddress)) continue
      totalCount += 1

      const srcId = getChainIconId(item.sourceChain || defaultArcKey)
      const dstId = item.destChain ? getChainIconId(item.destChain) : null
      const srcRaw = (item.sourceChain || defaultArcKey).toLowerCase()
      const dstRaw = (item.destChain || '').toLowerCase()

      networkCounts[srcId] = (networkCounts[srcId] ?? 0) + 1
      if (dstId && dstId !== srcId) {
        networkCounts[dstId] = (networkCounts[dstId] ?? 0) + 1
      }

      if (
        activeNetworkFilters.length === 0 ||
        activeNetworkFilters.some((selected) => {
          const filterLower = selected.toLowerCase()
          return (
            srcId === filterLower ||
            srcRaw === filterLower ||
            dstId === filterLower ||
            dstRaw === filterLower
          )
        })
      ) {
        selectedNetworkCount += 1
      }

      actionCounts[item.type] = (actionCounts[item.type] ?? 0) + 1
      if (isMainnet) {
        for (const id of [
          'earn_deposit',
          'earn_withdraw',
          'claim_rewards',
          'borrow',
          'add_collateral',
          'repay',
          'close_loan',
        ] as const) {
          if (matchesHistoryActionFilter(item, id, true)) {
            actionCounts[id] = (actionCounts[id] ?? 0) + 1
          }
        }
        if (item.type === 'deposit' && item.poolName) {
          actionCounts.deposit = Math.max(0, (actionCounts.deposit ?? 0) - 1)
        }
      }

      if (
        activeActionFilters.length === 0 ||
        activeActionFilters.some((selected) => matchesHistoryActionFilter(item, selected, isMainnet))
      ) {
        selectedActionCount += 1
      }
    }

    return { networkCounts, actionCounts, totalCount, selectedNetworkCount, selectedActionCount }
  }, [modeHistory, activeWalletAddress, defaultArcKey, activeNetworkFilters, activeActionFilters, isMainnet])

  const filteredHistory = useMemo(() => {
    return modeHistory.filter((item) => {
      // Only the active wallet's settled transactions belong in the table. Pending
      // and failed rows are stored and returned truthfully (they are no longer
      // relabelled as success), but this view shows completed activity only.
      if (!isDisplayableHistoryItem(item, activeWalletAddress)) return false

      if (activeActionFilters.length > 0) {
        const matchesAction = activeActionFilters.some((selected) =>
          matchesHistoryActionFilter(item, selected, isMainnet)
        )
        if (!matchesAction) return false
      }

      if (activeNetworkFilters.length > 0) {
        const srcIcon = getChainIconId(item.sourceChain || defaultArcKey)
        const dstIcon = item.destChain ? getChainIconId(item.destChain) : null
        const srcRaw = (item.sourceChain || defaultArcKey).toLowerCase()
        const dstRaw = (item.destChain || '').toLowerCase()

        const matchesNetwork = activeNetworkFilters.some((selected) => {
          const filterLower = selected.toLowerCase()
          return (
            srcIcon === filterLower ||
            srcRaw === filterLower ||
            dstIcon === filterLower ||
            dstRaw === filterLower
          )
        })

        if (!matchesNetwork) return false
      }

      if (debouncedSearchTerm) {
        const term = debouncedSearchTerm.toLowerCase().trim()
        // P1-6: hashes, addresses, memos and pool names were searchable; token
        // symbols, chain names, service names and the operation itself were not.
        const matchesHash =
          item.txHash.toLowerCase().includes(term) ||
          Boolean(item.destTxHash && item.destTxHash.toLowerCase().includes(term))
        const matchesRecipient = Boolean(item.recipient?.toLowerCase().includes(term))
        const matchesMemo = Boolean(item.memo?.toLowerCase().includes(term))
        const matchesMemoId = Boolean(item.memoId?.toLowerCase().includes(term))
        const matchesPool = Boolean(item.poolName?.toLowerCase().includes(term))
        const matchesService = Boolean(item.serviceName?.toLowerCase().includes(term))
        const matchesType = item.type.toLowerCase().includes(term)
        const matchesToken = [item.tokenSymbol, item.tokenIn, item.tokenOut, item.tokenB].some(
          (symbol) => symbol && symbol.toLowerCase().includes(term)
        )
        const matchesChain = [item.sourceChain, item.destChain].some(
          (chain) => chain && (chain.toLowerCase().includes(term) || formatChain(chain).toLowerCase().includes(term))
        )
        if (
          !matchesHash &&
          !matchesRecipient &&
          !matchesMemo &&
          !matchesMemoId &&
          !matchesPool &&
          !matchesService &&
          !matchesType &&
          !matchesToken &&
          !matchesChain
        ) {
          return false
        }
      }

      if (activeTimeFilter) {
        if (activeTimeFilter.from && item.timestamp < activeTimeFilter.from) return false
        if (activeTimeFilter.to && item.timestamp > activeTimeFilter.to) return false
      }

      if (activeAmountFilter) {
        // Align with sorting: prefer recorded tx-time USD, then live USDC-equivalent value.
        // A row with no usable valuation is never hidden by an amount range filter.
        const itemUsdc = resolveHistoricalUsdValue(item).value ?? getItemUsdcValue(item, priceMap)
        if (itemUsdc !== null) {
          if (activeAmountFilter.min !== undefined && !isNaN(activeAmountFilter.min) && itemUsdc < activeAmountFilter.min) return false
          if (activeAmountFilter.max !== undefined && !isNaN(activeAmountFilter.max) && itemUsdc > activeAmountFilter.max) return false
        }
      }

      if (activeValueFilter) {
        const txUsd = resolveHistoricalUsdValue(item).value
        if (txUsd === null) return false
        if (activeValueFilter.min !== undefined && !isNaN(activeValueFilter.min) && txUsd < activeValueFilter.min) return false
        if (activeValueFilter.max !== undefined && !isNaN(activeValueFilter.max) && txUsd > activeValueFilter.max) return false
      }

      if (activeRecipientFilter) {
        const rFilter = activeRecipientFilter.toLowerCase()
        const matchesRecipient = item.recipient?.toLowerCase().includes(rFilter)
        const matchesDestChain = item.destChain?.toLowerCase().includes(rFilter)
        if (!matchesRecipient && !matchesDestChain) return false
      }

      return true
    })
  }, [
    modeHistory,
    defaultArcKey,
    activeWalletAddress,
    activeActionFilters,
    activeNetworkFilters,
    isMainnet,
    debouncedSearchTerm,
    activeTimeFilter,
    activeAmountFilter,
    activeValueFilter,
    activeRecipientFilter,
    priceMap,
  ])

  // Derived real KPI statistics from loaded wallet history (active wallet's settled transactions only)
  const kpiStats = useMemo(() => {
    const successfulHistory = modeHistory.filter((item) => isDisplayableHistoryItem(item, activeWalletAddress))
    if (successfulHistory.length === 0) {
      return {
        totalTx: 0,
        volumeUsdc: 0,
        uniqueChainsCount: 0,
        chainNames: '',
        activeChains: [] as { id: string; name: string; rawKey: string }[],
        aiCallsCount: 0,
        aiSpentUsdc: 0,
      }
    }

    let volumeUsdc = 0
    let aiCallsCount = 0
    let aiSpentUsdc = 0

    // Rigorous network resolution & deduplication map
    const networksMap = new Map<string, { id: string; name: string; rawKey: string }>()

    const registerNetwork = (rawChain?: string) => {
      if (!rawChain || !rawChain.trim()) return
      const trimmed = rawChain.trim()
      if (trimmed.startsWith('0x') || trimmed.length > 35) return
      const iconId = getChainIconId(trimmed)
      const name = formatChain(trimmed)
      if (!networksMap.has(iconId)) {
        networksMap.set(iconId, { id: iconId, name, rawKey: trimmed })
      }
    }

    const isUsdcSymbol = (symbol?: string) => Boolean(symbol && normalizeTokenSymbol(symbol) === 'USDC')

    for (const item of successfulHistory) {
      registerNetwork(item.sourceChain || defaultArcKey)
      if (item.destChain) registerNetwork(item.destChain)

      if (item.type === 'swap') {
        if (isUsdcSymbol(item.tokenIn) && item.amountIn) {
          const val = parseFloat(item.amountIn)
          if (Number.isFinite(val)) volumeUsdc += val
        } else if (isUsdcSymbol(item.tokenOut) && item.amountOut) {
          const val = parseFloat(item.amountOut)
          if (Number.isFinite(val)) volumeUsdc += val
        } else if ((isUsdcSymbol(item.tokenSymbol) || !item.tokenSymbol) && item.amount) {
          const val = parseFloat(item.amount)
          if (Number.isFinite(val)) volumeUsdc += val
        }
      } else if (item.type === 'ai_service') {
        const isUsdc = isUsdcSymbol(item.tokenSymbol || 'USDC')
        const val = parseFloat(item.amount || '0')
        if (isUsdc && Number.isFinite(val)) volumeUsdc += val

        if (!isProviderClaimEntry(item)) {
          aiCallsCount++
          if (isUsdc && Number.isFinite(val)) {
            aiSpentUsdc += val
          }
        }
      } else if ((item.type === 'harvest' || item.poolAction?.action === 'claim_rewards') && item.claimedRewards?.length) {
        for (const reward of item.claimedRewards) {
          if (isUsdcSymbol(reward.symbol)) {
            const val = parseFloat(reward.amount)
            if (Number.isFinite(val)) volumeUsdc += val
          }
        }
      } else if (item.type === 'add_liquidity' || item.type === 'remove_liquidity' || item.type === 'harvest') {
        if (isUsdcSymbol(item.tokenSymbol)) {
          const val = parseFloat(item.amount || '0')
          if (Number.isFinite(val)) volumeUsdc += val
        }
        if (isUsdcSymbol(item.tokenB) && item.amountB) {
          const valB = parseFloat(item.amountB)
          if (Number.isFinite(valB)) volumeUsdc += valB
        }
      } else if (isUsdcSymbol(item.tokenSymbol)) {
        const val = parseFloat(item.amount || '0')
        if (Number.isFinite(val)) {
          volumeUsdc += val
        }
      }
    }

    // Sort networks: active Arc network first, followed by alphabetical order
    const activeChains = Array.from(networksMap.values()).sort((a, b) => {
      if (a.id === 'arc') return -1
      if (b.id === 'arc') return 1
      return a.name.localeCompare(b.name)
    })

    const chainNamesList = activeChains.map((c) => c.name).slice(0, 2).join(', ')
    const chainNames = activeChains.length > 2
      ? `${chainNamesList} +${activeChains.length - 2}`
      : (chainNamesList || defaultArcName)

    return {
      totalTx: successfulHistory.length,
      volumeUsdc,
      uniqueChainsCount: activeChains.length,
      chainNames,
      activeChains,
      aiCallsCount,
      aiSpentUsdc,
    }
  }, [modeHistory, activeWalletAddress, defaultArcKey, defaultArcName])

  const chainCount = kpiStats.activeChains.length
  const maxVisibleChains = 10
  const overflowChainCount = Math.max(0, chainCount - maxVisibleChains)
  const totalVisibleChainSlots = Math.min(chainCount, maxVisibleChains) + (overflowChainCount > 0 ? 1 : 0)
  const chainSpreadPx =
    chainCount <= 6 ? 12 : chainCount <= 7 ? 10 : chainCount <= 8 ? 6 : 4

  // Available network options for filtering (mode defaults + any additional chains present in user history)
  const availableNetworks = useMemo(() => {
    const netMap = new Map<string, { id: string; name: string; rawKey: string }>()
    getDefaultHistoryNetworksForMode(networkMode).forEach((c) => netMap.set(c.id, c))
    kpiStats.activeChains.forEach((c) => {
      if (!netMap.has(c.id)) {
        netMap.set(c.id, c)
      }
    })
    return Array.from(netMap.values())
  }, [kpiStats.activeChains, networkMode])

  // Amount sorting prefers recorded tx-time USD value, then USDC-equivalent live value,
  // falling back to raw token units when unpriced.
  const getComparableAmount = useCallback(
    (item: HistoryItem): number =>
      resolveHistoricalUsdValue(item).value ?? getItemUsdcValue(item, priceMap) ?? getItemRawAmount(item),
    [priceMap]
  )

  // Sort filtered history by selected column and direction
  const sortedHistory = useMemo(
    () => sortHistoryItems(filteredHistory, sortField, sortDirection, getComparableAmount),
    [filteredHistory, sortField, sortDirection, getComparableAmount]
  )

  // Pagination calculation
  const totalPages = Math.ceil(sortedHistory.length / pageSize) || 1
  const startIndex = (currentPage - 1) * pageSize
  const paginatedHistory = sortedHistory.slice(startIndex, startIndex + pageSize)

  // P1-5: the export always matches the screen — filtered, sorted, and masked
  // whenever privacy mode is on.
  // A shared link (?page=9) may point past the last page after the data changed.
  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages)
  }, [currentPage, totalPages])

  const [isExportOpen, setIsExportOpen] = useState(false)
  const exportMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setIsExportOpen(false)
      }
    }
    if (isExportOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isExportOpen])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && isExportOpen) {
        setIsExportOpen(false)
      }
    }
    if (isExportOpen) {
      document.addEventListener('keydown', handleKeyDown)
    }
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isExportOpen])

  useEffect(() => {
    if (sortedHistory.length === 0 && isExportOpen) {
      setIsExportOpen(false)
    }
  }, [sortedHistory.length, isExportOpen])

  const handleExport = useCallback(
    (format: HistoryExportFormat) => {
      downloadHistory(
        sortedHistory,
        { masked: globalPrivate, maskSymbol: settings.maskSymbol },
        format,
        activeWalletAddress
      )
    },
    [sortedHistory, globalPrivate, settings.maskSymbol, activeWalletAddress]
  )

  return (
    <div className="w-full max-w-[1248px] mx-auto flex flex-col gap-5 pt-2 pb-16 arc-animate-reveal">
      {/* Header & Horizon KPI Strip */}
      <section className="meridian-glass rounded-2xl relative z-30">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 sm:px-7 py-5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] shrink-0">
              <Clock className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="text-2xl sm:text-[1.75rem] font-semibold tracking-[-0.025em] leading-[1.1] text-[var(--v2-ink)]">
                Transaction history
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {lastSyncedAt !== null && (
              <span
                className="hidden md:inline text-xs font-mono v2-tabular text-[var(--v2-ink-muted)] mr-1"
                style={{ fontFamily: 'var(--v2-font-mono)' }}
              >
                Updated {getRelativeTime(lastSyncedAt)}
              </span>
            )}

            <button
              type="button"
              onClick={handleRefresh}
              disabled={!activeWalletAddress}
              aria-label="Refresh transaction history"
              className="meridian-glass-quiet meridian-glass-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold text-[var(--v2-ink)] transition-[transform,background-color,border-color,box-shadow] duration-150 active:scale-[0.97] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer v2-focus-ring"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[var(--v2-ink-muted)] ${isRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            {/* Export Dropdown */}
            <div className="relative inline-block" ref={exportMenuRef}>
              <button
                type="button"
                onClick={() => setIsExportOpen((prev) => !prev)}
                disabled={sortedHistory.length === 0}
                aria-label="Export transaction history"
                aria-haspopup="menu"
                aria-expanded={isExportOpen}
                className="meridian-glass-quiet meridian-glass-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold text-[var(--v2-ink)] transition-[transform,background-color,border-color,box-shadow] duration-150 active:scale-[0.97] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer v2-focus-ring"
              >
                <Download className="w-3.5 h-3.5 text-[var(--v2-ink-muted)]" aria-hidden="true" />
                <span>Export</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-[var(--v2-ink-muted)] transition-transform duration-150 ${
                    isExportOpen ? 'rotate-180 text-[var(--v2-accent)]' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              {isExportOpen && (
                <div
                  role="menu"
                  aria-label="Export options"
                  className="absolute right-0 top-full mt-2 z-50 min-w-[136px] rounded-xl p-1.5 bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_20px_44px_-12px_rgba(11,26,51,0.18)] animate-fade-in"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      handleExport('csv')
                      setIsExportOpen(false)
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer group v2-focus-ring"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-[var(--v2-mainnet-text)] group-hover:scale-105 transition-transform shrink-0" aria-hidden="true" />
                    <span
                      className="font-mono text-xs font-semibold"
                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                    >
                      CSV
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      handleExport('json')
                      setIsExportOpen(false)
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer group v2-focus-ring"
                  >
                    <FileJson className="w-4 h-4 text-[var(--v2-testnet)] group-hover:scale-105 transition-transform shrink-0" aria-hidden="true" />
                    <span
                      className="font-mono text-xs font-semibold"
                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                    >
                      JSON
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 4-Column Horizon KPI Strip */}
        <div className="meridian-glass-bar border-t border-[var(--v2-border)] rounded-b-2xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {/* Metric 1: Total activity */}
          <div className="p-5 sm:px-6 border-b sm:border-r lg:border-b-0 border-[var(--v2-border)] group">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--v2-ink-muted)] truncate">
                Total activity
              </span>
              <Activity className="w-4 h-4 text-[var(--v2-accent)] shrink-0" aria-hidden="true" />
            </div>
            <div className="text-2xl font-semibold text-[var(--v2-ink)] v2-tabular tracking-tight truncate mt-2 flex items-baseline gap-1.5">
              <span>{kpiStats.totalTx}</span>
              <span className="text-xs font-medium text-[var(--v2-ink-muted)]">Tx</span>
            </div>
            <div className="text-xs text-[var(--v2-ink-muted)] mt-1 truncate">
              Settled on-chain transactions
            </div>
          </div>

          {/* Metric 2: USDC volume */}
          <div className="p-5 sm:px-6 border-b lg:border-b-0 lg:border-r border-[var(--v2-border)] group">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--v2-ink-muted)] truncate">
                USDC volume
              </span>
              <ArrowRightLeft className="w-4 h-4 text-[var(--v2-accent)] shrink-0" aria-hidden="true" />
            </div>
            <div className="text-2xl font-semibold text-[var(--v2-ink)] v2-tabular tracking-tight truncate mt-2 flex items-baseline gap-1.5">
              <span>
                {kpiStats.volumeUsdc.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
              <span className="text-xs font-medium text-[var(--v2-ink-muted)]">USDC</span>
            </div>
            <div className="text-xs text-[var(--v2-ink-muted)] mt-1 truncate">
              {isMainnet ? 'Transfers, bridge, swap, earn & borrow' : 'Transfers, bridge, swap & pool'}
            </div>
          </div>

          {/* Metric 3: Active networks */}
          <div className="p-5 sm:px-6 border-b sm:border-b-0 sm:border-r border-[var(--v2-border)] meridian-chain-group">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--v2-ink-muted)] truncate">
                Active networks
              </span>
              <Globe className="w-4 h-4 text-[var(--v2-accent)] shrink-0" aria-hidden="true" />
            </div>
            <div className="mt-2 flex items-center justify-between gap-2 min-h-[32px]">
              <div className="text-2xl font-semibold text-[var(--v2-ink)] v2-tabular tracking-tight flex items-baseline gap-1.5 shrink-0">
                <span>{kpiStats.uniqueChainsCount}</span>
                <span className="text-xs font-medium text-[var(--v2-ink-muted)]">
                  {kpiStats.uniqueChainsCount === 1 ? 'Chain' : 'Chains'}
                </span>
              </div>

              {/* Dynamic Overlapping Chain Icons */}
              {chainCount > 0 && (
                <div
                  className="meridian-chain-stack flex items-center -space-x-2.5"
                  style={{ '--chain-spread': `${chainSpreadPx}px` } as React.CSSProperties}
                >
                  {kpiStats.activeChains.slice(0, maxVisibleChains).map((chain, index) => (
                    <div
                      key={chain.id}
                      className="meridian-chain-icon relative rounded-full ring-2 ring-[var(--v2-surface-solid)] shadow-[0_2px_8px_-2px_rgba(11,26,51,0.18)] hover:scale-115 hover:z-30 shrink-0"
                      style={
                        {
                          zIndex: 12 - index,
                          '--chain-offset': totalVisibleChainSlots - 1 - index,
                        } as React.CSSProperties
                      }
                    >
                      <div className="w-6 h-6 rounded-full flex items-center justify-center overflow-hidden bg-[var(--v2-surface-solid)]">
                        <ChainIcon
                          chainKeyOrIconId={chain.rawKey || chain.id}
                          size={24}
                          className="w-6 h-6 rounded-full object-contain block"
                        />
                      </div>
                    </div>
                  ))}
                  {overflowChainCount > 0 && (
                    <div
                      className="meridian-chain-icon w-6 h-6 rounded-full bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/30 text-[9px] font-mono font-bold text-[var(--v2-accent-hover)] flex items-center justify-center shrink-0 ring-2 ring-[var(--v2-surface-solid)] v2-tabular"
                      style={
                        {
                          zIndex: 4,
                          fontFamily: 'var(--v2-font-mono)',
                          '--chain-offset': 0,
                        } as React.CSSProperties
                      }
                    >
                      +{overflowChainCount}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="text-xs text-[var(--v2-ink-muted)] mt-1 truncate">
              {kpiStats.chainNames || defaultArcName}
            </div>
          </div>

          {/* Metric 4: AI agent calls */}
          <div className="p-5 sm:px-6 group">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-xs font-medium text-[var(--v2-ink-muted)] truncate">
                  AI agent calls
                </span>
                {isMainnet && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--v2-testnet-soft)] text-[var(--v2-testnet)] shrink-0">
                    Testnet
                  </span>
                )}
              </div>
              <Bot className="w-4 h-4 text-[var(--v2-accent)] shrink-0" aria-hidden="true" />
            </div>
            <div className="text-2xl font-semibold text-[var(--v2-ink)] v2-tabular tracking-tight truncate mt-2 flex items-baseline gap-1.5">
              <span>{kpiStats.aiCallsCount}</span>
              <span className="text-xs font-medium text-[var(--v2-ink-muted)]">
                {kpiStats.aiCallsCount === 1 ? 'Call' : 'Calls'}
              </span>
            </div>
            <div className="text-xs text-[var(--v2-ink-muted)] mt-1 truncate">
              {kpiStats.aiSpentUsdc > 0
                ? `${kpiStats.aiSpentUsdc.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC · x402 settled`
                : isMainnet
                  ? 'x402 pay-per-call is Testnet-only'
                  : 'x402 pay-per-call settled'}
            </div>
          </div>
        </div>
      </section>

      {/* Server-read failure: an unreadable history is NOT an empty history */}
      {fetchError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border border-[var(--v2-danger)]/25 bg-[var(--v2-danger-soft)] text-xs text-[var(--v2-danger)]"
        >
          <span className="font-medium pr-2">
            Couldn't load your history from the server.
            {history.length > 0 ? ' Showing the last data loaded on this device.' : ''}
          </span>
          <button
            type="button"
            onClick={handleRetryFetch}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-semibold text-[var(--v2-danger)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-danger-soft)] border border-[var(--v2-danger)]/35 transition-[background-color,border-color,color] duration-150 cursor-pointer shrink-0 v2-focus-ring"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Table Content */}
      <div className="meridian-glass rounded-2xl min-h-[320px] relative z-20">
        <HistoryFilterToolbar
          isMainnet={isMainnet}
          searchTerm={searchTerm}
          setSearchTerm={setSearchTerm}
          showNetworkFilter={showNetworkFilter}
          setShowNetworkFilter={setShowNetworkFilter}
          activeNetworkFilters={activeNetworkFilters}
          onToggleNetworkFilter={handleToggleNetworkFilter}
          onClearNetworkFilters={handleClearNetworkFilters}
          availableNetworks={availableNetworks}
          networkCounts={filterFacets.networkCounts}
          selectedNetworkCount={filterFacets.selectedNetworkCount}
          activeActionFilters={activeActionFilters}
          onToggleActionFilter={handleToggleActionFilter}
          onClearActionFilters={handleClearActionFilters}
          showTypeFilter={showTypeFilter}
          setShowTypeFilter={setShowTypeFilter}
          actionCounts={filterFacets.actionCounts}
          selectedActionCount={filterFacets.selectedActionCount}
          totalCount={filterFacets.totalCount}
          showAmountFilter={showAmountFilter}
          setShowAmountFilter={setShowAmountFilter}
          activeAmountFilter={activeAmountFilter}
          amountLabel={amountLabel}
          amountPreset={amountPreset}
          setAmountPreset={setAmountPreset}
          minAmount={minAmount}
          setMinAmount={setMinAmount}
          maxAmount={maxAmount}
          setMaxAmount={setMaxAmount}
          handleAmountPresetSelect={handleAmountPresetSelect}
          handleApplyAmountFilter={handleApplyAmountFilter}
          handleResetAmountFilter={handleResetAmountFilter}
          showValueFilter={showValueFilter}
          setShowValueFilter={setShowValueFilter}
          activeValueFilter={activeValueFilter}
          valueLabel={valueLabel}
          valuePreset={valuePreset}
          setValuePreset={setValuePreset}
          minValue={minValue}
          setMinValue={setMinValue}
          maxValue={maxValue}
          setMaxValue={setMaxValue}
          handleValuePresetSelect={handleValuePresetSelect}
          handleApplyValueFilter={handleApplyValueFilter}
          handleResetValueFilter={handleResetValueFilter}
          showRecipientFilter={showRecipientFilter}
          setShowRecipientFilter={setShowRecipientFilter}
          activeRecipientFilter={activeRecipientFilter}
          recipientSearch={recipientSearch}
          setRecipientSearch={setRecipientSearch}
          handleApplyRecipientFilter={handleApplyRecipientFilter}
          handleResetRecipientFilter={handleResetRecipientFilter}
          showTimeFilter={showTimeFilter}
          setShowTimeFilter={setShowTimeFilter}
          activeTimeFilter={activeTimeFilter}
          timeLabel={timeLabel}
          timePreset={timePreset}
          setTimePreset={setTimePreset}
          handleTimePresetSelect={handleTimePresetSelect}
          fromDate={fromDate}
          setFromDate={setFromDate}
          toDate={toDate}
          setToDate={setToDate}
          activePickerTarget={activePickerTarget}
          setActivePickerTarget={setActivePickerTarget}
          handleApplyTimeFilter={handleApplyTimeFilter}
          handleResetTimeFilter={handleResetTimeFilter}
          formatDisplayDate={formatDisplayDate}
          activeFilterCount={activeFilterCount}
          onClearAllFilters={handleClearAllFilters}
        />
        {/* Mobile (<sm): the fixed-column table is unreadable at phone widths. */}
        <div className="sm:hidden p-3">
          {isLoading ? (
            <div className="space-y-2.5" role="status" aria-label="Loading transaction history">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div
                  key={`history-card-skeleton-${idx}`}
                  className="rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-surface-solid)]/60 p-3.5 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div className="ub-skeleton h-4 w-24 rounded-md" />
                    <div className="ub-skeleton h-3 w-14 rounded-md" />
                  </div>
                  <div className="ub-skeleton h-5 w-28 rounded-md" />
                  <div className="ub-skeleton h-3 w-36 rounded-md" />
                </div>
              ))}
            </div>
          ) : filteredHistory.length === 0 ? (
            <HistoryEmptyState
              activeWalletAddress={activeWalletAddress}
              historyLength={settledHistoryCount}
              hasActiveFilters={hasActiveFilters}
              fetchError={fetchError}
              onClearFilters={handleClearAllFilters}
              onRetry={handleRetryFetch}
              onConnectWallet={() => void requestFullWalletConnect()}
            />
          ) : (
            <div className="space-y-2.5">
              {paginatedHistory.map((item) => (
                <HistoryCard
                  key={`history-card-${item.id}`}
                  item={item}
                  globalPrivate={globalPrivate}
                  settings={settings}
                  copiedId={copiedId}
                  handleCopy={handleCopy}
                  hoveredRecipient={hoveredRecipient}
                  setHoveredRecipient={setHoveredRecipient}
                  timeFormat={timeFormat}
                  onSelectReceipt={openReceipt}
                />
              ))}
            </div>
          )}
        </div>

        <div className="hidden sm:block overflow-x-auto">
          <table className="w-full min-w-[1176px] table-fixed text-left border-collapse">
            <colgroup>
              <col className="w-[40px]" />
              {/* TX HASH sized to widest display: 13-char mono hash + copy + receipt + px-2.5 */}
              <col className="w-[172px]" />
              <col className="w-[132px]" />
              {/* ACTION sized to widest label ("Add Collateral" / "Provider Claim") + icon box + px-2 */}
              <col className="w-[178px]" />
              <col />
              <col className="w-[134px]" />
              <col className="w-[188px]" />
              {/* TIME sized for full UTC timestamps ("16:15:35 May 20, 2026") so toggling never shifts columns */}
              <col className="w-[178px]" />
            </colgroup>
            <HistoryTableHeader
              sortField={sortField}
              sortDirection={sortDirection}
              onSort={handleSort}
              timeFormat={timeFormat}
              onToggleTimeFormat={handleToggleTimeFormat}
            />

            <tbody className="divide-y divide-[var(--v2-border)] text-xs">
              {/* Skeleton Loading Rows during initial fetch / prefetch resolution */}
              {isLoading && (
                <>
                  {Array.from({ length: 5 }).map((_, idx) => (
                    <tr key={`history-skeleton-${idx}`} className="h-[52px]">
                      <td className="px-1.5 py-2 text-center">
                        <div className="ub-skeleton w-6 h-6 rounded-xl mx-auto" />
                      </td>
                      <td className="px-2.5 py-2 text-left">
                        <div className="flex items-center justify-start gap-1.5">
                          <div className="ub-skeleton h-4 w-24 rounded-md" />
                          <div className="ub-skeleton h-4 w-4 rounded-md" />
                          <div className="ub-skeleton h-4 w-4 rounded-md" />
                        </div>
                      </td>
                      {/* Network Skeleton */}
                      <td className="px-2 py-2 text-center">
                        <div className="ub-skeleton w-9 h-9 rounded-xl mx-auto" />
                      </td>
                      {/* Type Skeleton */}
                      <td className="px-2 py-2 text-left">
                        <div className="flex items-center justify-start gap-2">
                          <div className="ub-skeleton w-7 h-7 rounded-xl" />
                          <div className="ub-skeleton h-4 w-16 rounded-md" />
                        </div>
                      </td>
                      <td className="px-2.5 py-2 text-left">
                        <div className="ub-skeleton h-4 w-20 rounded-md" />
                      </td>
                      <td className="px-2.5 py-2 text-left">
                        <div className="ub-skeleton h-4 w-14 rounded-md" />
                      </td>
                      <td className="px-2.5 py-2 text-left">
                        <div className="ub-skeleton h-4 w-24 rounded-md" />
                      </td>
                      <td className="px-2.5 py-2 text-left">
                        <div className="flex items-center justify-start gap-1.5">
                          <div className="ub-skeleton w-3.5 h-3.5 rounded-full" />
                          <div className="ub-skeleton h-4 w-14 rounded-md" />
                        </div>
                      </td>
                    </tr>
                  ))}
                </>
              )}

              {/* Actual Transaction Rows */}
              {!isLoading &&
                paginatedHistory.map((item) => (
                  <HistoryTableRow
                    key={item.id}
                    item={item}
                    globalPrivate={globalPrivate}
                    settings={settings}
                    copiedId={copiedId}
                    handleCopy={handleCopy}
                    hoveredRecipient={hoveredRecipient}
                    setHoveredRecipient={setHoveredRecipient}
                    timeFormat={timeFormat}
                    onSelectReceipt={openReceipt}
                    onPreview={handleTogglePreview}
                    isPreviewOpen={!isReceiptModalOpen && previewState?.item.id === item.id}
                  />
                ))}

              {/* Empty State when no transactions exist and not loading */}
              {!isLoading && filteredHistory.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-5 py-16 text-center">
                    <HistoryEmptyState
                      activeWalletAddress={activeWalletAddress}
                      historyLength={settledHistoryCount}
                      hasActiveFilters={hasActiveFilters}
                      fetchError={fetchError}
                      onClearFilters={handleClearAllFilters}
                      onRetry={handleRetryFetch}
                      onConnectWallet={() => void requestFullWalletConnect()}
                    />
                  </td>
                </tr>
              )}

              {/* Fill empty placeholder rows if paginated items are less than 5 but greater than 0 */}
              {!isLoading &&
                paginatedHistory.length > 0 &&
                paginatedHistory.length < 5 &&
                Array.from({ length: 5 - paginatedHistory.length }).map((_, idx) => (
                  <tr key={`filler-${idx}`} className="h-[52px]">
                    <td colSpan={8} className="px-4 py-2.5">
                      &nbsp;
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>

        {/* Pagination Controls (shared by the table and the card list) */}
        {!isLoading && (
          <HistoryPagination
            totalItems={sortedHistory.length}
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={setCurrentPage}
            pageSize={pageSize}
            onPageSizeChange={handlePageSizeChange}
          />
        )}
      </div>

      {/* Non-blocking Quick Preview Popover (desktop Eye button) */}
      <HistoryQuickPreviewPopover
        item={!isReceiptModalOpen ? (previewState?.item ?? null) : null}
        anchorEl={previewState?.anchorEl ?? null}
        globalPrivate={globalPrivate}
        maskSymbol={settings.maskSymbol}
        hoveredRecipient={hoveredRecipient}
        setHoveredRecipient={setHoveredRecipient}
        onClose={handleClosePreview}
        onOpenFullReceipt={(previewed) => {
          setPreviewState(null)
          openReceipt(previewed)
        }}
      />

      {/* Interactive Digital Receipt & Invoice Modal */}
      <ReceiptModal
        isOpen={isReceiptModalOpen}
        onClose={() => {
          setIsReceiptModalOpen(false)
          setSelectedReceiptItem(null)
          setDeepLinkedTx(null)
        }}
        item={selectedReceiptItem}
      />
    </div>
  )
}
