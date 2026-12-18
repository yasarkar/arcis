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
import { formatDynamicAmount } from '../utils/formatNumber'
import { normalizeAppError } from '../utils/errorNormalizer'
import { buildBridgeReceipt, resolveBridgeNetReceived } from '../utils/bridgeReceipt'
import {
  maxBridgeAmount,
  bridgeAmountForPercentage,
  gatewayMaxFeeUsdc,
  sumBridgeDeductedFees,
  sumBridgeSourceGasFee,
  getDirectCctpTimeEstimate,
} from '../utils/bridgeAmountUtils'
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
import { MIN_DIRECT_BRIDGE_AMOUNT, ESTIMATED_CCTP_BURN_GAS } from '../config/constants'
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
  BridgeGatewayHelper,
} from './bridge'
import {
  pollDestinationDelivery,
  quoteDirectCctpFee,
  quoteUcwDirectBridgeFee,
  syncPendingBridgeDeliveries,
} from '../services/bridge'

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
  executeUcwContract?: (params: {
    contractAddress: string
    abiFunctionSignature?: string
    abiParameters?: any[]
    callData?: string
    amount?: string
    blockchain?: string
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
  executeUcwContract,
  signTypedData,
  resolveUcwChallengeTx,
  onSuccess,
}: BridgeModalProps) {
  const { mode: networkMode, isTestnet } = useNetworkMode()
  const defaultArcKey = getActiveArcKey(networkMode)
  const defaultPartnerKey = isTestnet ? 'Base_Sepolia' : 'Base'
  const isArcChain = (key: string) => key === 'Arc_Testnet' || key === 'Arc'

  const { addBroadcast, updateBroadcast } = useBroadcast()
  const [isPrivateBridge, setIsPrivateBridge] = useState(false)

  // Wallet-scoped transaction settings (isolated per connected wallet)
  const { settings: walletSettings, updateSettings: updateWalletSettings } = useWalletSettings(connectedAddress)

  // Speed & Priority Tier Selection
  const [speedTier, setSpeedTier] = useState<SpeedTier>(walletSettings.bridgeSpeedTier)
  const [showSettings, setShowSettings] = useState(false)

  useEffect(() => {
    setSpeedTier(walletSettings.bridgeSpeedTier)
  }, [walletSettings.bridgeSpeedTier])

  useBodyScrollLock(showSettings || (!isInline && isOpen))

  // Mode Selection: 'direct' or 'gateway'
  const [bridgeMode, setBridgeMode] = useState<'direct' | 'gateway'>('direct')

  const handleSpeedTierChange = (tier: SpeedTier) => {
    setSpeedTier(tier)
    setBridgeMode('direct')
    updateWalletSettings({ bridgeSpeedTier: tier })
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
  const isUcwCctpxRoute =
    isUcwDirect && getUcwBridgeMechanism(selectedToken) === 'cctpx'

  const isCurrentBridgeRouteSupported = isBridgeRouteSupported(selectedToken, sourceChain, destChain)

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
  const isDirectCctpMinApplies =
    bridgeMode === 'direct' && (isUsdc || getUcwBridgeMechanism(selectedToken) === 'cctp-v2')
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

  const bridgeFeeConfig = getBridgeCustomFeeConfig(networkMode)
  const platformFeeAmount = isUsdc ? getBridgePlatformFeeValue(amount, networkMode) : 0
  const platformFeeCharged = isUsdc && isBridgePlatformFeeCharged({ bridgeMode, authSource, networkMode })
  const parsedAmount = amount ? parseFloat(amount) : 0
  const requiredDebit =
    parsedAmount > 0
      ? parsedAmount +
        (platformFeeCharged ? platformFeeAmount : 0) +
        (bridgeMode === 'gateway' ? gatewayMaxFeeUsdc(parsedAmount) : 0)
      : 0
  const isInsufficient = parsedAmount > 0 ? requiredDebit > parseFloat(activeBalance) : false

  const arcNativeGasReserveUsdc =
    isArcChain(sourceChain) && bridgeMode === 'direct' && isUsdc
      ? Math.max(
          0.01,
          ((ESTIMATED_CCTP_BURN_GAS * (SPEED_TIERS[speedTier] || SPEED_TIERS.fast).arcGas.maxFeePerGasGwei) /
            1_000_000_000) *
            2
        )
      : 0

  const amountReserves = {
    platformFeeUsdc: platformFeeCharged ? getBridgePlatformFeeValue(activeBalance, networkMode) : 0,
    gatewayMaxFeeUsdc:
      bridgeMode === 'gateway' ? gatewayMaxFeeUsdc(parseFloat(activeBalance) || 0) : 0,
    nativeGasReserveUsdc: arcNativeGasReserveUsdc,
  }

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
  const [estimatedSourceGas, setEstimatedSourceGas] = useState<string | null>(null)
  const [ucwCctpxRelayerFee, setUcwCctpxRelayerFee] = useState<string | null>(null)

  const liveDeductedFee =
    bridgeMode === 'direct' && !isUcwCctpxRoute && estimatedFee !== null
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
    setEstimatedSourceGas(null)
    setUcwCctpxRelayerFee(null)
    stopTrackedDeliveries()
  }, [stopTrackedDeliveries])

  useClearOnWalletDisconnect(resetFormInputs)

  useEffect(() => {
    if (!connectedAddress) {
      resetFormInputs()
    }
  }, [connectedAddress, resetFormInputs])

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

  // Debounced fee estimation
  useEffect(() => {
    if (isTransferring) return

    setEstimatedFee(null)
    setEstimatedSourceGas(null)
    setUcwCctpxRelayerFee(null)

    if (!amount || parseFloat(amount) <= 0) {
      return
    }

    let isMounted = true
    const seq = ++estimateSeqRef.current
    const isCurrent = () => isMounted && estimateSeqRef.current === seq
    const getEstimation = async () => {
      try {
        if (bridgeMode === 'gateway') return

        if (authSource === 'ucw') {
          if (isUcwCctpxRoute) {
            const relayerFee = await quoteUcwCctpxRelayerFee({
              tokenSymbol: selectedToken,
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
            if (isCurrent()) {
              setEstimatedFee('0.00')
              setUcwCctpxRelayerFee(relayerFee)
            }
            return
          }

          if (isCurrent()) {
            setEstimatedFee(await quoteUcwDirectBridgeFee(speedTier, sourceChain, destChain, amount))
          }
          return
        }

        if (provider) {
          const adapter = await getEstimateAdapter(provider, sourceChain)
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
          const totalFeeInUsdc = sumBridgeDeductedFees(cost?.fees as any)
          const nativeInfo = CHAIN_NATIVE_MAP[sourceChain]
          const sourceGasValue = sumBridgeSourceGasFee(
            cost?.gasFees as any,
            sourceChain,
            nativeInfo?.decimals ?? 18
          )

          if (isCurrent()) {
            setEstimatedSourceGas(
              sourceGasValue !== null && sourceGasValue > 0
                ? `${sourceGasValue < 0.0001 ? '< 0.0001' : `~${formatDynamicAmount(sourceGasValue, { maxDecimals: 5 })}`} ${nativeInfo?.symbol || 'ETH'}`
                : null
            )
            setEstimatedFee(
              totalFeeInUsdc > 0
                ? formatFeeDecimals(totalFeeInUsdc)
                : isUsdc
                  ? await quoteDirectCctpFee(speedTier, sourceChain, destChain, amount)
                  : '0.00'
            )
          }
        }
      } catch (err) {
        if (isCurrent() && bridgeMode !== 'gateway') {
          setEstimatedFee(
            isUcwCctpxRoute || !isUsdc
              ? '0.00'
              : await quoteDirectCctpFee(speedTier, sourceChain, destChain, amount)
          )
        }
      }
    }

    const timer = setTimeout(getEstimation, 400)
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
    platformFeeCharged,
    provider,
    recipient,
    connectedAddress,
    isTransferring,
    platformFeeAmount,
    authSource,
    selectedToken,
    isUcwCctpxRoute,
    getEstimateAdapter,
    networkMode,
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

    if (isDirectCctpMinApplies && amt < MIN_DIRECT_BRIDGE_AMOUNT) {
      setError(
        `Minimum transfer amount for a direct CCTP bridge is ${MIN_DIRECT_BRIDGE_AMOUNT.toFixed(2)} ${deliveredTokenSymbol} to cover CCTP network forwarder fees.`
      )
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

    if (isInsufficient) {
      setError(
        bridgeMode === 'direct'
          ? `Insufficient wallet balance! You have ${activeBalance} ${deliveredTokenSymbol} in your wallet on ${getChainDisplayName(
              sourceChain
            )}.`
          : `Insufficient Gateway balance! You have ${sourceGatewayBalance} USDC in Gateway on ${getChainDisplayName(
              sourceChain
            )}.`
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
          (isUcwCctpxRoute || !isUsdc
            ? '0.00'
            : authSource === 'ucw'
              ? await quoteUcwDirectBridgeFee(speedTier, sourceChain, destChain, amount)
              : await quoteDirectCctpFee(speedTier, sourceChain, destChain, amount))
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

      const destFeeText =
        hasRealDestTx && confirmedMintTxHash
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
    if (isDirectCctpMinApplies && parseFloat(amount) < MIN_DIRECT_BRIDGE_AMOUNT) {
      return {
        disabled: true,
        text: `MINIMUM IS ${MIN_DIRECT_BRIDGE_AMOUNT.toFixed(2)} ${deliveredTokenSymbol}`,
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
        text: 'INSUFFICIENT BALANCE',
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
    isDirectCctpMinApplies,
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

    const zeroFeeRoute = isUcwCctpxRoute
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

    const sourceName = getChainDisplayName(sourceChain)
    const destName = getChainDisplayName(destChain)

    const items: BreakdownItem[] = [
      {
        label: 'Transfer Route',
        tooltip: 'The path connecting your origin blockchain to the destination network.',
        value: (
          <div className="flex items-center gap-1.5 font-sans font-medium text-xs text-slate-200">
            <div className="flex items-center gap-1.5 min-w-0">
              <div
                className="w-4.5 h-4.5 rounded-full overflow-hidden flex items-center justify-center shrink-0 border border-white/10 shadow-sm"
                title={sourceName}
              >
                <ChainIcon
                  chainKeyOrIconId={sourceChain}
                  name={sourceName}
                  size={16}
                  className="rounded-full"
                />
              </div>
              <span className="text-slate-200 font-medium whitespace-nowrap">{sourceName}</span>
            </div>
            <span className="text-indigo-400 font-bold px-0.5 shrink-0">→</span>
            <div className="flex items-center gap-1.5 min-w-0">
              <div
                className="w-4.5 h-4.5 rounded-full overflow-hidden flex items-center justify-center shrink-0 border border-white/10 shadow-sm"
                title={destName}
              >
                <ChainIcon
                  chainKeyOrIconId={destChain}
                  name={destName}
                  size={16}
                  className="rounded-full"
                />
              </div>
              <span className="text-slate-200 font-medium whitespace-nowrap">{destName}</span>
            </div>
          </div>
        ),
      },
      {
        label: 'Net Received',
        tooltip:
          selectedToken === 'ETH'
            ? `1:1 Auto-Wrap: ${amount} ETH wrapped into WETH on ${sourceName}, arriving as WETH in your Arc destination wallet.`
            : isUcwCctpxRoute
              ? `1:1: Circle's CCTP-X relayer fee is paid on ${sourceName} in its native token, so the full ${amount} ${selectedToken} arrives in your destination wallet.`
              : `The final net amount of ${selectedToken} that will arrive in your destination wallet.`,
        value:
          netReceived === null
            ? '—'
            : `${formatFeeDecimals(netReceived)} ${selectedToken === 'ETH' ? 'WETH' : selectedToken}`,
      },
      {
        label: 'Source Network Fee',
        tooltip:
          bridgeMode === 'gateway'
            ? 'Gateway Fast Transfer authorizes the burn with an off-chain EIP-712 signature: your wallet never submits a source-chain transaction, so you pay no source gas.'
            : isUcwCctpxRoute
              ? `Transaction gas to submit the bridge on ${sourceName}, plus Circle's CCTP-X relayer fee, which is paid in ${sourceName}'s native ${CHAIN_NATIVE_MAP[sourceChain]?.symbol || 'ETH'} on top of the bridged amount.`
              : 'Transaction gas fee required to initiate the bridge deposit on the source chain.',
        value:
          bridgeMode === 'gateway'
            ? '0.00 USDC'
            : isUcwCctpxRoute
              ? `${estimatedSourceGas ?? (isArcChain(sourceChain)
                  ? `~${formatDynamicAmount((ESTIMATED_CCTP_BURN_GAS * SPEED_TIERS[speedTier].arcGas.maxFeePerGasGwei) / 1_000_000_000, { maxDecimals: 4 })} USDC`
                  : sourceChain === 'Ethereum'
                    ? '~0.003-0.015 ETH'
                    : `< 0.001 ${CHAIN_NATIVE_MAP[sourceChain]?.symbol || 'ETH'}`)}${ucwCctpxRelayerFee ? ` + ~${formatFeeDecimals(ucwCctpxRelayerFee)} ${CHAIN_NATIVE_MAP[sourceChain]?.symbol || 'ETH'}` : ''}`
              : estimatedSourceGas ?? (isArcChain(sourceChain)
                  ? `~${formatDynamicAmount((ESTIMATED_CCTP_BURN_GAS * SPEED_TIERS[speedTier].arcGas.maxFeePerGasGwei) / 1_000_000_000, { maxDecimals: 4 })} USDC`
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
      {
        label: 'Estimated Arrival',
        tooltip: 'Expected time until the bridged funds are unlocked and available on the target network.',
        value:
          bridgeMode === 'gateway'
            ? `${SPEED_TIERS.turbo.timeEstimate.gateway} (${SPEED_TIERS.turbo.shortLabel})`
            : getDirectCctpTimeEstimate(speedTier, sourceChain),
      },
    ]

    return bridgeMode === 'gateway' || !isUsdc
      ? items.filter((item) => item.label !== 'Platform Fee')
      : items
  }, [
    amount,
    estimatedFee,
    estimatedSourceGas,
    bridgeMode,
    speedTier,
    platformFeeCharged,
    platformFeeAmount,
    sourceChain,
    destChain,
    selectedToken,
    isUsdc,
    isUcwCctpxRoute,
    ucwCctpxRelayerFee,
    bridgeFeeConfig,
  ])

  if (!isOpen && !isInline) return null

  const headerActions = (
    <>
      <PrivacyLockButton
        isPrivate={isPrivateBridge}
        onToggle={() => setIsPrivateBridge((prev) => !prev)}
        disabled={isTransferring || !!successReceipt}
        size="md"
      />

      <Tooltip content="Bridge speed & fee settings" position="bottom" align="end">
        <button
          type="button"
          aria-label="Bridge speed and fee settings"
          onClick={() => setShowSettings(!showSettings)}
          className={`w-8 h-8 rounded-full flex items-center justify-center transition-all cursor-pointer ${
            showSettings
              ? 'text-white bg-indigo-500/25 border border-indigo-500/40 shadow-sm'
              : 'text-slate-400 hover:text-white bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.06]'
          }`}
        >
          <Settings className="w-4 h-4" />
        </button>
      </Tooltip>

      {!isInline && (
        <button
          type="button"
          aria-label="Close bridge modal"
          onClick={onClose}
          className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-white bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.06] transition-all cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </>
  )

  const recipientBadge = (
    <div className="flex items-center gap-1.5">
      {connectedAddress && !recipient && (
        <button
          type="button"
          onClick={() => {
            setRecipient(connectedAddress)
            setError(null)
          }}
          className="text-[10px] text-indigo-300 bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 px-2 py-0.5 rounded-full flex items-center gap-1 cursor-pointer transition select-none"
        >
          <span>Use Connected Wallet</span>
        </button>
      )}
    </div>
  )

  const modeOptions = [
    {
      id: 'direct',
      label: 'DIRECT CCTP',
      icon: <Wallet className="w-3.5 h-3.5" />,
    },
    {
      id: 'gateway',
      label: 'GATEWAY FAST',
      icon: <Zap className="w-3.5 h-3.5 text-indigo-400" />,
    },
  ]

  const content = (
    <FintechCard
      title="BRIDGE"
      icon={<Globe className="w-5 h-5" />}
      isInline={isInline}
      maxWidth={isInline ? 640 : 540}
      minHeight={isInline ? (successReceipt ? 'auto' : 680) : undefined}
      headerActions={headerActions}
    >
      {successReceipt ? (
        <BridgeSuccessReceipt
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
          sourceFeeGasless={successReceipt.mode === 'gateway'}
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
              sourceChain={sourceChain}
              legacyWethBalance={walletBalances['Ethereum_Sepolia']?.legacyWeth}
              isUnwrapping={isUnwrappingLegacy}
              disabled={isTransferring}
              onUnwrap={handleUnwrapLegacyWeth}
            />
          )}

          {error && (
            <div
              className={`p-3 rounded-2xl border text-xs flex items-center gap-2.5 animate-fade-in ${
                isCanceledError
                  ? 'bg-amber-500/10 border-amber-500/25 text-amber-300/90'
                  : 'bg-rose-500/10 border-rose-500/25 text-rose-400'
              }`}
            >
              {isCanceledError ? (
                <Ban className="w-4 h-4 shrink-0 text-amber-400" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
              )}
              <span className="flex-1 leading-relaxed">{error}</span>
            </div>
          )}

          <BridgeRouteSelector
            sourceChain={sourceChain}
            destChain={destChain}
            onOpenSourceModal={() => setShowSourceChainModal(true)}
            onOpenDestModal={() => setShowDestChainModal(true)}
            onSwapChains={handleSwapChains}
            disabled={isTransferring}
          />

          <AssetInputPanel
            label={bridgeMode === 'gateway' ? 'GATEWAY BRIDGE AMOUNT' : 'AMOUNT TO BRIDGE'}
            amount={amount}
            onAmountChange={(val) => {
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
              if (selectedToken === 'ETH') {
                const rawBal = parseFloat(activeBalance) || 0
                const truncated = Math.floor(Math.max(0, rawBal - 0.002) * 1e4) / 1e4
                setAmount(formatDynamicAmount(truncated, { maxDecimals: 4, useGrouping: false }))
              } else {
                setAmount(maxBridgeAmount(activeBalance, amountReserves, tokenDecimals))
              }
            }}
            quickPercentages={[25, 50, 75, 100]}
            onSelectPercentage={(pct) => {
              if (selectedToken === 'ETH') {
                const rawBal = parseFloat(activeBalance) || 0
                const safeMax = Math.max(0, rawBal - 0.002)
                const truncated = Math.floor(((safeMax * pct) / 100) * 1e4) / 1e4
                const next = formatDynamicAmount(truncated, { maxDecimals: 4, useGrouping: false })
                if (parseFloat(next) > 0) {
                  setAmount(next)
                }
              } else {
                const next = bridgeAmountForPercentage(activeBalance, pct, amountReserves, tokenDecimals)
                if (parseFloat(next) > 0) {
                  setAmount(next)
                }
              }
            }}
            error={isInsufficient}
            disabled={isTransferring}
          />

          <BridgeGatewayHelper
            bridgeMode={bridgeMode}
            isInsufficient={isInsufficient}
            sourceWalletBalance={sourceWalletBalance}
            sourceChain={sourceChain}
            onSwitchToDirect={() => {
              setBridgeMode('direct')
              setSpeedTier('fast')
              setError(null)
              setIsCanceledError(false)
            }}
          />

          {isDirectCctpMinApplies && amount && parseFloat(amount) > 0 && parseFloat(amount) < MIN_DIRECT_BRIDGE_AMOUNT && (
            <div className="text-[11px] text-amber-400/90 flex items-center gap-1.5 px-3 py-2 bg-amber-500/10 border border-amber-500/20 rounded-xl animate-fade-in">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
              <span>Minimum transfer amount is {MIN_DIRECT_BRIDGE_AMOUNT.toFixed(2)} {deliveredTokenSymbol} to cover CCTP network forwarder fees.</span>
            </div>
          )}

          {isAmountBelowEstimatedFee && !(isDirectCctpMinApplies && parsedAmount < MIN_DIRECT_BRIDGE_AMOUNT) && (
            <div className="text-[11px] text-amber-400/90 flex items-center gap-1.5 px-3 py-2 bg-amber-500/10 border border-amber-500/20 rounded-xl animate-fade-in">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
              <span>Transfer amount must exceed the estimated CCTP &amp; forwarder fee ({formatFeeDecimals(liveDeductedFee)} {deliveredTokenSymbol}).</span>
            </div>
          )}

          <RecipientAddressField
            value={recipient}
            onChange={(val) => {
              setRecipient(val)
              setError(null)
              setIsCanceledError(false)
            }}
            label="RECIPIENT ADDRESS"
            placeholder="0x...."
            isValid={recipientIsValid}
            disabled={isTransferring}
            rightBadge={recipientBadge}
            chainFamily="evm"
            connectedAddress={connectedAddress}
          />

          {breakdownItems.length > 0 && (
            <TransactionBreakdown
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

  const settingsModalWindow = (
    <BridgeSettingsModal
      isOpen={showSettings}
      onClose={() => setShowSettings(false)}
      speedTier={speedTier}
      onSelectTier={handleSpeedTierChange}
      onSave={() => {
        updateWalletSettings({ bridgeSpeedTier: speedTier })
        setShowSettings(false)
      }}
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
      <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md overscroll-contain touch-none">
        {content}
      </div>
      {settingsModalWindow}
    </>
  )
}