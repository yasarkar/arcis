import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CIRCLE_EFFECTIVE_ZERO_BILL_MAW_REBATED,
  CIRCLE_EFFECTIVE_ZERO_BILL_MAW_STANDARD,
  CIRCLE_FREE_TIER_MAW_LIMIT,
  DEFAULT_UCW_MAINNET_MAW_CAP,
  estimateCircleUcwMonthlyBillUsd,
  evaluateUcwMawBudget,
  resolveUcwMainnetMawCap,
} from '../../src/config/ucwBudget.js'
import { checkAndRecordMainnetMaw, getMainnetMawStatus } from '../_utils/ucwMawGuard.js'
import {
  buildUcwSessionCookie,
  readUcwSession,
  UCW_SESSION_COOKIE,
  UCW_SESSION_COOKIE_MAINNET,
} from '../_utils/ucwSession.js'
import {
  isAuthSourceAllowedInMode,
  resolveActiveAuthSource,
} from '../../src/config/walletAuthPolicy.js'
import { GATEWAY_CONTRACTS } from '../../src/config/networks/shared.js'
import { executeUcwGatewayTransfer } from '../../src/services/gatewayUcwService.js'

describe('Circle UCW Mainnet Free-Tier Budget (KB0010546) & Isolation', () => {
  const originalTestKey = process.env.CIRCLE_TESTNET_API_KEY
  const originalMainKey = process.env.CIRCLE_MAINNET_API_KEY

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    if (originalTestKey === undefined) delete process.env.CIRCLE_TESTNET_API_KEY
    else process.env.CIRCLE_TESTNET_API_KEY = originalTestKey
    if (originalMainKey === undefined) delete process.env.CIRCLE_MAINNET_API_KEY
    else process.env.CIRCLE_MAINNET_API_KEY = originalMainKey
  })

  it('computes exact Circle KB0010546 zero-bill thresholds and warning/cap states', () => {
    expect(CIRCLE_FREE_TIER_MAW_LIMIT).toBe(1_000)
    expect(CIRCLE_EFFECTIVE_ZERO_BILL_MAW_STANDARD).toBe(1_099)
    expect(CIRCLE_EFFECTIVE_ZERO_BILL_MAW_REBATED).toBe(1_124)
    expect(DEFAULT_UCW_MAINNET_MAW_CAP).toBe(950)

    // Standard All Included: $5 waiver holds through 1,099 MAW ($4.95); 1,100 MAW bills $5.00
    expect(estimateCircleUcwMonthlyBillUsd(1_000)).toBe(0)
    expect(estimateCircleUcwMonthlyBillUsd(1_099)).toBe(0)
    expect(estimateCircleUcwMonthlyBillUsd(1_100)).toBe(5)

    // With $0.01 USDC rebate ($0.04/MAW): $5 waiver holds through 1,124 MAW ($4.96); 1,125 bills $5.00
    expect(estimateCircleUcwMonthlyBillUsd(1_124, { rebated: true })).toBe(0)
    expect(estimateCircleUcwMonthlyBillUsd(1_125, { rebated: true })).toBe(5)

    expect(evaluateUcwMawBudget(500, 950, '2026-12').status).toBe('ok')
    expect(evaluateUcwMawBudget(820, 950, '2026-12').status).toBe('warning')
    expect(evaluateUcwMawBudget(950, 950, '2026-12')).toMatchObject({
      status: 'capped',
      remaining: 0,
      estimatedBillUsd: 0,
    })

    // Invalid overrides fail safely back to DEFAULT_UCW_MAINNET_MAW_CAP
    expect(resolveUcwMainnetMawCap('0')).toBe(DEFAULT_UCW_MAINNET_MAW_CAP)
    expect(resolveUcwMainnetMawCap('-50')).toBe(DEFAULT_UCW_MAINNET_MAW_CAP)
    expect(resolveUcwMainnetMawCap('abc')).toBe(DEFAULT_UCW_MAINNET_MAW_CAP)
    expect(resolveUcwMainnetMawCap('800')).toBe(800)
  })

  it('tracks unique monthly Mainnet MAWs, keeps active wallets unblocked, and caps new ones', async () => {
    const monthA = '2099-01'
    const monthB = '2099-02'

    // Cap = 2 for deterministic test
    const first = await checkAndRecordMainnetMaw('0xAAAA000000000000000000000000000000000001', {
      cap: 2,
      monthKey: monthA,
    })
    expect(first.allowed).toBe(true)
    expect(first.alreadyActive).toBe(false)
    expect(first.snapshot.activeWallets).toBe(1)

    // Repeat activity by the same wallet in the same month must NOT increment MAW count
    const repeat = await checkAndRecordMainnetMaw('0xaaaa000000000000000000000000000000000001', {
      cap: 2,
      monthKey: monthA,
    })
    expect(repeat.allowed).toBe(true)
    expect(repeat.alreadyActive).toBe(true)
    expect(repeat.snapshot.activeWallets).toBe(1)

    // Second unique wallet fills the cap
    const second = await checkAndRecordMainnetMaw('0xBBBB000000000000000000000000000000000002', {
      cap: 2,
      monthKey: monthA,
    })
    expect(second.allowed).toBe(true)
    expect(second.snapshot.activeWallets).toBe(2)
    expect(second.snapshot.status).toBe('capped')

    // Third new wallet is blocked at the cap
    const blocked = await checkAndRecordMainnetMaw('0xCCCC000000000000000000000000000000000003', {
      cap: 2,
      monthKey: monthA,
    })
    expect(blocked.allowed).toBe(false)
    expect(blocked.snapshot.remaining).toBe(0)

    // Already active wallet STILL works uninterrupted after the cap is hit
    const existingStillAllowed = await checkAndRecordMainnetMaw(
      '0xAAAA000000000000000000000000000000000001',
      { cap: 2, monthKey: monthA }
    )
    expect(existingStillAllowed.allowed).toBe(true)
    expect(existingStillAllowed.alreadyActive).toBe(true)

    // Next UTC month starts fresh at 0
    const nextMonthStatus = await getMainnetMawStatus({ cap: 2, monthKey: monthB })
    expect(nextMonthStatus.activeWallets).toBe(0)
    expect(nextMonthStatus.remaining).toBe(2)
  })

  it('isolates Testnet and Mainnet UCW session cookies and signing secrets', async () => {
    process.env.CIRCLE_TESTNET_API_KEY = 'TEST_API_KEY:secret_testnet_key_for_unit_tests'
    process.env.CIRCLE_MAINNET_API_KEY = 'LIVE_API_KEY:secret_mainnet_key_for_unit_tests'

    const testCookie = await buildUcwSessionCookie(
      { userToken: 'tok-testnet', address: '0x1111111111111111111111111111111111111111' },
      { secure: false, mode: 'testnet' }
    )
    const mainCookie = await buildUcwSessionCookie(
      { userToken: 'tok-mainnet', address: '0x2222222222222222222222222222222222222222' },
      { secure: false, mode: 'mainnet' }
    )

    expect(testCookie.startsWith(`${UCW_SESSION_COOKIE}=`)).toBe(true)
    expect(mainCookie.startsWith(`${UCW_SESSION_COOKIE_MAINNET}=`)).toBe(true)

    const testPair = testCookie.split(';')[0]
    const mainPair = mainCookie.split(';')[0]
    const req = new Request('http://localhost:3000/api/ucw?action=getSession', {
      headers: { cookie: `${testPair}; ${mainPair}` },
    })

    const readTest = await readUcwSession(req, 'testnet')
    const readMain = await readUcwSession(req, 'mainnet')
    expect(readTest?.userToken).toBe('tok-testnet')
    expect(readMain?.userToken).toBe('tok-mainnet')

    // Swapping a testnet cookie value into the mainnet cookie name must fail HMAC verification
    const forgedMainReq = new Request('http://localhost:3000/api/ucw?action=getSession', {
      headers: {
        cookie: testPair.replace(`${UCW_SESSION_COOKIE}=`, `${UCW_SESSION_COOKIE_MAINNET}=`),
      },
    })
    expect(await readUcwSession(forgedMainReq, 'mainnet')).toBeNull()
  })

  it('gates Mainnet UCW behind VITE_CIRCLE_MAINNET_APP_ID while keeping Passkey Testnet-only', () => {
    expect(isAuthSourceAllowedInMode('ucw', 'mainnet', { ucwMainnetConfigured: false })).toBe(false)
    expect(isAuthSourceAllowedInMode('ucw', 'mainnet', { ucwMainnetConfigured: true })).toBe(true)
    expect(isAuthSourceAllowedInMode('passkey', 'mainnet', { ucwMainnetConfigured: true })).toBe(false)
    expect(isAuthSourceAllowedInMode('evm', 'mainnet', { ucwMainnetConfigured: false })).toBe(true)

    expect(
      resolveActiveAuthSource({
        mode: 'mainnet',
        preferredAuthSource: 'ucw',
        isEvmConnected: false,
        isUcwConnected: true,
        ucwAddress: '0x3333333333333333333333333333333333333333',
        isPasskeyConnected: true,
        mscaAddress: '0x4444444444444444444444444444444444444444',
        ucwMainnetConfigured: false,
      })
    ).toBeNull()

    expect(
      resolveActiveAuthSource({
        mode: 'mainnet',
        preferredAuthSource: 'ucw',
        isEvmConnected: false,
        isUcwConnected: true,
        ucwAddress: '0x3333333333333333333333333333333333333333',
        isPasskeyConnected: true,
        mscaAddress: '0x4444444444444444444444444444444444444444',
        ucwMainnetConfigured: true,
      })
    ).toBe('ucw')
  })

  it('routes executeUcwGatewayTransfer to Mainnet Gateway API & contracts when mode is mainnet', async () => {
    const calledUrls: string[] = []
    let signedSpec: any = null

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: any) => {
        const url = String(input)
        calledUrls.push(url)
        if (url.includes('/estimate')) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ burnIntent: { maxFee: '50000', maxBlockHeight: '99999999' } }],
          }
        }
        if (url.includes('/balances')) {
          return {
            ok: true,
            status: 200,
            statusText: 'OK',
            json: async () => ({
              token: 'USDC',
              balances: [{ domain: 26, depositor: '0x1111111111111111111111111111111111111111', balance: '50.000000' }],
            }),
          }
        }
        if (url.includes('/transfer?enableForwarder=true')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ transferId: 'tr-mainnet-1' }),
          }
        }
        if (url.includes('/transfer/tr-mainnet-1')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ status: 'failed', forwardingDetails: { failureReason: 'stop-poll-in-test' } }),
          }
        }
        throw new Error(`Unexpected fetch URL: ${url}`)
      })
    )

    await expect(
      executeUcwGatewayTransfer({
        amount: '10',
        sourceChain: 'Arc',
        destChain: 'Base',
        connectedAddress: '0x1111111111111111111111111111111111111111',
        mode: 'mainnet',
        signTypedData: async ({ data }) => {
          signedSpec = data?.message?.spec
          return { success: true, signature: '0x' + 'ab'.repeat(65) }
        },
        executeUcwContract: async () => ({ success: true, txHash: '0x' + '11'.repeat(32) }),
      })
    ).rejects.toThrow(/stop-poll-in-test/)

    expect(calledUrls.every((u) => u.startsWith('https://gateway-api.circle.com/v1/'))).toBe(true)
    expect(signedSpec?.sourceContract).toContain(GATEWAY_CONTRACTS.mainnet.gatewayWallet.slice(2).toLowerCase())
    expect(signedSpec?.destinationContract).toContain(GATEWAY_CONTRACTS.mainnet.gatewayMinter.slice(2).toLowerCase())
  })
})
