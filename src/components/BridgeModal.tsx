import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useClearOnWalletDisconnect } from '../hooks/useClearOnWalletDisconnect'
import { useBodyScrollLock } from '../hooks/useBodyScrollLock'
import { useWalletSettings } from '../hooks/useWalletSettings'
import {
  X,
  Globe,
  Settings,
  Wallet,
  Zap,
  AlertTriangle,
  Ban,
} from 'lucide-react'
import { useWalletTestnetBalances } from '../hooks/useWalletTestnetBalances'
import { useGatewayBalance } from '../hooks/useGatewayBalance'
import UsdcIcon from '../assets/Token-Icon/USDC Token.svg'
import {
  transferFromGateway,
  ensureChain,
  verifyDestinationUsdcMint,
  gatewayTransferFeeCeiling,
  resolveDestinationUsdcMintAmount,
  gatewayDeliveredUsdc,
  quoteGatewayBridgeFee,
  type GatewayFeeQuote,
} from '../services/gatewayService'
import { executeBridge, estimateBridgeCost, resolveBridgeNetworkFee } from '../services/bridgeService'
import { canAutoWrapEth, wrapEth, unwrapWeth, LEGACY_SEPOLIA_WETH } from '../services/wethService'
import {
  canUcwBridgeTokenFrom,
  executeUcwBridgeTransfer,
  pollCctpDestinationTx,
} from '../services/bridgeUcwService'
import { executeUcwCctpxBridge, quoteUcwCctpxRelayerFee } from '../services/bridgeUcwCctpxService'
import { trackBridgeDelivery, type BridgeDeliveryHandle } from '../services/bridgeDeliveryPoll'
import { logger } from '../utils/logger'
import {
  executeUcwGatewayTransfer,
  mapChainKeyToCircleBlockchain,
} from '../services/gatewayUcwService'
import { createViemAdapter } from '../services/sendService'
import {
  GAS_RESERVE_POLICIES,
  applyReserveMargin,
  formatGasReserveNotice,
  parseFlooredUnits,
} from '../services/gasReserve'
import { formatUnits } from 'viem'
import { formatDynamicAmount } from '../utils/formatNumber'
import { normalizeAppError } from '../utils/errorNormalizer'
import { buildBridgeReceipt, resolveBridgeNetReceived } from '../utils/bridgeReceipt'
import {
  maxBridgeAmount,
  bridgeAmountForPercentage,
  isGatewayBalanceInsufficient,
  maxUsdcAfterFee,
  parseUsdcUnits,
  sumBridgeDeductedFees,
  sumBridgeNativeRelayerFees,
  sumBridgeSourceGasFee,
  getBridgeEtaBaseline,
} from '../utils/bridgeAmountUtils'
import { bridgePrefillProblem } from '../utils/copilotBridgeCard'
import type { BridgePrefill } from '../types/marketplace'
import { saveRecipient } from '../utils/recentRecipients'
import { getExplorerTxUrl } from '../config/sendConfig'
import { PrivacyLockButton } from './privacy/PrivacyLockButton'
import { useBroadcast } from './BroadcastNotification'
import { SPEED_TIERS, type SpeedTier } from '../config/feeTiers'
import {
  CHAIN_META,
  CHAIN_DEFS,
  getChainDisplayName,
  isBridgeSelectableChain,
  resolveCanonicalChainKey,
  resolveInitialBridgeSourceChain,
} from '../config/bridgeConfig'
import {
  getUcwBridgeMechanism,
  isBridgeRouteSupported,
  isUcwBridgeRouteSupported,
} from '../config/bridgeRouteMatrix'
import {
  getChainSupportedTokens,
  getWalletSupportedChains,
  resolveSupportedToken,
  resolveWalletSupportedChain,
} from '../config/networks/walletNetworkResolver'
import {
  getBridgeFeeRecipient,
  isBridgePlatformFeeCharged,
  getBridgePlatformFeeValue,
  getBridgeCustomFeeConfig,
} from '../config/treasuryConfig'
import { ESTIMATED_CCTP_BURN_GAS } from '../config/constants'
import { formatFeeDecimals, CHAIN_NATIVE_MAP } from '../utils/tokenUtils'
import { getActiveArcKey, getTokenAddress } from '../config/networks/networkRegistry'
import { useChainMismatchGuard } from '../hooks/useChainMismatchGuard'
import { useNetworkMode } from '../context/NetworkModeContext'
import { addTransaction } from '../utils/history'
import { Tooltip } from './common/Tooltip'
import type { SupportedBridgeToken } from '../types/bridge'
import { TOKEN_ICON_MAP } from '../config/tokenIcons'
import {
  FintechCard,
  SegmentedModeSwitch,
  AssetInputPanel,
  RecipientAddressField,
  TransactionBreakdown,
  type BreakdownItem,
  FintechActionButton,
  ChainSelectorModal,
  BridgeSuccessReceipt,
  TokenSelectorModal,
  type TokenItem,
} from './fintech'
import { ChainIcon } from './common/ChainIcon'
import {
  BridgeSettingsModal,
  BridgeRouteSelector,
  BridgeLegacyWethBanner,
} from './bridge'
import {
  ESTIMATED_ETH_WRAP_GAS,
  createReadOnlyEstimateAdapter,
  estimateLiveSourceGasFee,
  fetchBridgeEta,
  formatSourceGasAmount,
  pollDestinationDelivery,
  quoteDirectCctpFee,
  quoteUcwDirectBridgeFee,
  syncPendingBridgeDeliveries,
  type BridgeEtaPayload,
} from '../services/bridge'
import { RATE_LIMIT_BACKOFF_MS } from '../utils/singleFlight'

/** Scoped logger: bridge diagnostics must not be raw console output in production. */
const bridgeLog = logger.createScope('BridgeModal')

interface BridgeModalProps {
  isOpen: boolean
  isInline?: boolean
  onClose: () => void
  connectedAddress: string
  provider: any
  currentChainId: number
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  initialSourceChain?: string
  initialChainNonce?: number
  /** An EURC, WETH or cirBTC bridge asked for in Ask Arco: fills the form in once. The user still presses Bridge and signs. */
  bridgePrefill?: BridgePrefill | null
  onBridgePrefillConsumed?: () => void
  executeUcwContract?: (params: {
    contractAddress: string
    abiFunctionSignature?: string
    abiParameters?: any[]
    callData?: string
    amount?: string
    blockchain?: string
    feeLevel?: 'LOW' | 'MEDIUM' | 'HIGH'
  }) => Promise<{ success: boolean; txHash?: string; error?: string }>
  signTypedData?: (params: {
    data: any
    memo?: string
    blockchain?: string
  }) => Promise<{ success: boolean; signature?: string; error?: string }>
  /**
   * Resolves an executed UCW challenge's broadcast hash. Owned by the wallet
   * hook, which keeps the session token; this component never reads it.
   */
  resolveUcwChallengeTx?: (challengeId?: string, blockchain?: string) => Promise<string | undefined>
  onSuccess: (amount?: string, txHash?: string) => void
  surface?: 'light' | 'dark'
}

export default function BridgeModal({
  isOpen,
  isInline = false,
  onClose,
  connectedAddress,
  provider,
  currentChainId,
  authSource,
  initialSourceChain,
  initialChainNonce,
  bridgePrefill,
  onBridgePrefillConsumed,
  executeUcwContract,
  signTypedData,
  resolveUcwChallengeTx,
  onSuccess,
  surface = 'light',
}: BridgeModalProps) {
  const { mode: networkMode, isTestnet } = useNetworkMode()
  const defaultArcKey = getActiveArcKey(networkMode)
  const defaultPartnerKey = isTestnet ? 'Base_Sepolia' : 'Base'
  const isArcChain = (key: string) => key === 'Arc_Testnet' || key === 'Arc'

  const { addBroadcast, updateBroadcast } = useBroadcast()
  const [isPrivateBridge, setIsPrivateBridge] = useState(false)

  // Wallet-scoped transaction settings (isolated per connected wallet)
  const { settings: walletSettings, updateSettings: updateWalletSettings } = useWalletSettings(connectedAddress)

  // Direct CCTP supports two real speeds (standard=SLOW, fast=FAST); normalize legacy 'turbo'.
  const normalizeBridgeSpeedTier = (tier: SpeedTier): 'standard' | 'fast' =>
    tier === 'standard' ? 'standard' : 'fast'

  // Speed & Priority Tier Selection
  const [speedTier, setSpeedTier] = useState<SpeedTier>(() =>
    normalizeBridgeSpeedTier(walletSettings.bridgeSpeedTier)
  )
  const [showSettings, setShowSettings] = useState(false)

  useEffect(() => {
    setSpeedTier(normalizeBridgeSpeedTier(walletSettings.bridgeSpeedTier))
  }, [walletSettings.bridgeSpeedTier])

  useBodyScrollLock(showSettings || (!isInline && isOpen))

  // Mode Selection: 'direct' or 'gateway'
  const [bridgeMode, setBridgeMode] = useState<'direct' | 'gateway'>('direct')

  // Close settings when switching to Gateway mode (no direct CCTP speed controls)
  useEffect(() => {
    if (bridgeMode === 'gateway' && showSettings) {
      setShowSettings(false)
    }
  }, [bridgeMode, showSettings])

  // Close Bridge Settings modal on Escape
  useEffect(() => {
    if (!showSettings) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowSettings(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [showSettings])

  const handleSpeedTierChange = (tier: SpeedTier) => {
    const normalized = normalizeBridgeSpeedTier(tier)
    setSpeedTier(normalized)
    setBridgeMode('direct')
    updateWalletSettings({ bridgeSpeedTier: normalized })
  }

  // Wallet & mode-aware universes for source and destination selectors
  const walletSourceUniverse = useMemo(
    () =>
      getWalletSupportedChains({
        surface: 'bridge',
        authSource,
        mode: bridgeMode,
        side: 'source',
        isTestnet,
      }),
    [authSource, bridgeMode, isTestnet]
  )

  const walletDestUniverse = useMemo(
    () =>
      getWalletSupportedChains({
        surface: 'bridge',
        authSource,
        mode: bridgeMode,
        side: 'destination',
        isTestnet,
      }),
    [authSource, bridgeMode, isTestnet]
  )

  const initialSelectableChain = useMemo(() => {
    const canonical = initialSourceChain ? resolveCanonicalChainKey(initialSourceChain) : ''
    return isBridgeSelectableChain(canonical, networkMode) && walletSourceUniverse.includes(canonical)
      ? canonical
      : ''
  }, [initialSourceChain, networkMode, walletSourceUniverse])

  const initialSourceSeed = resolveInitialBridgeSourceChain({
    initialSelectableChain,
    authSource,
    currentChainId,
    networkMode,
    walletSourceUniverse,
    fallbackChainKey: defaultArcKey,
  })

  const [sourceChain, setSourceChain] = useState(() =>
    resolveWalletSupportedChain(initialSourceSeed, walletSourceUniverse, defaultArcKey)
  )
  const [destChain, setDestChain] = useState(() => {
    const preferredDest =
      initialSourceSeed && initialSourceSeed !== defaultArcKey
        ? defaultArcKey
        : defaultPartnerKey
    return resolveWalletSupportedChain(
      preferredDest,
      walletDestUniverse.filter((c) => c !== (initialSourceSeed || defaultArcKey)),
      preferredDest
    )
  })

  useEffect(() => {
    if (!initialSourceChain) return
    if (!initialSelectableChain) {
      const nextSrc = resolveWalletSupportedChain(defaultArcKey, walletSourceUniverse, defaultArcKey)
      const nextDst = resolveWalletSupportedChain(
        defaultPartnerKey,
        walletDestUniverse.filter((c) => c !== nextSrc),
        defaultPartnerKey
      )
      setSourceChain(nextSrc)
      setDestChain(nextDst)
      return
    }
    setSourceChain(initialSelectableChain)
    const targetDest = initialSelectableChain === defaultArcKey ? defaultPartnerKey : defaultArcKey
    setDestChain(
      resolveWalletSupportedChain(
        targetDest,
        walletDestUniverse.filter((c) => c !== initialSelectableChain),
        targetDest
      )
    )
  }, [
    initialSourceChain,
    initialChainNonce,
    initialSelectableChain,
    walletSourceUniverse,
    walletDestUniverse,
    defaultArcKey,
    defaultPartnerKey,
  ])

  // Clamp sourceChain and destChain whenever connected wallet, bridge mode, or network mode changes
  useEffect(() => {
    const validSource = resolveWalletSupportedChain(sourceChain, walletSourceUniverse, defaultArcKey)
    if (validSource !== sourceChain) {
      setSourceChain(validSource)
    }
    const destCandidates = walletDestUniverse.filter((c) => c !== validSource)
    const fallbackDest = validSource === defaultArcKey ? defaultPartnerKey : defaultArcKey
    const validDest = resolveWalletSupportedChain(destChain, destCandidates, fallbackDest)
    if (validDest !== destChain) {
      setDestChain(validDest)
    }
  }, [sourceChain, destChain, walletSourceUniverse, walletDestUniverse, defaultArcKey, defaultPartnerKey])

  const [amount, setAmount] = useState('')
  const [recipient, setRecipient] = useState('')

  // Chain selection modals
  const [showSourceChainModal, setShowSourceChainModal] = useState(false)
  const [showDestChainModal, setShowDestChainModal] = useState(false)

  // Token selection
  const [selectedToken, setSelectedToken] = useState<SupportedBridgeToken>('USDC')
  const [showTokenModal, setShowTokenModal] = useState(false)

  const isValidEvmAddress = (addr: string): boolean => /^0x[a-fA-F0-9]{40}$/.test(addr)

  const isUcwDirect = bridgeMode === 'direct' && authSource === 'ucw'
  const canBridgeNonUsdc = bridgeMode === 'direct'
  const isSourceEthAutoWrap =
    canBridgeNonUsdc && authSource !== 'ucw' && canAutoWrapEth(sourceChain)
  const isCctpxRoute =
    bridgeMode === 'direct' &&
    (selectedToken === 'WETH' || selectedToken === 'ETH' || selectedToken === 'cirBTC')
  const isUcwCctpxRoute =
    isUcwDirect && getUcwBridgeMechanism(selectedToken) === 'cctpx'

  const isCurrentBridgeRouteSupported = isUcwDirect
    ? isUcwBridgeRouteSupported(selectedToken, sourceChain, destChain)
    : isBridgeRouteSupported(selectedToken, sourceChain, destChain)

  const {
    targetChain: bridgeTargetChain,
    isWrongChain: isWrongBridgeChain,
    isSwitching: isSwitchingBridgeChain,
    triggerSwitch: triggerBridgeSwitch,
  } = useChainMismatchGuard({
    targetChain: sourceChain,
    enabled: authSource === 'evm',
  })

  useEffect(() => {
    if (!canBridgeNonUsdc && selectedToken !== 'USDC') {
      setSelectedToken('USDC')
    } else if (selectedToken === 'ETH' && !isSourceEthAutoWrap) {
      setSelectedToken('WETH')
    } else if (!isCurrentBridgeRouteSupported && selectedToken !== 'USDC') {
      setSelectedToken('USDC')
    }
  }, [canBridgeNonUsdc, isSourceEthAutoWrap, isCurrentBridgeRouteSupported, selectedToken])

  const recipientIsValid = useMemo(() => {
    if (!recipient) return false
    return isValidEvmAddress(recipient)
  }, [recipient])

  const { walletBalances, refetch: refetchWalletBalances } =
    useWalletTestnetBalances(connectedAddress, { networkMode })
  const { balances: gatewayBalances, refresh: refreshGatewayBalances } =
    useGatewayBalance(connectedAddress, networkMode)

  const sourceWalletBalance = walletBalances[sourceChain]?.usdc || '0.00'
  const sourceGatewayBalance =
    gatewayBalances.find((b) => b.chainKey === sourceChain)?.balance || '0.00'

  const isUsdc = selectedToken === 'USDC'
  const deliveredTokenSymbol = selectedToken === 'ETH' ? 'WETH' : selectedToken
  const deliveredTokenIcon = TOKEN_ICON_MAP[deliveredTokenSymbol] || UsdcIcon
  const tokenDecimals = selectedToken === 'WETH' || selectedToken === 'ETH' ? 18 : selectedToken === 'cirBTC' ? 8 : 6

  const activeBalance = useMemo(() => {
    if (selectedToken === 'USDC') {
      return bridgeMode === 'direct' ? sourceWalletBalance : sourceGatewayBalance
    }
    if (selectedToken === 'EURC') return walletBalances[sourceChain]?.eurc || '0.00'
    if (selectedToken === 'WETH') return walletBalances[sourceChain]?.weth || '0.0000'
    if (selectedToken === 'ETH') return walletBalances[sourceChain]?.nativeAmount || '0.0000'
    if (selectedToken === 'cirBTC') return walletBalances[sourceChain]?.cirbtc || '0.00000'
    return '0.00'
  }, [selectedToken, bridgeMode, sourceWalletBalance, sourceGatewayBalance, walletBalances, sourceChain])

  const isTokenAvailableOnSource = (symbol: string) =>
    canUcwBridgeTokenFrom(sourceChain, symbol)

  const supportedBridgeTokenDescriptors = useMemo(
    () =>
      getChainSupportedTokens({
        surface: 'bridge',
        chainKey: sourceChain,
        destChainKey: destChain,
        authSource,
        mode: bridgeMode,
        canAutoWrapEth: isSourceEthAutoWrap,
      }),
    [sourceChain, destChain, authSource, bridgeMode, isSourceEthAutoWrap]
  )

  useEffect(() => {
    if (supportedBridgeTokenDescriptors.length === 0) return
    const resolved = resolveSupportedToken(selectedToken, supportedBridgeTokenDescriptors, 'USDC')
    if (resolved !== selectedToken) {
      setSelectedToken(resolved as SupportedBridgeToken)
    }
  }, [supportedBridgeTokenDescriptors, selectedToken])

  const availableBridgeTokens = useMemo<TokenItem[]>(() => {
    return supportedBridgeTokenDescriptors.map((descriptor) => {
      const sym = descriptor.symbol
      const icon =
        sym === 'ETH'
          ? TOKEN_ICON_MAP.ETH || TOKEN_ICON_MAP.WETH
          : TOKEN_ICON_MAP[sym] || UsdcIcon
      const balance =
        sym === 'USDC'
          ? bridgeMode === 'gateway'
            ? sourceGatewayBalance
            : sourceWalletBalance
          : sym === 'EURC'
            ? walletBalances[sourceChain]?.eurc || '0.00'
            : sym === 'WETH'
              ? walletBalances[sourceChain]?.weth || '0.0000'
              : sym === 'ETH'
                ? walletBalances[sourceChain]?.nativeAmount || '0.0000'
                : sym === 'cirBTC'
                  ? walletBalances[sourceChain]?.cirbtc || '0.00000'
                  : '0.00'

      return {
        symbol: sym,
        name: descriptor.name,
        icon,
        balance,
      }
    })
  }, [
    supportedBridgeTokenDescriptors,
    bridgeMode,
    sourceGatewayBalance,
    sourceWalletBalance,
    walletBalances,
    sourceChain,
  ])

  const [gatewayFeeQuoteState, setGatewayFeeQuoteState] = useState<{
    status: 'idle' | 'loading' | 'ready' | 'unavailable'
    quote: GatewayFeeQuote | null
  }>({ status: 'idle', quote: null })
  const [gatewayQuoteRetryNonce, setGatewayQuoteRetryNonce] = useState(0)

  // Live Circle Gateway `/v1/estimate` quote (single source of truth; no hardcoded per-chain fee table).
  useEffect(() => {
    if ((!isOpen && !isInline) || bridgeMode !== 'gateway' || sourceChain === destChain) {
      setGatewayFeeQuoteState({ status: 'idle', quote: null })
      return
    }
    let cancelled = false
    const controller = new AbortController()
    setGatewayFeeQuoteState({ status: 'loading', quote: null })

    const parsed = amount ? parseFloat(amount) : 0
    const probeAmount =
      Number.isFinite(parsed) && parsed > 0
        ? amount
        : parseFloat(activeBalance) > 0
          ? activeBalance
          : '0.01'
    const delayMs = Number.isFinite(parsed) && parsed > 0 ? 250 : 0

    const timer = setTimeout(async () => {
      const quote = await quoteGatewayBridgeFee({
        sourceChain,
        destinationChain: destChain,
        amount: probeAmount,
        account: connectedAddress,
        recipient: recipient || connectedAddress,
        useForwarder: authSource === 'ucw',
        mode: networkMode,
        signal: controller.signal,
      })
      if (cancelled) return
      if (quote) {
        setGatewayFeeQuoteState({ status: 'ready', quote })
      } else {
        setGatewayFeeQuoteState({ status: 'unavailable', quote: null })
      }
    }, delayMs)

    return () => {
      cancelled = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [
    isOpen,
    isInline,
    bridgeMode,
    sourceChain,
    destChain,
    amount,
    activeBalance,
    connectedAddress,
    recipient,
    authSource,
    networkMode,
    gatewayQuoteRetryNonce,
  ])

  const liveGatewayQuote = bridgeMode === 'gateway' ? gatewayFeeQuoteState.quote : null
  const isGatewayQuoteLoading =
    bridgeMode === 'gateway' &&
    sourceChain !== destChain &&
    (gatewayFeeQuoteState.status === 'idle' || gatewayFeeQuoteState.status === 'loading')
  const isGatewayQuoteUnavailable =
    bridgeMode === 'gateway' &&
    sourceChain !== destChain &&
    gatewayFeeQuoteState.status === 'unavailable'

  const bridgeFeeConfig = getBridgeCustomFeeConfig(networkMode)
  const platformFeeAmount = isUsdc ? getBridgePlatformFeeValue(amount, networkMode) : 0
  const platformFeeCharged = isUsdc && isBridgePlatformFeeCharged({ bridgeMode, authSource, networkMode })
  const parsedAmount = amount ? parseFloat(amount) : 0
  const requiredDebit =
    parsedAmount > 0
      ? parsedAmount +
        (platformFeeCharged ? platformFeeAmount : 0) +
        (liveGatewayQuote ? liveGatewayQuote.minRequiredFeeUsdc : 0)
      : 0
  const isInsufficient =
    bridgeMode === 'gateway'
      ? liveGatewayQuote
        ? isGatewayBalanceInsufficient(amount, activeBalance, liveGatewayQuote.minRequiredFeeUnits)
        : false
      : parsedAmount > 0
        ? requiredDebit > parseFloat(activeBalance)
        : false
  const isGatewayBalanceBelowFee =
    bridgeMode === 'gateway' &&
    liveGatewayQuote !== null &&
    parseUsdcUnits(activeBalance) < liveGatewayQuote.minRequiredFeeUnits
  const gatewayMaxSendable =
    liveGatewayQuote !== null ? maxUsdcAfterFee(activeBalance, liveGatewayQuote.maxFeeUnits) : '0'

  // EVM Direct Bridge leaves source gas to the wallet at signing; only UCW adjusts source gas priority.
  const sourceGasTier: SpeedTier = authSource === 'ucw' ? speedTier : 'standard'

  const [bridgePhase, setBridgePhase] = useState<'wrapping' | 'executing' | null>(null)
  const isTransferring = bridgePhase === 'executing'
  const isWrapping = bridgePhase === 'wrapping'

  const deliveryHandlesRef = useRef<BridgeDeliveryHandle[]>([])
  const stopTrackedDeliveries = useCallback(() => {
    for (const handle of deliveryHandlesRef.current) handle.cancel()
    deliveryHandlesRef.current = []
  }, [])

  const trackDelivery = useCallback(
    (key: string, runner: (signal: AbortSignal) => Promise<void>) => {
      const handle = trackBridgeDelivery(key, runner)
      if (!handle.alreadyTracked) deliveryHandlesRef.current.push(handle)
      return handle
    },
    []
  )
  const [isUnwrappingLegacy, setIsUnwrappingLegacy] = useState(false)
  const [successReceipt, setSuccessReceipt] = useState<any>(null)
  const [isBridgePending, setIsBridgePending] = useState(false)
  const [pendingStageLabel, setPendingStageLabel] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isCanceledError, setIsCanceledError] = useState(false)

  const inFlightTransferRef = useRef(false)
  const estimateSeqRef = useRef(0)
  const estimateAdapterRef = useRef<{ provider: any; chain: string; adapter: any } | null>(null)
  const getEstimateAdapter = useCallback(async (prov: any, chain: string) => {
    const cached = estimateAdapterRef.current
    if (cached && cached.provider === prov && cached.chain === chain) return cached.adapter
    const adapter = await createViemAdapter(prov)
    estimateAdapterRef.current = { provider: prov, chain, adapter }
    return adapter
  }, [])

  const [estimatedFee, setEstimatedFee] = useState<string | null>(null)
  const [feeQuoteStatus, setFeeQuoteStatus] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>('idle')
  const [feeRetryNonce, setFeeRetryNonce] = useState(0)
  const feeAutoRetriesRef = useRef(0)
  const [estimatedSourceGas, setEstimatedSourceGas] = useState<string | null>(null)
  const [cctpxRelayerFee, setCctpxRelayerFee] = useState<string | null>(null)
  const [liveEta, setLiveEta] = useState<BridgeEtaPayload | null>(null)

  // Live dynamic native-gas reserve for Direct CCTP when the bridged asset itself pays
  // source gas (Arc USDC or native ETH auto-wrap). Replaces static 0.01 USDC / 0.002 ETH floors.
  const needsDirectNativeGasReserve =
    bridgeMode === 'direct' && ((isArcChain(sourceChain) && isUsdc) || selectedToken === 'ETH')
  const directReserveKey = `${sourceChain}:${sourceGasTier}:${selectedToken}:${cctpxRelayerFee ?? ''}`
  const [directNativeGasReserveState, setDirectNativeGasReserveState] = useState<{
    key: string
    status: 'idle' | 'loading' | 'ready' | 'unavailable'
    reserve: number | null
    reserveUnits: bigint
    nativeDecimals: number
  }>({ key: '', status: 'idle', reserve: null, reserveUnits: 0n, nativeDecimals: 18 })
  const [isResolvingBridgeMax, setIsResolvingBridgeMax] = useState(false)
  const [maxReserveNotice, setMaxReserveNotice] = useState<string | null>(null)

  const computeBridgeReserveFromLiveGas = useCallback(
    (liveGas: number) => {
      const nativeDecimals = CHAIN_NATIVE_MAP[sourceChain]?.decimals ?? 18
      const gasScale = Math.min(nativeDecimals, 18)
      const gasUnits = parseFlooredUnits(liveGas.toFixed(gasScale), nativeDecimals)
      const relayerEth =
        selectedToken === 'ETH' && cctpxRelayerFee ? parseFloat(cctpxRelayerFee) : 0
      const extraRelayerUnits =
        Number.isFinite(relayerEth) && relayerEth > 0
          ? parseFlooredUnits(relayerEth.toFixed(gasScale), nativeDecimals)
          : 0n
      const reserveUnits =
        applyReserveMargin(gasUnits, GAS_RESERVE_POLICIES.bridgeDirect.marginBps) +
        extraRelayerUnits
      return {
        reserve: Number(formatUnits(reserveUnits, nativeDecimals)),
        reserveUnits,
        nativeDecimals,
      }
    },
    [sourceChain, selectedToken, cctpxRelayerFee]
  )

  useEffect(() => {
    setMaxReserveNotice(null)
    if ((!isOpen && !isInline) || !needsDirectNativeGasReserve) {
      setDirectNativeGasReserveState({ key: directReserveKey, status: 'idle', reserve: null, reserveUnits: 0n, nativeDecimals: 18 })
      return
    }
    let cancelled = false
    setDirectNativeGasReserveState({ key: directReserveKey, status: 'loading', reserve: null, reserveUnits: 0n, nativeDecimals: 18 })

    estimateLiveSourceGasFee({
      sourceChain,
      speedTier: sourceGasTier,
      extraGasUnits: selectedToken === 'ETH' ? ESTIMATED_ETH_WRAP_GAS : 0,
    })
      .then((liveGas) => {
        if (cancelled) return
        if (liveGas !== null && liveGas > 0) {
          setDirectNativeGasReserveState({
            key: directReserveKey,
            status: 'ready',
            ...computeBridgeReserveFromLiveGas(liveGas),
          })
        } else {
          setDirectNativeGasReserveState({ key: directReserveKey, status: 'unavailable', reserve: null, reserveUnits: 0n, nativeDecimals: 18 })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDirectNativeGasReserveState({ key: directReserveKey, status: 'unavailable', reserve: null, reserveUnits: 0n, nativeDecimals: 18 })
        }
      })

    return () => {
      cancelled = true
    }
  }, [isOpen, isInline, needsDirectNativeGasReserve, directReserveKey, sourceChain, sourceGasTier, selectedToken, computeBridgeReserveFromLiveGas])

  const isDirectReserveCurrent =
    directNativeGasReserveState.key === directReserveKey &&
    directNativeGasReserveState.status === 'ready'

  const directNativeGasReserve =
    needsDirectNativeGasReserve && isDirectReserveCurrent
      ? directNativeGasReserveState.reserve ?? 0
      : 0

  const amountReserves = {
    platformFeeUsdc: platformFeeCharged ? getBridgePlatformFeeValue(activeBalance, networkMode) : 0,
    gatewayMaxFeeUsdc: liveGatewayQuote ? liveGatewayQuote.maxFeeUsdc : 0,
    nativeGasReserveUsdc: directNativeGasReserve,
  }

  useEffect(() => {
    if ((!isOpen && !isInline) || !sourceChain || !destChain || sourceChain === destChain) {
      setLiveEta(null)
      return
    }
    const controller = new AbortController()
    const speed: 'FAST' | 'SLOW' = speedTier === 'standard' ? 'SLOW' : 'FAST'
    setLiveEta(null)
    void fetchBridgeEta({
      mode: bridgeMode,
      speed,
      sourceChain,
      destChain,
      signal: controller.signal,
    }).then((eta) => {
      if (!controller.signal.aborted) setLiveEta(eta)
    })
    return () => controller.abort()
  }, [isOpen, isInline, bridgeMode, speedTier, sourceChain, destChain])

  const isDirectCctpQuoteLoading =
    bridgeMode === 'direct' &&
    !isCctpxRoute &&
    sourceChain !== destChain &&
    parsedAmount > 0 &&
    (feeQuoteStatus === 'idle' || feeQuoteStatus === 'loading')
  const liveDeductedFee =
    bridgeMode === 'direct' && !isCctpxRoute && estimatedFee !== null
      ? parseFloat(estimatedFee)
      : Number.NaN
  const isAmountBelowEstimatedFee =
    Number.isFinite(liveDeductedFee) &&
    liveDeductedFee > 0 &&
    parsedAmount > 0 &&
    parsedAmount <= liveDeductedFee

  const resetFormInputs = useCallback(() => {
    inFlightTransferRef.current = false
    estimateSeqRef.current += 1
    estimateAdapterRef.current = null
    setAmount('')
    setRecipient('')
    setSelectedToken('USDC')
    setBridgePhase(null)
    setSuccessReceipt(null)
    setIsBridgePending(false)
    setPendingStageLabel(null)
    setError(null)
    setIsCanceledError(false)
    setEstimatedFee(null)
    setFeeQuoteStatus('idle')
    feeAutoRetriesRef.current = 0
    setEstimatedSourceGas(null)
    setCctpxRelayerFee(null)
    stopTrackedDeliveries()
  }, [stopTrackedDeliveries])

  useClearOnWalletDisconnect(resetFormInputs)

  useEffect(() => {
    if (!connectedAddress) {
      resetFormInputs()
    }
  }, [connectedAddress, resetFormInputs])

  useEffect(() => {
    // Without a wallet the form is cleared, so the card waits for one.
    if (!bridgePrefill || !connectedAddress) return
    onBridgePrefillConsumed?.()
    if (inFlightTransferRef.current || bridgePhase !== null) return
    const problem = bridgePrefillProblem(bridgePrefill, { networkMode, authSource })
    // Same as "Bridge again": a delivery that is still being followed keeps its tracker.
    setSuccessReceipt(null)
    setIsBridgePending(false)
    setPendingStageLabel(null)
    setIsCanceledError(false)
    setError(problem ?? null)
    if (problem) {
      setAmount('')
      setRecipient('')
      return
    }
    setBridgeMode('direct')
    setSourceChain(bridgePrefill.sourceChain)
    setDestChain(bridgePrefill.destChain)
    setSelectedToken(bridgePrefill.token)
    setAmount(bridgePrefill.amount ?? '')
    // A passkey account may not exist on the other network, so its owner writes the recipient.
    setRecipient(bridgePrefill.recipient ?? (authSource === 'passkey' ? '' : connectedAddress))
  }, [bridgePrefill, onBridgePrefillConsumed, connectedAddress, bridgePhase, networkMode, authSource])

  useEffect(() => {
    if (!isOpen) stopTrackedDeliveries()
  }, [isOpen, stopTrackedDeliveries])

  useEffect(() => () => stopTrackedDeliveries(), [stopTrackedDeliveries])

  useEffect(() => {
    if (isOpen) {
      setBridgePhase(null)
      setSuccessReceipt(null)
      setIsBridgePending(false)
      setPendingStageLabel(null)
      setError(null)
      setIsCanceledError(false)
      setEstimatedFee(null)
    }
  }, [isOpen])

  useEffect(() => {
    if (isOpen && connectedAddress) {
      void syncPendingBridgeDeliveries(connectedAddress)
    }
  }, [isOpen, connectedAddress])

  // Reset automatic retry counter whenever quote inputs change
  useEffect(() => {
    feeAutoRetriesRef.current = 0
  }, [amount, sourceChain, destChain, bridgeMode, speedTier, selectedToken, authSource])

  // Auto-retry once the Circle rate-limit backoff window elapses so `—` upgrades live
  useEffect(() => {
    if (
      feeQuoteStatus !== 'unavailable' ||
      isTransferring ||
      bridgeMode === 'gateway' ||
      isCctpxRoute ||
      !amount ||
      parseFloat(amount) <= 0 ||
      feeAutoRetriesRef.current >= 2
    ) {
      return
    }
    const retryTimer = setTimeout(() => {
      feeAutoRetriesRef.current += 1
      setFeeRetryNonce((n) => n + 1)
    }, RATE_LIMIT_BACKOFF_MS + 500)
    return () => clearTimeout(retryTimer)
  }, [feeQuoteStatus, isTransferring, bridgeMode, isCctpxRoute, amount])

  // Debounced fee estimation
  useEffect(() => {
    if (isTransferring) return

    setEstimatedFee(null)
    setEstimatedSourceGas(null)
    setCctpxRelayerFee(null)

    if (!amount || parseFloat(amount) <= 0) {
      setFeeQuoteStatus('idle')
      return
    }

    if (bridgeMode === 'gateway') {
      setFeeQuoteStatus('ready')
      return
    }

    setFeeQuoteStatus(isCctpxRoute ? 'ready' : 'loading')

    let isMounted = true
    const seq = ++estimateSeqRef.current
    const isCurrent = () => isMounted && estimateSeqRef.current === seq
    const nativeInfo = CHAIN_NATIVE_MAP[sourceChain]
    const nativeSymbol = nativeInfo?.symbol || 'ETH'
    const extraWrapGas = selectedToken === 'ETH' ? ESTIMATED_ETH_WRAP_GAS : 0
    const cctpxQuoteToken = selectedToken === 'ETH' ? 'WETH' : selectedToken
    const quoteCctpxRelayer = () =>
      quoteUcwCctpxRelayerFee({
        tokenSymbol: cctpxQuoteToken,
        amount,
        sourceChain,
        destChain,
        recipientAddress: recipient || connectedAddress,
        speed: speedTier === 'standard' ? 'SLOW' : 'FAST',
      })
        .then((quote) => quote.feeAmount)
        .catch((feeErr: any) => {
          bridgeLog.debug('CCTP-X fee quote unavailable:', feeErr?.message || feeErr)
          return null
        })

    const applyFeeResult = (fee: string | null) => {
      if (!isCurrent()) return
      setEstimatedFee(fee)
      if (fee !== null) {
        feeAutoRetriesRef.current = 0
        setFeeQuoteStatus('ready')
      } else {
        setFeeQuoteStatus('unavailable')
      }
    }

    const estimateViaAppKit = async (adapter: any): Promise<boolean> => {
      const cost = await estimateBridgeCost({
        fromChain: sourceChain,
        toChain: destChain,
        amount,
        token: selectedToken,
        sourceAdapter: adapter,
        recipientAddress: recipient || connectedAddress,
        useForwarder: true,
        transferSpeed: speedTier === 'standard' ? 'SLOW' : 'FAST',
        ...(platformFeeCharged && {
          customFee: {
            value: formatFeeDecimals(platformFeeAmount),
            recipientAddress: getBridgeFeeRecipient(sourceChain, networkMode),
          },
        }),
      })
      const sourceGasRaw = sumBridgeSourceGasFee(
        cost?.gasFees as any,
        sourceChain,
        nativeInfo?.decimals ?? 18
      )
      const sourceGasValue =
        sourceGasRaw !== null && sourceGasRaw > 0
          ? selectedToken === 'ETH'
            ? sourceGasRaw * (1 + ESTIMATED_ETH_WRAP_GAS / ESTIMATED_CCTP_BURN_GAS)
            : sourceGasRaw
          : await estimateLiveSourceGasFee({
              sourceChain,
              speedTier: sourceGasTier,
              extraGasUnits: extraWrapGas,
            })

      if (isCurrent() && sourceGasValue !== null && sourceGasValue > 0) {
        setEstimatedSourceGas(formatSourceGasAmount(sourceGasValue, nativeSymbol))
      }

      if (isCctpxRoute) {
        const nativeRelayerFromSdk = sumBridgeNativeRelayerFees(cost?.fees as any, nativeSymbol)
        const relayerFee =
          nativeRelayerFromSdk > 0
            ? formatFeeDecimals(nativeRelayerFromSdk, 8)
            : await quoteCctpxRelayer()
        if (isCurrent()) {
          setEstimatedFee('0.00')
          setFeeQuoteStatus('ready')
          setCctpxRelayerFee(relayerFee)
        }
        return true
      }

      // Preserve a valid 0.00 deduction when App Kit returns a well-formed `cost.fees` array.
      if (Array.isArray(cost?.fees)) {
        const totalFeeInToken = sumBridgeDeductedFees(cost.fees as any, selectedToken)
        applyFeeResult(formatFeeDecimals(totalFeeInToken))
        return true
      }
      return false
    }

    const getEstimation = async () => {
      try {
        if (authSource === 'ucw') {
          const liveGasPromise = estimateLiveSourceGasFee({ sourceChain, speedTier })
          if (isUcwCctpxRoute) {
            const [relayerFee, liveGas] = await Promise.all([quoteCctpxRelayer(), liveGasPromise])
            if (isCurrent()) {
              setEstimatedFee('0.00')
              setFeeQuoteStatus('ready')
              setCctpxRelayerFee(relayerFee)
              if (liveGas !== null) setEstimatedSourceGas(formatSourceGasAmount(liveGas, nativeSymbol))
            }
            return
          }

          // For Mainnet EURC on UCW, IRIS has no EURC fee endpoint — use a read-only App Kit adapter.
          if (selectedToken === 'EURC') {
            const roAdapter = await createReadOnlyEstimateAdapter(
              sourceChain,
              connectedAddress || recipient
            )
            if (roAdapter) {
              const handled = await estimateViaAppKit(roAdapter).catch(() => false)
              if (handled) return
            }
          }

          const [ucwFee, liveGas] = await Promise.all([
            quoteUcwDirectBridgeFee(speedTier, sourceChain, destChain, amount, selectedToken),
            liveGasPromise,
          ])
          if (isCurrent() && liveGas !== null) {
            setEstimatedSourceGas(formatSourceGasAmount(liveGas, nativeSymbol))
          }
          applyFeeResult(ucwFee)
          return
        }

        if (provider) {
          const adapter = await getEstimateAdapter(provider, sourceChain)
          const handled = await estimateViaAppKit(adapter)
          if (handled) return
          const fallbackFee = await quoteDirectCctpFee(
            speedTier,
            sourceChain,
            destChain,
            amount,
            selectedToken
          )
          applyFeeResult(fallbackFee)
          return
        }

        // Disconnected / provider-less preview
        if (selectedToken === 'EURC') {
          const roAdapter = await createReadOnlyEstimateAdapter(sourceChain, recipient)
          if (roAdapter) {
            const handled = await estimateViaAppKit(roAdapter).catch(() => false)
            if (handled) return
          }
        }

        const liveGas = await estimateLiveSourceGasFee({
          sourceChain,
          speedTier: sourceGasTier,
          extraGasUnits: extraWrapGas,
        })
        if (isCurrent() && liveGas !== null) {
          setEstimatedSourceGas(formatSourceGasAmount(liveGas, nativeSymbol))
        }
        if (isCctpxRoute) {
          const relayerFee = await quoteCctpxRelayer()
          if (isCurrent()) {
            setEstimatedFee('0.00')
            setFeeQuoteStatus('ready')
            setCctpxRelayerFee(relayerFee)
          }
        } else {
          const fee = await quoteDirectCctpFee(speedTier, sourceChain, destChain, amount, selectedToken)
          applyFeeResult(fee)
        }
      } catch (err) {
        if (isCurrent()) {
          const liveGas = await estimateLiveSourceGasFee({
            sourceChain,
            speedTier: sourceGasTier,
            extraGasUnits: extraWrapGas,
          })
          if (isCurrent() && liveGas !== null) {
            setEstimatedSourceGas(formatSourceGasAmount(liveGas, nativeSymbol))
          }
          if (isCctpxRoute) {
            const relayerFee = await quoteCctpxRelayer()
            if (isCurrent()) {
              setEstimatedFee('0.00')
              setFeeQuoteStatus('ready')
              setCctpxRelayerFee(relayerFee)
            }
          } else {
            const fee = await quoteDirectCctpFee(speedTier, sourceChain, destChain, amount, selectedToken)
            applyFeeResult(fee)
          }
        }
      }
    }

    const timer = setTimeout(getEstimation, feeRetryNonce > 0 ? 0 : 400)
    return () => {
      isMounted = false
      clearTimeout(timer)
    }
  }, [
    amount,
    sourceChain,
    destChain,
    bridgeMode,
    speedTier,
    sourceGasTier,
    platformFeeCharged,
    provider,
    recipient,
    connectedAddress,
    isTransferring,
    platformFeeAmount,
    authSource,
    selectedToken,
    isCctpxRoute,
    isUcwCctpxRoute,
    getEstimateAdapter,
    networkMode,
    feeRetryNonce,
  ])

  const attachChainBalance = useCallback(
    (chainKey: string, side: 'source' | 'destination') => {
      const base = {
        chain: chainKey,
        name: getChainDisplayName(chainKey),
      }
      if (!connectedAddress) return base

      if (bridgeMode === 'gateway' && selectedToken === 'USDC' && side === 'source') {
        const gwItem = gatewayBalances.find((b) => b.chainKey === chainKey)
        if (!gwItem || gwItem.status === 'loading') return base
        return {
          ...base,
          balance: formatDynamicAmount(gwItem.balance, { maxDecimals: 4 }),
          balanceSymbol: 'USDC',
        }
      }

      const bal = walletBalances[chainKey]
      if (!bal || bal.loading) return base

      const nativeSym = CHAIN_NATIVE_MAP[chainKey]?.symbol || bal.nativeSymbol
      let rawBal: string | undefined
      let resolvedSymbol: string = selectedToken

      if (selectedToken === 'USDC') {
        rawBal = getTokenAddress(chainKey, 'USDC') || isArcChain(chainKey) ? bal.usdc : undefined
      } else if (selectedToken === 'EURC') {
        rawBal = getTokenAddress(chainKey, 'EURC') ? bal.eurc : undefined
      } else if (selectedToken === 'cirBTC') {
        rawBal = getTokenAddress(chainKey, 'cirBTC') ? bal.cirbtc : undefined
      } else if (selectedToken === 'WETH') {
        rawBal = getTokenAddress(chainKey, 'WETH') ? bal.weth : undefined
      } else if (selectedToken === 'ETH') {
        if (nativeSym === 'ETH') {
          rawBal = bal.nativeAmount
          resolvedSymbol = 'ETH'
        } else if (getTokenAddress(chainKey, 'WETH')) {
          rawBal = bal.weth
          resolvedSymbol = 'WETH'
        }
      }

      if (rawBal === undefined) return base
      return {
        ...base,
        balance: formatDynamicAmount(rawBal, { maxDecimals: selectedToken === 'cirBTC' ? 5 : 4 }),
        balanceSymbol: resolvedSymbol,
      }
    },
    [connectedAddress, bridgeMode, selectedToken, gatewayBalances, walletBalances]
  )

  const sourceChainsList = useMemo(() => {
    return getWalletSupportedChains({
      surface: 'bridge',
      authSource,
      mode: bridgeMode,
      side: 'source',
      pairedChain: destChain,
      token: selectedToken,
      isTestnet,
    }).map((c) => attachChainBalance(c, 'source'))
  }, [authSource, bridgeMode, selectedToken, destChain, isTestnet, attachChainBalance])

  const destChainsList = useMemo(() => {
    return getWalletSupportedChains({
      surface: 'bridge',
      authSource,
      mode: bridgeMode,
      side: 'destination',
      pairedChain: sourceChain,
      token: selectedToken,
      isTestnet,
    }).map((c) => attachChainBalance(c, 'destination'))
  }, [authSource, bridgeMode, selectedToken, sourceChain, isTestnet, attachChainBalance])

  const handleSwapChains = () => {
    if (!walletSourceUniverse.includes(destChain) || !walletDestUniverse.includes(sourceChain)) {
      return
    }
    setSourceChain(destChain)
    setDestChain(sourceChain)
    setError(null)
    setIsCanceledError(false)
  }

  const handleUnwrapLegacyWeth = async () => {
    const legacyBal = walletBalances['Ethereum_Sepolia']?.legacyWeth
    if (!legacyBal || parseFloat(legacyBal) <= 0) return
    setIsUnwrappingLegacy(true)
    setError(null)
    try {
      const activeProvider =
        provider ||
        (typeof window !== 'undefined' ? (window as any).ethereum : undefined)
      if (!activeProvider) throw new Error('No wallet provider available.')
      await unwrapWeth({
        provider: activeProvider,
        chainKey: 'Ethereum_Sepolia',
        amount: legacyBal,
        wethAddress: LEGACY_SEPOLIA_WETH,
        fromAddress: connectedAddress,
      })
      await refetchWalletBalances()
    } catch (err: any) {
      bridgeLog.error('Failed to unwrap legacy WETH:', err)
      const normalized = normalizeAppError(err)
      setError(normalized.message)
    } finally {
      setIsUnwrappingLegacy(false)
    }
  }

  const handleTransfer = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    if (inFlightTransferRef.current) return
    inFlightTransferRef.current = true
    try {
      setError(null)
    setIsCanceledError(false)
    setSuccessReceipt(null)

    if (isWrongBridgeChain) {
      const res = await triggerBridgeSwitch()
      if (!res.success) {
        setIsCanceledError(Boolean(res.isCanceled))
        setError(
          res.error ||
            `Failed to switch to ${bridgeTargetChain?.name || getChainDisplayName(sourceChain)}.`
        )
      }
      return
    }

    const targetRecipient = recipient.trim()
    if (!targetRecipient) {
      setError('Please enter a recipient address')
      return
    }

    if (!recipientIsValid) {
      setError('Please enter a valid EVM recipient address (0x...)')
      return
    }

    const amt = parseFloat(amount)
    if (isNaN(amt) || amt <= 0) {
      setError('Please enter a valid amount')
      return
    }

    if (isDirectCctpQuoteLoading) {
      setError('Estimating live CCTP & forwarder fee. Please wait a moment before transferring.')
      return
    }

    if (isAmountBelowEstimatedFee) {
      setError(
        `Transfer amount must exceed the estimated CCTP & forwarder fee (${formatFeeDecimals(liveDeductedFee)} ${deliveredTokenSymbol}).`
      )
      return
    }

    if (sourceChain === destChain) {
      setError('Source and destination chains must be different')
      return
    }

    if (!isCurrentBridgeRouteSupported) {
      setError(
        `${selectedToken} cannot be bridged from ${getChainDisplayName(sourceChain)} to ${getChainDisplayName(destChain)}. Choose a supported route.`
      )
      return
    }

    if (isUcwDirect && !isTokenAvailableOnSource(selectedToken)) {
      setError(
        `${selectedToken} cannot be bridged from ${getChainDisplayName(sourceChain)} with a Circle wallet. Choose another token or network.`
      )
      return
    }

    if (bridgeMode === 'gateway' && !liveGatewayQuote) {
      setError('Circle Gateway fee estimate is unavailable. Wait for a live fee quote or retry before transferring.')
      return
    }

    if (isInsufficient) {
      setError(
        bridgeMode === 'direct'
          ? `Insufficient wallet balance! You have ${activeBalance} ${deliveredTokenSymbol} in your wallet on ${getChainDisplayName(
              sourceChain
            )}.`
          : isGatewayBalanceBelowFee && liveGatewayQuote
            ? `Balance (${sourceGatewayBalance} USDC) is below the estimated Gateway fee (~${formatFeeDecimals(liveGatewayQuote.minRequiredFeeUsdc)} USDC) on ${getChainDisplayName(sourceChain)}.`
            : `Insufficient Gateway balance on ${getChainDisplayName(sourceChain)}. Available: ${sourceGatewayBalance} USDC (required: ${amount} USDC + ~${formatFeeDecimals(liveGatewayQuote?.minRequiredFeeUsdc ?? 0)} USDC Gateway fee).`
      )
      return
    }

    if (authSource === 'ucw') {
      try {
        mapChainKeyToCircleBlockchain(sourceChain)
        if (bridgeMode === 'gateway') {
          mapChainKeyToCircleBlockchain(destChain)
        }
      } catch (chainErr) {
        setError(chainErr instanceof Error ? chainErr.message : String(chainErr))
        return
      }
    }

    setBridgePhase('executing')

    const broadcastId = addBroadcast({
      type: 'bridge',
      title: bridgeMode === 'direct' ? `Bridging ${selectedToken}...` : `Bridging ${selectedToken} via Gateway...`,
      status: 'pending',
      badgeText: 'Pending',
      details: {
        amount,
        tokenSymbol: deliveredTokenSymbol,
        tokenIcon: deliveredTokenIcon,
        sourceChain,
        destChain,
        bridgeMode,
        network: destChain,
        networkMode,
      },
    })

    let mintTxHash = ''
    let burnTxHash = ''
    let destExplorerUrl: string | undefined = undefined
    let sourceExplorerUrl: string | undefined = undefined
    let ucwChallengeId: string | undefined = undefined
    let gatewayTransferId: string | undefined = undefined
    let gatewayFeeText: string | undefined = undefined
    let gatewayForwarded = false
    let confirmedCctpReceivedAmount: string | undefined = undefined
    let ucwMaxFeeUnits: bigint | undefined = undefined

    try {
      if (authSource === 'ucw') {
        if (bridgeMode === 'gateway') {
          if (!signTypedData) {
            throw new Error('Wallet signature module is not initialized. Please refresh or re-authenticate.')
          }
          if (!executeUcwContract) {
            throw new Error('Wallet contract execution module is not initialized. Please refresh or re-authenticate.')
          }

          const gatewayUcwResult = await executeUcwGatewayTransfer({
            amount,
            sourceChain,
            destChain,
            recipientAddress: targetRecipient,
            connectedAddress,
            mode: networkMode,
            signTypedData,
            executeUcwContract,
            resolveChallengeTx: resolveUcwChallengeTx,
            onStepProgress: (step) => {
              if (step === 'checking_balance') {
                updateBroadcast(broadcastId, { title: 'Verifying Gateway Balance...', badgeText: 'Verifying' })
              } else if (step === 'preparing_wallet') {
                updateBroadcast(broadcastId, { title: 'Preparing Multi-Chain Wallet...', badgeText: 'Setup' })
              } else if (step === 'signing') {
                updateBroadcast(broadcastId, { title: 'Awaiting Authorization Signature...', badgeText: 'Authorize' })
              } else if (step === 'gateway_api') {
                updateBroadcast(broadcastId, { title: 'Processing Gateway Transfer...', badgeText: 'Gateway API' })
              } else if (step === 'forwarding') {
                updateBroadcast(broadcastId, { title: 'Circle is minting USDC...', badgeText: 'Forwarding' })
              } else if (step === 'minting') {
                updateBroadcast(broadcastId, { title: 'Circle is minting USDC...', badgeText: 'Minting' })
              }
            },
          })

          mintTxHash = gatewayUcwResult.mintTxHash || ''
          gatewayTransferId = gatewayUcwResult.transferId
          gatewayFeeText = gatewayUcwResult.gatewayFee
          gatewayForwarded = Boolean(gatewayUcwResult.forwarded)
          burnTxHash = ''
          sourceExplorerUrl = undefined
          destExplorerUrl = gatewayUcwResult.destExplorerUrl
          ucwChallengeId = gatewayUcwResult.challengeId
        } else if (getUcwBridgeMechanism(selectedToken) === 'cctpx') {
          if (!executeUcwContract) {
            throw new Error('Wallet contract execution module is not initialized. Please refresh or re-authenticate.')
          }

          const ucwCctpxResult = await executeUcwCctpxBridge({
            tokenSymbol: selectedToken,
            amount,
            sourceChain,
            destChain,
            recipientAddress: targetRecipient,
            connectedAddress,
            executeUcwContract,
            speed: speedTier === 'standard' ? 'SLOW' : 'FAST',
            feeLevel: speedTier === 'standard' ? 'MEDIUM' : 'HIGH',
            onStepProgress: (step) => {
              if (step === 'approving') {
                updateBroadcast(broadcastId, {
                  title: `Approving ${selectedToken} Allowance...`,
                  badgeText: 'Approving',
                })
              } else if (step === 'burning') {
                updateBroadcast(broadcastId, {
                  title: 'Initiating CCTP-X Bridge...',
                  badgeText: 'Bridging',
                })
              }
            },
          })

          burnTxHash = ucwCctpxResult.burnTxHash
          mintTxHash = ''
          sourceExplorerUrl = ucwCctpxResult.sourceExplorerUrl
          destExplorerUrl = undefined
          ucwChallengeId = ucwCctpxResult.challengeId
        } else {
          if (!executeUcwContract) {
            throw new Error('Wallet contract execution module is not initialized. Please refresh or re-authenticate.')
          }

          const ucwResult = await executeUcwBridgeTransfer({
            useForwarder: true,
            tokenSymbol: selectedToken,
            minFinalityThreshold: speedTier === 'standard' ? 2000 : 1000,
            feeLevel: speedTier === 'standard' ? 'MEDIUM' : 'HIGH',
            amount,
            sourceChain,
            destChain,
            recipientAddress: targetRecipient,
            connectedAddress,
            mode: networkMode,
            executeUcwContract,
            resolveChallengeTx: resolveUcwChallengeTx,
            onStepProgress: (step) => {
              if (step === 'approving') {
                updateBroadcast(broadcastId, {
                  title: `Approving ${selectedToken} Allowance...`,
                  badgeText: 'Approving',
                })
              } else if (step === 'burning') {
                updateBroadcast(broadcastId, {
                  title: 'Initiating CCTP Bridge...',
                  badgeText: 'Bridging',
                })
              }
            },
          })

          burnTxHash = ucwResult.burnTxHash
          mintTxHash = ''
          ucwMaxFeeUnits =
            ucwResult.maxFeeUnits && /^\d+$/.test(ucwResult.maxFeeUnits)
              ? BigInt(ucwResult.maxFeeUnits)
              : undefined
          sourceExplorerUrl = ucwResult.sourceExplorerUrl
          destExplorerUrl = undefined
          ucwChallengeId = ucwResult.challengeId
        }
      } else if (bridgeMode === 'direct') {
        if (!provider) throw new Error('No wallet provider available')

        const sourceChainDef = CHAIN_DEFS[sourceChain]
        if (sourceChainDef && typeof provider.request === 'function') {
          await ensureChain(provider, sourceChainDef)
        }

        if (selectedToken === 'ETH') {
          setBridgePhase('wrapping')
          updateBroadcast(broadcastId, {
            type: 'bridge',
            title: 'Wrapping ETH to WETH...',
            status: 'pending',
            badgeText: 'Wrapping',
            details: {
              amount,
              tokenSymbol: 'ETH',
              tokenIcon: TOKEN_ICON_MAP.ETH || UsdcIcon,
              sourceChain,
              destChain,
              bridgeMode,
              networkMode,
            },
          })

          try {
            await wrapEth({
              provider,
              chainKey: sourceChain,
              amount,
              fromAddress: connectedAddress,
            })
            bridgeLog.debug('ETH wrapped to WETH successfully.')
            refetchWalletBalances()
          } catch (wrapErr: any) {
            setBridgePhase(null)
            const normalized = normalizeAppError(wrapErr)
            setIsCanceledError(normalized.isCanceled)
            setError(normalized.message)
            updateBroadcast(broadcastId, {
              type: 'bridge',
              title: normalized.isCanceled ? 'ETH Wrapping Canceled' : 'ETH Wrapping Failed',
              status: normalized.isCanceled ? 'canceled' : 'failed',
              badgeText: normalized.isCanceled ? 'Canceled' : 'Failed',
              message: normalized.message,
            })
            return
          } finally {
            setBridgePhase((prev) => (prev === 'wrapping' ? 'executing' : prev))
          }
        }

        const adapter = await createViemAdapter(provider)
        const bridgeToken = selectedToken === 'ETH' ? 'WETH' : selectedToken

        const result: any = await executeBridge(
          {
            fromChain: sourceChain,
            toChain: destChain,
            amount,
            token: bridgeToken,
            sourceAdapter: adapter,
            recipientAddress: targetRecipient,
            useForwarder: true,
            transferSpeed: speedTier === 'standard' ? 'SLOW' : 'FAST',
            ...(platformFeeCharged && {
              customFee: {
                value: formatFeeDecimals(platformFeeAmount),
                recipientAddress: getBridgeFeeRecipient(sourceChain, networkMode),
              },
            }),
          },
          (step) => {
            const isBurnLike = step.name === 'burn' || step.name === 'transfer'
            const isMintLike = step.name === 'mint' || step.name === 'forward'

            if (isBurnLike && step.txHash) {
              burnTxHash = step.txHash
              sourceExplorerUrl = step.explorerUrl || getExplorerTxUrl(sourceChain, step.txHash, networkMode)
              updateBroadcast(broadcastId, {
                title: 'Burn Confirmed — Awaiting Destination Mint...',
                badgeText: 'Attesting',
                status: 'pending',
                details: {
                  amount,
                  tokenSymbol: deliveredTokenSymbol,
                  tokenIcon: deliveredTokenIcon,
                  sourceChain,
                  destChain,
                  bridgeMode,
                  network: destChain,
                  networkMode,
                },
              })
            } else if (step.name === 'fetchAttestation') {
              updateBroadcast(broadcastId, {
                title: 'Retrieving Circle Attestation...',
                badgeText: 'Attesting',
              })
            } else if (isMintLike) {
              if (step.txHash) {
                mintTxHash = step.txHash
                destExplorerUrl = step.explorerUrl || getExplorerTxUrl(destChain, step.txHash, networkMode)
              }
              updateBroadcast(broadcastId, {
                title: `Minting ${deliveredTokenSymbol} on ${getChainDisplayName(destChain)}...`,
                badgeText: 'Minting',
              })
            }
          }
        )

        if (
          !result ||
          result.state === 'error' ||
          result.status === 'error' ||
          result.status === 'failed'
        ) {
          const errorStep = result?.steps?.find(
            (s: any) => s.state === 'error' || s.errorMessage || s.error
          )
          const errorMsg =
            errorStep?.errorMessage ||
            errorStep?.error?.message ||
            result?.errorMessage ||
            result?.error?.message ||
            'CCTP Bridge transfer failed.'
          throw new Error(typeof errorMsg === 'string' ? errorMsg : JSON.stringify(errorMsg))
        }

        const mintStep = result?.steps?.find((s: any) => s.name === 'mint' || s.name === 'forward')
        const burnStep = result?.steps?.find((s: any) => s.name === 'burn' || s.name === 'transfer')

        mintTxHash =
          result?.mintTxHash ||
          result?.forwardTxHash ||
          mintStep?.txHash ||
          mintStep?.transactionHash ||
          mintStep?.data?.forwardTxHash ||
          mintTxHash ||
          ''
        burnTxHash =
          burnStep?.txHash ||
          burnStep?.transactionHash ||
          result?.burnTxHash ||
          result?.transferTxHash ||
          result?.txHash ||
          burnTxHash ||
          ''

        destExplorerUrl =
          destExplorerUrl ||
          mintStep?.explorerUrl ||
          (mintTxHash ? getExplorerTxUrl(destChain, mintTxHash, networkMode) : undefined)
        sourceExplorerUrl =
          sourceExplorerUrl ||
          burnStep?.explorerUrl ||
          (burnTxHash ? getExplorerTxUrl(sourceChain, burnTxHash, networkMode) : undefined)
      } else {
        if (!provider) throw new Error('No wallet provider available')
        const result = await transferFromGateway({
          provider,
          sourceChain,
          destinationChain: destChain,
          amount,
          recipient: targetRecipient,
          sourceChainDef: CHAIN_DEFS[sourceChain],
          destinationChainDef: CHAIN_DEFS[destChain],
          mode: networkMode,
        }).finally(() => {
          try {
            const sourceDef = CHAIN_DEFS[sourceChain]
            if (sourceDef && typeof provider.request === 'function') {
              ensureChain(provider, sourceDef).catch((switchErr: any) =>
                bridgeLog.debug('Source network restore skipped:', switchErr?.message || switchErr)
              )
            }
          } catch (restoreErr: any) {
            bridgeLog.debug('Source network restore skipped:', restoreErr?.message || restoreErr)
          }
        })

        if (!result || !result.mintTxHash) {
          throw new Error('Gateway transfer did not return a valid transaction hash.')
        }

        mintTxHash = result.mintTxHash || ''
        gatewayFeeText = result.gatewayFee
        destExplorerUrl = mintTxHash ? getExplorerTxUrl(destChain, mintTxHash, networkMode) : undefined
      }

      setBridgePhase(null)
      setError(null)

      const isGateway = bridgeMode === 'gateway'
      let destinationConfirmed = Boolean(
        isGateway && mintTxHash && /^0x[0-9a-fA-F]{64}$/.test(mintTxHash) &&
        await verifyDestinationUsdcMint(destChain, mintTxHash, targetRecipient, amount, gatewayTransferFeeCeiling(amount), networkMode)
      )
      if (!isGateway && mintTxHash && /^0x[0-9a-fA-F]{64}$/.test(mintTxHash)) {
        const cctpDestination = await pollCctpDestinationTx({
          sourceChain, destChain, burnTxHash, recipientAddress: targetRecipient, amount,
          tokenSymbol: deliveredTokenSymbol,
          mintTxHash,
          expectedMaxFeeUnits: ucwMaxFeeUnits,
          maxAttempts: 1, intervalMs: 0,
        })
        destinationConfirmed = cctpDestination.status === 'confirmed' && cctpDestination.destTxHash?.toLowerCase() === mintTxHash.toLowerCase()
        confirmedCctpReceivedAmount = destinationConfirmed ? cctpDestination.receivedAmount : undefined
      }

      let gatewayReceivedAmount: string | undefined = undefined
      if (isGateway && destinationConfirmed && mintTxHash) {
        const mintedSubunits = await resolveDestinationUsdcMintAmount(destChain, mintTxHash, targetRecipient, networkMode)
        gatewayReceivedAmount = mintedSubunits === null ? undefined : gatewayDeliveredUsdc(mintedSubunits) ?? undefined
      }

      const candidateMintHash = mintTxHash
      const confirmedMintTxHash = destinationConfirmed ? candidateMintHash : ''
      setIsBridgePending(!destinationConfirmed)

      let fallbackFee: string | undefined
      if (!isGateway && destinationConfirmed && !confirmedCctpReceivedAmount) {
        fallbackFee =
          estimatedFee ||
          (isCctpxRoute || !isUsdc
            ? '0.00'
            : (authSource === 'ucw'
                ? await quoteUcwDirectBridgeFee(speedTier, sourceChain, destChain, amount, selectedToken)
                : await quoteDirectCctpFee(speedTier, sourceChain, destChain, amount, selectedToken)) ??
              undefined)
      }
      const netAmount = resolveBridgeNetReceived({
        destinationConfirmed,
        mode: isGateway ? 'gateway' : 'direct',
        amount,
        gatewayReceivedAmount,
        confirmedCctpReceivedAmount,
        fallbackFee,
      })
      const hasRealDestTx = destinationConfirmed && Boolean(confirmedMintTxHash)

      const networkFeeText =
        !isGateway && burnTxHash
          ? await resolveBridgeNetworkFee(sourceChain, burnTxHash)
          : undefined

      // In forwarded UCW Gateway transfers, Circle Forwarding Service submits the
      // destination mint (covered by Gateway Fee), so the user pays no destination gas.
      const destFeeText =
        hasRealDestTx && confirmedMintTxHash && !(isGateway && gatewayForwarded)
          ? await resolveBridgeNetworkFee(destChain, confirmedMintTxHash)
          : undefined
      const receipt = buildBridgeReceipt({
        mode: isGateway ? 'gateway' : 'direct',
        amount,
        tokenSymbol: deliveredTokenSymbol,
        tokenIcon: deliveredTokenIcon,
        sourceChain,
        destChain,
        destinationConfirmed,
        burnTxHash,
        mintTxHash: confirmedMintTxHash,
        sourceExplorerUrl,
        destExplorerUrl: confirmedMintTxHash ? getExplorerTxUrl(destChain, confirmedMintTxHash, networkMode) : undefined,
        networkFee: networkFeeText,
        destFee: destFeeText,
        gatewayFee: isGateway ? gatewayFeeText : undefined,
        netReceived: netAmount,
      })
      const confirmedDestExplorerUrl = hasRealDestTx ? receipt.destExplorerUrl : undefined
      const isBridgeBroadcastConfirmed = Boolean(
        destinationConfirmed && hasRealDestTx && confirmedDestExplorerUrl && confirmedDestExplorerUrl !== '#'
      )
      setSuccessReceipt(receipt)
      if (recipient) {
        saveRecipient({
          address: recipient,
          chainFamily: 'evm',
          sourceChain,
        })
      }

      updateBroadcast(broadcastId, {
        type: 'bridge',
        title: isBridgeBroadcastConfirmed ? 'Bridge Completed Successfully' : 'Bridge Awaiting Destination Confirmation',
        status: isBridgeBroadcastConfirmed ? 'success' : 'pending',
        badgeText: isBridgeBroadcastConfirmed ? 'Confirmed' : 'Pending',
        details: {
          amount,
          tokenSymbol: deliveredTokenSymbol,
          tokenIcon: deliveredTokenIcon,
          sourceChain,
          destChain,
          bridgeMode,
          network: destChain,
          networkMode,
          txHash: isBridgeBroadcastConfirmed ? confirmedMintTxHash : undefined,
          destTxHash: isBridgeBroadcastConfirmed ? confirmedMintTxHash : undefined,
          explorerUrl: isBridgeBroadcastConfirmed ? confirmedDestExplorerUrl : undefined,
          destExplorerUrl: isBridgeBroadcastConfirmed ? confirmedDestExplorerUrl : undefined,
        },
      })

      refetchWalletBalances()
      refreshGatewayBalances()

      if (destinationConfirmed) {
        addTransaction({
          type: 'bridge',
          txHash: mintTxHash,
          destTxHash: mintTxHash,
          amount,
          tokenSymbol: deliveredTokenSymbol,
          sourceChain,
          destChain,
          recipient: targetRecipient,
          userAddress: connectedAddress,
          status: 'success',
          isPrivate: isPrivateBridge,
          networkMode,
        })
        onSuccess(amount, mintTxHash)
      } else if (burnTxHash && /^0x[0-9a-fA-F]{64}$/.test(burnTxHash)) {
        addTransaction({
          type: 'bridge', txHash: burnTxHash, amount, tokenSymbol: deliveredTokenSymbol, sourceChain, destChain,
          recipient: targetRecipient, userAddress: connectedAddress, status: 'pending', isPrivate: isPrivateBridge, networkMode,
        })
      }

      if (!destinationConfirmed) {
        const deliveryKey =
          isGateway && gatewayTransferId
            ? `gateway:${gatewayTransferId}`
            : burnTxHash && burnTxHash.startsWith('0x')
              ? `cctp:${burnTxHash.toLowerCase()}`
              : null
        if (deliveryKey) {
          trackDelivery(deliveryKey, async (signal) => {
            await pollDestinationDelivery({
              isGateway,
              transferSpeed: isGateway ? 'FAST' : speedTier === 'standard' ? 'SLOW' : 'FAST',
              gatewayTransferId,
              burnTxHash,
              mintTxHash,
              sourceChain,
              destChain,
              targetRecipient,
              amount,
              deliveredTokenSymbol,
              deliveredTokenIcon,
              connectedAddress,
              isPrivateBridge,
              broadcastId,
              networkMode,
              expectedMaxFeeUnits: ucwMaxFeeUnits,
              signal,
              setSuccessReceipt,
              setIsBridgePending,
              updateBroadcast,
              onSuccess,
              onStageChange: (_stage, label) => setPendingStageLabel(label),
            })
          })
        }
      }
    } catch (err: any) {
      bridgeLog.error('Execution error:', err)
      setBridgePhase(null)

      const failedBridgeResult = err?.bridgeResult
      const burnedTxHash: string | undefined =
        failedBridgeResult?.steps?.find(
          (s: any) =>
            (s?.name === 'burn' || s?.name === 'transfer') &&
            s?.state === 'success' &&
            /^0x[0-9a-fA-F]{64}$/.test(s?.txHash || s?.transactionHash || '')
        )?.txHash ||
        failedBridgeResult?.steps?.find(
          (s: any) =>
            (s?.name === 'burn' || s?.name === 'transfer') &&
            s?.state === 'success' &&
            /^0x[0-9a-fA-F]{64}$/.test(s?.txHash || s?.transactionHash || '')
        )?.transactionHash ||
        (burnTxHash && /^0x[0-9a-fA-F]{64}$/.test(burnTxHash) ? burnTxHash : undefined) ||
        (typeof err?.burnTxHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(err.burnTxHash)
          ? err.burnTxHash
          : undefined)

      const candidateMintInFailure = failedBridgeResult?.steps?.find(
        (s: any) =>
          (s?.name === 'mint' || s?.name === 'forward') &&
          /^0x[0-9a-fA-F]{64}$/.test(s?.txHash || s?.transactionHash || s?.data?.forwardTxHash || '')
      )
      const failedMintTxHash =
        candidateMintInFailure?.txHash ||
        candidateMintInFailure?.transactionHash ||
        candidateMintInFailure?.data?.forwardTxHash ||
        mintTxHash ||
        undefined

      if (burnedTxHash && bridgeMode === 'direct') {
        const sourceExplorer = getExplorerTxUrl(sourceChain, burnedTxHash, networkMode)
        setError(null)
        setIsCanceledError(false)
        const pendingNetworkFee = await resolveBridgeNetworkFee(sourceChain, burnedTxHash).catch(() => undefined)
        setSuccessReceipt(
          buildBridgeReceipt({
            mode: 'direct',
            amount,
            tokenSymbol: deliveredTokenSymbol,
            tokenIcon: deliveredTokenIcon,
            sourceChain,
            destChain,
            destinationConfirmed: false,
            burnTxHash: burnedTxHash,
            sourceExplorerUrl: sourceExplorer,
            networkFee: pendingNetworkFee,
          })
        )
        setIsBridgePending(true)

        addTransaction({
          type: 'bridge', txHash: burnedTxHash, amount, tokenSymbol: deliveredTokenSymbol,
          sourceChain, destChain, recipient: targetRecipient, userAddress: connectedAddress,
          status: 'pending', isPrivate: isPrivateBridge, networkMode,
        })

        updateBroadcast(broadcastId, {
          type: 'bridge',
          title: 'Source Transaction Confirmed — Destination Pending',
          status: 'pending',
          badgeText: 'Pending',
          details: {
            amount,
            tokenSymbol: deliveredTokenSymbol,
            tokenIcon: deliveredTokenIcon,
            sourceChain,
            destChain,
            bridgeMode,
            network: destChain,
            networkMode,
          },
        })

        trackDelivery(`cctp:${burnedTxHash.toLowerCase()}`, async (signal) => {
          await pollDestinationDelivery({
            isGateway: false,
            transferSpeed: speedTier === 'standard' ? 'SLOW' : 'FAST',
            burnTxHash: burnedTxHash,
            mintTxHash: failedMintTxHash,
            sourceChain,
            destChain,
            targetRecipient,
            amount,
            deliveredTokenSymbol,
            deliveredTokenIcon,
            connectedAddress,
            isPrivateBridge,
            broadcastId,
            networkMode,
            expectedMaxFeeUnits:
              typeof err?.maxFeeUnits === 'string' && /^\d+$/.test(err.maxFeeUnits)
                ? BigInt(err.maxFeeUnits)
                : undefined,
            signal,
            setSuccessReceipt,
            setIsBridgePending,
            updateBroadcast,
            onSuccess,
            onStageChange: (_stage, label) => setPendingStageLabel(label),
          })
        })

        return
      }

      const normalized = normalizeAppError(err)
      const isCanceled = normalized.isCanceled

      setIsCanceledError(isCanceled)
      setError(normalized.message)

      updateBroadcast(broadcastId, {
        type: 'bridge',
        title: isCanceled
          ? (bridgeMode === 'direct' ? 'Bridging Canceled' : 'Gateway Bridging Canceled')
          : (bridgeMode === 'direct' ? (normalized.title || 'Bridge Failed') : 'Gateway Transfer Failed'),
        status: isCanceled ? 'canceled' : 'failed',
        badgeText: isCanceled ? 'Canceled' : 'Failed',
        message: normalized.message,
        details: {
          amount,
          tokenSymbol: deliveredTokenSymbol,
          tokenIcon: deliveredTokenIcon,
          sourceChain,
          destChain,
          bridgeMode,
          network: destChain,
          networkMode,
        },
      })
    }
    } finally {
      inFlightTransferRef.current = false
    }
  }

  // Smart Action Button States
  const actionButtonState = useMemo(() => {
    if (isWrapping) {
      return {
        disabled: true,
        text: 'WRAPPING ETH TO WETH...',
        loading: true,
      }
    }
    if (isTransferring) {
      return {
        disabled: true,
        text:
          selectedToken === 'ETH'
            ? 'BRIDGING WETH VIA CCTP...'
            : bridgeMode === 'direct'
              ? 'BRIDGING VIA CCTP...'
              : 'TRANSFERRING VIA GATEWAY...',
        loading: true,
      }
    }
    if (isSwitchingBridgeChain) {
      return {
        disabled: true,
        text: `SWITCHING TO ${(bridgeTargetChain?.name || getChainDisplayName(sourceChain)).toUpperCase()}...`,
        loading: true,
      }
    }
    if (!connectedAddress) {
      return {
        disabled: true,
        text: 'CONNECT WALLET',
        loading: false,
      }
    }
    if (sourceChain === destChain) {
      return {
        disabled: true,
        text: 'SELECT DIFFERENT NETWORKS',
        loading: false,
      }
    }
    if (!isCurrentBridgeRouteSupported) {
      return {
        disabled: true,
        text: 'ROUTE NOT SUPPORTED',
        loading: false,
      }
    }
    if (isWrongBridgeChain) {
      return {
        disabled: false,
        text: `SWITCH TO ${(bridgeTargetChain?.name || getChainDisplayName(sourceChain)).toUpperCase()}`,
        loading: false,
        icon: <Globe className="w-4 h-4" />,
      }
    }
    if (!amount || parseFloat(amount) <= 0) {
      return {
        disabled: true,
        text: 'ENTER AN AMOUNT',
        loading: false,
      }
    }
    if (isDirectCctpQuoteLoading) {
      return {
        disabled: true,
        text: 'ESTIMATING CCTP FEE...',
        loading: true,
      }
    }
    if (isGatewayQuoteLoading) {
      return {
        disabled: true,
        text: 'ESTIMATING GATEWAY FEE...',
        loading: true,
      }
    }
    if (isGatewayQuoteUnavailable) {
      return {
        disabled: true,
        text: 'FEE QUOTE UNAVAILABLE',
        loading: false,
      }
    }
    if (isAmountBelowEstimatedFee) {
      return {
        disabled: true,
        text: 'AMOUNT MUST EXCEED FEE',
        loading: false,
      }
    }
    if (isInsufficient) {
      return {
        disabled: true,
        text: isGatewayBalanceBelowFee ? 'INSUFFICIENT FOR FEE' : 'INSUFFICIENT BALANCE',
        loading: false,
      }
    }
    if (!recipient) {
      return {
        disabled: true,
        text: 'ENTER RECIPIENT ADDRESS',
        loading: false,
      }
    }
    if (!recipientIsValid) {
      return {
        disabled: true,
        text: 'INVALID RECIPIENT ADDRESS',
        loading: false,
      }
    }
    return {
      disabled: false,
      text:
        selectedToken === 'ETH'
          ? 'WRAP & BRIDGE ETH'
          : bridgeMode === 'direct'
            ? `BRIDGE ${selectedToken}`
            : 'FAST TRANSFER USDC',
      loading: false,
      icon: <Globe className="w-4 h-4" />,
    }
  }, [
    isWrapping,
    isTransferring,
    isSwitchingBridgeChain,
    isWrongBridgeChain,
    bridgeTargetChain,
    connectedAddress,
    amount,
    isDirectCctpQuoteLoading,
    isGatewayQuoteLoading,
    isGatewayQuoteUnavailable,
    isGatewayBalanceBelowFee,
    isAmountBelowEstimatedFee,
    deliveredTokenSymbol,
    isInsufficient,
    sourceChain,
    destChain,
    recipient,
    recipientIsValid,
    bridgeMode,
    selectedToken,
    isUsdc,
    isCurrentBridgeRouteSupported,
  ])

  // Clean, standardized Fee & Route breakdown
  const breakdownItems = useMemo(() => {
    if (!amount || parseFloat(amount) <= 0) return []

    const zeroFeeRoute = isCctpxRoute
    const computedFee =
      bridgeMode === 'gateway' || zeroFeeRoute
        ? '0.00'
        : estimatedFee
          ? formatFeeDecimals(estimatedFee)
          : null

    const computedFeeNum = computedFee === null ? null : parseFloat(computedFee)
    const netReceived = computedFeeNum === null
      ? null
      : Math.max(0, parseFloat(amount) - (Number.isFinite(computedFeeNum) ? computedFeeNum : 0))
    const netReceivedDecimals =
      selectedToken === 'cirBTC' || selectedToken === 'WETH' || selectedToken === 'ETH' ? 8 : 6

    const sourceName = getChainDisplayName(sourceChain)
    const destName = getChainDisplayName(destChain)

    const effectiveSpeed: 'FAST' | 'SLOW' =
      bridgeMode === 'gateway' ? 'FAST' : speedTier === 'standard' ? 'SLOW' : 'FAST'
    const etaBaseline = getBridgeEtaBaseline({
      mode: bridgeMode,
      speed: effectiveSpeed,
      sourceChain,
    })
    const etaValue = liveEta?.label ?? etaBaseline.label
    const etaTooltip =
      liveEta?.source === 'live_route'
        ? `Measured from the last ${liveEta.sampleCount} confirmed transfers on ${sourceName} → ${destName} (median ${liveEta.p50Sec}s).`
        : liveEta?.source === 'live_source'
          ? `Measured from the last ${liveEta.sampleCount} confirmed transfers from ${sourceName} (median ${liveEta.p50Sec}s).`
          : bridgeMode === 'gateway'
            ? 'Expected end-to-end time for Circle Gateway burn attestation and destination mint confirmation.'
            : `Expected time until bridged funds unlock on ${destName}, based on Circle CCTP finality rules for ${sourceName}.`

    const gatewayFeeValue = isGatewayQuoteLoading
      ? 'Estimating…'
      : isGatewayQuoteUnavailable || !liveGatewayQuote
        ? 'Unavailable'
        : `≤ ${formatFeeDecimals(liveGatewayQuote.maxFeeUsdc)} USDC`

    const gatewayFeeTooltip =
      authSource === 'ucw'
        ? `Live Circle Gateway maxFee ceiling (${liveGatewayQuote ? formatFeeDecimals(liveGatewayQuote.maxFeeUsdc) : '—'} USDC) covering source burn gas, transfer fee, and Circle Forwarding Service destination mint. Recipient receives the full bridged amount.`
        : `Live Circle Gateway maxFee ceiling (${liveGatewayQuote ? formatFeeDecimals(liveGatewayQuote.maxFeeUsdc) : '—'} USDC) covering source burn gas and transfer fee. Circle only debits the actual fee at burn time; recipient receives the full bridged amount.`

    const items: BreakdownItem[] = [
      {
        label: 'Transfer Route',
        tooltip: 'The path connecting your origin blockchain to the destination network.',
        value: (
          <div className="flex items-center gap-1.5 font-sans font-medium text-xs text-[var(--v2-ink)]">
            <div className="flex items-center gap-1.5 min-w-0">
              <div
                className="w-4.5 h-4.5 rounded-full overflow-hidden flex items-center justify-center shrink-0 border border-[var(--v2-border)]"
                title={sourceName}
              >
                <ChainIcon
                  chainKeyOrIconId={sourceChain}
                  name={sourceName}
                  size={16}
                  className="rounded-full"
                />
              </div>
              <span className="text-[var(--v2-ink)] font-medium whitespace-nowrap">{sourceName}</span>
            </div>
            <span className="text-[var(--v2-accent)] font-bold px-0.5 shrink-0">→</span>
            <div className="flex items-center gap-1.5 min-w-0">
              <div
                className="w-4.5 h-4.5 rounded-full overflow-hidden flex items-center justify-center shrink-0 border border-[var(--v2-border)]"
                title={destName}
              >
                <ChainIcon
                  chainKeyOrIconId={destChain}
                  name={destName}
                  size={16}
                  className="rounded-full"
                />
              </div>
              <span className="text-[var(--v2-ink)] font-medium whitespace-nowrap">{destName}</span>
            </div>
          </div>
        ),
      },
      {
        label: 'Net Received',
        tooltip:
          netReceived === null
            ? feeQuoteStatus === 'unavailable'
              ? 'Live fee quote is currently unavailable — retrying automatically.'
              : 'Fetching live fee quote...'
            : selectedToken === 'ETH'
              ? `1:1 Auto-Wrap: ${amount} ETH wrapped into WETH on ${sourceName}, arriving as WETH in your ${destName} wallet (Circle's CCTP-X relayer fee is paid separately in native gas).`
              : isCctpxRoute
                ? `1:1: Circle's CCTP-X relayer fee is paid on ${sourceName} in its native token, so the full ${amount} ${selectedToken} arrives in your destination wallet.`
                : `The final net amount of ${selectedToken} that will arrive in your destination wallet.`,
        value:
          netReceived === null
            ? '—'
            : `${formatFeeDecimals(netReceived, netReceivedDecimals)} ${selectedToken === 'ETH' ? 'WETH' : selectedToken}`,
      },
      {
        label: 'Source Network Fee',
        tooltip:
          bridgeMode === 'gateway'
            ? 'Gateway Fast Transfer authorizes the burn with an off-chain EIP-712 signature: your wallet never submits a source-chain transaction, so you pay no source gas.'
            : isCctpxRoute
              ? selectedToken === 'ETH'
                ? `Estimated ${sourceName} gas (including ETH → WETH wrap) plus Circle's CCTP-X relayer fee paid in native ${CHAIN_NATIVE_MAP[sourceChain]?.symbol || 'ETH'} on top of the bridged amount.`
                : `Transaction gas to submit the bridge on ${sourceName}, plus Circle's CCTP-X relayer fee, which is paid in ${sourceName}'s native ${CHAIN_NATIVE_MAP[sourceChain]?.symbol || 'ETH'} on top of the bridged amount.`
              : 'Transaction gas fee required to initiate the bridge deposit on the source chain.',
        value:
          bridgeMode === 'gateway'
            ? `0.00 ${CHAIN_NATIVE_MAP[sourceChain]?.symbol || 'USDC'}`
            : isCctpxRoute
              ? `${estimatedSourceGas ?? (isArcChain(sourceChain)
                  ? `~${formatDynamicAmount((ESTIMATED_CCTP_BURN_GAS * SPEED_TIERS[sourceGasTier].arcGas.maxFeePerGasGwei) / 1_000_000_000, { maxDecimals: 4 })} USDC`
                  : sourceChain === 'Ethereum'
                    ? '~0.003-0.015 ETH'
                    : `< 0.001 ${CHAIN_NATIVE_MAP[sourceChain]?.symbol || 'ETH'}`)}${cctpxRelayerFee ? ` + ~${formatFeeDecimals(cctpxRelayerFee)} ${CHAIN_NATIVE_MAP[sourceChain]?.symbol || 'ETH'}` : ''}`
              : estimatedSourceGas ?? (isArcChain(sourceChain)
                  ? `~${formatDynamicAmount((ESTIMATED_CCTP_BURN_GAS * SPEED_TIERS[sourceGasTier].arcGas.maxFeePerGasGwei) / 1_000_000_000, { maxDecimals: 4 })} USDC`
                  : sourceChain === 'Ethereum'
                    ? '~0.003-0.015 ETH'
                    : `< 0.001 ${CHAIN_NATIVE_MAP[sourceChain]?.symbol || 'ETH'}`),
      },
      {
        label: 'Platform Fee',
        tooltip: !isUsdc
          ? 'Non-USDC CCTP token bridge transfers do not carry platform fees (0.00).'
          : platformFeeCharged
            ? `Arcis platform routing fee: ${(bridgeFeeConfig.percentageBps / 100).toFixed(2)}% (Min ${bridgeFeeConfig.minUsdc.toFixed(2)} USDC, Max ${bridgeFeeConfig.maxUsdc.toFixed(2)} USDC cap). 90% supports Arcis treasury, 10% Arc ecosystem.`
            : 'No platform fee is charged on this bridge route (0.00 USDC).',
        value:
          platformFeeCharged && platformFeeAmount
            ? `${formatFeeDecimals(platformFeeAmount)} USDC`
            : '0.00 USDC',
      },
      ...(bridgeMode === 'gateway'
        ? [
            {
              label: 'Gateway Fee',
              tooltip: gatewayFeeTooltip,
              value: gatewayFeeValue,
            },
          ]
        : []),
      {
        label: 'Estimated Arrival',
        tooltip: etaTooltip,
        value: etaValue,
      },
    ]

    if (bridgeMode === 'gateway') {
      return items.filter(
        (item) => item.label !== 'Platform Fee' && item.label !== 'Source Network Fee'
      )
    }
    return !isUsdc ? items.filter((item) => item.label !== 'Platform Fee') : items
  }, [
    amount,
    estimatedFee,
    estimatedSourceGas,
    bridgeMode,
    speedTier,
    sourceGasTier,
    platformFeeCharged,
    platformFeeAmount,
    sourceChain,
    destChain,
    selectedToken,
    isUsdc,
    isCctpxRoute,
    cctpxRelayerFee,
    feeQuoteStatus,
    bridgeFeeConfig,
    liveEta,
    liveGatewayQuote,
    isGatewayQuoteLoading,
    isGatewayQuoteUnavailable,
    authSource,
  ])

  if (!isOpen && !isInline) return null

  const headerActions = (
    <>
      <PrivacyLockButton
        surface={surface}
        isPrivate={isPrivateBridge}
        onToggle={() => setIsPrivateBridge((prev) => !prev)}
        disabled={isTransferring || !!successReceipt}
        size="md"
      />

      {bridgeMode !== 'gateway' && (
        <Tooltip surface="light" content="Bridge speed & fee settings" position="bottom" align="end">
          <button
            type="button"
            aria-label="Bridge speed and fee settings"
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
      )}

      {!isInline && (
        <button
          type="button"
          aria-label="Close bridge modal"
          onClick={onClose}
          className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] transition-colors cursor-pointer v2-focus-ring"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </>
  )

  const recipientBadgeClass =
    'text-[11px] font-medium text-[var(--v2-accent)] bg-[var(--v2-accent-soft)] hover:bg-[var(--v2-accent)]/15 border border-[var(--v2-accent)]/25 px-2.5 py-0.5 rounded-full flex items-center gap-1 cursor-pointer transition-colors select-none v2-focus-ring'

  const recipientBadge = (
    <div className="flex items-center gap-1.5">
      {connectedAddress && !recipient && (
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

  const modeOptions = [
    {
      id: 'direct',
      label: 'Direct CCTP',
      icon: <Wallet className="w-3.5 h-3.5" />,
    },
    {
      id: 'gateway',
      label: 'Gateway fast',
      icon: (
        <Zap
          className={`w-3.5 h-3.5 ${
            bridgeMode === 'gateway' ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-muted)]'
          }`}
        />
      ),
    },
  ]

  const content = (
    <FintechCard
      surface="light"
      title="Bridge"
      icon={<Globe className="w-4 h-4" />}
      isInline={isInline}
      maxWidth={isInline ? 640 : 540}
      minHeight={isInline ? 'auto' : undefined}
      headerActions={headerActions}
    >
      {successReceipt ? (
        <BridgeSuccessReceipt
          surface={surface}
          amount={successReceipt.amount}
          tokenSymbol={successReceipt.tokenSymbol || deliveredTokenSymbol}
          tokenIcon={successReceipt.tokenIcon || deliveredTokenIcon}
          sourceChain={successReceipt.sourceChain}
          destChain={successReceipt.destChain}
          sourceChainName={getChainDisplayName(successReceipt.sourceChain)}
          destChainName={getChainDisplayName(successReceipt.destChain)}
          sourceIconId={CHAIN_META[successReceipt.sourceChain]?.iconId || 'ethereum'}
          destIconId={CHAIN_META[successReceipt.destChain]?.iconId || 'ethereum'}
          recipient={recipient || connectedAddress}
          connectedAddress={connectedAddress}
          mode={successReceipt.mode}
          pending={isBridgePending}
          pendingStatusText={pendingStageLabel || undefined}
          txHash={successReceipt.txHash}
          sourceTxHash={successReceipt.sourceTxHash}
          destTxHash={successReceipt.destTxHash}
          explorerUrl={successReceipt.explorerUrl}
          sourceExplorerUrl={successReceipt.sourceExplorerUrl}
          destExplorerUrl={successReceipt.destExplorerUrl}
          platformFee={
            successReceipt.mode === 'gateway' || !isUsdc
              ? undefined
              : platformFeeCharged && platformFeeAmount
                ? `${formatFeeDecimals(platformFeeAmount)} USDC`
                : '0.00 USDC (Free)'
          }
          networkFee={successReceipt.networkFee}
          gatewayFee={successReceipt.gatewayFee}
          destinationFee={successReceipt.destFee}
          netReceived={successReceipt.netReceived}
          isInline={isInline}
          onBridgeAgain={() => {
            setSuccessReceipt(null)
            setIsBridgePending(false)
            setPendingStageLabel(null)
            setBridgePhase(null)
            setAmount('')
            setError(null)
            setIsCanceledError(false)
          }}
          onClose={onClose}
        />
      ) : (
        <form onSubmit={handleTransfer} className="flex flex-col gap-4 flex-1 justify-between">
          <SegmentedModeSwitch
            surface={surface}
            options={modeOptions}
            activeId={bridgeMode}
            onChange={(mode) => {
              setBridgeMode(mode as 'direct' | 'gateway')
              setError(null)
              setIsCanceledError(false)
            }}
            disabled={isTransferring}
          />

          {isTestnet && (
            <BridgeLegacyWethBanner
              surface={surface}
              sourceChain={sourceChain}
              legacyWethBalance={walletBalances['Ethereum_Sepolia']?.legacyWeth}
              isUnwrapping={isUnwrappingLegacy}
              disabled={isTransferring}
              onUnwrap={handleUnwrapLegacyWeth}
            />
          )}

          {error && (
            <div
              role={isCanceledError ? 'status' : 'alert'}
              className={`p-3 border text-xs flex items-center gap-2.5 animate-fade-in rounded-xl ${
                isCanceledError
                  ? 'bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/25 text-[var(--v2-testnet)]'
                  : 'bg-[var(--v2-danger-soft)] border-[var(--v2-danger)]/25 text-[var(--v2-danger)]'
              }`}
            >
              {isCanceledError ? (
                <Ban className="w-4 h-4 shrink-0 text-[var(--v2-testnet)]" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 text-[var(--v2-danger)]" />
              )}
              <span className="flex-1 leading-relaxed">{error}</span>
            </div>
          )}

          <BridgeRouteSelector
            surface={surface}
            sourceChain={sourceChain}
            destChain={destChain}
            onOpenSourceModal={() => setShowSourceChainModal(true)}
            onOpenDestModal={() => setShowDestChainModal(true)}
            onSwapChains={handleSwapChains}
            disabled={isTransferring}
          />

          <AssetInputPanel
            surface={surface}
            label={bridgeMode === 'gateway' ? 'Gateway bridge amount' : 'Amount to bridge'}
            amount={amount}
            onAmountChange={(val) => {
              setMaxReserveNotice(null)
              setAmount(val)
              if (error) setError(null)
              if (isCanceledError) setIsCanceledError(false)
            }}
            tokenSymbol={selectedToken}
            tokenIcon={TOKEN_ICON_MAP[selectedToken] || UsdcIcon}
            tokenListAvailable={canBridgeNonUsdc && availableBridgeTokens.length > 1}
            onSelectToken={() => setShowTokenModal(true)}
            maxDecimals={tokenDecimals}
            balance={activeBalance}
            onMaxClick={() => {
              void (async () => {
                if (bridgeMode === 'gateway') {
                  setMaxReserveNotice(null)
                  if (!liveGatewayQuote) return
                  setAmount(maxUsdcAfterFee(activeBalance, liveGatewayQuote.maxFeeUnits))
                  return
                }
                let reservesToUse = amountReserves
                let noticeReserveUnits = directNativeGasReserveState.reserveUnits
                let noticeNativeDecimals = directNativeGasReserveState.nativeDecimals
                if (needsDirectNativeGasReserve && !isDirectReserveCurrent) {
                  setIsResolvingBridgeMax(true)
                  try {
                    const liveGas = await estimateLiveSourceGasFee({
                      sourceChain,
                      speedTier: sourceGasTier,
                      extraGasUnits: selectedToken === 'ETH' ? ESTIMATED_ETH_WRAP_GAS : 0,
                    })
                    if (!liveGas || liveGas <= 0) return
                    const fresh = computeBridgeReserveFromLiveGas(liveGas)
                    setDirectNativeGasReserveState({
                      key: directReserveKey,
                      status: 'ready',
                      ...fresh,
                    })
                    reservesToUse = { ...amountReserves, nativeGasReserveUsdc: fresh.reserve }
                    noticeReserveUnits = fresh.reserveUnits
                    noticeNativeDecimals = fresh.nativeDecimals
                  } finally {
                    setIsResolvingBridgeMax(false)
                  }
                }
                setMaxReserveNotice(
                  needsDirectNativeGasReserve && noticeReserveUnits > 0n
                    ? formatGasReserveNotice({
                        reserveUnits: noticeReserveUnits,
                        nativeDecimals: noticeNativeDecimals,
                        nativeSymbol: CHAIN_NATIVE_MAP[sourceChain]?.symbol || selectedToken,
                        chainLabel: getChainDisplayName(sourceChain),
                      })
                    : null
                )
                setAmount(
                  maxBridgeAmount(
                    activeBalance,
                    reservesToUse,
                    selectedToken === 'ETH' ? 6 : tokenDecimals
                  )
                )
              })()
            }}
            quickPercentages={[25, 50, 75, 100]}
            onSelectPercentage={(pct) => {
              void (async () => {
                if (bridgeMode === 'gateway') {
                  setMaxReserveNotice(null)
                  if (!liveGatewayQuote) return
                  const next =
                    pct >= 100
                      ? maxUsdcAfterFee(activeBalance, liveGatewayQuote.maxFeeUnits)
                      : bridgeAmountForPercentage(activeBalance, pct, amountReserves, tokenDecimals)
                  if (parseFloat(next) > 0) setAmount(next)
                  return
                }
                let reservesToUse = amountReserves
                let noticeReserveUnits = directNativeGasReserveState.reserveUnits
                let noticeNativeDecimals = directNativeGasReserveState.nativeDecimals
                if (needsDirectNativeGasReserve && !isDirectReserveCurrent) {
                  setIsResolvingBridgeMax(true)
                  try {
                    const liveGas = await estimateLiveSourceGasFee({
                      sourceChain,
                      speedTier: sourceGasTier,
                      extraGasUnits: selectedToken === 'ETH' ? ESTIMATED_ETH_WRAP_GAS : 0,
                    })
                    if (!liveGas || liveGas <= 0) return
                    const fresh = computeBridgeReserveFromLiveGas(liveGas)
                    setDirectNativeGasReserveState({
                      key: directReserveKey,
                      status: 'ready',
                      ...fresh,
                    })
                    reservesToUse = { ...amountReserves, nativeGasReserveUsdc: fresh.reserve }
                    noticeReserveUnits = fresh.reserveUnits
                    noticeNativeDecimals = fresh.nativeDecimals
                  } finally {
                    setIsResolvingBridgeMax(false)
                  }
                }
                const next = bridgeAmountForPercentage(
                  activeBalance,
                  pct,
                  reservesToUse,
                  selectedToken === 'ETH' ? 6 : tokenDecimals
                )
                if (parseFloat(next) > 0) {
                  setMaxReserveNotice(
                    pct >= 100 && needsDirectNativeGasReserve && noticeReserveUnits > 0n
                      ? formatGasReserveNotice({
                          reserveUnits: noticeReserveUnits,
                          nativeDecimals: noticeNativeDecimals,
                          nativeSymbol: CHAIN_NATIVE_MAP[sourceChain]?.symbol || selectedToken,
                          chainLabel: getChainDisplayName(sourceChain),
                        })
                      : null
                  )
                  setAmount(next)
                }
              })()
            }}
            error={isInsufficient}
            disabled={isTransferring || isResolvingBridgeMax}
            gasReserveNotice={amount ? maxReserveNotice : null}
          />

          {isGatewayQuoteUnavailable && (
            <div
              role="status"
              className="flex items-center justify-between gap-2 border rounded-xl animate-fade-in text-xs text-[var(--v2-testnet)] px-3.5 py-2.5 bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/25"
            >
              <div className="flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[var(--v2-testnet)]" />
                <span>Circle Gateway fee quote is currently unavailable.</span>
              </div>
              <button
                type="button"
                onClick={() => setGatewayQuoteRetryNonce((n) => n + 1)}
                className="text-xs font-semibold text-[var(--v2-testnet)] hover:text-[var(--v2-ink)] underline cursor-pointer shrink-0 v2-focus-ring rounded-sm"
              >
                Retry
              </button>
            </div>
          )}

          {bridgeMode === 'gateway' && parsedAmount > 0 && isInsufficient && liveGatewayQuote && (
            <div
              role="alert"
              className="flex items-center gap-1.5 border rounded-xl animate-fade-in text-xs text-[var(--v2-testnet)] px-3.5 py-2.5 bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/25"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[var(--v2-testnet)]" />
              <span>
                {isGatewayBalanceBelowFee
                  ? `Balance (${activeBalance} USDC) is below the estimated Gateway fee (~${formatFeeDecimals(liveGatewayQuote.minRequiredFeeUsdc)} USDC).`
                  : `Total with Gateway fee (~${formatFeeDecimals(liveGatewayQuote.minRequiredFeeUsdc)} USDC) exceeds your balance. Max sendable: ${gatewayMaxSendable} USDC.`}
              </span>
            </div>
          )}

          {isAmountBelowEstimatedFee && (
            <div
              role="alert"
              className="flex items-center gap-1.5 border rounded-xl animate-fade-in text-xs text-[var(--v2-testnet)] px-3.5 py-2.5 bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/25"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[var(--v2-testnet)]" />
              <span>Transfer amount must exceed the estimated CCTP &amp; forwarder fee ({formatFeeDecimals(liveDeductedFee)} {deliveredTokenSymbol}).</span>
            </div>
          )}

          <RecipientAddressField
            surface="light"
            value={recipient}
            onChange={(val) => {
              setRecipient(val)
              setError(null)
              setIsCanceledError(false)
            }}
            label="Recipient address"
            placeholder="0x...."
            isValid={recipientIsValid}
            disabled={isTransferring}
            rightBadge={recipientBadge}
            chainFamily="evm"
            connectedAddress={connectedAddress}
          />

          {breakdownItems.length > 0 && (
            <TransactionBreakdown
              surface={surface}
              summaryTitle="Bridge Breakdown"
              items={breakdownItems}
              defaultOpen={false}
              context="bridge"
              isGatewayMode={bridgeMode === 'gateway'}
              showItemIcons={false}
            />
          )}

          <div className="pt-2">
            <FintechActionButton
              surface={surface}
              disabled={actionButtonState.disabled}
              loading={actionButtonState.loading}
              loadingText={actionButtonState.text}
              icon={actionButtonState.icon}
            >
              {actionButtonState.text}
            </FintechActionButton>
          </div>
        </form>
      )}

      <ChainSelectorModal
        surface={surface}
        isOpen={showSourceChainModal}
        onClose={() => setShowSourceChainModal(false)}
        chains={sourceChainsList}
        selectedChain={sourceChain}
        onSelectChain={(c) => {
          setSourceChain(c)
          setShowSourceChainModal(false)
          setError(null)
          setIsCanceledError(false)
          if (c === destChain) {
            const alternate = c === defaultArcKey ? defaultPartnerKey : defaultArcKey
            setDestChain(alternate)
          }
        }}
        getChainIconId={(c) => CHAIN_META[c]?.iconId || 'ethereum'}
      />

      <ChainSelectorModal
        surface={surface}
        isOpen={showDestChainModal}
        onClose={() => setShowDestChainModal(false)}
        chains={destChainsList}
        selectedChain={destChain}
        onSelectChain={(c) => {
          setDestChain(c)
          setShowDestChainModal(false)
          setError(null)
          setIsCanceledError(false)
          if (c === sourceChain) {
            const alternate = c === defaultArcKey ? defaultPartnerKey : defaultArcKey
            setSourceChain(alternate)
          }
        }}
        getChainIconId={(c) => CHAIN_META[c]?.iconId || 'ethereum'}
        title="Select Destination Network"
      />

      <TokenSelectorModal
        surface={surface}
        isOpen={showTokenModal}
        onClose={() => setShowTokenModal(false)}
        tokens={availableBridgeTokens}
        selectedToken={selectedToken}
        onSelectToken={(sym) => {
          setSelectedToken(sym as SupportedBridgeToken)
          setShowTokenModal(false)
          setAmount('')
          setError(null)
          setIsCanceledError(false)
        }}
        title="Select Token to Bridge"
      />
    </FintechCard>
  )

  const bridgeSettingsGasLabel = estimatedSourceGas
    ? isCctpxRoute && cctpxRelayerFee
      ? `${estimatedSourceGas} + ~${formatFeeDecimals(cctpxRelayerFee)} ${CHAIN_NATIVE_MAP[sourceChain]?.symbol || 'ETH'}`
      : estimatedSourceGas
    : undefined

  const settingsModalWindow = (
    <BridgeSettingsModal
      surface={surface}
      isOpen={showSettings && bridgeMode !== 'gateway'}
      onClose={() => setShowSettings(false)}
      speedTier={speedTier}
      onSelectTier={handleSpeedTierChange}
      onSave={() => {
        updateWalletSettings({ bridgeSpeedTier: normalizeBridgeSpeedTier(speedTier) })
        setShowSettings(false)
      }}
      sourceChain={sourceChain}
      authSource={authSource}
      isCctpxRoute={isCctpxRoute}
      estimatedGasLabel={bridgeSettingsGasLabel}
      disabled={isTransferring}
    />
  )

  if (isInline) {
    return (
      <>
        {content}
        {settingsModalWindow}
      </>
    )
  }

  return (
    <>
      <div
        data-arcis-surface="light"
        className="fixed inset-0 z-[100] flex items-center justify-center p-4 backdrop-blur-md overscroll-contain touch-none"
        style={{ backgroundColor: 'var(--v2-scrim)' }}
      >
        {content}
      </div>
      {settingsModalWindow}
    </>
  )
}