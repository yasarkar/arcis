// src/utils/reportExport.ts
// Client-side JSON & RFC-4180 CSV export helpers for paid AI Services reports.

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`
  }
  return text
}

/**
 * Converts a structured AI Service response payload into a clean, spreadsheet-friendly CSV
 * containing summary metrics, positions/pools/holdings rows, and graded risk-register items.
 */
export function buildReportCsv(serviceId: string, data: Record<string, any>): string {
  const rows: string[][] = [['Section', 'Item', 'Metric / Detail', 'Value', 'Notes']]

  // 1. Metadata & scalar summary
  rows.push(['Summary', 'Service ID', 'serviceId', serviceId, ''])
  if (data.status) rows.push(['Summary', 'Status', 'status', data.status, ''])
  if (data.address) rows.push(['Summary', 'Wallet', 'address', data.address, ''])
  if (typeof data.timeWindow === 'string') rows.push(['Summary', 'Time Window', 'timeWindow', data.timeWindow, ''])
  if (typeof data.flowDirection === 'string') {
    rows.push(['Summary', 'Flow Direction', 'flowDirection', data.flowDirection, ''])
  }
  if (typeof data.source === 'string') rows.push(['Summary', 'Source', 'source', data.source, ''])
  if (data.report && typeof data.report === 'object') {
    if (typeof data.report.reportId === 'string') {
      rows.push(['Summary', 'Report ID', 'reportId', data.report.reportId, ''])
    }
    if (typeof data.report.dataQuality?.grade === 'string') {
      rows.push([
        'Summary',
        'Data Quality Grade',
        'dataQualityGrade',
        data.report.dataQuality.grade,
        typeof data.report.dataQuality.rationale === 'string' ? data.report.dataQuality.rationale : '',
      ])
    }
    if (typeof data.report.coverage?.coveragePct === 'number') {
      rows.push([
        'Summary',
        'Coverage',
        'coveragePct',
        `${data.report.coverage.coveragePct}%`,
        typeof data.report.coverage.state === 'string' ? data.report.coverage.state : '',
      ])
    }
  }
  if (data.readAt) {
    const iso = typeof data.readAt === 'number' ? new Date(data.readAt).toISOString() : String(data.readAt)
    rows.push(['Summary', 'Read Time (UTC)', 'readAt', iso, ''])
  }

  const isGatewayFlow =
    serviceId === 'arc-cross-chain-gateway-flow-indexer' ||
    data.report?.kind === 'GATEWAY_FLOW' ||
    (data.window && typeof data.window === 'object' && 'scannedBlocks' in data.window)

  const scalarSource =
    data.measured && typeof data.measured === 'object' && !Array.isArray(data.measured)
      ? { ...data, ...data.measured }
      : data

  for (const [key, val] of Object.entries(scalarSource)) {
    if (key === 'readAt' || key === 'timestamp' || key === 'shareDecimals') continue
    if (isGatewayFlow && (key === 'ageSeconds' || key === 'requestedWindowSeconds')) continue
    if (typeof val === 'number' && Number.isFinite(val)) {
      rows.push(['Metric', key, key, String(val), ''])
    } else if (
      isGatewayFlow &&
      val === null &&
      (key === 'grossInflowUsdc' ||
        key === 'grossOutflowUsdc' ||
        key === 'netUsdcInflowUsdc' ||
        key === 'transferCount' ||
        key === 'whaleTransferCount')
    ) {
      rows.push(['Metric', key, key, 'unavailable', 'Withheld due to failed on-chain scan'])
    }
  }

  // 1b. Gateway Window Coverage (Cross-Chain Gateway Flow Monitor)
  if (isGatewayFlow && data.window && typeof data.window === 'object' && !Array.isArray(data.window)) {
    const w = data.window as Record<string, unknown>
    if (typeof w.fromBlock === 'number' && typeof w.toBlock === 'number') {
      rows.push([
        'Window Coverage',
        'Block Range',
        'fromBlock -> toBlock',
        `${w.fromBlock} -> ${w.toBlock}`,
        typeof w.scannedBlocks === 'number' ? `${w.scannedBlocks} scanned blocks` : '',
      ])
    }
    if (typeof w.coveredSeconds === 'number' && typeof w.requestedSeconds === 'number') {
      const pct = w.requestedSeconds > 0 ? `${Math.min(100, (w.coveredSeconds / w.requestedSeconds) * 100).toFixed(1)}%` : ''
      rows.push([
        'Window Coverage',
        'Time Span',
        'coveredSeconds / requestedSeconds',
        `${w.coveredSeconds}s / ${w.requestedSeconds}s`,
        `${w.partialWindow === true ? 'Partial window' : 'Full window'}${pct ? ` (${pct})` : ''}`,
      ])
    }
    if (typeof w.gapBlocks === 'number' && w.gapBlocks > 0) {
      rows.push(['Window Coverage', 'Explorer Gap', 'gapBlocks', String(w.gapBlocks), 'Unscanned blocks between explorer tip and RPC tail'])
    }
  }

  // 2. Capital Allocation Breakdown (Portfolio Auditor)
  if (data.allocationBreakdown && typeof data.allocationBreakdown === 'object' && !Array.isArray(data.allocationBreakdown)) {
    const ab = data.allocationBreakdown as Record<string, unknown>
    const fmtBreakdown = (val: unknown, suffix = '') =>
      typeof val === 'number' && Number.isFinite(val)
        ? suffix
          ? `${val}${suffix}`
          : `$${val}`
        : 'unavailable'
    rows.push(['Allocation Breakdown', 'Wallet Tokens', 'walletTokensUsd', fmtBreakdown(ab.walletTokensUsd), 'Liquid Arc + multi-chain native wallet tokens'])
    rows.push(['Allocation Breakdown', 'Yield Vault (ERC-4626)', 'vaultUsd', fmtBreakdown(ab.vaultUsd), 'Redeemable vault position value'])
    rows.push(['Allocation Breakdown', 'AMM LP Pools', 'lpPoolsUsd', fmtBreakdown(ab.lpPoolsUsd), 'Active Arc V4 LP position value'])
    rows.push(['Allocation Breakdown', 'Circle Gateway', 'gatewayUsdc', fmtBreakdown(ab.gatewayUsdc, ' USDC'), 'Unified cross-chain USDC balance'])
  }

  // 3. Holdings (unified look-through across wallet + DeFi + Gateway when present)
  if (Array.isArray(data.holdings)) {
    const isUnified = Boolean(data.defiPositions || data.allocationBreakdown || data.gatewayBalanceUsdc !== undefined)
    const sectionName = isUnified ? 'Unified Asset Holding' : 'Wallet Holding'
    for (const h of data.holdings) {
      rows.push([
        sectionName,
        h.symbol ?? '',
        'Balance / USD',
        `${h.balance ?? 'unavailable'} (${h.valueUsd !== null && h.valueUsd !== undefined ? `$${h.valueUsd}` : 'unpriced'})`,
        `${h.stablecoin ? 'Stablecoin' : 'Non-Stablecoin'}${isUnified ? ' · Look-through total (Wallet + DeFi + Gateway)' : ''}`,
      ])
    }
  }

  // 4. Chain Exposure
  if (Array.isArray(data.chainExposure)) {
    for (const c of data.chainExposure) {
      rows.push([
        'Chain Exposure',
        c.chain ?? '',
        'Value USD',
        c.valueUsd !== null && c.valueUsd !== undefined ? `$${c.valueUsd}` : 'unavailable',
        '',
      ])
    }
  }

  // 5. Vault Position (Portfolio Auditor)
  if (data.defiPositions?.vault && typeof data.defiPositions.vault === 'object') {
    const v = data.defiPositions.vault as Record<string, unknown>
    if (v.hasPosition || (typeof v.currentValueUsdc === 'number' && v.currentValueUsdc > 0)) {
      rows.push([
        'Vault Position',
        'USDC Yield Vault (ERC-4626)',
        'Redeemable USDC / Pending Yield USDC',
        `${v.currentValueUsdc !== null && v.currentValueUsdc !== undefined ? `${v.currentValueUsdc} USDC` : 'unavailable'} / Yield: ${v.pendingYieldUsdc !== null && v.pendingYieldUsdc !== undefined ? `${v.pendingYieldUsdc} USDC` : 'unavailable'}`,
        `Shares: ${v.shares ?? 'unavailable'}`,
      ])
    }
  }

  // 6. LP Positions (Portfolio Auditor or Yield Statement)
  const lpList = Array.isArray(data.lpPositions)
    ? data.lpPositions
    : Array.isArray(data.defiPositions?.lpPools)
      ? data.defiPositions.lpPools
      : []
  for (const lp of lpList) {
    rows.push([
      'LP Position',
      lp.poolName ?? lp.poolId ?? '',
      'Position USD / Pending Fees USD',
      `${lp.valueUsd !== null && lp.valueUsd !== undefined ? `$${lp.valueUsd}` : 'unavailable'} / Fees: ${lp.pendingFeesUsd !== null && lp.pendingFeesUsd !== undefined ? `$${lp.pendingFeesUsd}` : 'unavailable'}`,
      `${lp.amountA ?? '?'} ${lp.tokenA ?? ''} + ${lp.amountB ?? '?'} ${lp.tokenB ?? ''}`,
    ])
  }

  // 4. Scanned Pools or Yield Opportunities
  if (Array.isArray(data.scannedPools)) {
    for (const pool of data.scannedPools) {
      const hasQuote = Boolean(
        pool.executableSwap?.quoteAvailable &&
          typeof pool.executableSwap?.quotedNetEdgeUsdc === 'number' &&
          Number.isFinite(pool.executableSwap.quotedNetEdgeUsdc)
      )
      const quotedSummary = hasQuote
        ? `${pool.executableSwap.quotedNetEdgeUsdc} USDC (${pool.executableSwap.quotedNetEdgePct ?? 0}%)`
        : `Unquoted (spot est. ${pool.netProfitUsdc ?? ''} USDC)`
      const ratingNote =
        typeof pool.opportunityVerdict?.rating === 'number'
          ? ` · Rating: ${pool.opportunityVerdict.rating}/5`
          : ''
      rows.push([
        'Pool Spread',
        pool.pair ?? '',
        'Gross Spread / Quoted Net Edge',
        `${pool.grossSpreadPct ?? ''}% / ${quotedSummary}`,
        `Pool: ${pool.poolRate ?? ''} vs Oracle: ${pool.oracleRate ?? ''}${pool.quoteUnit ? ` (${pool.quoteUnit})` : ''}${ratingNote}`,
      ])
    }
  }
  if (Array.isArray(data.opportunities)) {
    for (const op of data.opportunities) {
      rows.push([
        'Yield Opportunity',
        op.name ?? '',
        'TVL USD / 24h Vol USD',
        `$${op.tvlUsd ?? '—'} / $${op.volume24hUsd ?? '—'}`,
        `Risk: ${op.riskLevel ?? ''} · Fee: ${op.feeTierPct ?? 0}%`,
      ])
    }
  }

  // 4b. Gateway Source Chain Breakdown (Cross-Chain Gateway Flow Monitor)
  if (Array.isArray(data.topSourceChains)) {
    for (const entry of data.topSourceChains) {
      const inflowStr =
        typeof entry?.inflowUsdc === 'number' && Number.isFinite(entry.inflowUsdc)
          ? `${entry.inflowUsdc} USDC`
          : 'unavailable'
      const shareStr =
        typeof entry?.sharePct === 'number' && Number.isFinite(entry.sharePct)
          ? `${entry.sharePct}%`
          : 'unavailable'
      rows.push([
        'Gateway Source Chain',
        entry?.chain ?? '',
        'Inflow USDC / Share %',
        `${inflowStr} (${shareStr})`,
        entry?.domain !== null && entry?.domain !== undefined ? `Domain ${entry.domain}` : '',
      ])
    }
  } else if (isGatewayFlow && data.topSourceChains === null) {
    rows.push(['Gateway Source Chain', 'All Source Domains', 'Inflow USDC / Share %', 'unavailable', 'On-chain log scan failed'])
  }

  // 5. Institutional Risk Register
  const riskRegister = Array.isArray(data.report?.riskRegister)
    ? data.report.riskRegister
    : Array.isArray(data.riskRegister)
      ? data.riskRegister
      : []
  for (const risk of riskRegister) {
    rows.push([
      'Risk Register',
      `${risk.severity ?? 'INFO'}: ${risk.title ?? risk.id ?? ''}`,
      risk.category ?? '',
      risk.finding ?? '',
      risk.remediation ?? '',
    ])
  }

  return rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n')
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
