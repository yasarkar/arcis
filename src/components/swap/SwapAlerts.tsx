import React from 'react'
import { AlertTriangle, Ban } from 'lucide-react'

export interface PendingSwapState {
  txHash?: string
  stage: 'approve' | 'swap'
  broadcastId: string
  payload: {
    amountIn: string
    amountOut: string
    tokenIn: string
    tokenOut: string
    recipient: string
  }
}

export interface SwapAlertsProps {
  error: string | null
  isCanceledError: boolean
  estimateError: string | null
  surface?: 'light' | 'dark'
}

export function SwapErrorAlert({
  error,
  isCanceledError,
}: {
  error: string
  isCanceledError: boolean
  surface?: 'light' | 'dark'
}) {
  const Icon = isCanceledError ? Ban : AlertTriangle

  return (
    <div
      role={isCanceledError ? 'status' : 'alert'}
      className={`p-3 border text-xs flex items-center gap-2.5 animate-fade-in rounded-xl ${
        isCanceledError
          ? 'bg-[var(--v2-testnet-soft)] border-[var(--v2-testnet)]/25 text-[var(--v2-testnet)]'
          : 'bg-[var(--v2-danger-soft)] border-[var(--v2-danger)]/25 text-[var(--v2-danger)]'
      }`}
    >
      <Icon
        className={`w-4 h-4 shrink-0 ${
          isCanceledError ? 'text-[var(--v2-testnet)]' : 'text-[var(--v2-danger)]'
        }`}
      />
      <span className="flex-1 leading-relaxed">{error}</span>
    </div>
  )
}

export const SwapAlerts: React.FC<SwapAlertsProps> = ({
  error,
  isCanceledError,
  estimateError,
}) => {
  return (
    <>
      {/* Error / Rejection Alert */}
      {error && <SwapErrorAlert error={error} isCanceledError={isCanceledError} surface="light" />}

      {/* Route Error Alert */}
      {estimateError && !error && (
        <div
          role="status"
          className="p-3 border text-xs flex items-center gap-2.5 animate-fade-in bg-[var(--v2-testnet-soft)] rounded-xl border-[var(--v2-testnet)]/25 text-[var(--v2-testnet)]"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="flex-1">
            {estimateError.includes('INPUT_AMOUNT_OUT_OF_RANGE')
              ? 'Entered amount is outside supported swap liquidity limits.'
              : estimateError}
          </span>
        </div>
      )}
    </>
  )
}
