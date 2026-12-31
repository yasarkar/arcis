// src/components/marketplace/ProviderHubModal.tsx
// Developer & Provider Monetization Hub for x402 AI Services
// Tracks earnings and call metrics. Fee-bearing calls settle to the protocol treasury, so a
// withdrawal is a real USDC payout from that treasury to the provider's wallet.

import {
  Activity,
  CheckCircle2,
  Coins,
  PiggyBank,
  Plus,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import UsdcIcon from '../../assets/Token-Icon/USDC Token.svg'
import { soundService } from '../../services/soundService'
import {
  getAccumulatedYieldVaultFees,
  getStoredProviderEarnings,
  withdrawProviderEarningsApi,
} from '../../services/x402PaymentEngine'
import { useProviderLedger } from '../../hooks/useProviderLedger'
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock'
import type { UcwTypedDataChallenge } from '../../services/ucwChallengeSigner'
import type { x402Service } from '../../types/marketplace'
import type { ProviderLedger } from '../../types/x402'
import { addTransaction } from '../../utils/history'
import { ACTIVE_ARC_KEY, getExplorerTxUrl } from '../../config/networks/networkRegistry'

interface ProviderHubModalProps {
  isOpen: boolean
  onClose: () => void
  walletAddress?: string
  provider?: any
  /** Active wallet type, so a Circle Wallet can authorize its own earnings withdrawal. */
  authSource?: 'passkey' | 'ucw' | 'evm' | null
  /** Circle Wallet typed-data challenge signer; a UCW EOA signs its ledger authorization. */
  ucwSignTypedData?: UcwTypedDataChallenge
  services: x402Service[]
  onOpenRegister: () => void
}

export default function ProviderHubModal({
  isOpen,
  onClose,
  walletAddress,
  provider,
  authSource,
  ucwSignTypedData,
  services,
  onOpenRegister,
}: ProviderHubModalProps) {
  const [unclaimedUsdc, setUnclaimedUsdc] = useState<number>(0)
  const [totalEarnedUsdc, setTotalEarnedUsdc] = useState<number>(0)
  const [totalCalls, setTotalCalls] = useState<number>(0)
  const [pendingUsdc, setPendingUsdc] = useState<number>(0)
  const [withdrawnUsdc, setWithdrawnUsdc] = useState<number>(0)
  const [yieldVaultTotal, setYieldVaultTotal] = useState<number>(0)
  const [claimSuccess, setClaimSuccess] = useState<boolean>(false)
  const [isClaiming, setIsClaiming] = useState<boolean>(false)
  const [claimError, setClaimError] = useState<string | null>(null)
  const [claimedTxHash, setClaimedTxHash] = useState<string | null>(null)
  // Per-service rows come straight from the shared ledger, never inferred from provider totals.
  const [serviceRows, setServiceRows] = useState<ProviderLedger['services']>([])

  const activeAddress = walletAddress || ''

  const {
    ledger: canonicalLedger,
    isLoading: isLoadingLedger,
    refresh: refreshCanonicalLedger,
  } = useProviderLedger(activeAddress, { enabled: isOpen })

  const refreshLocalEarnings = () => {
    const earnings = getStoredProviderEarnings()
    const providerData = (activeAddress ? earnings[activeAddress.toLowerCase()] : null) || {
      totalCallsServed: 0,
      totalUsdcEarned: 0,
      unclaimedEarningsUsdc: 0,
    }
    setUnclaimedUsdc(providerData.unclaimedEarningsUsdc)
    setTotalEarnedUsdc(providerData.totalUsdcEarned)
    setTotalCalls(providerData.totalCallsServed)
    setYieldVaultTotal(getAccumulatedYieldVaultFees())
  }

  useEffect(() => {
    if (!isOpen) return
    setClaimSuccess(false)
    setClaimError(null)
    setClaimedTxHash(null)
    refreshLocalEarnings()
  }, [isOpen, activeAddress])

  useEffect(() => {
    if (!isOpen) return
    if (canonicalLedger) {
      // Circle acceptance is not final settlement: pending stays visible until the
      // reconciler matches the transfer and moves it to available.
      setPendingUsdc(Number(canonicalLedger.pendingUsdc) || 0)
      setWithdrawnUsdc(Number(canonicalLedger.withdrawnUsdc) || 0)
      setServiceRows(Array.isArray(canonicalLedger.services) ? canonicalLedger.services : [])
      refreshLocalEarnings()
    } else {
      // Never show the previous wallet's settlement figures while the new ledger loads.
      setPendingUsdc(0)
      setWithdrawnUsdc(0)
      setServiceRows([])
    }
  }, [isOpen, canonicalLedger, activeAddress])

  useBodyScrollLock(isOpen)

  useEffect(() => {
    if (!isOpen) return
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isClaiming) onClose()
    }
    window.addEventListener('keydown', handleEsc)
    return () => window.removeEventListener('keydown', handleEsc)
  }, [isOpen, isClaiming, onClose])

  if (!isOpen) return null

  const handleClaim = async () => {
    if (unclaimedUsdc <= 0 || !activeAddress) return
    soundService.play('pop')
    setIsClaiming(true)
    setClaimError(null)
    const amountToClaim = unclaimedUsdc

    try {
      // Never fabricate a claim hash: the hash only exists once the settlement returns one.
      let resolvedTx = ''
      const res = await withdrawProviderEarningsApi(activeAddress, amountToClaim, provider, {
        authSource,
        ucwSignTypedData,
      })

      if (res.success) {
        if (res.txHash) resolvedTx = res.txHash
      } else {
        setClaimError(res.error || 'Provider ledger operation was rejected.')
        soundService.play('error')
        return
      }

      setClaimedTxHash(resolvedTx || null)
      try {
        // Only record a history entry once there is a real on-chain hash to reference.
        if (resolvedTx) {
          addTransaction({
            type: 'ai_service',
            txHash: resolvedTx,
            amount: amountToClaim.toFixed(4),
            tokenSymbol: 'USDC',
            sourceChain: 'Arc Testnet',
            userAddress: activeAddress,
            recipient: activeAddress,
            status: 'success',
            serviceName: 'x402 Provider Revenue Settlement Claim',
          })
        }
      } catch (err) {
        console.warn('[ProviderHubModal] Failed to add claim to transaction history:', err)
      }

      soundService.play('success')
      setClaimSuccess(true)
      refreshLocalEarnings()
      void refreshCanonicalLedger()
      setTimeout(() => setClaimSuccess(false), 6000)
    } catch (err: any) {
      setClaimError(err.message || 'Provider ledger operation failed')
      soundService.play('error')
    } finally {
      setIsClaiming(false)
    }
  }

  // Filter services associated with this provider
  const myServices = services.filter(
    (s) =>
      s.provider.address.toLowerCase() === activeAddress.toLowerCase() ||
      (s.listing?.ownerAddress && s.listing.ownerAddress.toLowerCase() === activeAddress.toLowerCase())
  )

  return createPortal(
    <div
      data-arcis-surface="light"
      role="dialog"
      aria-modal="true"
      aria-label="Provider Hub & Earnings"
      className="fixed inset-0 z-[10010] flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
    >
      <div
        className="fixed inset-0 bg-[var(--v2-scrim)] backdrop-blur-sm transition-opacity animate-fade-in"
        onClick={onClose}
      />

      <div
        className="modal-unzoom-100 relative w-full max-w-2xl rounded-2xl overflow-hidden my-8 flex flex-col z-10 bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.22),0_8px_24px_-12px_rgba(11,83,191,0.14)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="h-[2px] w-full"
          style={{
            background: 'linear-gradient(90deg, transparent 0%, #0B53BF 50%, #2775CA 100%)',
          }}
        />

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-[var(--v2-border)] bg-[var(--v2-canvas)]">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] flex items-center justify-center text-[var(--v2-accent)]">
              <PiggyBank className="w-5 h-5" />
            </div>
            <div>
              <span
                className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--v2-accent-hover)]"
                style={{ fontFamily: 'var(--v2-font-mono)' }}
              >
                Arcis x402 · Provider monetization
              </span>
              <h3
                className="text-base font-semibold text-[var(--v2-ink)] tracking-[-0.02em]"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                Provider Hub &amp; Earnings
              </h3>
            </div>
          </div>

          <button
            type="button"
            aria-label="Close"
            onClick={() => {
              soundService.play('pop')
              onClose()
            }}
            className="v2-focus-ring p-2 rounded-lg text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] hover:bg-[var(--v2-surface-subtle)] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6 max-h-[82vh] overflow-y-auto">
          {/* Revenue Claim Banner */}
          <div
            className="rounded-2xl p-5 border relative overflow-hidden"
            style={{
              backgroundColor: 'var(--v2-mainnet-soft)',
              borderColor: 'rgba(12, 138, 97, 0.24)',
            }}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <span
                  className="text-xs font-medium text-[var(--v2-mainnet-text)]"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  Withdrawable balance · Treasury-held
                </span>
                <div
                  className="text-2xl sm:text-3xl font-semibold text-[var(--v2-ink)] mt-1 flex items-center gap-2 v2-tabular"
                  style={{ fontFamily: 'var(--v2-font-sans)' }}
                >
                  <span>{unclaimedUsdc.toFixed(4)}</span>
                  <img src={UsdcIcon} alt="USDC" className="w-6 h-6 rounded-full object-contain" />
                  <span className="text-sm font-medium text-[var(--v2-ink-muted)]">USDC</span>
                </div>
                <span className="text-xs text-[var(--v2-ink-muted)]">
                  Cumulative total earned:{' '}
                  <strong
                    className="text-[var(--v2-ink)] font-semibold v2-tabular"
                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                  >
                    {totalEarnedUsdc.toFixed(4)} USDC
                  </strong>
                </span>
              </div>

              <button
                type="button"
                onClick={handleClaim}
                disabled={unclaimedUsdc <= 0 || isClaiming}
                className={`v2-focus-ring px-6 py-2.5 rounded-full font-semibold text-xs tracking-wide transition-[transform,background-color,box-shadow,opacity] duration-150 flex items-center justify-center gap-2 select-none ${
                  unclaimedUsdc > 0 && !isClaiming
                    ? 'meridian-cta-btn bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white shadow-[0_12px_28px_-10px_rgba(11,83,191,0.48)] active:scale-[0.97] cursor-pointer'
                    : 'bg-[var(--v2-surface-solid)]/80 text-[var(--v2-ink-subtle)] border border-[var(--v2-border)] cursor-not-allowed'
                }`}
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                {isClaiming ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Sending payout...</span>
                  </>
                ) : (
                  <>
                    <Coins className="w-4 h-4" />
                    <span>Withdraw USDC</span>
                  </>
                )}
              </button>
            </div>

            {claimError && (
              <div
                role="alert"
                className="mt-3 p-3 rounded-xl border text-xs flex items-center gap-2 animate-fade-in"
                style={{
                  backgroundColor: 'var(--v2-danger-soft)',
                  borderColor: 'rgba(200, 30, 30, 0.24)',
                  color: 'var(--v2-danger)',
                }}
              >
                <span>{claimError}</span>
              </div>
            )}

            {claimSuccess && (
              <div
                role="status"
                className="mt-3 p-3 rounded-xl border text-xs flex items-center justify-between gap-2 animate-fade-in bg-[var(--v2-surface-solid)] border-[rgba(12,138,97,0.28)] text-[var(--v2-mainnet-text)]"
              >
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[var(--v2-mainnet)] flex-shrink-0" />
                  <span>{claimedTxHash ? 'Treasury paid this withdrawal on Arc.' : 'Withdrawal recorded.'}</span>
                </div>
                {claimedTxHash ? (
                  <a
                    href={getExplorerTxUrl(ACTIVE_ARC_KEY, claimedTxHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="v2-focus-ring rounded underline text-[var(--v2-accent-hover)] font-medium text-[11px]"
                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                  >
                    View receipt
                  </a>
                ) : null}
              </div>
            )}
          </div>

          {/* Metric Cards Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div
              className="p-3.5 rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-canvas)]"
              title="Calls served by this provider wallet, read from the shared settlement ledger"
            >
              <span className="text-[11px] font-medium flex items-center gap-1.5 text-[var(--v2-ink-muted)]">
                <Activity className="w-3.5 h-3.5 text-[var(--v2-accent-mid)]" />
                <span>Total calls</span>
              </span>
              <div
                className="text-lg font-semibold text-[var(--v2-ink)] mt-1 v2-tabular"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                {totalCalls.toLocaleString()}
              </div>
            </div>

            <div className="p-3.5 rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-canvas)]">
              <span className="text-[11px] font-medium flex items-center gap-1.5 text-[var(--v2-ink-muted)]">
                <Sparkles className="w-3.5 h-3.5 text-[var(--v2-accent)]" />
                <span>YieldVault</span>
              </span>
              <div
                className="text-lg font-semibold mt-1 v2-tabular text-[var(--v2-accent-hover)]"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                ${yieldVaultTotal.toFixed(2)}
              </div>
              <div className="text-[10px] text-[var(--v2-ink-muted)] mt-0.5">Local metric only.</div>
            </div>

            <div className="p-3.5 rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-canvas)]">
              <span className="text-[11px] font-medium flex items-center gap-1.5 text-[var(--v2-ink-muted)]">
                <Zap className="w-3.5 h-3.5 text-[var(--v2-testnet)]" />
                <span>Pending</span>
              </span>
              <div
                className="text-lg font-semibold mt-1 v2-tabular text-[var(--v2-testnet)]"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                ${pendingUsdc.toFixed(4)}
              </div>
              <div className="text-[10px] text-[var(--v2-ink-muted)] mt-0.5">Awaiting Circle reconciliation.</div>
            </div>

            <div className="p-3.5 rounded-2xl border border-[var(--v2-border)] bg-[var(--v2-canvas)]">
              <span className="text-[11px] font-medium flex items-center gap-1.5 text-[var(--v2-ink-muted)]">
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--v2-mainnet)]" />
                <span>Withdrawn</span>
              </span>
              <div
                className="text-lg font-semibold mt-1 v2-tabular text-[var(--v2-mainnet-text)]"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                ${withdrawnUsdc.toFixed(4)}
              </div>
              <div className="text-[10px] text-[var(--v2-ink-muted)] mt-0.5">Ledger adjusted.</div>
            </div>
          </div>

          {/* Per-Service Breakdown */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-[var(--v2-ink)]">
                Per-service breakdown
              </h4>
              <span className="text-[11px] text-[var(--v2-ink-muted)]" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                {serviceRows.length > 0
                  ? `${serviceRows.length} service${serviceRows.length === 1 ? '' : 's'}`
                  : 'no attributed calls'}
              </span>
            </div>

            {serviceRows.length === 0 ? (
              <div className="p-4 rounded-2xl border border-dashed border-[var(--v2-border-strong)] bg-[var(--v2-canvas)] text-center">
                <p className="text-xs text-[var(--v2-ink-muted)]">
                  {isLoadingLedger
                    ? 'Reading the shared settlement ledger…'
                    : 'No paid call has been attributed to one of your services yet.'}
                </p>
              </div>
            ) : (
              <div className="rounded-2xl border border-[var(--v2-border)] overflow-hidden">
                <div
                  className="grid grid-cols-[1fr_auto_auto_auto] gap-3 px-3.5 py-2 text-[10px] uppercase tracking-wider text-[var(--v2-ink-muted)] border-b border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  <span>Service</span>
                  <span className="text-right">Calls</span>
                  <span className="text-right">Earned</span>
                  <span className="text-right">Pending</span>
                </div>
                <div className="max-h-44 overflow-y-auto bg-[var(--v2-surface-solid)]">
                  {serviceRows.map((row) => (
                    <div
                      key={row.serviceId}
                      className="grid grid-cols-[1fr_auto_auto_auto] gap-3 px-3.5 py-2.5 text-xs border-b border-[var(--v2-border)] last:border-0"
                    >
                      <span
                        className="truncate text-[var(--v2-ink)] font-medium"
                        title={row.serviceId}
                        style={{ fontFamily: 'var(--v2-font-sans)' }}
                      >
                        {services.find((service) => service.id === row.serviceId)?.name || row.serviceId}
                      </span>
                      <span className="text-right v2-tabular text-[var(--v2-ink-muted)]">
                        {row.callsServed.toLocaleString()}
                      </span>
                      <span className="text-right v2-tabular font-medium text-[var(--v2-mainnet-text)]">
                        ${row.grossUsdc.toFixed(4)}
                      </span>
                      <span className="text-right v2-tabular font-medium text-[var(--v2-testnet)]">
                        ${row.pendingUsdc.toFixed(4)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Registered Services Section */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-[var(--v2-ink)]">
                Your published services ({myServices.length})
              </h4>

              <button
                type="button"
                onClick={() => {
                  soundService.play('pop')
                  onClose()
                  onOpenRegister()
                }}
                className="v2-focus-ring rounded text-xs font-semibold text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] flex items-center gap-1 cursor-pointer"
                style={{ fontFamily: 'var(--v2-font-sans)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add new service</span>
              </button>
            </div>

            {myServices.length === 0 ? (
              <div className="p-6 rounded-2xl border border-dashed border-[var(--v2-border-strong)] bg-[var(--v2-canvas)] text-center space-y-2">
                <p className="text-xs text-[var(--v2-ink-muted)]">
                  You haven&apos;t listed any AI services yet.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    soundService.play('pop')
                    onClose()
                    onOpenRegister()
                  }}
                  className="v2-focus-ring rounded text-xs text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] font-medium cursor-pointer underline"
                >
                  List your first x402 AI service on Arc Testnet
                </button>
              </div>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {myServices.map((srv) => (
                  <div
                    key={srv.id}
                    className="p-3 rounded-xl border border-[var(--v2-border)] bg-[var(--v2-canvas)] flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-semibold text-[var(--v2-ink)] flex items-center gap-1.5 flex-wrap">
                        <span>{srv.name}</span>
                        <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] text-[10px] text-[var(--v2-ink)]" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                          <img src={UsdcIcon} alt="USDC" className="w-3 h-3 rounded-full object-contain" />
                          <span className="v2-tabular">{srv.pricing.priceUsdc} USDC/call</span>
                        </div>
                      </div>
                      <span className="text-[10px] text-[var(--v2-ink-muted)] block truncate" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                        {srv.upstream?.url || srv.serve.path}
                      </span>
                    </div>

                    <div className="text-right shrink-0" style={{ fontFamily: 'var(--v2-font-mono)' }}>
                      <span className="text-[var(--v2-mainnet-text)] font-semibold text-[11px]">
                        100% Pass-through
                      </span>
                      <div className="text-[10px] text-[var(--v2-ink-muted)] v2-tabular">
                        ${srv.pricing.priceUsdc.toFixed(4)} USDC/call
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
