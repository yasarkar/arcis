import { cleanTokenSymbol } from '../utils/tokenSymbol'
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  ChevronDown,
  FileText,
  Gauge,
  Globe,
  Save,
  Settings,
  Wallet,
  X,
  Zap,
} from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { erc20Abi, formatUnits, isAddress } from 'viem'
import { getNetwork, isSolanaChain } from '../config/chainMeta'
import {
  ARC_GAS_LIMITS,
  SPEED_TIERS,
  arcTransferFeeFallbackUsdc,
  estimateArcPriorityTiers,
  getDynamicArcGasOptions,
  resolveArcActualFeeUsdc,
  type SpeedTier,
} from '../config/feeTiers'
import { getGatewayDomainsForMode } from '../config/gatewayConfig'
import { MEMO_PRESETS, type MemoPreset } from '../config/memoConfig'
import {
  CHAIN_DEFS,
  getSupportedSendChainsForMode,
  getChainIconId,
  getExplorerTxUrl,
} from '../config/sendConfig'
import { getActiveArcKey, getTokenAddress, MAINNET_NETWORKS } from '../config/networks/networkRegistry'
import { useNetworkMode } from '../context/NetworkModeContext'
import { MultiChainWalletContext } from '../context/MultiChainWalletContext'
import { resolveActiveSolanaSession } from '../config/walletAuthPolicy'
import {
  getChainSupportedTokens,
  getWalletSupportedChains,
  resolveSupportedToken,
  resolveWalletSupportedChain,
} from '../config/networks/walletNetworkResolver'
import { getTokenIcon, UsdcIcon } from '../config/tokenIcons'
import { useBodyScrollLock } from '../hooks/useBodyScrollLock'
import { useChainMismatchGuard } from '../hooks/useChainMismatchGuard'
import { useClearOnWalletDisconnect } from '../hooks/useClearOnWalletDisconnect'
import { useGatewayBalance } from '../hooks/useGatewayBalance'
import { formatFiatEstimate, useLiveTokenPrices } from '../hooks/useLiveTokenPrices'
import { useWalletSettings } from '../hooks/useWalletSettings'
import { useWalletTestnetBalances } from '../hooks/useWalletTestnetBalances'
import { ensureNetwork } from '../services/chainSwitchService'
import { transferFromGateway, quoteGatewayBridgeFee, type GatewayFeeQuote } from '../services/gatewayService'
import { sendUsdcWithMemo } from '../services/memoService'
import { getResilientPublicClient, resilientGetBalance, resilientReadContract } from '../services/rpc'
import { estimateGas, readSendOutcome, resolveNativeActualFee, sendToken } from '../services/sendService'
import {
  GAS_RESERVE_POLICIES,
  computeGasReserveBarrier,
  estimateNativeGasReserveWei,
  evaluateBalanceAgainstBarrier,
  formatBarrierUnits,
  formatGasReserveNotice,
  parseFlooredUnits,
  rescaleUnitsCeil,
} from '../services/gasReserve'
import { estimateMainnetSwapPriorityTiers } from '../services/swap/mainnetSwapPriority'
import {
  isGatewayBalanceInsufficient,
  maxUsdcAfterFee,
  parseUsdcUnits,
} from '../utils/bridgeAmountUtils'
import { normalizeCircleBlockchain } from '../utils/circleBlockchain'
import { gatewayPrefillProblem } from '../utils/copilotGatewayCard'
import { sendPrefillProblem } from '../utils/copilotTransferList'
import { normalizeAppError } from '../utils/errorNormalizer'
import { addTransaction } from '../utils/history'
import { logger } from '../utils/logger'
import { saveRecipient } from '../utils/recentRecipients'
import { isValidInjectiveAddress, isValidSolanaAddress } from '../utils/address'
import { formatDynamicAmount } from '../utils/formatNumber'
import { CHAIN_NATIVE_MAP, getDisplayTokenSymbol } from '../utils/tokenUtils'
import { useBroadcast } from './BroadcastNotification'
import { ChainIcon } from './common/ChainIcon'
import { SpeedFeeSelector, type SpeedFeeMode } from './common/SpeedFeeSelector'
import { Tooltip } from './common/Tooltip'
import {
  AssetInputPanel,
  ChainSelectorModal,
  FintechActionButton,
  FintechCard,
  RecipientAddressField,
  SegmentedModeSwitch,
  SendSuccessReceipt,
  TokenSelectorModal,
  TransactionBreakdown,
  type BreakdownItem,
  type ModeOption,
  type TokenItem,
} from './fintech'
import { PrivacyLockButton } from './privacy/PrivacyLockButton'
import type { GatewayPrefill, SendPrefill } from '../types/marketplace'

/** Scoped logger: skipped best-effort work must be traceable without raw console noise. */
const log = logger.createScope('SendModal')

/**
 * Composes the receipt "Network Fee" display: the actual paid fee whenever it can
 * be resolved — Arc in USDC (same ArcScan model), every other EVM chain in its
 * native currency from its own receipt (gasUsed × effectiveGasPrice) — with
 * honest estimate/fallback text otherwise.
 */
function isArcKey(chainKey: string): boolean {
  return chainKey === 'Arc_Testnet' || chainKey === 'Arc'
}

export async function buildActualFeeDisplay(opts: {
  chainKey: string
  txHash: string
  arcFallback: string
  nativeFallback?: string
}): Promise<string> {
  const nativeSymbol = CHAIN_NATIVE_MAP[opts.chainKey]?.symbol || 'native gas'
  if (isArcKey(opts.chainKey)) {
    const actualFee = await resolveArcActualFeeUsdc(opts.txHash, getResilientPublicClient(opts.chainKey))
    return actualFee.feeUsdcExact
      ? `${actualFee.feeUsdcExact} USDC`
      : `~${opts.arcFallback} USDC (estimate, receipt unavailable)`
  }
  const nativeFee = await resolveNativeActualFee(opts.txHash, opts.chainKey)
  if (nativeFee.feeExact) {
    return `${truncateDecimalString(nativeFee.feeExact, 9)} ${nativeFee.symbol}`
  }
  return opts.nativeFallback || `Paid in ${nativeSymbol} (fee could not be resolved)`
}

/** Formats a positive number as a decimal string truncated (never rounded up) to
 * `decimals` fractional digits — safe for MAX/percentage amounts. */
export function truncateToDecimal(value: number, decimals: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  const safeDecimals = Math.min(Math.max(decimals, 0), 18)
  const factor = 10 ** safeDecimals
  const truncated = Math.floor(value * factor) / factor
  const fixed = truncated.toFixed(safeDecimals)
  return fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed
}

/** Truncates an exact decimal string (e.g. from formatUnits) without rounding. */
export function truncateDecimalString(raw: string, decimals: number): string {
  const [intPart, fracPart = ''] = raw.split('.')
  const cut = fracPart.slice(0, decimals).replace(/0+$/, '')
  return cut ? `${intPart}.${cut}` : intPart
}

const AMOUNT_PATTERN = /^\d+(\.\d+)?$/

/** Strict amount check: plain decimal notation only, bounded fractional digits, > 0. */
export function isValidAmountInput(raw: string, maxDecimals: number): boolean {
  const trimmed = raw.trim()
  if (!AMOUNT_PATTERN.test(trimmed)) return false
  const dot = trimmed.indexOf('.')
  if (dot >= 0 && trimmed.length - dot - 1 > maxDecimals) return false
  return parseFloat(trimmed) > 0
}

export function isValidEvmAddress(addr: string): boolean {
  return isAddress(addr, { strict: true })
}

export { isValidSolanaAddress, isValidInjectiveAddress }

/** Resolves the appropriate tokenAddress parameter for Circle UCW transfers */
export function resolveUcwTokenAddress(
  chain: string,
  tokenSymbol: string,
  isCustomToken: boolean,
  customAddress?: string
): string {
  if (isCustomToken && customAddress) {
    return customAddress
  }
  const nativeSymbol = CHAIN_NATIVE_MAP[chain]?.symbol
  if (tokenSymbol === 'NATIVE' || (nativeSymbol && tokenSymbol === nativeSymbol && nativeSymbol !== 'USDC')) {
    return ''
  }
  if (tokenSymbol === 'USDC') {
    // On Arc (Testnet & Mainnet), USDC is the native gas token: Circle UCW requires empty tokenAddress.
    if (chain === 'Arc_Testnet' || chain === 'Arc') return ''
    return getTokenAddress(chain, 'USDC') || ''
  }
  if (tokenSymbol === 'EURC') {
    return getTokenAddress(chain, 'EURC') || ''
  }
  if (tokenSymbol === 'cirBTC' || tokenSymbol === 'BTC') {
    return getTokenAddress(chain, 'cirBTC') || ''
  }
  if (tokenSymbol === 'WETH') {
    return getTokenAddress(chain, 'WETH') || ''
  }
  return ''
}

/** Minimal EIP-1193 provider surface used by the send flows. */
export interface Eip1193ProviderLike {
  request(args: { method: string; params?: unknown }): Promise<unknown>
}

interface CustomTokenInfo {
  address: string
  symbol: string
  decimals: number
  balance: string
}

interface SendReceiptState {
  txHash: string
  explorerUrl?: string
  gasFee: string
  blockNumber: string
  memoText?: string
  memoId?: string
}

/** Cryptographically random suffix for generated memo reference ids. */
function randomRefSuffix(): string {
  try {
    const bytes = new Uint8Array(4)
    crypto.getRandomValues(bytes)
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    return Math.random().toString(36).slice(2, 8)
  }
}

interface SendModalProps {
  isOpen: boolean
  isInline?: boolean
  onClose: () => void
  connectedAddress: string
  provider: Eip1193ProviderLike | null
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  initialChainKey?: string
  initialChainNonce?: number
  /** A Gateway transfer asked for in Ask Arco: fills the form in Gateway mode. The user still presses Send and signs. */
  gatewayPrefill?: GatewayPrefill | null
  onGatewayPrefillConsumed?: () => void
  /** One transfer of an Ask Arco list: fills the form in wallet mode. The user still presses Send and signs. */
  sendPrefill?: SendPrefill | null
  onSendPrefillConsumed?: () => void
  executeUcwTransfer?: (params: {
    destinationAddress: string
    amount: string
    tokenId?: string
    tokenAddress?: string
    tokenSymbol?: string
    blockchain?: string
    feeLevel?: 'LOW' | 'MEDIUM' | 'HIGH'
  }) => Promise<{
    success: boolean
    txHash?: string
    hashPending?: boolean
    challengeId?: string
    error?: string
  }>
  signUcwTypedData?: (params: {
    data: any
    memo?: string
    blockchain?: string
  }) => Promise<{ success: boolean; signature?: string; error?: string }>
  executeUcwContract?: (params: {
    contractAddress: string
    abiFunctionSignature?: string
    abiParameters?: any[]
    callData?: string
    amount?: string
    blockchain?: string
  }) => Promise<{ success: boolean; txHash?: string; error?: string }>
  pollUcwChallengeTx?: (challengeId: string, blockchain: string) => Promise<string | undefined>
  onSuccess?: (amount?: string, txHash?: string) => void
  surface?: 'light' | 'dark'
}

export default function SendModal({
  isOpen,
  isInline = false,
  onClose,
  connectedAddress,
  provider,
  authSource,
  initialChainKey,
  initialChainNonce,
  gatewayPrefill,
  onGatewayPrefillConsumed,
  sendPrefill,
  onSendPrefillConsumed,
  executeUcwTransfer,
  signUcwTypedData,
  executeUcwContract,
  pollUcwChallengeTx,
  onSuccess,
  surface = 'light',
}: SendModalProps) {
  const { mode: networkMode, isTestnet } = useNetworkMode()
  const activeArcKey = getActiveArcKey(networkMode)
  const gatewayDomains = useMemo(() => getGatewayDomainsForMode(networkMode), [networkMode])
  const modeSendChains = useMemo(() => getSupportedSendChainsForMode(networkMode), [networkMode])

  const { addBroadcast, updateBroadcast } = useBroadcast()
  const dialogRef = useRef<HTMLDivElement | null>(null)

  // Live Token Prices
  const { data: tokenPrices } = useLiveTokenPrices()

  // Mode Selection: 'direct' (Wallet Balance) or 'gateway' (Unified USDC Balance)
  const [sendMode, setSendMode] = useState<'direct' | 'gateway'>('direct')

  // Wallet-scoped transaction settings (isolated per connected wallet)
  const { settings: walletSettings, updateSettings: updateWalletSettings } = useWalletSettings(connectedAddress)

  // Speed & Network Execution Priority (Mainnet uses isolated mainnetSendSpeedTier)
  const isMainnet = !isTestnet
  const isUcwSession = authSource === 'ucw'
  const isPasskeySession = authSource === 'passkey'
  const normalizeSendSpeedTier = useCallback(
    (tier: SpeedTier): SpeedTier =>
      isMainnet && isUcwSession && tier === 'turbo' ? 'standard' : tier,
    [isMainnet, isUcwSession]
  )
  const persistedSpeedTier = isMainnet
    ? walletSettings.mainnetSendSpeedTier
    : walletSettings.sendSpeedTier
  const [speedTier, setSpeedTier] = useState<SpeedTier>(() =>
    normalizeSendSpeedTier(persistedSpeedTier)
  )
  const [showSettings, setShowSettings] = useState(false)
  const [isPrivateSend, setIsPrivateSend] = useState(false)

  // Sync speedTier when wallet settings, network mode, or auth source changes
  useEffect(() => {
    setSpeedTier(normalizeSendSpeedTier(persistedSpeedTier))
  }, [persistedSpeedTier, normalizeSendSpeedTier])

  // Close settings modal if user switches into Gateway mode (no user gas controls)
  useEffect(() => {
    if (sendMode === 'gateway' && showSettings) {
      setShowSettings(false)
    }
  }, [sendMode, showSettings])

  const handleSpeedTierChange = useCallback(
    (tier: SpeedTier) => {
      const normalized = normalizeSendSpeedTier(tier)
      setSpeedTier(normalized)
      updateWalletSettings(
        isMainnet ? { mainnetSendSpeedTier: normalized } : { sendSpeedTier: normalized }
      )
    },
    [isMainnet, normalizeSendSpeedTier, updateWalletSettings]
  )

  useBodyScrollLock(showSettings || (!isInline && isOpen))

  const [recipient, setRecipient] = useState('')
  const [recipientError, setRecipientError] = useState<string | null>(null)
  const [amount, setAmount] = useState('')

  // Dynamic Chain Selector (filtered by connected wallet type, active send mode & network mode)
  const supportedChainKeys = useMemo(
    () =>
      getWalletSupportedChains({
        surface: 'send',
        authSource,
        mode: sendMode,
        isTestnet,
      }),
    [authSource, sendMode, isTestnet]
  )

  const [selectedChain, setSelectedChain] = useState(() =>
    resolveWalletSupportedChain(
      initialChainKey,
      getWalletSupportedChains({ surface: 'send', authSource, mode: 'direct', isTestnet }),
      activeArcKey
    )
  )
  const [showChainModal, setShowChainModal] = useState(false)

  // Live EIP-1559 priority fee tiers for Transaction Settings (Mainnet & non-Arc EVM Testnets)
  const activeSourceNetwork = getNetwork(selectedChain)
  const mainnetSourceNetwork = isMainnet ? MAINNET_NETWORKS[selectedChain] : undefined
  const sendFeeMode: SpeedFeeMode = isUcwSession
    ? isMainnet
      ? 'circle'
      : 'circle-testnet'
    : isTestnet && isArcKey(selectedChain)
      ? 'arc-l1'
      : 'evm'

  const mainnetPriorityQuery = useQuery({
    queryKey: ['mainnet-send-priority-tiers', activeSourceNetwork?.chainId],
    enabled:
      (isOpen || isInline) &&
      showSettings &&
      sendMode === 'direct' &&
      !isUcwSession &&
      !isPasskeySession &&
      sendFeeMode === 'evm' &&
      Boolean(activeSourceNetwork?.viemChain),
    queryFn: () =>
      estimateMainnetSwapPriorityTiers(
        getResilientPublicClient(activeSourceNetwork!.viemChain),
        selectedChain,
        'Transaction Settings'
      ),
    refetchInterval: 15_000,
    retry: false,
  })

  // Sync selectedChain when initialChainKey updates (e.g. from Portfolio quick action)
  useEffect(() => {
    if (initialChainKey) {
      setSelectedChain(resolveWalletSupportedChain(initialChainKey, supportedChainKeys, activeArcKey))
    }
  }, [initialChainKey, initialChainNonce, supportedChainKeys, activeArcKey])

  // Clamp selectedChain whenever connected wallet, send mode, or network mode changes
  useEffect(() => {
    const resolved = resolveWalletSupportedChain(selectedChain, supportedChainKeys, activeArcKey)
    if (resolved !== selectedChain) {
      setSelectedChain(resolved)
    }
  }, [selectedChain, supportedChainKeys, activeArcKey])

  const {
    targetChain: sendTargetChain,
    isWrongChain: isWrongSendChain,
    isSwitching: isSwitchingSendChain,
    triggerSwitch: triggerSendSwitch,
  } = useChainMismatchGuard({
    targetChain: selectedChain,
    enabled: authSource === 'evm',
  })

  // Fallback to Gateway mode when Solana is selected for non-UCW wallets,
  // since browser EVM/Solflare Solana transfers ride Circle Gateway unified balance
  // while Circle UCW executes direct SOL/SPL transfers via its SOL EOA wallet.
  useEffect(() => {
    if (sendMode === 'direct' && authSource !== 'ucw' && selectedChain.toLowerCase().includes('solana')) {
      setSendMode('gateway')
    }
  }, [sendMode, authSource, selectedChain])

  // Only present chains for the active network mode supported by the connected wallet & send mode
  const availableSendChains = useMemo(() => {
    const chainByKey = new Map(modeSendChains.map((c) => [c.chain, c]))
    return supportedChainKeys
      .map((key) => chainByKey.get(key))
      .filter((c): c is (typeof modeSendChains)[number] => Boolean(c))
  }, [supportedChainKeys, modeSendChains])

  // Address validation helpers (EVM checksum, Solana base58, Injective bech32)
  // live at module scope above so they can be unit tested.
  // Injective & Injective_Testnet in this registry are EVM chains (adapters.viem=true, 0x... addresses).
  const isChainSolana = selectedChain.toLowerCase().includes('solana')
  const isChainInjective =
    selectedChain.toLowerCase().includes('injective') && !getNetwork(selectedChain)?.adapters?.viem

  const recipientIsValid = recipient
    ? isChainSolana
      ? isValidSolanaAddress(recipient)
      : isChainInjective
        ? isValidInjectiveAddress(recipient)
        : isValidEvmAddress(recipient)
    : false

  const [token, setToken] = useState('USDC')
  const [showTokenModal, setShowTokenModal] = useState(false)
  const [isCustom, setIsCustom] = useState(false)
  const [customTokenAddress, setCustomTokenAddress] = useState('')
  const [customTokenResult, setCustomTokenResult] = useState<CustomTokenInfo | null>(null)
  const [isInspectingCustomToken, setIsInspectingCustomToken] = useState(false)
  const [isSending, setIsSending] = useState(false)

  const [successReceipt, setSuccessReceipt] = useState<SendReceiptState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isCanceledError, setIsCanceledError] = useState(false)

  const [estimatedFee, setEstimatedFee] = useState<string | null>(null)
  const [isResolvingMax, setIsResolvingMax] = useState(false)
  const [maxReserveNotice, setMaxReserveNotice] = useState<string | null>(null)
  const maxResolveSeqRef = useRef(0)
  const [nativeBalance, setNativeBalance] = useState('0.00')
  const [ucwSolanaBalances, setUcwSolanaBalances] = useState<{ usdc: string; eurc: string; sol: string } | null>(null)
  const [ucwSolanaRefreshNonce, setUcwSolanaRefreshNonce] = useState(0)

  const [showMemoPanel, setShowMemoPanel] = useState(false)
  const [memoText, setMemoText] = useState('')
  const [customMemoId, setCustomMemoId] = useState('')
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null)

  const arcPreviewGasLimit = memoText.trim().length > 0
    ? ARC_GAS_LIMITS.memoTransfer
    : token === 'USDC' && !isCustom
      ? ARC_GAS_LIMITS.nativeTransfer
      : ARC_GAS_LIMITS.erc20Transfer

  const arcLiveFeeQuery = useQuery({
    queryKey: ['arc-send-priority-tiers', selectedChain, arcPreviewGasLimit.toString()],
    enabled:
      (isOpen || isInline) &&
      showSettings &&
      sendMode === 'direct' &&
      !isPasskeySession &&
      sendFeeMode === 'arc-l1',
    queryFn: () =>
      estimateArcPriorityTiers(getResilientPublicClient(selectedChain), arcPreviewGasLimit),
    refetchInterval: 15_000,
    retry: false,
  })

  const recordRecipient = useCallback(() => {
    if (recipient && recipient.trim()) {
      saveRecipient({
        address: recipient.trim(),
        chainFamily: isChainSolana ? 'solana' : isChainInjective ? 'injective' : 'evm',
        sourceChain: selectedChain,
      })
    }
  }, [recipient, isChainSolana, isChainInjective, selectedChain])

  // Systematic input and state clearing on wallet disconnect
  const resetFormInputs = useCallback(() => {
    setAmount('')
    setRecipient('')
    setRecipientError(null)
    setCustomTokenAddress('')
    setCustomTokenResult(null)
    setMemoText('')
    setCustomMemoId('')
    setSelectedPresetId(null)
    setShowMemoPanel(false)
    setShowSettings(false)
    setShowTokenModal(false)
    setShowChainModal(false)
    setEstimatedFee(null)
    setError(null)
    setIsCanceledError(false)
    setSuccessReceipt(null)
    setIsSending(false)
  }, [])

  // Wallet-disconnect cleanup runs through the shared clear event the app
  // dispatches (WALLET_DISCONNECT_CLEAR_EVENT) — a single mechanism, no
  // duplicate connectedAddress reset effect.
  useClearOnWalletDisconnect(resetFormInputs)

  const handleRecipientBlur = () => {
    setRecipientError(
      recipient && !recipientIsValid
        ? `Invalid address for ${selectedChain.replace(/_/g, ' ')}`
        : null
    )
  }

  const handleSelectMemoPreset = (preset: MemoPreset) => {
    setSelectedPresetId(preset.id)
    setMemoText(preset.text)
    if (preset.refIdPrefix) {
      setCustomMemoId(`${preset.refIdPrefix}-${randomRefSuffix()}`)
    }
  }

  const handleClearMemo = () => {
    setSelectedPresetId(null)
    setMemoText('')
    setCustomMemoId('')
  }

  // The Arc transaction memo contract (0x5294...e505) is predeployed on both Arc Mainnet
  // and Arc Testnet — clear it whenever leaving direct Arc USDC context.
  const isMemoContext =
    isArcKey(selectedChain) && sendMode === 'direct' && token === 'USDC' && !isCustom
  useEffect(() => {
    if (!isMemoContext && (memoText || customMemoId || selectedPresetId || showMemoPanel)) {
      setMemoText('')
      setCustomMemoId('')
      setSelectedPresetId(null)
      setShowMemoPanel(false)
    }
  }, [isMemoContext, memoText, customMemoId, selectedPresetId, showMemoPanel])

  // Clear stale receipt/errors when switching between Testnet and Mainnet
  useEffect(() => {
    setSuccessReceipt(null)
    setError(null)
    setIsCanceledError(false)
    setEstimatedFee(null)
  }, [networkMode])

  // A running transfer keeps its own values: the request is dropped, not queued behind it.
  useEffect(() => {
    if (!gatewayPrefill) return
    onGatewayPrefillConsumed?.()
    if (isSending) return
    const problem = gatewayPrefillProblem(gatewayPrefill, { networkMode, authSource, walletAddress: connectedAddress })
    setSuccessReceipt(null)
    setIsCanceledError(false)
    setMaxReserveNotice(null)
    setRecipientError(null)
    setError(problem ?? null)
    setAmount(problem ? '' : gatewayPrefill.amount ?? '')
    setRecipient(problem ? '' : gatewayPrefill.recipient ?? '')
    if (problem) return
    setIsPrivateSend(false)
    setSendMode('gateway')
    setSelectedChain(gatewayPrefill.chainKey)
  }, [gatewayPrefill, onGatewayPrefillConsumed, isSending, networkMode, authSource, connectedAddress])

  useEffect(() => {
    if (!sendPrefill) return
    onSendPrefillConsumed?.()
    if (isSending) return
    const problem = sendPrefillProblem(sendPrefill, { networkMode, authSource, walletAddress: connectedAddress })
    setSuccessReceipt(null)
    setIsCanceledError(false)
    setMaxReserveNotice(null)
    setRecipientError(null)
    // The list carries no memo, so one left from an earlier transfer must not go out with it.
    setMemoText('')
    setCustomMemoId('')
    setSelectedPresetId(null)
    setError(problem ?? null)
    setAmount(problem ? '' : sendPrefill.amount)
    setRecipient(problem ? '' : sendPrefill.recipient)
    if (problem) return
    setIsPrivateSend(false)
    setIsCustom(false)
    setSendMode('direct')
    setSelectedChain(sendPrefill.chainKey)
    setToken(sendPrefill.token)
  }, [sendPrefill, onSendPrefillConsumed, isSending, networkMode, authSource, connectedAddress])

  // Active Solana session filtered by network mode (Mainnet restricts to Solflare)
  const multiChainWallet = useContext(MultiChainWalletContext)
  const activeSolana = useMemo(
    () => resolveActiveSolanaSession(multiChainWallet?.solana, networkMode),
    [multiChainWallet?.solana, networkMode]
  )
  const activeSolanaAddress = activeSolana.address
  const activeSolanaProvider = activeSolana.providerName

  // Solana-only users spend directly from their Circle Gateway unified balance
  useEffect(() => {
    if (!connectedAddress && activeSolanaAddress && sendMode === 'direct') {
      setSendMode('gateway')
    }
  }, [connectedAddress, activeSolanaAddress, sendMode])

  // Load connected wallet balances for the active network mode & Gateway unified balance
  const { walletBalances, refetch: refetchWalletBalances } = useWalletTestnetBalances(connectedAddress, { networkMode })
  const {
    balances: gatewayBalances,
    totalBalance: gatewayTotalBalance,
    refresh: refreshGatewayBalances,
  } = useGatewayBalance(connectedAddress, networkMode, activeSolanaAddress || undefined)

  const usdcWalletBalance =
    authSource === 'ucw' && isChainSolana
      ? ucwSolanaBalances?.usdc || '0.00'
      : walletBalances[selectedChain]?.usdc || '0.00'
  const eurcWalletBalance =
    authSource === 'ucw' && isChainSolana
      ? ucwSolanaBalances?.eurc || '0.00'
      : walletBalances[selectedChain]?.eurc || '0.00'
  const cirbtcWalletBalance = walletBalances[selectedChain]?.cirbtc || '0.00000'
  const wethWalletBalance = walletBalances[selectedChain]?.weth || '0.0000'

  // Dynamically supported tokens for the selected network, wallet, and send mode
  const supportedTokenDescriptors = useMemo(
    () =>
      getChainSupportedTokens({
        surface: 'send',
        chainKey: selectedChain,
        authSource,
        mode: sendMode,
      }),
    [selectedChain, authSource, sendMode]
  )

  // Reset custom token state if switching to Gateway mode
  useEffect(() => {
    if (sendMode === 'gateway') {
      if (isCustom) setIsCustom(false)
      if (token !== 'USDC') setToken('USDC')
    }
  }, [sendMode, isCustom, token])

  // Reset to a supported token if selected token is not supported on the active chain/mode
  useEffect(() => {
    if (sendMode === 'gateway' || isCustom || token === 'NATIVE') return
    const resolved = resolveSupportedToken(token, supportedTokenDescriptors)
    if (resolved !== token) {
      setToken(resolved)
    }
  }, [sendMode, isCustom, token, supportedTokenDescriptors])

  const nativeSymbol = CHAIN_NATIVE_MAP[selectedChain]?.symbol
  const isNative =
    !isCustom &&
    (token === 'NATIVE' ||
      (nativeSymbol && token === nativeSymbol && nativeSymbol !== 'USDC'))
  const evmSendGasLimit = isArcKey(selectedChain)
    ? arcPreviewGasLimit
    : isNative
      ? ARC_GAS_LIMITS.nativeTransfer
      : ARC_GAS_LIMITS.erc20Transfer

  // Determine active balance depending on send mode and token selection
  const activeBalance =
    sendMode === 'gateway'
      ? gatewayTotalBalance || '0.00'
      : isCustom
        ? customTokenResult?.balance || '0.00'
        : token === 'USDC'
          ? usdcWalletBalance
          : token === 'EURC'
            ? eurcWalletBalance
            : token === 'cirBTC'
              ? cirbtcWalletBalance
              : token === 'WETH'
                ? wethWalletBalance
                : isNative
                  ? nativeBalance
                  : '0.00'

  const activeToken = sendMode === 'gateway' ? 'USDC' : isCustom ? customTokenAddress : token
  const tokenSymbol =
    sendMode === 'gateway'
      ? 'USDC'
      : isCustom
        ? customTokenResult?.symbol || 'Custom Token'
        : isNative && nativeSymbol
          ? nativeSymbol
          : getDisplayTokenSymbol(selectedChain, token)

  // Amount precision rules per token (custom tokens expose their own decimals).
  const amountDecimals = isCustom
    ? customTokenResult?.decimals ?? 18
    : isNative
      ? CHAIN_NATIVE_MAP[selectedChain]?.decimals ?? 18
      : token === 'cirBTC'
        ? 8
        : token === 'WETH'
          ? 18
          : 6

  // Gas is debited from the transferred asset itself when the native currency is
  // being sent (NATIVE anywhere, native USDC on Arc) — reserve it in the checks.
  const feeInSentAsset =
    sendMode === 'direct' &&
    !isCustom &&
    (isNative || (isArcKey(selectedChain) && token === 'USDC'))

  // Live per-domain Circle Gateway `/v1/estimate` quotes (zero hardcoded per-chain fee tables).
  const isGatewayUcwSession = sendMode === 'gateway' && authSource === 'ucw'
  const isEvmOrUcwGateway = Boolean(sendMode === 'gateway' && (provider || authSource === 'ucw'))

  const eligibleEvmGatewayDomains = useMemo(() => {
    if (!isEvmOrUcwGateway) return []
    return gatewayBalances.filter(
      (b) =>
        !isSolanaChain(b.chainKey) &&
        gatewayDomains[b.chainKey] !== undefined &&
        parseUsdcUnits(b.balance) > 0n
    )
  }, [isEvmOrUcwGateway, gatewayBalances, gatewayDomains])

  const fundedGatewayDomainsKey = eligibleEvmGatewayDomains
    .map((b) => `${b.chainKey}:${b.balance}`)
    .join('|')

  const [gatewayDomainQuoteState, setGatewayDomainQuoteState] = useState<{
    status: 'idle' | 'loading' | 'ready' | 'unavailable'
    quotes: Record<string, GatewayFeeQuote>
  }>({ status: 'idle', quotes: {} })
  const [gatewayQuoteRetryNonce, setGatewayQuoteRetryNonce] = useState(0)

  useEffect(() => {
    if (
      (!isOpen && !isInline) ||
      !isEvmOrUcwGateway ||
      gatewayDomains[selectedChain] === undefined ||
      eligibleEvmGatewayDomains.length === 0
    ) {
      setGatewayDomainQuoteState({ status: 'idle', quotes: {} })
      return
    }
    let cancelled = false
    const controller = new AbortController()
    setGatewayDomainQuoteState({ status: 'loading', quotes: {} })

    const amtUnits = parseUsdcUnits(amount)
    const delayMs = amtUnits > 0n ? 250 : 0

    const timer = setTimeout(async () => {
      const results = await Promise.all(
        eligibleEvmGatewayDomains.map(async (b) => {
          const probeAmount = amtUnits > 0n ? amount : b.balance
          const q = await quoteGatewayBridgeFee({
            sourceChain: b.chainKey,
            destinationChain: selectedChain,
            amount: probeAmount,
            account: connectedAddress,
            recipient: recipientIsValid ? recipient : connectedAddress,
            useForwarder: isGatewayUcwSession,
            mode: networkMode,
            signal: controller.signal,
          })
          return [b.chainKey, q] as const
        })
      )
      if (cancelled) return
      const nextQuotes: Record<string, GatewayFeeQuote> = {}
      for (const [chainKey, q] of results) {
        if (q) nextQuotes[chainKey] = q
      }
      if (Object.keys(nextQuotes).length > 0) {
        setGatewayDomainQuoteState({ status: 'ready', quotes: nextQuotes })
      } else {
        setGatewayDomainQuoteState({ status: 'unavailable', quotes: {} })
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
    isEvmOrUcwGateway,
    selectedChain,
    fundedGatewayDomainsKey,
    amount,
    connectedAddress,
    recipient,
    recipientIsValid,
    isGatewayUcwSession,
    networkMode,
    gatewayDomains,
    gatewayQuoteRetryNonce,
  ])

  const isGatewayQuoteLoading =
    isEvmOrUcwGateway &&
    gatewayDomains[selectedChain] !== undefined &&
    eligibleEvmGatewayDomains.length > 0 &&
    (gatewayDomainQuoteState.status === 'idle' || gatewayDomainQuoteState.status === 'loading')
  const isGatewayQuoteUnavailable =
    isEvmOrUcwGateway &&
    gatewayDomains[selectedChain] !== undefined &&
    eligibleEvmGatewayDomains.length > 0 &&
    gatewayDomainQuoteState.status === 'unavailable'

  // Pick the highest-spendable single Gateway domain (or destination domain when it covers the amount).
  const gatewayDomainSummary = useMemo(() => {
    if (!isEvmOrUcwGateway || gatewayDomainQuoteState.status !== 'ready') {
      return {
        bestSpendableUsdc: 0,
        bestSpendableStr: '0',
        activeQuote: null as GatewayFeeQuote | null,
        activeSourceChain: null as string | null,
        anyCoversAmount: false,
      }
    }
    const amtUnits = parseUsdcUnits(amount)
    let bestSendableUnits = 0n
    let bestQuote: GatewayFeeQuote | null = null
    let bestSourceChain: string | null = null
    let coveringQuote: GatewayFeeQuote | null = null
    let coveringSourceChain: string | null = null

    for (const b of eligibleEvmGatewayDomains) {
      const q = gatewayDomainQuoteState.quotes[b.chainKey]
      if (!q) continue
      const balUnits = parseUsdcUnits(b.balance)
      const sendableUnits = balUnits > q.maxFeeUnits ? balUnits - q.maxFeeUnits : 0n
      if (!bestQuote || sendableUnits > bestSendableUnits) {
        bestSendableUnits = sendableUnits
        bestQuote = q
        bestSourceChain = b.chainKey
      }
      if (amtUnits > 0n && !isGatewayBalanceInsufficient(amount, b.balance, q.minRequiredFeeUnits)) {
        if (b.chainKey === selectedChain || !coveringQuote) {
          coveringQuote = q
          coveringSourceChain = b.chainKey
        }
      }
    }

    const bestSpendableStr =
      bestSendableUnits > 0n ? maxUsdcAfterFee(Number(bestSendableUnits) / 1e6, 0n) : '0'
    return {
      bestSpendableUsdc: Number(bestSendableUnits) / 1e6,
      bestSpendableStr,
      activeQuote: coveringQuote ?? bestQuote,
      activeSourceChain: coveringSourceChain ?? bestSourceChain,
      anyCoversAmount: coveringQuote !== null,
    }
  }, [isEvmOrUcwGateway, gatewayDomainQuoteState, eligibleEvmGatewayDomains, amount, selectedChain])

  // Centralized bigint gas-reserve barrier for Direct transfers (margin from GAS_RESERVE_POLICIES.send).
  const rawDirectFeeStr = feeInSentAsset
    ? ((estimatedFee || '').replace('<', '').trim() ||
      (isTestnet && isArcKey(selectedChain) ? arcTransferFeeFallbackUsdc(token, false, speedTier) : '0'))
    : '0'
  const directBalanceUnits = parseFlooredUnits(activeBalance, amountDecimals)
  const directFeeDecimals = feeInSentAsset
    ? Math.max(amountDecimals, (rawDirectFeeStr.split('.')[1] || '').length)
    : amountDecimals
  const directGasReserveUnits = feeInSentAsset
    ? rescaleUnitsCeil(parseFlooredUnits(rawDirectFeeStr, directFeeDecimals), directFeeDecimals, amountDecimals)
    : 0n
  const directBarrier = evaluateBalanceAgainstBarrier({
    connected: Boolean(connectedAddress),
    amount,
    balanceUnits: directBalanceUnits,
    decimals: amountDecimals,
    paysGasFromAsset: feeInSentAsset,
    nativeBalanceUnits: directBalanceUnits,
    nativeDecimals: amountDecimals,
    gasReserveUnits: directGasReserveUnits,
    marginBps: GAS_RESERVE_POLICIES.send.marginBps,
  })
  const feeReserve = Number(formatUnits(directBarrier.effectiveReserveUnits, amountDecimals))

  // Balance sufficiency check (Gateway checks exact single-domain amount + live minRequiredFee;
  // Direct transfer reserves gas via centralized gasReserve barrier when paid in the sent asset).
  const isInsufficient = isEvmOrUcwGateway
    ? parseUsdcUnits(amount) > 0n
      ? eligibleEvmGatewayDomains.length === 0
        ? true
        : gatewayDomainQuoteState.status === 'ready'
          ? !gatewayDomainSummary.anyCoversAmount
          : false
      : false
    : directBarrier.isInsufficient

  // Spendable balance after reserving fees — used by MAX / quick percentages.
  // In Gateway mode, MAX is capped to the largest single-domain sendable balance.
  const spendableBalance = isEvmOrUcwGateway
    ? gatewayDomainSummary.bestSpendableUsdc
    : Number(formatUnits(directBarrier.maxSpendableUnits, amountDecimals))

  // Fetch Circle UCW Solana balances (SOL, USDC, EURC) when UCW Direct Solana is active
  useEffect(() => {
    if (!isOpen || authSource !== 'ucw' || sendMode !== 'direct' || !isChainSolana) {
      return
    }
    let isMounted = true
    const fetchUcwSolana = async () => {
      try {
        const res = await fetch(`/api/ucw?action=getWalletBalances&networkMode=${networkMode}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            blockchain: normalizeCircleBlockchain(selectedChain),
            networkMode,
          }),
        })
        const data = await res.json().catch(() => null)
        if (!isMounted || !res.ok || !data?.success) return
        const rows: any[] = Array.isArray(data.balances) ? data.balances : []
        const usdcMint = (getTokenAddress(selectedChain, 'USDC') || '').toLowerCase()
        const eurcMint = (getTokenAddress(selectedChain, 'EURC') || '').toLowerCase()
        let usdc = '0.00'
        let eurc = '0.00'
        let sol = '0.00'
        for (const row of rows) {
          const sym = String(row?.token?.symbol || '').toUpperCase()
          const addr = String(row?.token?.tokenAddress || '').toLowerCase()
          const amt = String(row?.amount || '0')
          if (row?.token?.isNative || sym === 'SOL') {
            sol = truncateDecimalString(amt, 6)
          } else if (sym === 'USDC' || (usdcMint && addr === usdcMint)) {
            usdc = truncateDecimalString(amt, 6)
          } else if (sym === 'EURC' || (eurcMint && addr === eurcMint)) {
            eurc = truncateDecimalString(amt, 6)
          }
        }
        if (isMounted) {
          setUcwSolanaBalances({ usdc, eurc, sol })
          setNativeBalance(sol)
        }
      } catch (e) {
        log.debug('Failed to fetch UCW Solana balances:', e)
      }
    }
    fetchUcwSolana()
    return () => {
      isMounted = false
    }
  }, [isOpen, authSource, sendMode, isChainSolana, selectedChain, networkMode, ucwSolanaRefreshNonce])

  // Fetch native token balance from RPC when native token is selected in Direct mode (EVM only)
  useEffect(() => {
    if (!connectedAddress || !isOpen) return

    if (sendMode !== 'direct' || isCustom || !isNative || isChainSolana) return

    let isMounted = true
    const fetchNativeBal = async () => {
      try {
        const rpcClient = getResilientPublicClient(selectedChain)
        const bal = await resilientGetBalance(rpcClient, { address: connectedAddress as `0x${string}` })
        const decimals = CHAIN_NATIVE_MAP[selectedChain]?.decimals || 18
        const formatted = truncateDecimalString(formatUnits(bal, decimals), 8)
        if (isMounted) {
          setNativeBalance(formatted)
        }
      } catch (e) {
        console.error('[SendModal] Failed to fetch native balance:', e)
        if (isMounted) setNativeBalance('0.00')
      }
    }

    fetchNativeBal()
    return () => {
      isMounted = false
    }
  }, [selectedChain, token, isCustom, connectedAddress, isOpen, sendMode, isNative])

  // Custom ERC-20 Token Contract Inspection Effect
  useEffect(() => {
    if (!isOpen || sendMode !== 'direct' || !isCustom) return

    const trimmedAddress = customTokenAddress.trim()
    if (!isValidEvmAddress(trimmedAddress)) {
      setCustomTokenResult(null)
      return
    }

    let isMounted = true
    setIsInspectingCustomToken(true)

    const inspectToken = async () => {
      // Debounce so typing does not fire an RPC round trip per keystroke.
      await new Promise((resolve) => setTimeout(resolve, 400))
      if (!isMounted) return
      try {
        const client = getResilientPublicClient(selectedChain)

        const [symbol, decimals, balance] = await Promise.all([
          resilientReadContract(client, {
            address: trimmedAddress as `0x${string}`,
            abi: erc20Abi,
            functionName: 'symbol',
          }),
          resilientReadContract(client, {
            address: trimmedAddress as `0x${string}`,
            abi: erc20Abi,
            functionName: 'decimals',
          }),
          connectedAddress
            ? resilientReadContract(client, {
              address: trimmedAddress as `0x${string}`,
              abi: erc20Abi,
              functionName: 'balanceOf',
              args: [connectedAddress as `0x${string}`],
            })
            : BigInt(0),
        ])

        const cleanSymbol = cleanTokenSymbol(symbol)
        if (!cleanSymbol) throw new Error('The token symbol has hidden or look-alike characters.')
        if (isMounted) {
          setCustomTokenResult({
            address: trimmedAddress,
            symbol: cleanSymbol,
            decimals: Number(decimals),
            balance: truncateDecimalString(formatUnits(balance, Number(decimals)), Math.min(Number(decimals), 8)),
          })
          setIsInspectingCustomToken(false)
        }
      } catch (err) {
        console.error('[SendModal] Custom token inspection failed:', err)
        if (isMounted) {
          setCustomTokenResult(null)
          setIsInspectingCustomToken(false)
        }
      }
    }

    inspectToken()
    return () => {
      isMounted = false
    }
  }, [customTokenAddress, isCustom, selectedChain, connectedAddress, isOpen, sendMode])

  // Clear stale fee estimates when gas-affecting inputs change and cancel pending MAX fills.
  useEffect(() => {
    maxResolveSeqRef.current += 1
    setIsResolvingMax(false)
    setMaxReserveNotice(null)
    if (sendMode === 'direct') setEstimatedFee(null)
  }, [selectedChain, token, customTokenAddress, speedTier, sendMode])

  // Fee estimation
  useEffect(() => {
    if (!isOpen || !amount || parseFloat(amount) <= 0) {
      setEstimatedFee(null)
      return
    }

    let isMounted = true
    const calculateFee = async () => {
      // Debounce so typing does not fire a fee estimation round trip per keystroke.
      await new Promise((resolve) => setTimeout(resolve, 400))
      if (!isMounted) return
      if (sendMode === 'gateway') {
        setEstimatedFee('0.00')
        return
      }
      try {
        if (isArcKey(selectedChain)) {
          const isMemo = memoText.trim().length > 0
          const isNativeUsdc = token === 'USDC'
          const gasLimit = isMemo
            ? ARC_GAS_LIMITS.memoTransfer
            : isNativeUsdc
              ? ARC_GAS_LIMITS.nativeTransfer
              : ARC_GAS_LIMITS.erc20Transfer

          // On Arc Testnet, direct EVM sends & memo transfers sign with getDynamicArcGasOptions(speedTier),
          // so prefer the live dynamic tier estimate first so Breakdown reflects the chosen speed tier.
          let quoted: string | null = null
          if (isTestnet) {
            const gasRes = await getDynamicArcGasOptions(
              getResilientPublicClient(selectedChain),
              speedTier,
              gasLimit
            )
            quoted = gasRes.estimatedCostUsdc
          } else if (provider && recipientIsValid) {
            try {
              const engineQuote = await estimateGas(
                provider,
                selectedChain,
                isCustom ? customTokenAddress : token,
                recipient,
                amount || '1'
              )
              const feeNum = engineQuote?.fee ? parseFloat(formatUnits(BigInt(engineQuote.fee), 18)) : 0
              if (feeNum > 0) quoted = formatDynamicAmount(feeNum, { maxDecimals: 5, useGrouping: false })
            } catch {
              // Engine quote unavailable — UI shows "At signing" on Mainnet.
            }
          }
          if (isMounted) {
            setEstimatedFee(quoted)
          }
        } else if (!provider) {
          if (isMounted) setEstimatedFee(null)
        } else {
          const gasRes = await estimateGas(
            provider,
            selectedChain,
            isCustom ? customTokenAddress : token,
            recipientIsValid ? recipient : undefined,
            amount || '1'
          )
          if (isMounted) setEstimatedFee(null)
          if (isMounted && gasRes?.fee) {
            const nativeInfo = CHAIN_NATIVE_MAP[selectedChain]
            const decimals = nativeInfo?.decimals ?? 18
            const formatted = formatUnits(BigInt(gasRes.fee), decimals)
            const feeNum = parseFloat(formatted)
            setEstimatedFee(
              feeNum > 0
                ? formatDynamicAmount(feeNum, { maxDecimals: 5, useGrouping: false })
                : null
            )
          }
        }
      } catch (err) {
        if (isMounted) {
          setEstimatedFee(
            isTestnet && isArcKey(selectedChain)
              ? arcTransferFeeFallbackUsdc(token, memoText.trim().length > 0, speedTier)
              : null
          )
        }
      }
    }

    calculateFee()
    return () => {
      isMounted = false
    }
  }, [
    isOpen,
    amount,
    sendMode,
    selectedChain,
    provider,
    token,
    customTokenAddress,
    isCustom,
    recipient,
    recipientIsValid,
    speedTier,
    memoText,
    isTestnet,
  ])

  // Reset modal state on open
  useEffect(() => {
    if (isOpen) {
      setIsSending(false)
      setSuccessReceipt(null)
      setError(null)
      setIsCanceledError(false)
      setEstimatedFee(null)
      setShowSettings(false)
    }
  }, [isOpen])

  // ESC: close the Settings overlay first, otherwise close the modal (never
  // while a nested selector modal owns the keyboard).
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (showSettings) {
        setShowSettings(false)
        return
      }
      if (showTokenModal || showChainModal) return
      if (!isInline && isOpen) onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [showSettings, showTokenModal, showChainModal, isInline, isOpen, onClose])

  // Modal-mode accessibility: initial focus and Tab trap (background scroll is handled by useBodyScrollLock)
  useEffect(() => {
    if (isInline || !isOpen) return
    const node = dialogRef.current
    node?.focus()
    const handleTab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !node) return
      const focusables = Array.from(
        node.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
        )
      )
      if (focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement as HTMLElement | null
      if (e.shiftKey) {
        if (active === first || active === node || !node.contains(active)) {
          e.preventDefault()
          last.focus()
        }
      } else if (active === last || !node.contains(active)) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', handleTab)
    return () => {
      window.removeEventListener('keydown', handleTab)
    }
  }, [isOpen, isInline])

  // Send execution
  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSending || isSwitchingSendChain) return
    setError(null)
    setIsCanceledError(false)
    setSuccessReceipt(null)

    if (isWrongSendChain) {
      const res = await triggerSendSwitch()
      if (!res.success) {
        setIsCanceledError(Boolean(res.isCanceled))
        setError(
          res.error ||
            `Failed to switch to ${sendTargetChain?.name || selectedChain.replace(/_/g, ' ')}.`
        )
      }
      return
    }

    if (!recipientIsValid) {
      const recipientMsg = `Please enter a valid recipient address for ${selectedChain.replace(/_/g, ' ')}`
      setError(recipientMsg)
      setRecipientError(recipientMsg)
      setIsCanceledError(false)
      return
    }

    const maxAmountDecimals = sendMode === 'gateway' ? 6 : amountDecimals
    if (!isValidAmountInput(amount, maxAmountDecimals)) {
      setError(`Please enter a valid amount (max ${maxAmountDecimals} decimal places)`)
      setIsCanceledError(false)
      return
    }

    const sendAmt = parseFloat(amount)
    if (isNaN(sendAmt) || sendAmt <= 0) {
      setError('Please enter a valid amount')
      setIsCanceledError(false)
      return
    }

    if (sendMode === 'direct' && isCustom && (!customTokenAddress || !customTokenResult || isInspectingCustomToken)) {
      setError(
        customTokenAddress
          ? 'Custom token contract has not been verified yet. Wait for the inspection to complete.'
          : 'Please enter a valid custom token address'
      )
      setIsCanceledError(false)
      return
    }

    setIsSending(true)

    const displayToken = isCustom
      ? customTokenResult?.symbol || 'Custom Token'
      : getDisplayTokenSymbol(selectedChain, token)
    const tokenIcon = isCustom ? undefined : getTokenIcon(displayToken) || getTokenIcon(token)
    const effectiveToken = sendMode === 'gateway' ? 'USDC' : displayToken
    const effectiveTokenIcon = sendMode === 'gateway' ? UsdcIcon : tokenIcon

    const broadcastId = addBroadcast({
      type: 'send',
      title: sendMode === 'gateway' ? `Sending ${effectiveToken} via Gateway...` : `Sending ${effectiveToken}...`,
      status: 'pending',
      badgeText: 'Pending',
      details: {
        amount,
        tokenSymbol: effectiveToken,
        tokenIcon: effectiveTokenIcon,
        recipient,
        network: selectedChain,
        networkMode,
        memo: isMemoContext && memoText.trim() ? memoText.trim() : undefined,
      },
    })

    // A transfer that was submitted but not proven: no receipt, no history entry and no success.
    const showUnconfirmedSend = (txHash: string) => {
      const pendingText =
        'The transfer was submitted, but its result is not confirmed yet. Check your wallet history before retrying: it may still settle.'
      setError(pendingText)
      setIsCanceledError(false)
      setIsSending(false)
      updateBroadcast(broadcastId, {
        type: 'send',
        title: 'Transfer Submitted — Confirmation Pending',
        status: 'pending',
        badgeText: 'Pending',
        message: pendingText,
        details: {
          amount,
          tokenSymbol: effectiveToken,
          tokenIcon: effectiveTokenIcon,
          recipient,
          network: selectedChain,
          networkMode,
          ...(txHash && { txHash, explorerUrl: getExplorerTxUrl(selectedChain, txHash, networkMode) }),
        },
      })
    }

    // ── 1. Circle User-Controlled Wallet (UCW) Direct Pathway ─
    if (authSource === 'ucw' && sendMode === 'direct') {
      if (!executeUcwTransfer) {
        const errorText = 'Wallet transfer handler is not initialized. Please refresh or re-authenticate.'
        setError(errorText)
        setIsSending(false)
        updateBroadcast(broadcastId, {
          type: 'send',
          title: 'Transfer Failed',
          status: 'failed',
          badgeText: 'Failed',
          message: errorText,
          details: {
            amount,
            tokenSymbol: displayToken,
            tokenIcon,
            recipient,
            network: selectedChain,
            networkMode,
          },
        })
        return
      }

      try {
        const circleFeeLevel: 'LOW' | 'MEDIUM' | 'HIGH' = isMainnet
          ? (speedTier === 'standard' ? 'MEDIUM' : 'HIGH')
          : (speedTier === 'turbo' ? 'HIGH' : speedTier === 'fast' ? 'MEDIUM' : 'LOW')
        const circleBlockchain = normalizeCircleBlockchain(selectedChain)
        const resolvedToken = isCustom ? customTokenResult?.symbol || activeToken : activeToken
        const resolvedAddress = resolveUcwTokenAddress(
          selectedChain,
          resolvedToken,
          isCustom,
          customTokenAddress
        )

        const ucwResult = await executeUcwTransfer({
          destinationAddress: recipient,
          amount,
          tokenSymbol: resolvedToken,
          tokenAddress: resolvedAddress,
          blockchain: circleBlockchain,
          feeLevel: circleFeeLevel,
        })

        if (!ucwResult.success) {
          throw new Error(ucwResult.error || 'Transfer authorization was canceled or failed.')
        }
        if (!ucwResult.txHash) {
          // The challenge was submitted but Circle has not published an on-chain hash yet. Keep
          // the broadcast pending with background polling instead of reporting premature success.
          const pendingText =
            'Transfer submitted to your Circle wallet, but the on-chain transaction hash is not ' +
            'available yet. Check your transaction history before retrying — it may still settle.'
          setError(pendingText)
          setIsSending(false)
          const challengeId = ucwResult.challengeId
          const canPollHash = Boolean(challengeId && pollUcwChallengeTx)
          updateBroadcast(broadcastId, {
            type: 'send',
            title: 'Transfer Submitted — Confirmation Pending',
            status: 'pending',
            badgeText: canPollHash ? 'Indexing' : 'Pending',
            details: {
              amount,
              tokenSymbol: displayToken,
              tokenIcon,
              recipient,
              network: selectedChain,
              networkMode,
              indexingOnChain: canPollHash,
            },
            txPoller: canPollHash
              ? () => pollUcwChallengeTx!(challengeId!, circleBlockchain)
              : undefined,
            pendingSuccess: {
              title: `${displayToken} Transferred Successfully`,
              badgeText: 'Confirmed',
            },
            onTxResolved: (resolvedHash) => {
              refetchWalletBalances()
              refreshGatewayBalances()
              if (isChainSolana) setUcwSolanaRefreshNonce((n) => n + 1)
              addTransaction({
                type: 'send',
                txHash: resolvedHash,
                amount,
                tokenSymbol: displayToken,
                sourceChain: selectedChain,
                networkMode,
                recipient,
                userAddress: connectedAddress,
                status: 'success',
                isPrivate: isPrivateSend,
              })
              onSuccess?.(amount, resolvedHash)
            },
          })
          return
        }
        const txHash = ucwResult.txHash

        const explorerUrl = txHash ? getExplorerTxUrl(selectedChain, txHash, networkMode) : undefined
        const gasFeeText = await buildActualFeeDisplay({
          chainKey: selectedChain,
          txHash,
          arcFallback: arcTransferFeeFallbackUsdc('USDC'),
        })

        setSuccessReceipt({
          txHash,
          explorerUrl,
          gasFee: gasFeeText,
          blockNumber: 'Circle MPC Confirmed',
        })
        recordRecipient()
        // Keep the form locked until the receipt is on screen — unlocking earlier
        // re-enabled the form mid-await and allowed a second (double) send.
        setIsSending(false)

        updateBroadcast(broadcastId, {
          type: 'send',
          title: `${displayToken} Transferred Successfully`,
          status: 'success',
          badgeText: 'Confirmed',
          details: {
            amount,
            tokenSymbol: displayToken,
            tokenIcon,
            recipient,
            network: selectedChain,
            networkMode,
            txHash,
            explorerUrl,
          },
        })

        refetchWalletBalances()
        refreshGatewayBalances()
        if (isChainSolana) setUcwSolanaRefreshNonce((n) => n + 1)
        addTransaction({
          type: 'send',
          txHash,
          amount,
          tokenSymbol: displayToken,
          sourceChain: selectedChain,
          networkMode,
          recipient,
          userAddress: connectedAddress,
          status: 'success',
          isPrivate: isPrivateSend,
        })
        onSuccess?.(amount, txHash)
        return
      } catch (err) {
        console.error('[SendModal] Circle UCW transfer failed:', err)
        const normalized = normalizeAppError(err)
        const isCanceled = normalized.isCanceled
        const errMsg = normalized.message || (err instanceof Error ? err.message : '') || 'Transfer failed'

        setError(errMsg)
        setIsSending(false)
        setIsCanceledError(isCanceled)

        const status = isCanceled ? 'canceled' : 'failed'
        const title = isCanceled ? 'Transfer Cancelled' : 'Transfer Failed'
        const badgeText = isCanceled ? 'Canceled' : 'Failed'

        updateBroadcast(broadcastId, {
          type: 'send',
          title,
          status,
          badgeText,
          message: errMsg,
          details: {
            amount,
            tokenSymbol: displayToken,
            tokenIcon,
            recipient,
            network: selectedChain,
            networkMode,
          },
        })
        return
      }
    }

    // ── 2. Standard Browser EIP-1193 Provider / UCW Gateway / Solana Gateway Pathway ──
    const canSpendViaSolanaGateway = Boolean(
      sendMode === 'gateway' && activeSolanaAddress && activeSolanaProvider
    )
    const canSpendViaUcwGateway = Boolean(sendMode === 'gateway' && authSource === 'ucw')
    if (provider || canSpendViaSolanaGateway || canSpendViaUcwGateway) {
      try {
        if (sendMode === 'gateway') {
          if (gatewayDomains[selectedChain] === undefined) {
            const errorText = `Circle Gateway is not supported on ${selectedChain.replace(/_/g, ' ')}. Please switch to Direct Wallet mode or select a Gateway-supported network.`
            setError(errorText)
            setIsSending(false)
            updateBroadcast(broadcastId, {
              type: 'send',
              title: 'Gateway Send Failed',
              status: 'failed',
              badgeText: 'Failed',
              message: errorText,
              details: {
                amount,
                tokenSymbol: 'USDC',
                tokenIcon: UsdcIcon,
                recipient,
                network: selectedChain,
                networkMode,
              },
            })
            return
          }

          // Circle Gateway draws the transfer from a single source domain whose
          // balance must cover amount + live Circle `/v1/estimate` maxFee.
          // Prefer the destination chain, then the first domain that fully covers the transfer.
          const eligibleBalances =
            provider || canSpendViaUcwGateway
              ? gatewayBalances.filter((b) => (canSpendViaUcwGateway ? !isSolanaChain(b.chainKey) : true))
              : gatewayBalances.filter((b) => isSolanaChain(b.chainKey))

          const liveDomainQuotes: Record<string, GatewayFeeQuote> = { ...gatewayDomainQuoteState.quotes }
          if (provider || canSpendViaUcwGateway) {
            const missingDomains = eligibleBalances.filter(
              (b) =>
                !isSolanaChain(b.chainKey) &&
                gatewayDomains[b.chainKey] !== undefined &&
                parseUsdcUnits(b.balance) > 0n &&
                !liveDomainQuotes[b.chainKey]
            )
            if (missingDomains.length > 0) {
              const fetched = await Promise.all(
                missingDomains.map(async (b) => {
                  const q = await quoteGatewayBridgeFee({
                    sourceChain: b.chainKey,
                    destinationChain: selectedChain,
                    amount,
                    account: connectedAddress,
                    recipient,
                    useForwarder: canSpendViaUcwGateway,
                    mode: networkMode,
                  })
                  return [b.chainKey, q] as const
                })
              )
              for (const [chainKey, q] of fetched) {
                if (q) liveDomainQuotes[chainKey] = q
              }
            }
          }

          const fundedEvmBalances = eligibleBalances.filter(
            (b) => !isSolanaChain(b.chainKey) && gatewayDomains[b.chainKey] !== undefined && parseUsdcUnits(b.balance) > 0n
          )
          if (
            (provider || canSpendViaUcwGateway) &&
            fundedEvmBalances.length > 0 &&
            fundedEvmBalances.every((b) => !liveDomainQuotes[b.chainKey])
          ) {
            const errorText =
              'Circle Gateway fee estimate is unavailable. Transfer was not signed; retry when the fee quote is available.'
            setError(errorText)
            setIsSending(false)
            updateBroadcast(broadcastId, {
              type: 'send',
              title: 'Gateway Send Failed',
              status: 'failed',
              badgeText: 'Failed',
              message: errorText,
              details: {
                amount,
                tokenSymbol: 'USDC',
                tokenIcon: UsdcIcon,
                recipient,
                network: selectedChain,
                networkMode,
              },
            })
            return
          }

          const coveringSources = eligibleBalances.filter((b) => {
            if (gatewayDomains[b.chainKey] === undefined) return false
            if (isSolanaChain(b.chainKey)) return parseUsdcUnits(b.balance) >= parseUsdcUnits(amount)
            const q = liveDomainQuotes[b.chainKey]
            return q ? !isGatewayBalanceInsufficient(amount, b.balance, q.minRequiredFeeUnits) : false
          })
          const sourceBalItem =
            coveringSources.find((b) => b.chainKey === selectedChain) || coveringSources[0]
          if (!sourceBalItem && eligibleBalances.length > 0) {
            const largestDomainBalance = eligibleBalances.reduce(
              (max, b) => Math.max(max, parseFloat(b.balance) || 0),
              0
            )
            const refFeeUsdc =
              gatewayDomainSummary.activeQuote?.minRequiredFeeUsdc ??
              Object.values(liveDomainQuotes)[0]?.minRequiredFeeUsdc
            const feeText =
              refFeeUsdc !== undefined
                ? `~${formatDynamicAmount(refFeeUsdc, { maxDecimals: 6 })} USDC`
                : 'the estimated'
            const errorText =
              `No single Gateway network covers ${amount} USDC plus ${feeText} Gateway fee. ` +
              (largestDomainBalance > 0
                ? `Largest balance on one network: ${largestDomainBalance.toFixed(2)} USDC — reduce the amount or consolidate balances first.`
                : 'No confirmed Gateway balance is available yet.')
            setError(errorText)
            setIsSending(false)
            updateBroadcast(broadcastId, {
              type: 'send',
              title: 'Gateway Send Failed',
              status: 'failed',
              badgeText: 'Failed',
              message: errorText,
              details: {
                amount,
                tokenSymbol: 'USDC',
                tokenIcon: UsdcIcon,
                recipient,
                network: selectedChain,
                networkMode,
              },
            })
            return
          }
          const effectiveSourceChain =
            sourceBalItem?.chainKey ||
            (!provider && !canSpendViaUcwGateway && activeSolanaAddress
              ? networkMode === 'mainnet'
                ? 'Solana'
                : 'Solana_Devnet'
              : gatewayDomains[selectedChain] !== undefined
                ? selectedChain
                : activeArcKey)

          let txHash = ''
          let explorerUrl: string | undefined
          if (canSpendViaUcwGateway) {
            if (!signUcwTypedData || !executeUcwContract) {
              throw new Error(
                'Circle Gateway signer is not initialized. Please refresh or re-authenticate.'
              )
            }
            const { executeUcwGatewayTransfer } = await import('../services/gatewayUcwService')
            const ucwGwRes = await executeUcwGatewayTransfer({
              amount,
              sourceChain: effectiveSourceChain,
              destChain: selectedChain,
              recipientAddress: recipient,
              connectedAddress,
              mode: networkMode,
              signTypedData: signUcwTypedData,
              executeUcwContract,
              resolveChallengeTx: pollUcwChallengeTx,
            })
            txHash = ucwGwRes.mintTxHash || ''
            explorerUrl =
              ucwGwRes.destExplorerUrl ||
              (txHash ? getExplorerTxUrl(selectedChain, txHash, networkMode) : undefined)
          } else if (isSolanaChain(effectiveSourceChain) && activeSolanaAddress && activeSolanaProvider) {
            const { spendSolanaUnifiedBalance } = await import('../services/solanaGatewayService')
            const solSpendRes = await spendSolanaUnifiedBalance({
              providerType: activeSolanaProvider,
              ownerAddress: activeSolanaAddress,
              amount,
              destinationChain: selectedChain,
              recipientAddress: recipient,
              mode: networkMode,
            })
            txHash = solSpendRes.txHash || ''
            explorerUrl =
              solSpendRes.explorerUrl ||
              (txHash ? getExplorerTxUrl(selectedChain, txHash, networkMode) : undefined)
          } else if (provider) {
            const gatewayRes = await transferFromGateway({
              provider,
              sourceChain: effectiveSourceChain,
              destinationChain: selectedChain,
              amount,
              recipient,
              sourceChainDef: CHAIN_DEFS[effectiveSourceChain] || CHAIN_DEFS[activeArcKey],
              destinationChainDef: CHAIN_DEFS[selectedChain] || CHAIN_DEFS[activeArcKey],
              mode: networkMode,
            })
            txHash = gatewayRes.mintTxHash || ''
            explorerUrl = txHash ? getExplorerTxUrl(selectedChain, txHash, networkMode) : undefined
          } else {
            throw new Error('Connect an EVM wallet or Solflare to spend from Circle Gateway.')
          }

          if (!txHash) {
            showUnconfirmedSend('')
            return
          }

          const isSameDomain =
            gatewayDomains[effectiveSourceChain] === gatewayDomains[selectedChain]
          setSuccessReceipt({
            txHash,
            explorerUrl,
            gasFee: isSameDomain
              ? '0% Gateway transfer fee'
              : `0.005% Gateway transfer fee ≈ ${formatDynamicAmount(sendAmt * 0.00005, { maxDecimals: 6 })} USDC (max fee buffer reserved)`,
            blockNumber: 'Instant Gateway Finalized',
          })
          recordRecipient()
          setIsSending(false)

          updateBroadcast(broadcastId, {
            type: 'send',
            title: `${effectiveToken} Transferred Successfully`,
            status: 'success',
            badgeText: 'Confirmed',
            details: {
              amount,
              tokenSymbol: effectiveToken,
              tokenIcon: effectiveTokenIcon,
              recipient,
              sourceChain: effectiveSourceChain,
              network: selectedChain,
              networkMode,
              txHash,
              explorerUrl,
            },
          })

          refetchWalletBalances()
          refreshGatewayBalances()
          addTransaction({
            type: 'send',
            txHash,
            amount,
            tokenSymbol: 'USDC',
            sourceChain: effectiveSourceChain,
            destChain: selectedChain,
            networkMode,
            recipient,
            userAddress: isSolanaChain(effectiveSourceChain)
              ? activeSolanaAddress || connectedAddress
              : connectedAddress,
            status: 'success',
            isPrivate: isPrivateSend,
          })
          onSuccess?.(amount, txHash)
        } else {
          // Check if Arc Native Transaction Memo is active (Arc Mainnet & Testnet)
          const isArcMemoActive =
            isArcKey(selectedChain) && activeToken === 'USDC' && memoText.trim().length > 0

          if (isArcMemoActive) {
            const memoResult = await sendUsdcWithMemo(
              provider,
              recipient,
              amount,
              memoText.trim(),
              customMemoId.trim() || undefined,
              speedTier,
              networkMode
            )
            const txHash = memoResult.txHash

            const explorerUrl = txHash ? getExplorerTxUrl(selectedChain, txHash, networkMode) : undefined
            const actualFee = await resolveArcActualFeeUsdc(txHash, getResilientPublicClient(selectedChain))

            setSuccessReceipt({
              txHash,
              explorerUrl,
              gasFee: actualFee.feeUsdcExact
                ? `${actualFee.feeUsdcExact} USDC`
                : memoResult.gasFeeUsdc
                  ? `${memoResult.gasFeeUsdc} USDC`
                  : `~${arcTransferFeeFallbackUsdc('USDC', true)} USDC (estimate, receipt unavailable)`,
              blockNumber: memoResult.blockNumber.toString(),
              memoText: memoResult.memoText,
              memoId: memoResult.memoId,
            })
            recordRecipient()
            setIsSending(false)

            updateBroadcast(broadcastId, {
              type: 'send',
              title: `${displayToken} Transferred Successfully`,
              status: 'success',
              badgeText: 'Confirmed',
              details: {
                amount,
                tokenSymbol: displayToken,
                tokenIcon,
                recipient,
                network: selectedChain,
                networkMode,
                memo: memoText.trim(),
                txHash,
                explorerUrl,
              },
            })

            refetchWalletBalances()
            refreshGatewayBalances()
            addTransaction({
              type: 'send',
              txHash,
              amount,
              tokenSymbol: displayToken,
              sourceChain: selectedChain,
              networkMode,
              recipient,
              userAddress: connectedAddress,
              status: 'success',
              isPrivate: isPrivateSend,
              memo: memoText.trim(),
              memoId: memoResult.memoId,
            })
            onSuccess?.(amount, txHash)
          } else {
            const result = await sendToken(provider, selectedChain, activeToken, recipient, amount, {
              speedTier,
              networkMode,
            })
            const { state, txHash } = readSendOutcome(result)
            if (state === 'reverted') {
              throw new Error(
                `The transfer failed on-chain. No ${displayToken} was sent; only the network fee was charged.${txHash ? ` Transaction: ${txHash}` : ''}`
              )
            }
            if (state === 'pending') {
              showUnconfirmedSend(txHash)
              return
            }

            const explorerUrl = txHash ? getExplorerTxUrl(selectedChain, txHash, networkMode) : undefined
            const gasFeeText = await buildActualFeeDisplay({
              chainKey: selectedChain,
              txHash,
              arcFallback: estimatedFee || arcTransferFeeFallbackUsdc(activeToken),
              nativeFallback: estimatedFee
                ? `~${estimatedFee} ${CHAIN_NATIVE_MAP[selectedChain]?.symbol || 'native gas'} (estimate, fee not yet resolved)`
                : undefined,
            })

            setSuccessReceipt({
              txHash,
              explorerUrl,
              gasFee: gasFeeText,
              blockNumber: 'Instant BFT Finalized',
            })
            recordRecipient()
            setIsSending(false)

            updateBroadcast(broadcastId, {
              type: 'send',
              title: `${displayToken} Transferred Successfully`,
              status: 'success',
              badgeText: 'Confirmed',
              details: {
                amount,
                tokenSymbol: displayToken,
                tokenIcon,
                recipient,
                network: selectedChain,
                networkMode,
                txHash,
                explorerUrl,
              },
            })

            refetchWalletBalances()
            refreshGatewayBalances()
            addTransaction({
              type: 'send',
              txHash,
              amount,
              tokenSymbol: displayToken,
              sourceChain: selectedChain,
              networkMode,
              recipient,
              userAddress: connectedAddress,
              status: 'success',
              isPrivate: isPrivateSend,
            })
            onSuccess?.(amount, txHash)
          }
        }
      } catch (err) {
        console.error('[SendModal] Token transfer failed:', err)
        const normalized = normalizeAppError(err)
        const isCanceled = normalized.isCanceled
        const errMsg = normalized.message

        setError(errMsg)
        setIsSending(false)
        setIsCanceledError(isCanceled)

        const status = isCanceled ? 'canceled' : 'failed'
        const title = isCanceled
          ? (sendMode === 'gateway' ? 'Gateway Send Canceled' : 'Sending Canceled')
          : (sendMode === 'gateway' ? 'Gateway Send Failed' : (normalized.title || 'Transfer Failed'))
        const badgeText = isCanceled ? 'Canceled' : 'Failed'

        updateBroadcast(broadcastId, {
          type: 'send',
          title,
          status,
          badgeText,
          message: errMsg,
          details: {
            amount,
            tokenSymbol: effectiveToken,
            tokenIcon: effectiveTokenIcon,
            recipient,
            network: selectedChain,
            networkMode,
            memo: isMemoContext && memoText.trim() ? memoText.trim() : undefined,
          },
        })
      }
    } else {
      const errorText = 'No wallet provider found. Please connect your Web3 wallet or log in with Circle.'
      setError(errorText)
      setIsSending(false)
      updateBroadcast(broadcastId, {
        type: 'send',
        title: 'Wallet Disconnected',
        status: 'failed',
        badgeText: 'Failed',
        message: errorText,
        details: {
          amount,
          tokenSymbol: effectiveToken,
          tokenIcon: effectiveTokenIcon,
          recipient,
          network: selectedChain,
          networkMode,
        },
      })
    }
  }

  // Resolve live fee reserve BEFORE filling amount on MAX/percentage so full balance never flashes first.
  const handleQuickPercentage = async (pct: number) => {
    if (isEvmOrUcwGateway) {
      setMaxReserveNotice(null)
      if (isGatewayQuoteLoading || isGatewayQuoteUnavailable) return
      if (!Number.isFinite(spendableBalance) || spendableBalance <= 0) return
      setAmount(truncateToDecimal((spendableBalance * pct) / 100, amountDecimals))
      return
    }
    if (directBalanceUnits <= 0n) {
      setMaxReserveNotice(null)
      return
    }

    let reserveUnits = directGasReserveUnits
    const needsLiveReserve = feeInSentAsset && !estimatedFee
    if (needsLiveReserve) {
      const seq = ++maxResolveSeqRef.current
      setIsResolvingMax(true)
      try {
        let freshFeeStr: string | null = null
        let freshReserveUnits = 0n

        if (isArcKey(selectedChain)) {
          const isMemo = memoText.trim().length > 0
          const gasLimit = isMemo
            ? ARC_GAS_LIMITS.memoTransfer
            : token === 'USDC'
              ? ARC_GAS_LIMITS.nativeTransfer
              : ARC_GAS_LIMITS.erc20Transfer

          const est = await estimateNativeGasReserveWei({
            chainKey: selectedChain,
            speedTier,
            gasLimit,
          })
          if (est) {
            freshReserveUnits = rescaleUnitsCeil(est.reserveWei, est.nativeDecimals, amountDecimals)
            const feeNum = Number(formatUnits(est.reserveWei, est.nativeDecimals))
            freshFeeStr = feeNum > 0 ? formatDynamicAmount(feeNum, { maxDecimals: 5, useGrouping: false }) : null
          } else if (isTestnet) {
            const fallbackStr = arcTransferFeeFallbackUsdc(token, isMemo, speedTier)
            const fbDec = Math.max(amountDecimals, (fallbackStr.split('.')[1] || '').length)
            freshReserveUnits = rescaleUnitsCeil(parseFlooredUnits(fallbackStr, fbDec), fbDec, amountDecimals)
            freshFeeStr = fallbackStr
          }
        } else if (provider) {
          const gasRes = await estimateGas(
            provider,
            selectedChain,
            isCustom ? customTokenAddress : token,
            recipientIsValid ? recipient : undefined,
            activeBalance
          ).catch(() => null)
          if (gasRes?.fee) {
            const nativeDec = CHAIN_NATIVE_MAP[selectedChain]?.decimals ?? 18
            const rawWei = BigInt(gasRes.fee)
            freshReserveUnits = rescaleUnitsCeil(rawWei, nativeDec, amountDecimals)
            const feeNum = Number(formatUnits(rawWei, nativeDec))
            freshFeeStr = feeNum > 0 ? formatDynamicAmount(feeNum, { maxDecimals: 5, useGrouping: false }) : null
          } else {
            const est = await estimateNativeGasReserveWei({
              chainKey: selectedChain,
              speedTier,
              gasLimit: ARC_GAS_LIMITS.nativeTransfer,
            })
            if (est) {
              freshReserveUnits = rescaleUnitsCeil(est.reserveWei, est.nativeDecimals, amountDecimals)
              const feeNum = Number(formatUnits(est.reserveWei, est.nativeDecimals))
              freshFeeStr = feeNum > 0 ? formatDynamicAmount(feeNum, { maxDecimals: 5, useGrouping: false }) : null
            }
          }
        }

        if (maxResolveSeqRef.current !== seq) return
        if (freshReserveUnits > 0n) {
          reserveUnits = freshReserveUnits
          if (freshFeeStr) setEstimatedFee(freshFeeStr)
        }
      } finally {
        if (maxResolveSeqRef.current === seq) setIsResolvingMax(false)
      }
    }

    const barrier = computeGasReserveBarrier({
      balanceUnits: directBalanceUnits,
      decimals: amountDecimals,
      paysGasFromAsset: feeInSentAsset,
      nativeBalanceUnits: directBalanceUnits,
      nativeDecimals: amountDecimals,
      gasReserveUnits: reserveUnits,
      marginBps: GAS_RESERVE_POLICIES.send.marginBps,
    })
    if (barrier.maxSpendableUnits <= 0n) {
      setMaxReserveNotice(null)
      setAmount('0')
      return
    }
    const nextUnits =
      pct >= 100
        ? barrier.maxSpendableUnits
        : (barrier.maxSpendableUnits * BigInt(Math.round(pct))) / 100n
    setMaxReserveNotice(
      pct >= 100 && feeInSentAsset && barrier.effectiveReserveUnits > 0n
        ? formatGasReserveNotice({
            reserveUnits: barrier.effectiveReserveUnits,
            nativeDecimals: amountDecimals,
            nativeSymbol: tokenSymbol,
            chainLabel: activeSourceNetwork?.name,
          })
        : null
    )
    setAmount(formatBarrierUnits(nextUnits, amountDecimals))
  }

  const sendChainItems = useMemo(() => {
    if (!connectedAddress || isCustom || sendMode === 'gateway') return availableSendChains

    return availableSendChains.map((c) => {
      const bal = walletBalances[c.chain]
      const nativeSym = CHAIN_NATIVE_MAP[c.chain]?.symbol || bal?.nativeSymbol
      let rawBal: string | undefined
      let resolvedSymbol = token === 'NATIVE' ? nativeSym : token

      if (token === 'USDC') {
        rawBal = getTokenAddress(c.chain, 'USDC') || isArcKey(c.chain) ? bal?.usdc : undefined
      } else if (token === 'EURC') {
        rawBal = getTokenAddress(c.chain, 'EURC') ? bal?.eurc : undefined
      } else if (token === 'cirBTC') {
        rawBal = getTokenAddress(c.chain, 'cirBTC') ? bal?.cirbtc : undefined
      } else if (token === 'WETH') {
        rawBal = getTokenAddress(c.chain, 'WETH') ? bal?.weth : undefined
        resolvedSymbol = 'WETH'
      } else if (token === 'ETH') {
        if (nativeSym === 'ETH') {
          rawBal = bal?.nativeAmount
          resolvedSymbol = 'ETH'
        } else if (getTokenAddress(c.chain, 'WETH')) {
          rawBal = bal?.weth
          resolvedSymbol = 'WETH'
        }
      } else if (nativeSym && (token === nativeSym || token === 'NATIVE')) {
        rawBal = bal?.nativeAmount
      }

      if (rawBal === undefined) return c
      return {
        ...c,
        balance: formatDynamicAmount(rawBal, { maxDecimals: token === 'cirBTC' ? 5 : 4 }),
        balanceSymbol: resolvedSymbol,
      }
    })
  }, [
    availableSendChains,
    connectedAddress,
    isCustom,
    sendMode,
    walletBalances,
    token,
  ])

  // Token list for selector modal (derived dynamically from walletNetworkResolver
  // backed by Master Network Registry; Gateway mode exposes USDC only).
  const tokenList: TokenItem[] = useMemo(() => {
    return supportedTokenDescriptors.map((descriptor) => {
      const sym = descriptor.symbol
      const icon = getTokenIcon(sym)
      const balance =
        sendMode === 'gateway'
          ? gatewayTotalBalance || '0.00'
          : sym === 'USDC'
            ? usdcWalletBalance
            : sym === 'EURC'
              ? eurcWalletBalance
              : sym === 'cirBTC'
                ? cirbtcWalletBalance
                : sym === 'WETH'
                  ? wethWalletBalance
                  : descriptor.isNative
                    ? nativeBalance
                    : '0.00'

      return {
        symbol: sym,
        name: descriptor.name,
        icon,
        web3TokenSymbol: !icon && descriptor.isNative ? sym.toLowerCase() : undefined,
        balance,
      }
    })
  }, [
    supportedTokenDescriptors,
    sendMode,
    gatewayTotalBalance,
    usdcWalletBalance,
    eurcWalletBalance,
    cirbtcWalletBalance,
    wethWalletBalance,
    nativeBalance,
  ])

  // Mode Options
  const modeOptions: ModeOption[] = [
    {
      id: 'direct',
      label: 'Direct wallet',
      icon: <Wallet className="w-3.5 h-3.5" />,
    },
    {
      id: 'gateway',
      label: 'Gateway fast',
      icon: (
        <Zap
          className={`w-3.5 h-3.5 ${
            sendMode === 'gateway'
              ? 'text-[var(--v2-accent)]'
              : 'text-[var(--v2-ink-muted)]'
          }`}
        />
      ),
    },
  ]

  // Transaction Breakdown Items
  const breakdownItems: BreakdownItem[] = useMemo(() => {
    const chainDisplayName = selectedChain.replace(/_/g, ' ')
    const chainIconId = getChainIconId(selectedChain)
    const amtNum = parseFloat(amount || '0')

    const feeRowLabel = sendMode === 'gateway' ? 'Gateway Fee' : 'Network Fee'
    const feeRowValueText =
      sendMode === 'gateway'
        ? isEvmOrUcwGateway
          ? isGatewayQuoteLoading
            ? 'Estimating…'
            : isGatewayQuoteUnavailable
              ? 'Unavailable'
              : gatewayDomainSummary.activeQuote
                ? `≤ ${formatDynamicAmount(gatewayDomainSummary.activeQuote.maxFeeUsdc, { maxDecimals: 6 })} USDC`
                : '—'
          : `0.00 ${CHAIN_NATIVE_MAP[gatewayDomainSummary.activeSourceChain || selectedChain]?.symbol || 'USDC'}`
        : estimatedFee
          ? `${estimatedFee} ${CHAIN_NATIVE_MAP[selectedChain]?.symbol || 'USDC'}`
          : isMainnet
            ? 'At signing'
            : isArcKey(selectedChain)
              ? `~${estimatedFee || arcTransferFeeFallbackUsdc(token, false, speedTier)} USDC`
              : `<0.001 ${CHAIN_NATIVE_MAP[selectedChain]?.symbol || 'USDC'}`

    const items: BreakdownItem[] = [
      {
        label: 'Recipient Gets',
        tooltip: 'The exact net amount that will be delivered to the recipient address.',
        value: `${amount && amtNum > 0 ? amount : '0.00'} ${tokenSymbol}`,
      },
      {
        label: feeRowLabel,
        tooltip:
          sendMode === 'gateway'
            ? isGatewayUcwSession
              ? 'Live Circle Gateway maxFee ceiling covering source burn gas, transfer fee, and Circle Forwarding Service destination mint. Recipient receives the full amount.'
              : isEvmOrUcwGateway
                ? 'Live Circle Gateway maxFee ceiling covering source burn gas and transfer fee. Circle only debits the actual fee at burn time; recipient receives the full amount.'
                : 'Instant (<1 sec) finality powered by Circle Gateway Unified Balance.'
            : isMainnet
              ? 'Estimated network fee from live simulation when available. Final fee is determined at signing.'
              : 'Dynamic pre-flight gas estimate based on real-time network base fees, priority tips, and simulation. Final gas fee is determined upon on-chain execution.',
        value: (
          <div className="flex items-center justify-end gap-1.5">
            <div className="w-4 h-4 rounded-full overflow-hidden flex items-center justify-center shrink-0">
              <ChainIcon
                chainKeyOrIconId={selectedChain}
                name={chainDisplayName}
                size={16}
                className="rounded-full"
              />
            </div>
            <span>{feeRowValueText}</span>
          </div>
        ),
      },
      ...(sendMode === 'gateway'
        ? [
            {
              label: 'Estimated Arrival',
              tooltip: 'The estimated time required for the transfer to achieve onchain finality.',
              value: '< 1 sec',
            },
          ]
        : isPasskeySession
          ? [
              {
                label: 'Execution Priority',
                tooltip: 'Passkey smart-account transfers are sponsored by Circle Gas Station.',
                value: 'Sponsored (Gas Station)',
              },
            ]
        : isMainnet || isUcwSession || !isArcKey(selectedChain)
          ? [
              {
                label: 'Execution Priority',
                tooltip: isUcwSession
                  ? 'Circle network fee level applied when your Circle wallet signs this transfer.'
                  : 'EIP-1559 priority fee setting applied on-chain. Standard lets your wallet choose the final fee.',
                value: isUcwSession
                  ? isMainnet
                    ? speedTier === 'standard'
                      ? 'Standard (Circle Medium)'
                      : 'Fast (Circle High)'
                    : speedTier === 'turbo'
                      ? 'Turbo (Circle High)'
                      : speedTier === 'fast'
                        ? 'Fast (Circle Medium)'
                        : 'Standard (Circle Low)'
                  : speedTier === 'turbo'
                    ? 'Turbo (+50% tip)'
                    : speedTier === 'fast'
                      ? 'Fast (+25% tip)'
                      : 'Standard (Wallet default)',
              },
            ]
          : [
              {
                label: 'Estimated Arrival',
                tooltip: 'The estimated time required for the transfer to achieve onchain finality.',
                value: SPEED_TIERS[speedTier]?.timeEstimate?.arcL1 || '< 5 sec',
              },
            ]),
      {
        label: 'Total Debited',
        tooltip: 'The total amount that will be deducted from your wallet balance including fees.',
        value: (() => {
          if (!amount || amtNum <= 0) return `0.00 ${tokenSymbol}`
          if (sendMode === 'gateway') {
            return `${amount} ${tokenSymbol}`
          }
          if (isMainnet && !estimatedFee) {
            return `${amount} ${tokenSymbol} + network fee`
          }
          const gasCost = estimatedFee
            ? parseFloat(estimatedFee.replace('<', ''))
            : isArcKey(selectedChain)
              ? parseFloat(arcTransferFeeFallbackUsdc(token, false, speedTier))
              : 0.0005
          if (tokenSymbol === 'USDC' && (isArcKey(selectedChain) || !CHAIN_NATIVE_MAP[selectedChain] || CHAIN_NATIVE_MAP[selectedChain]?.symbol === 'USDC')) {
            return `${formatDynamicAmount(amtNum + gasCost, { maxDecimals: isArcKey(selectedChain) ? 6 : 4 })} USDC`
          }
          return `${amount} ${tokenSymbol} + ${gasCost} ${CHAIN_NATIVE_MAP[selectedChain]?.symbol || 'USDC'}`
        })(),
      },
    ]

    return items
  }, [
    sendMode,
    estimatedFee,
    speedTier,
    selectedChain,
    amount,
    token,
    tokenSymbol,
    isMainnet,
    isUcwSession,
    isPasskeySession,
    isEvmOrUcwGateway,
    isGatewayUcwSession,
    isGatewayQuoteLoading,
    isGatewayQuoteUnavailable,
    gatewayDomainSummary,
  ])

  // Dynamic Button State
  const canSendFromActiveWallet = Boolean(
    connectedAddress || (sendMode === 'gateway' && activeSolanaAddress && activeSolanaProvider)
  )
  const ctaButtonState = useMemo(() => {
    if (!canSendFromActiveWallet) {
      return { disabled: true, text: 'CONNECT WALLET', loading: false }
    }
    if (sendMode === 'gateway' && gatewayDomains[selectedChain] === undefined) {
      return {
        disabled: true,
        text: `${selectedChain.replace(/_/g, ' ').toUpperCase()} NOT SUPPORTED ON GATEWAY`,
        loading: false,
      }
    }
    if (isSwitchingSendChain) {
      return {
        disabled: true,
        text: `SWITCHING TO ${(sendTargetChain?.name || selectedChain.replace(/_/g, ' ')).toUpperCase()}...`,
        loading: true,
      }
    }
    if (isWrongSendChain) {
      return {
        disabled: false,
        text: `SWITCH TO ${(sendTargetChain?.name || selectedChain.replace(/_/g, ' ')).toUpperCase()}`,
        loading: false,
        icon: <Globe className="w-4 h-4" />,
      }
    }
    if (!amount || parseFloat(amount) <= 0) {
      return { disabled: true, text: 'ENTER AN AMOUNT', loading: false }
    }
    if (!isValidAmountInput(amount, sendMode === 'gateway' ? 6 : amountDecimals)) {
      return { disabled: true, text: 'INVALID AMOUNT FORMAT', loading: false }
    }
    if (!recipient) {
      return { disabled: true, text: 'ENTER RECIPIENT ADDRESS', loading: false }
    }
    if (!recipientIsValid) {
      return { disabled: true, text: 'INVALID RECIPIENT FORMAT', loading: false }
    }
    if (isCustom && isInspectingCustomToken) {
      return { disabled: true, text: 'INSPECTING TOKEN...', loading: true }
    }
    if (isCustom && !customTokenResult) {
      return { disabled: true, text: 'VERIFY TOKEN CONTRACT', loading: false }
    }
    if (isGatewayQuoteLoading) {
      return { disabled: true, text: 'ESTIMATING GATEWAY FEE...', loading: true }
    }
    if (isGatewayQuoteUnavailable) {
      return { disabled: true, text: 'FEE QUOTE UNAVAILABLE', loading: false }
    }
    if (isInsufficient) {
      return { disabled: true, text: `INSUFFICIENT ${tokenSymbol} BALANCE`, loading: false }
    }
    if (isSending) {
      return {
        disabled: true,
        text: 'SENDING...',
        loading: true,
      }
    }
    return {
      disabled: false,
      text: `SEND ${tokenSymbol}`,
      loading: false,
      icon: <ArrowUpRight className="w-4 h-4" />,
    }
  }, [
    canSendFromActiveWallet,
    connectedAddress,
    amount,
    recipient,
    recipientIsValid,
    isInsufficient,
    isSending,
    tokenSymbol,
    authSource,
    sendMode,
    selectedChain,
    amountDecimals,
    isCustom,
    isInspectingCustomToken,
    customTokenResult,
    isSwitchingSendChain,
    isWrongSendChain,
    sendTargetChain,
    gatewayDomains,
    isGatewayQuoteLoading,
    isGatewayQuoteUnavailable,
  ])

  if (!isOpen && !isInline) return null

  // Header Actions
  const headerActions = (
    <>
      {/* Network Selector Pill */}
      <button
        type="button"
        disabled={isSending || !!successReceipt}
        onClick={() => setShowChainModal(true)}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] text-xs font-medium text-[var(--v2-ink)] transition-[background-color,border-color,color] duration-150 cursor-pointer select-none disabled:opacity-55 disabled:cursor-not-allowed v2-focus-ring"
      >
        <div className="w-4 h-4 rounded-full overflow-hidden flex items-center justify-center shrink-0">
          <ChainIcon
            chainKeyOrIconId={selectedChain}
            name={selectedChain.replace(/_/g, ' ')}
            size={16}
            className="rounded-full"
          />
        </div>
        <span className="truncate max-w-[110px]">{selectedChain.replace(/_/g, ' ')}</span>
        <ChevronDown className="w-3 h-3 shrink-0 text-[var(--v2-ink-muted)]" />
      </button>

      {/* Privacy Lock Toggle */}
      <PrivacyLockButton
        isPrivate={isPrivateSend}
        onToggle={() => setIsPrivateSend((prev) => !prev)}
        disabled={isSending || !!successReceipt}
        size="md"
        surface="light"
      />

      {/* Settings Toggle (hidden in Gateway mode where user gas priority does not apply) */}
      {sendMode !== 'gateway' && (
        <Tooltip
          content={
            <span className="flex items-center gap-1.5 font-medium whitespace-nowrap">
              <Gauge
                aria-hidden="true"
                className="w-3.5 h-3.5 shrink-0 text-[var(--v2-accent)]"
              />
              <span>Speed &amp; fee preferences</span>
            </span>
          }
          position="bottom"
          align="end"
          surface="light"
        >
          <button
            type="button"
            aria-label="Transaction settings"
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

      {/* Close button if modal */}
      {!isInline && (
        <button
          type="button"
          aria-label="Close send modal"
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
      title="Send"
      icon={<ArrowUpRight className="w-4 h-4" />}
      isInline={isInline}
      maxWidth={isInline ? 640 : 540}
      minHeight={isInline ? 'auto' : undefined}
      headerActions={headerActions}
      surface="light"
    >
      {/* Success View */}
      {successReceipt ? (
        <SendSuccessReceipt
          surface={surface}
          amount={amount}
          tokenSymbol={tokenSymbol}
          tokenIcon={isCustom ? undefined : getTokenIcon(tokenSymbol)}
          recipient={recipient}
          connectedAddress={connectedAddress}
          network={selectedChain}
          networkIconId={getChainIconId(selectedChain)}
          txHash={successReceipt.txHash}
          explorerUrl={successReceipt.explorerUrl}
          gasFee={successReceipt.gasFee}
          blockNumber={successReceipt.blockNumber}
          memoText={successReceipt.memoText}
          memoId={successReceipt.memoId}
          isInline={isInline}
          onSendAgain={() => {
            setSuccessReceipt(null)
            setIsSending(false)
            setAmount('')
            setRecipient('')
            setRecipientError(null)
            setMemoText('')
            setCustomMemoId('')
            setSelectedPresetId(null)
            setShowMemoPanel(false)
          }}
          onClose={onClose}
        />
      ) : (
        <form onSubmit={handleSend} className="flex flex-col gap-4 flex-1 justify-between">
          {/* Mode Switcher Tabs */}
          <SegmentedModeSwitch
            surface={surface}
            options={modeOptions}
            activeId={sendMode}
            onChange={(mode) => {
              if (mode === 'direct' && authSource !== 'ucw' && selectedChain.toLowerCase().includes('solana')) {
                setSelectedChain(activeArcKey)
              }
              if (mode === 'gateway' && (gatewayDomains[selectedChain] === undefined || (authSource === 'ucw' && selectedChain.toLowerCase().includes('solana')))) {
                setSelectedChain(activeArcKey)
              }
              setSendMode(mode)
              setError(null)
              setIsCanceledError(false)
              setSuccessReceipt(null)
            }}
            disabled={isSending}
          />

          {/* Error / Rejection Alert */}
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

          {/* Amount Input Panel */}
          <AssetInputPanel
            surface="light"
            label={sendMode === 'gateway' ? 'Gateway send amount' : 'Amount to send'}
            amount={amount}
            onAmountChange={(val) => {
              setMaxReserveNotice(null)
              setAmount(val)
            }}
            tokenSymbol={tokenSymbol}
            tokenIcon={isCustom ? undefined : getTokenIcon(tokenSymbol)}
            web3TokenSymbol={isNative && !getTokenIcon(tokenSymbol) ? nativeSymbol?.toLowerCase() : undefined}
            onSelectToken={sendMode === 'direct' ? () => setShowTokenModal(true) : undefined}
            tokenListAvailable={sendMode === 'direct'}
            balance={activeBalance}
            onMaxClick={() => {
              void handleQuickPercentage(100)
            }}
            quickPercentages={[25, 50, 75, 100]}
            onSelectPercentage={(pct) => {
              void handleQuickPercentage(pct)
            }}
            fiatEstimate={formatFiatEstimate(amount, tokenSymbol, tokenPrices)}
            disabled={isSending || isResolvingMax}
            error={isInsufficient}
            gasReserveNotice={!isEvmOrUcwGateway && amount ? maxReserveNotice : null}
          />

          {isGatewayQuoteUnavailable && (
            <div
              role="status"
              className="flex items-center justify-between gap-2 px-3.5 py-2.5 border rounded-xl animate-fade-in text-xs text-[var(--v2-testnet)] bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/25"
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

          {isEvmOrUcwGateway && parseUsdcUnits(amount) > 0n && isInsufficient && gatewayDomainSummary.activeQuote && (
            <div
              role="alert"
              className="flex items-center gap-1.5 px-3.5 py-2.5 border rounded-xl animate-fade-in text-xs text-[var(--v2-testnet)] bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/25"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[var(--v2-testnet)]" />
              <span>
                {gatewayDomainSummary.bestSpendableUsdc <= 0
                  ? `No single Gateway domain balance exceeds the estimated Gateway fee (~${formatDynamicAmount(gatewayDomainSummary.activeQuote.minRequiredFeeUsdc, { maxDecimals: 6 })} USDC).`
                  : `Total with Gateway fee (~${formatDynamicAmount(gatewayDomainSummary.activeQuote.minRequiredFeeUsdc, { maxDecimals: 6 })} USDC) exceeds any single domain balance. Max sendable: ${gatewayDomainSummary.bestSpendableStr} USDC.`}
              </span>
            </div>
          )}

          {/* Recipient Address Field */}
          <RecipientAddressField
            surface={surface}
            label="Recipient address"
            value={recipient}
            onChange={(val) => {
              setRecipient(val)
              setRecipientError(null)
            }}
            placeholder={
              isChainSolana
                ? 'sol...'
                : isChainInjective
                  ? 'inj...'
                  : '0x....'
            }
            isValid={recipientIsValid}
            onBlur={handleRecipientBlur}
            error={recipientError}
            disabled={isSending}
            chainFamily={isChainSolana ? 'solana' : isChainInjective ? 'injective' : 'evm'}
            connectedAddress={connectedAddress}
          />

          {/* Arc Transaction Memo Collapsible (Arc Mainnet & Testnet) */}
          {isArcKey(selectedChain) && sendMode === 'direct' && activeToken === 'USDC' && (
            <div className="rounded-xl border p-3.5 bg-[var(--v2-surface-subtle)]/70 border-[var(--v2-border)]">
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2 text-[var(--v2-ink)]">
                  <FileText className="w-3.5 h-3.5 text-[var(--v2-accent)]" />
                  <span className="text-xs font-medium">
                    {memoText ? `Memo: "${memoText}"` : 'Add Memo'}
                  </span>
                </div>
                <button
                  type="button"
                  aria-expanded={showMemoPanel}
                  onClick={() => setShowMemoPanel((prev) => !prev)}
                  className="text-xs font-semibold text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] cursor-pointer v2-focus-ring rounded-md px-1"
                >
                  {showMemoPanel ? 'Hide' : memoText ? 'Edit' : '+ Add'}
                </button>
              </div>

              {showMemoPanel && (
                <div className="mt-3 pt-2.5 border-t border-[var(--v2-border)] space-y-2.5 animate-fade-in">
                  {/* Preset Chips */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {MEMO_PRESETS.map((preset) => {
                      const isSelected = selectedPresetId === preset.id
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleSelectMemoPreset(preset)}
                          title={preset.text}
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer border transition-[background-color,border-color,color] duration-150 v2-focus-ring ${
                            isSelected
                              ? 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] border-[var(--v2-accent)]/35'
                              : 'bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)] border-[var(--v2-border)]'
                          }`}
                          style={{ fontFamily: 'var(--v2-font-sans)' }}
                        >
                          <span className="text-[12px]">{preset.icon}</span>
                          <span>{preset.label}</span>
                        </button>
                      )
                    })}
                    {memoText && (
                      <button
                        type="button"
                        onClick={handleClearMemo}
                        className="px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ml-auto cursor-pointer text-[var(--v2-ink-muted)] hover:text-[var(--v2-danger)] hover:bg-[var(--v2-danger-soft)] v2-focus-ring"
                        style={{ fontFamily: 'var(--v2-font-sans)' }}
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  {/* Memo text input */}
                  <div className="space-y-1.5">
                    <input
                      type="text"
                      placeholder="Invoice ID, Payroll note, payment ref..."
                      value={memoText}
                      maxLength={120}
                      onChange={(e) => {
                        setMemoText(e.target.value)
                        if (!e.target.value) {
                          setSelectedPresetId(null)
                        }
                      }}
                      className="w-full rounded-xl px-3 py-2 text-base sm:text-xs text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] border border-[var(--v2-control-border)] hover:border-[var(--v2-ink-muted)] focus:border-[var(--v2-accent)] focus:ring-2 focus:ring-[var(--v2-accent)]/15 focus:outline-none placeholder:text-[var(--v2-ink-subtle)]"
                    />
                    <div className="flex items-center justify-between px-1 text-[11px] text-[var(--v2-ink-muted)] v2-tabular">
                      <span>On-chain immutable transfer memo</span>
                      <span>{memoText.length}/120</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Breakdown Accordion - Hidden until amount is entered */}
          {Boolean(amount && parseFloat(amount) > 0) && breakdownItems.length > 0 && (
            <TransactionBreakdown
              surface={surface}
              summaryTitle="Transfer Breakdown"
              items={breakdownItems}
              defaultOpen={false}
              context="send"
              showItemIcons={false}
              isGatewayMode={sendMode === 'gateway'}
              className="animate-fade-in"
            />
          )}

          {/* Primary Action Button */}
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

      {/* Token Selector Modal */}
      <TokenSelectorModal
        surface={surface}
        isOpen={showTokenModal}
        onClose={() => setShowTokenModal(false)}
        tokens={tokenList}
        selectedToken={isCustom ? customTokenResult?.symbol || 'Custom' : tokenSymbol}
        onSelectToken={(sym) => {
          setToken(sym)
          setIsCustom(false)
          setCustomTokenAddress('')
          setCustomTokenResult(null)
        }}
        onSelectCustomToken={(customInfo) => {
          setIsCustom(true)
          setCustomTokenAddress(customInfo.address)
          setCustomTokenResult(customInfo)
          setToken(customInfo.symbol)
        }}
        chainKey={selectedChain}
        connectedAddress={connectedAddress}
        selectedCustomToken={isCustom ? customTokenResult : null}
      />

      {/* Network Selector Modal */}
      <ChainSelectorModal
        surface={surface}
        isOpen={showChainModal}
        onClose={() => setShowChainModal(false)}
        chains={sendChainItems}
        selectedChain={selectedChain}
        onSelectChain={(chainKey) => {
          if (sendMode === 'gateway' && gatewayDomains[chainKey] === undefined) {
            return
          }
          const targetNet = getNetwork(chainKey)
          const oldNative = CHAIN_NATIVE_MAP[selectedChain]?.symbol
          const newNative = CHAIN_NATIVE_MAP[chainKey]?.symbol || targetNet?.nativeCurrency.symbol
          if (token === 'ETH' && newNative !== 'ETH' && getTokenAddress(chainKey, 'WETH')) {
            setToken('WETH')
          } else if (token === oldNative || token === 'NATIVE') {
            if (newNative && newNative !== 'USDC') {
              setToken(newNative)
            } else {
              setToken('USDC')
            }
          } else if (token !== 'USDC' && !isCustom) {
            const supported = targetNet ? Object.keys(targetNet.tokens) : ['USDC']
            const isTargetNative = Boolean(newNative && token === newNative)
            if (!supported.includes(token) && !isTargetNative) {
              setToken('USDC')
            }
          }
          if (chainKey.toLowerCase().includes('solana')) {
            if (sendMode === 'direct' && authSource !== 'ucw') {
              setSendMode('gateway')
            }
          } else if (provider && authSource !== 'ucw') {
            ensureNetwork(chainKey, provider).catch((err) => {
              // Best-effort chain switch while the user is only choosing a chain: the confirm step
              // switches again and reports its own error, so nothing is hidden from the user here.
              log.debug('Chain switch skipped while selecting a send chain; confirm will switch again:', err)
            })
          }
          setSelectedChain(chainKey)
          setRecipientError(null)
        }}
        getChainIconId={getChainIconId}
      />
    </FintechCard>
  )

  // Settings Modal Window via Portal
  const settingsModalWindow =
    showSettings && sendMode !== 'gateway' && typeof document !== 'undefined'
      ? createPortal(
        <div
          data-arcis-surface="light"
          className="fixed inset-0 z-[250] flex items-center justify-center p-4 animate-fade-in overscroll-contain touch-none backdrop-blur-md"
          style={{ backgroundColor: 'var(--v2-scrim)' }}
          onClick={() => setShowSettings(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Transaction Settings"
            className="w-full p-5 sm:p-6 relative border space-y-4 animate-scale-in max-w-[420px] modal-unzoom-100 rounded-2xl bg-[var(--v2-surface-solid)] border-[var(--v2-border)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.22)]"
            style={{ fontFamily: 'var(--v2-font-sans)' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-3.5 border-b border-[var(--v2-border)]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 bg-[var(--v2-accent-soft)] text-[var(--v2-accent)]">
                  <Settings className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-[var(--v2-ink)] tracking-[-0.015em]">
                    Transaction Settings
                  </h3>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close transaction settings"
                onClick={() => setShowSettings(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors cursor-pointer v2-focus-ring"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Speed & Execution Priority Section */}
            {isPasskeySession ? (
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between px-1">
                  <span
                    className="text-xs font-semibold text-[var(--v2-ink-muted)]"
                    style={{ fontFamily: 'var(--v2-font-sans)' }}
                  >
                    Network gas &amp; priority
                  </span>
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] border border-[var(--v2-accent)]/25">
                    SPONSORED
                  </span>
                </div>
                <div className="p-4 rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-accent-soft)]/60 space-y-1">
                  <div className="text-xs font-semibold text-[var(--v2-ink)]">
                    Gas Sponsored by Circle Gas Station
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--v2-ink-muted)]">
                    Passkey transfers are gasless. Network fees and priority are managed automatically by the paymaster.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-2 pt-1">
                <SpeedFeeSelector
                  surface="light"
                  selectedTier={speedTier}
                  onSelectTier={handleSpeedTierChange}
                  context="send"
                  disabled={isSending}
                  feeMode={sendFeeMode}
                  mainnetPriority={isMainnet ? (isUcwSession ? 'circle' : 'evm') : undefined}
                  sourceNetwork={{
                    key: selectedChain,
                    name:
                      activeSourceNetwork?.name ||
                      mainnetSourceNetwork?.name ||
                      selectedChain.replace(/_/g, ' '),
                  }}
                  mainnetFeePreview={
                    sendFeeMode === 'evm'
                      ? (mainnetPriorityQuery.isError ? 'unavailable' : mainnetPriorityQuery.data)
                      : undefined
                  }
                  evmGasLimit={sendFeeMode === 'evm' ? evmSendGasLimit : undefined}
                  arcLiveFeePreview={sendFeeMode === 'arc-l1' ? arcLiveFeeQuery.data : undefined}
                />
              </div>
            )}

            {/* Save / Close button */}
            <button
              type="button"
              onClick={() => {
                if (!isPasskeySession) {
                  updateWalletSettings(
                    isMainnet ? { mainnetSendSpeedTier: speedTier } : { sendSpeedTier: speedTier }
                  )
                }
                setShowSettings(false)
              }}
              className="meridian-cta-btn w-full flex items-center justify-center gap-2 py-3 px-6 rounded-full text-sm font-semibold text-white bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] shadow-[0_14px_32px_-10px_rgba(11,83,191,0.48)] transition-[transform,background-color,box-shadow] duration-150 active:scale-[0.98] cursor-pointer v2-focus-ring"
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              {isPasskeySession ? (
                <span>Close</span>
              ) : (
                <>
                  <Save className="w-4 h-4 text-white" />
                  <span>Save Settings</span>
                </>
              )}
            </button>
          </div>
        </div>,
        document.body
      )
      : null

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
      {createPortal(
        <div
          data-arcis-surface="light"
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 overscroll-contain touch-none backdrop-blur-md"
          style={{ backgroundColor: 'var(--v2-scrim)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose()
          }}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Send tokens"
            tabIndex={-1}
            className="w-full max-w-[540px] outline-none modal-unzoom-100"
          >
            {content}
          </div>
        </div>,
        document.body
      )}
      {settingsModalWindow}
    </>
  )
}
