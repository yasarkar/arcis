// Interactive Deposit, Withdraw & AMM Swap modal for Arcis Pools & Yield Hub (Phase 5 Enhanced).
// Supports Standard Deposit/Redeem, Cross-Chain 1-Click Gateway Zap (<500ms sub-second teleportation),
// 1-Click Single-Token Zap to LP, Dual-Asset (50/50) Deposit, Slippage tolerance controls,
// LP Withdraw options, and on-chain Pool AMM Swapping (USDC ↔ cirBTC / EURC).
import {
  AlertTriangle,
  ArrowRightLeft,
  Globe,
  Minus,
  Plus,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { formatUnits, parseUnits } from 'viem'
import { arcTestnet } from '../../config/arcChain'
import EurcIcon from '../../assets/Token-Icon/EURC Token.svg'
import UsdcIcon from '../../assets/Token-Icon/USDC Token.svg'
import CirBtcIcon from '../../assets/Token-Icon/cirBTC Token.svg'
import { CHAIN_META, getChainIconId } from '../../config/bridgeConfig'
import { GATEWAY_CHAIN_NAMES } from '../../config/gatewayConfig'
import type { PoolConfig } from '../../config/poolsConfig'
import {
  CONSTANT_PRODUCT_LP_FEE_BPS,
  POOL_MAX_SLIPPAGE_BPS,
  poolMinOut,
  POOLS_CHAIN_DEFS,
  poolSlippageBps,
  STABLE_SWAP_AMP,
  STABLE_SWAP_LP_FEE_BPS,
} from '../../config/poolsConfig'
import { WethIcon } from '../../config/tokenIcons'
import { setAutoSwitchPaused } from '../../hooks/useAutoSwitchArcChain'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { useChainMismatchGuard } from '../../hooks/useChainMismatchGuard'
import { useClearOnWalletDisconnect } from '../../hooks/useClearOnWalletDisconnect'
import { useGatewayBalance } from '../../hooks/useGatewayBalance'
import { useLiveTokenPrices } from '../../hooks/useLiveTokenPrices'
import type { UserPoolPosition } from '../../hooks/usePoolsData'
import { useVerifiedTokenPrices } from '../../hooks/useVerifiedTokenPrices'
import { useWalletSettings } from '../../hooks/useWalletSettings'
import { blocksPoolAction, checkPoolPrice, poolSpotPrice, type AcceptedPoolPrice } from '../../services/pools/poolPriceCheck'
import {
  GAS_RESERVE_POLICIES,
  applyReserveMargin,
  computeGasReserveBarrier,
  estimateNativeGasReserveWei,
  formatBarrierUnits,
  formatGasReserveNotice,
  parseFlooredUnits,
} from '../../services/gasReserve'
import type { SlippagePreset } from '../../types/walletSettings'
import { formatWalletError, isUserCanceled } from '../../utils/errorUtils'
import {
  analyzeDualDepositBalance,
  calculateConstantProductExpectedOut,
  calculatePriceImpactPct,
  calculateStableSwapExpectedOut,
  DUAL_DEPOSIT_DONATION_BLOCK_PCT,
  DUAL_DEPOSIT_DONATION_WARN_PCT,
  estimateLpSharesForDeposit,
} from '../../utils/poolMath'
import { Tooltip } from '../common/Tooltip'
import { ChainSelectorModal } from '../fintech'
import {
  PoolDepositTab,
  PoolSlippagePanel,
  PoolSwapTab,
  PoolWithdrawTab,
} from './actions'
import { PoolPriceNotice } from './PoolPriceNotice'

export interface PoolActionModalProps {
  isOpen: boolean
  pool: (PoolConfig & { userPosition?: UserPoolPosition }) | null
  mode: 'deposit' | 'withdraw' | 'swap'
  onClose: () => void
  walletAddress: string
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  availableWalletUsdc: string
  availableWalletEurc?: string
  availableWalletCirBtc?: string
  availableWalletWeth?: string
  onExecute: (poolId: string, amount: string, mode: 'deposit' | 'withdraw') => Promise<void>
  onExecuteZap?: (poolId: string, inputToken: string, inputAmount: string, slippage: number, displayedReserves?: { tokenA: number; tokenB: number }) => Promise<void>
  onExecuteDual?: (poolId: string, amountA: string, amountB: string, slippage: number) => Promise<void>
  onExecuteLpWithdraw?: (poolId: string, withdrawUsd: string, payoutMode: 'dual' | 'usdc', slippage: number) => Promise<void>
  onExecuteSwap?: (poolId: string, tokenIn: string, tokenOut: string, amountIn: string, minOut?: string, slippage?: number) => Promise<{ txHash: string; amountOut: string }>
  onExecuteCrossChainZap?: (poolId: string, sourceChainKey: string, amount: string, slippage: number, displayedReserves?: { tokenA: number; tokenB: number }) => Promise<void>
}

// RPC fallback / contract gas limit for Arc Testnet pool actions (approve + deposit/addLiquidity/swap)
const ARC_POOL_FALLBACK_GAS_RESERVE_USDC = '0.05'
const ARC_POOL_ACTION_GAS_LIMIT = 260_000n

export default function PoolActionModal({
  isOpen,
  pool,
  mode: initialMode,
  onClose,
  walletAddress,
  authSource,
  availableWalletUsdc,
  availableWalletEurc = '0.00',
  availableWalletCirBtc = '0.0000',
  availableWalletWeth = '0.0000',
  onExecute,
  onExecuteZap,
  onExecuteDual,
  onExecuteLpWithdraw,
  onExecuteSwap,
  onExecuteCrossChainZap,
}: PoolActionModalProps) {
  const [activeMode, setActiveMode] = useState<'deposit' | 'withdraw' | 'swap'>(initialMode)

  // Standard body scroll lock
  useBodyScrollLock(isOpen)

  // Pause background auto-switch while this modal is open
  useEffect(() => {
    if (isOpen) {
      setAutoSwitchPaused(true)
      sessionStorage.setItem('arcis_cross_chain_active', 'true')
    }
    return () => {
      setAutoSwitchPaused(false)
      sessionStorage.removeItem('arcis_cross_chain_active')
    }
  }, [isOpen])

  // Live Token Prices
  const { data: tokenPrices } = useLiveTokenPrices()
  const verifiedPrices = useVerifiedTokenPrices(isOpen)
  const [acceptedPoolPrice, setAcceptedPoolPrice] = useState<AcceptedPoolPrice | null>(null)

  // Circle Gateway balances & Wallet multi-chain balances for Cross-Chain Gateway Zap
  const { totalBalance: gatewayTotalBalance, balances: gatewayBalances } = useGatewayBalance(walletAddress)

  // Deposit Source: Native Arc vs Cross-Chain 1-Click Gateway Zap
  const [depositSource, setDepositSource] = useState<'native' | 'crosschain'>('native')

  // Helper to pick preferred default source chain (highest non-Arc gateway balance, or Base_Sepolia)
  const getPreferredSourceChain = useCallback(() => {
    const validChains = (gatewayBalances || []).filter((b) => b.chainKey !== 'Arc_Testnet')
    const withBal = validChains.filter((b) => parseFloat(b.balance) > 0)
    if (withBal.length > 0) {
      const highest = withBal.reduce((prev, curr) =>
        parseFloat(curr.balance) > parseFloat(prev.balance) ? curr : prev
        , withBal[0])
      return highest.chainKey
    }
    return 'Base_Sepolia'
  }, [gatewayBalances])

  const [selectedSourceChain, setSelectedSourceChain] = useState<string>('Base_Sepolia')
  const [showChainDropdown, setShowChainDropdown] = useState<boolean>(false)

  // Standard & Zap inputs
  const [amount, setAmount] = useState<string>('')
  const [percentage, setPercentage] = useState<number>(0)

  // Helper to get Gateway balance for a given chainKey
  const getGatewayChainBalance = useCallback(
    (chainKey: string) => {
      const found = gatewayBalances?.find((b) => b.chainKey === chainKey)
      return found?.balance || '0.00'
    },
    [gatewayBalances]
  )

  // Direct source chain resolution (selectedSourceChain is always a physical EVM chain)
  const resolvedSourceChainKey = selectedSourceChain
  const effectiveSourceDef = (POOLS_CHAIN_DEFS as Record<string, any>)[resolvedSourceChainKey]

  const isCrossChainMode = activeMode === 'deposit' && depositSource === 'crosschain'
  const activeTargetChainDef = isCrossChainMode ? effectiveSourceDef : arcTestnet
  const {
    isWrongChain: isWrongChainForAction,
    isSwitching: isSwitchingNetwork,
    triggerSwitch: triggerPoolSwitch,
  } = useChainMismatchGuard({
    targetChain: activeTargetChainDef,
    enabled: authSource ? authSource === 'evm' : true,
  })
  const activeTargetChainLabel = (
    isCrossChainMode
      ? CHAIN_META[resolvedSourceChainKey]?.name || resolvedSourceChainKey
      : arcTestnet.name
  ).toUpperCase()

  const handleSwitchToTargetChain = useCallback(async () => {
    if (!activeTargetChainDef) return
    setErrorMsg(null)
    const res = await triggerPoolSwitch()
    if (!res.success && !res.isCanceled) {
      setErrorMsg(res.error || `Failed to switch to ${activeTargetChainDef.name}`)
    }
  }, [activeTargetChainDef, triggerPoolSwitch])

  const isInitialPoolEmpty = Boolean(
    pool?.isLpPool && (
      pool?.tvlUsd === 0 ||
      (pool?.reserves && (pool.reserves.tokenA === 0 || pool.reserves.tokenB === 0))
    )
  )
  const [lpDepositMethod, setLpDepositMethod] = useState<'zap' | 'dual'>(
    isInitialPoolEmpty ? 'dual' : 'zap'
  )

  // Dual LP inputs
  const [amountA, setAmountA] = useState<string>('')
  const [amountB, setAmountB] = useState<string>('')

  // LP Withdraw mode
  const [lpPayoutMode, setLpPayoutMode] = useState<'usdc' | 'dual'>('usdc')

  // Wallet-scoped transaction settings (isolated per connected wallet)
  const { settings: walletSettings, updateSettings: updateWalletSettings } = useWalletSettings(walletAddress)

  // Slippage & Settings
  const [slippage, setSlippage] = useState<number>(walletSettings.poolSlippage)
  const [showSettings, setShowSettings] = useState<boolean>(false)
  const [selectedSlippageType, setSelectedSlippageType] = useState<SlippagePreset>(
    walletSettings.poolSlippageType
  )
  const [customSlippage, setCustomSlippage] = useState<string>(walletSettings.poolCustomSlippage || '')

  useEffect(() => {
    setSelectedSlippageType(walletSettings.poolSlippageType)
    setCustomSlippage(walletSettings.poolCustomSlippage || '')
    setSlippage(walletSettings.poolSlippage)
  }, [walletSettings.poolSlippageType, walletSettings.poolCustomSlippage, walletSettings.poolSlippage])

  useEffect(() => {
    if (selectedSlippageType === 'custom') {
      const parsed = parseFloat(customSlippage)
      if (!isNaN(parsed) && parsed > 0) {
        setSlippage(Math.min(parsed, POOL_MAX_SLIPPAGE_BPS / 100))
      }
    } else {
      setSlippage(parseFloat(selectedSlippageType))
    }
  }, [selectedSlippageType, customSlippage])

  // AMM Swap state
  const [swapTokenIn, setSwapTokenIn] = useState<string>('USDC')
  const [swapTokenOut, setSwapTokenOut] = useState<string>('cirBTC')
  const [swapAmountIn, setSwapAmountIn] = useState<string>('')

  // Reset form inputs
  const resetFormInputs = useCallback(() => {
    setAmount('')
    setPercentage(0)
    setAmountA('')
    setAmountB('')
    setSwapAmountIn('')
    setErrorMsg(null)
    setIsCanceledError(false)
  }, [])

  useClearOnWalletDisconnect(resetFormInputs)

  useEffect(() => {
    if (!walletAddress) {
      resetFormInputs()
    }
  }, [walletAddress, resetFormInputs])

  const [isProcessing, setIsProcessing] = useState<boolean>(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [isCanceledError, setIsCanceledError] = useState<boolean>(false)

  const clearError = () => {
    setErrorMsg(null)
    setIsCanceledError(false)
  }

  // Accessibility: Close on Escape key (unless processing transaction)
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isProcessing) {
        if (showChainDropdown) {
          setShowChainDropdown(false)
        } else {
          onClose()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose, isProcessing, showChainDropdown])

  const handleActionError = (err: any, fallbackMessage: string) => {
    if (isUserCanceled(err) || err?.isCanceled === true) {
      setIsCanceledError(true)
      setErrorMsg('You canceled the confirmation request in your wallet. No balance was deducted.')
    } else {
      setIsCanceledError(false)
      const formatted = formatWalletError(err)
      setErrorMsg(formatted || err?.shortMessage || err?.message || fallbackMessage)
    }
  }

  useEffect(() => {
    setActiveMode(initialMode)
    setDepositSource('native')
    setSelectedSourceChain(getPreferredSourceChain())
    setAmount('')
    setAmountA('')
    setAmountB('')
    setSwapAmountIn('')
    setPercentage(0)
    clearError()
    const hasUsdc = Boolean(pool?.tokens?.some((t) => t.symbol === 'USDC'))
    const isModalPoolEmpty = Boolean(
      pool?.isLpPool && (
        pool?.tvlUsd === 0 ||
        (pool?.reserves && (pool.reserves.tokenA === 0 || pool.reserves.tokenB === 0))
      )
    )
    setLpDepositMethod(isModalPoolEmpty || !pool?.supportsZap ? 'dual' : 'zap')
    setLpPayoutMode(hasUsdc ? 'usdc' : 'dual')
    setShowSettings(false)
    setSelectedSlippageType(walletSettings.poolSlippageType)
    setCustomSlippage(walletSettings.poolCustomSlippage || '')

    if (pool?.tokens && pool.tokens.length >= 2) {
      setSwapTokenIn(pool.tokens[0].symbol)
      setSwapTokenOut(pool.tokens[1].symbol)
    }
  }, [initialMode, pool, isOpen, getPreferredSourceChain, walletSettings.poolSlippageType, walletSettings.poolCustomSlippage])

  // Centralized dynamic Arc Testnet gas reserve state for native USDC-spending actions
  const [gasReserveState, setGasReserveState] = useState<{
    status: 'idle' | 'ready' | 'fallback'
    reserveUnits: bigint
    nativeDecimals: number
  }>({ status: 'idle', reserveUnits: 0n, nativeDecimals: 18 })
  const [isResolvingMax, setIsResolvingMax] = useState(false)
  const [maxReserveNotice, setMaxReserveNotice] = useState<string | null>(null)

  const preReturnTokenASymbol = pool?.tokens?.[0]?.symbol || 'USDC'
  const needsPoolGasReserve = Boolean(
    isOpen &&
      pool &&
      ((activeMode === 'deposit' &&
        depositSource === 'native' &&
        ((pool.isLpPool && lpDepositMethod === 'zap') || preReturnTokenASymbol === 'USDC')) ||
        (activeMode === 'swap' && swapTokenIn === 'USDC'))
  )

  useEffect(() => {
    setMaxReserveNotice(null)
  }, [activeMode, depositSource, lpDepositMethod, swapTokenIn, pool?.id, isOpen])

  useEffect(() => {
    if (!needsPoolGasReserve) return
    let cancelled = false
    void estimateNativeGasReserveWei({
      chainKey: 'Arc_Testnet',
      speedTier: 'standard',
      gasLimit: ARC_POOL_ACTION_GAS_LIMIT,
    }).then((est) => {
      if (cancelled) return
      if (est) {
        setGasReserveState({
          status: 'ready',
          reserveUnits: applyReserveMargin(est.reserveWei, GAS_RESERVE_POLICIES.poolAction.marginBps),
          nativeDecimals: est.nativeDecimals,
        })
      } else {
        setGasReserveState({
          status: 'fallback',
          reserveUnits: parseFlooredUnits(ARC_POOL_FALLBACK_GAS_RESERVE_USDC, 18),
          nativeDecimals: 18,
        })
      }
    })
    return () => {
      cancelled = true
    }
  }, [needsPoolGasReserve, pool?.id])

  // Cross-Chain balance on selected source chain
  const crossChainBalNum = useMemo(() => {
    return parseFloat(getGatewayChainBalance(selectedSourceChain) || '0')
  }, [selectedSourceChain, getGatewayChainBalance])

  if (!isOpen || !pool) return null

  const isLp = Boolean(pool.isLpPool)
  const isPool = isLp
  const isVault = pool.category === 'vault'
  const isPoolEmpty = Boolean(
    isLp && (
      pool.tvlUsd === 0 ||
      (pool.reserves && (pool.reserves.tokenA === 0 || pool.reserves.tokenB === 0))
    )
  )
  const userStaked = parseFloat(pool.userPosition?.stakedAmount || '0')
  const walletBalUsdc = parseFloat(availableWalletUsdc || '0')
  const walletBalEurc = parseFloat(availableWalletEurc || '0')
  const walletBalCirBtc = parseFloat(availableWalletCirBtc || '0')
  const walletBalWeth = parseFloat(availableWalletWeth || '0')

  const tokenA = pool.tokens[0]
  const tokenASymbol = tokenA?.symbol || 'USDC'
  const tokenADecimals = tokenA?.decimals ?? (tokenASymbol === 'cirBTC' || tokenASymbol === 'BTC' ? 8 : tokenASymbol === 'WETH' || tokenASymbol === 'ETH' ? 18 : 6)
  const isTokenAEurc = tokenASymbol === 'EURC'
  const isTokenACirBtc = tokenASymbol === 'cirBTC' || tokenASymbol === 'BTC'
  const isTokenAWeth = tokenASymbol === 'WETH' || tokenASymbol === 'ETH'
  const tokenAIcon = isTokenAEurc ? EurcIcon : isTokenACirBtc ? CirBtcIcon : isTokenAWeth ? WethIcon : UsdcIcon
  const availableWalletTokenA = isTokenAEurc
    ? (availableWalletEurc || '0.00')
    : isTokenACirBtc
      ? (availableWalletCirBtc || '0.000000')
      : isTokenAWeth
        ? (availableWalletWeth || '0.0000')
        : availableWalletUsdc
  const walletBalTokenA = isTokenAEurc
    ? walletBalEurc
    : isTokenACirBtc
      ? walletBalCirBtc
      : isTokenAWeth
        ? walletBalWeth
        : walletBalUsdc

  const livePoolRate = pool?.reserves && pool.reserves.tokenB > 0 && pool.reserves.tokenA > 0
    ? pool.reserves.tokenA / pool.reserves.tokenB
    : 0

  const fallbackExchangeRate = useMemo(() => {
    if (pool.exchangeRate && pool.exchangeRate > 0) return pool.exchangeRate
    if (pool.id === 'cirbtc-weth-pool') {
      const btcUsd = tokenPrices?.btc || tokenPrices?.cirbtc || 68000
      const wethUsd = tokenPrices?.weth || 2600
      return wethUsd > 0 ? btcUsd / wethUsd : 26.15
    }
    if (pool.id === 'eurc-cirbtc-pool') {
      const btcUsd = tokenPrices?.btc || tokenPrices?.cirbtc || 68000
      const eurcUsd = tokenPrices?.eurc || 1.08
      return eurcUsd > 0 ? btcUsd / eurcUsd : 63000
    }
    if (pool.id === 'eurc-weth-pool') {
      const wethUsd = tokenPrices?.weth || 2600
      const eurcUsd = tokenPrices?.eurc || 1.08
      return eurcUsd > 0 ? wethUsd / eurcUsd : 2400
    }
    if (pool.id === 'usdc-weth-pool') {
      return tokenPrices?.weth || 2600
    }
    if (pool.id === 'usdc-cirbtc-pool') {
      return tokenPrices?.cirbtc || 65000
    }
    if (pool.id === 'usdc-eurc-stable-pool') {
      const eurcUsd = tokenPrices?.eurc || 1.08
      return eurcUsd > 0 ? 1 / eurcUsd : 0.92
    }
    return 1
  }, [pool.id, pool.exchangeRate, tokenPrices])

  const exchangeRate = livePoolRate > 0 ? livePoolRate : fallbackExchangeRate
  const counterToken = pool.tokens[1]
  const counterTokenSymbol = counterToken?.symbol || 'cirBTC'
  const counterTokenDecimals = counterToken?.decimals || (counterTokenSymbol === 'WETH' ? 18 : counterTokenSymbol === 'cirBTC' ? 8 : 6)
  const feePercent = pool.feeTierPercent || (pool.id === 'usdc-weth-pool' ? 0.30 : pool.id === 'usdc-eurc-stable-pool' ? 0.12 : 0.25)
  const crossChainBalStr = crossChainBalNum.toFixed(2)

  const maxAvailable = activeMode === 'deposit'
    ? depositSource === 'crosschain'
      ? crossChainBalNum
      : walletBalTokenA
    : userStaked

  const maxAvailableStr = activeMode === 'deposit'
    ? depositSource === 'crosschain'
      ? `${crossChainBalStr} USDC (${GATEWAY_CHAIN_NAMES[selectedSourceChain] || selectedSourceChain})`
      : `${availableWalletTokenA} ${tokenASymbol}`
    : `${userStaked.toFixed(2)} USD`

  const depositTokenSymbol = activeMode === 'withdraw'
    ? (isVault ? 'USDC' : 'USD')
    : depositSource === 'crosschain'
      ? 'USDC'
      : isLp && lpDepositMethod === 'zap'
        ? 'USDC'
        : pool.tokens[0]?.symbol || 'USDC'

  const depositLabel = activeMode === 'withdraw'
    ? (isVault ? 'AMOUNT OF USDC TO REDEEM' : 'AMOUNT TO WITHDRAW')
    : 'AMOUNT TO DEPOSIT'

  const numericBalanceStr = activeMode === 'deposit'
    ? (depositSource === 'crosschain' ? crossChainBalStr : (isLp && lpDepositMethod === 'zap' ? availableWalletUsdc : availableWalletTokenA))
    : userStaked.toFixed(2)

  // Swap wallet balance
  const swapWalletBalTokenIn = swapTokenIn === 'USDC'
    ? walletBalUsdc
    : swapTokenIn === 'EURC'
      ? walletBalEurc
      : swapTokenIn === 'WETH'
        ? walletBalWeth
        : walletBalCirBtc

  const swapWalletBalTokenInStr = swapTokenIn === 'USDC' || swapTokenIn === 'EURC'
    ? swapWalletBalTokenIn.toFixed(2)
    : swapTokenIn === 'WETH'
      ? (swapWalletBalTokenIn > 0 && swapWalletBalTokenIn < 0.0001 ? swapWalletBalTokenIn.toFixed(6) : swapWalletBalTokenIn.toFixed(4))
      : (swapWalletBalTokenIn > 0 && swapWalletBalTokenIn < 0.0001 ? swapWalletBalTokenIn.toFixed(8) : swapWalletBalTokenIn.toFixed(6))

  const aNum = parseFloat(amountA) || 0
  const bNum = parseFloat(amountB) || 0
  const counterWalletBal = counterTokenSymbol === 'EURC'
    ? walletBalEurc
    : counterTokenSymbol === 'WETH'
      ? walletBalWeth
      : walletBalCirBtc
  const counterWalletBalStr = counterTokenSymbol === 'EURC'
    ? availableWalletEurc
    : counterTokenSymbol === 'WETH'
      ? availableWalletWeth
      : availableWalletCirBtc

  const isDualMode = isLp && lpDepositMethod === 'dual' && depositSource === 'native'
  const isDualIncomplete = isDualMode && (aNum <= 0 || bNum <= 0)
  const isDualInsuffA = isDualMode && aNum > walletBalTokenA
  const isDualInsuffB = isDualMode && bNum > counterWalletBal

  const isZapUnavailable = Boolean(
    isLp && isPoolEmpty && (
      (depositSource === 'native' && lpDepositMethod === 'zap') ||
      depositSource === 'crosschain'
    )
  )

  const isSwapUnavailable = Boolean(activeMode === 'swap' && isPoolEmpty)

  const isCanceled = Boolean(
    isCanceledError ||
    (errorMsg && (
      errorMsg === 'You canceled the confirmation request in your wallet. No balance was deducted.' ||
      errorMsg.toLowerCase().includes('canceled the confirmation request') ||
      errorMsg.toLowerCase().includes('user rejected') ||
      errorMsg.toLowerCase().includes('user denied')
    ))
  )

  // Swap output calculation
  const swapAmountInNum = parseFloat(swapAmountIn) || 0
  let calculatedSwapOut = ''
  let minSwapOutStr = ''

  if (swapAmountInNum > 0) {
    const feeMultiplier = (100 - feePercent) / 100
    const netIn = swapAmountInNum * feeMultiplier

    const hasReserves = Boolean(
      pool.reserves &&
      pool.reserves.tokenA > 0 &&
      pool.reserves.tokenB > 0
    )

    const isSwappingAtoB = swapTokenIn === tokenASymbol || (tokenASymbol === 'USDC' && swapTokenIn === 'USDC')

    if (isSwappingAtoB) {
      if (hasReserves && pool.reserves) {
        if (pool.id === 'usdc-eurc-stable-pool') {
          try {
            const rawInBig = parseUnits(swapAmountInNum.toFixed(6), 6)
            const resABig = parseUnits(pool.reserves.tokenA.toFixed(6), 6)
            const resBBig = parseUnits(pool.reserves.tokenB.toFixed(6), 6)
            const outBig = calculateStableSwapExpectedOut(rawInBig, resABig, resBBig, STABLE_SWAP_LP_FEE_BPS, STABLE_SWAP_AMP)
            calculatedSwapOut = formatUnits(outBig, 6)
            const minOutBig = poolMinOut(outBig, poolSlippageBps(slippage))
            minSwapOutStr = formatUnits(minOutBig, 6)
          } catch {
            const rawOut = (pool.reserves.tokenB * netIn) / (pool.reserves.tokenA + netIn)
            calculatedSwapOut = rawOut.toFixed(2)
            minSwapOutStr = (rawOut * ((100 - slippage) / 100)).toFixed(2)
          }
        } else {
          try {
            const rawInBig = parseUnits(swapAmountInNum.toFixed(tokenADecimals), tokenADecimals)
            const resABig = parseUnits(pool.reserves.tokenA.toFixed(tokenADecimals), tokenADecimals)
            const resBBig = parseUnits(pool.reserves.tokenB.toFixed(counterTokenDecimals), counterTokenDecimals)
            const outBig = calculateConstantProductExpectedOut(rawInBig, resABig, resBBig, CONSTANT_PRODUCT_LP_FEE_BPS)
            calculatedSwapOut = formatUnits(outBig, counterTokenDecimals)
            const minOutBig = poolMinOut(outBig, poolSlippageBps(slippage))
            minSwapOutStr = formatUnits(minOutBig, counterTokenDecimals)
          } catch {
            const rawOut = (pool.reserves.tokenB * netIn) / (pool.reserves.tokenA + netIn)
            calculatedSwapOut = rawOut.toFixed(counterTokenDecimals === 18 ? 4 : counterTokenDecimals === 8 ? 6 : 2)
            minSwapOutStr = (rawOut * ((100 - slippage) / 100)).toFixed(counterTokenDecimals === 18 ? 4 : counterTokenDecimals === 8 ? 6 : 2)
          }
        }
      } else if (exchangeRate > 0) {
        const rawOut = (swapAmountInNum / exchangeRate) * feeMultiplier
        calculatedSwapOut = rawOut.toFixed(counterTokenDecimals === 18 ? 4 : counterTokenDecimals === 8 ? 6 : 2)
        minSwapOutStr = (rawOut * ((100 - slippage) / 100)).toFixed(counterTokenDecimals === 18 ? 4 : counterTokenDecimals === 8 ? 6 : 2)
      }
    } else {
      if (hasReserves && pool.reserves) {
        if (pool.id === 'usdc-eurc-stable-pool') {
          try {
            const rawInBig = parseUnits(swapAmountInNum.toFixed(6), 6)
            const resBBig = parseUnits(pool.reserves.tokenB.toFixed(6), 6)
            const resABig = parseUnits(pool.reserves.tokenA.toFixed(6), 6)
            const outBig = calculateStableSwapExpectedOut(rawInBig, resBBig, resABig, STABLE_SWAP_LP_FEE_BPS, STABLE_SWAP_AMP)
            calculatedSwapOut = formatUnits(outBig, 6)
            const minOutBig = poolMinOut(outBig, poolSlippageBps(slippage))
            minSwapOutStr = formatUnits(minOutBig, 6)
          } catch {
            const rawOut = (pool.reserves.tokenA * netIn) / (pool.reserves.tokenB + netIn)
            calculatedSwapOut = rawOut.toFixed(2)
            minSwapOutStr = (rawOut * ((100 - slippage) / 100)).toFixed(2)
          }
        } else {
          try {
            const rawInBig = parseUnits(swapAmountInNum.toFixed(counterTokenDecimals), counterTokenDecimals)
            const resBBig = parseUnits(pool.reserves.tokenB.toFixed(counterTokenDecimals), counterTokenDecimals)
            const resABig = parseUnits(pool.reserves.tokenA.toFixed(tokenADecimals), tokenADecimals)
            const outBig = calculateConstantProductExpectedOut(rawInBig, resBBig, resABig, CONSTANT_PRODUCT_LP_FEE_BPS)
            calculatedSwapOut = formatUnits(outBig, tokenADecimals)
            const minOutBig = poolMinOut(outBig, poolSlippageBps(slippage))
            minSwapOutStr = formatUnits(minOutBig, tokenADecimals)
          } catch {
            const rawOut = (pool.reserves.tokenA * netIn) / (pool.reserves.tokenB + netIn)
            calculatedSwapOut = rawOut.toFixed(tokenADecimals === 8 ? 6 : tokenADecimals === 18 ? 4 : 2)
            minSwapOutStr = (rawOut * ((100 - slippage) / 100)).toFixed(tokenADecimals === 8 ? 6 : tokenADecimals === 18 ? 4 : 2)
          }
        }
      } else if (exchangeRate > 0) {
        const rawOut = (swapAmountInNum * exchangeRate) * feeMultiplier
        calculatedSwapOut = rawOut.toFixed(tokenADecimals === 8 ? 6 : tokenADecimals === 18 ? 4 : 2)
        minSwapOutStr = (rawOut * ((100 - slippage) / 100)).toFixed(tokenADecimals === 8 ? 6 : tokenADecimals === 18 ? 4 : 2)
      }
    }
  }

  // Real price impact (derived from live reserves)
  const priceImpactPct = (swapAmountInNum > 0 && pool.reserves)
    ? calculatePriceImpactPct(
      swapAmountInNum,
      swapTokenIn === 'USDC' ? pool.reserves.tokenA : pool.reserves.tokenB,
      swapTokenIn === 'USDC' ? pool.reserves.tokenB : pool.reserves.tokenA,
      pool.id === 'usdc-eurc-stable-pool',
      STABLE_SWAP_AMP
    )
    : 0

  const ensureLiveReserve = async () => {
    let reserveUnits =
      gasReserveState.status === 'ready'
        ? gasReserveState.reserveUnits
        : parseFlooredUnits(ARC_POOL_FALLBACK_GAS_RESERVE_USDC, gasReserveState.nativeDecimals)
    let nativeDec = gasReserveState.nativeDecimals
    if (gasReserveState.status === 'idle') {
      setIsResolvingMax(true)
      try {
        const est = await estimateNativeGasReserveWei({
          chainKey: 'Arc_Testnet',
          speedTier: 'standard',
          gasLimit: ARC_POOL_ACTION_GAS_LIMIT,
        })
        if (est) {
          reserveUnits = applyReserveMargin(est.reserveWei, GAS_RESERVE_POLICIES.poolAction.marginBps)
          nativeDec = est.nativeDecimals
          setGasReserveState({ status: 'ready', reserveUnits, nativeDecimals: nativeDec })
        } else {
          reserveUnits = parseFlooredUnits(ARC_POOL_FALLBACK_GAS_RESERVE_USDC, 18)
          nativeDec = 18
          setGasReserveState({ status: 'fallback', reserveUnits, nativeDecimals: nativeDec })
        }
      } finally {
        setIsResolvingMax(false)
      }
    }
    return { reserveUnits, nativeDec }
  }

  const resolveUsdcBarrier = (walletBal: number, reserveUnits: bigint, nativeDec: number) => {
    const dec = 6
    const balStr = walletBal > 0 ? walletBal.toFixed(dec) : '0'
    return computeGasReserveBarrier({
      balanceUnits: parseFlooredUnits(balStr, dec),
      decimals: dec,
      paysGasFromAsset: true,
      nativeBalanceUnits: parseFlooredUnits(balStr, nativeDec),
      nativeDecimals: nativeDec,
      gasReserveUnits: reserveUnits,
      marginBps: 0, // margin already applied on reserveUnits (or fallback)
    })
  }

  const formatArcReserveNotice = (reserveUnits: bigint, nativeDec: number) =>
    reserveUnits > 0n
      ? formatGasReserveNotice({
          reserveUnits,
          nativeDecimals: nativeDec,
          nativeSymbol: 'USDC',
          chainLabel: 'Arc',
        })
      : null

  const handleFlipSwapDirection = () => {
    const tempIn = swapTokenIn
    setSwapTokenIn(swapTokenOut)
    setSwapTokenOut(tempIn)
    setSwapAmountIn('')
    setMaxReserveNotice(null)
    setErrorMsg(null)
  }

  const handleAmountAChange = (val: string) => {
    setMaxReserveNotice(null)
    setAmountA(val)
    setErrorMsg(null)
    const num = parseFloat(val)
    if (!isNaN(num) && num > 0 && exchangeRate > 0) {
      const bDecimals = counterTokenDecimals
      const requiredB = (num / exchangeRate).toFixed(bDecimals)
      setAmountB(requiredB)
    } else {
      setAmountB('')
    }
  }

  const handleAmountBChange = (val: string) => {
    setMaxReserveNotice(null)
    setAmountB(val)
    setErrorMsg(null)
    const num = parseFloat(val)
    if (!isNaN(num) && num > 0 && exchangeRate > 0) {
      const requiredA = (num * exchangeRate).toFixed(isTokenACirBtc ? 8 : isTokenAWeth ? 6 : 2)
      setAmountA(requiredA)
    } else {
      setAmountA('')
    }
  }

  const handleDualTokenAPercentage = async (pct: number) => {
    const isUsdcA = tokenASymbol === 'USDC'
    const decimals = tokenASymbol === 'cirBTC' || tokenASymbol.toLowerCase().includes('btc') ? 6 : (tokenASymbol === 'WETH' ? 4 : 2)
    if (isUsdcA) {
      const { reserveUnits, nativeDec } = await ensureLiveReserve()
      const barrier = resolveUsdcBarrier(walletBalTokenA, reserveUnits, nativeDec)
      const nextUnits =
        pct >= 100
          ? barrier.maxSpendableUnits
          : (barrier.maxSpendableUnits * BigInt(Math.round(pct))) / 100n
      const nextStr = nextUnits > 0n ? formatBarrierUnits(nextUnits, 6, decimals) : '0.00'
      handleAmountAChange(nextStr)
      setMaxReserveNotice(
        pct >= 100 && walletBalTokenA > 0 ? formatArcReserveNotice(barrier.effectiveReserveUnits, nativeDec) : null
      )
      return
    }
    const factor = 10 ** decimals
    const nextVal = Math.floor(walletBalTokenA * (pct / 100) * factor) / factor
    handleAmountAChange(nextVal > 0 ? nextVal.toFixed(decimals) : '0')
  }

  const handlePoolSwapPercentage = async (pct: number) => {
    const decimals = swapTokenIn === 'cirBTC' ? 6 : swapTokenIn === 'WETH' ? 4 : 2
    if (swapTokenIn === 'USDC') {
      const { reserveUnits, nativeDec } = await ensureLiveReserve()
      const barrier = resolveUsdcBarrier(swapWalletBalTokenIn, reserveUnits, nativeDec)
      const nextUnits =
        pct >= 100
          ? barrier.maxSpendableUnits
          : (barrier.maxSpendableUnits * BigInt(Math.round(pct))) / 100n
      const nextStr = nextUnits > 0n ? formatBarrierUnits(nextUnits, 6, decimals) : '0.00'
      setSwapAmountIn(nextStr)
      setMaxReserveNotice(
        pct >= 100 && swapWalletBalTokenIn > 0 ? formatArcReserveNotice(barrier.effectiveReserveUnits, nativeDec) : null
      )
      setErrorMsg(null)
      return
    }
    setMaxReserveNotice(null)
    if (pct >= 100 && swapTokenIn !== 'WETH') {
      setSwapAmountIn(swapWalletBalTokenIn.toString())
    } else {
      setSwapAmountIn(((swapWalletBalTokenIn * pct) / 100).toFixed(decimals))
    }
    setErrorMsg(null)
  }

  const handlePercentageChange = async (pct: number) => {
    setPercentage(pct)
    if (maxAvailable <= 0) {
      setMaxReserveNotice(null)
      setAmount('0.00')
      return
    }

    if (activeMode === 'deposit') {
      if (depositSource === 'native') {
        if (depositTokenSymbol === 'USDC') {
          const { reserveUnits, nativeDec } = await ensureLiveReserve()
          const barrier = resolveUsdcBarrier(maxAvailable, reserveUnits, nativeDec)
          const nextUnits =
            pct >= 100
              ? barrier.maxSpendableUnits
              : (barrier.maxSpendableUnits * BigInt(Math.round(pct))) / 100n
          const nextStr = nextUnits > 0n ? formatBarrierUnits(nextUnits, 6, 2) : '0.00'
          setAmount(nextStr)
          if (isLp && lpDepositMethod === 'dual') {
            const halfUsdc = (parseFloat(nextStr) / 2).toFixed(2)
            handleAmountAChange(halfUsdc)
          }
          setMaxReserveNotice(
            pct >= 100 && maxAvailable > 0 ? formatArcReserveNotice(barrier.effectiveReserveUnits, nativeDec) : null
          )
        } else {
          setMaxReserveNotice(null)
          const calculated = (maxAvailable * (pct / 100)).toFixed(2)
          setAmount(calculated)
          if (isLp && lpDepositMethod === 'dual') {
            const halfUsdc = (parseFloat(calculated) / 2).toFixed(2)
            handleAmountAChange(halfUsdc)
          }
        }
      } else {
        setMaxReserveNotice(null)
        const calculated = (maxAvailable * (pct / 100)).toFixed(2)
        setAmount(calculated)
      }
    } else {
      setMaxReserveNotice(null)
      if (pct === 100) {
        setAmount(userStaked.toFixed(2))
      } else {
        const calculated = (userStaked * (pct / 100)).toFixed(2)
        setAmount(calculated)
      }
    }
    setErrorMsg(null)
  }

  const handleAmountInputChange = (val: string) => {
    setMaxReserveNotice(null)
    setAmount(val)
    setErrorMsg(null)
    const num = parseFloat(val)
    if (!isNaN(num) && maxAvailable > 0) {
      const pct = Math.min(100, Math.max(0, (num / maxAvailable) * 100))
      setPercentage(Math.round(pct))
    } else {
      setPercentage(0)
    }
  }

  const inputAmountNum = isLp && lpDepositMethod === 'dual' && depositSource === 'native'
    ? (parseFloat(amountA) || 0) + ((parseFloat(amountB) || 0) * exchangeRate)
    : parseFloat(amount) || 0

  const annualYield = (inputAmountNum * pool.apy) / 100
  const dailyYield = annualYield / 365

  const previewTotalLp = parseFloat((pool as any).totalLp || '0') || 0
  const previewReserveA = pool.reserves?.tokenA || 0
  const previewReserveB = pool.reserves?.tokenB || 0

  const zapCounterOut = (() => {
    if (!(previewTotalLp > 0) || !(previewReserveA > 0) || !(previewReserveB > 0)) return 0
    const half = inputAmountNum / 2
    if (!(half > 0)) return 0
    try {
      if (pool.id === 'usdc-eurc-stable-pool') {
        return parseFloat(formatUnits(
          calculateStableSwapExpectedOut(
            parseUnits(half.toFixed(6), 6),
            parseUnits(previewReserveA.toFixed(6), 6),
            parseUnits(previewReserveB.toFixed(6), 6),
            STABLE_SWAP_LP_FEE_BPS,
            STABLE_SWAP_AMP
          ),
          6
        ))
      }
      return parseFloat(formatUnits(
        calculateConstantProductExpectedOut(
          parseUnits(half.toFixed(6), 6),
          parseUnits(previewReserveA.toFixed(6), 6),
          parseUnits(previewReserveB.toFixed(counterTokenDecimals), counterTokenDecimals),
          CONSTANT_PRODUCT_LP_FEE_BPS
        ),
        counterTokenDecimals
      ))
    } catch {
      return 0
    }
  })()

  const lpPreview = (() => {
    const isSeedingInitialLiquidity = Boolean(previewTotalLp === 0 || previewReserveA === 0 || previewReserveB === 0)
    if (isSeedingInitialLiquidity) {
      if (isLp && lpDepositMethod === 'dual' && depositSource === 'native' && aNum > 0 && bNum > 0) {
        return estimateLpSharesForDeposit({
          poolId: pool.id,
          amountA: aNum,
          amountB: bNum,
          reserveA: 0,
          reserveB: 0,
          totalLp: 0,
          amp: STABLE_SWAP_AMP,
          allowInitialSeed: true,
        })
      }
      return null
    }
    if (isLp && lpDepositMethod === 'dual' && depositSource === 'native') {
      return estimateLpSharesForDeposit({
        poolId: pool.id,
        amountA: aNum,
        amountB: bNum,
        reserveA: previewReserveA,
        reserveB: previewReserveB,
        totalLp: previewTotalLp,
        amp: STABLE_SWAP_AMP,
      })
    }
    if (isLp && zapCounterOut > 0) {
      return estimateLpSharesForDeposit({
        poolId: pool.id,
        amountA: inputAmountNum / 2,
        amountB: zapCounterOut,
        reserveA: previewReserveA,
        reserveB: previewReserveB,
        totalLp: previewTotalLp,
        amp: STABLE_SWAP_AMP,
      })
    }
    return null
  })()

  const estimatedLpMinted = lpPreview ? lpPreview.shares.toFixed(2) : ''

  const estimatedPoolShare = isLp
    ? (lpPreview && lpPreview.shares > 0
      ? (previewTotalLp === 0
        ? '100.00'
        : ((lpPreview.shares / lpPreview.totalLpAfter) * 100).toFixed(2))
      : '')
    : (inputAmountNum > 0 && pool.tvlUsd + inputAmountNum > 0
      ? ((inputAmountNum / (pool.tvlUsd + inputAmountNum)) * 100).toFixed(2)
      : '')

  const withdrawAssetReturns = useMemo(() => {
    if (!isLp || activeMode !== 'withdraw' || inputAmountNum <= 0 || userStaked <= 0) return null
    try {
      const ratio = Math.min(1, inputAmountNum / userStaked)
      const tokenAStaked = parseFloat(pool.userPosition?.tokenAStaked || '0')
      const tokenBStaked = parseFloat(pool.userPosition?.tokenBStaked || '0')

      let outA = tokenAStaked * ratio
      let outB = tokenBStaked * ratio

      if (outA === 0 && outB === 0 && previewReserveA > 0 && previewTotalLp > 0) {
        const poolShare = (parseFloat(pool.userPosition?.poolSharePct?.toString() || '0') / 100) * ratio
        outA = previewReserveA * poolShare
        outB = previewReserveB * poolShare
      }
      return {
        amountA: outA.toFixed(2),
        amountB: outB.toFixed(counterTokenDecimals === 8 ? 6 : 2),
      }
    } catch {
      return null
    }
  }, [isLp, activeMode, inputAmountNum, userStaked, pool.userPosition, previewReserveA, previewReserveB, previewTotalLp, counterTokenDecimals])

  // O2 guard: analyze dual deposit ratio
  const dualDepositBalance = useMemo(() => {
    if (!isDualMode || aNum <= 0 || bNum <= 0) return null
    return analyzeDualDepositBalance({
      poolId: pool.id,
      amountA: aNum,
      amountB: bNum,
      reserveA: previewReserveA,
      reserveB: previewReserveB,
      totalLp: previewTotalLp,
      amp: STABLE_SWAP_AMP,
    })
  }, [isDualMode, aNum, bNum, pool.id, previewReserveA, previewReserveB, previewTotalLp])

  const donationPct = dualDepositBalance ? dualDepositBalance.donationPct : 0
  const isDualDonationWarn = Boolean(dualDepositBalance && donationPct >= DUAL_DEPOSIT_DONATION_WARN_PCT)
  const isDualDonationBlock = Boolean(dualDepositBalance && donationPct > DUAL_DEPOSIT_DONATION_BLOCK_PCT)

  const isSingleDepositInsuff = Boolean(
    activeMode === 'deposit' &&
    !isDualMode &&
    inputAmountNum > 0 &&
    inputAmountNum > (depositSource === 'crosschain' ? crossChainBalNum : walletBalTokenA)
  )

  const isWithdrawExceeds = Boolean(
    activeMode === 'withdraw' &&
    inputAmountNum > 0 &&
    inputAmountNum > (userStaked + 0.01)
  )

  // A swap is judged by what its quote really pays, a deposit by the price of the pool. The first
  // deposit sets that price itself, so there its own two amounts count. Withdrawals are never judged.
  const isSwapPrice = activeMode === 'swap'
  const sellsTokenA = swapTokenIn === tokenASymbol
  const swapOutNum = parseFloat(calculatedSwapOut) || 0
  const judgedPoolPrice = !isLp || activeMode === 'withdraw'
    ? 0
    : isSwapPrice
      ? (sellsTokenA ? swapAmountInNum / swapOutNum : swapOutNum / swapAmountInNum)
      : livePoolRate > 0 && pool.reserves
        ? poolSpotPrice(pool.id, pool.reserves.tokenA, pool.reserves.tokenB)
        : isDualMode ? poolSpotPrice(pool.id, aNum, bNum) : 0
  const poolPriceCheck = checkPoolPrice({
    symbolA: tokenASymbol,
    symbolB: counterTokenSymbol,
    poolPrice: judgedPoolPrice,
    prices: verifiedPrices,
    reserves: !isSwapPrice && livePoolRate > 0 ? pool.reserves : undefined,
    worse: isSwapPrice ? (sellsTokenA ? 'higher' : 'lower') : 'both',
  })
  const isPoolPriceBlocking = blocksPoolAction(poolPriceCheck, acceptedPoolPrice)

  const isSubmitDisabled = Boolean(
    isProcessing ||
    isSwitchingNetwork ||
    (!isWrongChainForAction && (
      activeMode === 'swap'
        ? isSwapUnavailable || swapAmountInNum <= 0 || swapAmountInNum > swapWalletBalTokenIn || isPoolPriceBlocking
        : activeMode === 'withdraw'
          ? inputAmountNum <= 0 || isWithdrawExceeds
          : isDualMode
            ? isDualIncomplete || isDualInsuffA || isDualInsuffB || isDualDonationBlock || isPoolPriceBlocking
            : isZapUnavailable || inputAmountNum <= 0 || isSingleDepositInsuff || isPoolPriceBlocking
    ))
  )

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    clearError()

    if (isWrongChainForAction) {
      await handleSwitchToTargetChain()
      return
    }

    if (isPoolPriceBlocking) {
      setErrorMsg('Review the pool price below and accept it before you continue.')
      return
    }

    if (activeMode === 'swap') {
      if (isPoolEmpty) {
        setErrorMsg('Cannot swap: This AMM pool currently has 0 reserves on Arc. Please supply liquidity first via Dual-Asset Deposit.')
        return
      }
      if (swapAmountInNum <= 0) {
        setErrorMsg('Please enter a valid swap amount greater than 0.')
        return
      }
      if (swapAmountInNum > swapWalletBalTokenIn) {
        setErrorMsg(`Insufficient ${swapTokenIn} balance (${swapWalletBalTokenInStr} ${swapTokenIn} available).`)
        return
      }

      setIsProcessing(true)
      try {
        if (onExecuteSwap) {
          await onExecuteSwap(pool.id, swapTokenIn, swapTokenOut, swapAmountIn, minSwapOutStr, slippage)
        }
        onClose()
      } catch (err: any) {
        console.error('[PoolActionModal] Swap Error:', err)
        handleActionError(err, 'Swap transaction failed on Arc.')
      } finally {
        setIsProcessing(false)
      }
      return
    }

    if (activeMode === 'deposit') {
      if (depositSource === 'crosschain') {
        if (isLp && isPoolEmpty) {
          setErrorMsg(
            `Single-token liquidity is unavailable: This pool currently has 0 reserves on Arc. Adding liquidity with a single token requires existing reserves to auto-balance into ${counterTokenSymbol}. Please supply both assets via Dual-Asset Deposit.`
          )
          return
        }
        if (inputAmountNum <= 0) {
          setErrorMsg('Please enter a valid deposit amount greater than 0.')
          return
        }
        if (inputAmountNum > crossChainBalNum) {
          setErrorMsg(`Amount exceeds your balance of ${crossChainBalStr} USDC on ${GATEWAY_CHAIN_NAMES[selectedSourceChain] || selectedSourceChain}.`)
          return
        }

        setIsProcessing(true)
        try {
          if (onExecuteCrossChainZap) {
            await onExecuteCrossChainZap(pool.id, resolvedSourceChainKey, amount, slippage, pool.reserves)
          } else if (isLp && onExecuteZap) {
            await onExecuteZap(pool.id, 'USDC', amount, slippage, pool.reserves)
          } else {
            await onExecute(pool.id, amount, 'deposit')
          }
          onClose()
        } catch (err: any) {
          console.error('[PoolActionModal] Cross-Chain Zap Error:', err)
          handleActionError(err, 'Cross-Chain Zap transaction failed.')
        } finally {
          setIsProcessing(false)
        }
        return
      }

      if (isLp && lpDepositMethod === 'dual') {
        if (aNum <= 0 || bNum <= 0) {
          setErrorMsg('Please enter valid amounts for both tokens in the dual deposit.')
          return
        }
        if (aNum > walletBalTokenA) {
          setErrorMsg(`Insufficient ${tokenASymbol} balance (${availableWalletTokenA} ${tokenASymbol} available).`)
          return
        }
        if (bNum > counterWalletBal) {
          setErrorMsg(`Insufficient ${counterTokenSymbol} balance (${counterWalletBalStr} ${counterTokenSymbol} available).`)
          return
        }

        setIsProcessing(true)
        try {
          if (onExecuteDual) {
            await onExecuteDual(pool.id, amountA, amountB, slippage)
          } else {
            await onExecute(pool.id, inputAmountNum.toString(), 'deposit')
          }
          onClose()
        } catch (err: any) {
          console.error('[PoolActionModal] Dual Deposit Error:', err)
          handleActionError(err, 'Transaction failed on Arc.')
        } finally {
          setIsProcessing(false)
        }
        return
      }

      if (inputAmountNum <= 0) {
        setErrorMsg('Please enter a valid amount greater than 0.')
        return
      }
      if (inputAmountNum > maxAvailable) {
        setErrorMsg(`Amount exceeds your available wallet balance of ${maxAvailableStr}.`)
        return
      }

      if (isLp && lpDepositMethod === 'zap' && isPoolEmpty) {
        setErrorMsg(
          `Single-token liquidity is unavailable: This pool currently has 0 reserves on Arc. Please supply both assets via Dual-Asset Deposit or deposit single-sided USDC into the USDC Yield Vault.`
        )
        return
      }

      setIsProcessing(true)
      try {
        if (isLp && onExecuteZap) {
          await onExecuteZap(pool.id, 'USDC', amount, slippage, pool.reserves)
        } else {
          await onExecute(pool.id, amount, 'deposit')
        }
        onClose()
      } catch (err: any) {
        console.error('[PoolActionModal] Deposit Error:', err)
        handleActionError(err, 'Transaction failed on Arc Testnet.')
      } finally {
        setIsProcessing(false)
      }
    } else {
      if (inputAmountNum <= 0) {
        setErrorMsg('Please enter a valid withdrawal amount.')
        return
      }
      if (inputAmountNum > (userStaked + 0.01)) {
        setErrorMsg(`Withdrawal amount exceeds your deposited balance of $${userStaked.toFixed(2)}.`)
        return
      }

      let finalAmount = amount

      setIsProcessing(true)
      try {
        if (isLp && onExecuteLpWithdraw) {
          await onExecuteLpWithdraw(pool.id, finalAmount, lpPayoutMode, slippage)
        } else {
          await onExecute(pool.id, finalAmount, 'withdraw')
        }
        onClose()
      } catch (err: any) {
        console.error('[PoolActionModal] Withdraw Error:', err)
        handleActionError(err, 'Withdrawal failed on Arc.')
      } finally {
        setIsProcessing(false)
      }
    }
  }

  const sourceChainsList = useMemo(() => {
    const list = [
      { chain: 'Base_Sepolia', name: 'Base Sepolia', balance: getGatewayChainBalance('Base_Sepolia') },
      { chain: 'Ethereum_Sepolia', name: 'Ethereum Sepolia', balance: getGatewayChainBalance('Ethereum_Sepolia') },
      { chain: 'Arbitrum_Sepolia', name: 'Arbitrum Sepolia', balance: getGatewayChainBalance('Arbitrum_Sepolia') },
      { chain: 'Optimism_Sepolia', name: 'Optimism Sepolia', balance: getGatewayChainBalance('Optimism_Sepolia') },
      { chain: 'Polygon_Amoy_Testnet', name: 'Polygon PoS Amoy', balance: getGatewayChainBalance('Polygon_Amoy_Testnet') },
      { chain: 'Avalanche_Fuji', name: 'Avalanche Fuji', balance: getGatewayChainBalance('Avalanche_Fuji') },
    ]
    return [...list].sort((a, b) => {
      const balA = parseFloat(a.balance || '0')
      const balB = parseFloat(b.balance || '0')
      if (balB !== balA) return balB - balA
      return a.name.localeCompare(b.name)
    })
  }, [getGatewayChainBalance])

  if (typeof document === 'undefined') return null

  return createPortal(
    <>
      <div
        data-arcis-surface="light"
        className="modal-unzoom-100 fixed inset-0 z-[999] flex items-center justify-center p-4 sm:p-6 overflow-y-auto backdrop-blur-sm overscroll-contain touch-none animate-in fade-in duration-200"
        style={{ backgroundColor: 'var(--v2-scrim)' }}
        onClick={(e) => {
          if (e.target === e.currentTarget && !isProcessing) onClose()
        }}
      >
        <div
          className="relative w-full max-w-[580px] my-auto rounded-[28px] overflow-hidden border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.22)] animate-in fade-in zoom-in-95 duration-200"
          style={{
            maxHeight: 'min(90vh, 880px)',
            overflowY: 'auto',
            padding: '28px',
            position: 'relative',
            fontFamily: 'var(--v2-font-sans)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Subtle top ambient accent */}
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-3/4 h-24 bg-gradient-to-r from-[#0B53BF]/10 via-[#2775CA]/12 to-[#0EA5E9]/10 blur-3xl pointer-events-none" />

          {/* Top-Right Controls */}
          <div
            style={{
              position: 'absolute',
              top: 20,
              right: 20,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              zIndex: 10,
            }}
          >
            <Tooltip surface="light" content="Slippage Settings" position="bottom" align="end">
              <button
                onClick={() => setShowSettings((prev) => !prev)}
                disabled={isProcessing}
                type="button"
                className={`v2-focus-ring w-9 h-9 rounded-full inline-flex items-center justify-center border transition-colors cursor-pointer disabled:opacity-50 ${
                  showSettings
                    ? 'bg-[var(--v2-accent-soft)] border-[rgba(11,83,191,0.34)] text-[var(--v2-accent-hover)]'
                    : 'bg-[var(--v2-surface-solid)] border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:bg-[var(--v2-accent-soft)] hover:text-[var(--v2-ink)]'
                }`}
              >
                <Settings size={15} />
              </button>
            </Tooltip>

            <button
              onClick={onClose}
              disabled={isProcessing}
              type="button"
              className="v2-focus-ring w-9 h-9 rounded-full inline-flex items-center justify-center border bg-[var(--v2-surface-solid)] border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:bg-[var(--v2-accent-soft)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer disabled:opacity-50"
            >
              <X size={16} />
            </button>
          </div>

          {/* Modal Header */}
          <div style={{ marginBottom: 16, paddingRight: 80 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <span
                className="uppercase tracking-[0.12em] font-semibold text-[11px] text-[var(--v2-accent-hover)]"
                style={{ fontFamily: 'var(--v2-font-mono)' }}
              >
                {pool.name.toUpperCase()}
              </span>
              <span
                className="v2-tabular px-2 py-0.5 rounded-full text-[11px] font-semibold text-[var(--v2-mainnet-text)] bg-[var(--v2-mainnet-soft)] border border-[rgba(8,115,81,0.24)]"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                {pool.apy}% {pool.apyType}
              </span>
            </div>

            <h2
              className="m-0 text-[22px] font-semibold text-[var(--v2-ink)] tracking-tight"
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              {activeMode === 'deposit'
                ? depositSource === 'crosschain'
                  ? isPool
                    ? 'Add Cross-Chain Liquidity'
                    : 'Cross-Chain Deposit'
                  : isPool
                    ? 'Add Liquidity'
                    : 'Deposit'
                : activeMode === 'withdraw'
                  ? isPool
                    ? 'Remove Liquidity'
                    : isVault
                      ? 'Redeem'
                      : 'Withdraw'
                  : `Swap (${pool.tokens[0]?.symbol} ↔ ${pool.tokens[1]?.symbol})`}
            </h2>
          </div>

          {/* Collapsible Slippage Settings Panel */}
          <PoolSlippagePanel
            showSettings={showSettings}
            slippage={slippage}
            selectedSlippageType={selectedSlippageType}
            customSlippage={customSlippage}
            onSelectSlippageType={(type) => {
              setSelectedSlippageType(type)
              if (type !== 'custom') {
                setCustomSlippage('')
                const num = parseFloat(type)
                updateWalletSettings({ poolSlippageType: type, poolCustomSlippage: '', poolSlippage: num })
              } else {
                updateWalletSettings({ poolSlippageType: 'custom' })
              }
            }}
            onChangeCustomSlippage={(val) => {
              const numVal = parseFloat(val)
              const maxPercent = POOL_MAX_SLIPPAGE_BPS / 100
              const finalVal = !isNaN(numVal) && numVal > maxPercent ? String(maxPercent) : val
              setCustomSlippage(finalVal)
              const parsedNum = parseFloat(finalVal)
              const safeNum = !isNaN(parsedNum) && parsedNum > 0 ? Math.min(parsedNum, maxPercent) : 0.5
              updateWalletSettings({ poolCustomSlippage: finalVal, poolSlippageType: 'custom', poolSlippage: safeNum })
            }}
          />

          {/* Main Mode Switcher */}
          <div className="flex bg-[#F1F6FD] border border-[var(--v2-border)] rounded-2xl p-1 mb-4 gap-1">
            <button
              type="button"
              onClick={() => {
                setActiveMode('deposit')
                setAmount('')
                setAmountA('')
                setAmountB('')
                setPercentage(0)
                setErrorMsg(null)
              }}
              disabled={isProcessing}
              className={`v2-focus-ring flex-1 py-2.5 rounded-xl text-[13px] flex items-center justify-center gap-1.5 transition-[background-color,color,border-color] duration-150 cursor-pointer border ${
                activeMode === 'deposit'
                  ? 'bg-[var(--v2-surface-solid)] text-[var(--v2-accent-hover)] border-[rgba(11,83,191,0.22)] font-semibold shadow-[0_2px_8px_-2px_rgba(11,26,51,0.08)]'
                  : 'bg-transparent border-transparent text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] font-medium'
              }`}
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              <Plus size={14} />
              <span>{isPool ? 'Add Liquidity' : 'Deposit'}</span>
            </button>

            {isLp && (
              <button
                type="button"
                onClick={() => {
                  setActiveMode('swap')
                  setErrorMsg(null)
                }}
                disabled={isProcessing}
                className={`v2-focus-ring flex-1 py-2.5 rounded-xl text-[13px] flex items-center justify-center gap-1.5 transition-[background-color,color,border-color] duration-150 cursor-pointer border ${
                  activeMode === 'swap'
                    ? 'bg-[var(--v2-surface-solid)] text-[var(--v2-accent-hover)] border-[rgba(11,83,191,0.22)] font-semibold shadow-[0_2px_8px_-2px_rgba(11,26,51,0.08)]'
                    : 'bg-transparent border-transparent text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] font-medium'
                }`}
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                <ArrowRightLeft size={14} />
                <span>Swap</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setActiveMode('withdraw')
                setAmount('')
                setAmountA('')
                setAmountB('')
                setPercentage(0)
                setErrorMsg(null)
              }}
              disabled={isProcessing || userStaked <= 0}
              className={`v2-focus-ring flex-1 py-2.5 rounded-xl text-[13px] flex items-center justify-center gap-1.5 transition-[background-color,color,border-color] duration-150 border ${
                userStaked <= 0
                  ? 'bg-transparent border-transparent text-[var(--v2-ink-subtle)] opacity-60 cursor-not-allowed font-medium'
                  : activeMode === 'withdraw'
                    ? 'bg-[var(--v2-danger-soft)] text-[var(--v2-danger)] border-[rgba(200,30,30,0.24)] font-semibold cursor-pointer'
                    : 'bg-transparent border-transparent text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] font-medium cursor-pointer'
              }`}
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              <Minus size={14} />
              <span>{isPool ? 'Remove' : isVault ? 'Redeem' : 'Withdraw'}</span>
            </button>
          </div>

          <form onSubmit={handleSubmit}>
            {activeMode === 'swap' ? (
              <PoolSwapTab
                isPoolEmpty={isPoolEmpty}
                swapTokenIn={swapTokenIn}
                swapTokenOut={swapTokenOut}
                swapAmountIn={swapAmountIn}
                calculatedSwapOut={calculatedSwapOut}
                minSwapOutStr={minSwapOutStr}
                swapWalletBalTokenInStr={swapWalletBalTokenInStr}
                swapWalletBalTokenIn={swapWalletBalTokenIn}
                priceImpactPct={priceImpactPct}
                feePercent={feePercent}
                slippage={slippage}
                tokenPrices={tokenPrices}
                pool={pool}
                livePoolRate={livePoolRate}
                isProcessing={isProcessing}
                onSwapAmountChange={(val) => {
                  setMaxReserveNotice(null)
                  setSwapAmountIn(val)
                  setErrorMsg(null)
                }}
                onSelectPercentage={(pct) => { void handlePoolSwapPercentage(pct) }}
                isResolvingMax={isResolvingMax}
                gasReserveNotice={swapAmountIn ? maxReserveNotice : null}
                onFlipDirection={handleFlipSwapDirection}
              />
            ) : activeMode === 'deposit' ? (
              <PoolDepositTab
                isLp={isLp}
                isVault={isVault}
                isPoolEmpty={isPoolEmpty}
                depositSource={depositSource}
                setDepositSource={setDepositSource}
                selectedSourceChain={selectedSourceChain}
                setShowChainDropdown={setShowChainDropdown}
                crossChainBalStr={crossChainBalStr}
                crossChainBalNum={crossChainBalNum}
                gatewayTotalBalance={gatewayTotalBalance}
                lpDepositMethod={lpDepositMethod}
                setLpDepositMethod={setLpDepositMethod}
                amount={amount}
                depositLabel={depositLabel}
                depositTokenSymbol={depositTokenSymbol}
                numericBalanceStr={numericBalanceStr}
                handleAmountInputChange={handleAmountInputChange}
                handlePercentageChange={(pct) => { void handlePercentageChange(pct) }}
                handleDualTokenAPercentage={(pct) => { void handleDualTokenAPercentage(pct) }}
                isResolvingMax={isResolvingMax}
                gasReserveNotice={maxReserveNotice}
                amountA={amountA}
                amountB={amountB}
                handleAmountAChange={handleAmountAChange}
                handleAmountBChange={handleAmountBChange}
                tokenASymbol={tokenASymbol}
                tokenAIcon={tokenAIcon}
                availableWalletTokenA={availableWalletTokenA}
                counterTokenSymbol={counterTokenSymbol}
                counterTokenDecimals={counterTokenDecimals}
                counterWalletBalStr={counterWalletBalStr}
                counterWalletBal={counterWalletBal}
                walletBalTokenA={walletBalTokenA}
                isTokenAEurc={isTokenAEurc}
                tokenPrices={tokenPrices}
                livePoolRate={livePoolRate}
                pool={pool}
                isProcessing={isProcessing}
                errorMsg={errorMsg}
                inputAmountNum={inputAmountNum}
                annualYield={annualYield}
                dailyYield={dailyYield}
                estimatedLpMinted={estimatedLpMinted}
                estimatedPoolShare={estimatedPoolShare}
                slippage={slippage}
                isDualDonationWarn={isDualDonationWarn}
                isDualDonationBlock={isDualDonationBlock}
                dualDepositBalance={dualDepositBalance}
                donationPct={donationPct}
                setAmountA={setAmountA}
                setAmountB={setAmountB}
                setErrorMsg={setErrorMsg}
              />
            ) : (
              <PoolWithdrawTab
                isLp={isLp}
                isVault={isVault}
                lpPayoutMode={lpPayoutMode}
                setLpPayoutMode={setLpPayoutMode}
                amount={amount}
                depositLabel={depositLabel}
                depositTokenSymbol={depositTokenSymbol}
                numericBalanceStr={numericBalanceStr}
                userStaked={userStaked}
                handleAmountInputChange={handleAmountInputChange}
                handlePercentageChange={handlePercentageChange}
                tokenPrices={tokenPrices}
                livePoolRate={livePoolRate}
                pool={pool}
                isProcessing={isProcessing}
                errorMsg={errorMsg}
                inputAmountNum={inputAmountNum}
                withdrawAssetReturns={withdrawAssetReturns}
                tokenASymbol={tokenASymbol}
                counterTokenSymbol={counterTokenSymbol}
                exchangeRate={exchangeRate}
                slippage={slippage}
              />
            )}

            {errorMsg && (
              <div
                style={{
                  padding: '10px 14px',
                  background: isCanceled ? 'var(--v2-testnet-soft)' : 'var(--v2-danger-soft)',
                  border: isCanceled ? '1px solid rgba(163, 81, 10, 0.26)' : '1px solid rgba(200, 30, 30, 0.24)',
                  borderRadius: 12,
                  fontSize: 12,
                  color: isCanceled ? 'var(--v2-testnet)' : 'var(--v2-danger)',
                  marginBottom: 16,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  lineHeight: 1.4,
                }}
              >
                <AlertTriangle
                  size={14}
                  style={{
                    color: isCanceled ? 'var(--v2-testnet)' : 'var(--v2-danger)',
                    flexShrink: 0,
                  }}
                />
                <span>{errorMsg}</span>
              </div>
            )}

            <PoolPriceNotice
              check={poolPriceCheck}
              symbolA={tokenASymbol}
              symbolB={counterTokenSymbol}
              subject={isSwapPrice ? 'quote' : 'pool'}
              accepted={acceptedPoolPrice}
              onAccept={setAcceptedPoolPrice}
              disabled={isProcessing}
            />

            <button
              type="submit"
              disabled={isSubmitDisabled}
              className={`v2-focus-ring w-full py-4 px-6 rounded-full font-semibold text-sm sm:text-base tracking-wide transition-[transform,background-color] duration-200 flex items-center justify-center gap-2 select-none ${
                !isSubmitDisabled
                  ? activeMode === 'withdraw'
                    ? 'bg-[var(--v2-danger)] hover:bg-[#A91919] text-white shadow-[0_14px_32px_-10px_rgba(200,30,30,0.40)] active:scale-[0.98] cursor-pointer'
                    : 'meridian-cta-btn bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white shadow-[0_14px_32px_-10px_rgba(11,83,191,0.48)] active:scale-[0.98] cursor-pointer'
                  : 'bg-[rgba(11,26,51,0.06)] text-[var(--v2-ink-muted)] border border-[var(--v2-border)] cursor-not-allowed opacity-70'
              }`}
              style={{ fontFamily: 'var(--v2-font-sans)' }}
            >
              {isSwitchingNetwork ? (
                <>
                  <RefreshCw size={15} className="arcis-spin" />
                  <span>
                    SWITCHING TO {activeTargetChainLabel} IN WALLET...
                  </span>
                </>
              ) : isWrongChainForAction ? (
                <>
                  <Globe size={16} />
                  <span>
                    SWITCH NETWORK TO {activeTargetChainLabel}
                  </span>
                </>
              ) : isProcessing ? (
                <>
                  <RefreshCw size={15} className="arcis-spin" />
                  <span>
                    {activeMode === 'swap'
                      ? 'SWAPPING...'
                      : activeMode === 'deposit'
                        ? depositSource === 'crosschain'
                          ? 'ADDING LIQUIDITY VIA CIRCLE GATEWAY...'
                          : isPool
                            ? 'ADDING LIQUIDITY...'
                            : 'DEPOSITING...'
                        : isPool
                          ? 'REMOVING LIQUIDITY...'
                          : isVault
                            ? 'REDEEMING...'
                            : 'WITHDRAWING...'}
                  </span>
                </>
              ) : activeMode === 'swap' ? (
                isSwapUnavailable ? (
                  <>
                    <AlertTriangle size={16} />
                    <span>SWAP UNAVAILABLE</span>
                  </>
                ) : swapAmountInNum <= 0 ? (
                  <span>ENTER SWAP AMOUNT</span>
                ) : swapAmountInNum > swapWalletBalTokenIn ? (
                  <span>INSUFFICIENT BALANCE</span>
                ) : isPoolPriceBlocking ? (
                  <span>REVIEW THE PRICE</span>
                ) : (
                  <>
                    <ArrowRightLeft size={16} />
                    <span>SWAP</span>
                  </>
                )
              ) : activeMode === 'deposit' ? (
                isZapUnavailable ? (
                  <>
                    <AlertTriangle size={16} />
                    <span>LIQUIDITY UNAVAILABLE</span>
                  </>
                ) : isDualMode ? (
                  isDualIncomplete ? (
                    <span>ENTER BOTH TOKEN AMOUNTS</span>
                  ) : isDualInsuffA ? (
                    <span>INSUFFICIENT BALANCE</span>
                  ) : isDualInsuffB ? (
                    <span>INSUFFICIENT BALANCE</span>
                  ) : isDualDonationBlock ? (
                    <span>UNBALANCED — EXCESS IS DONATED</span>
                  ) : isPoolPriceBlocking ? (
                    <span>REVIEW THE PRICE</span>
                  ) : (
                    <>
                      <Plus size={16} />
                      <span>ADD LIQUIDITY</span>
                    </>
                  )
                ) : isSingleDepositInsuff ? (
                  <span>{depositSource === 'crosschain' ? 'INSUFFICIENT GATEWAY BALANCE' : 'INSUFFICIENT BALANCE'}</span>
                ) : inputAmountNum <= 0 ? (
                  <span>ENTER DEPOSIT AMOUNT</span>
                ) : isPoolPriceBlocking ? (
                  <span>REVIEW THE PRICE</span>
                ) : isPool ? (
                  <>
                    <Plus size={16} />
                    <span>ADD LIQUIDITY</span>
                  </>
                ) : (
                  <>
                    <Plus size={16} />
                    <span>DEPOSIT</span>
                  </>
                )
              ) : (
                inputAmountNum <= 0 ? (
                  <span>{isVault ? 'ENTER REDEEM AMOUNT' : 'ENTER WITHDRAW AMOUNT'}</span>
                ) : isWithdrawExceeds ? (
                  <span>AMOUNT EXCEEDS STAKED BALANCE</span>
                ) : (
                  <>
                    <Minus size={16} />
                    <span>{isPool ? 'REMOVE LIQUIDITY' : isVault ? 'REDEEM USDC' : 'WITHDRAW'}</span>
                  </>
                )
              )}
            </button>
          </form>
        </div>
      </div>

      {/* Source Network Selector Modal */}
      <ChainSelectorModal
        surface="light"
        isOpen={showChainDropdown}
        onClose={() => setShowChainDropdown(false)}
        chains={sourceChainsList}
        selectedChain={selectedSourceChain}
        onSelectChain={(chainKey) => {
          setSelectedSourceChain(chainKey)
          setShowChainDropdown(false)
          setAmount('')
          setPercentage(0)
          setErrorMsg(null)
        }}
        getChainIconId={(c) => CHAIN_META[c]?.iconId || getChainIconId(c)}
      />
    </>,
    document.body
  )
}
