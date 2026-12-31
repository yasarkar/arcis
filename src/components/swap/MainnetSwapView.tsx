import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  ArrowRightLeft,
  CandlestickChart,
  Globe,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatUnits, parseUnits, type Address } from 'viem'
import { MAINNET_NETWORKS, getExplorerTxUrl } from '../../config/networks/networkRegistry'
import { getTokenIcon } from '../../config/tokenIcons'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { useChainMismatchGuard } from '../../hooks/useChainMismatchGuard'
import { useClearOnWalletDisconnect } from '../../hooks/useClearOnWalletDisconnect'
import { useWalletSettings } from '../../hooks/useWalletSettings'
import { useWalletTestnetBalances, type WalletChainBalance } from '../../hooks/useWalletTestnetBalances'
import {
  MAINNET_MAX_SLIPPAGE_BPS,
  MAINNET_MIN_SLIPPAGE_BPS,
  MAINNET_SWAP_CHAIN_KEYS,
  executeMainnetSwap,
  extractMainnetSwapReceiptActuals,
  fetchMainnetSwapChainTokenBalances,
  fetchMainnetSwapQuote,
  getMainnetSwapTokensForChain,
  parseOptionalGasLimit,
  resolveMainnetSlippageBps,
  type MainnetSwapQuote,
  type MainnetSwapToken,
} from '../../services/mainnetSwapService'
import { getResilientPublicClient, invalidateRpcCache, resilientGetBalance } from '../../services/rpc'
import {
  comparisonGas, comparisonRouterName, comparisonSource,
  externalQuoteStillApproved, isDuplicateLifiRoute, mainnetRouteSources,
  lifiQuoteStillApproved, pickPreferredDuplicateLifi, quoteExpiresAt, type ExternalSwapQuote, type SwapTabQuote,
  type ArcSwapSource,
} from '../../services/swap/arcSwapComparison'
import {
  buildArcComparisonTransaction, crossComparisonEnabled, fetchArcComparisonQuote, mainnetSwapComparisonEnabled,
  readLifiComparisonStatus,
} from '../../services/swap/arcSwapComparisonClient'
import { CIRCLE_SWAP_CHAINS, SWAP_HASH, circleSwapTokenAllowed, exactSwapUnits, swapAddress } from '../../services/swap/circleSwap'
import { circleMainnetSwapEnabled, circleTokenIdentifier, circleUcwSwapEnabled, executeCircleSwap, fetchSwapTabQuote, readCircleSwapStatus, readCircleTokenRate, readUcwSwapWallets, usesCircleSwap, type CircleQuote } from '../../services/swap/circleSwapClient'
import { estimateMainnetSwapPriorityTiers } from '../../services/swap/mainnetSwapPriority'
import { estimateMainnetSwapFunding } from '../../services/swap/mainnetSwapFunding'
import { assertSwapFunding, evaluateSwapBalance, resolveSwapMaxAmount, SWAP_GAS_UNAVAILABLE, type SwapFunding } from '../../services/swap/swapFunding'
import { applyReserveMargin, formatGasReserveNotice } from '../../services/gasReserve'
import {
  checkUnminedPendingSwap,
  isPendingMainnetSwapPollExpired,
  loadPendingMainnetSwap,
  pendingSwapKey,
  savePendingMainnetSwap,
  type PendingMainnetSwap,
} from '../../services/swap/pendingMainnetSwap'
import { getVerifiedLiveTokenPrices, normalizeTokenSymbol } from '../../services/tokenPriceService'
import type { SwapExecuteParams } from '../../types/swap'
import type { SlippagePreset } from '../../types/walletSettings'
import { CIRCLE_UCW_BLOCKCHAIN_MAP } from '../../utils/circleBlockchain'
import { isUserCanceledError, normalizeAppError } from '../../utils/errorNormalizer'
import { USER_CANCELED_MESSAGE } from '../../config/errorMessages'
import { SwapErrorAlert } from './SwapAlerts'
import { formatDynamicAmount } from '../../utils/formatNumber'
import { formatTokenAmountDisplay } from '../../utils/tokenAmountDisplay'
import { addTransaction } from '../../utils/history'
import { getSwapBalanceUsd } from '../../utils/swapAmountUtils'
import { SWAP_BROADCAST_STATES, useBroadcast, type BroadcastMessage } from '../BroadcastNotification'
import { Tooltip } from '../common/Tooltip'
import {
  AssetInputPanel,
  DirectionSwitchButton,
  FintechActionButton,
  FintechCard,
  SwapPriceChartCard,
  SwapSuccessReceipt,
  TokenSelectorModal,
  type ChainItem,
  type CustomTokenInfo,
  type TokenItem,
} from '../fintech'
import { ALL_CHAINS_KEY } from '../fintech/TokenSelectorModal'
import { SwapRouteComparison, type RouteOffers } from './SwapRouteComparison'
import { SwapSettingsModal } from './SwapSettingsModal'

const SELECTABLE_CHAINS = [...new Set<string>([
  ...MAINNET_SWAP_CHAIN_KEYS,
  ...(circleMainnetSwapEnabled ? CIRCLE_SWAP_CHAINS : []),
])].sort((first, second) =>
  Number(second === 'Arc') - Number(first === 'Arc'))
const SWAP_NETWORK_NAMES = SELECTABLE_CHAINS.map(getSwapNetworkName)
const CIRCLE_SWAP_ALLOWANCE = 'approve'
const MAINNET_MAX_GAS_MARGIN_PERCENT = 15n
const MAX_IDLE_AUTO_REFRESHES = 3


function resolveMainnetSwapChain(candidate?: string): string {
  if (candidate && (SELECTABLE_CHAINS as readonly string[]).includes(candidate)) return candidate
  return SELECTABLE_CHAINS[0]
}

export function isMainnetSwapDestinationAllowed(
  sourceChain: string,
  candidateChain: string,
  options: { ucwActive: boolean; circleEnabled: boolean; crossComparisonEnabled: boolean },
): boolean {
  if (candidateChain === sourceChain) return true
  if (options.circleEnabled && usesCircleSwap(sourceChain, candidateChain)) return true
  if (
    !options.ucwActive &&
    options.crossComparisonEnabled &&
    (sourceChain === 'Arc' || sourceChain === 'Base') &&
    (candidateChain === 'Arc' || candidateChain === 'Base')
  ) {
    return true
  }
  return false
}

function getSwapNetworkName(chain: string): string {
  return MAINNET_NETWORKS[chain]?.name || chain.replace(/_/g, ' ')
}

function getSwapTokenIcon(token: MainnetSwapToken) {
  return token.isCustom ? undefined : getTokenIcon(token.symbol)
}

function getTokenBalanceFromChain(
  chainBal: WalletChainBalance | undefined,
  token: MainnetSwapToken,
  activeChainBalances?: Record<string, string>
): string {
  if (token.isNative) return chainBal?.nativeAmount || '0'
  const direct = activeChainBalances?.[token.address.toLowerCase()]
  if (direct !== undefined) return direct
  if (!chainBal) return '0'
  const sym = token.symbol.toUpperCase()
  if (sym === 'USDC') return chainBal.usdc || '0'
  if (sym === 'EURC') return chainBal.eurc || '0'
  if (sym === 'WETH') return chainBal.weth || '0'
  return '0'
}

export interface MainnetSwapViewProps {
  isOpen: boolean
  isInline?: boolean
  onClose: () => void
  connectedAddress: string
  provider: any
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  ucwUserToken?: string | null
  executeUcwContract?: SwapExecuteParams['executeUcwContract']
  pollUcwChallengeTx?: (challengeId?: string, blockchain?: string) => Promise<string | undefined>
  initialChainKey?: string
  initialChainNonce?: number
  initialSwapPrefill?: {
    fromToken?: string
    toToken?: string
    amount?: string
    chainKey?: string
    nonce: number
  } | null
  onSuccess: (amountIn: string, amountOut: string, tokenIn: string, tokenOut: string, txHash: string) => void
  surface?: 'light' | 'dark'
}

export const MainnetSwapView: React.FC<MainnetSwapViewProps> = ({
  isOpen,
  isInline = false,
  onClose,
  connectedAddress,
  provider,
  authSource,
  ucwUserToken,
  executeUcwContract,
  pollUcwChallengeTx,
  initialChainKey,
  initialChainNonce,
  initialSwapPrefill,
  onSuccess,
  surface = 'light',
}) => {
  const queryClient = useQueryClient()
  const { addBroadcast, updateBroadcast } = useBroadcast()

  const [selectedChain, setSelectedChain] = useState<string>(() =>
    resolveMainnetSwapChain(initialSwapPrefill?.chainKey || initialChainKey)
  )
  const [targetChain, setTargetChain] = useState<string | null>(null)
  const destination = targetChain || selectedChain
  const sameChain = destination === selectedChain
  const crossSourceSupported = selectedChain === 'Arc' || selectedChain === 'Base'
  const comparingCross = crossComparisonEnabled && crossSourceSupported &&
    ((selectedChain === 'Arc' && destination === 'Base') || (selectedChain === 'Base' && destination === 'Arc'))
  const circleRoute = usesCircleSwap(selectedChain, destination)
  const [pendingSwap, setPendingMainnetSwap] = useState(() => loadPendingMainnetSwap(connectedAddress))
  const pendingSwapRef = useRef(pendingSwap)
  const autoContinueAfterApprovalRef = useRef<((tracked: PendingMainnetSwap) => void) | null>(null)
  const swappingRef = useRef(false)
  const currentOwnerRef = useRef(connectedAddress)
  currentOwnerRef.current = connectedAddress

  const ucwActive = authSource === 'ucw' && circleMainnetSwapEnabled && circleUcwSwapEnabled
  const { data: ucwWallets } = useQuery({
    queryKey: ['mainnet-swap-ucw', connectedAddress],
    enabled: Boolean(ucwActive && connectedAddress && ucwUserToken),
    queryFn: () => readUcwSwapWallets(ucwUserToken!),
    staleTime: 20_000,
  })
  const sourceWallet = ucwActive ? ucwWallets?.find((wallet) => wallet.blockchain === CIRCLE_UCW_BLOCKCHAIN_MAP[selectedChain]) : undefined
  const targetWallet = ucwActive ? ucwWallets?.find((wallet) => wallet.blockchain === CIRCLE_UCW_BLOCKCHAIN_MAP[destination]) : undefined
  const sender = ucwActive ? sourceWallet?.address : connectedAddress
  const recipient = ucwActive ? targetWallet?.address : sender

  const notifyTrackedSwap = useCallback((swap: PendingMainnetSwap, update: Omit<BroadcastMessage, 'id' | 'type'> = {
    ...SWAP_BROADCAST_STATES[swap.stage === 'approve' ? 'approvalSubmitted' : 'submitted'],
  }) => {
    updateBroadcast(swap.broadcastId, {
      type: 'swap',
      ...update,
      details: {
        fromAmount: swap.amountIn, fromSymbol: swap.tokenIn, fromIcon: getTokenIcon(swap.tokenIn), fromChain: swap.chainKey,
        toAmount: swap.estimatedAmountOut, toSymbol: swap.tokenOut, toIcon: getTokenIcon(swap.tokenOut), toChain: swap.destination,
        network: swap.chainKey, networkMode: 'mainnet',
        txHash: swap.txHash,
        explorerUrl: swap.txHash ? getExplorerTxUrl(swap.chainKey, swap.txHash, 'mainnet') : undefined,
        ...update.details,
      },
    })
  }, [updateBroadcast])

  useEffect(() => {
    const loaded = loadPendingMainnetSwap(connectedAddress)
    pendingSwapRef.current = loaded
    setPendingMainnetSwap(loaded)
    if (loaded) notifyTrackedSwap(loaded)
  }, [connectedAddress, notifyTrackedSwap])

  const [tokenInSymbol, setTokenInSymbol] = useState<string>('USDC')
  const [tokenOutSymbol, setTokenOutSymbol] = useState<string>('ETH')
  const [amountIn, setAmountIn] = useState(initialSwapPrefill?.amount || '')
  const { settings: walletSettings, updateSettings: updateWalletSettings } = useWalletSettings(connectedAddress)
  const [showSettings, setShowSettings] = useState(false)
  const [showChart, setShowChart] = useState(false)
  const speedTier = ucwActive && walletSettings.mainnetSwapSpeedTier === 'turbo'
    ? 'standard'
    : walletSettings.mainnetSwapSpeedTier
  const sourceNetwork = MAINNET_NETWORKS[selectedChain]
  const canConfigureSpeed = ucwActive || !connectedAddress || (authSource !== 'passkey' && authSource !== 'ucw' && Boolean(provider))
  const priorityPreview = useQuery({
    queryKey: ['mainnet-swap-priority-tiers', sourceNetwork.chainId],
    enabled: isOpen && showSettings && !ucwActive && canConfigureSpeed,
    queryFn: () => estimateMainnetSwapPriorityTiers(
      getResilientPublicClient(sourceNetwork.viemChain), selectedChain,
    ),
    refetchInterval: 15_000,
    retry: false,
  })
  const [selectedSlippageType, setSelectedSlippageType] = useState<SlippagePreset>(walletSettings.swapSlippageType)
  const [customSlippage, setCustomSlippage] = useState<string>(walletSettings.swapCustomSlippage || '')
  const lastPresetSlippageRef = useRef<'0.1' | '0.5' | '1.0' | '2.0'>(
    walletSettings.swapSlippageType === 'custom' ? '0.5' : walletSettings.swapSlippageType
  )

  // Sync persisted slippage settings when switching wallets or updated elsewhere
  useEffect(() => {
    setSelectedSlippageType(walletSettings.swapSlippageType)
    if (walletSettings.swapSlippageType !== 'custom') {
      lastPresetSlippageRef.current = walletSettings.swapSlippageType
    }
    setCustomSlippage(walletSettings.swapCustomSlippage || '')
  }, [walletSettings.swapSlippageType, walletSettings.swapCustomSlippage])

  const slippageBps = useMemo(
    () => resolveMainnetSlippageBps(selectedSlippageType, customSlippage),
    [selectedSlippageType, customSlippage]
  )

  const isHighSlippageWarning = useMemo(() => {
    if (selectedSlippageType !== 'custom') return false
    const parsed = Number.parseFloat(customSlippage.replace(',', '.'))
    return Number.isFinite(parsed) && parsed > 3.0
  }, [selectedSlippageType, customSlippage])

  const handleSelectSlippagePreset = useCallback(
    (preset: '0.1' | '0.5' | '1.0' | '2.0') => {
      lastPresetSlippageRef.current = preset
      setSelectedSlippageType(preset)
      setCustomSlippage('')
      updateWalletSettings({ swapSlippageType: preset, swapCustomSlippage: '' })
    },
    [updateWalletSettings]
  )

  const handleToggleCustomSlippage = useCallback(() => {
    if (selectedSlippageType === 'custom') {
      const prev = lastPresetSlippageRef.current
      setSelectedSlippageType(prev)
      setCustomSlippage('')
      updateWalletSettings({ swapSlippageType: prev, swapCustomSlippage: '' })
    } else {
      setSelectedSlippageType('custom')
      updateWalletSettings({ swapSlippageType: 'custom' })
    }
  }, [selectedSlippageType, updateWalletSettings])

  const handleCustomSlippageChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const val = e.target.value
      setCustomSlippage(val)
      setSelectedSlippageType('custom')
      updateWalletSettings({ swapCustomSlippage: val, swapSlippageType: 'custom' })
    },
    [updateWalletSettings]
  )

  const [quote, setQuote] = useState<SwapTabQuote | null>(null)
  const [routeOffers, setRouteOffers] = useState<RouteOffers>({})
  const selectedSource = quote ? comparisonSource(quote) : null
  const selectedSourceRef = useRef<ArcSwapSource | null>(null)
  selectedSourceRef.current = selectedSource
  const refreshModeRef = useRef<'reset' | 'refresh'>('reset')
  const idleAutoRefreshCountRef = useRef(0)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [isQuoting, setIsQuoting] = useState(false)
  const [quoteRefreshNonce, setQuoteRefreshNonce] = useState(0)
  const triggerManualRefresh = useCallback(() => {
    idleAutoRefreshCountRef.current = 0
    refreshModeRef.current = 'refresh'
    setQuoteRefreshNonce((n) => n + 1)
  }, [])

  const [isSwapping, setIsSwapping] = useState(false)
  const [txError, setTxError] = useState<string | null>(null)

  const {
    targetChain: mainnetTargetChain,
    isWrongChain: isWrongMainnetChain,
    isSwitching: isSwitchingMainnetChain,
    triggerSwitch: triggerMainnetSwitch,
  } = useChainMismatchGuard({
    targetChain: selectedChain,
    enabled: authSource ? authSource === 'evm' : true,
  })
  const [successData, setSuccessData] = useState<{
    amountIn: string
    amountOut: string
    tokenIn: string
    tokenOut: string
    txHash: string
    destTxHash?: string
    estimatedOutput?: boolean
    explorerUrl: string
    sourceExplorerUrl?: string
    destExplorerUrl?: string
    toolName: string
    rate?: string
    networkFee?: string
    approvalFee?: string
    source?: string
    destination?: string
    recipient?: string
  } | null>(null)
  const lastApprovalFeeRef = useRef<{
    chainKey: string
    tokenIn: string
    amountIn: string
    feeDisplay: string
  } | null>(null)

  useEffect(() => {
    setAmountIn('')
    setQuote(null)
    setRouteOffers({})
    setTxError(null)
    setSuccessData(null)
  }, [connectedAddress])

  const [showTokenInModal, setShowTokenInModal] = useState(false)
  const [showTokenOutModal, setShowTokenOutModal] = useState(false)
  const [pickerDraftChain, setPickerDraftChain] = useState<string | null>(null)
  const [customTokensByChain, setCustomTokensByChain] = useState<Record<string, MainnetSwapToken[]>>({})

  const quoteReqIdRef = useRef(0)

  useBodyScrollLock(isOpen && (showSettings || !isInline))

  useEffect(() => {
    if (!isOpen) {
      setShowSettings(false)
      setShowChart(false)
    }
  }, [isOpen])

  useEffect(() => {
    if (!showSettings || !isOpen) return
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowSettings(false)
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [showSettings, isOpen])

  useClearOnWalletDisconnect(() => {
    setAmountIn('')
    setQuote(null)
    setTxError(null)
    setSuccessData(null)
  })

  // Sync external chain selection (e.g. Portfolio quick action)
  useEffect(() => {
    if (initialChainKey) {
      setSelectedChain(resolveMainnetSwapChain(initialChainKey))
    }
  }, [initialChainKey, initialChainNonce])

  const chainTokens = useMemo(() => {
    const base = getMainnetSwapTokensForChain(selectedChain)
    const custom = customTokensByChain[selectedChain] || []
    if (custom.length === 0) return base
    const seenAddrs = new Set(base.map((t) => t.address.toLowerCase()))
    return [...base, ...custom.filter((c) => !seenAddrs.has(c.address.toLowerCase()))]
  }, [selectedChain, customTokensByChain])

  const destinationTokens = useMemo(() => {
    if (sameChain) return chainTokens
    const base = getMainnetSwapTokensForChain(destination)
    const custom = customTokensByChain[destination] || []
    const seen = new Set(base.map((token) => token.address.toLowerCase()))
    return [...base, ...custom.filter((token) => !seen.has(token.address.toLowerCase()))]
  }, [sameChain, chainTokens, destination, customTokensByChain])

  const handleImportCustomToken = useCallback(
    (side: 'in' | 'out', info: CustomTokenInfo, chainOverride?: string) => {
      const addr = info.address as `0x${string}`
      const importChain = resolveMainnetSwapChain(chainOverride ?? (side === 'in' ? selectedChain : destination))
      const base = getMainnetSwapTokensForChain(importChain)
      const custom = customTokensByChain[importChain] || []
      const seen = new Set(base.map((t) => t.address.toLowerCase()))
      const tokens = custom.length === 0 ? base : [...base, ...custom.filter((c) => !seen.has(c.address.toLowerCase()))]
      const existing = tokens.find((t) => t.address.toLowerCase() === addr.toLowerCase())
      if (!existing && tokens.some((token) => token.symbol.toLowerCase() === info.symbol.toLowerCase())) {
        setTxError('A token with this symbol is already listed on this network.')
        return
      }
      const resolvedSymbol = existing ? existing.symbol : info.symbol
      if (!existing) {
        const imported: MainnetSwapToken = {
          symbol: info.symbol,
          name: `${info.symbol} (Custom)`,
          address: addr,
          decimals: info.decimals,
          isNative: false,
          isCustom: true,
        }
        setCustomTokensByChain((prev) => {
          const list = prev[importChain] || []
          if (list.some((t) => t.address.toLowerCase() === addr.toLowerCase())) return prev
          return { ...prev, [importChain]: [...list, imported] }
        })
      }

      if (side === 'in') {
        const nextTarget = targetChain && isMainnetSwapDestinationAllowed(importChain, targetChain, {
          ucwActive,
          circleEnabled: circleMainnetSwapEnabled,
          crossComparisonEnabled,
        }) ? (targetChain === importChain ? null : targetChain) : null
        const nextSameChain = (nextTarget || importChain) === importChain
        setSelectedChain(importChain)
        setTargetChain(nextTarget)
        setTokenInSymbol(resolvedSymbol)
        if (nextSameChain && resolvedSymbol === tokenOutSymbol) {
          const other = tokens.find((t) => t.symbol !== resolvedSymbol)
          if (other) setTokenOutSymbol(other.symbol)
        }
      } else {
        const nextTarget = importChain === selectedChain ? null : importChain
        const nextSameChain = importChain === selectedChain
        setTargetChain(nextTarget)
        setTokenOutSymbol(resolvedSymbol)
        if (nextSameChain && resolvedSymbol === tokenInSymbol) {
          const other = tokens.find((t) => t.symbol !== resolvedSymbol)
          if (other) setTokenInSymbol(other.symbol)
        }
      }
      setPickerDraftChain(null)
      setQuote(null)
    },
    [selectedChain, destination, targetChain, ucwActive, customTokensByChain, tokenInSymbol, tokenOutSymbol]
  )

  // Ensure token pair stays valid when switching chains
  useEffect(() => {
    if (!chainTokens.length || !destinationTokens.length) return
    const symbols = chainTokens.map((t) => t.symbol)
    const outSymbols = destinationTokens.map((t) => t.symbol)
    const nextIn = symbols.includes(tokenInSymbol) ? tokenInSymbol : symbols[0]
    const nextOut = outSymbols.includes(tokenOutSymbol) && (!sameChain || tokenOutSymbol !== nextIn)
      ? tokenOutSymbol
      : (outSymbols.find((symbol) => !sameChain || symbol !== nextIn) || outSymbols[0])
    if (nextIn !== tokenInSymbol) setTokenInSymbol(nextIn)
    if (nextOut !== tokenOutSymbol) setTokenOutSymbol(nextOut)
    setQuote(null)
  }, [chainTokens, destinationTokens, sameChain, tokenInSymbol, tokenOutSymbol])

  // Apply prefill if supplied
  useEffect(() => {
    if (!initialSwapPrefill) return
    const targetChain = resolveMainnetSwapChain(initialSwapPrefill.chainKey || selectedChain)
    if (targetChain !== selectedChain) setSelectedChain(targetChain)
    const targetTokens = getMainnetSwapTokensForChain(targetChain)
    if (initialSwapPrefill.fromToken) {
      const match = targetTokens.find((t) => t.symbol.toUpperCase() === initialSwapPrefill.fromToken!.toUpperCase())
      if (match) setTokenInSymbol(match.symbol)
    }
    if (initialSwapPrefill.toToken) {
      const match = targetTokens.find((t) => t.symbol.toUpperCase() === initialSwapPrefill.toToken!.toUpperCase())
      if (match) setTokenOutSymbol(match.symbol)
    }
    if (initialSwapPrefill.amount) {
      setAmountIn(initialSwapPrefill.amount)
    }
  }, [initialSwapPrefill?.nonce])

  const fromToken = useMemo(
    () => chainTokens.find((t) => t.symbol === tokenInSymbol) || chainTokens[0],
    [chainTokens, tokenInSymbol]
  )
  const toToken = useMemo(
    () => destinationTokens.find((t) => t.symbol === tokenOutSymbol && (!sameChain || t.symbol !== fromToken?.symbol)) ||
      destinationTokens.find((t) => !sameChain || t.symbol !== fromToken?.symbol),
    [destinationTokens, tokenOutSymbol, fromToken, sameChain]
  )

  const { walletBalances: mainnetBalances, refetch: refetchBalances } = useWalletTestnetBalances(
    connectedAddress,
    { networkMode: 'mainnet', enabled: Boolean(connectedAddress) }
  )

  const activeChainTokenKey = useMemo(
    () => chainTokens.filter((t) => !t.isNative).map((t) => t.address.toLowerCase()).join(','),
    [chainTokens]
  )

  const { data: activeChainBalances, refetch: refetchActiveChainBalances } = useQuery({
    queryKey: ['mainnetSwapChainBalances', selectedChain, sender?.toLowerCase() || '', activeChainTokenKey],
    queryFn: () => fetchMainnetSwapChainTokenBalances(selectedChain, sender!, chainTokens, true),
    enabled: Boolean(sender) && activeChainTokenKey.length > 0,
    staleTime: 20_000,
    refetchOnWindowFocus: false,
  })

  const { data: localNativeBalance } = useQuery({
    queryKey: ['mainnetSwapChainBalances', selectedChain, sender?.toLowerCase(), 'native'],
    enabled: isOpen && Boolean(sender) && chainTokens.some((token) => token.isNative),
    queryFn: async () => formatUnits(
      await resilientGetBalance(getResilientPublicClient(selectedChain), { address: sender as Address }),
      MAINNET_NETWORKS[selectedChain].nativeCurrency.decimals,
    ),
    staleTime: 20_000,
  })

  // Reset transient modal state whenever the modal is re-opened (false -> true)
  const prevIsOpenRef = useRef(isOpen)
  useEffect(() => {
    const wasOpen = prevIsOpenRef.current
    prevIsOpenRef.current = isOpen
    if (!wasOpen && isOpen) {
      setTxError(null)
      setSuccessData(null)
      setShowTokenInModal(false)
      setShowTokenOutModal(false)
      setPickerDraftChain(null)
      if (!initialSwapPrefill?.amount) {
        setAmountIn('')
        setQuote(null)
      }
      if (connectedAddress) {
        void refetchBalances()
        void refetchActiveChainBalances()
      }
    }
  }, [isOpen, initialSwapPrefill?.amount, connectedAddress, refetchBalances, refetchActiveChainBalances])

  useEffect(() => {
    if (!pendingSwap || pendingSwap.owner.toLowerCase() !== connectedAddress.toLowerCase() || isSwapping) return
    const tracked = pendingSwap
    let active = true
    let timer: ReturnType<typeof setTimeout>
    let initialStatus = true
    const schedule = (ms: number) => { if (active) timer = setTimeout(poll, ms) }
    const clearPending = () => {
      savePendingMainnetSwap(tracked.owner, null)
      pendingSwapRef.current = null
      setPendingMainnetSwap(null)
    }
    const record = (status: 'success' | 'failed', amountOut?: string, feeAmount?: string, feeSymbol?: string, destTxHash?: string) => {
      addTransaction({
        type: 'swap', amount: tracked.amountIn, tokenSymbol: tracked.tokenIn,
        amountIn: tracked.amountIn, amountOut, tokenIn: tracked.tokenIn, tokenOut: tracked.tokenOut,
        sourceChain: tracked.chainKey, destChain: tracked.destination, networkMode: 'mainnet', txHash: tracked.txHash,
        status, recipient: tracked.recipient, userAddress: tracked.owner, feeAmount, feeSymbol, destTxHash,
        swapProvider: tracked.toolName,
      })
    }
    async function poll() {
      try {
        if (isPendingMainnetSwapPollExpired(tracked)) return
        if (!tracked.txHash) {
          const hash = await pollUcwChallengeTx?.(tracked.challengeId, tracked.blockchain)
          if (!active) return
          if (hash && SWAP_HASH.test(hash)) {
            const next = { ...tracked, txHash: hash, explorerUrl: getExplorerTxUrl(tracked.chainKey, hash, 'mainnet') }
            savePendingMainnetSwap(tracked.owner, next)
            pendingSwapRef.current = next
            setPendingMainnetSwap(next)
            notifyTrackedSwap(next)
            return
          }
          schedule(15_000)
          return
        }
        const sourceClient = getResilientPublicClient(tracked.chainKey)
        let receipt
        try {
          receipt = await sourceClient.getTransactionReceipt({
            hash: tracked.txHash as `0x${string}`,
          })
        } catch {
          if (!active) return
          const check = await checkUnminedPendingSwap(sourceClient, tracked)
          if (!active) return
          if (check.status === 'replaced') {
            clearPending()
            const message = 'This transaction was replaced or canceled in your wallet. Check your wallet activity before retrying.'
            notifyTrackedSwap(tracked, { ...SWAP_BROADCAST_STATES.failed, message })
            if (tracked.stage === 'swap') record('failed')
            return
          }
          if (check.discoveredNonce !== undefined) {
            const next = { ...tracked, nonce: check.discoveredNonce }
            savePendingMainnetSwap(tracked.owner, next)
            pendingSwapRef.current = next
            setPendingMainnetSwap(next)
            return
          }
          schedule(10_000)
          return
        }
        if (!active) return
        if (receipt.status === 'reverted') {
          clearPending()
          const message = tracked.stage === 'approve' ? 'Token approval reverted.' : 'The source swap reverted.'
          notifyTrackedSwap(tracked, { ...SWAP_BROADCAST_STATES.failed, message })
          if (tracked.stage === 'swap') record('failed')
          return
        }
        if (tracked.stage === 'approve') {
          const approvalActuals = extractMainnetSwapReceiptActuals({
            receipt,
            chainKey: tracked.chainKey,
            toToken: tracked.toToken,
            recipientAddress: tracked.recipient,
          })
          lastApprovalFeeRef.current = approvalActuals.networkFeeDisplay
            ? {
                chainKey: tracked.chainKey,
                tokenIn: tracked.tokenIn,
                amountIn: tracked.amountIn,
                feeDisplay: approvalActuals.networkFeeDisplay,
              }
            : null
          clearPending()
          invalidateRpcCache()
          notifyTrackedSwap(tracked, {
            ...SWAP_BROADCAST_STATES.approvalConfirmed,
          })
          autoContinueAfterApprovalRef.current?.(tracked)
          return
        }
        const actuals = extractMainnetSwapReceiptActuals({
          receipt, chainKey: tracked.chainKey, toToken: tracked.toToken, recipientAddress: tracked.recipient,
        })
        const crossChain = tracked.chainKey !== tracked.destination
        if (crossChain && initialStatus) {
          notifyTrackedSwap(tracked, {
            ...SWAP_BROADCAST_STATES.delivering,
          })
        }
        const shouldWait = crossChain && initialStatus
        initialStatus = false
        const status = tracked.watchKind === 'lifi' && tracked.bridge
          ? await readLifiComparisonStatus(tracked.chainKey, tracked.destination, tracked.txHash, tracked.bridge, tracked.toToken.address, tracked.recipient)
          : tracked.watchKind !== 'receipt' && (crossChain || !actuals.actualAmountOut)
            ? await readCircleSwapStatus(tracked.chainKey, tracked.destination, tracked.txHash, shouldWait)
              .catch((error) => { if (crossChain) throw error })
            : undefined
        if (!active) return
        if (status?.progress.status === 'FAILED' ||
          (status?.progress.status === 'DONE' && /refund|partial/i.test(status.progress.substatus || ''))) {
          clearPending()
          const substatus = status.progress.substatus || ''
          const message = /refund/i.test(substatus) ? 'The route provider reports a refund.'
            : /partial/i.test(substatus) ? 'The route provider reports partial delivery.'
              : status.progress.substatusMessage || 'The destination swap did not complete.'
          notifyTrackedSwap(tracked, { ...SWAP_BROADCAST_STATES.failed, message })
          record('failed')
          return
        }
        const destinationHash = status?.destination?.txHash
        if (crossChain && (status?.progress.status !== 'DONE' || !destinationHash || !SWAP_HASH.test(destinationHash))) {
          schedule(10_000)
          return
        }
        let received = actuals.actualAmountOut
        let deliveryMined = false
        if (destinationHash && crossChain) {
          const delivery = await getResilientPublicClient(tracked.destination).getTransactionReceipt({ hash: destinationHash as `0x${string}` })
          if (!active) return
          if (delivery.status === 'reverted') {
            clearPending()
            const message = 'The destination delivery transaction reverted on-chain.'
            notifyTrackedSwap(tracked, { ...SWAP_BROADCAST_STATES.failed, message })
            record('failed', undefined, actuals.networkFeeAmount, actuals.networkFeeSymbol, destinationHash)
            return
          }
          if (delivery.status !== 'success') {
            schedule(10_000)
            return
          }
          deliveryMined = true
          received = extractMainnetSwapReceiptActuals({
            receipt: delivery, chainKey: tracked.destination,
            toToken: tracked.toToken, recipientAddress: tracked.recipient
          }).actualAmountOut
        }
        const reportedAmount = status?.progress.status === 'DONE' ? status.destination?.amount : undefined
        // ERC-20 delivery must be visible at the selected recipient in the destination receipt.
        const confirmedAmount = received ?? (!crossChain || tracked.toToken.isNative ? reportedAmount : undefined)
        const amount = confirmedAmount ?? (!crossChain ? tracked.estimatedAmountOut : undefined)
        if (crossChain && (!amount || !Number.isFinite(Number(amount)) || Number(amount) <= 0)) {
          if (deliveryMined && destinationHash) {
            const destExplorerUrl = getExplorerTxUrl(tracked.destination, destinationHash, 'mainnet')
            clearPending()
            notifyTrackedSwap(tracked, {
              ...SWAP_BROADCAST_STATES.verifyDelivery,
              autoClose: false,
              details: { txHash: destinationHash, explorerUrl: destExplorerUrl, network: tracked.destination },
            })
            void queryClient.invalidateQueries({ queryKey: ['walletTestnetBalances', 'mainnet'] })
            void queryClient.invalidateQueries({ queryKey: ['mainnetSwapChainBalances'] })
            return
          }
          schedule(10_000)
          return
        }
        const confirmedHash = crossChain && destinationHash ? destinationHash : tracked.txHash
        const confirmedChain = crossChain && destinationHash ? tracked.destination : tracked.chainKey
        const sourceExplorerUrl = getExplorerTxUrl(tracked.chainKey, tracked.txHash, 'mainnet')
        const destExplorerUrl = crossChain && destinationHash
          ? getExplorerTxUrl(tracked.destination, destinationHash, 'mainnet')
          : undefined
        const explorerUrl = destExplorerUrl ?? sourceExplorerUrl
        const matchedApproval = lastApprovalFeeRef.current
        const approvalFee =
          matchedApproval &&
          matchedApproval.chainKey === tracked.chainKey &&
          matchedApproval.tokenIn === tracked.tokenIn &&
          matchedApproval.amountIn === tracked.amountIn
            ? matchedApproval.feeDisplay
            : undefined
        lastApprovalFeeRef.current = null
        clearPending()
        record('success', confirmedAmount, actuals.networkFeeAmount, actuals.networkFeeSymbol, crossChain ? destinationHash : undefined)
        notifyTrackedSwap(tracked, {
          ...SWAP_BROADCAST_STATES.success,
          details: { txHash: confirmedHash, explorerUrl, network: confirmedChain, toAmount: confirmedAmount },
        })
        setSuccessData({
          amountIn: tracked.amountIn, amountOut: amount || '', tokenIn: tracked.tokenIn, tokenOut: tracked.tokenOut,
          txHash: tracked.txHash, destTxHash: crossChain ? destinationHash : undefined,
          estimatedOutput: !received && Boolean(amount),
          explorerUrl, sourceExplorerUrl, destExplorerUrl, toolName: tracked.toolName,
          networkFee: actuals.networkFeeDisplay, approvalFee,
          source: tracked.chainKey, destination: tracked.destination, recipient: tracked.recipient,
        })
        onSuccess(tracked.amountIn, confirmedAmount || '', tracked.tokenIn, tracked.tokenOut, tracked.txHash)
        void queryClient.invalidateQueries({ queryKey: ['walletTestnetBalances', 'mainnet'] })
        void queryClient.invalidateQueries({ queryKey: ['mainnetSwapChainBalances'] })
      } catch {
        schedule(10_000)
      }
    }
    void poll()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [pendingSwap, connectedAddress, isSwapping, onSuccess, pollUcwChallengeTx, queryClient, notifyTrackedSwap])

  const selectedChainBalance = sender?.toLowerCase() === connectedAddress.toLowerCase() ? mainnetBalances[selectedChain] : undefined
  const nativeInputBalance = fromToken?.isNative ? localNativeBalance : undefined
  const tokenInBalance = nativeInputBalance ?? (fromToken ? getTokenBalanceFromChain(selectedChainBalance, fromToken, activeChainBalances) : '0')
  const tokenOutBalance = sameChain && toToken && recipient?.toLowerCase() === sender?.toLowerCase()
    ? (toToken.isNative ? localNativeBalance : undefined) ?? getTokenBalanceFromChain(selectedChainBalance, toToken, activeChainBalances)
    : undefined

  const amountInNum = Number.parseFloat(amountIn) || 0
  const paysGasFromInput = fromToken?.isNative || (selectedChain === 'Arc' && fromToken?.symbol === 'USDC')
  const fundingKey = [selectedChain, destination, sender, recipient, fromToken?.address, toToken?.address, authSource, speedTier, slippageBps].join(':')
  const [maxPreview, setMaxPreview] = useState<{
    key: string; amount: string; balance: string; funding: SwapFunding; source: ArcSwapSource; restoreSelection: boolean
  }>()
  const [isEstimatingMax, setIsEstimatingMax] = useState(false)
  const [maxReserveNotice, setMaxReserveNotice] = useState<string | null>(null)
  const maxRequest = useRef<AbortController | null>(null)
  useEffect(() => () => {
    maxRequest.current?.abort()
    maxRequest.current = null
  }, [fundingKey, amountIn, isOpen])
  useEffect(() => { setIsEstimatingMax(false) }, [fundingKey, amountIn, isOpen])
  useEffect(() => { setMaxReserveNotice(null) }, [fundingKey])
  const currentMax = maxPreview?.key === fundingKey && maxPreview.amount === amountIn ? maxPreview : undefined
  const estimateFunding = useCallback((offer: SwapTabQuote) => {
    if (!sender || !swapAddress(sender)) throw new Error(SWAP_GAS_UNAVAILABLE)
    return estimateMainnetSwapFunding(offer, { chain: selectedChain, owner: sender, tier: speedTier, circleWallet: ucwActive })
  }, [selectedChain, sender, speedTier, ucwActive])
  const { data: quoteFunding, isFetching: isFundingLoading } = useQuery({
    queryKey: ['mainnet-swap-funding', fundingKey, quote],
    queryFn: () => estimateFunding(quote!),
    enabled: isOpen && Boolean(sender && quote),
    staleTime: 10_000,
    retry: false,
  })
  const funding = quoteFunding ?? (currentMax && (!quote || comparisonSource(quote) === currentMax.source) ? currentMax.funding : undefined)
  const {
    maxSpendableUnits,
    isInsufficient,
    isShortOnlyByGasBuffer,
  } = fromToken
    ? evaluateSwapBalance({
        connected: Boolean(connectedAddress),
        amountIn,
        tokenBalance: tokenInBalance,
        decimals: fromToken.decimals,
        paysGas: Boolean(paysGasFromInput),
        funding,
        overrideBalance: currentMax?.balance,
      })
    : {
        maxSpendableUnits: 0n,
        isInsufficient: false,
        isShortOnlyByGasBuffer: false,
      }
  const isNonEvmWallet = Boolean(connectedAddress) && (ucwActive
    ? !sourceWallet || !targetWallet || !executeUcwContract
    : authSource === 'passkey' || authSource === 'ucw' || !provider)

  const getRouteSources = useCallback(() => mainnetRouteSources({
    chain: selectedChain, destination, circleRoute, compare: mainnetSwapComparisonEnabled,
    compareArcBase: comparingCross, circleWallet: authSource === 'ucw',
  }), [selectedChain, destination, circleRoute, comparingCross, authSource])
  const requestOffer = useCallback((source: ArcSwapSource, amount: string, signal?: AbortSignal) => {
    if (!fromToken || !toToken) throw new Error('Select the swap tokens first.')
    const input = { chainKey: selectedChain, destination, fromToken, toToken, amount,
      fromAddress: sender || undefined, recipient, slippageBps, signal }
    if (source === 'circle') {
      return fetchSwapTabQuote({ ...input, allowanceStrategy: CIRCLE_SWAP_ALLOWANCE, allowFallback: false }, true)
    }
    if (source === 'lifi' && sameChain) return fetchMainnetSwapQuote({ ...input, recipientAddress: recipient })
    return fetchArcComparisonQuote({ ...input, source, chain: selectedChain, sender, recipient })
  }, [selectedChain, destination, fromToken, toToken, sender, recipient, slippageBps, sameChain])

  // Debounced live quote fetch via /api/swap-quote (flicker-free on refresh, preserves selected route)
  useEffect(() => {
    const mode = refreshModeRef.current
    refreshModeRef.current = 'reset'
    const isRefresh = mode === 'refresh'
    if (!isRefresh) {
      idleAutoRefreshCountRef.current = 0
      setRouteOffers({})
    }
    const clean = amountIn.trim()
    const num = Number.parseFloat(clean)
    const reqId = ++quoteReqIdRef.current
    if (!isOpen || !fromToken || !toToken || (sameChain && fromToken.address.toLowerCase() === toToken.address.toLowerCase()) ||
      !clean || !Number.isFinite(num) || num <= 0 || (ucwActive && isNonEvmWallet)) {
      setRouteOffers({})
      setQuote(null)
      setIsQuoting(false)
      return
    }

    if (!isRefresh) setQuote(null)
    setIsQuoting(true)

    const controller = new AbortController()
    const timer = setTimeout(async () => {
      const sources = getRouteSources()
      if (!isRefresh) {
        setRouteOffers(Object.fromEntries(sources.map((source) => [source, { status: 'loading' }])))
      }
      await Promise.all(sources.map(async (source) => {
        try {
          const offer = await requestOffer(source, clean, controller.signal)
          if (quoteReqIdRef.current === reqId) {
            setNowMs(Date.now())
            setRouteOffers((current) => ({ ...current, [source]: { status: 'ready', quote: offer } }))
            if (isRefresh && selectedSourceRef.current === source) {
              setQuote(offer)
            } else if (currentMax?.restoreSelection && currentMax.source === source) {
              setQuote((current) => current ?? offer)
            }
          }
        } catch (error) {
          if (quoteReqIdRef.current === reqId) {
            setRouteOffers((current) => ({
              ...current, [source]: {
                status: 'unavailable', reason: error instanceof Error ? error.message : 'Quote unavailable.',
              },
            }))
            if (isRefresh && selectedSourceRef.current === source) {
              setQuote((current) => (current && comparisonSource(current) === source ? null : current))
            }
          }
        }
      }))
      if (quoteReqIdRef.current === reqId) setIsQuoting(false)
    }, isRefresh ? 0 : 420)

    return () => {
      clearTimeout(timer)
      ++quoteReqIdRef.current
      controller.abort()
    }
  }, [isOpen, sameChain, fromToken, toToken, amountIn, ucwActive, isNonEvmWallet,
    quoteRefreshNonce, getRouteSources, requestOffer, currentMax])

  const handleSwitchDirection = useCallback(() => {
    if (!fromToken || !toToken) return
    if (!sameChain) {
      setSelectedChain(destination)
      setTargetChain(selectedChain)
    }
    setTokenInSymbol(toToken.symbol)
    setTokenOutSymbol(fromToken.symbol)
    setQuote(null)
    setTxError(null)
  }, [fromToken, toToken, sameChain, selectedChain, destination])

  const handleQuickPercentage = async (pct: number) => {
    if (!fromToken || !sender || !swapAddress(sender) || !recipient || isNonEvmWallet || maxRequest.current) return
    const controller = new AbortController()
    maxRequest.current = controller
    setIsEstimatingMax(true)
    setTxError(null)
    let source = quote?.chainKey === selectedChain && quote.fromToken === fromToken && quote.toToken === toToken
      ? comparisonSource(quote) : undefined
    const restoreSelection = source !== undefined
    try {
      const balance = fromToken.isNative
        ? formatUnits(await resilientGetBalance(getResilientPublicClient(MAINNET_NETWORKS[selectedChain].viemChain), {
            address: sender,
          }), fromToken.decimals)
        : (await fetchMainnetSwapChainTokenBalances(selectedChain, sender, [fromToken], true))[fromToken.address.toLowerCase()]
      if (balance === undefined) throw new Error('Could not read your token balance. Try Max again.')
      if (!paysGasFromInput) {
        const next = parseUnits(balance, fromToken.decimals) * BigInt(pct) / 100n
        if (next <= 0n) throw new Error('No spendable balance.')
        if (!controller.signal.aborted) setAmountIn(formatUnits(next, fromToken.decimals))
        return
      }
      const result = await resolveSwapMaxAmount({
        balance, decimals: fromToken.decimals, places: fromToken.decimals,
        percentage: pct, paysGas: Boolean(paysGasFromInput), currentAmount: amountIn,
        reserveMarginPercent: pct === 100 && paysGasFromInput ? MAINNET_MAX_GAS_MARGIN_PERCENT : undefined,
        estimate: async (amount) => {
          const sources = getRouteSources()
          const candidates = source ? [source]
            : sameChain && sources.includes('lifi') ? ['lifi' as const, ...sources.filter((route) => route !== 'lifi')]
            : sources
          let lastError: unknown
          for (const candidate of candidates) {
            if (controller.signal.aborted) throw new Error(SWAP_GAS_UNAVAILABLE)
            try {
              const offer = await requestOffer(candidate, amount, controller.signal)
              const budget = await estimateFunding(offer)
              source = candidate
              return budget
            } catch (error) {
              if (source || controller.signal.aborted) throw error
              lastError = error
            }
          }
          if (lastError instanceof Error) throw lastError
          throw new Error(SWAP_GAS_UNAVAILABLE)
        },
      })
      if (!controller.signal.aborted && source) {
        setMaxPreview({ ...result, balance, key: fundingKey, source, restoreSelection })
        setMaxReserveNotice(
          pct >= 100 && paysGasFromInput && result.funding.reserve > 0n
            ? formatGasReserveNotice({
                reserveUnits: applyReserveMargin(
                  result.funding.reserve,
                  Number(MAINNET_MAX_GAS_MARGIN_PERCENT) * 100
                ),
                nativeDecimals: result.funding.nativeDecimals,
                nativeSymbol: result.funding.nativeSymbol,
                chainLabel: MAINNET_NETWORKS[selectedChain]?.name,
              })
            : null
        )
        setAmountIn(result.amount)
      }
    } catch (error) {
      if (!controller.signal.aborted) setTxError(error instanceof Error ? error.message : SWAP_GAS_UNAVAILABLE)
    } finally {
      if (maxRequest.current === controller) {
        maxRequest.current = null
        setIsEstimatingMax(false)
      }
    }
  }

  const { data: verifiedMarketPrices } = useQuery({
    queryKey: ['verified-swap-picker-prices'],
    enabled: isOpen,
    queryFn: getVerifiedLiveTokenPrices,
    staleTime: 30_000,
  })
  const { data: inputRate } = useQuery({
    queryKey: ['circle-swap-rate', selectedChain, fromToken?.address],
    queryFn: () => readCircleTokenRate(selectedChain, fromToken!).then((rate) => rate ?? null),
    enabled: circleRoute && isOpen && Boolean(fromToken), staleTime: 60_000, retry: false,
  })
  const { data: outputRate } = useQuery({
    queryKey: ['circle-swap-rate', destination, toToken?.address],
    queryFn: () => readCircleTokenRate(destination, toToken!).then((rate) => rate ?? null),
    enabled: circleRoute && isOpen && Boolean(toToken), staleTime: 60_000, retry: false,
  })
  const readyQuotes = useMemo(
    () => Object.values(routeOffers).flatMap((offer) => (offer?.status === 'ready' ? [offer.quote] : [])),
    [routeOffers],
  )
  const resolveTokenUsd = useCallback((token: MainnetSwapToken | undefined, circleRate?: number | null) => {
    if (circleRate && Number.isFinite(circleRate) && circleRate > 0) return circleRate
    if (!token || token.isCustom) return undefined
    const market = verifiedMarketPrices?.[normalizeTokenSymbol(token.symbol)]
    if (market && Number.isFinite(market) && market > 0) return market
    return token.symbol === 'USDC' ? 1 : undefined
  }, [verifiedMarketPrices])
  const sharedQuotedInputUsd = useMemo(() => {
    for (const offer of readyQuotes) {
      const amount = Number(offer.fromAmount)
      if (offer.fromAmountUsd > 0 && Number.isFinite(amount) && amount > 0) return offer.fromAmountUsd / amount
    }
    return undefined
  }, [readyQuotes])
  const sharedQuotedOutputUsd = useMemo(() => {
    for (const offer of readyQuotes) {
      const amount = Number(offer.toAmountFormatted)
      if (offer.toAmountUsd > 0 && Number.isFinite(amount) && amount > 0) return offer.toAmountUsd / amount
    }
    return undefined
  }, [readyQuotes])
  const inputUnitPrice = resolveTokenUsd(fromToken, inputRate) ?? sharedQuotedInputUsd
  const outputUnitPrice = resolveTokenUsd(toToken, outputRate) ?? sharedQuotedOutputUsd
  const sourceNativeSymbol = sourceNetwork.nativeCurrency.symbol
  const nativeGasUsd = verifiedMarketPrices?.[normalizeTokenSymbol(sourceNativeSymbol)]
    ?? (sourceNativeSymbol === 'USDC' ? 1 : undefined)
  const visibleOffers = useMemo(() => {
    const circle = routeOffers.circle
    const lifi = routeOffers.lifi
    if (circle?.status !== 'ready' || lifi?.status !== 'ready' || !('request' in circle.quote) ||
      'request' in lifi.quote || !isDuplicateLifiRoute(circle.quote, lifi.quote)) return routeOffers
    const keep = pickPreferredDuplicateLifi(circle.quote, lifi.quote, selectedSource, outputUnitPrice, nativeGasUsd)
    const offers = { ...routeOffers }
    delete offers[keep === 'lifi' ? 'circle' : 'lifi']
    return offers
  }, [routeOffers, selectedSource, outputUnitPrice, nativeGasUsd])
  const earliestQuoteExpiry = useMemo(() => {
    let min: number | undefined
    for (const offer of readyQuotes) {
      const exp = quoteExpiresAt(offer)
      if (exp !== undefined && Number.isFinite(exp)) min = min === undefined ? exp : Math.min(min, exp)
    }
    return min
  }, [readyQuotes])
  const quoteSecondsLeft = earliestQuoteExpiry !== undefined
    ? Math.max(0, Math.ceil((earliestQuoteExpiry - nowMs) / 1000))
    : undefined
  const isQuoteExpired = earliestQuoteExpiry !== undefined && earliestQuoteExpiry <= nowMs

  useEffect(() => {
    if (!isOpen || earliestQuoteExpiry === undefined || isSwapping || pendingSwap || successData) return
    setNowMs(Date.now())
    const interval = setInterval(() => setNowMs(Date.now()), 1_000)
    return () => clearInterval(interval)
  }, [isOpen, earliestQuoteExpiry, isSwapping, pendingSwap, successData])

  useEffect(() => {
    if (!isOpen || !isQuoteExpired || isQuoting || isSwapping || isEstimatingMax || pendingSwap || successData) return
    const tryAutoRefresh = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      if (idleAutoRefreshCountRef.current >= MAX_IDLE_AUTO_REFRESHES) return
      idleAutoRefreshCountRef.current += 1
      refreshModeRef.current = 'refresh'
      setQuoteRefreshNonce((n) => n + 1)
    }
    tryAutoRefresh()
    const onVisibility = () => {
      if (!document.hidden) tryAutoRefresh()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [isOpen, isQuoteExpired, isQuoting, isSwapping, isEstimatingMax, pendingSwap, successData])

  const executeSelectedSwap = async () => {
    if (!connectedAddress || isNonEvmWallet || swappingRef.current || maxRequest.current || isSwitchingMainnetChain || pendingSwapRef.current) return
    const storedSwap = loadPendingMainnetSwap(connectedAddress)
    if (storedSwap) {
      pendingSwapRef.current = storedSwap
      setPendingMainnetSwap(storedSwap)
      notifyTrackedSwap(storedSwap)
      return
    }

    if (isWrongMainnetChain) {
      setTxError(null)
      const res = await triggerMainnetSwitch()
      if (!res.success && !res.isCanceled) {
        setTxError(res.error || `Failed to switch to ${mainnetTargetChain?.name || selectedChain}.`)
      }
      return
    }

    if ((!provider && !ucwActive) || !quote || !fromToken || !toToken || isInsufficient || !sender || !recipient || !swapAddress(recipient)) return
    try {
      if (quote.chainKey !== selectedChain || quote.fromToken !== fromToken || quote.toToken !== toToken ||
        exactSwapUnits(amountIn, fromToken.decimals).toString() !== quote.fromAmountBaseUnits) return
    } catch { return }
    swappingRef.current = true
    setIsSwapping(true)
    setTxError(null)
    const broadcastId = addBroadcast({
      type: 'swap',
      ...SWAP_BROADCAST_STATES.pending,
      details: {
        fromAmount: quote.fromAmount,
        fromSymbol: fromToken.symbol,
        fromIcon: getSwapTokenIcon(fromToken),
        fromChain: selectedChain,
        toAmount: quote.toAmountFormatted,
        toSymbol: toToken.symbol,
        toIcon: getSwapTokenIcon(toToken),
        toChain: destination,
        network: selectedChain,
        networkMode: 'mainnet',
      },
    })

    const acceptProposal = (proposal: SwapTabQuote) => {
      setQuote(proposal)
      setRouteOffers((current) => ({ ...current, [comparisonSource(proposal)]: { status: 'ready', quote: proposal } }))
    }
    const verifyFunding = async (offer: SwapTabQuote) => {
      const next = await estimateFunding(offer).catch((error) => {
        if (currentMax || quoteFunding || !('request' in offer)) throw error
        return undefined
      })
      if (next) assertSwapFunding(next, BigInt(offer.fromAmountBaseUnits), offer.fromToken.decimals, Boolean(paysGasFromInput))
    }
    function capture(stage: PendingMainnetSwap['stage'], proposed: SwapTabQuote, hash?: string, challengeId?: string) {
      const pending: PendingMainnetSwap = {
        stage, txHash: hash || '', challengeId, blockchain: sourceWallet?.blockchain,
        chainKey: selectedChain, destination, recipient: recipient!, owner: connectedAddress, sender: sender!,
        createdAt: Date.now(), broadcastId,
        estimatedAmountOut: proposed.toAmountFormatted,
        explorerUrl: hash ? getExplorerTxUrl(selectedChain, hash, 'mainnet') : '',
        toolName: comparisonRouterName(proposed),
        amountIn: proposed.fromAmount, toToken: proposed.toToken,
        tokenIn: proposed.fromToken.symbol, tokenOut: proposed.toToken.symbol,
        ...('external' in proposed ? {
          watchKind: proposed.external.request.source === 'lifi' ? 'lifi' : 'receipt', bridge: proposed.external.bridge,
        } : 'request' in proposed ? {} : { watchKind: 'receipt' }),
      }
      notifyTrackedSwap(pending)
      savePendingMainnetSwap(connectedAddress, pending)
      if (currentOwnerRef.current.toLowerCase() === connectedAddress.toLowerCase()) {
        pendingSwapRef.current = pending
        setPendingMainnetSwap(pending)
      }
      if (hash && stage === 'swap') addTransaction({
        type: 'swap', amount: proposed.fromAmount, amountIn: proposed.fromAmount, tokenSymbol: proposed.fromToken.symbol,
        tokenIn: proposed.fromToken.symbol, tokenOut: proposed.toToken.symbol,
        sourceChain: selectedChain, destChain: destination, networkMode: 'mainnet', txHash: hash, status: 'pending',
        recipient: recipient!, userAddress: connectedAddress, swapProvider: pending.toolName,
      })
    }

    try {
      if ('request' in quote || 'external' in quote) {
        if ('external' in quote) {
          if (authSource === 'ucw' || authSource === 'passkey' || !provider ||
            quote.external.request.sender.toLowerCase() !== sender.toLowerCase() ||
            quote.external.request.recipient.toLowerCase() !== recipient.toLowerCase() ||
            quote.external.request.slippageBps !== slippageBps ||
            (quote.external.request.destination ?? 'Arc') !== destination) {
            throw new Error('The wallet, recipient, or settings changed. Select a fresh route.')
          }
          const refresh = () => fetchArcComparisonQuote({
            source: quote.external.request.source, chain: selectedChain, destination, fromToken, toToken, amount: quote.fromAmount,
            sender, recipient, slippageBps,
          })
          const ensureApproved = (fresh: ExternalSwapQuote) => {
            if (!externalQuoteStillApproved(quote, fresh)) {
              acceptProposal(fresh)
              throw new Error('The route, fee, or minimum changed. The updated quote is shown in Swap Routes. Select Swap to continue.')
            }
          }
          let fresh = await refresh()
          ensureApproved(fresh)
          await verifyFunding(fresh)
          await executeMainnetSwap({
            provider, quote: fresh, walletAddress: sender, recipientAddress: recipient,
            speedTier,
            validateFunding: true,
            prepareTransaction: async (afterApproval) => {
              if (afterApproval || Date.now() >= fresh.external.expiresAt) {
                fresh = await refresh()
                ensureApproved(fresh)
              }
              return buildArcComparisonTransaction(fresh, provider)
            },
            onSubmitted: (stage, hash) => capture(stage, fresh, hash),
          })
          return
        }
        if (quote.request.recipient.toLowerCase() !== recipient.toLowerCase() ||
          quote.request.from.toLowerCase() !== sender.toLowerCase() ||
          quote.request.destination !== destination || quote.request.allowanceStrategy !== CIRCLE_SWAP_ALLOWANCE ||
          quote.request.slippageBps !== slippageBps) {
          throw new Error('The swap details changed. Select a fresh route.')
        }
        const fresh = await fetchSwapTabQuote({
          chainKey: selectedChain, destination, fromToken, toToken, amount: quote.fromAmount,
          fromAddress: sender, recipient, slippageBps,
          allowanceStrategy: CIRCLE_SWAP_ALLOWANCE, allowFallback: false,
        }, true)
        if (!('request' in fresh)) throw new Error('Circle has no executable route. Select another offer.')
        const routeTools = (item: CircleQuote) => item.estimate.route?.steps.map((step) => step.tool).join('|')
        const feeShape = (item: CircleQuote) => item.estimate.fees
          ?.filter((fee) => fee.type !== 'gas')
          .map(({ type, token, component }) => `${type}:${token}:${component ?? ''}`)
          .join('|')
        const previousGas = comparisonGas(quote)
        const freshGas = comparisonGas(fresh)
        const gasChanged = (previousGas === null) !== (freshGas === null) || Number(freshGas) > Number(previousGas)
        // CCTP V2 cross-chain USDC quotes return stopLimit === estimatedOutput (0 buffer);
        // apply slippageBps so micro-USDC forward-fee ticks do not reject the swap.
        const approvedMin = quote.toAmount === quote.toAmountMin
          ? BigInt(quote.toAmountMin) * BigInt(10_000 - slippageBps) / 10_000n
          : BigInt(quote.toAmountMin)
        if (fresh.toolName !== quote.toolName || routeTools(fresh) !== routeTools(quote) ||
          JSON.stringify(fresh.customFee) !== JSON.stringify(quote.customFee) ||
          gasChanged || feeShape(fresh) !== feeShape(quote) ||
          BigInt(fresh.toAmount) < approvedMin || BigInt(fresh.toAmountMin) < approvedMin) {
          acceptProposal(fresh)
          throw new Error('The route, fee, or minimum changed. The updated quote is shown in Swap Routes. Select Swap to continue.')
        }

        await verifyFunding(fresh)
        await executeCircleSwap({
          quote: fresh, provider, speedTier, validateFunding: true,
          ...(ucwActive && sourceWallet && executeUcwContract ? { ucw: { wallet: sourceWallet, execute: executeUcwContract } } : {}),
          onSubmitted: ({ stage, hash, challengeId }) => capture(stage, fresh, hash, challengeId),
        })
        return
      }
      const refresh = () => fetchMainnetSwapQuote({
        chainKey: selectedChain, fromToken, toToken, amount: quote.fromAmount,
        fromAddress: sender, recipientAddress: recipient, slippageBps,
      })
      const ensureApproved = (fresh: MainnetSwapQuote) => {
        if (lifiQuoteStillApproved(quote, fresh)) return
        acceptProposal(fresh)
        throw new Error('The route, fee, or minimum changed. Review the updated quote in Swap Routes and select Swap again.')
      }
      let fresh = await refresh()
      ensureApproved(fresh)
      await verifyFunding(fresh)
      await executeMainnetSwap({
        provider, quote: fresh, walletAddress: sender, recipientAddress: recipient,
        speedTier, validateFunding: true,
        prepareTransaction: async (afterApproval) => {
          if (afterApproval || Date.now() >= (fresh.expiresAt ?? 0)) {
            fresh = await refresh()
            ensureApproved(fresh)
          }
          return fresh.transactionRequest
        },
        onSubmitted: (stage, hash) => capture(stage, fresh, hash),
      })
    } catch (err: any) {
      const normalized = normalizeAppError(err)
      const canceled = normalized.isCanceled || isUserCanceledError(err)
      const message = canceled ? USER_CANCELED_MESSAGE : normalized.message || err?.message || 'Swap failed.'
      // A published swap is resolved by its receipt/status poller even if execution timed out.
      if (loadPendingMainnetSwap(connectedAddress)?.stage !== 'swap') {
        updateBroadcast(broadcastId, {
          type: 'swap',
          ...SWAP_BROADCAST_STATES[canceled ? 'canceled' : 'failed'],
          message,
        })
      }
    } finally {
      swappingRef.current = false
      setIsSwapping(false)
    }
  }

  autoContinueAfterApprovalRef.current = (tracked) => {
    if (!isOpen || !quote || !fromToken || !toToken || swappingRef.current || maxRequest.current) return
    if (
      tracked.chainKey !== selectedChain ||
      tracked.destination !== destination ||
      tracked.tokenIn !== fromToken.symbol ||
      tracked.tokenOut !== toToken.symbol ||
      tracked.amountIn !== quote.fromAmount
    ) return
    if (!navigator.locks) {
      void executeSelectedSwap()
      return
    }
    void navigator.locks.request(pendingSwapKey(connectedAddress), { ifAvailable: true }, async (lock) => {
      if (lock) await executeSelectedSwap()
    })
  }

  const handleExecuteSwap = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!connectedAddress) return
    if (isQuoteExpired && !isQuoting) {
      triggerManualRefresh()
      return
    }
    if (!navigator.locks) return executeSelectedSwap()
    await navigator.locks.request(pendingSwapKey(connectedAddress), { ifAvailable: true }, async (lock) => {
      if (lock) await executeSelectedSwap()
      else setTxError('A swap is already in progress for this wallet in another tab.')
    })
  }

  const networkChoices = SELECTABLE_CHAINS.flatMap((chain) => {
    const walletAddress = ucwActive
      ? ucwWallets?.find((wallet) => wallet.blockchain === CIRCLE_UCW_BLOCKCHAIN_MAP[chain])?.address
      : connectedAddress
    if (ucwActive && !walletAddress) return []
    const network = MAINNET_NETWORKS[chain]
    return [{ chain, name: network.name, shortName: network.shortName, walletAddress }]
  })
  const sourceNetworks: ChainItem[] = networkChoices.map(({ chain, name, shortName }) => ({
    chain,
    name,
    shortName,
  }))
  const destinationNetworks: ChainItem[] = networkChoices.map(({ chain, name, shortName }) => {
    const allowed = isMainnetSwapDestinationAllowed(selectedChain, chain, {
      ucwActive,
      circleEnabled: circleMainnetSwapEnabled,
      crossComparisonEnabled,
    })
    return {
      chain,
      name,
      shortName,
      disabled: !allowed,
      disabledReason: allowed ? undefined : `Cross-chain swap from ${sourceNetwork.name} to ${name} is unavailable`,
    }
  })

  const pickerOpen = isOpen && (showTokenInModal || showTokenOutModal)
  const receiving = showTokenOutModal
  const pickerChain = pickerDraftChain ?? (receiving ? destination : selectedChain)
  const isPickerAllChains = pickerChain === ALL_CHAINS_KEY
  const pickerWallet = isPickerAllChains
    ? undefined
    : (ucwActive
      ? ucwWallets?.find((wallet) => wallet.blockchain === CIRCLE_UCW_BLOCKCHAIN_MAP[pickerChain])?.address
      : connectedAddress)
  const pickerTokens = useMemo(() => {
    if (isPickerAllChains) return []
    if (pickerChain === selectedChain) return chainTokens
    if (pickerChain === destination) return destinationTokens
    const base = getMainnetSwapTokensForChain(pickerChain)
    const custom = customTokensByChain[pickerChain] || []
    if (custom.length === 0) return base
    const seen = new Set(base.map((t) => t.address.toLowerCase()))
    return [...base, ...custom.filter((c) => !seen.has(c.address.toLowerCase()))]
  }, [isPickerAllChains, pickerChain, selectedChain, destination, chainTokens, destinationTokens, customTokensByChain])
  const reusesSourceBalances = !isPickerAllChains && pickerChain === selectedChain && pickerWallet?.toLowerCase() === sender?.toLowerCase()
  const { data: pickerBalances } = useQuery({
    queryKey: ['mainnetSwapChainBalances', pickerChain, pickerWallet?.toLowerCase(), 'token-picker',
      pickerTokens.map((token) => token.address.toLowerCase()).join(',')],
    enabled: pickerOpen && !isPickerAllChains && Boolean(pickerWallet),
    queryFn: async () => {
      if (!pickerWallet || isPickerAllChains) return {}
      const native = pickerTokens.find((token) => token.isNative)
      const [erc20, gas] = await Promise.allSettled([
        fetchMainnetSwapChainTokenBalances(pickerChain, pickerWallet, pickerTokens, true),
        native ? resilientGetBalance(getResilientPublicClient(MAINNET_NETWORKS[pickerChain].viemChain), {
          address: pickerWallet as Address,
        }) : undefined,
      ])
      const balances = erc20.status === 'fulfilled' ? erc20.value : {}
      if (native && gas.status === 'fulfilled' && gas.value !== undefined) {
        return { ...balances, [native.address.toLowerCase()]: formatUnits(gas.value, native.decimals) }
      }
      return balances
    },
    staleTime: 20_000,
    retry: false,
  })
  const pickerMarketPrices = verifiedMarketPrices
  const pickerRows = pickerTokens.map((token) => {
    const address = token.address.toLowerCase()
    const cachedBalance = reusesSourceBalances
      ? (token.isNative ? localNativeBalance ?? selectedChainBalance?.nativeAmount : activeChainBalances?.[address])
      : undefined
    return { token, balance: pickerBalances?.[address] ?? cachedBalance }
  })
  const pickerRates = useQueries({
    queries: (pickerOpen && !isPickerAllChains ? pickerRows : []).map(({ token, balance }) => ({
      queryKey: ['circle-swap-rate', pickerChain, token.address],
      queryFn: () => readCircleTokenRate(pickerChain, token).then((rate) => rate ?? null),
      enabled: usesCircleSwap(pickerChain) && Number(balance) > 0 && circleSwapTokenAllowed(pickerChain, circleTokenIdentifier(token)),
      staleTime: 60_000,
      retry: false,
    })),
  })
  const pickerItems: TokenItem[] = isPickerAllChains
    ? (receiving ? destinationNetworks.filter((c) => !c.disabled) : sourceNetworks).flatMap(({ chain, name, shortName }) => {
        const base = getMainnetSwapTokensForChain(chain)
        const custom = customTokensByChain[chain] || []
        const seen = new Set(base.map((t) => t.address.toLowerCase()))
        const list = custom.length === 0 ? base : [...base, ...custom.filter((c) => !seen.has(c.address.toLowerCase()))]
        const chainBal = connectedAddress && !ucwActive ? mainnetBalances[chain] : undefined
        return list.map((token) => {
          const bal = chainBal
            ? getTokenBalanceFromChain(chainBal, token, chain === selectedChain ? activeChainBalances : undefined)
            : undefined
          const marketPrice = token.isCustom ? undefined : pickerMarketPrices?.[normalizeTokenSymbol(token.symbol)]
          const price = marketPrice ?? (token.symbol === 'USDC' && !token.isCustom ? 1 : undefined)
          return {
            symbol: token.symbol,
            name: token.name,
            icon: getSwapTokenIcon(token),
            balance: bal,
            balanceDisplay: bal === undefined ? undefined : formatTokenAmountDisplay(bal, {
              decimals: token.decimals, unitPriceUsd: price, useGrouping: true,
            }),
            address: token.isNative ? undefined : token.address,
            isNative: token.isNative || (chain === 'Arc' && token.symbol === 'USDC'),
            usdValue: getSwapBalanceUsd(bal, price),
            chainKey: chain,
            chainName: shortName || name,
          }
        })
      })
    : pickerRows.map(({ token, balance }, index) => {
        const rate = pickerRates[index]?.data
        const marketPrice = token.isCustom ? undefined : pickerMarketPrices?.[normalizeTokenSymbol(token.symbol)]
        const price = rate && rate > 0 ? rate : marketPrice ?? (token.symbol === 'USDC' && !token.isCustom ? 1 : undefined)
        return {
          symbol: token.symbol,
          name: token.name,
          icon: getSwapTokenIcon(token),
          balance,
          balanceDisplay: balance === undefined ? undefined : formatTokenAmountDisplay(balance, {
            decimals: token.decimals, unitPriceUsd: price, useGrouping: true,
          }),
          address: token.isNative ? undefined : token.address,
          isNative: token.isNative || (pickerChain === 'Arc' && token.symbol === 'USDC'),
          usdValue: getSwapBalanceUsd(balance, price),
          chainKey: pickerChain,
          chainName: MAINNET_NETWORKS[pickerChain]?.shortName || MAINNET_NETWORKS[pickerChain]?.name,
        }
      })

  const ctaState = useMemo(() => {
    if (isEstimatingMax) return { disabled: true, text: 'ESTIMATING NETWORK FEE…', loading: true }
    if (!connectedAddress) {
      return { disabled: true, text: 'CONNECT WALLET', loading: false }
    }
    if (isNonEvmWallet) {
      return { disabled: true, text: ucwActive ? 'CIRCLE WALLET UNAVAILABLE FOR ROUTE' : 'CONNECT EVM WALLET TO SWAP', loading: false }
    }
    if (pendingSwap) {
      return { disabled: true, text: 'AWAITING CONFIRMATION...', loading: true }
    }
    if (isSwitchingMainnetChain) {
      return {
        disabled: true,
        text: `SWITCHING TO ${(mainnetTargetChain?.name || selectedChain.replace(/_/g, ' ')).toUpperCase()}...`,
        loading: true,
      }
    }
    if (isWrongMainnetChain) {
      return {
        disabled: false,
        text: `SWITCH TO ${(mainnetTargetChain?.name || selectedChain.replace(/_/g, ' ')).toUpperCase()}`,
        loading: false,
        icon: <Globe className="w-4 h-4" />,
      }
    }
    if (!amountIn || amountInNum <= 0) {
      return { disabled: true, text: 'ENTER AN AMOUNT', loading: false }
    }
    if (isShortOnlyByGasBuffer) {
      return { disabled: true, text: `KEEP ${fromToken?.symbol || ''} FOR GAS`, loading: false }
    }
    if (isInsufficient) {
      return { disabled: true, text: `INSUFFICIENT ${fromToken?.symbol || ''} BALANCE`, loading: false }
    }
    if (!quote) {
      const available = Object.values(routeOffers).some((offer) => offer.status === 'ready')
      return { disabled: true, text: available ? 'SELECT A ROUTE' : isQuoting ? 'FETCHING QUOTES…' : 'NO QUOTES AVAILABLE', loading: !available && isQuoting }
    }
    if (isSwapping) {
      return { disabled: true, text: 'CONFIRM IN WALLET...', loading: true }
    }
    if (isQuoteExpired && !isQuoting) {
      return {
        disabled: false,
        text: 'REFRESH QUOTES',
        loading: false,
        icon: <RefreshCw className="w-4 h-4" />,
      }
    }
    return {
      disabled: false,
      text: 'SWAP',
      loading: false,
      icon: <ArrowRightLeft className="w-4 h-4" />,
    }
  }, [
    connectedAddress,
    isNonEvmWallet,
    ucwActive,
    routeOffers,
    amountIn,
    amountInNum,
    isInsufficient,
    isShortOnlyByGasBuffer,
    fromToken,
    toToken,
    isQuoting,
    isQuoteExpired,
    quote,
    isSwapping,
    isEstimatingMax,
    pendingSwap,
    isSwitchingMainnetChain,
    isWrongMainnetChain,
    mainnetTargetChain,
    selectedChain,
  ])

  if (!isOpen && !isInline) return null

  const activeNetName = getSwapNetworkName(selectedChain)
  const destinationNetName = getSwapNetworkName(destination)

  const headerActions = (
    <>
      {(quote || Object.keys(routeOffers).length > 0) && !successData && (

        <Tooltip surface="light" content="Refresh live quote" position="bottom" align='end'>
          <button
            type="button"
            onClick={triggerManualRefresh}
            disabled={isQuoting || isSwapping}
            title="Refresh live quote"
            aria-label="Refresh live quote"
            className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] transition-[background-color,border-color,color] duration-150 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed v2-focus-ring"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isQuoting ? 'animate-spin' : ''}`} />
          </button>
        </Tooltip>
      )}

      {!successData && (
        <>
          <Tooltip
            surface="light"
            content={
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <CandlestickChart
                  aria-hidden="true"
                  className="w-3.5 h-3.5 shrink-0 text-[var(--v2-accent)]"
                />
                <span>{showChart ? 'Hide price chart' : 'Show price chart'}</span>
              </span>
            }
            position="bottom"
            align="end"
          >
            <button
              type="button"
              onClick={() => setShowChart((prev) => !prev)}
              aria-label={showChart ? 'Hide price chart' : 'Show price chart'}
              aria-expanded={showChart}
              aria-pressed={showChart}
              className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-[background-color,border-color,color] duration-150 v2-focus-ring ${
                showChart
                  ? 'text-[var(--v2-accent)] bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/35'
                  : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)]'
              }`}
            >
              <CandlestickChart aria-hidden="true" className="w-4 h-4" />
            </button>
          </Tooltip>

          <Tooltip
            surface="light"
            content={
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <Settings
                  aria-hidden="true"
                  className="w-3.5 h-3.5 shrink-0 text-[var(--v2-accent)]"
                />
                <span>Slippage and speed settings</span>
              </span>
            }
            position="bottom"
            align="end"
          >
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              disabled={isSwapping}
              aria-label="Swap Settings"
              aria-haspopup="dialog"
              aria-expanded={showSettings}
              aria-pressed={showSettings}
              className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-[background-color,border-color,color] duration-150 v2-focus-ring ${
                showSettings
                  ? 'text-[var(--v2-accent)] bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/35'
                  : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)]'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>
          </Tooltip>
        </>
      )}

      {!isInline && (
        <button
          type="button"
          aria-label="Close swap modal"
          onClick={onClose}
          className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] transition-colors cursor-pointer v2-focus-ring"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </>
  )

  const warningBannerClass = 'bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/25 text-[var(--v2-testnet)]'
  const warningIconClass = 'text-[var(--v2-testnet)]'

  const card = (
    <FintechCard
      surface="light"
      title="Swap"
      icon={<ArrowRightLeft className="w-4 h-4" />}
      isInline={isInline}
      maxWidth={isInline ? 560 : 520}
      minHeight={isInline ? 'auto' : undefined}
      headerActions={headerActions}
      className="h-full"
    >
      {successData ? (
        <SwapSuccessReceipt
          surface={surface}
          networkMode="mainnet"
          amountIn={successData.amountIn}
          amountOut={successData.amountOut}
          estimatedOutput={successData.estimatedOutput}
          tokenIn={successData.tokenIn}
          tokenOut={successData.tokenOut}
          tokenInIcon={chainTokens.find((item) => item.symbol === successData.tokenIn)?.isCustom ? undefined : getTokenIcon(successData.tokenIn)}
          tokenOutIcon={destinationTokens.find((item) => item.symbol === successData.tokenOut)?.isCustom ? undefined : getTokenIcon(successData.tokenOut)}
          fromChain={successData.source || selectedChain}
          toChain={successData.destination || destination}
          txHash={successData.txHash}
          destTxHash={successData.destTxHash}
          isCrossChain={Boolean(successData.destTxHash)}
          explorerUrl={successData.sourceExplorerUrl || getExplorerTxUrl(successData.source || selectedChain, successData.txHash, 'mainnet')}
          sourceExplorerUrl={successData.sourceExplorerUrl || getExplorerTxUrl(successData.source || selectedChain, successData.txHash, 'mainnet')}
          destExplorerUrl={successData.destExplorerUrl}
          isInline={isInline}
          recipient={successData.recipient || connectedAddress}
          connectedAddress={connectedAddress}
          rate={successData.rate}
          slippage={`${(slippageBps / 100).toFixed(2)}%`}
          networkFee={successData.networkFee}
          approvalFee={successData.approvalFee}
          swapProvider={successData.toolName}
          onSwapAgain={() => {
            setSuccessData(null)
            setAmountIn('')
            setQuote(null)
            setTxError(null)
          }}
          onClose={onClose}
        />
      ) : (
        <form onSubmit={handleExecuteSwap} className="flex flex-col gap-4">
          {isNonEvmWallet && (
            <div role="status" className={`flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border text-xs ${warningBannerClass}`}>
              <AlertCircle className={`w-4 h-4 shrink-0 mt-0.5 ${warningIconClass}`} />
              <span>
                {ucwActive ? 'Choose source and destination networks with active Circle wallets.' : 'Connect an EVM browser wallet such as MetaMask, Rabby, or Coinbase Wallet.'}
              </span>
            </div>
          )}

          {txError && <SwapErrorAlert surface={surface} error={txError} isCanceledError={txError === USER_CANCELED_MESSAGE} />}

          {isShortOnlyByGasBuffer && funding && (
            <div role="status" className={`flex items-start justify-between gap-2.5 px-3.5 py-2.5 rounded-xl border text-xs ${warningBannerClass}`}>
              <div className="flex items-start gap-2">
                <AlertCircle className={`w-4 h-4 shrink-0 mt-0.5 ${warningIconClass}`} />
                <span className="v2-tabular">
                  Keep {formatDynamicAmount(formatUnits(funding.reserve, funding.nativeDecimals))} {funding.nativeSymbol} for network gas.
                </span>
              </div>
              {maxSpendableUnits > 0n && (
                <button
                  type="button"
                  onClick={() => handleQuickPercentage(100)}
                  className="shrink-0 text-xs font-semibold text-[var(--v2-testnet)] hover:text-[var(--v2-ink)] underline underline-offset-2 cursor-pointer v2-focus-ring rounded-sm"
                >
                  Use Max
                </button>
              )}
            </div>
          )}

          {(fromToken?.isCustom || toToken?.isCustom) && (
            <div role="status" className={`flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border text-xs ${warningBannerClass}`}>
              <AlertCircle className={`w-4 h-4 shrink-0 mt-0.5 ${warningIconClass}`} />
              <span>
                Custom ERC-20 token selected. Always verify the token contract address before signing a swap.
              </span>
            </div>
          )}

          <div className="relative flex flex-col gap-2.5">
            {fromToken && (
              <AssetInputPanel
                surface={surface}
                label="You pay"
                amount={amountIn}
                amountDisplay={formatTokenAmountDisplay(amountIn, {
                  decimals: fromToken.decimals, unitPriceUsd: inputUnitPrice,
                })}
                onAmountChange={(val) => {
                  setMaxReserveNotice(null)
                  setAmountIn(val)
                  setTxError(null)
                }}
                tokenSymbol={fromToken.symbol}
                tokenIcon={getSwapTokenIcon(fromToken)}
                chainKey={selectedChain}
                chainName={activeNetName}
                chainNameOptions={SWAP_NETWORK_NAMES}
                tokenButtonAriaLabel={`Select pay token and network. Current: ${fromToken.symbol} on ${activeNetName}`}
                onSelectToken={() => {
                  setPickerDraftChain(selectedChain)
                  setShowTokenInModal(true)
                }}
                balance={connectedAddress ? tokenInBalance : undefined}
                balanceDisplay={connectedAddress ? formatTokenAmountDisplay(tokenInBalance, {
                  decimals: fromToken.decimals, unitPriceUsd: inputUnitPrice, useGrouping: true,
                }) : undefined}
                onMaxClick={() => handleQuickPercentage(100)}
                maxDecimals={fromToken.decimals >= 18 ? 18 : fromToken.decimals}
                quickPercentages={connectedAddress ? [25, 50, 75, 100] : undefined}
                onSelectPercentage={handleQuickPercentage}
                fiatEstimate={inputUnitPrice && amountInNum > 0 ? `~$${(amountInNum * inputUnitPrice).toFixed(2)}` : undefined}
                disabled={isSwapping}
                error={isInsufficient}
                gasReserveNotice={amountIn ? maxReserveNotice : null}
              />
            )}

            <DirectionSwitchButton
              surface={surface}
              onClick={handleSwitchDirection}
              disabled={isSwapping}
            />

            {toToken && (
              <AssetInputPanel
                surface={surface}
                label="You receive"
                amount={quote?.toAmountFormatted ?? ''}
                amountDisplay={formatTokenAmountDisplay(quote?.toAmountFormatted ?? '', {
                  decimals: quote?.toToken.decimals ?? toToken.decimals, unitPriceUsd: outputUnitPrice,
                })}
                readOnly
                placeholder={toToken.decimals >= 18 ? '0.0000' : '0.00'}
                tokenSymbol={toToken.symbol}
                tokenIcon={getSwapTokenIcon(toToken)}
                chainKey={destination}
                chainName={destinationNetName}
                chainNameOptions={SWAP_NETWORK_NAMES}
                tokenButtonAriaLabel={`Select receive token and network. Current: ${toToken.symbol} on ${destinationNetName}`}
                onSelectToken={() => {
                  setPickerDraftChain(destination)
                  setShowTokenOutModal(true)
                }}
                balance={connectedAddress ? tokenOutBalance : undefined}
                balanceDisplay={connectedAddress && tokenOutBalance !== undefined ? formatTokenAmountDisplay(tokenOutBalance, {
                  decimals: toToken.decimals, unitPriceUsd: outputUnitPrice, useGrouping: true,
                }) : undefined}
                isLoading={isQuoting && !quote}
                fiatEstimate={outputUnitPrice && quote ? `~$${(Number(quote.toAmountFormatted) * outputUnitPrice).toFixed(2)}` : undefined}
                disabled={isSwapping}
              />
            )}
          </div>

          {!sameChain && (
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[var(--v2-surface-subtle)]/75 border border-[var(--v2-border)] text-xs text-[var(--v2-ink-muted)]">
              <span className="shrink-0 font-medium">
                Recipient
              </span>
              <span
                className="font-mono truncate text-[var(--v2-ink)] v2-tabular"
                title={recipient || undefined}
              >
                {recipient ? `${recipient.slice(0, 6)}...${recipient.slice(-4)}` : 'Connect a destination wallet'}
              </span>
            </div>
          )}

          <div className="pt-1">
            <FintechActionButton
              surface={surface}
              disabled={ctaState.disabled}
              loading={ctaState.loading}
              loadingText={ctaState.text}
              icon={ctaState.icon}
            >
              {ctaState.text}
            </FintechActionButton>
          </div>
        </form>
      )}

      <TokenSelectorModal
        surface={surface}
        isOpen={showTokenInModal}
        onClose={() => {
          setShowTokenInModal(false)
          setPickerDraftChain(null)
        }}
        tokens={pickerItems}
        sortByUsdValue
        selectedToken={pickerChain === selectedChain ? tokenInSymbol : ''}
        chainKey={pickerChain}
        chains={sourceNetworks}
        selectedChain={pickerChain}
        onSelectChain={(chainKey) => setPickerDraftChain(chainKey === ALL_CHAINS_KEY ? ALL_CHAINS_KEY : resolveMainnetSwapChain(chainKey))}
        connectedAddress={pickerWallet}
        onSelectCustomToken={isPickerAllChains || pickerChain === 'Arc' ? undefined : (info) => handleImportCustomToken('in', info, pickerChain)}
        onSelectToken={(sym, pickedChain) => {
          const nextSource = resolveMainnetSwapChain(pickedChain ?? (isPickerAllChains ? selectedChain : pickerChain))
          const nextTarget = targetChain && isMainnetSwapDestinationAllowed(nextSource, targetChain, {
            ucwActive,
            circleEnabled: circleMainnetSwapEnabled,
            crossComparisonEnabled,
          }) ? (targetChain === nextSource ? null : targetChain) : null
          const nextSameChain = (nextTarget || nextSource) === nextSource
          setSelectedChain(nextSource)
          setTargetChain(nextTarget)
          setTokenInSymbol(sym)
          if (nextSameChain && sym === tokenOutSymbol) {
            const candidateTokens = getMainnetSwapTokensForChain(nextSource)
            const other = candidateTokens.find((t) => t.symbol !== sym)
            if (other) setTokenOutSymbol(other.symbol)
          }
          setQuote(null)
          setPickerDraftChain(null)
        }}
        title="Select Token"
      />

      <TokenSelectorModal
        surface={surface}
        isOpen={showTokenOutModal}
        onClose={() => {
          setShowTokenOutModal(false)
          setPickerDraftChain(null)
        }}
        tokens={pickerItems}
        sortByUsdValue
        selectedToken={pickerChain === destination ? tokenOutSymbol : ''}
        chainKey={pickerChain}
        chains={destinationNetworks}
        selectedChain={pickerChain}
        sameChainKey={selectedChain}
        onSelectChain={(chainKey) => setPickerDraftChain(chainKey === ALL_CHAINS_KEY ? ALL_CHAINS_KEY : resolveMainnetSwapChain(chainKey))}
        connectedAddress={pickerWallet}
        onSelectCustomToken={isPickerAllChains || pickerChain === 'Arc' ? undefined : (info) => handleImportCustomToken('out', info, pickerChain)}
        onSelectToken={(sym, pickedChain) => {
          const nextDest = resolveMainnetSwapChain(pickedChain ?? (isPickerAllChains ? destination : pickerChain))
          const nextTarget = nextDest === selectedChain ? null : nextDest
          const nextSameChain = nextDest === selectedChain
          setTargetChain(nextTarget)
          setTokenOutSymbol(sym)
          if (nextSameChain && sym === tokenInSymbol) {
            const candidateTokens = getMainnetSwapTokensForChain(nextDest)
            const other = candidateTokens.find((t) => t.symbol !== sym)
            if (other) setTokenInSymbol(other.symbol)
          }
          setQuote(null)
          setPickerDraftChain(null)
        }}
        title="Select Token"
      />
    </FintechCard>
  )

  const showRoutes = Number.isFinite(amountInNum) && amountInNum > 0 && !successData
  const showChartOpen = showChart && !successData
  const layout = (
    <div
      className={`mx-auto flex w-full flex-row flex-wrap items-stretch justify-center gap-4 ${
        showChartOpen ? (showRoutes ? 'max-w-[1600px]' : 'max-w-6xl') : 'max-w-5xl'
      }`}
    >
      {showChartOpen && (
        <div
          className={`relative z-0 flex min-w-0 w-full ${
            showRoutes
              ? 'max-w-[460px] grow basis-[340px]'
              : 'max-w-[560px] grow basis-[400px]'
          }`}
        >
          <SwapPriceChartCard
            surface={surface}
            tokenIn={fromToken?.symbol || tokenInSymbol}
            tokenOut={toToken?.symbol || tokenOutSymbol}
            isInline={isInline}
            className="h-full swap-chart-emerge"
          />
        </div>
      )}
      <div
        className={`relative z-10 ${
          showChartOpen
            ? showRoutes
              ? 'flex min-w-0 w-full max-w-[560px] grow basis-[480px]'
              : 'flex min-w-0 w-full max-w-[560px] grow basis-[440px]'
            : showRoutes
              ? 'flex min-w-0 max-w-[560px] grow basis-[480px]'
              : 'flex w-full max-w-[560px] justify-center'
        }`}
      >
        {card}
      </div>
      {showRoutes && (
        <SwapRouteComparison
          surface={surface}
          isInline={isInline}
          offers={visibleOffers}
          selected={selectedSource}
          inputUsd={inputUnitPrice}
          outputUsd={outputUnitPrice}
          nativeGasUsd={nativeGasUsd}
          selectedFunding={funding}
          isLoadingFunding={isFundingLoading}
          quoteSecondsLeft={quoteSecondsLeft}
          isExpired={isQuoteExpired}
          isRefreshing={isQuoting && readyQuotes.length > 0}
          onRefresh={triggerManualRefresh}
          disabled={isSwapping || isEstimatingMax || Boolean(pendingSwap)}
          onSelect={(offer) => {
            idleAutoRefreshCountRef.current = 0
            setQuote(offer)
            setTxError(null)
          }}
        />
      )}
      <SwapSettingsModal
        surface={surface}
        isOpen={isOpen && showSettings}
        onClose={() => setShowSettings(false)}
        slippageTolerance={slippageBps / 10_000}
        selectedSlippageType={selectedSlippageType}
        customSlippage={customSlippage}
        isHighSlippageWarning={isHighSlippageWarning}
        onSelectPreset={handleSelectSlippagePreset}
        onToggleCustom={handleToggleCustomSlippage}
        onChangeCustom={handleCustomSlippageChange}
        customSlippageBounds={{ min: MAINNET_MIN_SLIPPAGE_BPS / 100, max: MAINNET_MAX_SLIPPAGE_BPS / 100, step: 0.05 }}
        speedTier={canConfigureSpeed ? speedTier : undefined}
        onSelectTier={canConfigureSpeed ? (tier) => updateWalletSettings({ mainnetSwapSpeedTier: tier }) : undefined}
        mainnetPriority={canConfigureSpeed ? (ucwActive ? 'circle' : 'evm') : undefined}
        sourceNetwork={canConfigureSpeed ? { key: selectedChain, name: sourceNetwork.name } : undefined}
        mainnetFeePreview={canConfigureSpeed ? (priorityPreview.isError ? 'unavailable' : priorityPreview.data) : undefined}
        evmGasLimit={
          canConfigureSpeed && !ucwActive && quote && !('request' in quote)
            ? parseOptionalGasLimit(
                'external' in quote ? quote.external.transaction?.gasLimit : quote.transactionRequest?.gasLimit
              )
            : undefined
        }
        gasNotice={canConfigureSpeed ? undefined : {
          badge: 'EVM REQUIRED',
          title: 'EVM Wallet Required',
          description: 'Connect an EVM browser wallet to configure gas priority and execute swaps.',
        }}
        onSave={() => setShowSettings(false)}
        disabled={isSwapping}
      />
    </div>
  )

  if (isInline) return <div className="w-full px-2 sm:px-4">{layout}</div>

  return (
    <div
      data-arcis-surface="light"
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 backdrop-blur-md overflow-y-auto overscroll-contain"
      style={{ backgroundColor: 'var(--v2-scrim)' }}
    >
      <div className="my-auto w-full py-4">{layout}</div>
    </div>
  )
}

export default MainnetSwapView
