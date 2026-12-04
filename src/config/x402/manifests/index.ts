// src/config/x402/manifests/index.ts
// Aggregation of all official Arc AI service manifests (v2)

import type { ServiceManifest } from '../../../types/x402.js'
import { arbitrageSentinelManifest } from './arbitrageSentinel.js'
import { slippageOptimizerManifest } from './slippageOptimizer.js'
import { gatewayIndexerManifest } from './gatewayIndexer.js'
import { gatewayRouteScoutManifest } from './gatewayRouteScout.js'
import { portfolioRiskManifest } from './portfolioRisk.js'

export {
  arbitrageSentinelManifest,
  slippageOptimizerManifest,
  gatewayIndexerManifest,
  gatewayRouteScoutManifest,
  portfolioRiskManifest,
}

export const OFFICIAL_MANIFESTS: ServiceManifest[] = [
  slippageOptimizerManifest,
  arbitrageSentinelManifest,
  gatewayRouteScoutManifest,
  portfolioRiskManifest,
  gatewayIndexerManifest,
]

export function getOfficialManifestById(id: string): ServiceManifest | undefined {
  return OFFICIAL_MANIFESTS.find((m) => m.id === id)
}
