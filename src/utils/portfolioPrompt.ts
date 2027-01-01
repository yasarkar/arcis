// src/utils/portfolioPrompt.ts
// Single owner of the portfolio → LLM prompt serialization contract.
//
// Both sides of the Copilot call use this one function:
//   - the browser, via portfolioContextService (which re-exports it for its existing callers)
//   - the serverless proxy, via api/copilot.ts
// Because the serializer is shared, the field names can never drift between what the client sends
// and what the model receives. Keep this module dependency-free — api/ routes import it and must
// not pull in browser-only services.

/** The portfolio fields the prompt contract understands. Structurally satisfied by PortfolioSnapshot. */
export interface PortfolioPromptInput {
  walletAddress?: string
  networkMode?: 'testnet' | 'mainnet'
  liquidUsdc?: number
  liquidEurc?: number
  liquidWeth?: number
  liquidCirBtc?: number
  vaultStakedUsdc?: number
  gatewayTotalUsdc?: number
  gatewayBreakdown?: Array<{ chainName?: string; balanceUsdc?: number }>
  totalNetWorthUsd?: number
  healthScore?: number
  recommendedVaultDeposit?: number
  sessionBudgetLeftUsdc?: number
  hasActiveSession?: boolean
  mainnetEarnTotalUsd?: number
  mainnetEarnPositionCount?: number
  mainnetBorrowTotalUsd?: number
  mainnetBorrowLoanCount?: number
  mainnetLowestHealthFactor?: number | null
  /** Balances that could not be read. Their value above is a placeholder 0, never a measured zero. */
  unreadable?: string[]
}

export const EMPTY_PORTFOLIO_PROMPT = 'USER LIVE PORTFOLIO SNAPSHOT: (Wallet not connected)'

/**
 * Returns the snapshot's liquid balance for a copilot token, or null when the snapshot does not
 * carry that field. Used for pre-confirm balance checks so an over-spend is caught before broadcast.
 */
export function availableTokenBalance(
  portfolio: PortfolioPromptInput | null | undefined,
  tokenSymbol: string
): number | null {
  if (!portfolio || typeof portfolio !== 'object') return null
  const map: Record<string, number | undefined> = {
    USDC: portfolio.liquidUsdc,
    EURC: portfolio.liquidEurc,
    cirBTC: portfolio.liquidCirBtc,
    WETH: portfolio.liquidWeth,
  }
  const value = map[tokenSymbol]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** One rule for both prompts: no live source measures the vault rate, so none may be quoted. */
export const VAULT_RATE_POLICY =
  'Its yield is USDC paid into the vault; the rate varies and is not guaranteed. Never state an APY, APR or projected earnings for it or for the AMM pools: no live rate is available here. The Pools tab shows an estimate.'

/** Coerces anything that is not a finite number to 0, so the prompt never renders NaN/undefined. */
function toNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

const MAX_BREAKDOWN_ENTRIES = 24
/** A network name as plain words: the server receives it from the client and writes it into the system prompt. */
function chainText(name: unknown): string {
  return (typeof name === 'string' ? name.slice(0, 40).replace(/[^\p{L}\d ()._-]+/gu, ' ').trim() : '') || 'Unknown network'
}

/** A balance, or `missing` when it could not be read: unknown is not zero. */
function balanceText(
  portfolio: PortfolioPromptInput,
  field: 'liquidUsdc' | 'liquidEurc' | 'liquidWeth' | 'liquidCirBtc' | 'vaultStakedUsdc' | 'gatewayTotalUsdc',
  decimals: number,
  symbol: string,
  missing: string
): string {
  if (portfolio.unreadable?.includes(field)) return missing
  return `${toNumber(portfolio[field]).toFixed(decimals)} ${symbol}`
}

/**
 * Serializes a portfolio snapshot into the prompt block injected into the system message.
 * Returns the "not connected" placeholder when no snapshot was supplied.
 */
export function formatPortfolioForPrompt(portfolio?: PortfolioPromptInput | null): string {
  if (!portfolio || typeof portfolio !== 'object') return EMPTY_PORTFOLIO_PROMPT

  const missing = 'unavailable (could not be read; unknown, not zero)'
  const liquidUsdc = balanceText(portfolio, 'liquidUsdc', 2, 'USDC', missing)
  const liquidEurc = balanceText(portfolio, 'liquidEurc', 2, 'EURC', missing)
  const liquidWeth = balanceText(portfolio, 'liquidWeth', 4, 'WETH', missing)
  const liquidCirBtc = balanceText(portfolio, 'liquidCirBtc', 6, 'cirBTC', missing)
  const vaultStakedUsdc = toNumber(portfolio.vaultStakedUsdc)
  const gatewayTotalUsdc = toNumber(portfolio.gatewayTotalUsdc)
  const totalNetWorth = `${toNumber(portfolio.totalNetWorthUsd).toFixed(2)} USD${
    portfolio.unreadable?.length ? ' (incomplete: the unavailable balances are not counted)' : ''
  }`
  const healthScore = toNumber(portfolio.healthScore)
  const recommendedVaultDeposit = toNumber(portfolio.recommendedVaultDeposit)
  const sessionBudgetLeftUsdc = toNumber(portfolio.sessionBudgetLeftUsdc)

  const breakdown = Array.isArray(portfolio.gatewayBreakdown) ? portfolio.gatewayBreakdown : []
  const gatewayInfo = portfolio.unreadable?.includes('gatewayTotalUsdc')
    ? missing
    : gatewayTotalUsdc > 0 && breakdown.length > 0
      ? `${gatewayTotalUsdc.toFixed(2)} USDC (${breakdown
          .slice(0, MAX_BREAKDOWN_ENTRIES)
          .map((chain) => `${chainText(chain?.chainName)}: ${toNumber(chain?.balanceUsdc)}`)
          .join(', ')})`
      : `${gatewayTotalUsdc.toFixed(2)} USDC`

  const isMainnet = portfolio.networkMode === 'mainnet'
  const networkLabel = isMainnet ? 'Arc Mainnet' : 'Arc Testnet'

  const baseLines = `LIVE USER ON-CHAIN PORTFOLIO SNAPSHOT (${networkLabel}):
- Connected Address: ${hasWallet(portfolio) ? portfolio.walletAddress : 'unknown'}
- Liquid USDC (${networkLabel}): ${liquidUsdc}${isMainnet ? '' : ' (0% idle yield)'}
- Liquid EURC (${networkLabel}): ${liquidEurc}
- Liquid WETH (${networkLabel}): ${liquidWeth}
- Liquid cirBTC (${networkLabel}): ${liquidCirBtc}`

  if (isMainnet) {
    const earnCount = toNumber(portfolio.mainnetEarnPositionCount)
    const earnUsd = toNumber(portfolio.mainnetEarnTotalUsd)
    const borrowCount = toNumber(portfolio.mainnetBorrowLoanCount)
    const borrowUsd = toNumber(portfolio.mainnetBorrowTotalUsd)
    const lowestHf = portfolio.mainnetLowestHealthFactor
    const earnLine =
      portfolio.mainnetEarnPositionCount !== undefined
        ? `\n- Earn Positions (Morpho / Aave / Veda): ${portfolio.mainnetEarnTotalUsd == null ? "USD total unavailable" : `$${earnUsd.toFixed(2)}`} across ${earnCount} vault${earnCount === 1 ? '' : 's'}`
        : `\n- Earn Positions (Morpho / Aave / Veda): ${missing}`
    const hfSuffix =
      typeof lowestHf === 'number' && Number.isFinite(lowestHf)
        ? ` (Lowest HF: ${lowestHf > 99 ? '>99' : lowestHf.toFixed(2)})`
        : ''
    const borrowLine =
      portfolio.mainnetBorrowLoanCount !== undefined
        ? `\n- Active Borrow Positions: ${portfolio.mainnetBorrowTotalUsd == null ? "USD total unavailable" : `$${borrowUsd.toFixed(2)}`} debt across ${borrowCount} loan${borrowCount === 1 ? '' : 's'}${hfSuffix}`
        : `\n- Active Borrow Positions: ${missing}`
    return `${baseLines}
- Circle Gateway Omnichain USDC: ${gatewayInfo}
- Total Liquid & Gateway Net Worth: ${totalNetWorth}${earnLine}${borrowLine}
- Note: Mainnet Earn/Borrow positions (Morpho / Aave / Veda) are managed in the Pools tab.`
  }

  return `${baseLines}
- Real-Yield Vault (af-USDC): ${
    portfolio.unreadable?.includes('vaultStakedUsdc')
      ? missing
      : `${vaultStakedUsdc.toFixed(2)} USDC allocated (variable yield, no fixed rate)`
  }
- Circle Gateway Omnichain USDC: ${gatewayInfo}
- Total Net Worth: ${totalNetWorth}
- Portfolio DeFi Health Score: ${healthScore}/100
- Recommended Vault Allocation: ${recommendedVaultDeposit.toFixed(2)} USDC
- Autonomous Session Budget Remaining: ${sessionBudgetLeftUsdc.toFixed(2)} USDC (Session ${portfolio.hasActiveSession ? 'Active' : 'Inactive'})`
}

/** "portföyümü analiz et", "bakiyemi göster", "what's my balance?": asks what the connected wallet holds. */
export function asksAboutOwnPortfolio(prompt: string): boolean {
  const text = prompt.toLowerCase()
  if (/0x[a-f0-9]{40}/.test(text)) return false
  return /portf[oö]l|portföy|portfoy|bakiyem|\bmy (?:\w+ ){0,2}(?:balances?|holdings|assets|positions)\b/.test(text)
}

const BALANCE_MISSING = 'could not be read / okunamadı'

const hasWallet = (portfolio?: PortfolioPromptInput | null): portfolio is PortfolioPromptInput =>
  /^0x[a-fA-F0-9]{40}$/.test(portfolio?.walletAddress || '')

const connectFirst = (network: string) =>
  `<strong>Connect a wallet first / Önce cüzdan bağlayın.</strong>\n\nAsk Arco can then read your ${network} balances for free. / Ask Arco ardından ${network} bakiyelerinizi ücretsiz okuyabilir.`

const walletBalanceLines = (portfolio: PortfolioPromptInput): string[] => [
  `<strong>USDC:</strong> ${balanceText(portfolio, 'liquidUsdc', 2, 'USDC', BALANCE_MISSING)}`,
  `<strong>EURC:</strong> ${balanceText(portfolio, 'liquidEurc', 2, 'EURC', BALANCE_MISSING)}`,
  `<strong>WETH:</strong> ${balanceText(portfolio, 'liquidWeth', 4, 'WETH', BALANCE_MISSING)}`,
  `<strong>cirBTC:</strong> ${balanceText(portfolio, 'liquidCirBtc', 6, 'cirBTC', BALANCE_MISSING)}`,
]

const totalLine = (portfolio: PortfolioPromptInput) =>
  `<strong>Total / Toplam:</strong> ~$${toNumber(portfolio.totalNetWorthUsd).toFixed(2)}${portfolio.unreadable?.length ? ' (incomplete / eksik)' : ''}`

/** "bakiyemi göster" on Testnet: the figures of the live snapshot, without the model and without advice. */
export function describeTestnetBalances(portfolio?: PortfolioPromptInput | null): string {
  if (!hasWallet(portfolio)) return connectFirst('Testnet')
  const lines = [
    ...walletBalanceLines(portfolio),
    `<strong>Real-Yield Vault:</strong> ${balanceText(portfolio, 'vaultStakedUsdc', 2, 'USDC', BALANCE_MISSING)}`,
    `<strong>Circle Gateway:</strong> ${balanceText(portfolio, 'gatewayTotalUsdc', 2, 'USDC', BALANCE_MISSING)}`,
    totalLine(portfolio),
  ]
  return `<strong>Your Arc Testnet balances / Arc Testnet bakiyeleriniz</strong>\n\n${lines
    .map((line) => `• ${line}`)
    .join('\n')}\n\nThe total covers your Arc wallet, the vault and Gateway, not liquidity pools. / Toplam, Arc cüzdanınızı, vault'u ve Gateway'i kapsar; likidite havuzları dahil değildir.`
}

/** The free Mainnet summary, built from the live snapshot alone. It reports figures and gives no advice. */
export function describeMainnetPortfolio(portfolio?: PortfolioPromptInput | null): string {
  if (!hasWallet(portfolio)) return connectFirst('Mainnet')
  const missing = BALANCE_MISSING
  const usd = (value?: number) =>
    typeof value === 'number' && Number.isFinite(value) ? `$${value.toFixed(2)}` : 'USD value unavailable / USD değeri okunamadı'
  const health = portfolio.mainnetLowestHealthFactor
  const earnCount = portfolio.mainnetEarnPositionCount
  const loanCount = portfolio.mainnetBorrowLoanCount
  const lines = [
    ...walletBalanceLines(portfolio),
    `<strong>Circle Gateway:</strong> ${balanceText(portfolio, 'gatewayTotalUsdc', 2, 'USDC', missing)}`,
    totalLine(portfolio),
    `<strong>Earn:</strong> ${earnCount === undefined ? missing : earnCount === 0 ? 'none / yok' : `${usd(portfolio.mainnetEarnTotalUsd)} · ${earnCount}`}`,
    `<strong>Borrow / Borç:</strong> ${loanCount === undefined ? missing : loanCount === 0 ? 'none / yok' : `${usd(portfolio.mainnetBorrowTotalUsd)} · ${loanCount}`}${
      typeof health === 'number' && Number.isFinite(health)
        ? ` · Health Factor ${health > 99 ? '>99' : health.toFixed(2)}`
        : ''
    }`,
  ]
  return `<strong>Your Arc Mainnet portfolio / Arc Mainnet portföyünüz</strong>\n\n${lines
    .map((line) => `• ${line}`)
    .join('\n')}\n\nThe total covers your Arc wallet and Gateway, not Earn or Borrow. This summary is free. / Toplam, Arc cüzdanınızı ve Gateway'i kapsar; Earn ve Borrow dahil değildir. Bu özet ücretsizdir.`
}
