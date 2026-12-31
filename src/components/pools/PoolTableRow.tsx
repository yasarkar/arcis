import React from 'react'
import { ChevronRight} from 'lucide-react'
import { POOL_VERSION, POOL_VERSION_V4, type PoolConfig } from '../../config/poolsConfig'
import type { UserPoolPosition } from '../../hooks/usePoolsData'
import UsdcIcon from '../../assets/Token-Icon/USDC Token.svg'
import EurcIcon from '../../assets/Token-Icon/EURC Token.svg'
import CirBtcIcon from '../../assets/Token-Icon/cirBTC Token.svg'
import { WethIcon } from '../../config/tokenIcons'

interface PoolTableRowProps {
  pool: PoolConfig & { userPosition?: UserPoolPosition }
  onSelect: (pool: PoolConfig, mode?: 'deposit' | 'withdraw' | 'swap') => void
  walletConnected: boolean
}

export const PoolTableRow: React.FC<PoolTableRowProps> = ({
  pool,
  onSelect,
}) => {
  let primaryName = pool.name
  let token1Icon = UsdcIcon
  let token2Icon: string | null = null
  let feeTier = `${(pool.feeTierPercent || 0.25).toFixed(2)}%`
  let version = POOL_VERSION

  if (pool.id === 'usdc-cirbtc-pool') {
    primaryName = 'USDC / cirBTC'
    token1Icon = UsdcIcon
    token2Icon = CirBtcIcon
    feeTier = `${(pool.feeTierPercent || 0.25).toFixed(2)}%`
    version = POOL_VERSION
  } else if (pool.id === 'usdc-weth-pool') {
    primaryName = 'USDC / WETH'
    token1Icon = UsdcIcon
    token2Icon = WethIcon
    feeTier = `${(pool.feeTierPercent || 0.30).toFixed(2)}%`
    version = POOL_VERSION
  } else if (pool.id === 'eurc-cirbtc-pool') {
    primaryName = 'EURC / cirBTC'
    token1Icon = EurcIcon
    token2Icon = CirBtcIcon
    feeTier = `${(pool.feeTierPercent || 0.25).toFixed(2)}%`
    version = POOL_VERSION
  } else if (pool.id === 'cirbtc-weth-pool') {
    primaryName = 'cirBTC / WETH'
    token1Icon = CirBtcIcon
    token2Icon = WethIcon
    feeTier = `${(pool.feeTierPercent || 0.30).toFixed(2)}%`
    version = POOL_VERSION
  } else if (pool.id === 'eurc-weth-pool') {
    primaryName = 'EURC / WETH'
    token1Icon = EurcIcon
    token2Icon = WethIcon
    feeTier = `${(pool.feeTierPercent || 0.30).toFixed(2)}%`
    version = POOL_VERSION
  } else if (pool.id === 'usdc-eurc-stable-pool') {
    primaryName = 'USDC / EURC'
    token1Icon = UsdcIcon
    token2Icon = EurcIcon
    feeTier = `${(pool.feeTierPercent || 0.12).toFixed(2)}%`
    version = POOL_VERSION
  } else if (pool.id === 'usdc-yield-vault') {
    primaryName = 'USDC Yield Vault'
    token1Icon = UsdcIcon
    feeTier = 'ERC-4626'
    version = POOL_VERSION
  } else if (pool.tokens && pool.tokens.length >= 2) {
    primaryName = `${pool.tokens[1]?.symbol || 'Token'}/${pool.tokens[0]?.symbol || 'USDC'}`
    token1Icon = pool.tokens[1]?.iconType === 'btc' ? CirBtcIcon : pool.tokens[1]?.iconType === 'eurc' ? EurcIcon : pool.tokens[1]?.iconType === 'weth' ? WethIcon : UsdcIcon
    token2Icon = UsdcIcon
  }

  // Format liquidity: 2 decimals below $1,000 so small pools stay accurate, integer above
  const formatLiquidity = (val: number): string => {
    const decimals = val > 0 && val < 1000 ? 2 : 0
    return `$${val.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}`
  }

  // Format volume & fees with 2 decimal places so values like $24.80 or $0.27 match the overview card
  const formatUsdTwoDecimals = (val: number): string => {
    return `$${val.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`
  }

  // Real live values directly from contract / usePoolsData
  const displayLiquidity = pool.tvlUsd || 0
  const displayVolume = pool.volume24hUsd || 0
  const feeRate = typeof pool.feeTierPercent === 'number' && pool.feeTierPercent > 0 ? pool.feeTierPercent / 100 : 0
  const displayFees = displayVolume * feeRate

  return (
    <tr
      onClick={() => onSelect(pool)}
      className="group transition-colors duration-150 cursor-pointer hover:bg-[var(--v2-surface-subtle)]/65"
      style={{ fontFamily: 'var(--v2-font-sans)' }}
    >
      {/* ── 1. Pool Column (Overlapping Avatars + Name + Badges) ── */}
      <td className="py-4 sm:py-5 pl-5 sm:pl-7 pr-4">
        <div className="flex items-center gap-3 sm:gap-4">
          {/* Overlapping Token Avatars */}
          <div className="relative flex items-center shrink-0">
            {/* Token 1 */}
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] flex items-center justify-center p-1 shadow-sm z-10 overflow-hidden">
              <img
                src={token1Icon}
                alt="Token 1"
                className="w-full h-full object-contain"
                onError={(e) => {
                  e.currentTarget.style.display = 'none'
                }}
              />
            </div>

            {/* Token 2 (Overlapping) */}
            {token2Icon && (
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] flex items-center justify-center p-1 shadow-sm -ml-3 z-0 overflow-hidden">
                <img
                  src={token2Icon}
                  alt="Token 2"
                  className="w-full h-full object-contain"
                />
              </div>
            )}
          </div>

          {/* Name & Badges */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-[var(--v2-ink)] text-sm sm:text-base tracking-tight group-hover:text-[var(--v2-accent-hover)] transition-colors">
              {primaryName}
            </span>

            {/* Version Badge */}
            <span
              className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider select-none bg-[var(--v2-testnet-soft)] text-[var(--v2-testnet)] border border-[var(--v2-testnet)]/25"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              {version}
            </span>

            {/* Fee Tier Badge */}
            <span
              className="px-2 py-0.5 rounded-full text-[10px] font-medium select-none bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)] border border-[var(--v2-accent)]/20 v2-tabular"
              style={{ fontFamily: 'var(--v2-font-mono)' }}
            >
              {feeTier}
            </span>
          </div>
        </div>
      </td>

      {/* ── 2. Liquidity Column ── */}
      <td className="py-4 sm:py-5 px-4 text-sm font-semibold text-[var(--v2-ink)] v2-tabular">
        {formatLiquidity(displayLiquidity)}
      </td>

      {/* ── 3. 24h Volume Column ── */}
      <td className="py-4 sm:py-5 px-4 text-sm font-medium text-[var(--v2-ink-muted)] v2-tabular">
        {formatUsdTwoDecimals(displayVolume)}
      </td>

      {/* ── 4. 24h Fees Column ── */}
      <td className="py-4 sm:py-5 px-4 text-sm font-medium text-[var(--v2-ink-muted)] v2-tabular">
        {formatUsdTwoDecimals(displayFees)}
      </td>

      {/* ── 5. APR Column ── */}
      <td className="py-4 sm:py-5 px-4 text-right">
        <span className="text-sm sm:text-base font-semibold text-[var(--v2-mainnet-text)] v2-tabular tracking-tight">
          {pool.apy.toFixed(2)}%
        </span>
      </td>

      {/* ── 6. Chevron Action Column ── */}
      <td className="py-4 sm:py-5 pr-5 sm:pr-7 pl-2 text-right">
        <div className="inline-flex items-center justify-center w-7 h-7 rounded-lg group-hover:bg-[var(--v2-accent-soft)] transition-colors">
          <ChevronRight
            size={18}
            className="text-[var(--v2-ink-muted)] group-hover:text-[var(--v2-accent)] group-hover:translate-x-0.5 transition-[color,transform]"
          />
        </div>
      </td>
    </tr>
  )
}

export default PoolTableRow
