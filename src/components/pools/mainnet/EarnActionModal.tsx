// src/components/pools/mainnet/EarnActionModal.tsx
// Non-custodial Deposit / Withdraw / Claim Rewards modal for Circle App Kit Earn vaults on Arc Mainnet.

import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, ExternalLink, Gift, Lock, ShieldCheck, X } from 'lucide-react'
import UsdcIcon from '../../../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../../../assets/Token-Icon/EURC Token.svg'
import {
  executeEarnClaimRewards,
  executeEarnDeposit,
  executeEarnWithdraw,
  fetchDetailedEarnPosition,
  type EarnActionResult,
  type EarnVault,
  type EarnVaultPosition,
} from '../../../services/earnService'
import { useWalletTestnetBalances } from '../../../hooks/useWalletTestnetBalances'
import { useBodyScrollLock } from '../../../hooks/useBodyScrollLock'
import { getExplorerAddressUrl } from '../../../config/networks/networkRegistry'
import { addTransaction } from '../../../utils/history'
import { formatBroadcastErrorMessage, normalizeAppError } from '../../../utils/errorNormalizer'
import { FintechActionButton } from '../../fintech/FintechActionButton'
import { UnifiedSuccessReceipt } from '../../fintech/UnifiedSuccessReceipt'
import { useBroadcast } from '../../BroadcastNotification'

const ARC_GAS_RESERVE_USDC = 0.05

export interface EarnActionModalProps {
  vault: EarnVault | null
  position?: EarnVaultPosition
  walletAddress: string
  walletConnected: boolean
  provider?: unknown
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  onClose: () => void
  onSuccess: () => void
}

function formatCompactUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0.00'
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`
  return `$${value.toFixed(2)}`
}

export function buildEarnBroadcastDetails(
  vault: Pick<EarnVault, 'name' | 'protocol' | 'asset' | 'currentApy'>,
  action: 'deposit' | 'withdraw',
  amount: string,
  extra?: { txHash?: string; explorerUrl?: string }
) {
  return {
    amount,
    tokenSymbol: vault.asset,
    tokenIcon: vault.asset === 'EURC' ? EurcIcon : UsdcIcon,
    network: 'Arc',
    networkMode: 'mainnet' as const,
    poolName: `${vault.name} (${vault.protocol})`,
    poolAction: action,
    ...(vault.currentApy > 0 ? { poolApy: (vault.currentApy * 100).toFixed(2) } : {}),
    ...extra,
  }
}

export default function EarnActionModal({
  vault,
  position,
  walletAddress,
  walletConnected,
  provider,
  authSource,
  onClose,
  onSuccess,
}: EarnActionModalProps) {
  const isOpen = Boolean(vault)
  useBodyScrollLock(isOpen)

  const { addBroadcast, updateBroadcast } = useBroadcast()
  const [action, setAction] = useState<'deposit' | 'withdraw'>('deposit')
  const [amount, setAmount] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isClaiming, setIsClaiming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<{ kind: 'deposit' | 'withdraw'; result: EarnActionResult } | null>(null)
  const [detailedPos, setDetailedPos] = useState<EarnVaultPosition | null>(null)

  const { walletBalances, refetch: refetchWalletBalances } = useWalletTestnetBalances(walletAddress, {
    tokens: ['USDC', 'EURC'],
    enabled: isOpen && Boolean(walletAddress),
    networkMode: 'mainnet',
  })

  useEffect(() => {
    setAction('deposit')
    setAmount('')
    setError(null)
    setReceipt(null)
    setDetailedPos(null)
  }, [vault?.vaultAddress])

  useEffect(() => {
    if (!vault || !provider || !walletConnected) return
    let active = true
    void fetchDetailedEarnPosition(provider, vault.vaultAddress, 'Arc').then((pos) => {
      if (active && pos) setDetailedPos(pos)
    })
    return () => {
      active = false
    }
  }, [vault, provider, walletConnected])

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, isSubmitting, onClose])

  const effectivePos = detailedPos ?? position
  const depositedBalance = effectivePos?.assetsNumber ?? 0
  const accruedRewards = detailedPos?.accruedRewards ?? position?.accruedRewards ?? []

  const arcBalances = walletBalances.Arc
  const walletAssetBalance = useMemo(() => {
    if (!vault || !arcBalances) return 0
    const raw = vault.asset === 'EURC' ? arcBalances.eurc : arcBalances.usdc
    const parsed = Number.parseFloat(raw || '0')
    return Number.isFinite(parsed) ? parsed : 0
  }, [vault, arcBalances])

  if (!vault) return null

  const isVeda = vault.protocol === 'VEDA'
  const isEvmSignerReady = Boolean(walletConnected && provider && authSource !== 'passkey' && authSource !== 'ucw')
  const assetIcon = vault.asset === 'EURC' ? EurcIcon : UsdcIcon
  const maxAvailable =
    action === 'deposit'
      ? vault.asset === 'USDC'
        ? Math.max(0, walletAssetBalance - ARC_GAS_RESERVE_USDC)
        : walletAssetBalance
      : depositedBalance

  const numericAmount = Number.parseFloat(amount) || 0
  const isExceeding = numericAmount > maxAvailable + 1e-6

  const handleAmountChange = (raw: string) => {
    const cleaned = raw.replace(',', '.')
    if (cleaned === '' || /^\d*(\.\d{0,6})?$/.test(cleaned)) {
      setAmount(cleaned)
      setError(null)
    }
  }

  const handleSetMax = () => {
    const floored = Math.floor(maxAvailable * 1_000_000) / 1_000_000
    setAmount(floored > 0 ? floored.toString() : '')
    setError(null)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmitting) return
    setError(null)

    if (!isEvmSignerReady) {
      setError('Connect an EVM browser wallet (MetaMask, Rabby, or Coinbase) to execute Arc Mainnet Earn transactions.')
      return
    }
    if (numericAmount <= 0) {
      setError('Enter an amount greater than 0.')
      return
    }
    if (isExceeding) {
      setError(
        action === 'deposit'
          ? `Insufficient ${vault.asset} balance on Arc Mainnet.`
          : `Requested amount exceeds your deposited vault balance (${depositedBalance.toFixed(4)} ${vault.asset}).`
      )
      return
    }

    const broadcastId = addBroadcast({
      type: 'pool',
      title: action === 'deposit' ? `Depositing into ${vault.name}...` : `Withdrawing from ${vault.name}...`,
      status: 'pending',
      badgeText: 'Pending',
      details: buildEarnBroadcastDetails(vault, action, amount.trim()),
    })

    setIsSubmitting(true)
    try {
      const result =
        action === 'deposit'
          ? await executeEarnDeposit({
              provider,
              vaultAddress: vault.vaultAddress,
              amount: amount.trim(),
              chain: 'Arc',
            })
          : await executeEarnWithdraw({
              provider,
              vaultAddress: vault.vaultAddress,
              amount: amount.trim(),
              chain: 'Arc',
            })

      updateBroadcast(broadcastId, {
        type: 'pool',
        title: action === 'deposit' ? `Deposited into ${vault.name}` : `Withdrawn from ${vault.name}`,
        status: 'success',
        badgeText: 'Confirmed',
        details: buildEarnBroadcastDetails(vault, action, result.amount, {
          txHash: result.txHash,
          explorerUrl: result.explorerUrl,
        }),
      })

      addTransaction({
        type: action === 'deposit' ? 'deposit' : 'remove_liquidity',
        txHash: result.txHash,
        amount: result.amount,
        tokenSymbol: vault.asset,
        sourceChain: 'Arc',
        poolName: `${vault.name} (${vault.protocol})`,
        userAddress: walletAddress,
        status: 'success',
      })

      setReceipt({ kind: action, result })
      setAmount('')
      void refetchWalletBalances()
      onSuccess()
    } catch (err: any) {
      const normalized = normalizeAppError(err)
      setError(normalized.message)
      updateBroadcast(broadcastId, {
        type: 'pool',
        title: normalized.isCanceled ? 'Transaction Canceled' : `Earn ${action === 'deposit' ? 'Deposit' : 'Withdrawal'} Failed`,
        status: normalized.isCanceled ? 'canceled' : 'failed',
        badgeText: normalized.isCanceled ? 'Canceled' : 'Failed',
        message: formatBroadcastErrorMessage(normalized),
        details: buildEarnBroadcastDetails(vault, action, amount.trim()),
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleClaimRewards = async () => {
    if (isClaiming || !isEvmSignerReady) return
    setIsClaiming(true)
    setError(null)
    try {
      const res = await executeEarnClaimRewards({
        provider,
        vaultAddress: vault.vaultAddress,
        chain: 'Arc',
      })
      addTransaction({
        type: 'harvest',
        txHash: res.txHash,
        amount: accruedRewards[0]?.amount || '0',
        tokenSymbol: accruedRewards[0]?.symbol || vault.asset,
        sourceChain: 'Arc',
        poolName: `${vault.name} Rewards`,
        userAddress: walletAddress,
        status: 'success',
      })
      onSuccess()
    } catch (err: any) {
      setError(normalizeAppError(err).message)
    } finally {
      setIsClaiming(false)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[50050] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${vault.name} actions`}
    >
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-md"
        onClick={() => {
          if (!isSubmitting) onClose()
        }}
        aria-hidden="true"
      />

      <div
        className="relative w-full max-w-[490px] rounded-[24px] p-6 z-10 overflow-hidden"
        style={{
          background: 'linear-gradient(180deg, rgba(22, 25, 42, 0.96) 0%, rgba(11, 13, 24, 0.98) 100%)',
          border: '1px solid rgba(255, 255, 255, 0.1)',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.8), 0 0 36px rgba(152, 150, 255, 0.12)',
        }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 mb-5">
          <div className="flex items-center gap-3 min-w-0">
            <img src={assetIcon} alt={vault.asset} className="w-10 h-10 rounded-full shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-lg font-semibold text-white truncate" style={{ fontFamily: 'var(--font-display)' }}>
                  {vault.name}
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
                  {vault.protocol}
                </span>
              </div>
              <div className="flex items-center gap-2 mt-0.5 text-xs" style={{ color: 'var(--fp-3)' }}>
                <span>Curated by {vault.curatorName}</span>
                <span>·</span>
                <a
                  href={getExplorerAddressUrl('Arc', vault.vaultAddress, 'mainnet')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 hover:text-white transition-colors"
                  style={{ color: 'var(--secondary-colors--sky-sync)' }}
                >
                  <span>Contract</span>
                  <ExternalLink size={11} />
                </a>
              </div>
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
            type={receipt.kind === 'deposit' ? 'deposit' : 'withdraw'}
            subtitle={
              receipt.kind === 'deposit'
                ? `${receipt.result.amount} ${vault.asset} deposited into ${vault.name} on Arc Mainnet`
                : `${receipt.result.amount} ${vault.asset} withdrawn from ${vault.name} on Arc Mainnet`
            }
            method={`Circle App Kit Earn (${vault.protocol})`}
            amount={receipt.result.amount}
            tokenSymbol={vault.asset}
            tokenIcon={assetIcon}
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
            {/* Key Metrics Strip */}
            <div
              className="grid grid-cols-3 gap-2 p-3 rounded-2xl"
              style={{ background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.06)' }}
            >
              <div>
                <div className="text-[10px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                  Net APY
                </div>
                <div className="text-base font-semibold tabular-nums mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)', color: 'var(--earned-green)' }}>
                  {(vault.currentApy * 100).toFixed(2)}%
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                  Vault TVL
                </div>
                <div className="text-base font-semibold tabular-nums text-white mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                  {formatCompactUsd(vault.totalDeposits)}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider" style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--fp-4)' }}>
                  Your Position
                </div>
                <div className="text-base font-semibold tabular-nums text-white mt-0.5" style={{ fontFamily: 'var(--fonts--space-grotesk)' }}>
                  {depositedBalance.toFixed(2)} {vault.asset}
                </div>
              </div>
            </div>

            {/* Deposit / Withdraw Switch */}
            <div
              className="grid grid-cols-2 p-1 rounded-full"
              style={{ background: 'rgba(255, 255, 255, 0.04)', border: '1px solid rgba(255, 255, 255, 0.07)' }}
            >
              {(['deposit', 'withdraw'] as const).map((tab) => {
                const active = action === tab
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => {
                      setAction(tab)
                      setAmount('')
                      setError(null)
                    }}
                    className="py-2 rounded-full text-xs font-semibold capitalize transition-all cursor-pointer"
                    style={{
                      fontFamily: 'var(--font-app)',
                      color: active ? '#ffffff' : 'var(--fp-3)',
                      background: active
                        ? 'linear-gradient(135deg, rgba(152, 150, 255, 0.25) 0%, rgba(99, 102, 241, 0.3) 100%)'
                        : 'transparent',
                      border: active ? '1px solid rgba(152, 150, 255, 0.35)' : '1px solid transparent',
                    }}
                  >
                    {tab}
                  </button>
                )
              })}
            </div>

            {/* Amount Input */}
            <div
              className="rounded-2xl p-4"
              style={{ background: 'rgba(11, 13, 24, 0.78)', border: '1px solid rgba(255, 255, 255, 0.08)' }}
            >
              <div className="flex items-center justify-between text-xs mb-2" style={{ color: 'var(--fp-3)' }}>
                <span>{action === 'deposit' ? `Deposit ${vault.asset}` : `Withdraw ${vault.asset}`}</span>
                <button
                  type="button"
                  onClick={handleSetMax}
                  className="text-[11px] font-medium hover:text-white transition-colors cursor-pointer"
                  style={{ color: 'var(--purple-1)' }}
                >
                  Available: {maxAvailable.toFixed(4)} {vault.asset} (MAX)
                </button>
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
                  <img src={assetIcon} alt={vault.asset} className="w-4 h-4 rounded-full" />
                  <span className="text-xs font-semibold text-white">{vault.asset}</span>
                </div>
              </div>
              {action === 'deposit' && vault.asset === 'USDC' && (
                <p className="text-[11px] mt-2" style={{ color: 'var(--fp-4)' }}>
                  0.05 USDC is reserved automatically on Arc Mainnet for native gas.
                </p>
              )}
            </div>

            {/* Veda Protocol Specific Disclosure */}
            {isVeda && (
              <div
                className="flex items-start gap-2.5 p-3 rounded-xl text-xs"
                style={{
                  background: 'rgba(233, 161, 63, 0.1)',
                  border: '1px solid rgba(233, 161, 63, 0.3)',
                  color: 'var(--secondary-colors--blockstream-gold)',
                }}
              >
                <Lock size={14} className="shrink-0 mt-0.5" />
                <span>
                  Veda vaults require an EIP-712 deposit intent signature and enforce a temporary post-deposit share lock before withdrawals unlock.
                </span>
              </div>
            )}

            {/* Non-custodial & Guarded Notice */}
            <div
              className="flex items-center justify-between px-3 py-2.5 rounded-xl text-[11px]"
              style={{ background: 'rgba(255, 255, 255, 0.025)', border: '1px solid rgba(255, 255, 255, 0.05)', color: 'var(--fp-3)' }}
            >
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck size={13} style={{ color: 'var(--earned-green)' }} />
                <span>Non-custodial · Arc Mainnet (Chain 5042)</span>
              </span>
              <span style={{ fontFamily: 'var(--fonts--space-mono)' }}>
                Fee: {(vault.performanceFee * 100).toFixed(1)}%
              </span>
            </div>

            {/* Accrued Rewards Claim Strip */}
            {accruedRewards.length > 0 && (
              <div
                className="flex items-center justify-between gap-2 p-3 rounded-xl text-xs"
                style={{ background: 'rgba(1, 208, 98, 0.08)', border: '1px solid rgba(1, 208, 98, 0.25)' }}
              >
                <div className="flex items-center gap-2 text-white">
                  <Gift size={14} style={{ color: 'var(--earned-green)' }} />
                  <span>
                    Claimable: {accruedRewards.map((r) => `${r.amount} ${r.symbol}`).join(', ')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleClaimRewards}
                  disabled={isClaiming || !isEvmSignerReady}
                  className="ub-action-btn text-[11px] px-3 py-1 cursor-pointer"
                >
                  {isClaiming ? 'Claiming…' : 'Claim'}
                </button>
              </div>
            )}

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
              disabled={!isEvmSignerReady || isSubmitting || numericAmount <= 0 || isExceeding}
              loading={isSubmitting}
              loadingText={action === 'deposit' ? 'Signing & Depositing…' : 'Signing & Withdrawing…'}
            >
              {!walletConnected
                ? 'Connect EVM Wallet'
                : !isEvmSignerReady
                  ? 'EVM Browser Wallet Required'
                  : isExceeding
                    ? `Insufficient ${vault.asset} Balance`
                    : action === 'deposit'
                      ? `Deposit ${numericAmount > 0 ? `${amount} ` : ''}${vault.asset}`
                      : `Withdraw ${numericAmount > 0 ? `${amount} ` : ''}${vault.asset}`}
            </FintechActionButton>
          </form>
        )}
      </div>
    </div>,
    document.body
  )
}
