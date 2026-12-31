import React, { useState, useMemo } from 'react'
import { Eye, EyeOff, ChevronDown, Layers, Check} from 'lucide-react'
import { POOL_VERSION_V4, type PoolConfig } from '../../config/poolsConfig'
import type { UserPoolPosition } from '../../hooks/usePoolsData'
import { useLiveTokenPrices } from '../../hooks/useLiveTokenPrices'
import PositionCard, { type PositionItem } from './PositionCard'

interface MyPositionsSectionProps {
  pools: (PoolConfig & { userPosition?: UserPoolPosition })[]
  walletConnected: boolean
  walletAddress?: string
  onClaim: (poolId: string) => void
  onAddLiquidity: (pool?: PoolConfig) => void
  onRemoveLiquidity: (pool?: PoolConfig) => void
  isClaiming: boolean
  claimingPoolId: string | null
}

export const MyPositionsSection: React.FC<MyPositionsSectionProps> = ({
  pools,
  walletConnected,
  walletAddress,
  onClaim,
  onAddLiquidity,
  onRemoveLiquidity,
  isClaiming,
  claimingPoolId,
}) => {
  const { data: tokenPrices } = useLiveTokenPrices()
  const [isMasked, setIsMasked] = useState<boolean>(false)
  const [typeFilter, setTypeFilter] = useState<'All' | 'Liquidity' | 'Vaults'>('All')
  const [statusFilter, setStatusFilter] = useState<'All' | 'Active' | 'In Range'>('All')

  const [showTypeDropdown, setShowTypeDropdown] = useState<boolean>(false)
  const [showStatusDropdown, setShowStatusDropdown] = useState<boolean>(false)

  // Map ONLY real deployed contract pools on Arc Testnet where user has an active deposit
  const realPositions: PositionItem[] = useMemo(() => {
    if (!walletConnected) return []

    return pools
      .filter((p) => {
        const stakedUsd = p.userPosition?.stakedUsd || 0
        const stakedAmount = parseFloat(p.userPosition?.stakedAmount || '0')
        const earnedUsd = p.userPosition?.earnedUsd || 0
        return stakedUsd > 0 || stakedAmount > 0 || earnedUsd > 0
      })
      .map((p) => {
        const stakedUsd = p.userPosition?.stakedUsd || 0
        const earnedUsd = p.userPosition?.earnedUsd || 0

        const isVault = p.category === 'vault' || p.id === 'usdc-yield-vault'
        const tokenA = p.tokens?.[0] || { symbol: 'USDC', iconType: 'usdc' as const }
        const tokenB = p.tokens?.[1]

        // Harmonized pool name and token identities
        const name = isVault ? 'USDC Yield Vault' : (p.name || `${tokenA.symbol} / ${tokenB?.symbol || ''}`)
        const token1Symbol = tokenA.symbol
        const token1IconType = (tokenA.iconType || 'usdc') as 'btc' | 'eurc' | 'usdc' | 'weth'
        const token2Symbol = isVault ? '' : (tokenB?.symbol || '')
        const token2IconType = isVault ? undefined : ((tokenB?.iconType || 'usdc') as 'btc' | 'eurc' | 'usdc' | 'weth' | undefined)
        const version = isVault ? 'V4' : (POOL_VERSION_V4 ? 'V4' : 'V3')
        const feeTier = isVault ? 'ERC-4626' : `${(p.feeTierPercent || 0.30).toFixed(2)}%`

        // Dynamic Price & Range Resolution
        let livePrice = 1.0
        let currentPriceDisplay = ''
        if (isVault) {
          livePrice = 1.0
          currentPriceDisplay = '1.00 USDC = 1.00 iUSDC Vault Share'
        } else {
          // Dynamic live price of token2 denominated in token1
          if (p.exchangeRate && p.exchangeRate > 0) {
            livePrice = p.exchangeRate
          } else if (p.reserves && p.reserves.tokenA > 0 && p.reserves.tokenB > 0) {
            livePrice = p.reserves.tokenA / p.reserves.tokenB
          } else if (token2Symbol === 'cirBTC') {
            livePrice = tokenPrices?.['BTC'] || tokenPrices?.['cirBTC'] || 83436.00
          } else if (token2Symbol === 'WETH') {
            const rawWeth = tokenPrices?.['ETH'] || tokenPrices?.['WETH'] || 2600.00
            if (token1Symbol === 'EURC') {
              const eurUsd = tokenPrices?.['EURC'] || tokenPrices?.['EUR'] || 1.08
              livePrice = Math.round((rawWeth / eurUsd) * 100) / 100
            } else {
              livePrice = rawWeth
            }
          } else if (token2Symbol === 'EURC') {
            livePrice = tokenPrices?.['EURC'] || tokenPrices?.['EUR'] || 1.08
          }

          const pricePrecision = livePrice < 10 ? 2 : 2
          currentPriceDisplay = `Price ${livePrice.toLocaleString('en-US', { minimumFractionDigits: pricePrecision, maximumFractionDigits: pricePrecision })} ${token1Symbol} per ${token2Symbol}`
        }

        let minPriceNum = Math.round(livePrice * (1 - 0.1883) * 100) / 100
        let maxPriceNum = Math.round(livePrice * (1 + 0.2280) * 100) / 100

        if (typeof window !== 'undefined' && walletAddress && !isVault) {
          try {
            const cached = localStorage.getItem(`arcis_clamm_position_${walletAddress.toLowerCase()}_${p.id}`)
            if (cached) {
              const data = JSON.parse(cached)
              if (data.minPrice && data.maxPrice) {
                const cMin = Number(data.minPrice)
                const cMax = Number(data.maxPrice)
                // Sanity check: Ensure cached range is within 0.3x to 3.0x of live price
                if (cMin > 0 && cMax > cMin && cMin >= livePrice * 0.3 && cMax <= livePrice * 3.0) {
                  minPriceNum = cMin
                  maxPriceNum = cMax
                }
              }
            }
          } catch (e) {
            console.warn('[MyPositionsSection] Range cache read error:', e)
          }
        }

        const inRange = livePrice >= minPriceNum && livePrice <= maxPriceNum
        const minRange = minPriceNum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        const maxRange = maxPriceNum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

        // Real On-Chain Token Breakdown
        let token1Amount = '0.00'
        let token2Amount: string | undefined = '0.00'
        let token1Ratio = 50
        let token2Ratio = 50

        if (isVault) {
          token1Amount = p.userPosition?.stakedAmount || (stakedUsd > 0 ? stakedUsd.toFixed(2) : '0.00')
          token2Amount = undefined
          token1Ratio = 100
          token2Ratio = 0
        } else {
          // Token A is token1, Token B is token2
          token1Amount = p.userPosition?.tokenAStaked || '0.00'
          token2Amount = p.userPosition?.tokenBStaked || '0.00'

          const t1Num = parseFloat(token1Amount) || 0
          const t2Num = parseFloat(token2Amount) || 0

          // Calculate USD values for accurate ratio weighting
          const eurRate = tokenPrices?.['EURC'] || tokenPrices?.['EUR'] || 1.08
          const val1 = token1Symbol === 'EURC' ? t1Num * eurRate : t1Num
          let val2 = 0
          if (token2Symbol === 'EURC') {
            val2 = t2Num * eurRate
          } else if (token2Symbol === 'cirBTC') {
            val2 = t2Num * livePrice
          } else if (token2Symbol === 'WETH') {
            val2 = token1Symbol === 'EURC' ? (t2Num * livePrice * eurRate) : (t2Num * livePrice)
          } else {
            val2 = t2Num * livePrice
          }

          const totalVal = val1 + val2
          if (totalVal > 0) {
            token1Ratio = Math.max(1, Math.min(99, Math.round((val1 / totalVal) * 100)))
            token2Ratio = 100 - token1Ratio
          }
        }

        return {
          id: p.id,
          poolId: p.id,
          name,
          token1Symbol,
          token2Symbol,
          token1Amount,
          token2Amount,
          version,
          feeTier,
          apr: p.apy,
          unclaimedFeesUsd: earnedUsd,
          positionUsd: stakedUsd,
          token1Ratio,
          token2Ratio,
          token1IconType,
          token2IconType,
          minRange,
          maxRange,
          currentPriceDisplay,
          inRange,
          isVault,
          poolConfig: p,
        }
      })
  }, [pools, walletConnected, walletAddress, tokenPrices])

  // Filter positions
  const displayedPositions = useMemo(() => {
    return realPositions.filter((pos) => {
      // Type filter
      if (typeFilter === 'Liquidity' && pos.poolConfig?.category !== 'liquidity') return false
      if (typeFilter === 'Vaults' && pos.poolConfig?.category !== 'vault') return false

      // Status filter
      if (statusFilter === 'Active' && pos.positionUsd <= 0) return false
      if (statusFilter === 'In Range' && !pos.inRange) return false

      return true
    })
  }, [realPositions, typeFilter, statusFilter])

  // If user has no active positions on-chain, do not render My Positions at all
  if (!walletConnected || realPositions.length === 0) {
    return null
  }

  return (
    <div className="w-full mt-12 mb-8">
      {/* ── Section Header (Title + Eye Toggle + Filter Dropdowns) ── */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-6">
        {/* Left: Title + Eye Visibility Toggle */}
        <div className="flex items-center gap-3">
          <h3 className="text-xl sm:text-2xl font-semibold text-[var(--v2-ink)] tracking-[-0.02em]">
            My Positions
          </h3>

          {/* Eye Icon Button (Toggles Balance Masking) */}
          <button
            type="button"
            onClick={() => setIsMasked((prev) => !prev)}
            className="w-8 h-8 rounded-full bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] flex items-center justify-center text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-[color,background-color,transform] cursor-pointer active:scale-95 v2-focus-ring"
            title={isMasked ? 'Reveal balances' : 'Hide balances'}
            aria-label="Toggle position balances visibility"
          >
            {isMasked ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>

        {/* Right: Dropdown Filters */}
        <div className="flex items-center gap-2.5">
          {/* Dropdown 1: Type Filter */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowTypeDropdown((prev) => !prev)
                setShowStatusDropdown(false)
              }}
              className="flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] transition-colors cursor-pointer v2-focus-ring"
            >
              <span>{typeFilter === 'All' ? 'All Types' : typeFilter}</span>
              <ChevronDown
                size={13}
                className={`transition-transform duration-200 text-[var(--v2-ink-muted)] ${showTypeDropdown ? 'rotate-180' : ''}`}
              />
            </button>

            {showTypeDropdown && (
              <div className="absolute right-0 top-full mt-1.5 min-w-[136px] p-1.5 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-lg z-30 flex flex-col gap-0.5">
                {(['All', 'Liquidity', 'Vaults'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setTypeFilter(t)
                      setShowTypeDropdown(false)
                    }}
                    className={`w-full text-left px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center justify-between cursor-pointer v2-focus-ring ${
                      typeFilter === t ? 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]' : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)]'
                    }`}
                  >
                    <span>{t === 'All' ? 'All Types' : t}</span>
                    {typeFilter === t && <Check size={12} className="text-[var(--v2-accent)]" />}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Dropdown 2: Status Filter */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowStatusDropdown((prev) => !prev)
                setShowTypeDropdown(false)
              }}
              className="flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] transition-colors cursor-pointer v2-focus-ring"
            >
              <span>{statusFilter === 'All' ? 'All Statuses' : statusFilter}</span>
              <ChevronDown
                size={13}
                className={`transition-transform duration-200 text-[var(--v2-ink-muted)] ${showStatusDropdown ? 'rotate-180' : ''}`}
              />
            </button>

            {showStatusDropdown && (
              <div className="absolute right-0 top-full mt-1.5 min-w-[144px] p-1.5 rounded-xl bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-lg z-30 flex flex-col gap-0.5">
                {(['All', 'Active', 'In Range'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setStatusFilter(s)
                      setShowStatusDropdown(false)
                    }}
                    className={`w-full text-left px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center justify-between cursor-pointer v2-focus-ring ${
                      statusFilter === s ? 'bg-[var(--v2-accent-soft)] text-[var(--v2-accent-hover)]' : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] hover:bg-[var(--v2-surface-subtle)]'
                    }`}
                  >
                    <span>{s === 'All' ? 'All Statuses' : s}</span>
                    {statusFilter === s && <Check size={12} className="text-[var(--v2-accent)]" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Real Positions Cards Grid ── */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6 items-stretch">
        {displayedPositions.map((pos) => (
          <PositionCard
            key={pos.id}
            position={pos}
            isMasked={isMasked}
            onClaim={onClaim}
            onAddLiquidity={onAddLiquidity}
            onRemoveLiquidity={onRemoveLiquidity}
            isClaiming={isClaiming}
            claimingPoolId={claimingPoolId}
          />
        ))}
      </div>

      {/* Empty State only when user has positions, but none match the current filter */}
      {displayedPositions.length === 0 && (
        <div className="meridian-glass-quiet p-8 rounded-2xl text-center flex flex-col items-center justify-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] flex items-center justify-center">
            <Layers size={20} />
          </div>
          <h4 className="text-sm font-semibold text-[var(--v2-ink)]">No Positions Match Filter</h4>
          <p className="text-xs text-[var(--v2-ink-muted)] max-w-sm">
            You have active positions, but none match the current "{typeFilter}" or "{statusFilter}" filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setTypeFilter('All')
              setStatusFilter('All')
            }}
            className="mt-1 px-4 py-2 rounded-full text-xs font-semibold text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] border border-[var(--v2-border-strong)] hover:bg-[var(--v2-accent-soft)] transition-colors cursor-pointer v2-focus-ring"
          >
            Reset Filters
          </button>
        </div>
      )}
    </div>
  )
}

export default MyPositionsSection
