// src/components/swap/MainnetSwapView.tsx
// Non-custodial Mainnet DEX Swap UI backed by /api/swap-quote (LI.FI aggregator).
// Reuses Arcis fintech primitives and adheres strictly to DESIGN.md obsidian/luxury tokens.

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowRightLeft,
  ChevronDown,
  Globe,
  RefreshCw,
  ShieldCheck,
  AlertCircle,
  X,
} from 'lucide-react'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import { useChainMismatchGuard } from '../../hooks/useChainMismatchGuard'
import { useClearOnWalletDisconnect } from '../../hooks/useClearOnWalletDisconnect'
import { useWalletTestnetBalances, type WalletChainBalance } from '../../hooks/useWalletTestnetBalances'
import { useBroadcast } from '../BroadcastNotification'
import { ChainIcon } from '../common/ChainIcon'
import {
  FintechCard,
  AssetInputPanel,
  DirectionSwitchButton,
  TokenSelectorModal,
  ChainSelectorModal,
  TransactionBreakdown,
  FintechActionButton,
  SwapSuccessReceipt,
  type TokenItem,
  type ChainItem,
  type BreakdownItem,
} from '../fintech'
import { MAINNET_NETWORKS, getExplorerTxUrl } from '../../config/networks/networkRegistry'
import { getChainIconId } from '../../config/swapConfig'
import { formatDynamicAmount } from '../../utils/formatNumber'
import { normalizeAppError, isUserCanceledError } from '../../utils/errorNormalizer'
import { addTransaction } from '../../utils/history'
import { floorToPlaces } from '../../utils/swapAmountUtils'
import UsdcIcon from '../../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../../assets/Token-Icon/EURC Token.svg'
import { WethIcon } from '../../config/tokenIcons'
import {
  MAINNET_SWAP_CHAIN_KEYS,
  getMainnetSwapTokensForChain,
  fetchMainnetSwapQuote,
  executeMainnetSwap,
  type MainnetSwapChainKey,
  type MainnetSwapQuote,
  type MainnetSwapToken,
} from '../../services/mainnetSwapService'

const TOKEN_ICONS: Record<string, string> = {
  USDC: UsdcIcon,
  EURC: EurcIcon,
  WETH: WethIcon,
  ETH: WethIcon,
}

const SLIPPAGE_PRESETS_BPS = [10, 50, 100] as const // 0.1%, 0.5%, 1.0%

function resolveMainnetSwapChain(candidate?: string): MainnetSwapChainKey {
  if (candidate && (MAINNET_SWAP_CHAIN_KEYS as readonly string[]).includes(candidate)) {
    return candidate as MainnetSwapChainKey
  }
  return 'Base'
}

function getTokenBalanceFromChain(chainBal: WalletChainBalance | undefined, token: MainnetSwapToken): string {
  if (!chainBal) return '0'
  if (token.isNative) return chainBal.nativeAmount || '0'
  const sym = token.symbol.toUpperCase()
  if (sym === 'USDC') return chainBal.usdc || '0'
  if (sym === 'EURC') return chainBal.eurc || '0'
  if (sym === 'WETH') return chainBal.weth || '0'
  return '0'
}

function getNativeGasReserve(symbol: string): number {
  const sym = symbol.toUpperCase()
  if (sym === 'ETH') return 0.0008
  return 0.05
}

export interface MainnetSwapViewProps {
  isOpen: boolean
  isInline?: boolean
  onClose: () => void
  connectedAddress: string
  provider: any
  authSource?: 'passkey' | 'ucw' | 'evm' | null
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
}

export const MainnetSwapView: React.FC<MainnetSwapViewProps> = ({
  isOpen,
  isInline = false,
  onClose,
  connectedAddress,
  provider,
  authSource,
  initialChainKey,
  initialChainNonce,
  initialSwapPrefill,
  onSuccess,
}) => {
  const queryClient = useQueryClient()
  const { addBroadcast, updateBroadcast } = useBroadcast()

  const [selectedChain, setSelectedChain] = useState<MainnetSwapChainKey>(() =>
    resolveMainnetSwapChain(initialSwapPrefill?.chainKey || initialChainKey)
  )
  const [tokenInSymbol, setTokenInSymbol] = useState<string>('USDC')
  const [tokenOutSymbol, setTokenOutSymbol] = useState<string>('ETH')
  const [amountIn, setAmountIn] = useState<string>('')
  const [slippageBps, setSlippageBps] = useState<number>(50) // 0.5%

  const [quote, setQuote] = useState<MainnetSwapQuote | null>(null)
  const [isQuoting, setIsQuoting] = useState(false)
  const [quoteError, setQuoteError] = useState<string | null>(null)
  const [quoteRefreshNonce, setQuoteRefreshNonce] = useState(0)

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
    explorerUrl: string
    toolName: string
    rate?: string
  } | null>(null)

  const [showChainModal, setShowChainModal] = useState(false)
  const [showTokenInModal, setShowTokenInModal] = useState(false)
  const [showTokenOutModal, setShowTokenOutModal] = useState(false)

  const quoteReqIdRef = useRef(0)

  useBodyScrollLock(!isInline && isOpen)

  useClearOnWalletDisconnect(() => {
    setAmountIn('')
    setQuote(null)
    setQuoteError(null)
    setTxError(null)
    setSuccessData(null)
  })

  // Sync external chain selection (e.g. Portfolio quick action)
  useEffect(() => {
    if (initialChainKey) {
      setSelectedChain(resolveMainnetSwapChain(initialChainKey))
    }
  }, [initialChainKey, initialChainNonce])

  const chainTokens = useMemo(() => getMainnetSwapTokensForChain(selectedChain), [selectedChain])

  // Ensure token pair stays valid when switching chains
  useEffect(() => {
    if (chainTokens.length < 2) return
    const symbols = chainTokens.map((t) => t.symbol)
    let nextIn = symbols.includes(tokenInSymbol) ? tokenInSymbol : symbols[0]
    let nextOut = symbols.includes(tokenOutSymbol) && tokenOutSymbol !== nextIn
      ? tokenOutSymbol
      : (symbols.find((s) => s !== nextIn) || symbols[1])
    if (nextIn !== tokenInSymbol) setTokenInSymbol(nextIn)
    if (nextOut !== tokenOutSymbol) setTokenOutSymbol(nextOut)
    setQuote(null)
    setQuoteError(null)
  }, [chainTokens, tokenInSymbol, tokenOutSymbol])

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
    () => chainTokens.find((t) => t.symbol === tokenOutSymbol && t.symbol !== fromToken?.symbol) || chainTokens[1],
    [chainTokens, tokenOutSymbol, fromToken]
  )

  const { walletBalances: mainnetBalances, refetch: refetchBalances } = useWalletTestnetBalances(
    connectedAddress,
    { networkMode: 'mainnet', enabled: Boolean(connectedAddress) }
  )

  const selectedChainBalance = mainnetBalances[selectedChain]
  const tokenInBalance = fromToken ? getTokenBalanceFromChain(selectedChainBalance, fromToken) : '0'
  const tokenOutBalance = toToken ? getTokenBalanceFromChain(selectedChainBalance, toToken) : '0'

  const tokenInBalanceNum = Number.parseFloat(tokenInBalance) || 0
  const amountInNum = Number.parseFloat(amountIn) || 0
  const maxSpendable = useMemo(() => {
    if (!fromToken) return 0
    if (!fromToken.isNative) return tokenInBalanceNum
    return Math.max(0, tokenInBalanceNum - getNativeGasReserve(fromToken.symbol))
  }, [fromToken, tokenInBalanceNum])

  const isInsufficient = Boolean(connectedAddress) && amountInNum > 0 && amountInNum > tokenInBalanceNum + 1e-12
  const isNonEvmWallet = Boolean(connectedAddress) && (authSource === 'passkey' || authSource === 'ucw' || !provider)

  // Debounced live quote fetch via /api/swap-quote
  useEffect(() => {
    const clean = amountIn.trim()
    const num = Number.parseFloat(clean)
    if (!fromToken || !toToken || fromToken.symbol === toToken.symbol || !clean || !Number.isFinite(num) || num <= 0) {
      setQuote(null)
      setQuoteError(null)
      setIsQuoting(false)
      return
    }

    const reqId = ++quoteReqIdRef.current
    setIsQuoting(true)
    setQuoteError(null)

    const timer = setTimeout(async () => {
      try {
        const res = await fetchMainnetSwapQuote({
          chainKey: selectedChain,
          fromToken,
          toToken,
          amount: clean,
          fromAddress: connectedAddress || undefined,
          slippageBps,
        })
        if (quoteReqIdRef.current !== reqId) return
        setQuote(res)
        setQuoteError(null)
      } catch (err: any) {
        if (quoteReqIdRef.current !== reqId) return
        setQuote(null)
        setQuoteError(err?.message || 'Unable to fetch swap quote for this pair.')
      } finally {
        if (quoteReqIdRef.current === reqId) {
          setIsQuoting(false)
        }
      }
    }, 420)

    return () => clearTimeout(timer)
  }, [selectedChain, fromToken, toToken, amountIn, slippageBps, connectedAddress, quoteRefreshNonce])

  const handleSwitchDirection = useCallback(() => {
    if (!fromToken || !toToken) return
    setTokenInSymbol(toToken.symbol)
    setTokenOutSymbol(fromToken.symbol)
    setQuote(null)
    setQuoteError(null)
    setTxError(null)
  }, [fromToken, toToken])

  const handleQuickPercentage = useCallback(
    (pct: number) => {
      if (!fromToken || maxSpendable <= 0) return
      const target = (maxSpendable * pct) / 100
      const places = fromToken.decimals >= 18 ? 6 : 2
      const floored = floorToPlaces(target, places)
      setAmountIn(formatDynamicAmount(floored, { maxDecimals: places, useGrouping: false }))
      setTxError(null)
    },
    [fromToken, maxSpendable]
  )

  const handleExecuteSwap = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!connectedAddress || isNonEvmWallet || isSwapping || isSwitchingMainnetChain) return

    if (isWrongMainnetChain) {
      setTxError(null)
      const res = await triggerMainnetSwitch()
      if (!res.success && !res.isCanceled) {
        setTxError(res.error || `Failed to switch to ${mainnetTargetChain?.name || selectedChain}.`)
      }
      return
    }

    if (!provider || !quote || isInsufficient) return

    setIsSwapping(true)
    setTxError(null)
    const broadcastId = addBroadcast({
      type: 'swap',
      title: `Swapping ${quote.fromAmount} ${quote.fromToken.symbol}`,
      status: 'pending',
      details: {
        amount: quote.fromAmount,
        tokenSymbol: quote.fromToken.symbol,
        sourceChain: MAINNET_NETWORKS[selectedChain]?.name || selectedChain,
        destChain: MAINNET_NETWORKS[selectedChain]?.name || selectedChain,
      },
    })

    try {
      // Refresh quote immediately before execution so calldata & slippage are fresh
      const freshQuote = await fetchMainnetSwapQuote({
        chainKey: selectedChain,
        fromToken: quote.fromToken,
        toToken: quote.toToken,
        amount: quote.fromAmount,
        fromAddress: connectedAddress,
        slippageBps,
      })

      const result = await executeMainnetSwap({
        provider,
        quote: freshQuote,
        walletAddress: connectedAddress,
      })

      const outDisplay = formatDynamicAmount(Number.parseFloat(result.amountOut) || 0, {
        maxDecimals: freshQuote.toToken.decimals >= 18 ? 6 : 4,
        useGrouping: false,
      })
      const rateNum =
        (Number.parseFloat(result.amountOut) || 0) / Math.max(Number.parseFloat(result.amountIn) || 1, 1e-12)
      const rateStr = `1 ${result.tokenIn} ≈ ${formatDynamicAmount(rateNum, { maxDecimals: 6 })} ${result.tokenOut}`

      updateBroadcast(broadcastId, {
        status: 'success',
        title: `Swapped ${result.amountIn} ${result.tokenIn} → ${outDisplay} ${result.tokenOut}`,
        details: {
          fromAmount: result.amountIn,
          fromSymbol: result.tokenIn,
          toAmount: outDisplay,
          toSymbol: result.tokenOut,
          fromChain: selectedChain,
          toChain: selectedChain,
          txHash: result.txHash,
          explorerUrl: result.explorerUrl,
        },
      })

      addTransaction({
        type: 'swap',
        amount: result.amountIn,
        tokenSymbol: result.tokenIn,
        amountIn: result.amountIn,
        tokenIn: result.tokenIn,
        tokenOut: result.tokenOut,
        amountOut: outDisplay,
        sourceChain: selectedChain,
        destChain: selectedChain,
        txHash: result.txHash,
        status: 'success',
        recipient: connectedAddress,
        userAddress: connectedAddress,
      })

      setSuccessData({
        amountIn: result.amountIn,
        amountOut: outDisplay,
        tokenIn: result.tokenIn,
        tokenOut: result.tokenOut,
        txHash: result.txHash,
        explorerUrl: result.explorerUrl,
        toolName: freshQuote.toolName,
        rate: rateStr,
      })

      onSuccess(result.amountIn, outDisplay, result.tokenIn, result.tokenOut, result.txHash)
      void refetchBalances()
      void queryClient.invalidateQueries({ queryKey: ['walletTestnetBalances', 'mainnet'] })
    } catch (err: any) {
      const normalized = normalizeAppError(err)
      const message = normalized.message || err?.message || 'Mainnet swap failed.'
      setTxError(message)
      const canceled = isUserCanceledError(err)
      updateBroadcast(broadcastId, {
        status: canceled ? 'canceled' : 'failed',
        title: canceled ? 'Swap cancelled in wallet' : 'Mainnet swap failed',
      })
    } finally {
      setIsSwapping(false)
    }
  }

  const availableChains: ChainItem[] = useMemo(
    () =>
      MAINNET_SWAP_CHAIN_KEYS.map((key) => {
        const net = MAINNET_NETWORKS[key]
        const bal = mainnetBalances[key]?.usdc
        return {
          chain: key,
          name: net?.name || key.replace(/_/g, ' '),
          shortName: net?.shortName,
          balance: connectedAddress && bal ? bal : undefined,
          balanceSymbol: 'USDC',
        }
      }),
    [mainnetBalances, connectedAddress]
  )

  const tokenList: TokenItem[] = useMemo(
    () =>
      chainTokens.map((t) => ({
        symbol: t.symbol,
        name: t.name,
        icon: TOKEN_ICONS[t.symbol],
        web3TokenSymbol: TOKEN_ICONS[t.symbol] ? undefined : t.symbol,
        balance: connectedAddress ? getTokenBalanceFromChain(selectedChainBalance, t) : undefined,
        address: t.isNative ? undefined : t.address,
      })),
    [chainTokens, selectedChainBalance, connectedAddress]
  )

  const formattedOutput = useMemo(() => {
    if (!quote) return ''
    const num = Number.parseFloat(quote.toAmountFormatted)
    if (!Number.isFinite(num)) return ''
    return formatDynamicAmount(num, {
      maxDecimals: quote.toToken.decimals >= 18 ? 6 : 4,
      useGrouping: false,
    })
  }, [quote])

  const breakdownItems: BreakdownItem[] = useMemo(() => {
    if (!quote) return []
    const inNum = Number.parseFloat(quote.fromAmount) || 0
    const outNum = Number.parseFloat(quote.toAmountFormatted) || 0
    const rate = inNum > 0 ? outNum / inNum : 0
    const minOutNum = Number.parseFloat(quote.toAmountMinFormatted) || 0
    return [
      {
        label: 'Route Provider',
        value: `${quote.toolName} (LI.FI)`,
        category: 'route',
      },
      {
        label: 'Exchange Rate',
        value: `1 ${quote.fromToken.symbol} ≈ ${formatDynamicAmount(rate, { maxDecimals: 6 })} ${quote.toToken.symbol}`,
        category: 'rate',
      },
      {
        label: `Minimum Received (${(slippageBps / 100).toFixed(1)}% slippage)`,
        value: `${formatDynamicAmount(minOutNum, { maxDecimals: quote.toToken.decimals >= 18 ? 6 : 4 })} ${quote.toToken.symbol}`,
        category: 'net',
      },
      {
        label: 'Estimated Network Gas',
        value: quote.gasCostUsd > 0 ? `~$${quote.gasCostUsd.toFixed(2)}` : 'Paid in wallet',
        category: 'gas',
      },
      {
        label: 'Custody Model',
        value: 'Non-custodial · Browser wallet',
        category: 'protocol',
      },
    ]
  }, [quote, slippageBps])

  const ctaState = useMemo(() => {
    if (!connectedAddress) {
      return { disabled: true, text: 'CONNECT WALLET', loading: false }
    }
    if (isNonEvmWallet) {
      return { disabled: true, text: 'CONNECT EVM WALLET TO SWAP', loading: false }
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
    if (isInsufficient) {
      return { disabled: true, text: `INSUFFICIENT ${fromToken?.symbol || ''} BALANCE`, loading: false }
    }
    if (isQuoting) {
      return { disabled: true, text: 'FETCHING MAINNET QUOTE...', loading: true }
    }
    if (quoteError || !quote) {
      return { disabled: true, text: 'QUOTE UNAVAILABLE', loading: false }
    }
    if (isSwapping) {
      return { disabled: true, text: 'CONFIRM IN WALLET...', loading: true }
    }
    return {
      disabled: false,
      text: `SWAP ${fromToken?.symbol} → ${toToken?.symbol}`,
      loading: false,
      icon: <ArrowRightLeft className="w-4 h-4" />,
    }
  }, [
    connectedAddress,
    isNonEvmWallet,
    amountIn,
    amountInNum,
    isInsufficient,
    fromToken,
    toToken,
    isQuoting,
    quoteError,
    quote,
    isSwapping,
    isSwitchingMainnetChain,
    isWrongMainnetChain,
    mainnetTargetChain,
    selectedChain,
  ])

  if (!isOpen && !isInline) return null

  const activeNetName = MAINNET_NETWORKS[selectedChain]?.name || selectedChain.replace(/_/g, ' ')

  const headerActions = (
    <>
      <button
        type="button"
        disabled={isSwapping || !!successData}
        onClick={() => setShowChainModal(true)}
        className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] hover:border-white/[0.16] text-xs font-medium text-slate-200 transition-all cursor-pointer select-none"
      >
        <div className="w-4 h-4 rounded-full overflow-hidden flex items-center justify-center shrink-0">
          <ChainIcon
            chainKeyOrIconId={selectedChain}
            name={activeNetName}
            size={16}
            className="rounded-full"
          />
        </div>
        <span className="truncate max-w-[110px]">{activeNetName}</span>
        <ChevronDown className="w-3 h-3 text-slate-400" />
      </button>

      {quote && !successData && (
        <button
          type="button"
          onClick={() => setQuoteRefreshNonce((n) => n + 1)}
          disabled={isQuoting || isSwapping}
          title="Refresh live quote"
          className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-white bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.06] transition-all cursor-pointer disabled:opacity-40"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isQuoting ? 'animate-spin' : ''}`} />
        </button>
      )}

      {!isInline && (
        <button
          type="button"
          onClick={onClose}
          className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-white bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.06] transition-all cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </>
  )

  const card = (
    <FintechCard
      title="MAINNET SWAP"
      icon={<ArrowRightLeft className="w-5 h-5" />}
      isInline={isInline}
      maxWidth={isInline ? 560 : 520}
      headerActions={headerActions}
    >
      {successData ? (
        <SwapSuccessReceipt
          amountIn={successData.amountIn}
          amountOut={successData.amountOut}
          tokenIn={successData.tokenIn}
          tokenOut={successData.tokenOut}
          tokenInIcon={TOKEN_ICONS[successData.tokenIn]}
          tokenOutIcon={TOKEN_ICONS[successData.tokenOut]}
          fromChain={selectedChain}
          toChain={selectedChain}
          txHash={successData.txHash}
          explorerUrl={successData.explorerUrl || getExplorerTxUrl(selectedChain, successData.txHash, 'mainnet')}
          isInline={isInline}
          recipient={connectedAddress}
          connectedAddress={connectedAddress}
          rate={successData.rate}
          slippage={`${(slippageBps / 100).toFixed(1)}%`}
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
          {/* Non-custodial Mainnet badge + Slippage selector */}
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.07]">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-300" style={{ fontFamily: 'var(--font-mono)' }}>
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--earned-green)' }} />
              <span>NON-CUSTODIAL · LIVE DEX ROUTER</span>
            </div>
            <div className="flex items-center gap-1">
              {SLIPPAGE_PRESETS_BPS.map((bps) => {
                const active = slippageBps === bps
                return (
                  <button
                    key={bps}
                    type="button"
                    disabled={isSwapping}
                    onClick={() => setSlippageBps(bps)}
                    className="px-2 py-0.5 rounded-md text-[10px] font-medium transition-all cursor-pointer"
                    style={{
                      fontFamily: 'var(--font-mono)',
                      background: active ? 'rgba(139, 92, 246, 0.22)' : 'rgba(255,255,255,0.04)',
                      border: active ? '1px solid rgba(167, 139, 250, 0.45)' : '1px solid rgba(255,255,255,0.06)',
                      color: active ? '#e9d5ff' : 'rgba(255,255,255,0.58)',
                    }}
                  >
                    {(bps / 100).toFixed(1)}%
                  </button>
                )
              })}
            </div>
          </div>

          {isNonEvmWallet && (
            <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
              <span>
                Mainnet DEX swaps sign aggregator calldata directly in an EVM browser wallet (MetaMask, Rabby, or Coinbase Wallet).
              </span>
            </div>
          )}

          {(txError || quoteError) && (
            <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span className="break-words">{txError || quoteError}</span>
            </div>
          )}

          <div className="relative flex flex-col gap-2.5">
            {fromToken && (
              <AssetInputPanel
                label="YOU PAY"
                amount={amountIn}
                onAmountChange={(val) => {
                  setAmountIn(val)
                  setTxError(null)
                }}
                tokenSymbol={fromToken.symbol}
                tokenIcon={TOKEN_ICONS[fromToken.symbol]}
                web3TokenSymbol={TOKEN_ICONS[fromToken.symbol] ? undefined : fromToken.symbol}
                onSelectToken={() => setShowTokenInModal(true)}
                balance={connectedAddress ? tokenInBalance : undefined}
                onMaxClick={() => handleQuickPercentage(100)}
                maxDecimals={fromToken.decimals >= 18 ? 18 : fromToken.decimals}
                quickPercentages={connectedAddress ? [25, 50, 75, 100] : undefined}
                onSelectPercentage={handleQuickPercentage}
                fiatEstimate={quote && quote.fromAmountUsd > 0 ? `~$${quote.fromAmountUsd.toFixed(2)}` : undefined}
                disabled={isSwapping}
                error={isInsufficient}
              />
            )}

            <DirectionSwitchButton
              onClick={handleSwitchDirection}
              disabled={isSwapping}
            />

            {toToken && (
              <AssetInputPanel
                label="YOU RECEIVE"
                amount={formattedOutput}
                readOnly
                placeholder={toToken.decimals >= 18 ? '0.0000' : '0.00'}
                tokenSymbol={toToken.symbol}
                tokenIcon={TOKEN_ICONS[toToken.symbol]}
                web3TokenSymbol={TOKEN_ICONS[toToken.symbol] ? undefined : toToken.symbol}
                onSelectToken={() => setShowTokenOutModal(true)}
                balance={connectedAddress ? tokenOutBalance : undefined}
                isLoading={isQuoting}
                fiatEstimate={quote && quote.toAmountUsd > 0 ? `~$${quote.toAmountUsd.toFixed(2)}` : undefined}
                disabled={isSwapping}
              />
            )}
          </div>

          {breakdownItems.length > 0 && (
            <TransactionBreakdown
              summaryTitle={`Best Route · ${quote?.toolName || 'DEX Aggregator'}`}
              items={breakdownItems}
              defaultOpen
              context="swap"
              showItemIcons={false}
            />
          )}

          <div className="pt-1">
            <FintechActionButton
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
        isOpen={showTokenInModal}
        onClose={() => setShowTokenInModal(false)}
        tokens={tokenList}
        selectedToken={tokenInSymbol}
        onSelectToken={(sym) => {
          setTokenInSymbol(sym)
          if (sym === tokenOutSymbol) {
            const other = chainTokens.find((t) => t.symbol !== sym)
            if (other) setTokenOutSymbol(other.symbol)
          }
        }}
        title="Pay with"
      />

      <TokenSelectorModal
        isOpen={showTokenOutModal}
        onClose={() => setShowTokenOutModal(false)}
        tokens={tokenList}
        selectedToken={tokenOutSymbol}
        onSelectToken={(sym) => {
          setTokenOutSymbol(sym)
          if (sym === tokenInSymbol) {
            const other = chainTokens.find((t) => t.symbol !== sym)
            if (other) setTokenInSymbol(other.symbol)
          }
        }}
        title="Receive"
      />

      <ChainSelectorModal
        isOpen={showChainModal}
        onClose={() => setShowChainModal(false)}
        chains={availableChains}
        selectedChain={selectedChain}
        onSelectChain={(chainKey) => setSelectedChain(resolveMainnetSwapChain(chainKey))}
        getChainIconId={getChainIconId}
        title="Select Mainnet Network"
      />
    </FintechCard>
  )

  if (isInline) {
    return (
      <div className="flex items-start justify-center w-full max-w-4xl mx-auto px-2 sm:px-4">
        {card}
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md overflow-y-auto overscroll-contain touch-none">
      <div className="flex items-center justify-center w-full max-w-2xl mx-auto my-auto py-4">
        {card}
      </div>
    </div>
  )
}

export default MainnetSwapView
