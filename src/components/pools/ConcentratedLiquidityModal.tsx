import React, { useState, useEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import {
  X,
  ChevronLeft,
  RotateCcw,
  Plus,
  Minus,
  ArrowRightLeft,
  Check,
  AlertCircle,
  Globe,
  Settings,
  Wallet,
} from 'lucide-react'
import { arcTestnet } from '../../config/arcChain'
import { useChainMismatchGuard } from '../../hooks/useChainMismatchGuard'
import UsdcIcon from '../../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../../assets/Token-Icon/EURC Token.svg'
import CirBtcIcon from '../../assets/Token-Icon/cirBTC Token.svg'
import { WethIcon } from '../../config/tokenIcons'
import { POOL_VERSION_V4, POOL_MAX_SLIPPAGE_BPS, type PoolConfig } from '../../config/poolsConfig'
import type { UserPoolPosition } from '../../hooks/usePoolsData'
import { useLiveTokenPrices } from '../../hooks/useLiveTokenPrices'
import { useVerifiedTokenPrices } from '../../hooks/useVerifiedTokenPrices'
import { blocksPoolAction, checkPoolPrice, poolSpotPrice, type AcceptedPoolPrice } from '../../services/pools/poolPriceCheck'
import {
  calculateClammRatio,
  calculateCounterTokenAmount,
  calculateConcentratedApr,
  generateLiquidityBars,
} from '../../utils/clammMath'
import { useWalletSettings } from '../../hooks/useWalletSettings'
import type { SlippagePreset } from '../../types/walletSettings'
import { Tooltip } from '../common/Tooltip'
import { PoolSlippagePanel } from './actions'
import { PoolPriceNotice } from './PoolPriceNotice'

interface ConcentratedLiquidityModalProps {
  isOpen: boolean
  onClose: () => void
  pool: (PoolConfig & { userPosition?: UserPoolPosition }) | null
  walletAddress?: string
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  availableWalletUsdc?: string
  availableWalletEurc?: string
  availableWalletCirBtc?: string
  availableWalletWeth?: string
  onExecuteDeposit?: (poolId: string, amountA: string, counterAmount: string, slippage: number) => Promise<void>
}

export const ConcentratedLiquidityModal: React.FC<ConcentratedLiquidityModalProps> = ({
  isOpen,
  onClose,
  pool,
  walletAddress,
  authSource,
  availableWalletUsdc = '0.00',
  availableWalletEurc = '0.00',
  availableWalletCirBtc = '0.0000',
  availableWalletWeth = '0.0000',
  onExecuteDeposit,
}) => {
  const { data: tokenPrices } = useLiveTokenPrices()
  const verifiedPrices = useVerifiedTokenPrices(isOpen)
  const [acceptedPoolPrice, setAcceptedPoolPrice] = useState<AcceptedPoolPrice | null>(null)

  // Standard body scroll lock
  useBodyScrollLock(isOpen)

  // Accessibility: Close on Escape key
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  // Identify base/quote token (Token A: tokens[0])
  const tokenA = pool?.tokens?.[0] || { symbol: 'USDC', name: 'USD Coin', decimals: 6, iconType: 'usdc' }
  const tokenASymbol = tokenA.symbol || 'USDC'
  const isTokenAEurc = tokenASymbol === 'EURC'
  const isTokenACirBtc = tokenASymbol === 'cirBTC' || tokenASymbol === 'BTC'
  const isTokenAWeth = tokenASymbol === 'WETH' || tokenASymbol === 'ETH'
  const tokenAIcon = isTokenAEurc ? EurcIcon : isTokenACirBtc ? CirBtcIcon : isTokenAWeth ? WethIcon : UsdcIcon
  const availableTokenABalance = isTokenAEurc
    ? (availableWalletEurc || '0.00')
    : isTokenACirBtc
      ? (availableWalletCirBtc || '0.000000')
      : isTokenAWeth
        ? (availableWalletWeth || '0.0000')
        : (availableWalletUsdc || '0.00')
  const userTokenABal = parseFloat(availableTokenABalance) || 0

  // Identify counter/asset token (Token B: tokens[1])
  const counterToken = pool?.tokens?.[1] || { symbol: 'cirBTC', name: 'Circle Wrapped Bitcoin', decimals: 8, iconType: 'btc' }
  const counterSymbol = counterToken.symbol || 'cirBTC'
  const isCounterEurc = counterSymbol === 'EURC'
  const isCounterCirBtc = counterSymbol === 'cirBTC' || counterSymbol === 'BTC'
  const isCounterWeth = counterSymbol === 'WETH' || counterSymbol === 'ETH'
  const isWeth = isCounterWeth || isTokenAWeth
  const counterIcon = isCounterEurc ? EurcIcon : isCounterWeth ? WethIcon : isCounterCirBtc ? CirBtcIcon : UsdcIcon
  const availableCounterBalance = isCounterEurc
    ? (availableWalletEurc || '0.00')
    : isCounterWeth
      ? (availableWalletWeth || '0.0000')
      : isCounterCirBtc
        ? (availableWalletCirBtc || '0.000000')
        : (availableWalletUsdc || '0.00')
  const userCounterBal = parseFloat(availableCounterBalance) || 0

  const tokenAPrecision = isTokenACirBtc ? 6 : isTokenAWeth ? 4 : 2
  const counterPrecision = isCounterCirBtc ? 6 : isCounterWeth ? 4 : 2

  // UI Theme tokens (USDC Liquid Meridian light surface)
  const accentBorderColor = isWeth ? 'border-[rgba(59,91,219,0.34)]' : 'border-[rgba(163,81,10,0.34)]'
  const accentBadgeBg = isWeth ? 'rgba(59, 91, 219, 0.10)' : 'var(--v2-testnet-soft)'
  const accentBadgeColor = isWeth ? '#3B5BDB' : 'var(--v2-testnet)'
  const accentBadgeBorder = isWeth ? '1px solid rgba(59, 91, 219, 0.28)' : '1px solid rgba(163, 81, 10, 0.28)'
  const accentDotClass = isWeth ? 'bg-[#3B5BDB]' : 'bg-[var(--v2-testnet)]'
  const accentIndicatorBorder = isWeth ? 'border-[#3B5BDB]/70' : 'border-[var(--v2-testnet)]/70'
  const accentTextClass = isWeth ? 'text-[#3B5BDB]' : 'text-[var(--v2-testnet)]'
  const barGradientActive = isWeth
    ? 'bg-gradient-to-t from-[#0B53BF]/55 via-[#3B5BDB]/75 to-[#0EA5E9] group-hover:brightness-105'
    : 'bg-gradient-to-t from-[#A3510A]/55 via-[#D97706]/75 to-[#F59E0B] group-hover:brightness-105'
  const ratioBarGradient = isWeth
    ? 'linear-gradient(90deg, #0B53BF 0%, #3B5BDB 100%)'
    : 'linear-gradient(90deg, #A3510A 0%, #D97706 100%)'
  const buttonGradientActive = isWeth
    ? { background: 'var(--v2-accent)', boxShadow: '0 14px 32px -10px rgba(11, 83, 191, 0.48)' }
    : { background: 'var(--v2-testnet)', boxShadow: '0 14px 32px -10px rgba(163, 81, 10, 0.40)' }

  // USD Prices of individual tokens
  const tokenAPriceUsd = useMemo(() => {
    if (isTokenAEurc) return tokenPrices?.['EURC'] || tokenPrices?.['EUR'] || 1.08
    if (isTokenACirBtc) return tokenPrices?.['BTC'] || tokenPrices?.['cirBTC'] || 68000
    if (isTokenAWeth) return tokenPrices?.['ETH'] || tokenPrices?.['WETH'] || 2600
    return 1.0 // USDC
  }, [isTokenAEurc, isTokenACirBtc, isTokenAWeth, tokenPrices])

  const counterPriceUsd = useMemo(() => {
    if (isCounterEurc) return tokenPrices?.['EURC'] || tokenPrices?.['EUR'] || 1.08
    if (isCounterCirBtc) return tokenPrices?.['BTC'] || tokenPrices?.['cirBTC'] || 68000
    if (isCounterWeth) return tokenPrices?.['ETH'] || tokenPrices?.['WETH'] || 2600
    return 1.0 // USDC
  }, [isCounterEurc, isCounterCirBtc, isCounterWeth, tokenPrices])

  // Base price for counter token in Token A (Token A per Counter Token, e.g. cirBTC per WETH or USDC per WETH)
  const liveCounterPrice = useMemo(() => {
    if (pool?.reserves && pool.reserves.tokenA > 0 && pool.reserves.tokenB > 0) {
      const poolRatio = pool.reserves.tokenA / pool.reserves.tokenB
      if (poolRatio > 0) return poolRatio
    }
    if (tokenAPriceUsd > 0 && counterPriceUsd > 0) {
      return counterPriceUsd / tokenAPriceUsd
    }
    if (pool?.exchangeRate && pool.exchangeRate > 0) return pool.exchangeRate
    return 1.0
  }, [pool?.reserves, pool?.exchangeRate, tokenAPriceUsd, counterPriceUsd])

  // Price orientation toggle: true = Token A per Counter, false = Counter per Token A
  const [isTokenAPerCounter, setIsTokenAPerCounter] = useState<boolean>(true)

  // Zoom level on histogram: 1.0 (default ±35%), 0.6 (zoomed in ±20%), 1.5 (zoomed out ±50%)
  const [zoomLevel, setZoomLevel] = useState<number>(1.0)

  // Chart view mode: 'liquidity' | 'price'
  const [chartViewMode, setChartViewMode] = useState<'liquidity' | 'price'>('liquidity')

  // Dynamic price precision: for small ratios like 0.033 cirBTC/WETH use 6 decimals, for 2600 USDC/WETH use 2 decimals
  const pricePrecision = useMemo(() => {
    if (liveCounterPrice >= 100) return 2
    if (liveCounterPrice >= 1) return 4
    if (liveCounterPrice >= 0.001) return 6
    return 8
  }, [liveCounterPrice])

  const priceMultiplier = useMemo(() => Math.pow(10, pricePrecision), [pricePrecision])

  const defaultMinPrice = useMemo(
    () => Math.round(liveCounterPrice * (1 - 0.1883) * priceMultiplier) / priceMultiplier,
    [liveCounterPrice, priceMultiplier]
  )
  const defaultMaxPrice = useMemo(
    () => Math.round(liveCounterPrice * (1 + 0.2280) * priceMultiplier) / priceMultiplier,
    [liveCounterPrice, priceMultiplier]
  )

  const [minPriceInput, setMinPriceInput] = useState<string>(defaultMinPrice.toFixed(pricePrecision))
  const [maxPriceInput, setMaxPriceInput] = useState<string>(defaultMaxPrice.toFixed(pricePrecision))

  // Sync defaults on initial mount or price load
  useEffect(() => {
    if (defaultMinPrice && defaultMaxPrice) {
      setMinPriceInput(defaultMinPrice.toFixed(pricePrecision))
      setMaxPriceInput(defaultMaxPrice.toFixed(pricePrecision))
    }
  }, [defaultMinPrice, defaultMaxPrice, pricePrecision])

  const parsedMinPrice = useMemo(() => {
    const p = parseFloat(minPriceInput)
    return isNaN(p) || p <= 0 ? defaultMinPrice : p
  }, [minPriceInput, defaultMinPrice])

  const parsedMaxPrice = useMemo(() => {
    const p = parseFloat(maxPriceInput)
    return isNaN(p) || p <= 0 ? defaultMaxPrice : p
  }, [maxPriceInput, defaultMaxPrice])

  // Percentage deviations from current price
  const minPercentDiff = useMemo(() => {
    if (!liveCounterPrice || parsedMinPrice >= liveCounterPrice) return 0
    return Math.round(((parsedMinPrice - liveCounterPrice) / liveCounterPrice) * 10000) / 100
  }, [parsedMinPrice, liveCounterPrice])

  const maxPercentDiff = useMemo(() => {
    if (!liveCounterPrice || parsedMaxPrice <= liveCounterPrice) return 0
    return Math.round(((parsedMaxPrice - liveCounterPrice) / liveCounterPrice) * 10000) / 100
  }, [parsedMaxPrice, liveCounterPrice])

  // Deposit token amounts
  const [counterAmount, setCounterAmount] = useState<string>('')
  const [tokenAAmount, setTokenAAmount] = useState<string>('')

  // Wallet-scoped transaction settings (isolated per connected wallet)
  const { settings: walletSettings, updateSettings: updateWalletSettings } = useWalletSettings(walletAddress)

  // Slippage & Settings (mirrors PoolActionModal)
  const [slippage, setSlippage] = useState<number>(walletSettings.poolSlippage)
  const [showSettings, setShowSettings] = useState<boolean>(false)
  const [selectedSlippageType, setSelectedSlippageType] = useState<SlippagePreset>(
    walletSettings.poolSlippageType
  )
  const [customSlippage, setCustomSlippage] = useState<string>(walletSettings.poolCustomSlippage || '')

  useEffect(() => {
    setShowSettings(false)
  }, [isOpen, pool?.id])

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

  // Loading & submission state
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false)
  const [depositSuccess, setDepositSuccess] = useState<boolean>(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  // Wallet balances
  // Note: userCounterBal and userTokenABal are defined above from pool tokens

  // Calculate dynamic token distribution ratio
  const ratioResult = useMemo(() => {
    return calculateClammRatio(liveCounterPrice, parsedMinPrice, parsedMaxPrice)
  }, [liveCounterPrice, parsedMinPrice, parsedMaxPrice])

  // Calculate dynamic Estimated APR
  const estimatedApr = useMemo(() => {
    const baseApy = pool?.apy || (isWeth ? 15.40 : 12.80)
    return calculateConcentratedApr(
      liveCounterPrice,
      parsedMinPrice,
      parsedMaxPrice,
      pool?.volume24hUsd ? pool.volume24hUsd * ((pool.feeTierPercent || (isWeth ? 0.30 : 0.25)) / 100) : 0,
      pool?.tvlUsd || 0,
      pool?.feeTierPercent || (isWeth ? 0.30 : 0.25),
      baseApy
    )
  }, [liveCounterPrice, parsedMinPrice, parsedMaxPrice, pool?.volume24hUsd, pool?.tvlUsd, pool?.feeTierPercent, pool?.apy, isWeth])

  // Generate histogram bars
  const histogramBars = useMemo(() => {
    return generateLiquidityBars(liveCounterPrice, parsedMinPrice, parsedMaxPrice, 38)
  }, [liveCounterPrice, parsedMinPrice, parsedMaxPrice])

  // Handle counter token amount change -> auto-calculate required Token A amount
  const handleCounterChange = (val: string) => {
    setCounterAmount(val)
    setErrorMessage(null)
    const num = parseFloat(val)
    if (isNaN(num) || num <= 0) {
      setTokenAAmount('')
      return
    }
    const { amountB } = calculateCounterTokenAmount({
      amountA: num,
      currentPrice: liveCounterPrice,
      minPrice: parsedMinPrice,
      maxPrice: parsedMaxPrice,
    })
    setTokenAAmount(amountB > 0 ? amountB.toFixed(tokenAPrecision) : '0')
  }

  // Handle Token A amount change -> auto-calculate required counter token amount
  const handleTokenAChange = (val: string) => {
    setTokenAAmount(val)
    setErrorMessage(null)
    const num = parseFloat(val)
    if (isNaN(num) || num <= 0) {
      setCounterAmount('')
      return
    }
    const { amountA } = calculateCounterTokenAmount({
      amountB: num,
      currentPrice: liveCounterPrice,
      minPrice: parsedMinPrice,
      maxPrice: parsedMaxPrice,
    })
    setCounterAmount(amountA > 0 ? amountA.toFixed(counterPrecision) : '0')
  }

  // Quick percentage shortcuts
  const handleCounterPercent = (pct: number) => {
    const calculated = (userCounterBal * pct) / 100
    handleCounterChange(calculated > 0 ? calculated.toFixed(counterPrecision) : '0')
  }

  const handleTokenAPercent = (pct: number) => {
    const calculated = (userTokenABal * pct) / 100
    handleTokenAChange(calculated > 0 ? calculated.toFixed(tokenAPrecision) : '0')
  }

  // Step adjustment handlers for Min/Max
  const adjustMinPrice = (deltaPct: number) => {
    const minFloor = liveCounterPrice * 0.0001
    const updated = Math.max(minFloor, parsedMinPrice * (1 + deltaPct / 100))
    if (updated < parsedMaxPrice) {
      setMinPriceInput(updated.toFixed(pricePrecision))
    }
  }

  const adjustMaxPrice = (deltaPct: number) => {
    const updated = parsedMaxPrice * (1 + deltaPct / 100)
    if (updated > parsedMinPrice) {
      setMaxPriceInput(updated.toFixed(pricePrecision))
    }
  }

  const handleResetZoom = () => {
    setZoomLevel(1.0)
    setMinPriceInput(defaultMinPrice.toFixed(pricePrecision))
    setMaxPriceInput(defaultMaxPrice.toFixed(pricePrecision))
  }

  // Total deposit USD value
  const totalDepositUsd = useMemo(() => {
    const counterVal = (parseFloat(counterAmount) || 0) * counterPriceUsd
    const tokenAVal = (parseFloat(tokenAAmount) || 0) * tokenAPriceUsd
    return counterVal + tokenAVal
  }, [counterAmount, tokenAAmount, counterPriceUsd, tokenAPriceUsd])

  const formatDollar = (val: number, decimals: number = 0): string => {
    return `$${val.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}`
  }

  const modalLiquidity = pool?.tvlUsd || 0
  const modalVolume = pool?.volume24hUsd || 0
  const modalFeeRate = typeof pool?.feeTierPercent === 'number' && pool.feeTierPercent > 0 ? pool.feeTierPercent / 100 : 0
  const modalFees = (pool?.volume24hUsd || 0) * modalFeeRate

  // Validation
  const {
    isWrongChain: isWrongClammChain,
    isSwitching: isSwitchingClammChain,
    triggerSwitch: triggerClammSwitch,
  } = useChainMismatchGuard({
    targetChain: arcTestnet,
    enabled: authSource ? authSource === 'evm' : true,
  })

  const hasEnteredAmount = parseFloat(counterAmount) > 0 || parseFloat(tokenAAmount) > 0
  const isCounterExceeded = (parseFloat(counterAmount) || 0) > userCounterBal
  const isTokenAExceeded = (parseFloat(tokenAAmount) || 0) > userTokenABal

  // The deposit runs at the price of the pool. The first deposit sets it with its own two amounts.
  const hasPoolReserves = Boolean(pool?.reserves && pool.reserves.tokenA > 0 && pool.reserves.tokenB > 0)
  const priceCheck = checkPoolPrice({
    symbolA: tokenASymbol,
    symbolB: counterSymbol,
    poolPrice: hasPoolReserves
      ? poolSpotPrice(pool!.id, pool!.reserves!.tokenA, pool!.reserves!.tokenB)
      : poolSpotPrice(pool?.id ?? '', parseFloat(tokenAAmount) || 0, parseFloat(counterAmount) || 0),
    prices: verifiedPrices,
    reserves: hasPoolReserves ? pool!.reserves : undefined,
  })
  const isPriceBlocking = blocksPoolAction(priceCheck, acceptedPoolPrice)

  const getButtonText = () => {
    if (!walletAddress) return 'CONNECT WALLET'
    if (isSwitchingClammChain) return 'SWITCHING TO ARC...'
    if (isWrongClammChain) return 'SWITCH TO ARC'
    if (!hasEnteredAmount) return 'ENTER AMOUNT'
    if (isCounterExceeded) return `INSUFFICIENT ${counterSymbol} BALANCE`
    if (isTokenAExceeded) return `INSUFFICIENT ${tokenASymbol} BALANCE`
    if (isSubmitting) return 'DEPOSITING LIQUIDITY...'
    if (isPriceBlocking) return 'REVIEW THE PRICE'
    return 'PREVIEW & DEPOSIT'
  }

  const isButtonDisabled =
    !walletAddress ||
    isSwitchingClammChain ||
    (!isWrongClammChain && (!hasEnteredAmount || isCounterExceeded || isTokenAExceeded || isSubmitting || isPriceBlocking))

  const handleDeposit = async () => {
    if (isButtonDisabled) return
    if (isWrongClammChain) {
      setErrorMessage(null)
      const res = await triggerClammSwitch()
      if (!res.success && !res.isCanceled) {
        setErrorMessage(res.error || 'Failed to switch to Arc.')
      }
      return
    }
    if (!onExecuteDeposit || !pool) {
      setErrorMessage('Deposits are not available for this pool right now. No transaction was sent.')
      return
    }
    setIsSubmitting(true)
    setErrorMessage(null)

    try {
      let finalTokenA = tokenAAmount || '0'
      let finalCounter = counterAmount || '0'

      // Guard against off-ratio donation: snap to pool's live on-chain reserve ratio
      if (pool.reserves && pool.reserves.tokenA > 0 && pool.reserves.tokenB > 0) {
        const aNum = parseFloat(finalTokenA) || 0
        const cNum = parseFloat(finalCounter) || 0
        if (aNum > 0 && cNum > 0) {
          const poolRatio = pool.reserves.tokenA / pool.reserves.tokenB
          const expectedTokenA = cNum * poolRatio
          if (Math.abs(aNum - expectedTokenA) / aNum > 0.005) {
            if (aNum / poolRatio <= cNum) {
              finalCounter = (aNum / poolRatio).toFixed(isWeth ? 6 : 8)
            } else {
              finalTokenA = (cNum * poolRatio).toFixed(isTokenACirBtc ? 8 : isTokenAWeth ? 6 : 2)
            }
          }
        }
      }

      await onExecuteDeposit(pool.id, finalTokenA, finalCounter, slippage)

      if (typeof window !== 'undefined' && walletAddress && pool) {
        try {
          const key = `arcis_clamm_position_${walletAddress.toLowerCase()}_${pool.id}`
          localStorage.setItem(
            key,
            JSON.stringify({
              minPrice: parsedMinPrice,
              maxPrice: parsedMaxPrice,
              tokenASymbol,
              counterSymbol,
              timestamp: Date.now(),
            })
          )
        } catch (e) {
          console.warn('[ConcentratedLiquidityModal] Failed to cache position range:', e)
        }
      }

      setDepositSuccess(true)
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to deposit liquidity. Please verify network gas.')
    } finally {
      setIsSubmitting(false)
    }
  }

  if (!isOpen) return null

  const modalContent = (
    <div
      data-arcis-surface="light"
      className="modal-unzoom-100 fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-5 backdrop-blur-sm overflow-y-auto overscroll-contain touch-none animate-in fade-in duration-200"
      style={{ backgroundColor: 'var(--v2-scrim)' }}
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-5xl my-auto rounded-[28px] overflow-hidden border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.22)]"
        style={{ fontFamily: 'var(--v2-font-sans)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── TOP HEADER ── */}
        <div className="flex flex-wrap items-center justify-between px-6 py-4 border-b border-[var(--v2-border)] bg-[#F7FAFF]">
          {/* Pair info */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="v2-focus-ring p-1.5 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer"
              title="Back"
            >
              <ChevronLeft size={18} />
            </button>

            {/* Overlapping token avatars */}
            <div className="flex items-center">
              <div className={`w-8 h-8 rounded-full bg-[var(--v2-surface-solid)] border ${isTokenACirBtc ? 'border-[rgba(163,81,10,0.34)]' : isTokenAWeth ? 'border-[rgba(59,91,219,0.34)]' : 'border-[var(--v2-border)]'} p-1 flex items-center justify-center shadow-sm z-10`}>
                <img src={tokenAIcon} alt={tokenASymbol} className="w-full h-full object-contain" />
              </div>
              <div className={`w-8 h-8 rounded-full bg-[var(--v2-surface-solid)] border ${accentBorderColor} p-1 flex items-center justify-center shadow-sm -ml-2.5 z-0`}>
                <img src={counterIcon} alt={counterSymbol} className="w-full h-full object-contain" />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-lg font-semibold text-[var(--v2-ink)] tracking-tight">{pool?.name}</span>
              <span
                className="px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider select-none shrink-0"
                style={{
                  background: accentBadgeBg,
                  color: accentBadgeColor,
                  border: accentBadgeBorder,
                }}
              >
                {POOL_VERSION_V4 ? 'V4' : 'V3'}
              </span>
              <span
                className="v2-tabular px-1.5 py-0.5 rounded-md text-[10px] font-semibold select-none shrink-0"
                style={{
                  background: 'var(--v2-accent-soft)',
                  color: 'var(--v2-accent-hover)',
                  border: '1px solid rgba(11, 83, 191, 0.22)',
                }}
              >
                {`${(pool?.feeTierPercent || (isWeth ? 0.30 : 0.25)).toFixed(2)}%`}
              </span>
            </div>
          </div>

          {/* Top stats (Liquidity, Volume 24h, Fees 24h) */}
          <div className="flex items-center gap-6 sm:gap-8 mt-2 sm:mt-0">
            <div>
              <p className="text-[11px] text-[var(--v2-ink-muted)] font-medium">Liquidity</p>
              <p className="v2-tabular text-sm sm:text-base font-semibold text-[var(--v2-ink)] tracking-tight">
                {formatDollar(modalLiquidity, modalLiquidity > 0 && modalLiquidity < 1000 ? 2 : 0)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[var(--v2-ink-muted)] font-medium">Volume 24h</p>
              <p className="v2-tabular text-sm sm:text-base font-semibold text-[var(--v2-ink)] tracking-tight">
                {formatDollar(modalVolume, 2)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[var(--v2-ink-muted)] font-medium">Fees 24h</p>
              <p className="v2-tabular text-sm sm:text-base font-semibold text-[var(--v2-ink)] tracking-tight">
                {formatDollar(modalFees, 2)}
              </p>
            </div>
            <div className="flex items-center gap-2 ml-2">
              <Tooltip surface="light" content="Slippage Settings" position="bottom" align="end">
                <button
                  onClick={() => setShowSettings((prev) => !prev)}
                  disabled={isSubmitting}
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
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="v2-focus-ring w-9 h-9 rounded-full inline-flex items-center justify-center border bg-[var(--v2-surface-solid)] border-[var(--v2-border)] text-[var(--v2-ink-muted)] hover:bg-[var(--v2-accent-soft)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer disabled:opacity-50"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        </div>

        {/* Collapsible Slippage Settings Panel */}
        {!depositSuccess && showSettings && (
          <div className="px-6 pt-5 sm:px-7">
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
          </div>
        )}

        {depositSuccess ? (
          <div className="p-12 text-center space-y-4">
            <div className="w-16 h-16 rounded-full bg-[var(--v2-mainnet-soft)] border border-[rgba(8,115,81,0.28)] text-[var(--v2-mainnet-text)] mx-auto flex items-center justify-center shadow-sm">
              <Check size={32} />
            </div>
            <h3 className="text-xl font-semibold text-[var(--v2-ink)]">Liquidity Position Initialized!</h3>
            <p className="text-sm text-[var(--v2-ink-muted)] max-w-md mx-auto">
              Your concentrated liquidity position for <strong className="text-[var(--v2-ink)]">{pool?.name}</strong> has been successfully deployed within the range <strong className="v2-tabular text-[var(--v2-ink)]">{parsedMinPrice.toLocaleString('en-US', { minimumFractionDigits: pricePrecision, maximumFractionDigits: pricePrecision })} - {parsedMaxPrice.toLocaleString('en-US', { minimumFractionDigits: pricePrecision, maximumFractionDigits: pricePrecision })} {tokenASymbol} per {counterSymbol}</strong>.
            </p>
            <div className="pt-4 flex justify-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="meridian-cta-btn v2-focus-ring px-6 py-3 rounded-full font-semibold text-xs uppercase tracking-wider text-white bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] transition-[transform,background-color] duration-200 cursor-pointer shadow-[0_14px_32px_-10px_rgba(11,83,191,0.48)]"
              >
                Close & View Position
              </button>
            </div>
          </div>
        ) : (
          /* ── MAIN TWO-COLUMN BODY ── */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 p-6 sm:p-7">
            {/* ────────────────────────────────────────────────────────── */}
            {/* LEFT COLUMN: Set price range                              */}
            {/* ────────────────────────────────────────────────────────── */}
            <div className="lg:col-span-7 flex flex-col justify-between space-y-5">
              {/* Header with price and controls */}
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base sm:text-lg font-semibold text-[var(--v2-ink)]">Set price range</h3>
                  <div className="flex items-center gap-1.5 text-xs text-[var(--v2-ink-muted)] mt-0.5">
                    <span>Price:</span>
                    <strong className="v2-tabular text-[var(--v2-ink)]" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                      {isTokenAPerCounter
                        ? liveCounterPrice.toLocaleString('en-US', { minimumFractionDigits: Math.min(2, pricePrecision), maximumFractionDigits: pricePrecision })
                        : (liveCounterPrice > 0 ? 1 / liveCounterPrice : 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
                    </strong>
                    <span>{isTokenAPerCounter ? `${tokenASymbol} per ${counterSymbol}` : `${counterSymbol} per ${tokenASymbol}`}</span>
                    <button
                      type="button"
                      onClick={() => setIsTokenAPerCounter(!isTokenAPerCounter)}
                      className="v2-focus-ring p-1 rounded-md hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer"
                      title="Switch Price Currency"
                    >
                      <ArrowRightLeft size={12} />
                    </button>
                  </div>
                </div>

                {/* Reset & Zoom buttons */}
                <div className="flex items-center gap-1 bg-[#F1F6FD] p-1 rounded-xl border border-[var(--v2-border)]">
                  <button
                    type="button"
                    onClick={handleResetZoom}
                    className="v2-focus-ring p-1.5 rounded-lg hover:bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer"
                    title="Reset Range"
                  >
                    <RotateCcw size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      adjustMinPrice(5)
                      adjustMaxPrice(-5)
                    }}
                    className="v2-focus-ring p-1.5 rounded-lg hover:bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer"
                    title="Zoom in (Narrow Range)"
                  >
                    <Plus size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      adjustMinPrice(-5)
                      adjustMaxPrice(5)
                    }}
                    className="v2-focus-ring p-1.5 rounded-lg hover:bg-[var(--v2-surface-solid)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer"
                    title="Zoom out (Widen Range)"
                  >
                    <Minus size={14} />
                  </button>
                </div>
              </div>

              {/* ── Interactive Depth Chart (Histogram) ── */}
              <div className="relative w-full h-[220px] rounded-2xl bg-[#F7FAFF] border border-[var(--v2-border)] p-3 flex flex-col justify-between overflow-hidden">
                {/* Min tag (-18.83%) handle */}
                <div className="v2-tabular absolute top-2 left-4 z-20 flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] text-[11px] text-[var(--v2-ink)] shadow-sm" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                  <span className={`w-1.5 h-1.5 rounded-full ${accentDotClass}`} />
                  <span>{minPercentDiff < 0 ? `${minPercentDiff}%` : `-${Math.abs(minPercentDiff)}%`}</span>
                </div>

                {/* Max tag (+22.80%) handle */}
                <div className="v2-tabular absolute top-2 right-4 z-20 flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] text-[11px] text-[var(--v2-ink)] shadow-sm" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                  <span className={`w-1.5 h-1.5 rounded-full ${accentDotClass}`} />
                  <span>+{Math.abs(maxPercentDiff)}%</span>
                </div>

                {/* Center current price dashed indicator */}
                <div
                  className={`absolute inset-y-0 w-px border-l-2 border-dashed ${accentIndicatorBorder} pointer-events-none z-10`}
                  style={{ left: '50%' }}
                />

                {/* Histogram Bars SVG */}
                <div className="w-full h-[155px] flex items-end justify-between gap-[2px] pt-7 px-2">
                  {histogramBars.map((bar, idx) => (
                    <div
                      key={idx}
                      className="flex-1 flex flex-col justify-end h-full group relative"
                    >
                      <div
                        className={`w-full rounded-t-sm transition-[height,background-color] duration-200 ${
                          bar.inRange ? barGradientActive : 'bg-[rgba(11,26,51,0.08)] group-hover:bg-[rgba(11,26,51,0.16)]'
                        }`}
                        style={{ height: `${bar.heightPct}%` }}
                      />
                      {/* Tooltip on hover */}
                      <div className="v2-tabular pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity bg-[var(--v2-ink)] text-white text-[10px] px-1.5 py-0.5 rounded whitespace-nowrap z-30 shadow-md" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                        {bar.priceFormatted} {tokenASymbol}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Bottom X-Axis price labels */}
                <div className="v2-tabular flex items-center justify-between text-[10px] text-[var(--v2-ink-muted)] pt-1 border-t border-[var(--v2-border)]" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                  <span>{parsedMinPrice.toLocaleString('en-US', { maximumFractionDigits: pricePrecision })}</span>
                  <span>{((parsedMinPrice + liveCounterPrice) / 2).toLocaleString('en-US', { maximumFractionDigits: pricePrecision })}</span>
                  <span className={`${accentTextClass} font-bold`}>{liveCounterPrice.toLocaleString('en-US', { maximumFractionDigits: pricePrecision })}</span>
                  <span>{((liveCounterPrice + parsedMaxPrice) / 2).toLocaleString('en-US', { maximumFractionDigits: pricePrecision })}</span>
                  <span>{parsedMaxPrice.toLocaleString('en-US', { maximumFractionDigits: pricePrecision })}</span>
                </div>

                {/* Bottom Right Mode Toggle: Liquidity vs Price */}
                <div className="absolute bottom-2.5 right-3 flex items-center bg-[var(--v2-surface-solid)] p-0.5 rounded-lg border border-[var(--v2-border)] text-[10px] z-20 shadow-sm">
                  <button
                    type="button"
                    onClick={() => setChartViewMode('liquidity')}
                    className={`v2-focus-ring px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer ${
                      chartViewMode === 'liquidity'
                        ? 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]'
                        : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)]'
                    }`}
                  >
                    Liquidity
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartViewMode('price')}
                    className={`v2-focus-ring px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer ${
                      chartViewMode === 'price'
                        ? 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]'
                        : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)]'
                    }`}
                  >
                    Price
                  </button>
                </div>
              </div>

              {/* ── Bottom 3 Range Input & APR Cards ── */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* Min Price Card */}
                <div className="p-3.5 rounded-2xl bg-[#F7FAFF] border border-[var(--v2-border)] hover:border-[rgba(11,83,191,0.28)] transition-colors">
                  <div className="flex items-center justify-between text-xs text-[var(--v2-ink-muted)] font-medium mb-1">
                    <span>Min</span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => adjustMinPrice(-2)}
                        className="v2-focus-ring w-5 h-5 rounded flex items-center justify-center bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer"
                        title="Decrease Min Price"
                      >
                        <Minus size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustMinPrice(2)}
                        className="v2-focus-ring w-5 h-5 rounded flex items-center justify-center bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer"
                        title="Increase Min Price"
                      >
                        <Plus size={11} />
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={minPriceInput}
                    onChange={(e) => setMinPriceInput(e.target.value)}
                    className="v2-tabular v2-focus-ring w-full text-base sm:text-lg font-semibold text-[var(--v2-ink)] bg-transparent outline-none rounded"
                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                  />
                  <p className="text-[11px] text-[var(--v2-ink-muted)] mt-0.5">{tokenASymbol} per {counterSymbol}</p>
                </div>

                {/* Max Price Card */}
                <div className="p-3.5 rounded-2xl bg-[#F7FAFF] border border-[var(--v2-border)] hover:border-[rgba(11,83,191,0.28)] transition-colors">
                  <div className="flex items-center justify-between text-xs text-[var(--v2-ink-muted)] font-medium mb-1">
                    <span>Max</span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => adjustMaxPrice(-2)}
                        className="v2-focus-ring w-5 h-5 rounded flex items-center justify-center bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer"
                        title="Decrease Max Price"
                      >
                        <Minus size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustMaxPrice(2)}
                        className="v2-focus-ring w-5 h-5 rounded flex items-center justify-center bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-colors cursor-pointer"
                        title="Increase Max Price"
                      >
                        <Plus size={11} />
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={maxPriceInput}
                    onChange={(e) => setMaxPriceInput(e.target.value)}
                    className="v2-tabular v2-focus-ring w-full text-base sm:text-lg font-semibold text-[var(--v2-ink)] bg-transparent outline-none rounded"
                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                  />
                  <p className="text-[11px] text-[var(--v2-ink-muted)] mt-0.5">{tokenASymbol} per {counterSymbol}</p>
                </div>

                {/* Estimated APR Card */}
                <div className={`p-3.5 rounded-2xl flex flex-col justify-between transition-colors duration-200 ${
                  estimatedApr > 0
                    ? 'bg-[var(--v2-mainnet-soft)] border border-[rgba(8,115,81,0.22)]'
                    : 'bg-[var(--v2-testnet-soft)] border border-[rgba(163,81,10,0.24)]'
                }`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[var(--v2-ink-muted)] font-medium">Estimated APR</span>
                    <span className={`w-2.5 h-2.5 rounded-full border ${
                      estimatedApr > 0
                        ? 'border-[var(--v2-mainnet-text)] bg-[var(--v2-mainnet)]/25'
                        : 'border-[var(--v2-testnet)] bg-[var(--v2-testnet)]/25'
                    }`} />
                  </div>
                  <div className={`v2-tabular text-xl sm:text-2xl font-semibold tracking-tight my-0.5 ${
                    estimatedApr > 0 ? 'text-[var(--v2-mainnet-text)]' : 'text-[var(--v2-testnet)]'
                  }`}>
                    {estimatedApr > 0 ? `${estimatedApr.toFixed(2)}%` : '0.00%'}
                  </div>
                  <p className="text-[10px] text-[var(--v2-ink-muted)]">
                    {estimatedApr > 0 ? 'Scaled by liquidity concentration' : 'Out of active range (0% fee)'}
                  </p>
                </div>
              </div>
            </div>

            {/* ────────────────────────────────────────────────────────── */}
            {/* RIGHT COLUMN: Add deposit amount                          */}
            {/* ────────────────────────────────────────────────────────── */}
            <div className="lg:col-span-5 flex flex-col justify-between space-y-4">
              {/* Header */}
              <div className="flex items-center justify-between">
                <h3 className="text-base sm:text-lg font-semibold text-[var(--v2-ink)]">Add deposit amount</h3>
              </div>

              {/* ── Token B / Counter Deposit Input (WETH or cirBTC) ── */}
              <div className="p-4 rounded-2xl bg-[#F7FAFF] border border-[var(--v2-border)] hover:border-[rgba(11,83,191,0.28)] transition-colors space-y-2">
                <div className="flex items-center justify-between text-xs text-[var(--v2-ink-muted)]">
                  <div className="flex items-center gap-1.5">
                    <Wallet size={12} />
                    <span className="v2-tabular" style={{ fontFamily: 'var(--v2-font-mono)' }}>{userCounterBal.toFixed(counterPrecision)} {counterSymbol}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {[25, 50, 75, 100].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => handleCounterPercent(pct)}
                        className="v2-focus-ring px-2 py-0.5 rounded-md bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:bg-[var(--v2-accent-soft)] hover:text-[var(--v2-accent-hover)] text-[var(--v2-ink-muted)] text-[10px] font-semibold transition-colors cursor-pointer"
                      >
                        {pct === 100 ? 'Max' : `${pct}%`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 shrink-0">
                    <div className={`w-8 h-8 rounded-full bg-[var(--v2-surface-solid)] border ${accentBorderColor} p-1 flex items-center justify-center shadow-sm`}>
                      <img src={counterIcon} alt={counterSymbol} className="w-full h-full object-contain" />
                    </div>
                    <span className="font-semibold text-[var(--v2-ink)] text-base">{counterSymbol}</span>
                  </div>

                  <input
                    type="number"
                    placeholder="0"
                    value={counterAmount}
                    onChange={(e) => handleCounterChange(e.target.value)}
                    className="v2-tabular v2-focus-ring w-full text-right text-xl font-semibold text-[var(--v2-ink)] bg-transparent outline-none rounded"
                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                  />
                </div>

                <div className="v2-tabular text-right text-xs text-[var(--v2-ink-muted)]">
                  ${((parseFloat(counterAmount) || 0) * counterPriceUsd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>

              {/* ── Token A Deposit Input (cirBTC / EURC / USDC) ── */}
              <div className="p-4 rounded-2xl bg-[#F7FAFF] border border-[var(--v2-border)] hover:border-[rgba(11,83,191,0.28)] transition-colors space-y-2">
                <div className="flex items-center justify-between text-xs text-[var(--v2-ink-muted)]">
                  <div className="flex items-center gap-1.5">
                    <Wallet size={12} />
                    <span className="v2-tabular" style={{ fontFamily: 'var(--v2-font-mono)' }}>{userTokenABal.toFixed(tokenAPrecision)} {tokenASymbol}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {[25, 50, 75, 100].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => handleTokenAPercent(pct)}
                        className="v2-focus-ring px-2 py-0.5 rounded-md bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:bg-[var(--v2-accent-soft)] hover:text-[var(--v2-accent-hover)] text-[var(--v2-ink-muted)] text-[10px] font-semibold transition-colors cursor-pointer"
                      >
                        {pct === 100 ? 'Max' : `${pct}%`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 shrink-0">
                    <div className={`w-8 h-8 rounded-full bg-[var(--v2-surface-solid)] border ${isTokenACirBtc ? 'border-[rgba(163,81,10,0.34)]' : isTokenAWeth ? 'border-[rgba(59,91,219,0.34)]' : 'border-[var(--v2-border)]'} p-1 flex items-center justify-center shadow-sm`}>
                      <img src={tokenAIcon} alt={tokenASymbol} className="w-full h-full object-contain" />
                    </div>
                    <span className="font-semibold text-[var(--v2-ink)] text-base">{tokenASymbol}</span>
                  </div>

                  <input
                    type="number"
                    placeholder="0"
                    value={tokenAAmount}
                    onChange={(e) => handleTokenAChange(e.target.value)}
                    className="v2-tabular v2-focus-ring w-full text-right text-xl font-semibold text-[var(--v2-ink)] bg-transparent outline-none rounded"
                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                  />
                </div>

                <div className="v2-tabular text-right text-xs text-[var(--v2-ink-muted)]">
                  ${((parseFloat(tokenAAmount) || 0) * tokenAPriceUsd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>

              {/* ── Dynamic Ratio Allocation Bar ── */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <div className={`flex items-center gap-1.5 ${accentTextClass}`}>
                    <img
                      src={counterIcon}
                      alt={counterSymbol}
                      className="w-4 h-4 rounded-full object-contain shrink-0 shadow-sm"
                    />
                    <span className="v2-tabular">{ratioResult.percentA}% {counterSymbol}</span>
                  </div>
                  <div className={`flex items-center gap-1.5 ${isTokenACirBtc ? 'text-[var(--v2-testnet)]' : 'text-[var(--v2-accent-hover)]'}`}>
                    <span className="v2-tabular">{ratioResult.percentB}% {tokenASymbol}</span>
                    <img
                      src={tokenAIcon}
                      alt={tokenASymbol}
                      className="w-4 h-4 rounded-full object-contain shrink-0 shadow-sm"
                    />
                  </div>
                </div>

                {/* Split Dual-Tone Bar */}
                <div className="h-1.5 w-full rounded-full bg-[rgba(11,26,51,0.08)] flex overflow-hidden">
                  <div
                    className="h-full transition-[width] duration-300"
                    style={{
                      width: `${ratioResult.percentA}%`,
                      background: ratioBarGradient,
                    }}
                  />
                  <div
                    className="h-full transition-[width] duration-300"
                    style={{
                      width: `${ratioResult.percentB}%`,
                      background: isTokenACirBtc
                        ? 'linear-gradient(90deg, #A3510A 0%, #D97706 100%)'
                        : 'linear-gradient(90deg, #0B53BF 0%, #2775CA 100%)',
                    }}
                  />
                </div>
              </div>

              {/* Total Deposit Display */}
              <div className="flex items-center justify-between pt-2 border-t border-[var(--v2-border)]">
                <span className="text-sm font-medium text-[var(--v2-ink-muted)]">Total deposit</span>
                <span className="v2-tabular text-base sm:text-lg font-semibold text-[var(--v2-ink)]" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                  ${totalDepositUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>

              {errorMessage && (
                <div className="p-3 rounded-xl bg-[var(--v2-danger-soft)] border border-[rgba(200,30,30,0.24)] text-[var(--v2-danger)] text-xs flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <PoolPriceNotice
                check={priceCheck}
                symbolA={tokenASymbol}
                symbolB={counterSymbol}
                accepted={acceptedPoolPrice}
                onAccept={setAcceptedPoolPrice}
                disabled={isSubmitting}
              />

              {/* Action Button */}
              <button
                type="button"
                onClick={handleDeposit}
                disabled={isButtonDisabled}
                className={`v2-focus-ring w-full py-4 px-6 rounded-full font-semibold text-sm sm:text-base tracking-wide transition-[transform,background-color] duration-200 flex items-center justify-center gap-2 select-none ${
                  isButtonDisabled
                    ? 'bg-[rgba(11,26,51,0.06)] text-[var(--v2-ink-muted)] border border-[var(--v2-border)] cursor-not-allowed opacity-70'
                    : 'meridian-cta-btn bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white shadow-[0_14px_32px_-10px_rgba(11,83,191,0.48)] active:scale-[0.98] cursor-pointer'
                }`}
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                {isWrongClammChain && !isSwitchingClammChain && <Globe size={16} />}
                <span>{getButtonText()}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )

  return createPortal(modalContent, document.body)
}

export default ConcentratedLiquidityModal
