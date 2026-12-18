// src/components/pools/mainnet/BorrowActionModal.tsx
// Non-custodial Borrow / Repay / Add Collateral / Close Loan modal for Arc Mainnet Morpho markets.

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import UsdcIcon from '../../../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../../../assets/Token-Icon/EURC Token.svg'
import CirBtcIcon from '../../../assets/Token-Icon/cirBTC Token.svg'
import {
  classifyHealthFactor,
  executeAddCollateral,
  executeBorrow,
  executeCloseLoan,
  executeRepay,
  previewRequiredCollateral,
  type BorrowCollateralPreview,
  type BorrowLoan,
  type BorrowMarket,
  type BorrowWriteResult,
} from '../../../services/borrowService'
import { useBodyScrollLock } from '../../../hooks/useBodyScrollLock'
import { addTransaction } from '../../../utils/history'
import { formatBroadcastErrorMessage, normalizeAppError } from '../../../utils/errorNormalizer'
import { FintechActionButton } from '../../fintech/FintechActionButton'
import { UnifiedSuccessReceipt } from '../../fintech/UnifiedSuccessReceipt'
import { useBroadcast } from '../../BroadcastNotification'

export type BorrowModalTarget =
  | { kind: 'market'; market: BorrowMarket }
  | { kind: 'loan'; loan: BorrowLoan; market?: BorrowMarket }

export interface BorrowActionModalProps {
  target: BorrowModalTarget | null
  walletAddress: string
  walletConnected: boolean
  provider?: unknown
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  onClose: () => void
  onSuccess: () => void
}

function getAssetIcon(symbol: string): string {
  const upper = symbol.toUpperCase()
  if (upper === 'EURC') return EurcIcon
  if (upper === 'CIRBTC' || upper === 'BTC') return CirBtcIcon
  return UsdcIcon
}

function formatHealthFactor(hf: number | null): string {
  if (hf === null || !Number.isFinite(hf)) return '—'
  if (hf > 99) return '>99'
  return hf.toFixed(2)
}

const HEALTH_PRESETS = [
  { label: 'Conservative (2.0x)', hf: 2.0 },
  { label: 'Balanced (1.5x)', hf: 1.5 },
  { label: 'Aggressive (1.25x)', hf: 1.25 },
] as const

export function buildBorrowBroadcastDetails(params: {
  collateralSymbol: string
  loanSymbol: string
  tokenSymbol: string
  amount: string
  protocol?: string
  txHash?: string
  explorerUrl?: string
}) {
  const protocolLabel = (params.protocol || 'Morpho').toUpperCase() === 'MORPHO' ? 'Morpho' : params.protocol
  return {
    amount: params.amount,
    tokenSymbol: params.tokenSymbol,
    tokenIcon: getAssetIcon(params.tokenSymbol),
    network: 'Arc',
    networkMode: 'mainnet' as const,
    poolName: `${params.collateralSymbol} / ${params.loanSymbol} (${protocolLabel})`,
    ...(params.txHash ? { txHash: params.txHash } : {}),
    ...(params.explorerUrl ? { explorerUrl: params.explorerUrl } : {}),
  }
}

export default function BorrowActionModal({
  target,
  walletAddress,
  walletConnected,
  provider,
  authSource,
  onClose,
  onSuccess,
}: BorrowActionModalProps) {
  const isOpen = Boolean(target)
  useBodyScrollLock(isOpen)

  const { addBroadcast, updateBroadcast } = useBroadcast()
  const [loanAction, setLoanAction] = useState<'repay' | 'collateral' | 'close'>('repay')
  const [amount, setAmount] = useState('')
  const [targetHf, setTargetHf] = useState<number>(1.5)
  const [preview, setPreview] = useState<BorrowCollateralPreview | null>(null)
  const [isLoadingPreview, setIsLoadingPreview] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<{ label: string; symbol: string; result: BorrowWriteResult } | null>(null)

  const targetKey = target ? (target.kind === 'market' ? target.market.marketId : target.loan.loanId) : ''

  useEffect(() => {
    setLoanAction('repay')
    setAmount('')
    setTargetHf(1.5)
    setPreview(null)
    setError(null)
    setReceipt(null)
  }, [targetKey])

  // Debounced collateral & liquidation preview when opening a new loan
  useEffect(() => {
    if (!target || target.kind !== 'market') return
    const num = Number.parseFloat(amount)
    if (!Number.isFinite(num) || num <= 0) {
      setPreview(null)
      return
    }

    let cancelled = false
    const timer = window.setTimeout(async () => {
      setIsLoadingPreview(true)
      try {
        const quote = await previewRequiredCollateral({
          marketId: target.market.marketId,
          borrowAmount: amount.trim(),
          targetHealthFactor: targetHf,
          chain: 'Arc',
        })
        if (!cancelled) setPreview(quote)
      } finally {
        if (!cancelled) setIsLoadingPreview(false)
      }
    }, 350)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [target, amount, targetHf])

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, isSubmitting, onClose])

  if (!target) return null

  const isEvmSignerReady = Boolean(walletConnected && provider && authSource !== 'passkey' && authSource !== 'ucw')
  const isMarketMode = target.kind === 'market'
  const activeMarket = target.kind === 'market' ? target.market : target.market
  const activeLoan = target.kind === 'loan' ? target.loan : null

  const collateralSymbol = isMarketMode
    ? target.market.collateralAsset.symbol
    : activeLoan!.collateralSymbol
  const loanSymbol = isMarketMode ? target.market.loanAsset.symbol : activeLoan!.borrowedSymbol
  const activeTokenSymbol =
    isMarketMode
      ? loanSymbol
      : loanAction === 'collateral'
        ? collateralSymbol
        : loanSymbol

  const numericAmount = Number.parseFloat(amount) || 0
  const needsAmount = isMarketMode || loanAction !== 'close'
  const exceedsLiquidity = isMarketMode && numericAmount > target.market.liquidityAmount

  const hfTier = classifyHealthFactor(activeLoan?.healthFactor ?? (isMarketMode ? targetHf : null))
  const hfColor =
    hfTier === 'safe'
      ? 'var(--earned-green)'
      : hfTier === 'caution'
        ? 'var(--secondary-colors--blockstream-gold)'
        : hfTier === 'danger'
          ? '#f87171'
          : 'var(--fp-3)'

  const handleAmountChange = (raw: string) => {
    const cleaned = raw.replace(',', '.')
    if (cleaned === '' || /^\d*(\.\d{0,8})?$/.test(cleaned)) {
      setAmount(cleaned)
      setError(null)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmitting) return
    setError(null)

    if (!isEvmSignerReady) {
      setError('Connect an EVM browser wallet (MetaMask, Rabby, or Coinbase) to sign Arc Mainnet Borrow transactions.')
      return
    }
    if (needsAmount && numericAmount <= 0) {
      setError('Enter an amount greater than 0.')
      return
    }
    if (exceedsLiquidity) {
      setError(`Requested amount exceeds available market liquidity (${target.market.liquidityFormatted} ${loanSymbol}).`)
      return
    }

    const actionTitle = isMarketMode
      ? `Borrowing ${amount} ${loanSymbol}`
      : loanAction === 'repay'
        ? `Repaying ${amount} ${loanSymbol}`
        : loanAction === 'collateral'
          ? `Adding ${amount} ${collateralSymbol} collateral`
          : `Closing ${collateralSymbol}/${loanSymbol} loan`

    const pendingAmount = needsAmount ? amount.trim() : activeLoan?.borrowedAmount || '0'
    const marketProtocol = activeMarket?.protocol

    const broadcastId = addBroadcast({
      type: 'pool',
      title: `${actionTitle}...`,
      status: 'pending',
      badgeText: 'Pending',
      details: buildBorrowBroadcastDetails({
        collateralSymbol,
        loanSymbol,
        tokenSymbol: activeTokenSymbol,
        amount: pendingAmount,
        protocol: marketProtocol,
      }),
    })

    setIsSubmitting(true)
    try {
      let result: BorrowWriteResult
      if (isMarketMode) {
        result = await executeBorrow({
          provider,
          marketId: target.market.marketId,
          borrowAmount: amount.trim(),
          chain: 'Arc',
        })
      } else if (loanAction === 'repay') {
        result = await executeRepay({
          provider,
          loanId: activeLoan!.loanId,
          repayAmount: amount.trim(),
          chain: 'Arc',
        })
      } else if (loanAction === 'collateral') {
        result = await executeAddCollateral({
          provider,
          loanId: activeLoan!.loanId,
          collateralAmount: amount.trim(),
          chain: 'Arc',
        })
      } else {
        result = await executeCloseLoan({
          provider,
          loanId: activeLoan!.loanId,
          chain: 'Arc',
        })
      }

      updateBroadcast(broadcastId, {
        type: 'pool',
        title: `${actionTitle} confirmed`,
        status: 'success',
        badgeText: 'Confirmed',
        details: buildBorrowBroadcastDetails({
          collateralSymbol,
          loanSymbol,
          tokenSymbol: activeTokenSymbol,
          amount: result.amount,
          protocol: marketProtocol,
          txHash: result.txHash,
          explorerUrl: result.explorerUrl,
        }),
      })

      addTransaction({
        type: isMarketMode || loanAction === 'collateral' ? 'deposit' : 'remove_liquidity',
        txHash: result.txHash,
        amount: result.amount,
        tokenSymbol: activeTokenSymbol,
        sourceChain: 'Arc',
        poolName: `${collateralSymbol} / ${loanSymbol} Borrow (Morpho)`,
        userAddress: walletAddress,
        status: 'success',
      })

      setReceipt({
        label: actionTitle,
        symbol: activeTokenSymbol,
        result,
      })
      setAmount('')
      onSuccess()
    } catch (err: any) {
      const normalized = normalizeAppError(err)
      setError(normalized.message)
      const failedTitle = isMarketMode
        ? 'Borrow Failed'
        : loanAction === 'repay'
          ? 'Repay Failed'
          : loanAction === 'collateral'
            ? 'Add Collateral Failed'
            : 'Close Loan Failed'
      updateBroadcast(broadcastId, {
        type: 'pool',
        title: normalized.isCanceled ? 'Transaction Canceled' : failedTitle,
        status: normalized.isCanceled ? 'canceled' : 'failed',
        badgeText: normalized.isCanceled ? 'Canceled' : 'Failed',
        message: formatBroadcastErrorMessage(normalized),
        details: buildBorrowBroadcastDetails({
          collateralSymbol,
          loanSymbol,
          tokenSymbol: activeTokenSymbol,
          amount: pendingAmount,
          protocol: marketProtocol,
        }),
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[50050] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${collateralSymbol} / ${loanSymbol} Borrow actions`}
    >
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-md"
        onClick={() => {
          if (!isSubmitting) onClose()
        }}
        aria-hidden="true"
      />

      <div
        className="relative w-full max-w-[500px] rounded-[24px] p-6 z-10 overflow-hidden"
        style={{
          background: 'linear-gradient(180deg, rgba(22, 25, 42, 0.96) 0%, rgba(11, 13, 24, 0.98) 100%)',
          border: '1px solid rgba(255, 255, 255, 0.1)',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.8), 0 0 36px rgba(152, 150, 255, 0.12)',
        }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 mb-5">
          <div className="flex items-center gap-3 min-w-0">
            <img src={getAssetIcon(loanSymbol)} alt={loanSymbol} className="w-10 h-10 rounded-full shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-lg font-semibold text-white truncate" style={{ fontFamily: 'var(--font-display)' }}>
                  {collateralSymbol} → {loanSymbol}
                </h3>
                <span
                  className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase"
                  style={{
                    fontFamily: 'var(--fonts--space-mono)',
                    color: 'var(--purple-1)',
                    background: 'rgba(152, 150, 255, 0.14)',
                    border: '1px solid rgba(152, 150, 255, 0.3)',
                  }}
                >
                  MORPHO
                </span>
              </div>
              <p className="text-xs mt-0.5" style={{ color: 'var(--fp-3)' }}>
                {isMarketMode
                  ? `Borrow ${loanSymbol} using ${collateralSymbol} collateral on Arc Mainnet`
                  : `Manage active loan · ${activeLoan!.loanId.slice(0, 8)}…`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close modal"
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {receipt ? (
          <UnifiedSuccessReceipt
            type="deposit"
            subtitle={`${receipt.label} on Arc Mainnet Morpho`}
            method="Circle App Kit Borrow (Morpho)"
            amount={receipt.result.amount}
            tokenSymbol={receipt.symbol}
            tokenIcon={getAssetIcon(receipt.symbol)}
            network="Arc"
            networkIconId="arc"
            txHash={receipt.result.txHash || undefined}
            explorerUrl={receipt.result.explorerUrl || undefined}
            isInline
            onActionAgain={() => setReceipt(null)}
            onClose={onClose}
          />
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Key Market / Loan Metrics */}
            <div
              className="grid grid-cols-3 gap-2 p-3 rounded-2xl"
              style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.06)' }}
            >
              <div>
                <div className="text-[10px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                  Borrow APY
                </div>
                <div className="text-base font-semibold tabular-nums text-white mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                  {activeMarket
                    ? `${(activeMarket.borrowApy * 100).toFixed(2)}%`
                    : activeLoan?.borrowApy !== null && activeLoan?.borrowApy !== undefined
                      ? `${(activeLoan.borrowApy * 100).toFixed(2)}%`
                      : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                  {isMarketMode ? 'Max LLTV' : 'Current LTV'}
                </div>
                <div className="text-base font-semibold tabular-nums text-white mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                  {isMarketMode
                    ? `${Math.round(target.market.lltv * 100)}%`
                    : activeLoan?.ltv !== null && activeLoan?.ltv !== undefined
                      ? `${(activeLoan.ltv * 100).toFixed(1)}%`
                      : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                  Health Factor
                </div>
                <div className="text-base font-semibold tabular-nums mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: hfColor }}>
                  {isMarketMode
                    ? `${formatHealthFactor(preview?.resultingHealthFactor ?? targetHf)}x`
                    : `${formatHealthFactor(activeLoan?.healthFactor ?? null)}x`}
                </div>
              </div>
            </div>

            {/* Active Loan Mode Switcher */}
            {!isMarketMode && (
              <div
                className="grid grid-cols-3 p-1 rounded-full"
                style={{ background: 'rgba(255, 255, 255, 0.04)', border: '1px solid rgba(255, 255, 255, 0.07)' }}
              >
                {(
                  [
                    { id: 'repay', label: 'Repay' },
                    { id: 'collateral', label: 'Add Collateral' },
                    { id: 'close', label: 'Close Loan' },
                  ] as const
                ).map((tab) => {
                  const active = loanAction === tab.id
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setLoanAction(tab.id)
                        setAmount('')
                        setError(null)
                      }}
                      className="py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer"
                      style={{
                        color: active ? '#ffffff' : 'var(--fp-3)',
                        background: active
                          ? 'linear-gradient(135deg, rgba(152, 150, 255, 0.25) 0%, rgba(99, 102, 241, 0.3) 100%)'
                          : 'transparent',
                        border: active ? '1px solid rgba(152, 150, 255, 0.35)' : '1px solid transparent',
                      }}
                    >
                      {tab.label}
                    </button>
                  )
                })}
              </div>
            )}

            {/* Amount Input (Borrow / Repay / Add Collateral) */}
            {needsAmount ? (
              <div
                className="rounded-2xl p-4 space-y-3"
                style={{ background: 'rgba(11, 13, 24, 0.78)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
              >
                <div className="flex items-center justify-between text-xs" style={{ color: 'var(--fp-3)' }}>
                  <span>
                    {isMarketMode
                      ? `Borrow Amount (${loanSymbol})`
                      : loanAction === 'repay'
                        ? `Repay Debt (${loanSymbol})`
                        : `Collateral to Supply (${collateralSymbol})`}
                  </span>
                  {isMarketMode ? (
                    <span className="text-[11px] tabular-nums" style={{ color: 'var(--fp-4)' }}>
                      Liq: {target.market.liquidityAmount.toLocaleString('en-US', { maximumFractionDigits: 2 })} {loanSymbol}
                    </span>
                  ) : loanAction === 'repay' && activeLoan ? (
                    <button
                      type="button"
                      onClick={() => setAmount(activeLoan.borrowedAmount)}
                      className="text-[11px] font-medium cursor-pointer"
                      style={{ color: 'var(--purple-1)' }}
                    >
                      Debt: {activeLoan.borrowedNumber.toFixed(4)} {loanSymbol} (MAX)
                    </button>
                  ) : null}
                </div>

                <div className="flex items-center gap-3">
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="0.00"
                    value={amount}
                    onChange={(e) => handleAmountChange(e.target.value)}
                    disabled={isSubmitting}
                    className="w-full bg-transparent text-2xl font-medium text-white focus:outline-none tabular-nums"
                    style={{ fontFamily: 'var(--fonts--space-grotesk)' }}
                  />
                  <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.06] border border-white/[0.08] shrink-0">
                    <img src={getAssetIcon(activeTokenSymbol)} alt={activeTokenSymbol} className="w-4 h-4 rounded-full" />
                    <span className="text-xs font-semibold text-white">{activeTokenSymbol}</span>
                  </div>
                </div>

                {/* Target Health Factor Presets for New Loans */}
                {isMarketMode && (
                  <div className="pt-2 border-t border-white/[0.06] space-y-2">
                    <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--fp-4)' }}>
                      <span>Target Health Factor</span>
                      <span>Liquidation occurs below 1.00x</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {HEALTH_PRESETS.map((preset) => {
                        const active = targetHf === preset.hf
                        return (
                          <button
                            key={preset.hf}
                            type="button"
                            onClick={() => setTargetHf(preset.hf)}
                            className="px-2 py-1.5 rounded-xl text-[11px] font-medium transition-all cursor-pointer"
                            style={{
                              color: active ? '#ffffff' : 'var(--fp-3)',
                              background: active ? 'rgba(152, 150, 255, 0.2)' : 'rgba(255, 255, 255, 0.03)',
                              border: active ? '1px solid rgba(152, 150, 255, 0.4)' : '1px solid rgba(255, 255, 255, 0.06)',
                            }}
                          >
                            {preset.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* Atomic Close Loan Summary */
              <div
                className="rounded-2xl p-4 space-y-2 text-xs"
                style={{ background: 'rgba(11, 13, 24, 0.78)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
              >
                <div className="flex items-center justify-between">
                  <span style={{ color: 'var(--fp-3)' }}>Full Debt to Repay</span>
                  <span className="font-mono font-semibold text-white">
                    {activeLoan?.borrowedAmount} {loanSymbol}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span style={{ color: 'var(--fp-3)' }}>Collateral Returned</span>
                  <span className="font-mono font-semibold" style={{ color: 'var(--earned-green)' }}>
                    {activeLoan?.collateralAmount} {collateralSymbol}
                  </span>
                </div>
                <p className="text-[11px] pt-2 border-t border-white/[0.06]" style={{ color: 'var(--fp-4)' }}>
                  Repays 100% of principal + accrued interest and unlocks your full {collateralSymbol} collateral atomically in one transaction.
                </p>
              </div>
            )}

            {/* Required Collateral Preview Box */}
            {isMarketMode && numericAmount > 0 && (
              <div
                className="rounded-xl p-3 text-xs space-y-1.5"
                style={{ background: 'rgba(255, 255, 255, 0.025)', border: '1px solid rgba(255, 255, 255, 0.06)' }}
              >
                <div className="flex items-center justify-between">
                  <span style={{ color: 'var(--fp-3)' }}>Estimated Required Collateral</span>
                  <span className="font-mono font-semibold text-white">
                    {isLoadingPreview
                      ? 'Calculating…'
                      : preview
                        ? `${preview.requiredCollateralAmount} ${preview.requiredCollateralSymbol || collateralSymbol}`
                        : 'Sized by Borrow Service at execution'}
                  </span>
                </div>
                {preview?.liquidationPrice && (
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--fp-3)' }}>Est. Liquidation Price</span>
                    <span className="font-mono text-white">{preview.liquidationPrice} {loanSymbol}</span>
                  </div>
                )}
              </div>
            )}

            {/* Aggressive Health Factor Warning */}
            {((isMarketMode && targetHf < 1.35) || (!isMarketMode && activeLoan?.healthFactor !== null && (activeLoan?.healthFactor ?? 99) < 1.35)) && (
              <div
                className="flex items-start gap-2.5 p-3 rounded-xl text-xs"
                style={{
                  background: 'rgba(233, 161, 63, 0.1)',
                  border: '1px solid rgba(233, 161, 63, 0.35)',
                  color: 'var(--secondary-colors--blockstream-gold)',
                }}
              >
                <ShieldAlert size={15} className="shrink-0 mt-0.5" />
                <span>
                  Low health factor carries elevated liquidation risk if {collateralSymbol} price drops relative to {loanSymbol}.
                </span>
              </div>
            )}

            <div
              className="flex items-center justify-between px-3 py-2 rounded-xl text-[11px]"
              style={{ background: 'rgba(255, 255, 255, 0.025)', border: '1px solid rgba(255, 255, 255, 0.05)', color: 'var(--fp-3)' }}
            >
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck size={13} style={{ color: 'var(--earned-green)' }} />
                <span>Non-custodial Morpho Blue · Arc Mainnet</span>
              </span>
              <span style={{ fontFamily: 'var(--fonts--space-mono)' }}>Chain 5042</span>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 p-3 rounded-xl text-xs"
                style={{
                  background: 'rgba(239, 68, 68, 0.1)',
                  border: '1px solid rgba(239, 68, 68, 0.3)',
                  color: '#f87171',
                }}
              >
                <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <FintechActionButton
              type="submit"
              disabled={!isEvmSignerReady || isSubmitting || (needsAmount && numericAmount <= 0) || exceedsLiquidity}
              loading={isSubmitting}
              loadingText="Signing Transaction…"
            >
              {!walletConnected
                ? 'Connect EVM Wallet'
                : !isEvmSignerReady
                  ? 'EVM Browser Wallet Required'
                  : exceedsLiquidity
                    ? 'Exceeds Market Liquidity'
                    : isMarketMode
                      ? `Borrow ${numericAmount > 0 ? `${amount} ` : ''}${loanSymbol}`
                      : loanAction === 'repay'
                        ? `Repay ${numericAmount > 0 ? `${amount} ` : ''}${loanSymbol}`
                        : loanAction === 'collateral'
                          ? `Add ${numericAmount > 0 ? `${amount} ` : ''}${collateralSymbol}`
                          : 'Repay & Close Loan'}
            </FintechActionButton>
          </form>
        )}
      </div>
    </div>,
    document.body
  )
}
