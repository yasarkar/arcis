// Combines Source Network Fee, Forwarding Fee, and Protocol Fee for the Ask Arco bridge card.
// Never adds incompatible units (e.g. ETH + USDC) into one number.
import { formatFeeDecimals } from './tokenUtils'

export interface BridgeFeeSummary {
  totalLabel: string
  rows: Array<{ label: string; value: string }>
}

function parseLabelAmount(
  raw: string | null | undefined,
  expectedSymbol: string
): { amount: number; symbol: string; lt: boolean } | null {
  if (!raw) return null
  const match = raw.trim().match(/^([~<])?\s*(\d+(?:\.\d+)?)\s+([A-Za-z0-9-]+)$/)
  if (!match) return null
  const amount = Number(match[2])
  if (!Number.isFinite(amount) || amount < 0) return null
  if (match[3].toUpperCase() !== expectedSymbol.toUpperCase()) return null
  return { amount, symbol: match[3], lt: match[1] === '<' }
}

export function summarizeBridgeFees(params: {
  sourceGasLabel?: string | null
  sourceGasAmount?: number | null
  sourceNativeSymbol: string
  forwardingFeeUsdc?: string | null
  protocolFeeUsdc: number
  protocolFeeCertain: boolean
  hasValidAmount: boolean
}): BridgeFeeSummary {
  const {
    sourceGasLabel,
    sourceGasAmount,
    sourceNativeSymbol,
    forwardingFeeUsdc,
    protocolFeeUsdc,
    protocolFeeCertain,
    hasValidAmount,
  } = params

  const parsedGas =
    typeof sourceGasAmount === 'number' && Number.isFinite(sourceGasAmount) && sourceGasAmount > 0
      ? { amount: sourceGasAmount, symbol: sourceNativeSymbol, lt: false }
      : parseLabelAmount(sourceGasLabel, sourceNativeSymbol)
  const forwardNum =
    typeof forwardingFeeUsdc === 'string' && /^\d+(?:\.\d+)?$/.test(forwardingFeeUsdc.trim())
      ? Number(forwardingFeeUsdc.trim())
      : null
  const hasForward = forwardNum !== null && Number.isFinite(forwardNum) && forwardNum >= 0
  const hasProtocol = hasValidAmount && Number.isFinite(protocolFeeUsdc) && protocolFeeUsdc >= 0

  const rows: Array<{ label: string; value: string }> = [
    { label: 'Source Network Fee', value: sourceGasLabel?.trim() || 'Unavailable' },
    { label: 'Forwarding Fee', value: hasForward ? `${forwardingFeeUsdc!.trim()} USDC` : '—' },
    {
      label: 'Protocol Fee',
      value: !hasProtocol
        ? '—'
        : protocolFeeUsdc === 0
          ? '0 USDC'
          : `${protocolFeeCertain ? '+' : 'up to +'}${formatFeeDecimals(protocolFeeUsdc)} USDC`,
    },
  ]

  const isArcUsdcGas = sourceNativeSymbol.toUpperCase() === 'USDC'
  const usdcSubtotal = (hasForward ? forwardNum! : 0) + (hasProtocol ? protocolFeeUsdc : 0)
  const hasAnyUsdc = hasForward || hasProtocol
  const prefix = protocolFeeCertain || !hasProtocol || protocolFeeUsdc === 0 ? '~' : 'up to ~'

  let totalLabel: string
  if (isArcUsdcGas) {
    if (parsedGas && hasAnyUsdc) {
      const total = parsedGas.amount + usdcSubtotal
      totalLabel =
        parsedGas.lt && usdcSubtotal === 0
          ? '< 0.0001 USDC'
          : `${prefix}${formatFeeDecimals(total)} USDC`
    } else if (parsedGas) {
      totalLabel = parsedGas.lt ? '< 0.0001 USDC' : `${prefix}${formatFeeDecimals(parsedGas.amount)} USDC`
    } else if (hasAnyUsdc) {
      totalLabel = usdcSubtotal === 0 ? '0 USDC' : `${prefix}${formatFeeDecimals(usdcSubtotal)} USDC`
    } else {
      totalLabel = 'Unavailable'
    }
  } else {
    const parts: string[] = []
    if (parsedGas) parts.push(sourceGasLabel?.trim() || `~${parsedGas.amount} ${sourceNativeSymbol}`)
    if (hasAnyUsdc && usdcSubtotal > 0) {
      parts.push(`${protocolFeeCertain ? '' : 'up to '}${formatFeeDecimals(usdcSubtotal)} USDC`)
    } else if (hasAnyUsdc && !parsedGas) {
      parts.push('0 USDC')
    }
    totalLabel = parts.length > 0 ? parts.join(' + ') : 'Unavailable'
  }

  return { totalLabel, rows }
}
