import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useClearOnWalletDisconnect } from '../hooks/useClearOnWalletDisconnect'
import { useBodyScrollLock } from '../hooks/useBodyScrollLock'
import { useMultiChainWallet } from '../hooks/useMultiChainWallet'
import { useWalletSettings } from '../hooks/useWalletSettings'
import {
  X,
  ArrowRightLeft,
  CandlestickChart,
  Globe,
  Settings,
  ChevronDown,
} from 'lucide-react'
import { useChainMismatchGuard } from '../hooks/useChainMismatchGuard'
import { PinnedNetworkIcon } from './common/PinnedIcons'
import { ChainIcon } from './common/ChainIcon'
import UsdcIcon from '../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../assets/Token-Icon/EURC Token.svg'
import CirBtcIcon from '../assets/Token-Icon/cirBTC Token.svg'
import { normalizeAppError } from '../utils/errorNormalizer'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { formatUnits, parseUnits } from 'viem'
import { redisCache } from '../services/redisCacheService'
import { useWalletTestnetBalances } from '../hooks/useWalletTestnetBalances'
import { createViemAdapter } from '../services/sendService'
import {
  getSwapEstimate,
  executeSwap,
  estimateArcTestnetSwapFunding,
  getSupportedSwapChains,
  resolveSupportedSwapChain,
  resolveArcNativeRoute,
} from '../services/swapService'
import {
  getChainSupportedTokens,
  resolveSupportedToken,
} from '../config/networks/walletNetworkResolver'
import { addTransaction } from '../utils/history'
import { getArcPublicClient, getResilientPublicClient, resilientReadContract } from '../services/rpc'
import {
  floorToPlaces,
  computeQuickAmount,
  getSwapBalanceUsd,
} from '../utils/swapAmountUtils'
import { PrivacyLockButton } from './privacy/PrivacyLockButton'
import { SWAP_BROADCAST_STATES, useBroadcast } from './BroadcastNotification'
import { ARC_GAS_LIMITS, estimateArcPriorityTiers, type SpeedTier } from '../config/feeTiers'
import {
  getSwapFeeRecipient,
  SWAP_CUSTOM_FEE_CONFIG,
} from '../config/treasuryConfig'
import { WethIcon } from '../config/tokenIcons'
import {
  poolSlippageBps,
  POOL_MAX_SLIPPAGE_BPS,
  ERC20_ABI,
} from '../config/poolsConfig'
import { getChainIconId } from '../config/swapConfig'
import { getExplorerTxUrl } from '../config/sendConfig'
import { formatDynamicAmount } from '../utils/formatNumber'
import { formatTokenAmountDisplay } from '../utils/tokenAmountDisplay'
import { formatFeeDecimals } from '../utils/tokenUtils'
import type { SwapExecuteParams, SwapQuoteResult } from '../types/swap'
import {
  FintechCard,
  AssetInputPanel,
  DirectionSwitchButton,
  TokenSelectorModal,
  ChainSelectorModal,
  TransactionBreakdown,
  FintechActionButton,
  SwapSuccessReceipt,
  RecipientAddressField,
  SwapPriceChartCard,
  type TokenItem,
  type BreakdownItem,
} from './fintech'
import { useLiveTokenPrices, formatFiatEstimate } from '../hooks/useLiveTokenPrices'
import { Tooltip } from './common/Tooltip'
import { saveRecipient } from '../utils/recentRecipients'
import { logger } from '../utils/logger'
import type { SlippagePreset } from '../types/walletSettings'
import { SwapSettingsModal, SwapAlerts, MainnetSwapView, type PendingSwapState } from './swap'
import { buildSwapBreakdown, fetchSwapActuals } from '../services/swap'
import { useNetworkMode } from '../context/NetworkModeContext'
import { assertSwapFunding, evaluateSwapBalance, resolveSwapMaxAmount, SWAP_GAS_UNAVAILABLE, swapSpendableUnits, type SwapFunding } from '../services/swap/swapFunding'
import { formatGasReserveNotice } from '../services/gasReserve'

/** Scoped logger: skipped best-effort work must be traceable without raw console noise. */
const log = logger.createScope('SwapModal')

const TOKEN_ICONS: Record<string, string> = {
  USDC: UsdcIcon,
  EURC: EurcIcon,
  cirBTC: CirBtcIcon,
  BTC: CirBtcIcon,
  WETH: WethIcon,
  ETH: WethIcon,
}

function normalizeArcSwapSymbol(sym?: string): string | null {
  if (!sym) return null
  const upper = sym.trim().toUpperCase()
  if (upper === 'USDC') return 'USDC'
  if (upper === 'EURC') return 'EURC'
  if (upper === 'WETH' || upper === 'ETH') return 'WETH'
  if (upper === 'CIRBTC' || upper === 'BTC') return 'cirBTC'
  return null
}

interface SwapModalProps {
  isOpen: boolean
  isInline?: boolean
  onClose: () => void
  connectedAddress: string
  provider: any
  currentChainId: number
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  ucwUserToken?: string | null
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
  executeUcwContract?: SwapExecuteParams['executeUcwContract']
  onSuccess: (amountIn: string, amountOut: string, tokenIn: string, tokenOut: string, txHash: string) => void
  surface?: 'light' | 'dark'
}

export default function SwapModal(props: SwapModalProps) {
  const { isMainnet } = useNetworkMode()
  if (isMainnet) {
    return (
      <MainnetSwapView
        isOpen={props.isOpen}
        isInline={props.isInline}
        onClose={props.onClose}
        connectedAddress={props.connectedAddress}
        provider={props.provider}
        authSource={props.authSource}
        ucwUserToken={props.ucwUserToken}
        executeUcwContract={props.executeUcwContract}
        pollUcwChallengeTx={props.pollUcwChallengeTx}
        initialChainKey={props.initialChainKey}
        initialChainNonce={props.initialChainNonce}
        initialSwapPrefill={props.initialSwapPrefill}
        onSuccess={props.onSuccess}
        surface={props.surface}
      />
    )
  }
  return <TestnetSwapModal {...props} />
}

function TestnetSwapModal({
  isOpen,
  isInline = false,
  onClose,
  connectedAddress,
  provider,
  authSource,
  initialChainKey,
  initialChainNonce,
  initialSwapPrefill,
  executeUcwContract,
  onSuccess,
  surface = 'light',
}: SwapModalProps) {
  const { addBroadcast, updateBroadcast } = useBroadcast()
  const { solana, injective } = useMultiChainWallet()
  const queryClient = useQueryClient()
  const [isPrivateSwap, setIsPrivateSwap] = useState(false)

  // Dynamic Chain Selector (testnet-only: defaults and snaps unsupported chains to Arc_Testnet)
  const [selectedChain, setSelectedChain] = useState(() => resolveSupportedSwapChain(initialChainKey, true))
  const [showChainModal, setShowChainModal] = useState(false)

  // Sync selectedChain when initialChainKey updates (e.g. from Portfolio quick action)
  useEffect(() => {
    if (initialChainKey) {
      const resolved = resolveSupportedSwapChain(initialChainKey, true)
      setSelectedChain(authSource === 'ucw' ? 'Arc_Testnet' : resolved)
    }
  }, [initialChainKey, initialChainNonce, authSource])

  // Enforce Arc Testnet when UCW wallet is connected or if an unsupported chain was set
  useEffect(() => {
    const resolved = resolveSupportedSwapChain(selectedChain, true)
    if (authSource === 'ucw' && selectedChain !== 'Arc_Testnet') {
      setSelectedChain('Arc_Testnet')
    } else if (resolved !== selectedChain) {
      setSelectedChain(resolved)
    }
  }, [authSource, selectedChain])

  // Token Selector Modals
  const [showTokenInModal, setShowTokenInModal] = useState(false)
  const [showTokenOutModal, setShowTokenOutModal] = useState(false)

  // Live Token Prices
  const { data: tokenPrices } = useLiveTokenPrices()

  // Routing State
  const fromChain = selectedChain
  const isArcNativeSwap = fromChain === 'Arc_Testnet'

  const {
    targetChain: swapTargetChain,
    isWrongChain: isWrongSwapChain,
    isSwitching: isSwitchingSwapChain,
    triggerSwitch: triggerSwapSwitch,
  } = useChainMismatchGuard({
    targetChain: fromChain,
    enabled: authSource === 'evm',
  })

  const [tokenIn, setTokenIn] = useState(() => normalizeArcSwapSymbol(initialSwapPrefill?.fromToken) || 'USDC')
  const [tokenOut, setTokenOut] = useState(() => {
    const inSym = normalizeArcSwapSymbol(initialSwapPrefill?.fromToken) || 'USDC'
    const outSym = normalizeArcSwapSymbol(initialSwapPrefill?.toToken)
    if (outSym && outSym !== inSym) return outSym
    return inSym === 'EURC' ? 'USDC' : 'EURC'
  })
  const [amountIn, setAmountIn] = useState(() => initialSwapPrefill?.amount ?? '')
  const [allowanceStrategy] = useState<'permit' | 'approve'>('permit')

  // Wallet-scoped transaction settings (isolated per connected wallet)
  const { settings: walletSettings, updateSettings: updateWalletSettings } = useWalletSettings(connectedAddress)

  // Settings & Slippage
  const [showSettings, setShowSettings] = useState(false)
  const [showChart, setShowChart] = useState(false)
  const [selectedSlippageType, setSelectedSlippageType] = useState<SlippagePreset>(
    walletSettings.swapSlippageType
  )

  useBodyScrollLock(showSettings || (!isInline && isOpen))
  const lastPresetSlippageRef = useRef<'0.1' | '0.5' | '1.0' | '2.0'>(
    walletSettings.swapSlippageType === 'custom' ? '0.5' : walletSettings.swapSlippageType
  )
  const [customSlippage, setCustomSlippage] = useState(walletSettings.swapCustomSlippage || '')

  // Speed & Network Execution Priority
  const [speedTier, setSpeedTier] = useState<SpeedTier>(walletSettings.swapSpeedTier)

  // Sync state whenever wallet settings change (e.g. user connects another wallet)
  useEffect(() => {
    setSelectedSlippageType(walletSettings.swapSlippageType)
    if (walletSettings.swapSlippageType !== 'custom') {
      lastPresetSlippageRef.current = walletSettings.swapSlippageType
    }
    setCustomSlippage(walletSettings.swapCustomSlippage || '')
    setSpeedTier(walletSettings.swapSpeedTier)
  }, [walletSettings.swapSlippageType, walletSettings.swapCustomSlippage, walletSettings.swapSpeedTier])

  const handleSpeedTierChange = useCallback(
    (tier: SpeedTier) => {
      setSpeedTier(tier)
      updateWalletSettings({ swapSpeedTier: tier })
    },
    [updateWalletSettings]
  )

  const handleSlippagePreset = (type: '0.1' | '0.5' | '1.0' | '2.0') => {
    lastPresetSlippageRef.current = type
    setSelectedSlippageType(type)
    setCustomSlippage('')
    updateWalletSettings({ swapSlippageType: type, swapCustomSlippage: '' })
  }

  const handleToggleCustomSlippage = () => {
    if (selectedSlippageType === 'custom') {
      setSelectedSlippageType(lastPresetSlippageRef.current)
      setCustomSlippage('')
      updateWalletSettings({ swapSlippageType: lastPresetSlippageRef.current, swapCustomSlippage: '' })
    } else {
      setSelectedSlippageType('custom')
      updateWalletSettings({ swapSlippageType: 'custom' })
    }
  }

  const handleCustomSlippageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setCustomSlippage(e.target.value)
    updateWalletSettings({ swapCustomSlippage: e.target.value, swapSlippageType: 'custom' })
  }

  // Recipient Address (Matching BridgeModal exactly)
  const [recipient, setRecipient] = useState('')

  // Swap Execution States
  const [isSwapping, setIsSwapping] = useState(false)
  const [successData, setSuccessData] = useState<any>(null)
  const [error, setError] = useState<string | null>(null)
  const [isCanceledError, setIsCanceledError] = useState(false)
  const [pendingSwap, setPendingSwap] = useState<PendingSwapState | null>(null)
  const pendingConfirmRef = useRef(false)
  const pendingPollCancelRef = useRef(false)
  const quoteSeqRef = useRef(0)

  // Quote & Estimate States
  const [estimatedOutput, setEstimatedOutput] = useState<string>('')
  const [stopLimit, setStopLimit] = useState<string>('')
  const [rate, setRate] = useState<string>('')
  const [quoteFees, setQuoteFees] = useState<SwapQuoteResult['fees']>([])
  const [isEstimating, setIsEstimating] = useState(false)
  const [estimateError, setEstimateError] = useState<string | null>(null)

  // Systematic input and state clearing on wallet disconnect
  const resetFormInputs = useCallback(() => {
    setAmountIn('')
    setRecipient('')
    setStopLimit('')
    setEstimatedOutput('')
    setRate('')
    setQuoteFees([])
    setError(null)
    setIsCanceledError(false)
    setEstimateError(null)
    setSuccessData(null)
    setIsSwapping(false)
    setPendingSwap(null)
    pendingPollCancelRef.current = true
  }, [])

  useClearOnWalletDisconnect(resetFormInputs)

  useEffect(() => {
    if (!connectedAddress) {
      resetFormInputs()
    }
  }, [connectedAddress, resetFormInputs])

  // Slippage tolerance calculation
  const slippageTolerance = useMemo(() => {
    const percent =
      selectedSlippageType === 'custom' ? parseFloat(customSlippage) : parseFloat(selectedSlippageType)
    return poolSlippageBps(percent) / 10000
  }, [selectedSlippageType, customSlippage])

  const isHighSlippageWarning =
    selectedSlippageType === 'custom' && parseFloat(customSlippage) > (POOL_MAX_SLIPPAGE_BPS / 100) * 0.75

  // Treasury Platform Fee from SWAP_CUSTOM_FEE_CONFIG
  const platformFeeEnabled = SWAP_CUSTOM_FEE_CONFIG.enabled
  const platformFeeBps = platformFeeEnabled ? SWAP_CUSTOM_FEE_CONFIG.percentageBps : 0
  const platformFeePercent = platformFeeBps > 0 ? `${(platformFeeBps / 100).toFixed(2)}%` : 'Free'

  const rawPlatformFeeNum = useMemo(() => {
    const amt = parseFloat(amountIn)
    if (isNaN(amt) || amt <= 0 || !platformFeeBps || platformFeeBps <= 0) return null
    return (amt * platformFeeBps) / 10000
  }, [amountIn, platformFeeBps])

  const platformFeeAmount = useMemo(() => {
    if (rawPlatformFeeNum === null || rawPlatformFeeNum <= 0) return null
    if (rawPlatformFeeNum < 0.01) {
      if (tokenIn === 'cirBTC' || tokenIn === 'WETH') {
        return parseFloat(rawPlatformFeeNum.toFixed(6)).toString()
      }
      return '< 0.01'
    }
    return formatFeeDecimals(rawPlatformFeeNum, 2)
  }, [rawPlatformFeeNum, tokenIn])

  // Address Validation
  const isValidEvmAddress = (addr: string): boolean => /^0x[a-fA-F0-9]{40}$/.test(addr)
  const isValidSolanaAddress = (addr: string): boolean =>
    !addr.startsWith('0x') && addr.length >= 32 && addr.length <= 44
  const isValidInjectiveAddress = (addr: string): boolean =>
    addr.startsWith('inj1') && addr.length >= 38

  const isDestSolana = selectedChain.toLowerCase().includes('solana')
  const isDestInjective = selectedChain.toLowerCase().includes('injective')

  const recipientIsValid = useMemo(() => {
    if (!recipient) return false
    if (isDestSolana) return isValidSolanaAddress(recipient)
    if (isDestInjective) return isValidInjectiveAddress(recipient)
    return isValidEvmAddress(recipient)
  }, [recipient, isDestSolana, isDestInjective])

  // Testnet-only swap chains (excludes all mainnet chains; only Arc Testnet is supported on testnet)
  const supportedChains = useMemo(() => getSupportedSwapChains(true), [])

  // Prioritize Arc Testnet; never include mainnet networks in the Swap selector
  const availableSwapChains = useMemo(() => {
    const arcChain = supportedChains.find((c) => c.chain === 'Arc_Testnet') || {
      chain: 'Arc_Testnet',
      name: 'Arc',
    }
    const otherTestnetChains = supportedChains.filter((c) => c.chain !== 'Arc_Testnet')

    if (authSource === 'ucw') {
      const formattedArc = [{ ...arcChain, disabled: false }]
      const formattedOthers = otherTestnetChains.map((c) => ({
        ...c,
        disabled: true,
        disabledReason: 'EVM Req.',
      }))
      return [...formattedArc, ...formattedOthers]
    }

    return [arcChain, ...otherTestnetChains]
  }, [supportedChains, authSource])

  // Reset modal state on open
  useEffect(() => {
    if (isOpen) {
      refetchWalletBalances()
      const prefillIn = normalizeArcSwapSymbol(initialSwapPrefill?.fromToken)
      const prefillOut = normalizeArcSwapSymbol(initialSwapPrefill?.toToken)
      if (prefillIn) setTokenIn(prefillIn)
      if (prefillOut && prefillOut !== (prefillIn || tokenIn)) setTokenOut(prefillOut)
      setAmountIn(initialSwapPrefill?.amount ?? '')
      setEstimatedOutput('')
      setStopLimit('')
      setRate('')
      setQuoteFees([])
      setSuccessData(null)
      setError(null)
      setIsCanceledError(false)
      setEstimateError(null)
      setIsSwapping(false)
      setPendingSwap(null)
      pendingPollCancelRef.current = true
      setShowSettings(false)
      setShowChart(false)
      // Note: speedTier, selectedSlippageType, and customSlippage are persisted in
      // walletSettings (localStorage) and must not be reset on modal open/mount.
      setRecipient('')
      setSelectedChain('Arc_Testnet')
      setShowChainModal(false)
    }
  }, [isOpen])

  // Apply fresh swap prefills (e.g. from AI Services "Customize in Swap") even if SwapModal stays mounted
  useEffect(() => {
    if (!initialSwapPrefill) return
    const prefillIn = normalizeArcSwapSymbol(initialSwapPrefill.fromToken)
    const prefillOut = normalizeArcSwapSymbol(initialSwapPrefill.toToken)
    setSelectedChain('Arc_Testnet')
    if (prefillIn) {
      setTokenIn(prefillIn)
      if (prefillOut && prefillOut !== prefillIn) {
        setTokenOut(prefillOut)
      } else if (prefillIn === tokenOut) {
        setTokenOut(prefillIn === 'USDC' ? 'EURC' : 'USDC')
      }
    } else if (prefillOut) {
      setTokenOut(prefillOut)
    }
    if (initialSwapPrefill.amount !== undefined) {
      setAmountIn(initialSwapPrefill.amount)
    }
  }, [initialSwapPrefill?.nonce])

  // Close Settings modal on ESC key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && showSettings) {
        setShowSettings(false)
      }
    }
    if (showSettings) {
      window.addEventListener('keydown', handleKeyDown)
    }
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [showSettings])

  // Load wallet balances
  const { walletBalances, refetch: refetchWalletBalances } = useWalletTestnetBalances(connectedAddress)
  const usdcWalletBalance = walletBalances[fromChain]?.usdc || '0.00'
  const eurcWalletBalance = walletBalances[fromChain]?.eurc || '0.00'
  const cirbtcWalletBalance = walletBalances[fromChain]?.cirbtc || '0.00000'
  const wethWalletBalance = walletBalances[fromChain]?.weth || '0.0000'
  const exactTokenBalances = connectedAddress ? walletBalances[fromChain]?.exactTokenBalances : undefined

  // Dynamic balance for selected tokenIn
  const tokenInBalance = useMemo(() => {
    if (!connectedAddress) return tokenIn === 'cirBTC' ? '0.00000' : tokenIn === 'WETH' ? '0.0000' : '0.00'
    if (tokenIn === 'USDC') return usdcWalletBalance
    if (tokenIn === 'EURC') return eurcWalletBalance
    if (tokenIn === 'cirBTC') return cirbtcWalletBalance
    if (tokenIn === 'WETH') return wethWalletBalance
    return '0.00'
  }, [connectedAddress, tokenIn, usdcWalletBalance, eurcWalletBalance, cirbtcWalletBalance, wethWalletBalance])

  const tokenOutBalance = useMemo(() => {
    if (!connectedAddress) return tokenOut === 'cirBTC' ? '0.00000' : tokenOut === 'WETH' ? '0.0000' : '0.00'
    if (tokenOut === 'USDC') return usdcWalletBalance
    if (tokenOut === 'EURC') return eurcWalletBalance
    if (tokenOut === 'cirBTC') return cirbtcWalletBalance
    if (tokenOut === 'WETH') return wethWalletBalance
    return '0.00'
  }, [connectedAddress, tokenOut, usdcWalletBalance, eurcWalletBalance, cirbtcWalletBalance, wethWalletBalance])

  const tokenInPlaces = tokenIn === 'cirBTC' ? 5 : tokenIn === 'WETH' ? 4 : 2
  const arcRoute = resolveArcNativeRoute(tokenIn, tokenOut)
  const tokenInDecimals = arcRoute?.decIn ?? tokenInPlaces
  const reservesGasBuffer = fromChain === 'Arc_Testnet' && tokenIn === 'USDC' && authSource !== 'passkey'
  const checksNetworkFee = fromChain === 'Arc_Testnet' && authSource !== 'passkey' && Boolean(connectedAddress)
  const fundingParams = {
    tokenIn, tokenOut, senderAddress: connectedAddress, speedTier,
    customFee: platformFeeEnabled ? { percentageBps: platformFeeBps, recipientAddress: getSwapFeeRecipient(fromChain) } : undefined,
  }
  const fundingKey = [fromChain, connectedAddress, recipient, tokenIn, tokenOut, speedTier, slippageTolerance,
    authSource, platformFeeEnabled, platformFeeBps].join(':')
  const [maxPreview, setMaxPreview] = useState<{ key: string; amount: string; balance: string; funding: SwapFunding }>()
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
  const { data: quoteFunding } = useQuery({
    queryKey: ['testnet-swap-funding', fundingKey, amountIn, stopLimit],
    queryFn: () => estimateArcTestnetSwapFunding({ ...fundingParams, amountIn, minimumOutput: stopLimit }),
    enabled: isOpen && checksNetworkFee && Number(amountIn) > 0 && Boolean(stopLimit) && tokenIn !== tokenOut,
    staleTime: 10_000,
    retry: false,
  })
  const funding = quoteFunding ?? currentMax?.funding
  const fundingBalance = currentMax?.balance ?? (reservesGasBuffer && funding
    ? formatUnits(funding.nativeBalance, funding.nativeDecimals) : tokenInBalance)
  const flooredBalance = floorToPlaces(parseFloat(tokenInBalance), tokenInPlaces)
  const maxSpendable = funding ? Number(formatUnits(
    swapSpendableUnits(parseUnits(fundingBalance, tokenInDecimals), tokenInDecimals, reservesGasBuffer, funding),
    tokenInDecimals,
  )) : flooredBalance

  const amountInNum = parseFloat(amountIn)
  const isInsufficient = amountIn ? amountInNum > maxSpendable + 1e-9 : false
  const swapBarrier = evaluateSwapBalance({
    connected: Boolean(connectedAddress),
    amountIn,
    tokenBalance: fundingBalance,
    decimals: tokenInDecimals,
    paysGas: reservesGasBuffer,
    funding,
    overrideBalance: currentMax?.balance,
  })
  const isShortOnlyByGasBuffer = swapBarrier.isShortOnlyByGasBuffer

  // Dynamically derive swappable tokens from Master Network Registry + active Arc pools
  const supportedSwapTokenDescriptors = useMemo(() => {
    const allChainTokens = getChainSupportedTokens({
      surface: 'swap',
      chainKey: fromChain,
      authSource,
    })
    if (fromChain !== 'Arc_Testnet') return allChainTokens
    return allChainTokens.filter((candidate) =>
      allChainTokens.some(
        (other) =>
          other.symbol !== candidate.symbol &&
          Boolean(resolveArcNativeRoute(candidate.symbol, other.symbol))
      )
    )
  }, [fromChain, authSource])

  // Clamp tokenIn / tokenOut whenever the selected chain's supported swap tokens change
  useEffect(() => {
    if (supportedSwapTokenDescriptors.length === 0) return
    const nextIn = resolveSupportedToken(tokenIn, supportedSwapTokenDescriptors, 'USDC')
    if (nextIn !== tokenIn) {
      setTokenIn(nextIn)
    }
    const validOut = supportedSwapTokenDescriptors.some(
      (t) => t.symbol === tokenOut && t.symbol !== nextIn
    )
    if (!validOut) {
      const fallbackOut = supportedSwapTokenDescriptors.find((t) => t.symbol !== nextIn)?.symbol
      if (fallbackOut) setTokenOut(fallbackOut)
    }
  }, [supportedSwapTokenDescriptors, tokenIn, tokenOut])

  // Token list for selector modal
  const tokenList: TokenItem[] = useMemo(
    () =>
      supportedSwapTokenDescriptors.map((descriptor) => {
        const fallbackBalance = descriptor.symbol === 'USDC'
            ? usdcWalletBalance
            : descriptor.symbol === 'EURC'
              ? eurcWalletBalance
              : descriptor.symbol === 'cirBTC'
                ? cirbtcWalletBalance
                : descriptor.symbol === 'WETH'
                  ? wethWalletBalance
                  : '0.00'
        const balance = exactTokenBalances?.[descriptor.symbol] ?? fallbackBalance
        const price = descriptor.symbol === 'USDC' ? 1 : tokenPrices?.[descriptor.symbol.toUpperCase()]
        return {
          symbol: descriptor.symbol,
          name: descriptor.name,
          icon: TOKEN_ICONS[descriptor.symbol],
          balance,
          balanceDisplay: formatTokenAmountDisplay(balance, {
            decimals: descriptor.decimals, unitPriceUsd: price, useGrouping: true,
          }),
          usdValue: getSwapBalanceUsd(balance, price),
        }
      }),
    [
      supportedSwapTokenDescriptors,
      usdcWalletBalance,
      eurcWalletBalance,
      cirbtcWalletBalance,
      wethWalletBalance,
      tokenPrices,
      exactTokenBalances,
    ]
  )
  const inputBalanceDisplay = tokenList.find((token) => token.symbol === tokenIn)?.balanceDisplay
  const outputBalanceDisplay = tokenList.find((token) => token.symbol === tokenOut)?.balanceDisplay
  const inputToken = supportedSwapTokenDescriptors.find((token) => token.symbol === tokenIn)
  const outputToken = supportedSwapTokenDescriptors.find((token) => token.symbol === tokenOut)
  const inputAmountDisplay = inputToken && formatTokenAmountDisplay(amountIn, {
    decimals: inputToken.decimals,
    unitPriceUsd: tokenPrices?.[inputToken.symbol.toUpperCase()],
  })
  const outputAmountDisplay = outputToken && formatTokenAmountDisplay(estimatedOutput, {
    decimals: outputToken.decimals,
    unitPriceUsd: tokenPrices?.[outputToken.symbol.toUpperCase()],
  })

  // Swap Direction Switch
  const handleSwitchDirection = () => {
    const tempToken = tokenIn
    setTokenIn(tokenOut)
    setTokenOut(tempToken)
    if (estimatedOutput) {
      setAmountIn(estimatedOutput)
    }
  }

  // Live Quote & Estimation Hook
  useEffect(() => {
    const amt = parseFloat(amountIn)
    if (isNaN(amt) || amt <= 0) {
      setEstimatedOutput('')
      setStopLimit('')
      setRate('')
      setQuoteFees([])
      setEstimateError(null)
      setIsEstimating(false)
      return
    }

    if (tokenIn === tokenOut) {
      setEstimatedOutput('')
      setStopLimit('')
      setRate('')
      setQuoteFees([])
      setEstimateError('Source and destination tokens must be different for same-chain swaps.')
      setIsEstimating(false)
      return
    }

    let isMounted = true
    const seq = ++quoteSeqRef.current
    const isCurrent = () => isMounted && quoteSeqRef.current === seq
    setIsEstimating(true)
    setEstimateError(null)

    const fetchEstimate = async () => {
      try {
        let sourceAdapter: any = undefined
        if (provider) {
          try {
            sourceAdapter = await createViemAdapter(provider)
          } catch {
            sourceAdapter = undefined
          }
        }

        const quote = await getSwapEstimate({
          fromChain,
          tokenIn,
          tokenOut,
          amountIn,
          sourceAdapter,
          recipientAddress: recipient || connectedAddress,
          slippageTolerance,
          allowanceStrategy,
          authSource,
          ...(platformFeeEnabled && {
            customFee: {
              percentageBps: platformFeeBps,
              recipientAddress: getSwapFeeRecipient(fromChain),
            },
          }),
        })
        if (isCurrent()) {
          setEstimatedOutput(quote.estimatedOutput)
          setStopLimit(quote.stopLimit)
          setRate(quote.rate)
          setQuoteFees(quote.fees || [])
          setIsEstimating(false)
        }
      } catch (err: any) {
        log.error('[Swap Quote Error]', err)
        if (isCurrent()) {
          setEstimatedOutput('')
          setStopLimit('')
          setRate('')
          setQuoteFees([])
          setEstimateError(err.message || 'Swap route not supported.')
          setIsEstimating(false)
        }
      }
    }

    const timer = setTimeout(fetchEstimate, 500)
    return () => {
      isMounted = false
      clearTimeout(timer)
    }
  }, [
    amountIn,
    tokenIn,
    tokenOut,
    fromChain,
    slippageTolerance,
    allowanceStrategy,
    provider,
    authSource,
    speedTier,
    platformFeeBps,
    platformFeeEnabled,
    recipient,
    connectedAddress,
  ])

  // Background receipt poller for a submitted-but-unconfirmed swap
  const confirmPendingSwap = useCallback(async (pending: NonNullable<typeof pendingSwap>) => {
    const txHash = pending.txHash
    if (!txHash || pendingConfirmRef.current) return
    pendingConfirmRef.current = true
    pendingPollCancelRef.current = false
    try {
      const client = fromChain === 'Arc_Testnet' ? getArcPublicClient() : getResilientPublicClient(fromChain)
      for (let attempt = 0; attempt < 40; attempt++) {
        if (pendingPollCancelRef.current) return
        await new Promise((resolve) => setTimeout(resolve, 3000))
        let receipt: any = null
        try {
          receipt = await client.getTransactionReceipt({ hash: txHash as `0x${string}` })
        } catch {
          continue
        }

        if (pendingPollCancelRef.current) return
        if (receipt?.status === 'success') {
          const p = pending.payload
          setPendingSwap(null)
          setIsSwapping(false)

          if (pending.stage === 'approve') {
            updateBroadcast(pending.broadcastId, {
              type: 'swap',
              ...SWAP_BROADCAST_STATES.approvalConfirmed,
              details: {
                fromAmount: p.amountIn,
                fromSymbol: p.tokenIn,
                fromIcon: TOKEN_ICONS[p.tokenIn],
                fromChain: fromChain,
                toAmount: p.amountOut,
                toSymbol: p.tokenOut,
                toIcon: TOKEN_ICONS[p.tokenOut],
                toChain: fromChain,
                network: fromChain,
                networkMode: 'testnet',
                txHash,
                explorerUrl: getExplorerTxUrl(fromChain, txHash, 'testnet'),
              },
            })
            return
          }

          setSuccessData({
            amountIn: p.amountIn,
            amountOut: p.amountOut,
            tokenIn: p.tokenIn,
            tokenOut: p.tokenOut,
            txHash,
            destTxHash: txHash,
            recipient: p.recipient,
            rate: rate
              ? `1 ${p.tokenIn} = ${rate} ${p.tokenOut}`
              : p.amountIn && p.amountOut
              ? `1 ${p.tokenIn} ≈ ${formatDynamicAmount(parseFloat(p.amountOut) / parseFloat(p.amountIn), { maxDecimals: 4 })} ${p.tokenOut}`
              : undefined,
            slippage: `${(() => { const p = Number((slippageTolerance * 100).toFixed(2)); return Number.isInteger(p) ? p.toFixed(1) : String(p) })()}%`,
            speedTier: isArcNativeSwap && authSource !== 'passkey'
              ? speedTier.charAt(0).toUpperCase() + speedTier.slice(1)
              : undefined,
            fee: platformFeeAmount ? `${platformFeeAmount} ${p.tokenIn} (${platformFeePercent})` : undefined,
          })
          updateBroadcast(pending.broadcastId, {
            type: 'swap',
            ...SWAP_BROADCAST_STATES.success,
            message: undefined,
            details: {
              fromAmount: p.amountIn,
              fromSymbol: p.tokenIn,
              fromIcon: TOKEN_ICONS[p.tokenIn],
              fromChain: fromChain,
              toAmount: p.amountOut,
              toSymbol: p.tokenOut,
              toIcon: TOKEN_ICONS[p.tokenOut],
              toChain: fromChain,
              network: fromChain,
              networkMode: 'testnet',
              txHash,
              explorerUrl: getExplorerTxUrl(fromChain, txHash, 'testnet'),
            },
          })
          refetchWalletBalances()
          queryClient.invalidateQueries({ queryKey: ['onchainPoolState'] })
          queryClient.invalidateQueries({ queryKey: ['onchainPoolBalances'] })
          queryClient.invalidateQueries({ queryKey: ['userPoolPositions'] })
          redisCache.del('arcis:pools:state').catch((err) => {
            log.debug('Pool state cache could not be invalidated after the swap:', err)
          })
          addTransaction({
            type: 'swap',
            txHash,
            amount: p.amountIn,
            tokenSymbol: p.tokenIn,
            sourceChain: fromChain,
            recipient: p.recipient,
            userAddress: connectedAddress,
            status: 'success',
            amountIn: p.amountIn,
            amountOut: p.amountOut,
            tokenIn: p.tokenIn,
            tokenOut: p.tokenOut,
            isPrivate: isPrivateSwap,
          })
          onSuccess(p.amountIn, p.amountOut, p.tokenIn, p.tokenOut, txHash)

          void fetchSwapActuals(txHash, p, isArcNativeSwap).then((actuals) => {
            if (!actuals.actualAmountOut && !actuals.networkFee) return
            setSuccessData((prev: any) =>
              prev
                ? {
                    ...prev,
                    amountOut: actuals.actualAmountOut ?? prev.amountOut,
                    networkFee: actuals.networkFee ?? prev.networkFee,
                  }
                : prev
            )
            if (actuals.actualAmountOut) {
              updateBroadcast(pending.broadcastId, {
                details: {
                  toAmount: actuals.actualAmountOut,
                },
              })
            }
          })
          return
        }

        if (receipt?.status === 'reverted') {
          setPendingSwap(null)
          const failedStep = pending.stage === 'approve' ? 'Token approval' : 'Swap'
          updateBroadcast(pending.broadcastId, {
            type: 'swap',
            ...SWAP_BROADCAST_STATES.failed,
            message: `The submitted ${failedStep.toLowerCase()} transaction reverted on-chain.`,
            details: {
              fromAmount: pending.payload.amountIn,
              fromSymbol: pending.payload.tokenIn,
              fromIcon: TOKEN_ICONS[pending.payload.tokenIn],
              fromChain: fromChain,
              toAmount: pending.payload.amountOut,
              toSymbol: pending.payload.tokenOut,
              toIcon: TOKEN_ICONS[pending.payload.tokenOut],
              toChain: fromChain,
              network: fromChain,
              networkMode: 'testnet',
              txHash,
              explorerUrl: getExplorerTxUrl(fromChain, txHash, 'testnet'),
            },
          })
          if (pending.stage === 'swap') {
            addTransaction({
              type: 'swap',
              txHash,
              amount: pending.payload.amountIn,
              tokenSymbol: pending.payload.tokenIn,
              sourceChain: fromChain,
              recipient: pending.payload.recipient,
              userAddress: connectedAddress,
              status: 'failed',
              amountIn: pending.payload.amountIn,
              amountOut: pending.payload.amountOut,
              tokenIn: pending.payload.tokenIn,
              tokenOut: pending.payload.tokenOut,
              isPrivate: isPrivateSwap,
            })
          }
          return
        }
      }
    } catch (pollErr) {
      log.warn('[SwapModal] Pending swap confirmation poll error:', pollErr)
    } finally {
      pendingConfirmRef.current = false
    }
  }, [
    fromChain,
    connectedAddress,
    isPrivateSwap,
    isArcNativeSwap,
    authSource,
    rate,
    slippageTolerance,
    speedTier,
    platformFeeAmount,
    platformFeePercent,
    onSuccess,
    queryClient,
    refetchWalletBalances,
    updateBroadcast,
  ])

  // Swap Execution
  const handleSwapExecution = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSwapping || maxRequest.current || isSwitchingSwapChain) return
    if (pendingSwap) return
    setError(null)
    setIsCanceledError(false)
    setSuccessData(null)

    if (isWrongSwapChain) {
      const res = await triggerSwapSwitch()
      if (!res.success) {
        setIsCanceledError(Boolean(res.isCanceled))
        setError(res.error || `Failed to switch to ${swapTargetChain?.name || fromChain.replace(/_/g, ' ')}.`)
      }
      return
    }

    const targetRecipient = recipient.trim()
    if (!targetRecipient) {
      setError('Please enter a recipient address')
      return
    }

    if (!recipientIsValid) {
      if (isDestSolana) {
        setError('Please enter a valid Solana recipient address (Base58)')
      } else if (isDestInjective) {
        setError('Please enter a valid Injective recipient address (inj1...)')
      } else {
        setError('Please enter a valid EVM recipient address (0x...)')
      }
      return
    }

    if (tokenIn === tokenOut) {
      setError('Source and destination tokens must be different for same-chain swaps.')
      setIsCanceledError(false)
      return
    }

    const amt = parseFloat(amountIn)
    if (isNaN(amt) || amt <= 0) {
      setError('Please enter a valid amount')
      setIsCanceledError(false)
      return
    }

    if (isEstimating || estimateError || !stopLimit) {
      setError('Wait for the current quote, then select Swap again.')
      setIsCanceledError(false)
      return
    }

    setIsSwapping(true)

    const broadcastId = addBroadcast({
      type: 'swap',
      ...SWAP_BROADCAST_STATES.pending,
      details: {
        fromAmount: amountIn,
        fromSymbol: tokenIn,
        fromIcon: TOKEN_ICONS[tokenIn],
        fromChain: fromChain,
        toAmount: estimatedOutput,
        toSymbol: tokenOut,
        toIcon: TOKEN_ICONS[tokenOut],
        toChain: fromChain,
        network: fromChain,
        networkMode: 'testnet',
      },
    })

    try {
      const isArcNative = fromChain === 'Arc_Testnet'
      let sourceAdapter: any = undefined

      if (authSource === 'ucw') {
        if (!isArcNative) {
          throw new Error('Swap functionality is currently supported on Arc. Please select Arc to execute swaps.')
        }
        if (!executeUcwContract) {
          throw new Error('Wallet contract execution handler is not initialized. Please refresh or re-authenticate.')
        }
      } else if (authSource === 'passkey') {
        if (!isArcNative && provider) {
          sourceAdapter = await createViemAdapter(provider)
        }
      } else {
        if (!provider) {
          throw new Error('No crypto wallet provider found. Please connect your wallet.')
        }
        sourceAdapter = await createViemAdapter(provider)
      }

      if (checksNetworkFee) {
        const fresh = await estimateArcTestnetSwapFunding({ ...fundingParams, amountIn, minimumOutput: stopLimit })
        assertSwapFunding(fresh, parseUnits(amountIn, tokenInDecimals), tokenInDecimals, reservesGasBuffer)
      }
      const finalStatus = await executeSwap({
        fromChain,
        tokenIn,
        tokenOut,
        amountIn,
        sourceAdapter,
        senderAddress: connectedAddress,
        recipientAddress: targetRecipient,
        slippageTolerance,
        minimumOutput: stopLimit,
        allowanceStrategy,
        speedTier,
        validateFunding: checksNetworkFee,
        authSource,
        executeUcwContract,
        ...(platformFeeEnabled && {
          customFee: {
            percentageBps: platformFeeBps,
            recipientAddress: getSwapFeeRecipient(fromChain),
          },
        }),
      })

      if (finalStatus.status === 'DONE') {
        setIsSwapping(false)
        setSuccessData({
          amountIn,
          amountOut: estimatedOutput,
          tokenIn,
          tokenOut,
          txHash: finalStatus.sourceTxHash,
          destTxHash: finalStatus.destinationTxHash,
          recipient: targetRecipient,
          rate: rate
            ? `1 ${tokenIn} = ${rate} ${tokenOut}`
            : amountIn && estimatedOutput
            ? `1 ${tokenIn} ≈ ${formatDynamicAmount(parseFloat(estimatedOutput) / parseFloat(amountIn), { maxDecimals: 4 })} ${tokenOut}`
            : undefined,
          slippage: `${(() => { const p = Number((slippageTolerance * 100).toFixed(2)); return Number.isInteger(p) ? p.toFixed(1) : String(p) })()}%`,
          speedTier: isArcNativeSwap && authSource !== 'passkey'
            ? speedTier.charAt(0).toUpperCase() + speedTier.slice(1)
            : undefined,
          fee: platformFeeAmount ? `${platformFeeAmount} ${tokenIn} (${platformFeePercent})` : undefined,
        })

        updateBroadcast(broadcastId, {
          type: 'swap',
          ...SWAP_BROADCAST_STATES.success,
          details: {
            fromAmount: amountIn,
            fromSymbol: tokenIn,
            fromIcon: TOKEN_ICONS[tokenIn],
            fromChain: fromChain,
            toAmount: estimatedOutput,
            toSymbol: tokenOut,
            toIcon: TOKEN_ICONS[tokenOut],
            toChain: fromChain,
            network: fromChain,
            networkMode: 'testnet',
            txHash: finalStatus.sourceTxHash,
            explorerUrl: finalStatus.sourceTxHash
              ? getExplorerTxUrl(fromChain, finalStatus.sourceTxHash, 'testnet')
              : undefined,
          },
        })

        refetchWalletBalances()
        queryClient.invalidateQueries({ queryKey: ['onchainPoolState'] })
        queryClient.invalidateQueries({ queryKey: ['onchainPoolBalances'] })
        queryClient.invalidateQueries({ queryKey: ['userPoolPositions'] })
        redisCache.del('arcis:pools:state').catch((err) => {
          log.debug('Pool state cache could not be invalidated after the swap:', err)
        })

        addTransaction({
          type: 'swap',
          txHash: finalStatus.sourceTxHash || '',
          amount: amountIn,
          tokenSymbol: tokenIn,
          sourceChain: fromChain,
          recipient: targetRecipient,
          userAddress: connectedAddress,
          status: 'success',
          amountIn,
          amountOut: estimatedOutput,
          tokenIn,
          tokenOut,
          isPrivate: isPrivateSwap,
        })

        onSuccess(amountIn, estimatedOutput, tokenIn, tokenOut, finalStatus.sourceTxHash || '')

        void fetchSwapActuals(finalStatus.sourceTxHash || '', {
          amountIn,
          tokenIn,
          tokenOut,
          recipient: targetRecipient,
        }, isArcNativeSwap).then((actuals) => {
          if (!actuals.actualAmountOut && !actuals.networkFee) return
          setSuccessData((prev: any) =>
            prev
              ? {
                  ...prev,
                  amountOut: actuals.actualAmountOut ?? prev.amountOut,
                  networkFee: actuals.networkFee ?? prev.networkFee,
                }
              : prev
          )
          if (actuals.actualAmountOut) {
            updateBroadcast(broadcastId, {
              details: {
                toAmount: actuals.actualAmountOut,
              },
            })
          }
        })
      } else if (finalStatus.status === 'PENDING') {
        const pendingHash = finalStatus.sourceTxHash || ''
        const pendingStage = finalStatus.pendingStage ?? 'swap'
        const lockForm = !(pendingStage === 'approve' && !pendingHash)

        setIsSwapping(false)
        if (lockForm) {
          setPendingSwap({
            txHash: pendingHash,
            stage: pendingStage,
            broadcastId,
            payload: {
              amountIn,
              amountOut: estimatedOutput,
              tokenIn,
              tokenOut,
              recipient: targetRecipient,
            },
          })
          pendingPollCancelRef.current = false
        }

        updateBroadcast(broadcastId, {
          type: 'swap',
          ...(lockForm
            ? SWAP_BROADCAST_STATES[pendingStage === 'approve' ? 'approvalSubmitted' : 'submitted']
            : SWAP_BROADCAST_STATES.checkApproval),
          details: {
            fromAmount: amountIn,
            fromSymbol: tokenIn,
            fromIcon: TOKEN_ICONS[tokenIn],
            fromChain: fromChain,
            toAmount: estimatedOutput,
            toSymbol: tokenOut,
            toIcon: TOKEN_ICONS[tokenOut],
            toChain: fromChain,
            network: fromChain,
            networkMode: 'testnet',
            txHash: pendingHash,
            explorerUrl: pendingHash ? getExplorerTxUrl(fromChain, pendingHash, 'testnet') : undefined,
          },
        })

        if (pendingStage === 'swap') {
          addTransaction({
            type: 'swap',
            txHash: pendingHash,
            amount: amountIn,
            tokenSymbol: tokenIn,
            sourceChain: fromChain,
            recipient: targetRecipient,
            userAddress: connectedAddress,
            status: 'pending',
            amountIn,
            amountOut: estimatedOutput,
            tokenIn,
            tokenOut,
            isPrivate: isPrivateSwap,
          })
          if (targetRecipient) {
            saveRecipient({
              address: targetRecipient,
              chainFamily: isDestSolana ? 'solana' : isDestInjective ? 'injective' : 'evm',
              sourceChain: fromChain,
            })
          }
        }

        refetchWalletBalances()
        if (lockForm && isArcNativeSwap && pendingHash) {
          void confirmPendingSwap({
            txHash: pendingHash,
            stage: pendingStage,
            broadcastId,
            payload: { amountIn, amountOut: estimatedOutput, tokenIn, tokenOut, recipient: targetRecipient },
          })
        }
      } else {
        const swapErr: any = new Error(finalStatus.errorMessage || 'Swap failed to complete.')
        if (finalStatus.isCanceled) {
          swapErr.isCanceled = true
          swapErr.code = 4001
        }
        throw swapErr
      }
    } catch (err: any) {
      log.error('[SwapModal] Execution error:', err)
      const normalized = normalizeAppError(err, fromChain)
      setIsSwapping(false)

      const isCanceled = normalized.isCanceled || err?.isCanceled === true || err?.code === 4001
      const broadcastState = SWAP_BROADCAST_STATES[isCanceled ? 'canceled' : 'failed']

      updateBroadcast(broadcastId, {
        type: 'swap',
        ...broadcastState,
        title: isCanceled ? broadcastState.title : normalized.title || broadcastState.title,
        message: normalized.message,
        details: {
          fromAmount: amountIn,
          fromSymbol: tokenIn,
          fromIcon: TOKEN_ICONS[tokenIn],
          fromChain: fromChain,
          toAmount: estimatedOutput,
          toSymbol: tokenOut,
          toIcon: TOKEN_ICONS[tokenOut],
          toChain: fromChain,
          network: fromChain,
          networkMode: 'testnet',
        },
      })
    }
  }

  // Quick percentage handler
  const handleQuickPercentage = async (pct: number) => {
    if (!checksNetworkFee) {
      const calculated = computeQuickAmount(flooredBalance, pct, tokenInPlaces)
      if (calculated > 0) setAmountIn(formatDynamicAmount(calculated, { maxDecimals: tokenInPlaces, useGrouping: false }))
      return
    }
    if (maxRequest.current || tokenIn === tokenOut || !arcRoute) return
    const controller = new AbortController()
    maxRequest.current = controller
    setIsEstimatingMax(true)
    setIsCanceledError(false)
    setError(null)
    try {
      const rawBalance = await resilientReadContract(getResilientPublicClient('Arc_Testnet'), {
        address: arcRoute.tokenInAddr, abi: ERC20_ABI, functionName: 'balanceOf',
        args: [connectedAddress as `0x${string}`],
      }) as bigint
      const balance = formatUnits(rawBalance, tokenInDecimals)
      const result = await resolveSwapMaxAmount({
        balance, decimals: tokenInDecimals, places: tokenInDecimals,
        percentage: pct, paysGas: reservesGasBuffer, currentAmount: amountIn,
        estimate: async (amount) => {
          if (controller.signal.aborted) throw new Error(SWAP_GAS_UNAVAILABLE)
          const route = await getSwapEstimate({
            ...fundingParams, fromChain, authSource, amountIn: amount,
            recipientAddress: recipient || connectedAddress, slippageTolerance, allowanceStrategy,
          })
          return estimateArcTestnetSwapFunding({ ...fundingParams, amountIn: amount, minimumOutput: route.stopLimit })
        },
      })
      if (!controller.signal.aborted) {
        setMaxPreview({ ...result, balance, key: fundingKey })
        setMaxReserveNotice(
          pct >= 100 && reservesGasBuffer && result.funding.reserve > 0n
            ? formatGasReserveNotice({
                reserveUnits: result.funding.reserve,
                nativeDecimals: result.funding.nativeDecimals,
                nativeSymbol: result.funding.nativeSymbol,
                chainLabel: 'Arc',
              })
            : null
        )
        setAmountIn(result.amount)
      }
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : SWAP_GAS_UNAVAILABLE)
    } finally {
      if (maxRequest.current === controller) {
        maxRequest.current = null
        setIsEstimatingMax(false)
      }
    }
  }

  // Transaction breakdown items
  const breakdownItems: BreakdownItem[] = useMemo(() => {
    return buildSwapBreakdown({
      estimatedOutput,
      rate,
      isEstimating,
      fromChain,
      tokenIn,
      tokenOut,
      stopLimit,
      slippageTolerance,
      amountIn,
      quoteFees,
      rawPlatformFeeNum,
      platformFeeEnabled,
      platformFeeAmount,
      platformFeePercent,
      speedTier,
      authSource,
    })
  }, [
    estimatedOutput,
    rate,
    isEstimating,
    tokenIn,
    tokenOut,
    stopLimit,
    slippageTolerance,
    platformFeeEnabled,
    platformFeeAmount,
    platformFeePercent,
    rawPlatformFeeNum,
    amountIn,
    quoteFees,
    fromChain,
    speedTier,
    authSource,
  ])

  // Dynamic Button State
  const ctaButtonState = useMemo(() => {
    if (isEstimatingMax) return { disabled: true, text: 'ESTIMATING NETWORK FEE…', loading: true }
    if (!connectedAddress) {
      return { disabled: true, text: 'CONNECT WALLET', loading: false }
    }
    if (pendingSwap) {
      return { disabled: true, text: 'SWAP CONFIRMATION PENDING...', loading: true }
    }
    if (isSwitchingSwapChain) {
      return {
        disabled: true,
        text: `SWITCHING TO ${(swapTargetChain?.name || fromChain.replace(/_/g, ' ')).toUpperCase()}...`,
        loading: true,
      }
    }
    if (isWrongSwapChain) {
      return {
        disabled: false,
        text: `SWITCH TO ${(swapTargetChain?.name || fromChain.replace(/_/g, ' ')).toUpperCase()}`,
        loading: false,
        icon: <Globe className="w-4 h-4" />,
      }
    }
    if (!amountIn || parseFloat(amountIn) <= 0) {
      return { disabled: true, text: 'ENTER AN AMOUNT', loading: false }
    }
    if (authSource === 'ucw' && fromChain !== 'Arc_Testnet') {
      return { disabled: true, text: 'SWAP ONLY AVAILABLE ON ARC', loading: false }
    }
    if (tokenIn === tokenOut) {
      return { disabled: true, text: 'SELECT DIFFERENT TOKENS', loading: false }
    }
    if (isInsufficient) {
      return {
        disabled: true,
        text: isShortOnlyByGasBuffer
          ? 'KEEP USDC FOR NETWORK GAS'
          : `INSUFFICIENT ${tokenIn} BALANCE`,
        loading: false,
      }
    }
    if (isEstimating) {
      return { disabled: true, text: 'FETCHING BEST QUOTE...', loading: true }
    }
    if (estimateError) {
      return { disabled: true, text: 'SWAP ROUTE UNAVAILABLE', loading: false }
    }
    if (!recipient) {
      return { disabled: true, text: 'ENTER RECIPIENT ADDRESS', loading: false }
    }
    if (!recipientIsValid) {
      return { disabled: true, text: 'INVALID RECIPIENT ADDRESS', loading: false }
    }
    if (isSwapping) {
      return {
        disabled: true,
        text: 'SWAPPING TOKENS...',
        loading: true,
      }
    }
    return {
      disabled: false,
      text: 'SWAP TOKENS',
      loading: false,
      icon: <ArrowRightLeft className="w-4 h-4" />,
    }
  }, [
    connectedAddress,
    pendingSwap,
    amountIn,
    tokenIn,
    tokenOut,
    fromChain,
    authSource,
    isInsufficient,
    isShortOnlyByGasBuffer,
    isEstimating,
    isEstimatingMax,
    estimateError,
    recipient,
    recipientIsValid,
    isSwapping,
    isSwitchingSwapChain,
    isWrongSwapChain,
    swapTargetChain,
  ])

  const supportsSpeedPriority = isArcNativeSwap && authSource !== 'passkey'
  const swapFeeMode = authSource === 'ucw' ? 'circle-testnet' : 'arc-l1'
  const arcSwapLiveFeeQuery = useQuery({
    queryKey: ['arc-swap-priority-tiers', 'Arc_Testnet'],
    enabled: (isOpen || isInline) && showSettings && supportsSpeedPriority && swapFeeMode === 'arc-l1',
    queryFn: () =>
      estimateArcPriorityTiers(getResilientPublicClient('Arc_Testnet'), ARC_GAS_LIMITS.contractInteraction),
    refetchInterval: 15_000,
    retry: false,
  })

  if (!isOpen && !isInline) return null

  // Quick fill recipient badges
  const recipientBadgeClass =
    'text-[11px] font-medium text-[var(--v2-accent)] bg-[var(--v2-accent-soft)] hover:bg-[var(--v2-accent)]/15 border border-[var(--v2-accent)]/25 px-2.5 py-0.5 rounded-full flex items-center gap-1 cursor-pointer transition-colors select-none v2-focus-ring'

  const recipientBadge = (
    <div className="flex items-center gap-1.5">
      {isDestSolana && solana.isConnected && solana.address && (
        <button
          type="button"
          onClick={() => {
            setRecipient(solana.address)
            setError(null)
          }}
          className={recipientBadgeClass}
        >
          <PinnedNetworkIcon name="solana" size={11} variant="branded" />
          <span>Solana ({solana.address.slice(0, 4)}...{solana.address.slice(-4)})</span>
        </button>
      )}

      {isDestInjective && injective.isConnected && injective.address && (
        <button
          type="button"
          onClick={() => {
            setRecipient(injective.address)
            setError(null)
          }}
          className={recipientBadgeClass}
        >
          <PinnedNetworkIcon name="injective" size={11} variant="branded" />
          <span>Injective ({injective.address.slice(0, 6)}...{injective.address.slice(-4)})</span>
        </button>
      )}

      {!isDestSolana && !isDestInjective && connectedAddress && !recipient && (
        <button
          type="button"
          onClick={() => {
            setRecipient(connectedAddress)
            setError(null)
          }}
          className={recipientBadgeClass}
        >
          <span>Use Connected Wallet</span>
        </button>
      )}
    </div>
  )

  // Header Actions (Network Selector Pill + Privacy + Settings + Close)
  const headerActions = (
    <>
      <button
        type="button"
        disabled={isSwapping || !!successData}
        onClick={() => setShowChainModal(true)}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] text-xs font-medium text-[var(--v2-ink)] transition-[background-color,border-color,color] duration-150 cursor-pointer select-none disabled:opacity-55 disabled:cursor-not-allowed v2-focus-ring"
      >
        <div className="w-4 h-4 rounded-full overflow-hidden flex items-center justify-center shrink-0">
          <ChainIcon
            chainKeyOrIconId={selectedChain}
            name={selectedChain}
            size={16}
            className="rounded-full"
          />
        </div>
        <span className="truncate max-w-[100px]">{selectedChain.replace(/_/g, ' ')}</span>
        <ChevronDown className="w-3 h-3 shrink-0 text-[var(--v2-ink-muted)]" />
      </button>

      <PrivacyLockButton
        surface="light"
        isPrivate={isPrivateSwap}
        onToggle={() => setIsPrivateSwap((prev) => !prev)}
        disabled={isSwapping || !!successData}
        size="md"
      />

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
          aria-label={showChart ? 'Hide price chart' : 'Show price chart'}
          aria-expanded={showChart}
          aria-pressed={showChart}
          onClick={() => setShowChart((prev) => !prev)}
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
          aria-label="Swap Settings"
          aria-pressed={showSettings}
          onClick={() => setShowSettings(!showSettings)}
          className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-[background-color,border-color,color] duration-150 v2-focus-ring ${
            showSettings
              ? 'text-[var(--v2-accent)] bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/35'
              : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)]'
          }`}
        >
          <Settings className="w-4 h-4" />
        </button>
      </Tooltip>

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

  const content = (
    <FintechCard
      surface="light"
      title="Swap"
      icon={<ArrowRightLeft className="w-4 h-4" />}
      isInline={isInline}
      maxWidth={isInline ? 640 : 540}
      minHeight={isInline ? 'auto' : undefined}
      headerActions={headerActions}
      className="h-full"
    >
      {successData ? (
        <SwapSuccessReceipt
          surface={surface}
          amountIn={successData.amountIn}
          amountOut={successData.amountOut}
          tokenIn={successData.tokenIn}
          tokenOut={successData.tokenOut}
          tokenInIcon={TOKEN_ICONS[successData.tokenIn]}
          tokenOutIcon={TOKEN_ICONS[successData.tokenOut]}
          fromChain={fromChain}
          toChain={fromChain}
          txHash={successData.txHash}
          destTxHash={successData.destTxHash}
          explorerUrl={getExplorerTxUrl(fromChain, successData.txHash)}
          isInline={isInline}
          recipient={successData.recipient}
          connectedAddress={connectedAddress}
          rate={successData.rate}
          slippage={successData.slippage}
          speedTier={successData.speedTier}
          fee={successData.fee}
          networkFee={successData.networkFee}
          onSwapAgain={() => {
            setSuccessData(null)
            setIsSwapping(false)
            setAmountIn('')
            setEstimatedOutput('')
          }}
          onClose={onClose}
        />
      ) : (
        <form onSubmit={handleSwapExecution} className="flex flex-col gap-4 flex-1 justify-between">
          <SwapAlerts
            surface={surface}
            error={error}
            isCanceledError={isCanceledError}
            estimateError={estimateError}
          />
          {/* Asset Panels Stack */}
          <div className="relative flex flex-col gap-2.5 sm:gap-3.5">
            <AssetInputPanel
              surface={surface}
              label="You pay"
              amount={amountIn}
              amountDisplay={inputAmountDisplay}
              onAmountChange={(val) => {
                setMaxReserveNotice(null)
                setAmountIn(val)
              }}
              tokenSymbol={tokenIn}
              tokenIcon={TOKEN_ICONS[tokenIn]}
              onSelectToken={() => setShowTokenInModal(true)}
              balance={tokenInBalance}
              balanceDisplay={inputBalanceDisplay}
              onMaxClick={() => handleQuickPercentage(100)}
              maxDecimals={tokenIn === 'cirBTC' ? 8 : (tokenIn === 'WETH' ? 18 : 6)}
              quickPercentages={[25, 50, 75, 100]}
              onSelectPercentage={handleQuickPercentage}
              fiatEstimate={formatFiatEstimate(amountIn, tokenIn, tokenPrices)}
              disabled={isSwapping || !!pendingSwap}
              error={isInsufficient}
              gasReserveNotice={amountIn ? maxReserveNotice : null}
            />

            <DirectionSwitchButton
              surface={surface}
              onClick={handleSwitchDirection}
              disabled={isSwapping || !!pendingSwap}
            />

            <AssetInputPanel
              surface={surface}
              label="You receive"
              amount={estimatedOutput}
              amountDisplay={outputAmountDisplay}
              readOnly={true}
              placeholder={tokenOut === 'cirBTC' ? '0.00000' : (tokenOut === 'WETH' ? '0.0000' : '0.00')}
              tokenSymbol={tokenOut}
              tokenIcon={TOKEN_ICONS[tokenOut]}
              onSelectToken={() => setShowTokenOutModal(true)}
              balance={tokenOutBalance}
              balanceDisplay={outputBalanceDisplay}
              isLoading={isEstimating}
              fiatEstimate={formatFiatEstimate(estimatedOutput, tokenOut, tokenPrices)}
              disabled={isSwapping}
            />
          </div>

          <RecipientAddressField
            surface={surface}
            value={recipient}
            onChange={(val) => {
              setRecipient(val)
              setError(null)
              setIsCanceledError(false)
            }}
            label="Recipient address"
            placeholder={
              isDestSolana
                ? '9WzD....'
                : isDestInjective
                ? 'inj1....'
                : '0x....'
            }
            isValid={recipientIsValid}
            disabled={isSwapping || !!pendingSwap}
            rightBadge={recipientBadge}
            chainFamily={isDestSolana ? 'solana' : isDestInjective ? 'injective' : 'evm'}
            connectedAddress={connectedAddress}
          />

          {breakdownItems.length > 0 && (
            <TransactionBreakdown
              surface={surface}
              summaryTitle="Swap Breakdown"
              items={breakdownItems}
              defaultOpen={false}
              context="swap"
              showItemIcons={false}
            />
          )}

          <div className="pt-2">
            <FintechActionButton
              surface={surface}
              disabled={ctaButtonState.disabled}
              loading={ctaButtonState.loading}
              loadingText={ctaButtonState.text}
              icon={ctaButtonState.icon}
            >
              {ctaButtonState.text}
            </FintechActionButton>
          </div>
        </form>
      )}

      <TokenSelectorModal
        surface={surface}
        isOpen={showTokenInModal}
        onClose={() => setShowTokenInModal(false)}
        tokens={tokenList}
        sortByUsdValue
        selectedToken={tokenIn}
        onSelectToken={(sym) => {
          setTokenIn(sym)
          if (sym === tokenOut) {
            const others = tokenList.map((t) => t.symbol).filter((t) => t !== sym)
            if (others[0]) setTokenOut(others[0])
          }
        }}
        title="Pay with"
      />

      <TokenSelectorModal
        surface={surface}
        isOpen={showTokenOutModal}
        onClose={() => setShowTokenOutModal(false)}
        tokens={tokenList}
        sortByUsdValue
        selectedToken={tokenOut}
        onSelectToken={(sym) => {
          setTokenOut(sym)
          if (sym === tokenIn) {
            const others = tokenList.map((t) => t.symbol).filter((t) => t !== sym)
            if (others[0]) setTokenIn(others[0])
          }
        }}
        title="Receive"
      />

      <ChainSelectorModal
        surface={surface}
        isOpen={showChainModal}
        onClose={() => setShowChainModal(false)}
        chains={availableSwapChains}
        selectedChain={selectedChain}
        onSelectChain={(chainKey) => setSelectedChain(resolveSupportedSwapChain(chainKey, true))}
        getChainIconId={getChainIconId}
        title="Select Network"
      />
    </FintechCard>
  )

  const swapGasNotice = authSource === 'passkey'
    ? {
        badge: 'SPONSORED',
        title: 'Gas Sponsored by Circle Gas Station',
        description: 'Passkey swaps are gasless. Network fees and priority are managed automatically by the paymaster.',
      }
    : {
        badge: 'WALLET MANAGED',
        title: 'Network Managed Fees',
        description: 'On this route, network gas fees are determined automatically by Circle AppKit and your wallet at signing.',
      }

  const settingsModalWindow = (
    <SwapSettingsModal
      surface={surface}
      isOpen={showSettings}
      onClose={() => setShowSettings(false)}
      slippageTolerance={slippageTolerance}
      selectedSlippageType={selectedSlippageType}
      customSlippage={customSlippage}
      isHighSlippageWarning={isHighSlippageWarning}
      onSelectPreset={handleSlippagePreset}
      onToggleCustom={handleToggleCustomSlippage}
      onChangeCustom={handleCustomSlippageChange}
      speedTier={supportsSpeedPriority ? speedTier : undefined}
      onSelectTier={handleSpeedTierChange}
      feeMode={supportsSpeedPriority ? swapFeeMode : undefined}
      sourceNetwork={supportsSpeedPriority ? { key: 'Arc_Testnet', name: 'Arc' } : undefined}
      arcLiveFeePreview={
        supportsSpeedPriority && swapFeeMode === 'arc-l1' ? arcSwapLiveFeeQuery.data : undefined
      }
      gasNotice={supportsSpeedPriority ? undefined : swapGasNotice}
      onSave={() => {
        updateWalletSettings({
          swapSlippageType: selectedSlippageType,
          swapCustomSlippage: customSlippage,
          swapSpeedTier: speedTier,
        })
        setShowSettings(false)
      }}
      disabled={isSwapping}
    />
  )

  if (isInline) {
    return (
      <>
        <div className="flex flex-col xl:flex-row items-center xl:items-stretch justify-center gap-6 w-full max-w-7xl mx-auto px-2 sm:px-4">
          {showChart && (
            <div className="relative z-0 flex w-full max-w-[600px] [--chart-emerge-gap:24px]">
              <SwapPriceChartCard
                surface={surface}
                tokenIn={tokenIn}
                tokenOut={tokenOut}
                isInline={isInline}
                className="h-full swap-chart-emerge"
              />
            </div>
          )}
          <div className="relative z-10 flex w-full max-w-[640px]">{content}</div>
        </div>
        {settingsModalWindow}
      </>
    )
  }

  if (!isOpen) return null

  return (
    <>
      <div
        data-arcis-surface="light"
        className="fixed inset-0 z-[100] flex items-center justify-center p-4 backdrop-blur-md overflow-y-auto overscroll-contain touch-none"
        style={{ backgroundColor: 'var(--v2-scrim)' }}
      >
        <div className="flex flex-col xl:flex-row items-center xl:items-stretch justify-center gap-6 w-full max-w-7xl mx-auto my-auto py-4">
          {showChart && (
            <div className="relative z-0 flex w-full max-w-[520px] [--chart-emerge-gap:24px]">
              <SwapPriceChartCard
                surface={surface}
                tokenIn={tokenIn}
                tokenOut={tokenOut}
                isInline={false}
                className="h-full swap-chart-emerge"
              />
            </div>
          )}
          <div className="relative z-10 flex w-full max-w-[540px]">{content}</div>
        </div>
      </div>
      {settingsModalWindow}
    </>
  )
}
