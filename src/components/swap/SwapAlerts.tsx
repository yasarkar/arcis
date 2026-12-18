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
}

export function SwapErrorAlert({ error, isCanceledError }: { error: string; isCanceledError: boolean }) {
  const Icon = isCanceledError ? Ban : AlertTriangle

  return (
    <div
      className={`p-3 rounded-2xl border text-xs flex items-center gap-2.5 animate-fade-in ${
        isCanceledError
          ? 'bg-amber-500/10 border-amber-500/25 text-amber-300/90'
          : 'bg-rose-500/10 border-rose-500/25 text-rose-400'
      }`}
    >
      <Icon className={`w-4 h-4 shrink-0 ${isCanceledError ? 'text-amber-400' : 'text-rose-400'}`} />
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
      {error && <SwapErrorAlert error={error} isCanceledError={isCanceledError} />}

      {/* Route Error Alert */}
      {estimateError && !error && (
        <div className="p-3 bg-amber-500/10 rounded-2xl border border-amber-500/25 text-amber-300 text-xs flex items-center gap-2.5 animate-fade-in">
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
