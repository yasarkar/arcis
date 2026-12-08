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

  // UI Theme tokens
  const accentBorderColor = isWeth ? 'border-indigo-500/40' : 'border-orange-500/40'
  const accentBadgeBg = isWeth ? 'rgba(99, 102, 241, 0.2)' : 'rgba(249, 115, 22, 0.2)'
  const accentBadgeColor = isWeth ? '#818cf8' : '#fb923c'
  const accentBadgeBorder = isWeth ? '1px solid rgba(99, 102, 241, 0.35)' : '1px solid rgba(249, 115, 22, 0.35)'
  const accentDotClass = isWeth ? 'bg-indigo-400' : 'bg-orange-500'
  const accentIndicatorBorder = isWeth ? 'border-indigo-400/80' : 'border-orange-500/80'
  const accentTextClass = isWeth ? 'text-indigo-400' : 'text-orange-400'
  const barGradientActive = isWeth
    ? 'bg-gradient-to-t from-indigo-700/60 via-indigo-500/80 to-sky-400 group-hover:brightness-125'
    : 'bg-gradient-to-t from-orange-700/60 via-orange-500/80 to-amber-400 group-hover:brightness-125'
  const ratioBarGradient = isWeth
    ? 'linear-gradient(90deg, #4338ca 0%, #6366f1 100%)'
    : 'linear-gradient(90deg, #c2410c 0%, #ea580c 100%)'
  const buttonGradientActive = isWeth
    ? { background: 'linear-gradient(135deg, #4f46e5 0%, #6366f1 100%)', boxShadow: '0 6px 20px -4px rgba(99, 102, 241, 0.45)' }
    : { background: 'linear-gradient(135deg, #f97316 0%, #ea580c 100%)', boxShadow: '0 6px 20px -4px rgba(249, 115, 22, 0.45)' }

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

  const getButtonText = () => {
    if (!walletAddress) return 'CONNECT WALLET'
    if (isSwitchingClammChain) return 'SWITCHING TO ARC TESTNET...'
    if (isWrongClammChain) return 'SWITCH TO ARC TESTNET'
    if (!hasEnteredAmount) return 'ENTER AMOUNT'
    if (isCounterExceeded) return `INSUFFICIENT ${counterSymbol} BALANCE`
    if (isTokenAExceeded) return `INSUFFICIENT ${tokenASymbol} BALANCE`
    if (isSubmitting) return 'DEPOSITING LIQUIDITY...'
    return 'PREVIEW & DEPOSIT'
  }

  const isButtonDisabled =
    !walletAddress ||
    isSwitchingClammChain ||
    (!isWrongClammChain && (!hasEnteredAmount || isCounterExceeded || isTokenAExceeded || isSubmitting))

  const handleDeposit = async () => {
    if (isButtonDisabled) return
    if (isWrongClammChain) {
      setErrorMessage(null)
      const res = await triggerClammSwitch()
      if (!res.success && !res.isCanceled) {
        setErrorMessage(res.error || 'Failed to switch to Arc Testnet.')
      }
      return
    }
    setIsSubmitting(true)
    setErrorMessage(null)

    try {
      if (onExecuteDeposit && pool) {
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
                finalTokenA = (cNum * poolRatio).toFixed(2)
              }
            }
          }
        }

        await onExecuteDeposit(pool.id, finalTokenA, finalCounter, slippage)
      } else {
        // Fallback simulation
        await new Promise((resolve) => setTimeout(resolve, 1500))
      }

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
      setErrorMessage(err?.message || 'Failed to deposit liquidity. Please verify testnet gas.')
    } finally {
      setIsSubmitting(false)
    }
  }

  if (!isOpen) return null

  const modalContent = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md overflow-y-auto overscroll-contain touch-none animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-5xl my-auto rounded-[32px] overflow-hidden transition-all shadow-2xl border"
        style={{
          background: 'linear-gradient(160deg, #0e111d 0%, #090b14 100%)',
          borderColor: 'rgba(255, 255, 255, 0.08)',
          boxShadow: '0 25px 70px -15px rgba(0, 0, 0, 0.8), 0 0 0 1px rgba(255, 255, 255, 0.05)',
          fontFamily: 'var(--font-app)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── TOP HEADER ── */}
        <div className="flex flex-wrap items-center justify-between px-6 py-4 border-b border-white/[0.08] bg-white/[0.02]">
          {/* Pair info */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-white/70 hover:text-white transition-colors cursor-pointer"
              title="Back"
            >
              <ChevronLeft size={18} />
            </button>

            {/* Overlapping token avatars */}
            <div className="flex items-center">
              <div className={`w-8 h-8 rounded-full bg-[#141727] border ${isTokenACirBtc ? 'border-amber-500/40' : isTokenAWeth ? 'border-indigo-500/40' : isTokenAEurc ? 'border-blue-400/40' : 'border-sky-500/40'} p-1 flex items-center justify-center shadow-md z-10`}>
                <img src={tokenAIcon} alt={tokenASymbol} className="w-full h-full object-contain" />
              </div>
              <div className={`w-8 h-8 rounded-full bg-[#141727] border ${accentBorderColor} p-1 flex items-center justify-center shadow-md -ml-2.5 z-0`}>
                <img src={counterIcon} alt={counterSymbol} className="w-full h-full object-contain" />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-lg font-bold text-white tracking-tight">{pool?.name}</span>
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
                className="px-1.5 py-0.5 rounded-md text-[10px] font-medium select-none shrink-0"
                style={{
                  background: 'rgba(251, 191, 36, 0.1)',
                  color: '#fde68a',
                  border: '1px solid rgba(251, 191, 36, 0.22)',
                }}
              >
                {`${(pool?.feeTierPercent || (isWeth ? 0.30 : 0.25)).toFixed(2)}%`}
              </span>
            </div>
          </div>

          {/* Top stats (Liquidity, Volume 24h, Fees 24h) */}
          <div className="flex items-center gap-6 sm:gap-8 mt-2 sm:mt-0">
            <div>
              <p className="text-[11px] text-[var(--fp-4)] font-medium">Liquidity</p>
              <p className="text-sm sm:text-base font-bold text-white tracking-tight">
                {formatDollar(modalLiquidity, modalLiquidity > 0 && modalLiquidity < 1000 ? 2 : 0)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[var(--fp-4)] font-medium">Volume 24h</p>
              <p className="text-sm sm:text-base font-bold text-white tracking-tight">
                {formatDollar(modalVolume, 2)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[var(--fp-4)] font-medium">Fees 24h</p>
              <p className="text-sm sm:text-base font-bold text-white tracking-tight">
                {formatDollar(modalFees, 2)}
              </p>
            </div>
            <div className="flex items-center gap-2 ml-2">
              <Tooltip content="Slippage Settings" position="bottom" align="end">
                <button
                  onClick={() => setShowSettings((prev) => !prev)}
                  disabled={isSubmitting}
                  type="button"
                  className="ub-action-btn"
                  style={{
                    padding: 8,
                    borderRadius: '50%',
                    background: showSettings ? 'rgba(152, 150, 255, 0.25)' : undefined,
                    borderColor: showSettings ? 'rgba(152, 150, 255, 0.5)' : undefined,
                    color: showSettings ? '#fff' : 'var(--fp-3)',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <Settings size={15} />
                </button>
              </Tooltip>

              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="ub-action-btn"
                style={{ padding: 8, borderRadius: '50%' }}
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
            <div className="w-16 h-16 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 mx-auto flex items-center justify-center shadow-lg">
              <Check size={32} />
            </div>
            <h3 className="text-xl font-bold text-white">Liquidity Position Initialized!</h3>
            <p className="text-sm text-[var(--fp-3)] max-w-md mx-auto">
              Your concentrated liquidity position for <strong>{pool?.name}</strong> has been successfully deployed within the range <strong>{parsedMinPrice.toLocaleString('en-US', { minimumFractionDigits: pricePrecision, maximumFractionDigits: pricePrecision })} - {parsedMaxPrice.toLocaleString('en-US', { minimumFractionDigits: pricePrecision, maximumFractionDigits: pricePrecision })} {tokenASymbol} per {counterSymbol}</strong>.
            </p>
            <div className="pt-4 flex justify-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="px-6 py-3 rounded-2xl font-bold text-xs uppercase tracking-wider text-white bg-indigo-600 hover:bg-indigo-500 transition-all cursor-pointer shadow-lg"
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
                  <h3 className="text-base sm:text-lg font-bold text-white">Set price range</h3>
                  <div className="flex items-center gap-1.5 text-xs text-[var(--fp-3)] mt-0.5">
                    <span>Price:</span>
                    <strong className="text-white font-mono">
                      {isTokenAPerCounter
                        ? liveCounterPrice.toLocaleString('en-US', { minimumFractionDigits: Math.min(2, pricePrecision), maximumFractionDigits: pricePrecision })
                        : (liveCounterPrice > 0 ? 1 / liveCounterPrice : 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
                    </strong>
                    <span>{isTokenAPerCounter ? `${tokenASymbol} per ${counterSymbol}` : `${counterSymbol} per ${tokenASymbol}`}</span>
                    <button
                      type="button"
                      onClick={() => setIsTokenAPerCounter(!isTokenAPerCounter)}
                      className="p-1 rounded-md hover:bg-white/[0.08] text-white/60 hover:text-white transition-colors cursor-pointer"
                      title="Switch Price Currency"
                    >
                      <ArrowRightLeft size={12} />
                    </button>
                  </div>
                </div>

                {/* Reset & Zoom buttons */}
                <div className="flex items-center gap-1 bg-white/[0.04] p-1 rounded-xl border border-white/[0.06]">
                  <button
                    type="button"
                    onClick={handleResetZoom}
                    className="p-1.5 rounded-lg hover:bg-white/[0.08] text-white/70 hover:text-white transition-colors cursor-pointer"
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
                    className="p-1.5 rounded-lg hover:bg-white/[0.08] text-white/70 hover:text-white transition-colors cursor-pointer"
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
                    className="p-1.5 rounded-lg hover:bg-white/[0.08] text-white/70 hover:text-white transition-colors cursor-pointer"
                    title="Zoom out (Widen Range)"
                  >
                    <Minus size={14} />
                  </button>
                </div>
              </div>

              {/* ── Interactive Depth Chart (Histogram) ── */}
              <div className="relative w-full h-[220px] rounded-2xl bg-black/40 border border-white/[0.06] p-3 flex flex-col justify-between overflow-hidden">
                {/* Min tag (-18.83%) handle */}
                <div className="absolute top-2 left-4 z-20 flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-black/80 border border-white/20 text-[11px] font-mono text-white shadow-md">
                  <span className={`w-1.5 h-1.5 rounded-full ${accentDotClass}`} />
                  <span>{minPercentDiff < 0 ? `${minPercentDiff}%` : `-${Math.abs(minPercentDiff)}%`}</span>
                </div>

                {/* Max tag (+22.80%) handle */}
                <div className="absolute top-2 right-4 z-20 flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-black/80 border border-white/20 text-[11px] font-mono text-white shadow-md">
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
                        className={`w-full rounded-t-sm transition-all duration-200 ${
                          bar.inRange ? barGradientActive : 'bg-white/[0.06] group-hover:bg-white/[0.12]'
                        }`}
                        style={{ height: `${bar.heightPct}%` }}
                      />
                      {/* Tooltip on hover */}
                      <div className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity bg-black/90 text-white text-[10px] font-mono px-1.5 py-0.5 rounded border border-white/10 whitespace-nowrap z-30 shadow-lg">
                        {bar.priceFormatted} {tokenASymbol}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Bottom X-Axis price labels */}
                <div className="flex items-center justify-between text-[10px] text-white/40 font-mono pt-1 border-t border-white/[0.05]">
                  <span>{parsedMinPrice.toLocaleString('en-US', { maximumFractionDigits: pricePrecision })}</span>
                  <span>{((parsedMinPrice + liveCounterPrice) / 2).toLocaleString('en-US', { maximumFractionDigits: pricePrecision })}</span>
                  <span className={`${accentTextClass} font-bold`}>{liveCounterPrice.toLocaleString('en-US', { maximumFractionDigits: pricePrecision })}</span>
                  <span>{((liveCounterPrice + parsedMaxPrice) / 2).toLocaleString('en-US', { maximumFractionDigits: pricePrecision })}</span>
                  <span>{parsedMaxPrice.toLocaleString('en-US', { maximumFractionDigits: pricePrecision })}</span>
                </div>

                {/* Bottom Right Mode Toggle: Liquidity vs Price */}
                <div className="absolute bottom-2.5 right-3 flex items-center bg-black/60 p-0.5 rounded-lg border border-white/[0.08] text-[10px] z-20">
                  <button
                    type="button"
                    onClick={() => setChartViewMode('liquidity')}
                    className={`px-2 py-0.5 rounded-md font-semibold transition-all ${
                      chartViewMode === 'liquidity'
                        ? 'bg-white/15 text-white shadow-sm'
                        : 'text-white/50 hover:text-white'
                    }`}
                  >
                    Liquidity
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartViewMode('price')}
                    className={`px-2 py-0.5 rounded-md font-semibold transition-all ${
                      chartViewMode === 'price'
                        ? 'bg-white/15 text-white shadow-sm'
                        : 'text-white/50 hover:text-white'
                    }`}
                  >
                    Price
                  </button>
                </div>
              </div>

              {/* ── Bottom 3 Range Input & APR Cards ── */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* Min Price Card */}
                <div className="p-3.5 rounded-2xl bg-white/[0.03] border border-white/[0.06] hover:border-white/[0.12] transition-colors">
                  <div className="flex items-center justify-between text-xs text-[var(--fp-4)] font-medium mb-1">
                    <span>Min</span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => adjustMinPrice(-2)}
                        className="w-5 h-5 rounded flex items-center justify-center bg-white/[0.06] hover:bg-white/[0.1] text-white/70 transition-colors cursor-pointer"
                        title="Decrease Min Price"
                      >
                        <Minus size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustMinPrice(2)}
                        className="w-5 h-5 rounded flex items-center justify-center bg-white/[0.06] hover:bg-white/[0.1] text-white/70 transition-colors cursor-pointer"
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
                    className="w-full text-base sm:text-lg font-bold text-white bg-transparent outline-none font-mono"
                  />
                  <p className="text-[11px] text-[var(--fp-4)] mt-0.5">{tokenASymbol} per {counterSymbol}</p>
                </div>

                {/* Max Price Card */}
                <div className="p-3.5 rounded-2xl bg-white/[0.03] border border-white/[0.06] hover:border-white/[0.12] transition-colors">
                  <div className="flex items-center justify-between text-xs text-[var(--fp-4)] font-medium mb-1">
                    <span>Max</span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => adjustMaxPrice(-2)}
                        className="w-5 h-5 rounded flex items-center justify-center bg-white/[0.06] hover:bg-white/[0.1] text-white/70 transition-colors cursor-pointer"
                        title="Decrease Max Price"
                      >
                        <Minus size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustMaxPrice(2)}
                        className="w-5 h-5 rounded flex items-center justify-center bg-white/[0.06] hover:bg-white/[0.1] text-white/70 transition-colors cursor-pointer"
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
                    className="w-full text-base sm:text-lg font-bold text-white bg-transparent outline-none font-mono"
                  />
                  <p className="text-[11px] text-[var(--fp-4)] mt-0.5">{tokenASymbol} per {counterSymbol}</p>
                </div>

                {/* Estimated APR Card */}
                <div className={`p-3.5 rounded-2xl flex flex-col justify-between transition-all duration-200 ${
                  estimatedApr > 0
                    ? 'bg-emerald-500/[0.04] border border-emerald-500/20'
                    : 'bg-amber-500/[0.04] border border-amber-500/20'
                }`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[var(--fp-4)] font-medium">Estimated APR</span>
                    <span className={`w-2.5 h-2.5 rounded-full border animate-pulse ${
                      estimatedApr > 0
                        ? 'border-emerald-400 bg-emerald-400/20'
                        : 'border-amber-400 bg-amber-400/20'
                    }`} />
                  </div>
                  <div className={`text-xl sm:text-2xl font-bold tracking-tight my-0.5 ${
                    estimatedApr > 0 ? 'text-emerald-400' : 'text-amber-400'
                  }`}>
                    {estimatedApr > 0 ? `${estimatedApr.toFixed(2)}%` : '0.00%'}
                  </div>
                  <p className="text-[10px] text-[var(--fp-4)]">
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
                <h3 className="text-base sm:text-lg font-bold text-white">Add deposit amount</h3>
              </div>

              {/* ── Token B / Counter Deposit Input (WETH or cirBTC) ── */}
              <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/[0.08] hover:border-white/[0.15] transition-colors space-y-2">
                <div className="flex items-center justify-between text-xs text-[var(--fp-4)]">
                  <div className="flex items-center gap-1.5">
                    <Wallet size={12} />
                    <span className="font-mono">{userCounterBal.toFixed(counterPrecision)} {counterSymbol}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {[25, 50, 75, 100].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => handleCounterPercent(pct)}
                        className="px-2 py-0.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-white/80 text-[10px] font-semibold transition-colors cursor-pointer"
                      >
                        {pct === 100 ? 'Max' : `${pct}%`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 shrink-0">
                    <div className={`w-8 h-8 rounded-full bg-[#141727] border ${accentBorderColor} p-1 flex items-center justify-center shadow-sm`}>
                      <img src={counterIcon} alt={counterSymbol} className="w-full h-full object-contain" />
                    </div>
                    <span className="font-bold text-white text-base">{counterSymbol}</span>
                  </div>

                  <input
                    type="number"
                    placeholder="0"
                    value={counterAmount}
                    onChange={(e) => handleCounterChange(e.target.value)}
                    className="w-full text-right text-xl font-bold text-white bg-transparent outline-none font-mono"
                  />
                </div>

                <div className="text-right text-xs text-[var(--fp-4)]">
                  ${((parseFloat(counterAmount) || 0) * counterPriceUsd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>

              {/* ── Token A Deposit Input (cirBTC / EURC / USDC) ── */}
              <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/[0.08] hover:border-white/[0.15] transition-colors space-y-2">
                <div className="flex items-center justify-between text-xs text-[var(--fp-4)]">
                  <div className="flex items-center gap-1.5">
                    <Wallet size={12} />
                    <span className="font-mono">{userTokenABal.toFixed(tokenAPrecision)} {tokenASymbol}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {[25, 50, 75, 100].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => handleTokenAPercent(pct)}
                        className="px-2 py-0.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-white/80 text-[10px] font-semibold transition-colors cursor-pointer"
                      >
                        {pct === 100 ? 'Max' : `${pct}%`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 shrink-0">
                    <div className={`w-8 h-8 rounded-full bg-[#141727] border ${isTokenACirBtc ? 'border-amber-500/40' : isTokenAWeth ? 'border-indigo-500/40' : isTokenAEurc ? 'border-blue-400/30' : 'border-sky-500/30'} p-1 flex items-center justify-center shadow-sm`}>
                      <img src={tokenAIcon} alt={tokenASymbol} className="w-full h-full object-contain" />
                    </div>
                    <span className="font-bold text-white text-base">{tokenASymbol}</span>
                  </div>

                  <input
                    type="number"
                    placeholder="0"
                    value={tokenAAmount}
                    onChange={(e) => handleTokenAChange(e.target.value)}
                    className="w-full text-right text-xl font-bold text-white bg-transparent outline-none font-mono"
                  />
                </div>

                <div className="text-right text-xs text-[var(--fp-4)]">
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
                    <span className="tabular-nums">{ratioResult.percentA}% {counterSymbol}</span>
                  </div>
                  <div className={`flex items-center gap-1.5 ${isTokenACirBtc ? 'text-amber-400' : 'text-sky-400'}`}>
                    <span className="tabular-nums">{ratioResult.percentB}% {tokenASymbol}</span>
                    <img
                      src={tokenAIcon}
                      alt={tokenASymbol}
                      className="w-4 h-4 rounded-full object-contain shrink-0 shadow-sm"
                    />
                  </div>
                </div>

                {/* Split Dual-Tone Bar */}
                <div className="h-1.5 w-full rounded-full bg-white/[0.06] flex overflow-hidden">
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${ratioResult.percentA}%`,
                      background: ratioBarGradient,
                    }}
                  />
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${ratioResult.percentB}%`,
                      background: isTokenACirBtc
                        ? 'linear-gradient(90deg, #c2410c 0%, #f59e0b 100%)'
                        : 'linear-gradient(90deg, #0284c7 0%, #38bdf8 100%)',
                    }}
                  />
                </div>
              </div>

              {/* Total Deposit Display */}
              <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
                <span className="text-sm font-medium text-[var(--fp-3)]">Total deposit</span>
                <span className="text-base sm:text-lg font-bold text-white font-mono">
                  ${totalDepositUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>

              {errorMessage && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {/* Action Button */}
              <button
                type="button"
                onClick={handleDeposit}
                disabled={isButtonDisabled}
                className={`w-full py-4 px-6 rounded-full font-semibold text-sm sm:text-base tracking-wide transition-all duration-200 flex items-center justify-center gap-2 select-none ${
                  isButtonDisabled
                    ? 'bg-white/[0.04] text-slate-500 border border-white/[0.06] cursor-not-allowed opacity-80'
                    : 'text-white shadow-lg shadow-purple-500/25 hover:shadow-purple-500/35 hover:scale-[1.01] hover:brightness-110 active:scale-[0.98] cursor-pointer'
                }`}
                style={{
                  fontFamily: 'var(--font-app)',
                  ...(!isButtonDisabled
                    ? {
                        background: 'linear-gradient(135deg, #9896ff 0%, #7c3aed 100%)',
                        boxShadow: '0 6px 24px rgba(152, 150, 255, 0.3)',
                      }
                    : {}),
                }}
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
