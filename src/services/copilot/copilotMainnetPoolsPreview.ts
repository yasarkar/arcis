// Browser-only live data enricher for Ask Arco Mainnet Earn & Borrow preview cards.
// Strictly read-only: signing, MorphoConsent, and Health Factor checks stay in the Pools modals.
import type { CopilotActionPayload } from '../../types/marketplace'
import type { PortfolioSnapshot } from '../portfolioContextService'
import { fetchEarnVaults, fetchEarnPositionsOnchain, type EarnVault } from '../earnService'
import { fetchBorrowMarkets, fetchBorrowLoans, type BorrowMarket } from '../borrowService'
import { fetchAaveUserPositions } from '../aaveV4Service'
import { formatUnits } from 'viem'
import { getLiveTokenPrices } from '../tokenPriceService'
import { estimateNativeGasReserveWei } from '../gasReserve'
import { formatFeeDecimals } from '../../utils/tokenUtils'
import { sameToken, tokenLabel } from '../../utils/copilotLending'
import { impersonatesToken, registeredTokenPrice } from '../../config/tokenIdentity'
import { marketTrust } from '../marketTrust'
import {
  formatAssetAmount,
  formatCollateralFactorRange,
  formatRatePct,
} from '../../components/pools/mainnet/poolFormatting'

const EARN_GAS_TIMEOUT_MS = 4_000

async function estimateEarnGasLabel(mode: 'deposit' | 'withdraw'): Promise<string | undefined> {
  let timer: ReturnType<typeof setTimeout>
  try {
    const estimate = await Promise.race([
      estimateNativeGasReserveWei({
        chainKey: 'Arc',
        speedTier: 'standard',
        gasLimit: mode === 'deposit' ? 240000n : 260000n,
      }),
      new Promise<null>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Earn gas estimate timed out.')), EARN_GAS_TIMEOUT_MS)
      }),
    ]).finally(() => clearTimeout(timer))
    if (!estimate) return undefined
    const amount = Number(formatUnits(estimate.reserveWei, estimate.nativeDecimals))
    if (!Number.isFinite(amount) || amount <= 0) return undefined
    return amount < 0.0001
      ? `< 0.0001 ${estimate.nativeSymbol}`
      : `~${formatFeeDecimals(amount)} ${estimate.nativeSymbol}`
  } catch (err) {
    console.warn('Earn network fee estimate unavailable:', err)
    return undefined
  }
}

function normalizeProtocol(raw?: string): string {
  return String(raw || '').trim().toUpperCase()
}

export interface EarnVaultOption {
  targetId: string
  name: string
  protocol: string
  asset: string
  curatorName?: string
  curatorVerified?: boolean
  apyPct?: number
  nativeApyPct?: number
  rewardSharePct?: number
  totalDepositsUsd?: number
  availableLiquidityUsd?: number
  performanceFeePct?: number
  circleGuarded?: boolean
  warnings?: string[]
}

const GENERIC_VAULT_WORDS = new Set([
  'aave', 'morpho', 'veda', 'dao', 'curator', 'vault', 'pool', 'earn', 'yield',
  'usdc', 'eurc', 'weth', 'eth', 'cirbtc', 'btc', 'wbtc', 'usdt', 'dai', 'arc',
])

function foldVaultText(text: string): string {
  return text
    .replace(/İ/g, 'i')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function matchEarnVaultsByPrompt(vaults: EarnVault[], promptText?: string): EarnVault[] {
  const foldedPrompt = promptText ? foldVaultText(promptText) : ''
  if (!foldedPrompt) return vaults
  const haystack = ` ${foldedPrompt} `

  // 1. Exact full vault name (or multi-word name without its asset ticker); longest match wins.
  const nameMatches = vaults.flatMap((vault) => {
    const full = foldVaultText(vault.name)
    if (!full) return []
    if (haystack.includes(` ${full} `)) return [{ vault, len: full.length }]
    const asset = foldVaultText(vault.asset)
    const stripped = full
      .split(' ')
      .filter((word) => word !== asset)
      .join(' ')
    if (stripped && stripped.includes(' ') && haystack.includes(` ${stripped} `)) {
      return [{ vault, len: stripped.length }]
    }
    return []
  })
  if (nameMatches.length > 0) {
    const maxLen = Math.max(...nameMatches.map((m) => m.len))
    return nameMatches.filter((m) => m.len === maxLen).map((m) => m.vault)
  }

  // 2. Distinctive curator match (ignores protocol/generic words like "Aave DAO" or "Veda Curator").
  const curatorMatches = vaults.filter((vault) => {
    const curatorWords = foldVaultText(vault.curatorName || '')
      .split(' ')
      .filter((word) => word.length >= 3 && !GENERIC_VAULT_WORDS.has(word))
    if (curatorWords.length === 0) return false
    return haystack.includes(` ${curatorWords.join(' ')} `)
  })
  if (curatorMatches.length > 0) return curatorMatches

  return vaults
}

export function selectEligibleEarnVaults(
  vaults: EarnVault[],
  options: { asset?: string; protocol?: string; targetId?: string; userPrompt?: string }
): EarnVault[] {
  const genuine = vaults.filter(v => !impersonatesToken({ symbol: v.asset, address: v.assetAddress }))
  const eligible = genuine.filter(v => v.canSupply !== false && ['active', 'low_liquidity'].includes(v.status.toLowerCase()))
  const pool = eligible.length > 0 ? eligible : genuine
  if (pool.length === 0) return []

  const targetLower = options.targetId?.trim().toLowerCase()
  if (targetLower) {
    const exact = pool.find(
      (v) =>
        v.vaultAddress.toLowerCase() === targetLower ||
        v.id?.toLowerCase() === targetLower ||
        v.aaveReserveId?.toLowerCase() === targetLower
    )
    if (exact) return [exact]
  }

  // A token or protocol the user named is never swapped for another one: "1 WETH" must not become "1 USDC".
  const protocolUpper = options.protocol ? normalizeProtocol(options.protocol) : ''
  const filtered = pool
    .filter((v) => !options.asset || sameToken(v.asset, options.asset))
    .filter((v) => !protocolUpper || normalizeProtocol(v.protocol) === protocolUpper)
  const matched = matchEarnVaultsByPrompt(filtered, options.userPrompt)
  return matched.sort((a, b) => (b.currentApy || 0) - (a.currentApy || 0))
}

export function selectBestEarnVault(
  vaults: EarnVault[],
  options: { asset?: string; protocol?: string; targetId?: string }
): EarnVault | undefined {
  return selectEligibleEarnVaults(vaults, options)[0]
}

export function acceptsCollateral(market: BorrowMarket, symbol: string): boolean {
  const options = market.collateralAssets?.length ? market.collateralAssets : [market.collateralAsset]
  return options.some((option) => sameToken(option.symbol, symbol) && (option as { canSupply?: boolean }).canSupply !== false)
}

const PROTOCOL_NAMES: Record<string, string> = { AAVE: 'Aave V4', MORPHO: 'Morpho', VEDA: 'Veda' }
const protocolName = (protocol?: string) => PROTOCOL_NAMES[normalizeProtocol(protocol)] ?? 'Arc Mainnet'
const symbolList = (symbols: string[]) => [...new Set(symbols.map(tokenLabel))].sort().join(', ')

type PreviewResult = { ok: true; actionPayload: CopilotActionPayload } | { ok: false; error: string; message?: string }
/** Not a failure: the user has to choose, so the reply is shown as it is. */
const ask = (message: string): PreviewResult => ({ ok: false, error: message, message })

interface HeldPosition { targetId: string; name: string; protocol: string; asset: string; assetAddress: string; formatted?: string; apyPct?: number; circleGuarded?: boolean }

/** What the wallet can take out. Throws when a balance could not be read: unknown is not "nothing". */
async function heldPositions(walletAddress: string, vaults: EarnVault[], protocol: string, onlyCollateral: boolean): Promise<HeldPosition[]> {
  const held: HeldPosition[] = []
  if (!protocol || protocol === 'AAVE') {
    const { supplies } = await fetchAaveUserPositions(walletAddress)
    for (const supply of supplies) {
      if (!(supply.balance > 0) || (onlyCollateral && !supply.isCollateral)) continue
      const hubLower = supply.hubAddress?.toLowerCase()
      const assetLower = supply.assetAddress?.toLowerCase()
      const vault =
        vaults.find((v) => v.aaveReserveId === supply.reserveId) ??
        (hubLower && assetLower
          ? vaults.find(
              (v) =>
                v.protocol.toUpperCase() === 'AAVE' &&
                v.vaultAddress.toLowerCase() === hubLower &&
                v.assetAddress.toLowerCase() === assetLower
            )
          : undefined)
      held.push({
        targetId: supply.reserveId, name: `${supply.spokeName} ${supply.symbol}`, protocol: 'AAVE', asset: supply.symbol, assetAddress: supply.assetAddress,
        formatted: supply.balanceFormatted,
        ...(vault && Number.isFinite(vault.currentApy) ? { apyPct: Number((vault.currentApy * 100).toFixed(2)) } : {}),
        ...(vault && (vault.circleGuarded || vault.circleSentinel) ? { circleGuarded: true } : {}),
      })
    }
  }
  if (!onlyCollateral && protocol !== 'AAVE') {
    const shareVaults = vaults.filter((v) => (protocol ? normalizeProtocol(v.protocol) === protocol : normalizeProtocol(v.protocol) !== 'AAVE'))
    const positions = await fetchEarnPositionsOnchain(walletAddress, shareVaults)
    if (positions.failedVaults?.length) throw new Error('Vault positions could not be read.')
    for (const vault of shareVaults) {
      const position = positions[vault.vaultAddress.toLowerCase()]
      if (!position || position.sharesRaw === 0n || position.assetsNumber === 0) continue
      held.push({
        targetId: vault.id ?? vault.vaultAddress, name: vault.name, protocol: vault.protocol, asset: vault.asset, assetAddress: vault.assetAddress,
        apyPct: Number((vault.currentApy * 100).toFixed(2)),
        ...(vault.circleGuarded || vault.circleSentinel ? { circleGuarded: true } : {}),
        // Veda shares cannot be converted here, so its size stays unknown.
        ...(position.assetsNumber !== null ? { formatted: position.assetsFormatted } : {}),
      })
    }
  }
  return held
}

async function withdrawPreview(actionPayload: CopilotActionPayload, vaults: EarnVault[], walletAddress?: string): Promise<PreviewResult> {
  const data = actionPayload.data || {}
  const onlyCollateral = Boolean(data.onlyCollateral)
  const protocol = normalizeProtocol(data.protocol)
  if (!/^0x[a-fA-F0-9]{40}$/.test(walletAddress || '')) {
    return ask('<strong>Connect a wallet first.</strong>\n\nA withdrawal starts from your own position, so Ask Arco has to read it.')
  }
  let held: HeldPosition[]
  try {
    held = await heldPositions(walletAddress!, vaults, protocol, onlyCollateral)
  } catch (error) {
    console.warn('Mainnet positions unavailable for the withdrawal preview:', error)
    return ask('<strong>Your positions could not be read.</strong>\n\nNo preview was opened. Try again shortly, or open the position in the Earn & Borrow tab.')
  }
  const matches = held.filter((position) => !data.asset || sameToken(position.asset, data.asset))
  if (matches.length === 0) {
    const others = held.length ? `\n\nYou hold there: ${symbolList(held.map((position) => position.asset))}.` : ''
    const place = protocolName(protocol)
    if (onlyCollateral) return ask((data.asset ? `<strong>No ${data.asset} collateral found on ${place}.</strong>` : `<strong>You have no collateral on ${place}.</strong>`) + others)
    return ask((data.asset ? `<strong>No ${data.asset} deposit found on ${place}.</strong>` : `<strong>You have no deposit on ${place}.</strong>`) + others)
  }
  if (matches.length > 1) {
    return ask(`<strong>Which position?</strong>\n\nSeveral match: ${matches.map((position) => `${position.name} (${protocolName(position.protocol)})`).join(', ')}. Name the token and the protocol, or choose it in the Earn & Borrow tab.`)
  }
  const [position] = matches
  const networkFeeLabel = await estimateEarnGasLabel('withdraw')
  return {
    ok: true,
    actionPayload: {
      ...actionPayload,
      title: `Earn Preview: ${position.name}`,
      data: {
        ...data, subTab: 'earn', mode: 'withdraw', targetId: position.targetId, vaultName: position.name, protocol: position.protocol, asset: position.asset, assetAddress: position.assetAddress,
        networkMode: 'mainnet',
        ...(position.formatted ? { positionFormatted: position.formatted } : {}),
        ...(position.apyPct !== undefined ? { apyPct: position.apyPct } : {}),
        ...(position.circleGuarded ? { circleGuarded: true } : {}),
        ...(networkFeeLabel ? { networkFeeLabel } : {}),
      },
    },
  }
}

/** Collateral only helps the loan on the same Aave spoke, so an open loan decides the market. */
async function collateralPreview(actionPayload: CopilotActionPayload, markets: BorrowMarket[], walletAddress?: string): Promise<PreviewResult> {
  const data = actionPayload.data || {}
  const aave = markets.filter((m) => normalizeProtocol(m.protocol) === 'AAVE' && m.canBorrow !== false)
  const named: string | undefined = data.collateral
  let candidates = aave
  let spokeOfLoan: string | undefined
  if (/^0x[a-fA-F0-9]{40}$/.test(walletAddress || '')) {
    try {
      const { borrows } = await fetchAaveUserPositions(walletAddress!)
      const loans = borrows.filter((loan) => loan.debt > 0)
      const spokes = new Map(loans.map((loan) => [loan.spokeAddress.toLowerCase(), loan.spokeName]))
      if (spokes.size > 1) {
        return ask(`<strong>Which loan?</strong>\n\nYou have Aave loans on several spokes: ${[...spokes.values()].join(', ')}. Choose the loan in the Earn & Borrow tab.`)
      }
      if (loans.length > 0) {
        spokeOfLoan = loans[0].spokeName
        candidates = aave.filter((m) => loans.some((loan) => loan.marketId === m.marketId))
      }
    } catch (error) {
      console.warn('Aave loans unavailable for the collateral preview:', error)
      return ask('<strong>Your positions could not be read.</strong>\n\nNo preview was opened. Try again shortly, or open the position in the Earn & Borrow tab.')
    }
  }
  // Without a loan any market of the spoke takes the same collateral, so the usual loan token is offered first.
  const market = (spokeOfLoan ? undefined : selectBestBorrowMarket(candidates, { collateral: named, asset: 'USDC' }))
    ?? selectBestBorrowMarket(candidates, { collateral: named })
  if (!market) {
    const offered = candidates
      .flatMap((m) => (m.collateralAssets?.length ? m.collateralAssets.filter((c) => c.canSupply !== false) : [m.collateralAsset]))
      .map((option) => option.symbol)
    const accepted = offered.length ? `\n\nIt takes: ${symbolList(offered)}.` : ''
    if (!named) return ask('<strong>Aave V4 takes no more collateral for this right now.</strong>')
    return ask(spokeOfLoan
      ? `<strong>Aave V4 does not take ${named} on the ${spokeOfLoan} spoke, where your loan is.</strong>${accepted}`
      : `<strong>Aave V4 does not take ${named} as collateral right now.</strong>${accepted}`)
  }
  const selectableCollaterals = market.collateralAssets?.length
    ? market.collateralAssets.filter((c) => c.canSupply !== false)
    : [market.collateralAsset]
  const liquidityFormatted = Number.isFinite(market.liquidityAmount)
    ? formatAssetAmount(market.liquidityAmount, market.loanAsset.symbol)
    : market.liquidityFormatted
  return {
    ok: true,
    actionPayload: {
      ...actionPayload,
      title: named ? `Add Collateral: ${named}` : 'Add Collateral',
      data: {
        ...data, subTab: 'borrow', mode: 'borrow', targetId: market.marketId, protocol: market.protocol, asset: market.loanAsset.symbol, networkMode: 'mainnet',
        ...(market.spokeName ? { spokeName: market.spokeName } : {}), liquidityFormatted,
        ...(Number.isFinite(market.borrowApy) ? { borrowAprPct: Number((market.borrowApy * 100).toFixed(2)) } : {}),
        acceptedCollateral: symbolList(selectableCollaterals.map((option) => option.symbol)),
      },
    },
  }
}

export function selectBestBorrowMarket(
  markets: BorrowMarket[],
  options: { asset?: string; collateral?: string; protocol?: string; targetId?: string; repay?: boolean }
): BorrowMarket | undefined {
  // A debt can be repaid in any market, but a new loan is only offered where the Borrow window allows one.
  const open = options.repay ? markets : markets.filter((m) => !marketTrust(m).blocked)
  const eligible = open.filter((m) => m.canBorrow !== false)
  const pool = eligible.length > 0 ? eligible : open
  if (pool.length === 0) return undefined

  const targetLower = options.targetId?.trim().toLowerCase()
  if (targetLower) {
    const exact = pool.find(
      (m) =>
        m.marketId.toLowerCase() === targetLower ||
        m.aaveReserveId?.toLowerCase() === targetLower
    )
    if (exact) return exact
  }

  const protocolUpper = options.protocol ? normalizeProtocol(options.protocol) : ''
  const filtered = pool
    .filter((m) => !options.asset || sameToken(m.loanAsset.symbol, options.asset))
    .filter((m) => !options.collateral || acceptsCollateral(m, options.collateral))
    .filter((m) => !protocolUpper || normalizeProtocol(m.protocol) === protocolUpper)

  return [...filtered].sort((a, b) => (Number.isFinite(a.borrowApy) ? a.borrowApy : Infinity) - (Number.isFinite(b.borrowApy) ? b.borrowApy : Infinity))[0]
}

export async function attachMainnetPoolsPreview(
  actionPayload: CopilotActionPayload,
  walletAddress?: string,
  userPrompt?: string
): Promise<PreviewResult> {
  const data = actionPayload.data || {}
  const amountNum = Number(data.amount)
  const amountStr =
    typeof data.amountDecimal === 'string' && /^\d+(\.\d+)?$/.test(data.amountDecimal)
      ? data.amountDecimal
      : Number.isFinite(amountNum) && amountNum > 0
        ? String(amountNum)
        : undefined

  try {
    if (actionPayload.type === 'interactive_earn_preview') {
      const vaults = await fetchEarnVaults('Arc')
      if (data.mode === 'withdraw') return await withdrawPreview(actionPayload, vaults, walletAddress)
      const candidates = selectEligibleEarnVaults(vaults, {
        asset: data.asset,
        protocol: data.protocol,
        targetId: data.targetId,
        userPrompt,
      })
      const vault = candidates[0]
      if (!vault && vaults.length > 0) {
        const offered = vaults.filter((v) => v.canSupply !== false && (!data.protocol || normalizeProtocol(v.protocol) === normalizeProtocol(data.protocol)))
        if (!data.asset) return ask(`<strong>${protocolName(data.protocol)} takes no deposits right now.</strong>`)
        return ask(`<strong>${protocolName(data.protocol)} takes no ${data.asset} deposits right now.</strong>${offered.length ? `\n\nIt takes: ${symbolList(offered.map((v) => v.asset))}.` : ''}`)
      }
      if (!vault) {
        return { ok: false, error: 'No live Earn vaults are currently available on Arc Mainnet.' }
      }
      const [prices, networkFeeLabel] = await Promise.all([
        getLiveTokenPrices('Arc').catch(() => ({} as Record<string, number>)),
        candidates.length === 1 ? estimateEarnGasLabel('deposit') : Promise.resolve(undefined),
      ])
      const priceFor = (item: EarnVault) =>
        item.assetPriceUsd ?? registeredTokenPrice(item.assetAddress, prices) ?? Number.NaN
      const toOption = (item: EarnVault): EarnVaultOption => {
        const itemPrice = priceFor(item)
        const itemNativeApy = item.protocol === 'AAVE' ? item.currentApy : item.nativeApy
        return {
          targetId: item.aaveReserveId ?? item.id ?? item.vaultAddress,
          name: item.name,
          protocol: item.protocol,
          asset: item.asset,
          ...(item.curatorName ? { curatorName: item.curatorName } : {}),
          ...(item.curatorVerified ? { curatorVerified: true } : {}),
          ...(Number.isFinite(item.currentApy) ? { apyPct: Number((item.currentApy * 100).toFixed(2)) } : {}),
          ...(itemNativeApy != null && Number.isFinite(itemNativeApy) ? { nativeApyPct: Number((itemNativeApy * 100).toFixed(2)) } : {}),
          ...(item.rewardShare != null && Number.isFinite(item.rewardShare) ? { rewardSharePct: Number((item.rewardShare * 100).toFixed(1)) } : {}),
          ...(itemPrice > 0 && Number.isFinite(item.totalDeposits) ? { totalDepositsUsd: item.totalDeposits * itemPrice } : {}),
          ...(itemPrice > 0 && Number.isFinite(item.availableLiquidity) ? { availableLiquidityUsd: item.availableLiquidity * itemPrice } : {}),
          ...(item.performanceFee != null && Number.isFinite(item.performanceFee) ? { performanceFeePct: Number((item.performanceFee * 100).toFixed(2)) } : {}),
          ...(item.circleGuarded || item.circleSentinel ? { circleGuarded: true } : {}),
          ...(item.warnings?.length ? { warnings: item.warnings } : {}),
        }
      }
      const vaultOptions = candidates.length > 1 ? candidates.map(toOption) : undefined
      const price = priceFor(vault)
      const apyPct = Number.isFinite(vault.currentApy) ? Number((vault.currentApy * 100).toFixed(2)) : undefined
      const nativeApy = vault.protocol === 'AAVE' ? vault.currentApy : vault.nativeApy
      const estYearly =
        amountNum > 0 && nativeApy != null && Number.isFinite(nativeApy)
          ? amountNum * nativeApy
          : undefined
      return {
        ok: true,
        actionPayload: {
          ...actionPayload,
          title: vaultOptions ? `Choose ${tokenLabel(vault.asset)} Earn Vault` : `Earn Preview: ${vault.name}`,
          data: {
            ...data,
            subTab: 'earn',
            mode: 'deposit',
            targetId: vault.aaveReserveId ?? vault.id ?? vault.vaultAddress,
            vaultName: vault.name,
            protocol: vault.protocol,
            asset: vault.asset,
            assetAddress: vault.assetAddress,
            ...(apyPct !== undefined ? { apyPct } : {}),
            ...(price > 0 ? { assetPriceUsd: price } : {}),
            totalDepositsUsd: price > 0 && Number.isFinite(vault.totalDeposits) ? vault.totalDeposits * price : undefined,
            availableLiquidityUsd: price > 0 && Number.isFinite(vault.availableLiquidity) ? vault.availableLiquidity * price : undefined,
            nativeApyPct: nativeApy != null && Number.isFinite(nativeApy) ? nativeApy * 100 : undefined,
            rewardSharePct: vault.rewardShare != null && Number.isFinite(vault.rewardShare) ? vault.rewardShare * 100 : undefined,
            estimatedYieldYearly: undefined,
            ...(vaultOptions ? { vaultOptions } : {}),
            ...(vault.circleGuarded || vault.circleSentinel ? { circleGuarded: true } : {}),
            ...(networkFeeLabel ? { networkFeeLabel } : {}),
            ...(Number.isFinite(amountNum) && amountNum > 0 ? { amount: amountNum } : {}),
            ...(amountStr ? { amountDecimal: amountStr } : {}),
            ...(estYearly !== undefined ? { estimatedYieldYearly: estYearly } : {}),
            networkMode: 'mainnet',
          },
        },
      }
    }

    if (actionPayload.type === 'interactive_borrow_preview') {
      const markets = await fetchBorrowMarkets('Arc')
      if (data.addsCollateral) return await collateralPreview(actionPayload, markets, walletAddress)
      const market = selectBestBorrowMarket(markets, {
        asset: data.asset,
        collateral: data.collateral,
        protocol: data.protocol,
        targetId: data.targetId,
        repay: data.mode === 'repay',
      })
      if (!market && markets.length > 0) {
        const offered = markets.filter((m) => !data.protocol || normalizeProtocol(m.protocol) === normalizeProtocol(data.protocol))
        const pair = [data.collateral, data.asset].filter(Boolean).join(' / ')
        if (!pair) return ask(`<strong>${protocolName(data.protocol)} gives no loans right now.</strong>`)
        return ask(`<strong>${protocolName(data.protocol)} has no ${pair} loan right now.</strong>${offered.length ? `\n\nIt lends: ${symbolList(offered.map((m) => m.loanAsset.symbol))}.` : ''}`)
      }
      if (!market) {
        return { ok: false, error: 'No live Borrow markets are currently available on Arc Mainnet.' }
      }
      const borrowAprPct = Number.isFinite(market.borrowApy) ? Number((market.borrowApy * 100).toFixed(2)) : undefined
      const isAaveMarket = normalizeProtocol(market.protocol) === 'AAVE'
      const aaveCollaterals =
        isAaveMarket && market.collateralAssets?.length
          ? market.collateralAssets.filter((c) => c.canSupply !== false)
          : []
      // The collateral the user named is shown, not the first one the market lists.
      const option = data.collateral
        ? (aaveCollaterals.length ? aaveCollaterals : market.collateralAssets)?.find((c) =>
            sameToken(c.symbol, data.collateral)
          )
        : undefined
      const collateral = option?.symbol ?? aaveCollaterals[0]?.symbol ?? market.collateralAsset.symbol
      const isPrimary = sameToken(collateral, market.collateralAsset.symbol)
      const cfRangeLabel = isAaveMarket
        ? option?.collateralFactor != null && Number.isFinite(option.collateralFactor) && option.collateralFactor > 0
          ? formatRatePct(option.collateralFactor, 2)
          : aaveCollaterals.some(
                (c) => typeof c.collateralFactor === 'number' && Number.isFinite(c.collateralFactor) && c.collateralFactor > 0
              )
            ? formatCollateralFactorRange(aaveCollaterals)
            : undefined
        : undefined
      const lltvPct =
        !cfRangeLabel && isPrimary && market.lltv != null && Number.isFinite(market.lltv)
          ? Number((market.lltv * 100).toFixed(2))
          : undefined
      const liquidityFormatted = Number.isFinite(market.liquidityAmount)
        ? formatAssetAmount(market.liquidityAmount, market.loanAsset.symbol)
        : market.liquidityFormatted
      return {
        ok: true,
        actionPayload: {
          ...actionPayload,
          title: `Borrow Preview: ${collateral} / ${market.loanAsset.symbol}`,
          data: {
            ...data,
            subTab: 'borrow',
            mode: data.mode === 'repay' ? 'repay' : 'borrow',
            targetId: market.marketId,
            protocol: market.protocol,
            asset: market.loanAsset.symbol,
            collateral,
            ...(data.collateral ? { namesCollateral: true } : {}),
            ...(borrowAprPct !== undefined ? { borrowAprPct } : {}),
            ...(cfRangeLabel ? { cfRangeLabel } : {}),
            ...(lltvPct !== undefined ? { lltvPct } : {}),
            liquidityFormatted,
            ...(Number.isFinite(amountNum) && amountNum > 0 ? { amount: amountNum } : {}),
            ...(amountStr ? { amountDecimal: amountStr } : {}),
            networkMode: 'mainnet',
          },
        },
      }
    }

    return { ok: true, actionPayload }
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Unable to load live Arc Mainnet Earn/Borrow data right now.',
    }
  }
}

/**
 * Enriches a Mainnet portfolio snapshot with live Earn/Borrow position totals.
 * Lives outside portfolioContextService.ts so api/** (tsconfig.api.json NodeNext)
 * does not pull in browser-only earnService/borrowService modules. Soft-fails on errors.
 */
export async function enrichMainnetPortfolioSummary(
  snapshot: PortfolioSnapshot,
  walletAddress?: string
): Promise<PortfolioSnapshot> {
  const addr = (walletAddress || snapshot.walletAddress || '').trim()
  if (!addr || !/^0x[a-fA-F0-9]{40}$/.test(addr)) return snapshot

  const tokenPrices = await getLiveTokenPrices('Arc').catch(() => ({} as Record<string, number>))
  const priceForToken = (address?: string | null, knownUsd?: number | null) => {
    const price = knownUsd ?? registeredTokenPrice(address, tokenPrices)
    return price !== null && Number.isFinite(price) && price > 0 ? price : NaN
  }

  const [shareEarn, morphoLoans, aavePositions] = await Promise.all([
    fetchEarnVaults('Arc')
      .then(async (vaults) => {
        const positions = await fetchEarnPositionsOnchain(addr, vaults)
        return { vaults, positions }
      })
      .catch(() => null),
    fetchBorrowLoans(addr, 'Arc').catch(() => null),
    fetchAaveUserPositions(addr).catch(() => null),
  ])

  const earnSummary = (() => {
    if (!shareEarn && !aavePositions) return null
    let totalUsd = 0
    let count = 0
    let hasIncompleteUsd = !shareEarn || !aavePositions
    let hasUnreadableVaultCheck = !shareEarn

    if (shareEarn) {
      const { vaults, positions } = shareEarn
      const failedSet = new Set((positions.failedVaults ?? []).map((a) => a.toLowerCase()))
      for (const v of vaults) {
        if (normalizeProtocol(v.protocol) === 'AAVE') continue
        const addrLower = v.vaultAddress.toLowerCase()
        const pos = positions[addrLower]
        const hasPositiveShares = typeof pos?.sharesRaw === 'bigint' && pos.sharesRaw > 0n
        if (pos && (hasPositiveShares || (pos.assetsNumber !== null && pos.assetsNumber > 0))) {
          count += 1
          if (pos.assetsNumber !== null && pos.assetsNumber > 0) {
            totalUsd += pos.assetsNumber * priceForToken(v.assetAddress, v.assetPriceUsd)
          } else {
            // Preserve position count when a Veda share cannot be valued without a wallet provider.
            hasIncompleteUsd = true
          }
        } else if (failedSet.has(addrLower)) {
          hasIncompleteUsd = true
          hasUnreadableVaultCheck = true
        }
      }
    }

    if (aavePositions) {
      for (const s of aavePositions.supplies ?? []) {
        if (!(s.balance > 0)) continue
        count += 1
        const usd =
          s.balanceUsd !== null && Number.isFinite(s.balanceUsd)
            ? s.balanceUsd
            : s.balance * priceForToken(s.assetAddress, null)
        totalUsd += usd
      }
    }

    if (count === 0 && (hasUnreadableVaultCheck || !aavePositions)) return null
    return {
      totalUsd: !hasIncompleteUsd && Number.isFinite(totalUsd) ? Number(totalUsd.toFixed(2)) : undefined,
      count,
    }
  })()

  const borrowSummary = (() => {
    if (!morphoLoans && !aavePositions) return null
    let totalUsd = 0
    let count = 0
    let lowestHf: number | null = null
    const morphoPartial = Boolean(!morphoLoans || morphoLoans.partial)
    let hasIncompleteUsd = morphoPartial || !aavePositions

    if (morphoLoans) {
      for (const loan of morphoLoans) {
        if (loan.status !== 'active') continue
        count += 1
        if (loan.borrowedNumber === null) {
          hasIncompleteUsd = true
        } else if (loan.borrowedNumber > 0) {
          totalUsd += loan.borrowedNumber * priceForToken(loan.loanAssetAddress, loan.loanPriceUsd)
        }
        if (typeof loan.healthFactor === 'number' && Number.isFinite(loan.healthFactor)) {
          lowestHf = lowestHf === null ? loan.healthFactor : Math.min(lowestHf, loan.healthFactor)
        }
      }
    }

    if (aavePositions) {
      const activeSpokes = new Set<string>()
      for (const b of aavePositions.borrows ?? []) {
        if (!(b.debt > 0)) continue
        count += 1
        activeSpokes.add(b.spokeAddress.toLowerCase())
        const usd =
          b.debtUsd !== null && Number.isFinite(b.debtUsd)
            ? b.debtUsd
            : b.debt * priceForToken(b.assetAddress, null)
        totalUsd += usd
      }
      for (const [spokeKey, spokePos] of Object.entries(aavePositions.spokePositions ?? {})) {
        if (!activeSpokes.has(spokeKey.toLowerCase())) continue
        const hf = spokePos?.healthFactor
        if (typeof hf === 'number' && Number.isFinite(hf)) {
          lowestHf = lowestHf === null ? hf : Math.min(lowestHf, hf)
        }
      }
    }

    if (count === 0 && (morphoPartial || !aavePositions)) return null
    return {
      totalUsd: !hasIncompleteUsd && Number.isFinite(totalUsd) ? Number(totalUsd.toFixed(2)) : undefined,
      count,
      lowestHf,
    }
  })()

  return {
    ...snapshot,
    ...(earnSummary && {
      mainnetEarnTotalUsd: earnSummary.totalUsd,
      mainnetEarnPositionCount: earnSummary.count,
    }),
    ...(borrowSummary && {
      mainnetBorrowTotalUsd: borrowSummary.totalUsd,
      mainnetBorrowLoanCount: borrowSummary.count,
      mainnetLowestHealthFactor: borrowSummary.lowestHf,
    }),
  }
}
