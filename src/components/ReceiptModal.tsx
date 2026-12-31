import React, { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { useBodyScrollLock } from '../hooks/useBodyScrollLock'
import { usePrivacy } from '../hooks/usePrivacy'
import { PRIVACY_LOCK_LABEL } from '../types/privacy'
import {
  X,
  Check,
  Copy,
  ExternalLink,
  ShieldCheck,
  FileText,
  Clock,
  QrCode,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react'
import {
  HistoryItem,
  historyDisplayChain,
  historyDisplayTxHash,
  resolveHistoryItemMode,
} from '../utils/history'
import { ChainIcon } from './common/ChainIcon'
import { generateQrMatrix } from '../utils/qrGenerator'
import { getExplorerTxUrl, getExplorerAddressUrl } from '../config/sendConfig'
import { getActiveArcKey } from '../config/networks/networkRegistry'
import { getChainDisplayName } from '../config/chainMeta'
import {
  formatAddress,
  formatAmountExact,
  formatUtcTime,
  resolveHistoryMainnetAction,
} from './history/historyHelpers'
import { RenderTokenIcon } from './history/HistoryTokenIcon'
import { usePopoverA11y } from './history/usePopoverA11y'

interface ReceiptModalProps {
  isOpen: boolean
  onClose: () => void
  item: HistoryItem | null
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({ isOpen, onClose, item }) => {
  const { isPrivate: globalPrivate, settings } = usePrivacy()
  const [copiedField, setCopiedField] = useState<string | null>(null)
  const [showQrCode, setShowQrCode] = useState(false)
  const copyTimerRef = useRef<number | null>(null)

  const handleCloseQr = useCallback(() => setShowQrCode(false), [])
  const modalCardRef = usePopoverA11y<HTMLDivElement>(isOpen && !showQrCode, onClose)
  const qrCardRef = usePopoverA11y<HTMLDivElement>(showQrCode, handleCloseQr)

  // Standard body scroll lock
  useBodyScrollLock(isOpen)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!isOpen) setShowQrCode(false)
  }, [isOpen])

  if (!isOpen || !item || typeof document === 'undefined') return null

  const isMasked = Boolean(globalPrivate || item.isPrivate)

  const handleCopyText = async (text: string, fieldId: string) => {
    if (!text) return
    try {
      await navigator.clipboard?.writeText(text)
      setCopiedField(fieldId)
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedField((current) => (current === fieldId ? null : current))
      }, 2000)
    } catch {
      // Clipboard API unavailable (non-secure context or denied permission)
    }
  }

  const itemMode = resolveHistoryItemMode(item)
  const defaultArcKey = getActiveArcKey(itemMode)
  const defaultPartnerKey = itemMode === 'mainnet' ? 'Base' : 'Base_Sepolia'
  const sourceChain = item.sourceChain || defaultArcKey
  const destChain = item.destChain || (item.type === 'bridge' ? (sourceChain === defaultArcKey ? defaultPartnerKey : defaultArcKey) : undefined)
  const displayTxHash = historyDisplayTxHash(item)
  const targetChain = historyDisplayChain(item)
  const explorerUrl = getExplorerTxUrl(targetChain, displayTxHash, itemMode)
  const recipientChain = destChain || sourceChain
  const recipientExplorerUrl = item.recipient ? getExplorerAddressUrl(recipientChain, item.recipient, itemMode) : '#'
  const mainnetAction = resolveHistoryMainnetAction(item)
  const operationLabel =
    mainnetAction === 'earn_deposit' ? 'Earn Deposit' :
    mainnetAction === 'earn_withdraw' ? 'Earn Withdraw' :
    mainnetAction === 'claim_rewards' ? 'Claim Rewards' :
    mainnetAction === 'borrow' ? 'Borrow' :
    mainnetAction === 'add_collateral' ? 'Add Collateral' :
    mainnetAction === 'repay' ? 'Repay' :
    mainnetAction === 'close_loan' ? 'Close Loan' :
    item.type === 'add_liquidity' ? 'Add Liquidity' :
    item.type === 'remove_liquidity' ? 'Remove Liquidity' :
    item.type === 'harvest' ? 'Yield Harvest' :
    item.type === 'ai_service' ? 'x402 AI Service' :
    item.type === 'deposit' ? 'Gateway Deposit' : item.type

  const StatusIcon =
    item.status === 'failed'
      ? AlertCircle
      : item.status === 'pending'
      ? Clock
      : CheckCircle2

  const qrMatrix = generateQrMatrix(explorerUrl)

  const renderTokenIcon = (symbol?: string) =>
    symbol ? <RenderTokenIcon symbol={symbol} sizeClass="w-6 h-6" size={24} /> : null

  const formatReceiptAddress = (addr?: string) => formatAddress(addr, 8, 8)

  const statusPillStyle =
    item.status === 'failed'
      ? {
          background: 'var(--v2-danger-soft)',
          color: 'var(--v2-danger)',
          borderColor: 'rgba(200, 30, 30, 0.24)',
        }
      : item.status === 'pending'
      ? {
          background: 'var(--v2-testnet-soft)',
          color: 'var(--v2-testnet)',
          borderColor: 'rgba(163, 81, 10, 0.26)',
        }
      : {
          background: 'var(--v2-mainnet-soft)',
          color: 'var(--v2-mainnet-text)',
          borderColor: 'rgba(8, 115, 81, 0.24)',
        }

  return createPortal(
    <div
      data-arcis-surface="light"
      className="fixed inset-0 z-[200] flex items-center justify-center p-4 backdrop-blur-md animate-fade-in overscroll-contain touch-none"
      style={{ backgroundColor: 'var(--v2-scrim)' }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-modal-title"
    >
      <div
        ref={modalCardRef}
        tabIndex={-1}
        className="w-full max-w-lg modal-unzoom-100 rounded-2xl overflow-hidden relative flex flex-col max-h-[88vh] m-auto focus:outline-none bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.24)]"
        style={{ fontFamily: 'var(--v2-font-sans)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 sm:px-6 py-4 border-b border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]/35">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] shrink-0">
              <FileText className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="receipt-modal-title"
                className="text-base font-semibold text-[var(--v2-ink)] tracking-[-0.015em] truncate"
              >
                Digital transaction receipt
              </h2>
              <span className="text-xs text-[var(--v2-ink-muted)] font-medium block truncate">
                Arcis on-chain verified invoice
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowQrCode(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-[var(--v2-accent-hover)] hover:text-white bg-[var(--v2-accent-soft)] hover:bg-[var(--v2-accent)] border border-[var(--v2-accent)]/25 transition-[background-color,color,border-color] duration-150 cursor-pointer v2-focus-ring"
              title="Show Explorer Verification QR Code"
              aria-label="Show Explorer Verification QR Code"
            >
              <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Show QR</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors cursor-pointer v2-focus-ring"
              aria-label="Close receipt"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Receipt Body */}
        <div className="overflow-y-auto px-5 sm:px-6 py-5 space-y-4">
          {/* Status & Hero Amount Card */}
          <div className="p-5 rounded-2xl text-center space-y-2.5 bg-[var(--v2-surface-subtle)]/65 border border-[var(--v2-border)]">
            {/* Status Pill */}
            <div
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-mono font-semibold border"
              style={{
                fontFamily: 'var(--v2-font-mono)',
                ...statusPillStyle,
              }}
            >
              <StatusIcon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {item.status === 'failed'
                  ? 'Transaction failed'
                  : item.status === 'pending'
                  ? 'Transaction pending'
                  : 'Transaction confirmed'}
              </span>
            </div>

            {/* Amount */}
            <div className="pt-1">
              {isMasked ? (
                <div
                  className="flex items-center justify-center gap-2 text-2xl font-semibold text-[var(--v2-ink)] tracking-wider font-mono"
                  aria-label="Hidden transaction amount"
                >
                  <span>{settings.maskSymbol}</span>
                </div>
              ) : item.type === 'swap' && item.amountIn && item.amountOut ? (
                <div className="flex flex-wrap items-center justify-center gap-2 text-2xl font-semibold text-[var(--v2-ink)] v2-tabular">
                  <div className="flex items-center gap-1.5">
                    {/* The receipt is the detail view: exact digits, never the rounded table value. */}
                    <span>{formatAmountExact(item.amountIn)}</span>
                    {renderTokenIcon(item.tokenIn)}
                  </div>
                  <span className="text-[var(--v2-accent)] text-base" aria-hidden="true">→</span>
                  <div className="flex items-center gap-1.5">
                    <span>{formatAmountExact(item.amountOut)}</span>
                    {renderTokenIcon(item.tokenOut)}
                  </div>
                </div>
              ) : item.type === 'add_liquidity' && item.amountB && item.tokenB ? (
                <div className="flex flex-wrap items-center justify-center gap-2 text-2xl font-semibold text-[var(--v2-ink)] v2-tabular">
                  <div className="flex items-center gap-1.5">
                    <span>+{formatAmountExact(item.amount)}</span>
                    {renderTokenIcon(item.tokenSymbol)}
                  </div>
                  <span className="text-[var(--v2-ink-muted)] text-base">+</span>
                  <div className="flex items-center gap-1.5">
                    <span>{formatAmountExact(item.amountB)}</span>
                    {renderTokenIcon(item.tokenB)}
                  </div>
                </div>
              ) : (item.type === 'harvest' || item.poolAction?.action === 'claim_rewards') && item.claimedRewards?.length ? (
                <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-2xl font-semibold text-[var(--v2-ink)] v2-tabular">
                  {item.claimedRewards.map((reward, idx) => (
                    <div key={`${reward.symbol}-${idx}`} className="flex items-center gap-1.5">
                      <span>+{formatAmountExact(reward.amount)}</span>
                      {renderTokenIcon(reward.symbol)}
                      <span className="text-sm font-semibold text-[var(--v2-ink-muted)]">
                        {reward.symbol}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-center gap-2 text-3xl font-semibold text-[var(--v2-ink)] tracking-[-0.025em] v2-tabular">
                  <span>
                    {item.poolAction ? `${item.poolAction.direction === 'out' || mainnetAction === 'close_loan' ? '−' : '+'}${formatAmountExact(item.amount)}`
                      : item.type === 'add_liquidity' || item.type === 'harvest'
                      ? `+${formatAmountExact(item.amount)}`
                      : item.type === 'remove_liquidity'
                      ? `-${formatAmountExact(item.amount)}`
                      : formatAmountExact(item.amount)}
                  </span>
                  {renderTokenIcon(item.tokenSymbol)}
                  <span className="text-base font-semibold text-[var(--v2-ink-muted)]">{item.tokenSymbol}</span>
                </div>
              )}
            </div>

            <div className="text-xs text-[var(--v2-ink-muted)] flex items-center justify-center gap-1.5 font-medium v2-tabular">
              <Clock className="w-3.5 h-3.5 text-[var(--v2-accent)]" aria-hidden="true" />
              <span>{formatUtcTime(item.timestamp)} UTC</span>
            </div>
          </div>

          {/* On-Chain Transaction Memo Card */}
          {item.memo && !isMasked && (
            <div className="p-4 rounded-2xl space-y-2.5 animate-fade-in bg-[var(--v2-accent-soft)]/60 border border-[var(--v2-accent)]/22">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--v2-ink)]">
                  <FileText className="w-3.5 h-3.5 text-[var(--v2-accent)]" aria-hidden="true" />
                  <span>On-chain memo &amp; invoice</span>
                </div>
                {item.memoIndex !== undefined && (
                  <span
                    className="text-[10px] px-2 py-0.5 rounded-full font-mono font-semibold bg-[var(--v2-surface-solid)] text-[var(--v2-accent-hover)] border border-[var(--v2-accent)]/25 v2-tabular"
                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                  >
                    Memo #{item.memoIndex}
                  </span>
                )}
              </div>

              {/* Memo Note Body */}
              <div className="p-3 rounded-xl text-[var(--v2-ink)] text-xs font-medium leading-relaxed bg-[var(--v2-surface-solid)] border border-[var(--v2-border)]">
                {item.memo}
              </div>

              {/* Memo ID with Copy */}
              {item.memoId && (
                <div
                  className="flex items-center justify-between text-[11px] p-2.5 rounded-xl bg-[var(--v2-surface-solid)]/85 border border-[var(--v2-border)] text-[var(--v2-ink-muted)]"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  <span className="truncate max-w-[240px] sm:max-w-[320px] v2-tabular">
                    Memo ID: {item.memoId}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyText(item.memoId!, 'memoId')}
                    className="text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] flex items-center gap-1 ml-2 shrink-0 cursor-pointer transition-colors v2-focus-ring rounded-sm px-1"
                  >
                    {copiedField === 'memoId' ? (
                      <Check className="w-3 h-3 text-[var(--v2-mainnet-text)]" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3 h-3" aria-hidden="true" />
                    )}
                    <span className="text-[10px] font-semibold">{copiedField === 'memoId' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Specifications Table */}
          <div className="px-4 py-2 rounded-2xl text-xs bg-[var(--v2-surface-subtle)]/45 border border-[var(--v2-border)] divide-y divide-[var(--v2-border)]">
            {/* Operation Type */}
            <div className="flex justify-between items-center py-2.5 gap-3">
              <span className="text-[var(--v2-ink-muted)]">Operation</span>
              <span className="text-[var(--v2-ink)] font-semibold capitalize text-right">
                {operationLabel}
              </span>
            </div>

            {item.poolAction && (
              <div className="py-2.5 space-y-1.5 text-xs text-[var(--v2-ink-muted)] v2-tabular break-all">
                <div className="flex justify-between gap-3">
                  <span>Protocol</span>
                  <span className="font-medium text-[var(--v2-ink)] text-right">{item.poolAction.protocol} · {item.poolAction.productId}</span>
                </div>
                {item.poolAction.loanId && (
                  <div className="flex justify-between gap-3">
                    <span>Loan</span>
                    <span className="font-mono text-[var(--v2-ink)] text-right">{item.poolAction.loanId}</span>
                  </div>
                )}
                {item.poolAction.action !== 'claim_rewards' && (
                  <>
                    <div className="flex justify-between gap-3">
                      <span>Gross</span>
                      <span className="font-medium text-[var(--v2-ink)] text-right">{item.poolAction.gross} {item.tokenSymbol}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span>Net</span>
                      <span className="font-medium text-[var(--v2-ink)] text-right">{item.poolAction.net ?? '—'} {item.tokenSymbol}</span>
                    </div>
                    <div className="flex justify-between gap-3">
                      <span>Protocol fee</span>
                      <span className="font-medium text-[var(--v2-ink)] text-right">{item.poolAction.fee ?? '—'}</span>
                    </div>
                  </>
                )}
                {item.poolAction.collateral && (
                  <div className="flex justify-between gap-3">
                    <span>Collateral returned</span>
                    <span className="font-medium text-[var(--v2-ink)] text-right">{item.poolAction.collateral.amount} {item.poolAction.collateral.symbol}</span>
                  </div>
                )}
              </div>
            )}

            {/* Pool / Vault Name if present */}
            {item.poolName && (
              <div className="flex justify-between items-center py-2.5 gap-3">
                <span className="text-[var(--v2-ink-muted)]">Pool / Vault</span>
                <span className="text-[var(--v2-ink)] font-medium text-right">{item.poolName}</span>
              </div>
            )}

            {/* AI Service Name if present */}
            {item.serviceName && (
              <div className="flex justify-between items-center py-2.5 gap-3">
                <span className="text-[var(--v2-ink-muted)]">Service</span>
                <span className="text-[var(--v2-ink)] font-medium text-right">{item.serviceName}</span>
              </div>
            )}

            {/* LP Shares Minted if present */}
            {item.lpMinted && (
              <div className="flex justify-between items-center py-2.5 gap-3">
                <span className="text-[var(--v2-ink-muted)]">LP tokens minted</span>
                <span
                  className="font-mono font-semibold v2-tabular text-[var(--v2-mainnet-text)]"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  {item.lpMinted}
                </span>
              </div>
            )}

            {/* Pool Share if present */}
            {item.poolShare !== undefined && item.poolShare > 0 && (
              <div className="flex justify-between items-center py-2.5 gap-3">
                <span className="text-[var(--v2-ink-muted)]">Pool share</span>
                <span
                  className="font-mono font-semibold v2-tabular text-[var(--v2-accent-hover)]"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                >
                  {item.poolShare}%
                </span>
              </div>
            )}

            {/* Network */}
            <div className="flex justify-between items-center py-2.5 gap-3">
              <span className="text-[var(--v2-ink-muted)]">Chain</span>
              <div className="flex items-center gap-1.5 flex-wrap justify-end">
                <div className="w-4 h-4 rounded-full overflow-hidden flex items-center justify-center shrink-0">
                  <ChainIcon
                    chainKeyOrIconId={sourceChain}
                    size={16}
                    className="rounded-full"
                  />
                </div>
                <span className="text-[var(--v2-ink)] font-medium">{getChainDisplayName(sourceChain)}</span>
                {destChain && destChain !== sourceChain && (
                  <>
                    <span className="text-[var(--v2-accent)] font-bold text-xs" aria-hidden="true">→</span>
                    <div className="w-4 h-4 rounded-full overflow-hidden flex items-center justify-center shrink-0">
                      <ChainIcon
                        chainKeyOrIconId={destChain}
                        size={16}
                        className="rounded-full"
                      />
                    </div>
                    <span className="text-[var(--v2-ink)] font-medium">{getChainDisplayName(destChain)}</span>
                  </>
                )}
              </div>
            </div>

            {/* Recipient */}
            {item.recipient && (
              <div className="flex justify-between items-center py-2.5 gap-3">
                <span className="text-[var(--v2-ink-muted)]">Recipient</span>
                {isMasked ? (
                  <span className="font-mono text-[var(--v2-ink)] tracking-wider font-semibold">*****</span>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <a
                      href={recipientExplorerUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-[var(--v2-ink)] hover:text-[var(--v2-accent)] transition-colors font-medium cursor-pointer group/recip select-none v2-tabular rounded-sm v2-focus-ring"
                      style={{ fontFamily: 'var(--v2-font-mono)' }}
                      title={recipientExplorerUrl}
                    >
                      <span>{formatReceiptAddress(item.recipient)}</span>
                      <ExternalLink className="w-3 h-3 text-[var(--v2-ink-muted)] group-hover/recip:text-[var(--v2-accent)] transition-colors shrink-0" aria-hidden="true" />
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(item.recipient!, 'recipient')}
                      className="p-1 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:bg-[var(--v2-accent-soft)] transition-colors cursor-pointer rounded-md v2-focus-ring"
                      title="Copy Recipient"
                      aria-label="Copy recipient address"
                    >
                      {copiedField === 'recipient' ? (
                        <Check className="w-3 h-3 text-[var(--v2-mainnet-text)]" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3 h-3" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Transaction Hash */}
            <div className="flex justify-between items-center py-2.5 gap-3">
              <span className="text-[var(--v2-ink-muted)]">
                {item.type === 'bridge' && item.destTxHash ? 'Dest mint hash' : 'Tx hash'}
              </span>
              <div className="flex items-center gap-1.5">
                <a
                  href={explorerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[var(--v2-ink)] hover:text-[var(--v2-accent)] transition-colors font-medium cursor-pointer group/tx select-none v2-tabular rounded-sm v2-focus-ring"
                  style={{ fontFamily: 'var(--v2-font-mono)' }}
                  title={explorerUrl}
                >
                  <span>{formatReceiptAddress(displayTxHash)}</span>
                  <ExternalLink className="w-3 h-3 text-[var(--v2-ink-muted)] group-hover/tx:text-[var(--v2-accent)] transition-colors shrink-0" aria-hidden="true" />
                </a>
                {!isMasked && (
                  <button
                    type="button"
                    onClick={() => void handleCopyText(displayTxHash, 'txHash')}
                    className="p-1 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:bg-[var(--v2-accent-soft)] transition-colors cursor-pointer rounded-md v2-focus-ring"
                    title="Copy Tx Hash"
                    aria-label="Copy transaction hash"
                  >
                    {copiedField === 'txHash' ? (
                      <Check className="w-3 h-3 text-[var(--v2-mainnet-text)]" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3 h-3" aria-hidden="true" />
                    )}
                  </button>
                )}
              </div>
            </div>

            {item.type === 'bridge' && item.destTxHash && item.txHash && (
              <div className="flex justify-between items-center py-2.5 gap-3">
                <span className="text-[var(--v2-ink-muted)]">Source burn hash</span>
                <div className="flex items-center gap-1.5">
                  <a
                    href={getExplorerTxUrl(sourceChain, item.txHash, itemMode)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[var(--v2-ink)] hover:text-[var(--v2-accent)] transition-colors font-medium cursor-pointer group/tx select-none v2-tabular rounded-sm v2-focus-ring"
                    style={{ fontFamily: 'var(--v2-font-mono)' }}
                    title={getExplorerTxUrl(sourceChain, item.txHash, itemMode)}
                  >
                    <span>{formatReceiptAddress(item.txHash)}</span>
                    <ExternalLink className="w-3 h-3 text-[var(--v2-ink-muted)] group-hover/tx:text-[var(--v2-accent)] transition-colors shrink-0" aria-hidden="true" />
                  </a>
                  {!isMasked && (
                    <button
                      type="button"
                      onClick={() => void handleCopyText(item.txHash, 'sourceTxHash')}
                      className="p-1 text-[var(--v2-ink-muted)] hover:text-[var(--v2-accent)] hover:bg-[var(--v2-accent-soft)] transition-colors cursor-pointer rounded-md v2-focus-ring"
                      title="Copy Source Burn Hash"
                      aria-label="Copy source burn hash"
                    >
                      {copiedField === 'sourceTxHash' ? (
                        <Check className="w-3 h-3 text-[var(--v2-mainnet-text)]" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3 h-3" aria-hidden="true" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Privacy Mode */}
            {isMasked && (
              <div className="flex justify-between items-center py-2.5 gap-3">
                <span className="text-[var(--v2-ink-muted)]">Privacy lock</span>
                <span className="text-[var(--v2-accent-hover)] font-semibold flex items-center gap-1.5 text-right">
                  <ShieldCheck className="w-3.5 h-3.5 text-[var(--v2-accent)] shrink-0" aria-hidden="true" />
                  <span>{PRIVACY_LOCK_LABEL}</span>
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Action Footer */}
        <div className="px-5 sm:px-6 py-4 border-t border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]/30">
          <a
            href={explorerUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="meridian-cta-btn w-full py-3 px-6 rounded-full text-sm font-semibold bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white shadow-[0_14px_32px_-10px_rgba(11,83,191,0.48)] transition-[transform,background-color,box-shadow] duration-150 active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer group v2-focus-ring"
          >
            <span>View on Explorer</span>
            <ExternalLink className="w-4 h-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden="true" />
          </a>
        </div>
      </div>

      {/* Separate QR Code Modal Popup Window */}
      {showQrCode && (
        <div
          data-arcis-surface="light"
          className="fixed inset-0 z-[210] flex items-center justify-center p-4 backdrop-blur-md animate-fade-in"
          style={{ backgroundColor: 'var(--v2-scrim)' }}
          onClick={() => setShowQrCode(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="qr-modal-title"
        >
          <div
            ref={qrCardRef}
            tabIndex={-1}
            className="w-full max-w-sm modal-unzoom-100 rounded-2xl p-6 relative flex flex-col items-center text-center space-y-4 animate-scale-in focus:outline-none bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_28px_64px_-16px_rgba(11,26,51,0.24)]"
            style={{ fontFamily: 'var(--v2-font-sans)' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header with Close */}
            <div className="w-full flex items-center justify-between pb-3 border-b border-[var(--v2-border)]">
              <div className="flex items-center gap-2 text-[var(--v2-ink)] font-semibold text-sm">
                <QrCode className="w-4 h-4 text-[var(--v2-accent)]" aria-hidden="true" />
                <span id="qr-modal-title">Verification QR code</span>
              </div>
              <button
                type="button"
                onClick={() => setShowQrCode(false)}
                className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] bg-[var(--v2-surface-subtle)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] transition-colors cursor-pointer v2-focus-ring"
                aria-label="Close QR code"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            {/* QR Code Graphic */}
            <div className="p-4 rounded-2xl bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_12px_32px_-12px_rgba(11,83,191,0.18)]">
              <svg
                viewBox={`0 0 ${qrMatrix.length} ${qrMatrix.length}`}
                className="w-48 h-48"
                shapeRendering="crispEdges"
                role="img"
                aria-label={`QR code linking to ${explorerUrl}`}
              >
                {qrMatrix.map((row, r) =>
                  row.map((cell, c) =>
                    cell ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#0B1A33" /> : null
                  )
                )}
              </svg>
            </div>

            {/* Information & Explorer details */}
            <div className="space-y-1">
              <p className="text-xs font-semibold text-[var(--v2-ink)]">
                Scan to verify on {getChainDisplayName(targetChain) || 'Arc Explorer'}
              </p>
              <p
                className="text-[11px] text-[var(--v2-ink-muted)] truncate max-w-[280px] v2-tabular"
                style={{ fontFamily: 'var(--v2-font-mono)' }}
              >
                {formatReceiptAddress(displayTxHash)}
              </p>
            </div>

            <div className="w-full pt-1">
              <a
                href={explorerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="meridian-cta-btn w-full py-2.5 px-5 rounded-full text-xs font-semibold transition-[transform,background-color,box-shadow] duration-150 active:scale-[0.98] flex items-center justify-center gap-1.5 cursor-pointer text-white bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] shadow-[0_10px_24px_-8px_rgba(11,83,191,0.45)] v2-focus-ring"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Open in Block Explorer</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body
  )
}
