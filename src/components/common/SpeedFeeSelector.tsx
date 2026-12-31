// Traditional Wallet Speed & Fee Tier Selector (Standard / Fast / Turbo)
// Reusable UI component designed for BridgeModal, SwapModal, and SendModal.
import React from 'react'
import { Zap, Rocket, Gauge } from 'lucide-react'
import { formatGwei, formatUnits } from 'viem'
import { ARC_GAS_LIMITS, SPEED_TIERS, type ArcPriorityTiersPreview, type SpeedTier } from '../../config/feeTiers'
import { ESTIMATED_CCTP_BURN_GAS } from '../../config/constants'
import { formatDynamicAmount } from '../../utils/formatNumber'
import { CHAIN_NATIVE_MAP } from '../../utils/tokenUtils'
import type { estimateMainnetSwapPriorityTiers } from '../../services/swap/mainnetSwapPriority'
import { ChainIcon } from './ChainIcon'

export type MainnetFeePreview = Awaited<ReturnType<typeof estimateMainnetSwapPriorityTiers>> | 'unavailable'
export type SpeedFeeMode = 'arc-l1' | 'evm' | 'circle' | 'circle-testnet'

function formatGweiCompact(wei: bigint): string {
  const num = Number(formatGwei(wei))
  if (!Number.isFinite(num)) return formatGwei(wei)
  return num >= 100 ? num.toFixed(0) : Number(num.toFixed(1)).toString()
}

function formatEvmFeeAmount(
  maxFeePerGas: bigint,
  gasLimit: bigint,
  chainKey?: string
): string | null {
  const native = chainKey ? CHAIN_NATIVE_MAP[chainKey] : undefined
  if (!native || gasLimit <= 0n || maxFeePerGas <= 0n) return null
  const formatted = formatDynamicAmount(
    formatUnits(maxFeePerGas * gasLimit, native.decimals),
    { maxDecimals: 6 }
  )
  return `${formatted.startsWith('<') ? '' : '~'}${formatted} ${native.symbol}`
}

interface SpeedFeeSelectorProps {
  selectedTier: SpeedTier
  onSelectTier: (tier: SpeedTier) => void
  context?: 'bridge' | 'send' | 'swap'
  disabled?: boolean
  className?: string
  showFeeBreakdown?: boolean
  feeMode?: SpeedFeeMode
  mainnetPriority?: 'evm' | 'circle'
  sourceNetwork?: { key: string; name: string }
  mainnetFeePreview?: MainnetFeePreview
  arcLiveFeePreview?: ArcPriorityTiersPreview
  evmGasLimit?: bigint
  surface?: 'light' | 'dark'
}

export const SpeedFeeSelector: React.FC<SpeedFeeSelectorProps> = ({
  selectedTier,
  onSelectTier,
  context = 'send',
  disabled = false,
  className = '',
  showFeeBreakdown = true,
  feeMode,
  mainnetPriority,
  sourceNetwork,
  mainnetFeePreview,
  arcLiveFeePreview,
  evmGasLimit,
}) => {
  const mode: SpeedFeeMode = feeMode ?? mainnetPriority ?? 'arc-l1'
  const resolvedEvmGasLimit = evmGasLimit ?? (
    context === 'bridge'
      ? BigInt(ESTIMATED_CCTP_BURN_GAS)
      : context === 'swap'
        ? ARC_GAS_LIMITS.contractInteraction
        : ARC_GAS_LIMITS.erc20Transfer
  )
  const tiers: SpeedTier[] = mode === 'circle'
    ? ['standard', 'fast']
    : ['standard', 'fast', 'turbo']

  const getTierSubtitle = (tier: SpeedTier) => {
    if (mode === 'circle') return tier === 'standard' ? 'Medium fee' : 'High fee'
    if (mode === 'circle-testnet') {
      return { standard: 'Low fee', fast: 'Medium fee', turbo: 'High fee' }[tier]
    }
    if (mode === 'evm') {
      return { standard: 'Wallet default', fast: 'Higher tip', turbo: 'Highest tip' }[tier]
    }

    const config = SPEED_TIERS[tier]
    switch (context) {
      case 'bridge':
        return config.timeEstimate.cctpBridge
      case 'swap':
        return config.timeEstimate.swap
      case 'send':
      default:
        return config.timeEstimate.arcL1
    }
  }

  const getFeeInfo = (tier: SpeedTier) => {
    if (mode === 'circle') {
      return tier === 'standard'
        ? { tag: 'MEDIUM', desc: 'Circle’s standard fee for the source network.', amount: 'At signing' }
        : { tag: 'HIGH', desc: 'Circle’s higher fee for priority on the source network.', amount: 'At signing' }
    }
    if (mode === 'circle-testnet') {
      return {
        standard: { tag: 'LOW', desc: 'Circle’s lower fee level for the source network.', amount: 'At signing' },
        fast: { tag: 'MEDIUM', desc: 'Circle’s standard fee level for the source network.', amount: 'At signing' },
        turbo: { tag: 'HIGH', desc: 'Circle’s higher fee level for priority on the source network.', amount: 'At signing' },
      }[tier]
    }
    if (mode === 'evm') {
      const desc = {
        standard: 'Network reference. Your wallet sets the final fee.',
        fast: 'Higher tip for source network priority.',
        turbo: 'Highest tip for source network priority.',
      }[tier]
      if (mainnetFeePreview === 'unavailable') {
        return { desc, amount: tier === 'standard' ? 'At signing' : 'Unavailable' }
      }
      if (!mainnetFeePreview) {
        return { desc, amount: 'Estimating…' }
      }
      const fees = mainnetFeePreview[tier]
      if (!fees) return { desc, amount: 'Unavailable' }
      const estimatedAmount = formatEvmFeeAmount(fees.maxFeePerGas, resolvedEvmGasLimit, sourceNetwork?.key)
      return {
        tag: `+${formatGwei(fees.maxPriorityFeePerGas)} Gwei tip`,
        desc,
        amount: estimatedAmount ?? (tier === 'standard' ? 'At signing' : 'Unavailable'),
      }
    }
    const liveArc = arcLiveFeePreview?.[tier]
    if (liveArc?.isDynamic) {
      const maxFeeLabel = formatGweiCompact(liveArc.maxFeePerGas)
      const tipLabel = formatGweiCompact(liveArc.maxPriorityFeePerGas)
      const hasTip = liveArc.maxPriorityFeePerGas > 0n
      const tag = hasTip ? `${maxFeeLabel} Gwei (+${tipLabel} Tip)` : `${maxFeeLabel} Gwei (Base)`
      const desc =
        tier === 'standard'
          ? 'Live Arc base fee (110% cap) with economical observed priority tip.'
          : tier === 'fast'
            ? `Live Arc base fee (130% cap) with +${tipLabel} Gwei observed priority tip for faster inclusion.`
            : `Live Arc base fee (175% cap) with +${tipLabel} Gwei high-percentile validator tip for priority execution.`
      return {
        amount: `~${liveArc.estimatedCostUsdc} USDC`,
        desc,
        tag,
      }
    }
    if (context === 'bridge') {
      const tierConfig = SPEED_TIERS[tier]
      const maxFeeGwei = tierConfig.arcGas.maxFeePerGasGwei
      const priorityFeeGwei = tierConfig.arcGas.maxPriorityFeePerGasGwei
      // CCTP Bridge contract interaction gas limit is ~150,000 gas on Arc L1
      const gasCost = ((150000 * maxFeeGwei) / 1_000_000_000).toFixed(4)

      let desc = 'Standard block inclusion with 20 Gwei base fee floor and 0 Gwei tip. Standard bridge confirmation.'
      let tag = `${maxFeeGwei} Gwei (Base)`

      if (tier === 'fast') {
        desc = `Priority queue with +${priorityFeeGwei} Gwei validator tip for faster block inclusion and accelerated bridge attestation.`
        tag = `${maxFeeGwei} Gwei (+${priorityFeeGwei} Tip)`
      } else if (tier === 'turbo') {
        desc = `Maximum priority with +${priorityFeeGwei} Gwei validator tip (50 Gwei max fee) for instant next-block bridge execution.`
        tag = `${maxFeeGwei} Gwei (+${priorityFeeGwei} Tip)`
      }

      return {
        amount: `~${gasCost} USDC`,
        desc,
        tag,
      }
    }
    if (context === 'swap') {
      const tierConfig = SPEED_TIERS[tier]
      const maxFeeGwei = tierConfig.arcGas.maxFeePerGasGwei
      const priorityFeeGwei = tierConfig.arcGas.maxPriorityFeePerGasGwei
      // Swap contract interaction gas limit is ~120,000 gas on Arc L1
      const gasCost = ((120000 * maxFeeGwei) / 1_000_000_000).toFixed(4)

      let desc = 'Standard block inclusion with 20 Gwei base fee floor and 0 Gwei tip. Optimal during normal traffic.'
      let tag = `${maxFeeGwei} Gwei (Base)`

      if (tier === 'fast') {
        desc = `Priority queue with +${priorityFeeGwei} Gwei validator tip for faster pool routing.`
        tag = `${maxFeeGwei} Gwei (+${priorityFeeGwei} Tip)`
      } else if (tier === 'turbo') {
        desc = `Maximum priority with +${priorityFeeGwei} Gwei validator tip (50 Gwei max fee) for instant next-block swap execution.`
        tag = `${maxFeeGwei} Gwei (+${priorityFeeGwei} Tip)`
      }

      return {
        amount: `~${gasCost} USDC`,
        desc,
        tag,
      }
    }
    // For send: 0% Arcis platform fee; pure Arc L1 blockchain gas & validator priority tip
    const tierConfig = SPEED_TIERS[tier]
    const gasCost = tierConfig.arcGas.estimatedCostUsdc
    const maxFeeGwei = tierConfig.arcGas.maxFeePerGasGwei
    const priorityFeeGwei = tierConfig.arcGas.maxPriorityFeePerGasGwei

    let desc = 'Standard block inclusion with 20 Gwei base fee floor and 0 Gwei tip. Optimal during normal traffic.'
    let tag = `${maxFeeGwei} Gwei (Base)`

    if (tier === 'fast') {
      desc = `Priority queue with +${priorityFeeGwei} Gwei validator tip for faster inclusion during network traffic.`
      tag = `${maxFeeGwei} Gwei (+${priorityFeeGwei} Tip)`
    } else if (tier === 'turbo') {
      desc = `Maximum priority with +${priorityFeeGwei} Gwei validator tip (50 Gwei max fee) for instant next-block execution.`
      tag = `${maxFeeGwei} Gwei (+${priorityFeeGwei} Tip)`
    }

    return {
      amount: `~${gasCost} USDC`,
      desc,
      tag,
    }
  }

  const getIcon = (tier: SpeedTier, isSelected: boolean) => {
    const colorClass = isSelected ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-muted)]'
    switch (tier) {
      case 'standard':
        return <Gauge className={`w-4 h-4 ${colorClass}`} />
      case 'fast':
        return <Zap className={`w-4 h-4 ${colorClass}`} />
      case 'turbo':
        return <Rocket className={`w-4 h-4 ${colorClass}`} />
    }
  }

  return (
    <div className={`space-y-3 ${className}`}>
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="text-xs font-semibold text-[var(--v2-ink-muted)]">
          Speed &amp; priority
        </span>
        {sourceNetwork && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--v2-border)] bg-[var(--v2-surface-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--v2-ink-muted)]">
            <span aria-hidden="true" className="inline-flex shrink-0">
              <ChainIcon chainKeyOrIconId={sourceNetwork.key} name={sourceNetwork.name} size={14} />
            </span>
            {sourceNetwork.name}
          </span>
        )}
      </div>

      <div className="space-y-2" aria-live={mode === 'evm' ? 'polite' : undefined}>
        {tiers.map((tier) => {
          const config = SPEED_TIERS[tier]
          const feeInfo = getFeeInfo(tier)
          const isSelected = selectedTier === tier
          const isUnavailable = mode === 'evm' && tier !== 'standard' &&
            (mainnetFeePreview === 'unavailable' || mainnetFeePreview?.[tier] === null)

          return (
            <button
              key={tier}
              type="button"
              disabled={disabled || isUnavailable}
              aria-pressed={isSelected}
              onClick={() => onSelectTier(tier)}
              className={`w-full flex items-center justify-between gap-3 px-4 py-3.5 rounded-xl border text-left cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 transition-[background-color,border-color,box-shadow,color] duration-150 v2-focus-ring ${
                isSelected
                  ? 'bg-[var(--v2-accent-soft)] border-[var(--v2-accent)]/40 text-[var(--v2-ink)] shadow-[0_6px_18px_-12px_rgba(11,83,191,0.3)]'
                  : 'bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)]/70 border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink-muted)]'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    isSelected
                      ? 'bg-[var(--v2-surface-solid)] text-[var(--v2-accent)] shadow-[0_1px_4px_rgba(11,83,191,0.12)]'
                      : 'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)]'
                  }`}
                >
                  {getIcon(tier, isSelected)}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold leading-tight text-[var(--v2-ink)]">
                      {config.label}
                    </span>
                    {feeInfo.tag && (
                      <span className="inline-flex items-center rounded-full border border-[var(--v2-border)] bg-[var(--v2-surface-solid)] px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--v2-ink-muted)] v2-tabular whitespace-nowrap">
                        {feeInfo.tag}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[var(--v2-ink-muted)] leading-tight mt-0.5 v2-tabular">
                    {getTierSubtitle(tier)}
                  </div>
                </div>
              </div>

              {showFeeBreakdown && (
                <span
                  className={`text-xs font-semibold whitespace-nowrap shrink-0 v2-tabular ${
                    isSelected ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink-muted)]'
                  }`}
                >
                  {feeInfo.amount}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
export default SpeedFeeSelector

