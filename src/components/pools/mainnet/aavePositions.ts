import type { AaveUserBorrow, AaveUserSupply } from '../../../services/aaveV4Service'
import type { EarnVault } from '../../../services/earnService'
import type { BorrowMarket } from '../../../services/borrowService'

export function aaveSupplyVault(aavePos: AaveUserSupply, vaults: EarnVault[]): EarnVault {
  const assetLower = aavePos.assetAddress.toLowerCase()
  const spokeLower = aavePos.spokeAddress.toLowerCase()
  const hubLower = aavePos.hubAddress?.toLowerCase()
  // Secondary spokes (e.g. Forex EURC) share Hub metrics with the primary Hub catalog vault.
  const catalog = vaults.find(v => v.aaveReserveId === aavePos.reserveId &&
    v.spokeAddress?.toLowerCase() === spokeLower &&
    v.assetAddress.toLowerCase() === assetLower) ??
    (hubLower ? vaults.find(v => v.protocol.toUpperCase() === 'AAVE' &&
      v.vaultAddress.toLowerCase() === hubLower &&
      v.assetAddress.toLowerCase() === assetLower) : undefined)
  return {
    ...catalog,
    id: `aave:5042:${aavePos.reserveId}`,
    vaultAddress: (catalog?.vaultAddress ?? aavePos.spokeAddress) as EarnVault['vaultAddress'],
    name: `${aavePos.spokeName} ${aavePos.symbol}`, chain: 'Arc', protocol: 'AAVE',
    asset: aavePos.symbol, assetAddress: aavePos.assetAddress, assetDecimals: aavePos.decimals,
    aaveReserveId: aavePos.reserveId, spokeName: aavePos.spokeName, spokeAddress: aavePos.spokeAddress,
    canSupply: aavePos.canSupply, canWithdraw: aavePos.canWithdraw,
    currentApy: catalog?.currentApy ?? NaN, apy7d: catalog?.apy7d ?? null, apy30d: catalog?.apy30d ?? null,
    totalDeposits: catalog?.totalDeposits ?? NaN, availableLiquidity: catalog?.availableLiquidity ?? NaN,
    liquidityStatus: catalog?.liquidityStatus ?? 'unknown', performanceFee: catalog?.performanceFee ?? null,
    managementFee: catalog?.managementFee ?? null, curatorName: 'Aave DAO', curatorImage: null,
    curatorVerified: true, circleGuarded: false, circleSentinel: false, warnings: [], collateral: catalog?.collateral ?? [],
    status: 'active', asOf: catalog?.asOf ?? null, creationTimestamp: catalog?.creationTimestamp ?? null,
    idleAssets: catalog?.idleAssets ?? null, idleAllocationPct: catalog?.idleAllocationPct ?? null,
  }
}

export function aaveDebtMarket(b: AaveUserBorrow, marketById: Map<string, BorrowMarket>): BorrowMarket {
  const catalog = marketById.get(b.marketId)
  if (catalog?.spokeAddress?.toLowerCase() === b.spokeAddress.toLowerCase() &&
      catalog.loanAsset.address.toLowerCase() === b.assetAddress.toLowerCase()) {
    return { ...catalog, canBorrow: b.canBorrow !== false && catalog.canBorrow !== false }
  }
  return {
    marketId: b.marketId, aaveReserveId: b.reserveId, protocol: 'AAVE', chain: 'Arc',
    spokeName: b.spokeName, spokeAddress: b.spokeAddress, canBorrow: false,
    loanAsset: { symbol: b.symbol, address: b.assetAddress, decimals: b.decimals, priceUsd: null, logoUri: null },
    collateralAsset: { symbol: '—', address: '', decimals: 0, logoUri: null, priceUsd: null },
    collateralAssets: [], lltv: null, borrowApy: b.borrowApy ?? NaN, utilization: NaN,
    liquidityAmount: NaN, liquidityFormatted: '', totalBorrowedAmount: NaN, refreshedAt: null,
  }
}
