import { AlertTriangle } from 'lucide-react'
import React from 'react'
import {
  acceptPoolPrice,
  isPoolPriceAccepted,
  poolPriceMessage,
  type AcceptedPoolPrice,
  type PoolPriceCheck,
} from '../../services/pools/poolPriceCheck'

interface PoolPriceNoticeProps {
  check: PoolPriceCheck | null
  symbolA: string
  symbolB: string
  subject?: 'pool' | 'quote'
  accepted: AcceptedPoolPrice | null
  onAccept: (accepted: AcceptedPoolPrice | null) => void
  disabled?: boolean
}

/** Shows how far a pool price is from the market and, for a large difference, asks the user to accept it. */
export const PoolPriceNotice: React.FC<PoolPriceNoticeProps> = ({ check, symbolA, symbolB, subject, accepted, onAccept, disabled }) => {
  if (!check || check.level === 'ok') return null
  if (check.level === 'checking') {
    return (
      <p role="status" className="mb-4 text-[11px] text-[var(--v2-ink-muted)]">
        Checking the live market price…
      </p>
    )
  }
  return (
    <div className="rounded-xl p-3 mb-4 text-[11px] flex flex-col gap-2 border bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/25">
      <div className="flex items-start gap-1.5 text-[var(--v2-ink-muted)] leading-relaxed">
        <AlertTriangle size={14} className="shrink-0 mt-0.5 text-[var(--v2-testnet)]" aria-hidden="true" />
        <span className="v2-tabular">{poolPriceMessage(check, symbolA, symbolB, subject)}</span>
      </div>
      {check.level === 'consent' && (
        <label className="flex items-center gap-2 font-semibold text-[var(--v2-ink)] cursor-pointer">
          <input
            type="checkbox"
            checked={isPoolPriceAccepted(check, accepted)}
            disabled={disabled}
            onChange={(event) => onAccept(event.target.checked ? acceptPoolPrice(check) : null)}
            className="w-4 h-4 shrink-0 accent-[var(--v2-accent)] v2-focus-ring"
          />
          <span>I accept this price</span>
        </label>
      )}
    </div>
  )
}
