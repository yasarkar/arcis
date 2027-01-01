// src/hooks/__tests__/copilotPaidReportAgents.test.ts
// The Copilot routes portfolio and vault report queries to the paid analysis agents:
// every paid step is logged with its cost, the running total is reported, and an
// unavailable measurement stops the chain before a second call is charged.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CopilotMessage } from '../../types/marketplace'

const harness = vi.hoisted(() => ({
  states: [] as any[],
  refs: [] as any[],
  stateIndex: 0,
  refIndex: 0,
  sessionConfig: { isActive: false, expiresAt: 0, autoExecute: false, sessionPublicKey: undefined as string | undefined },
  enclaveAccount: null as { address: string } | null,
  enclaveGatewayBalance: '0.000000',
}))

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: any) => {
    const index = harness.stateIndex++
    if (!(index in harness.states)) {
      harness.states[index] = typeof initial === 'function' ? initial() : initial
    }
    return [
      harness.states[index],
      (update: any) => {
        harness.states[index] = typeof update === 'function' ? update(harness.states[index]) : update
      },
    ]
  },
  useRef: (initial: any) => {
    const index = harness.refIndex++
    if (!(index in harness.refs)) harness.refs[index] = { current: initial }
    return harness.refs[index]
  },
  useEffect: vi.fn(),
  useCallback: (callback: any) => callback,
}))

vi.mock('../../services/sessionKeyService', () => ({
  getSessionKeyConfig: () => harness.sessionConfig,
  activateSessionKey: vi.fn(),
  revokeSessionKey: vi.fn(),
  toggleSessionAutoExecute: vi.fn(),
  verifySessionLimits: () => ({ allowed: true }),
  setActiveWalletForSession: vi.fn(),
  COPILOT_SESSION_UPDATED_EVENT: 'arcis-copilot-session-updated',
  SESSION_KEY_UPDATED_EVENT: 'arcis-session-key-updated',
}))
vi.mock('../../services/sessionEnclaveService', () => ({
  getEphemeralSessionAccount: vi.fn(() => harness.enclaveAccount),
}))
vi.mock('../../services/gatewayService', () => ({
  getGatewayTotalBalance: vi.fn(async () => harness.enclaveGatewayBalance),
}))
vi.mock('../../services/copilotExecutionService', () => ({ executeDirectCopilotAction: vi.fn() }))
vi.mock('../../services/portfolioContextService', () => ({
  getLivePortfolioSnapshot: vi.fn(async () => ({ liquidUsdc: 100, liquidEurc: 0 })),
  formatPortfolioForPrompt: () => '',
}))
vi.mock('../../services/tokenPriceService', () => ({
  getLiveTokenPrices: vi.fn(async () => ({ USDC: 1 })),
  tokenAmountToUsd: (_symbol: string, amount: number) => amount,
}))
vi.mock('../../services/copilot/copilotMainnetPoolsPreview', () => ({ enrichMainnetPortfolioSummary: async (snapshot: any) => snapshot }))
vi.mock('../../services/llmService', () => ({ queryArcisLLM: vi.fn() }))
vi.mock('../../services/gatewayFlowIndexer', async (original) => ({
  ...(await original<typeof import('../../services/gatewayFlowIndexer')>()),
  formatGatewayFlowReport: vi.fn(() => ''),
}))
vi.mock('../../services/x402Client', async (original) => ({
  ...(await original<typeof import('../../services/x402Client')>()),
  executeX402Call: vi.fn(),
}))

import { useArcCopilot } from '../useArcCopilot'
import {
  buildInstitutionalReport,
  institutionalRisk,
} from '../../services/x402/institutionalReport'
import { queryArcisLLM } from '../../services/llmService'
import { executeX402Call } from '../../services/x402Client'
import {
  exploreTopicQuestions,
  isGatewayFlowReportQuery,
  isPortfolioAnalysisQuery,
  resolveGatewayFlowTimeWindow,
} from '../../config/copilotTopics'
import { gatewayIndexerManifest } from '../../config/x402/manifests/gatewayIndexer'

const WALLET = '0x1111111111111111111111111111111111111111'

const paidResult = (data: Record<string, any>, costUsdc: number) => ({
  statusCode: 200,
  success: true,
  executionTimeMs: 12,
  costUsdc,
  data,
  payment: {
    status: 'settlement_pending',
    amountUsdc: costUsdc,
    settlementRef: 'circle-ref',
  },
})

const RISK_DATA = {
  status: 'PORTFOLIO_ANALYZED',
  address: WALLET,
  totalUsd: 860,
  concentrationPct: 87.209302,
  stablecoinSharePct: 100,
  gatewayBalanceUsdc: 250,
  holdings: [{ symbol: 'USDC', balance: 750, valueUsd: 750, stablecoin: true }],
  chainExposure: [{ chain: 'Arc_Testnet', valueUsd: 610 }, { chain: 'Base_Sepolia', valueUsd: 250 }],
  riskFlags: ['HIGH_CONCENTRATION'],
  unavailable: [],
  note: 'measured',
}

const ANALYST_DATA = {
  status: 'ANALYSIS_COMPLETE',
  address: WALLET,
  measured: RISK_DATA,
  narrative: {
    headline: 'Stablecoin-heavy portfolio with one dominant holding',
    observations: ['Most measured value sits in stablecoins.'],
    risks: ['A single asset drives most of the exposure.'],
  },
  unavailable: [],
  note: 'narrative contains no figures',
}

function render(
  wallet: string | undefined = WALLET,
  authSource: 'evm' | 'ucw' = 'evm',
  handlers: Record<string, any> = {}
) {
  harness.stateIndex = 0
  harness.refIndex = 0
  return useArcCopilot(wallet, {} as any, { authSource, ...handlers } as any)
}

function messages(): CopilotMessage[] {
  return render().messages
}

async function query(
  prompt: string,
  wallet: string | undefined = WALLET,
  authSource: 'evm' | 'ucw' = 'evm',
  handlers: Record<string, any> = {}
) {
  await render(wallet, authSource, handlers).executeQuery(prompt)
  await vi.runAllTimersAsync()
}

const paidCard = () => messages().filter((message) => message.actionPayload?.type === 'paid_report').at(-1)

/** Presses a button of the last paid report card. */
async function answer(choice: 'buy' | 'free' | 'dismiss', wallet: string | undefined = WALLET, authSource: 'evm' | 'ucw' = 'evm', handlers: Record<string, any> = {}) {
  const card = paidCard()!
  const pressed = render(wallet, authSource, handlers).executeInlineAction(card.id, {
    ...card.actionPayload!, data: { ...card.actionPayload!.data, choice },
  })
  await vi.runAllTimersAsync()
  await pressed
}

/** Asks for a report, checks that asking alone buys nothing, then approves it. */
async function buy(prompt: string, wallet: string | undefined = WALLET, authSource: 'evm' | 'ucw' = 'evm', handlers: Record<string, any> = {}) {
  const before = vi.mocked(executeX402Call).mock.calls.length
  await query(prompt, wallet, authSource, handlers)
  expect(executeX402Call).toHaveBeenCalledTimes(before)
  await answer('buy', wallet, authSource, handlers)
}

beforeEach(() => {
  harness.states = []
  harness.refs = []
  harness.sessionConfig = { isActive: false, expiresAt: 0, autoExecute: false, sessionPublicKey: undefined }
  harness.enclaveAccount = null
  harness.enclaveGatewayBalance = '0.000000'
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.mocked(executeX402Call).mockImplementation(async (service: any) => {
    if (service.id === 'arc-portfolio-risk-exposure') return paidResult(RISK_DATA, 0.004) as any
    throw new Error(`unexpected service ${service.id}`)
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('paid portfolio analysis intent', () => {
  it('classifies analysis asks but leaves strategy asks on the conversational path', () => {
    expect(isPortfolioAnalysisQuery('Run a portfolio risk analysis on my wallet.')).toBe(true)
    expect(isPortfolioAnalysisQuery('portföy riskimi analiz et')).toBe(true)
    expect(isPortfolioAnalysisQuery('Analyze my wallet portfolio and propose the optimal DeFi yield strategy.')).toBe(false)
  })

  it.each(['Run a portfolio risk analysis on my wallet.', 'portföyümü analiz et', 'portföyümün riski nedir?'])('answers a portfolio request on Mainnet for free: %s', async (prompt) => {
    vi.mocked(queryArcisLLM).mockResolvedValue({ message: 'Free summary' } as any)
    harness.stateIndex = 0
    harness.refIndex = 0
    await useArcCopilot(WALLET, {} as any, { authSource: 'evm' } as any, false, 'mainnet').executeQuery(prompt)
    await vi.runAllTimersAsync()
    expect(executeX402Call).not.toHaveBeenCalled()
    expect(paidCard()).toBeUndefined()
    expect(vi.mocked(queryArcisLLM).mock.calls[0][5]).toBe('mainnet')
    expect(messages().at(-1)!.content).toBe('Free summary')
  })

  it.each([
    'Run a portfolio risk analysis on 0x2222222222222222222222222222222222222222',
    'Analyze institutional Circle Gateway USDC inflows into Arc L1 over the last hour.',
    'Scan live Arc DEX pools for the highest arbitrage spread right now.',
  ])('never starts a paid call on Mainnet: %s', async (prompt) => {
    harness.stateIndex = 0
    harness.refIndex = 0
    await useArcCopilot(WALLET, {} as any, { authSource: 'evm' } as any, false, 'mainnet').executeQuery(prompt)
    await vi.runAllTimersAsync()
    expect(executeX402Call).not.toHaveBeenCalled()
    expect(messages().at(-1)!.content).toContain('Testnet-only')
  })

  it.each(['What is arbitrage?', 'Which pool has the highest arbitrage?', 'Arbitraj nedir?'])('answers a question without buying a report: %s', async (prompt) => {
    harness.stateIndex = 0
    harness.refIndex = 0
    await useArcCopilot(WALLET, {} as any, { authSource: 'evm' } as any).executeQuery(prompt)
    await vi.runAllTimersAsync()
    expect(executeX402Call).not.toHaveBeenCalled()
  })

  it('buys the measured risk report, reporting cost', async () => {
    await buy('Run a portfolio risk analysis on my wallet.')

    const calls = vi.mocked(executeX402Call).mock.calls
    expect(calls.map(([service]) => service.id)).toEqual([
      'arc-portfolio-risk-exposure',
    ])
    expect(calls[0][1]).toMatchObject({ address: WALLET, includeGatewayBalance: true })

    const final = messages().filter((message) => message.role === 'assistant').at(-1)!
    expect(final.content).toContain('$860.00')
    expect(final.content).toContain('HIGH CONCENTRATION')
    expect(final.totalCostUsdc).toBeCloseTo(0.004, 6)
    expect(final.steps?.map((step) => step.status)).toEqual(['completed'])
    expect(final.steps?.map((step) => step.costUsdc)).toEqual([0.004])
    expect(final.actionPayload?.type).toBe('ai-services')
  })

  it('includes DeFi Vault & LP summary in Copilot portfolio report when DeFi positions exist (#6)', async () => {
    vi.mocked(executeX402Call).mockResolvedValueOnce(
      paidResult(
        {
          ...RISK_DATA,
          defiPositions: {
            vault: { hasPosition: true, currentValueUsdc: 200, pendingYieldUsdc: 1.5 },
            lpPools: [{ poolId: 'usdc-weth-pool', poolName: 'USDC / WETH', valueUsd: 600 }],
            totalVaultUsd: 200,
            totalLpUsd: 600,
            totalPendingFeesUsd: 2.5,
            totalDefiUsd: 800,
          },
        },
        0.004
      ) as any
    )

    await buy('Run a portfolio risk analysis on my wallet.')

    const final = messages().filter((message) => message.role === 'assistant').at(-1)!
    expect(final.content).toContain('DeFi positions:')
    expect(final.content).toContain('Vault $200.00')
    expect(final.content).toContain('LP Pools $600.00 (1 active)')
    expect(final.content).toContain('Pending LP fees $2.50')
  })

  it('attaches the next step derived from the report it just bought', async () => {
    const now = Date.now()
    const report = buildInstitutionalReport({
      kind: 'PORTFOLIO_EXPOSURE',
      serviceId: 'arc-portfolio-risk-exposure',
      title: 'Portfolio Risk & Exposure Report',
      subject: { type: 'WALLET', identifier: WALLET },
      issuedAt: now,
      asOf: now,
      coverage: { measuredReads: 6, expectedReads: 7 },
      risks: [
        institutionalRisk({
          id: 'GATEWAY_BALANCE_UNAVAILABLE',
          category: 'DATA_QUALITY',
          severity: 'MEDIUM',
          title: 'Circle Gateway balance was requested but not read',
          finding: 'The Circle Gateway unified balance could not be read.',
          evidence: { gatewayRequested: true },
          threshold: 'A unified total requires a successful Gateway balance read.',
          remediation: 'Retry, or call with includeGatewayBalance=false for an Arc-only total.',
        }),
      ],
      methodology: ['read balances'],
      limitations: ['no history'],
    })
    vi.mocked(executeX402Call).mockResolvedValueOnce(
      paidResult({ ...RISK_DATA, report }, 0.004) as any
    )

    await buy('Run a portfolio risk analysis on my wallet.')

    const final = messages().filter((message) => message.role === 'assistant').at(-1)!
    expect(final.content).toContain('ARX-')
  })

  it('stops after the risk call when the measurement is unavailable', async () => {
    vi.mocked(executeX402Call).mockResolvedValueOnce(
      paidResult(
        {
          status: 'UNAVAILABLE',
          totalUsd: null,
          holdings: [],
          riskFlags: [],
          unavailable: ['USDC wallet balance'],
          reason: 'Portfolio not computed: no holding could be read.',
        },
        0.004
      ) as any
    )

    await buy('portfolio risk analysis with 0x2222222222222222222222222222222222222222')

    expect(executeX402Call).toHaveBeenCalledTimes(1)
    const final = messages().filter((message) => message.role === 'assistant').at(-1)!
    expect(final.content).toContain('USDC wallet balance')
    expect(final.content).toContain('No charge was incurred on an unmeasured portfolio')
    expect(final.totalCostUsdc).toBeCloseTo(0.004, 6)
  })

  it('does not call a paid service without a connected external EOA', async () => {
    await query('Run a portfolio risk analysis on my wallet.', '')

    expect(executeX402Call).not.toHaveBeenCalled()
    const final = messages().filter((message) => message.role === 'assistant').at(-1)!
    expect(final.content).toMatch(/Connect a wallet/i)
  })

  it('refuses a Circle Wallet session without its challenge signer before charging anything', async () => {
    await query('Run a portfolio risk analysis on my wallet.', WALLET, 'ucw')

    expect(executeX402Call).not.toHaveBeenCalled()
    const final = messages().filter((message) => message.role === 'assistant').at(-1)!
    expect(final.content).toMatch(/external EOA or an active Circle Wallet/i)
  })

  it('pays through a Circle Wallet EOA challenge signer instead of an injected EOA', async () => {
    const signTypedData = vi.fn(async () => ({ success: true, signature: `0x${'ab'.repeat(65)}` }))

    await buy('Run a portfolio risk analysis on my wallet.', WALLET, 'ucw', { signTypedData })

    const calls = vi.mocked(executeX402Call).mock.calls
    expect(calls.map(([service]) => service.id)).toEqual([
      'arc-portfolio-risk-exposure',
    ])
    expect(calls.map(([, , , , kind]) => kind)).toEqual(['ucw_eoa'])
    expect(calls.every(([, , , , , signer]) => typeof signer === 'function')).toBe(true)

    const final = messages().filter((message) => message.role === 'assistant').at(-1)!
    expect(final.totalCostUsdc).toBeCloseTo(0.004, 6)
  })

  it('renders the institutional envelope and graded register', async () => {
    const report = {
      reportId: 'ARX-PRX-20261022-0A1B2C3D',
      dataQuality: { grade: 'A', rationale: '9 of 9 planned reads returned.' },
      coverage: { measuredReads: 9, expectedReads: 9, coveragePct: 100, state: 'COMPLETE' },
      freshness: { state: 'CURRENT', ageSeconds: 0 },
      riskSummary: { highestSeverity: 'HIGH', counts: { CRITICAL: 0, HIGH: 1, MEDIUM: 0, LOW: 0, INFO: 0 } },
      riskRegister: [
        {
          id: 'HIGH_CONCENTRATION',
          category: 'CONCENTRATION',
          severity: 'HIGH',
          title: 'Single-asset concentration above the review threshold',
          finding: 'USDC accounts for 87.209302% of the measured 860 USD total.',
          evidence: { concentrationPct: 87.209302 },
          threshold: 'Largest single-asset share > 50% of the measured total.',
          remediation: 'The report states the measured share.',
          advisoryOnly: true,
        },
      ],
    }

    vi.mocked(executeX402Call)
      .mockImplementationOnce(async () => paidResult({ ...RISK_DATA, report }, 0.004) as any)

    await buy('Run a portfolio risk analysis on my wallet.')

    const final = messages().filter((message) => message.role === 'assistant').at(-1)!
    expect(final.content).toContain('ARX-PRX-20261022-0A1B2C3D')
    expect(final.content).toContain('A · 9/9 reads (100%)')
    expect(final.content).toContain('[HIGH] Single-asset concentration above the review threshold')
    expect(final.content).toContain('Threshold: Largest single-asset share > 50%')
    expect(final.content).toContain('Action: The report states the measured share.')
  })
})

describe('approval before a paid report (bulgu 13)', () => {
  it.each([
    ['Run a portfolio risk analysis on my wallet.', 0.004, true, { kind: 'portfolio', address: WALLET }],
    ['portföyümü analiz et', 0.004, true, { kind: 'portfolio', address: WALLET }],
    ['portfolio risk analysis with 0x2222222222222222222222222222222222222222', 0.004, false, { kind: 'portfolio', address: '0x2222222222222222222222222222222222222222' }],
    ['Scan live Arc DEX pools for the highest arbitrage spread right now.', 0.005, false, { kind: 'arbitrage' }],
    // "all" once counted as the Turkish verb "al" (buy) and sent this to the model.
    ['scan all pools for arbitrage', 0.005, false, { kind: 'arbitrage' }],
    ['arbitraj tara', 0.005, false, { kind: 'arbitrage' }],
    ['havuzlardaki fiyat farklarını tara', 0.005, false, { kind: 'arbitrage' }],
    ['son 24 saatin gateway akış raporu', 0.003, false, { kind: 'gateway-flow', timeWindow: '24h' }],
    ['son 7 günlük USDC akış raporu hazırla', 0.003, false, { kind: 'gateway-flow', timeWindow: '7d' }],
    ["Arc'a gelen USDC girişlerini göster", 0.003, false, { kind: 'gateway-flow', timeWindow: '1h' }],
    ['Show me the cross-chain usdc flow report for the past 24 hours.', 0.003, false, { kind: 'gateway-flow', timeWindow: '24h' }],
  ])('shows the price and the payer, and charges nothing: %s', async (prompt, priceUsdc, freeSummary, request) => {
    await query(prompt)
    expect(executeX402Call).not.toHaveBeenCalled()
    expect(paidCard()?.actionPayload?.data).toEqual(expect.objectContaining({
      priceUsdc, freeSummary, request, payerKind: 'external_eoa', payerAddress: WALLET,
    }))
    expect(paidCard()?.content).toContain(`${priceUsdc} USDC`)
  })

  it.each(['portföy analizi nasıl yapılır?', 'what is portfolio risk?', 'portföyümün riski nedir?'])('answers a question for free, without an offer: %s', async (prompt) => {
    vi.mocked(queryArcisLLM).mockResolvedValue({ message: 'Free answer.' } as any)
    await query(prompt)
    expect(paidCard()).toBeUndefined()
    expect(executeX402Call).not.toHaveBeenCalled()
    expect(queryArcisLLM).toHaveBeenCalledTimes(1)
    expect(messages().at(-1)!.content).toBe('Free answer.')
  })

  it('names the period that is being bought', async () => {
    await query('son 3 günün gateway akış raporu')
    expect(paidCard()?.content).toContain('Dönem: son 1 saat')
    await query('haftalık gateway akış raporu')
    expect(paidCard()?.content).toContain('Dönem: son 7 gün')
  })

  it.each(['arbitraj nedir?', 'arbitraj fırsatı var mı?', 'arbitraj stratejisi öner', 'USDC girişi nasıl yapılır?'])('offers no report for a question or advice: %s', async (prompt) => {
    vi.mocked(queryArcisLLM).mockResolvedValue({ message: 'Ücretsiz yanıt.' } as any)
    await query(prompt)
    expect(paidCard()).toBeUndefined()
    expect(messages().at(-1)!.content).toBe('Ücretsiz yanıt.')
  })

  it('does not turn a transaction command into a report offer', async () => {
    vi.mocked(queryArcisLLM).mockResolvedValue({ message: 'Draft.' } as any)
    await query('swap 10 USDC to EURC to lower my portfolio risk')
    expect(paidCard()).toBeUndefined()
    expect(queryArcisLLM).toHaveBeenCalledTimes(1)
  })

  it('gives the free summary instead, and cannot be bought afterwards', async () => {
    vi.mocked(queryArcisLLM).mockResolvedValue({ message: 'Free summary.' } as any)
    await query('portföyümü analiz et')
    await answer('free')
    expect(vi.mocked(queryArcisLLM).mock.calls[0][0]).toBe('portföyümü analiz et')
    expect(messages().at(-1)!.content).toBe('Free summary.')
    await answer('buy')
    expect(executeX402Call).not.toHaveBeenCalled()
  })

  it('charges once however often the button is pressed', async () => {
    await query('Run a portfolio risk analysis on my wallet.')
    const card = paidCard()!
    const hook = render()
    const press = () => hook.executeInlineAction(card.id, { ...card.actionPayload!, data: { ...card.actionPayload!.data, choice: 'buy' } })
    const presses = [press(), press()]
    await vi.runAllTimersAsync()
    await Promise.all(presses)
    await answer('buy')
    expect(executeX402Call).toHaveBeenCalledTimes(1)
  })

  it('asks again when a different account would pay', async () => {
    await query('Run a portfolio risk analysis on my wallet.')
    const ENCLAVE = '0x9999999999999999999999999999999999999999'
    harness.states = harness.states.map((state) => (state === harness.sessionConfig ? { isActive: true, autoExecute: true, expiresAt: Date.now() + 3_600_000, sessionPublicKey: ENCLAVE } : state))
    harness.enclaveAccount = { address: ENCLAVE }
    harness.enclaveGatewayBalance = '5'
    await answer('buy')
    expect(executeX402Call).not.toHaveBeenCalled()
    expect(paidCard()?.actionPayload?.data).toMatchObject({ payerKind: 'session_eoa', payerAddress: ENCLAVE })
    expect(paidCard()?.actionPayload?.data?.choice).toBeUndefined()
    await answer('buy')
    expect(executeX402Call).toHaveBeenCalledTimes(1)
  })

  it('withdraws the offer on cancel, and after a decline', async () => {
    await query('Run a portfolio risk analysis on my wallet.')
    const { id, actionPayload } = paidCard()!
    await query('iptal')
    expect(paidCard()).toBeUndefined()
    await render().executeInlineAction(id, { ...actionPayload!, data: { ...actionPayload!.data, choice: 'buy' } })
    await query('Scan live Arc DEX pools for the highest arbitrage spread right now.')
    await answer('dismiss')
    await answer('buy')
    expect(executeX402Call).not.toHaveBeenCalled()
  })

  it('never charges an approval that arrives on Mainnet', async () => {
    await query('Run a portfolio risk analysis on my wallet.')
    const { id, actionPayload } = paidCard()!
    harness.stateIndex = 0
    harness.refIndex = 0
    const pressed = useArcCopilot(WALLET, {} as any, { authSource: 'evm' } as any, false, 'mainnet')
      .executeInlineAction(id, { ...actionPayload!, data: { ...actionPayload!.data, choice: 'buy' } })
    await vi.runAllTimersAsync()
    await pressed
    expect(executeX402Call).not.toHaveBeenCalled()
  })
})

describe('paid-service chips behind a connected wallet', () => {
  it('hides only the paid prompts until a wallet is connected', () => {
    const free = exploreTopicQuestions('ai-services', false)
    expect(free.some((question) => question.requiresWallet)).toBe(false)
    expect(free.map((question) => question.id)).not.toContain('arb-6')
    expect(free.length).toBeGreaterThan(0)

    const connected = exploreTopicQuestions('ai-services', true)
    expect(connected.map((question) => question.id)).toContain('arb-6')
    expect(connected.length).toBe(free.length + 1)
  })

  it('returns no questions for a topic that does not exist', () => {
    expect(exploreTopicQuestions('no-such-topic', true)).toEqual([])
  })

  it('offers them only to a session that can actually be charged', () => {
    expect(render().canPayForCalls).toBe(true)
    expect(render('').canPayForCalls).toBe(false)
    expect(render(WALLET, 'ucw').canPayForCalls).toBe(false)

    const signTypedData = vi.fn(async () => ({ success: true, signature: `0x${'ab'.repeat(65)}` }))
    expect(render(WALLET, 'ucw', { signTypedData }).canPayForCalls).toBe(true)
  })
})

describe('session enclave payment fallback (ARCO-09)', () => {
  it('falls back to primary external_eoa or ucw_eoa when an active Session Enclave holds 0 Gateway balance (ARCO-09)', async () => {
    const ENCLAVE_ADDR = '0x9999999999999999999999999999999999999999'
    harness.sessionConfig = {
      isActive: true,
      expiresAt: Date.now() + 3_600_000,
      autoExecute: true,
      sessionPublicKey: ENCLAVE_ADDR,
    }
    harness.enclaveAccount = { address: ENCLAVE_ADDR }
    harness.enclaveGatewayBalance = '0.000000'

    // 1. Primary MetaMask/EOA wallet must NOT be hijacked by an unfunded enclave
    await buy('Run a portfolio risk analysis on my wallet.', WALLET, 'evm')
    expect(vi.mocked(executeX402Call)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(executeX402Call).mock.calls[0][4]).toBe('external_eoa')

    // 2. Primary Circle UCW wallet must NOT be hijacked by an unfunded enclave
    vi.mocked(executeX402Call).mockClear()
    harness.states = []
    harness.refs = []
    const signTypedData = vi.fn(async () => ({ success: true, signature: `0x${'1'.repeat(130)}` }))
    await buy('Run a portfolio risk analysis on my wallet.', WALLET, 'ucw', { signTypedData })
    expect(vi.mocked(executeX402Call)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(executeX402Call).mock.calls[0][4]).toBe('ucw_eoa')
    expect(vi.mocked(executeX402Call).mock.calls[0][5]).toBeTypeOf('function')
  })

  it('uses session_eoa when the active Session Enclave holds sufficient Gateway USDC or when on Passkey/MSCA (ARCO-09)', async () => {
    const ENCLAVE_ADDR = '0x9999999999999999999999999999999999999999'
    harness.sessionConfig = {
      isActive: true,
      expiresAt: Date.now() + 3_600_000,
      autoExecute: true,
      sessionPublicKey: ENCLAVE_ADDR,
    }
    harness.enclaveAccount = { address: ENCLAVE_ADDR }
    harness.enclaveGatewayBalance = '5.000000'

    // 1. Funded enclave enables zero-popup session_eoa payment even with primary EOA connected
    await buy('Run a portfolio risk analysis on my wallet.', WALLET, 'evm')
    expect(vi.mocked(executeX402Call)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(executeX402Call).mock.calls[0][4]).toBe('session_eoa')
    expect(vi.mocked(executeX402Call).mock.calls[0][5]).toBeUndefined()

    // 2. Passkey/MSCA (no primary EOA/UCW payer) routes through active session_eoa
    vi.mocked(executeX402Call).mockClear()
    harness.states = []
    harness.refs = []
    harness.enclaveGatewayBalance = '0.000000'
    await buy('Run a portfolio risk analysis on my wallet.', WALLET, 'passkey' as any)
    expect(vi.mocked(executeX402Call)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(executeX402Call).mock.calls[0][4]).toBe('session_eoa')
  })

  it('lets the connected wallet pay while Autonomous Mode is off, even with a funded session', async () => {
    const ENCLAVE_ADDR = '0x9999999999999999999999999999999999999999'
    harness.sessionConfig = { isActive: true, expiresAt: Date.now() + 3_600_000, autoExecute: false, sessionPublicKey: ENCLAVE_ADDR }
    harness.enclaveAccount = { address: ENCLAVE_ADDR }
    harness.enclaveGatewayBalance = '5.000000'
    await buy('Run a portfolio risk analysis on my wallet.', WALLET, 'evm')
    expect(vi.mocked(executeX402Call).mock.calls[0][4]).toBe('external_eoa')
    expect(render(WALLET, 'passkey' as any).canPayForCalls).toBe(false)
  })

  it('extracts 24h and 7d timeWindow from Gateway flow queries and defaults to 1h', async () => {
    expect(resolveGatewayFlowTimeWindow('cross-chain usdc flow report')).toBe('1h')
    expect(resolveGatewayFlowTimeWindow('cross-chain usdc flow report last 24 hours')).toBe('24h')
    expect(resolveGatewayFlowTimeWindow('inflows to arc l1 over 7 days')).toBe('7d')

    // Every official agentPrompt shipped by gatewayIndexerManifest must route to the Gateway Flow agent (#11)
    for (const prompt of gatewayIndexerManifest.agentPrompts ?? []) {
      expect(isGatewayFlowReportQuery(prompt)).toBe(true)
    }
    expect(resolveGatewayFlowTimeWindow(gatewayIndexerManifest.agentPrompts![0])).toBe('24h')
    expect(resolveGatewayFlowTimeWindow(gatewayIndexerManifest.agentPrompts![1])).toBe('1h')

    vi.mocked(executeX402Call).mockResolvedValueOnce(
      paidResult({ status: 'LIVE', timeWindow: '24h', grossInflowUsdc: 100, grossOutflowUsdc: 0, netUsdcInflowUsdc: 100, topSourceChains: [] }, 0.003) as any
    )
    await buy('Show me the cross-chain usdc flow report for the past 24 hours.', WALLET, 'evm')
    expect(vi.mocked(executeX402Call).mock.calls[0][1]).toEqual({ timeWindow: '24h' })
  })
})
