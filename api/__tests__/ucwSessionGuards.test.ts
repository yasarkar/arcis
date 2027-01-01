import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const circle = vi.hoisted(() => ({
  listWallets: vi.fn(),
  createTransaction: vi.fn(),
  createUserTransactionContractExecutionChallenge: vi.fn(),
  getWalletTokenBalance: vi.fn(),
  getUserChallenge: vi.fn(),
  getTransaction: vi.fn(),
  listTransactions: vi.fn(),
  getUserStatus: vi.fn(),
  createUserPinWithWallets: vi.fn(),
  createWallet: vi.fn(),
  createDeviceTokenForEmailLogin: vi.fn(),
}))

vi.mock('@circle-fin/user-controlled-wallets', () => ({
  initiateUserControlledWalletsClient: () => circle,
}))

import { POST } from '../_routes/ucw.js'
import { mailboxKey, OTP_LIMITS } from '../_utils/otpLimits.js'
import { checkAndRecordMainnetMaw, getMainnetMawStatus, reserveMainnetMaw } from '../_utils/ucwMawGuard.js'
import { signInternalClientIpHeaders } from '../_utils/trustedIp.js'

const OWN = '0x1111111111111111111111111111111111111111'
const OTHER = '0x2222222222222222222222222222222222222222'
const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'

let ipCounter = 0
/** Each call is a new client unless an IP is given, so limits of one test never reach another. */
function call(action: string, body: unknown, headers: Record<string, string> = {}, ip = `198.51.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`) {
  const all: Record<string, string> = { 'content-type': 'application/json', ...headers }
  signInternalClientIpHeaders(all, ip, 'https')
  return POST(new Request(`https://arcis.example/api/ucw?action=${action}`, {
    method: 'POST',
    headers: all,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }))
}

beforeEach(() => {
  vi.stubEnv('CIRCLE_TESTNET_API_KEY', 'TEST_API_KEY:unit:test')
  vi.stubEnv('CIRCLE_MAINNET_API_KEY', 'LIVE_API_KEY:unit:test')
  vi.stubEnv('CORS_ORIGIN', '')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const mock of Object.values(circle)) mock.mockReset()
})

describe('requests from another site', () => {
  it.each(['establishSession', 'clearSession', 'issueSessionToken', 'createTransfer'])('%s refuses a foreign Origin and sets no cookie', async (action) => {
    const res = await call(action, { userToken: 'attacker' }, { origin: 'https://evil.example' })
    expect(res.status).toBe(403)
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(circle.listWallets).not.toHaveBeenCalled()
  })

  it('refuses an opaque Origin, a cross-site fetch and a form content type', async () => {
    expect((await call('clearSession', {}, { origin: 'null' })).status).toBe(403)
    expect((await call('clearSession', {}, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await call('clearSession', {}, { 'sec-fetch-site': 'same-site' })).status).toBe(403)
    expect((await call('clearSession', '{}', { 'content-type': 'text/plain' })).status).toBe(415)
  })

  it('accepts the app itself, also behind a TLS proxy, and a configured origin', async () => {
    expect((await call('clearSession', {}, { origin: 'https://arcis.example', 'sec-fetch-site': 'same-origin' })).status).toBe(200)
    expect((await call('clearSession', {}, { origin: 'http://arcis.example' })).status).toBe(200)
    expect((await call('clearSession', {}, { origin: 'https://app.arcis.example' })).status).toBe(403)
    vi.stubEnv('CORS_ORIGIN', 'https://app.arcis.example')
    expect((await call('clearSession', {}, { origin: 'https://app.arcis.example' })).status).toBe(200)
  })
})

describe('establishSession', () => {
  it('stores the wallet that Circle reports, not the one in the request', async () => {
    circle.listWallets.mockResolvedValue({ data: { wallets: [
      { id: 'w-base', address: OTHER, blockchain: 'BASE-SEPOLIA' },
      { id: 'w-arc', address: OWN, blockchain: 'ARC-TESTNET' },
    ] } })
    const res = await call('establishSession', { userToken: 'token', walletId: 'forged', address: OTHER })
    expect(await res.json()).toMatchObject({ walletId: 'w-arc', address: OWN })

    const cookie = res.headers.get('set-cookie')!.split(';')[0]
    const issued = await (await call('issueSessionToken', {}, { cookie })).json()
    expect(issued).toMatchObject({ userToken: 'token', address: OWN })
  })

  it('sets no cookie for a token that Circle does not accept or that has no wallet', async () => {
    circle.listWallets.mockRejectedValueOnce(new Error('invalid token'))
    const refused = await call('establishSession', { userToken: 'made-up' })
    expect(refused.status).toBe(502)
    expect(refused.headers.get('set-cookie')).toBeNull()

    circle.listWallets.mockResolvedValueOnce({ data: { wallets: [] } })
    const empty = await call('establishSession', { userToken: 'token' })
    expect(empty.status).toBe(409)
    expect(empty.headers.get('set-cookie')).toBeNull()
  })
})

describe('e-mail code limits', () => {
  const send = (email: string, ip: string) => call('requestEmailOtp', { email, deviceId: 'device' }, {}, ip)
  beforeEach(() => circle.createDeviceTokenForEmailLogin.mockResolvedValue({ data: { otpToken: 'otp' } }))

  it('reads every spelling of a mailbox as one', () => {
    expect(mailboxKey('Ada.Love+a1@GoogleMail.com')).toBe('adalove@gmail.com')
    expect(mailboxKey('ada.love+x@example.com')).toBe('ada.love@example.com')
  })

  it('counts tagged addresses against the same mailbox', async () => {
    const statuses = []
    for (const tag of ['a', 'b', 'c', 'd']) statuses.push((await send(`tagged+${tag}@example.com`, '203.0.113.1')).status)
    expect(statuses).toEqual([200, 200, 200, 429])
  })

  it('does not let one address lock the owner of a mailbox out', async () => {
    for (let i = 0; i < 12; i++) await send('owner@example.com', '203.0.113.2')
    expect((await send('owner@example.com', '203.0.113.3')).status).toBe(200)
  })

  it('caps the codes for one mailbox across many addresses', async () => {
    let sent = 0
    for (let i = 0; i < OTP_LIMITS.mailboxPerHour + 5; i++) {
      if ((await send('target@example.com', `192.0.2.${i + 1}`)).status === 200) sent++
    }
    expect(sent).toBe(OTP_LIMITS.mailboxPerHour)
  })
})

describe('request limit in front of Circle', () => {
  it('stops a flood from one address, while sign-out keeps working', async () => {
    circle.listWallets.mockResolvedValue({ data: { wallets: [] } })
    const ip = '203.0.113.50'
    for (let i = 0; i < 300; i++) await call('getUserWallets', { userToken: 't' }, {}, ip)
    circle.listWallets.mockClear()
    expect((await call('getUserWallets', { userToken: 't' }, {}, ip)).status).toBe(429)
    expect(circle.listWallets).not.toHaveBeenCalled()
    expect((await call('clearSession', {}, {}, ip)).status).toBe(200)
  })
})

describe('monthly wallet quota', () => {
  it('counts a wallet once when two requests arrive together', async () => {
    const options = { cap: 5, monthKey: '2098-01' }
    await Promise.all([checkAndRecordMainnetMaw(OWN, options), checkAndRecordMainnetMaw(OWN, options)])
    expect((await getMainnetMawStatus(options)).activeWallets).toBe(1)
  })

  it('never passes the cap when new wallets arrive together', async () => {
    const options = { cap: 3, monthKey: '2098-02' }
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => checkAndRecordMainnetMaw(`0xwallet${i}`, options)))
    expect(results.filter((r) => r.allowed)).toHaveLength(3)
    expect((await getMainnetMawStatus(options)).activeWallets).toBe(3)
  })

  it('turns a reservation into the wallet of the same user, and releases an unused one', async () => {
    const options = { cap: 5, monthKey: '2098-03' }
    await reserveMainnetMaw('User-1', options)
    await reserveMainnetMaw('user-1', options)
    expect((await getMainnetMawStatus(options)).activeWallets).toBe(1)
    await checkAndRecordMainnetMaw(OWN, { ...options, userId: 'user-1' })
    expect((await getMainnetMawStatus(options)).activeWallets).toBe(1)

    await (await reserveMainnetMaw('user-2', options)).release()
    expect((await getMainnetMawStatus(options)).activeWallets).toBe(1)
  })

  it('reports an unreadable store in production instead of counting in memory', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    for (const key of ['REDIS_URL', 'KV_URL', 'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']) vi.stubEnv(key, '')
    expect(await checkAndRecordMainnetMaw(OWN, { monthKey: '2098-04' })).toMatchObject({ allowed: true, counted: false })

    // Creation stops when it cannot be counted; a wallet that exists stays usable.
    circle.listWallets.mockResolvedValue({ data: { wallets: [] } })
    circle.getUserStatus.mockResolvedValue({ data: { id: 'new-user' } })
    const res = await call('createPinWallet', { userToken: 't', networkMode: 'mainnet' })
    expect(res.status).toBe(503)
    expect(circle.createUserPinWithWallets).not.toHaveBeenCalled()
  })

  it('reserves before the first wallet, and gives the place back when Circle fails', async () => {
    circle.listWallets.mockResolvedValue({ data: { wallets: [] } })
    circle.getUserStatus.mockResolvedValue({ data: { id: 'creator' } })
    const before = (await getMainnetMawStatus()).activeWallets
    circle.createUserPinWithWallets.mockRejectedValue(new Error('down'))
    expect((await call('createPinWallet', { userToken: 't', networkMode: 'mainnet' })).status).toBe(500)
    expect((await getMainnetMawStatus()).activeWallets).toBe(before)

    circle.createUserPinWithWallets.mockResolvedValue({ data: { challengeId: 'c' } })
    expect((await call('createPinWallet', { userToken: 't', networkMode: 'mainnet' })).status).toBe(200)
    expect((await getMainnetMawStatus()).activeWallets).toBe(before + 1)
  })

  it('refuses a new user at the cap and still admits a returning one', async () => {
    vi.stubEnv('UCW_MAINNET_MONTHLY_MAW_CAP', '1')
    await checkAndRecordMainnetMaw(OTHER)
    circle.getUserStatus.mockResolvedValue({ data: { id: 'late-user' } })
    circle.listWallets.mockResolvedValue({ data: { wallets: [] } })
    expect((await call('createPinWallet', { userToken: 't', networkMode: 'mainnet' })).status).toBe(429)
    circle.listWallets.mockResolvedValue({ data: { wallets: [{ id: 'w', address: OWN, blockchain: 'ARC' }] } })
    expect((await call('createPinWallet', { userToken: 't', networkMode: 'mainnet' })).status).toBe(200)
    expect(circle.createUserPinWithWallets).not.toHaveBeenCalled()
  })
})

describe('createContractExecution', () => {
  it('uses no address or wallet id from the request, and counts neither', async () => {
    circle.listWallets.mockResolvedValue({ data: { wallets: [] } })
    const before = (await getMainnetMawStatus()).activeWallets
    const res = await call('createContractExecution', {
      userToken: 't', networkMode: 'mainnet', blockchain: 'BASE', walletAddress: '0xinvented', walletId: 'invented',
      contractAddress: USDC_BASE, callData: '0x00',
    })
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('NO_WALLET_FOR_BLOCKCHAIN')
    expect(circle.createUserTransactionContractExecutionChallenge).not.toHaveBeenCalled()
    expect((await getMainnetMawStatus()).activeWallets).toBe(before)
  })
})

describe('createTransfer token choice', () => {
  const transfer = (extra: object) => call('createTransfer', {
    userToken: 't', networkMode: 'mainnet', blockchain: 'BASE', destinationAddress: OTHER, amount: '1', ...extra,
  })
  const fake = { token: { id: 'fake', symbol: 'USDC', name: 'USDC', tokenAddress: OTHER }, amount: '999' }
  const real = { token: { id: 'real', symbol: 'USDC', name: 'USD Coin', tokenAddress: USDC_BASE.toLowerCase() }, amount: '5' }

  beforeEach(() => {
    circle.listWallets.mockResolvedValue({ data: { wallets: [{ id: 'w', address: OWN, blockchain: 'BASE' }] } })
    circle.createTransaction.mockResolvedValue({ data: { challengeId: 'c' } })
  })

  it.each([{ tokenSymbol: 'USDC' }, { tokenSymbol: 'USDC', tokenAddress: USDC_BASE }])('picks the real contract over a token with the same name: %j', async (token) => {
    circle.getWalletTokenBalance.mockResolvedValue({ data: { tokenBalances: [fake, real] } })
    expect((await transfer(token)).status).toBe(200)
    expect(circle.createTransaction.mock.calls[0][0].tokenId).toBe('real')
  })

  it('sends the address itself when only the fake is in the wallet', async () => {
    circle.getWalletTokenBalance.mockResolvedValue({ data: { tokenBalances: [fake] } })
    await transfer({ tokenSymbol: 'USDC' })
    const sent = circle.createTransaction.mock.calls[0][0]
    expect(sent.tokenId).toBeUndefined()
    expect(sent.tokenAddress.toLowerCase()).toBe(USDC_BASE.toLowerCase())
  })

  it('refuses an unknown symbol, and a token whose address is missing', async () => {
    expect((await transfer({ tokenSymbol: 'SCAM' })).status).toBe(400)
    expect((await transfer({ tokenSymbol: 'EURC', tokenAddress: '' })).status).toBe(400)
    expect(circle.createTransaction).not.toHaveBeenCalled()
  })

  it('still sends the coin of the network for an empty address', async () => {
    expect((await transfer({ tokenSymbol: 'ETH', tokenAddress: '' })).status).toBe(200)
    expect(circle.createTransaction.mock.calls[0][0].tokenAddress).toBe('')
  })
})

describe('pollTransactionHash', () => {
  it('never answers with another transaction', async () => {
    const hash = `0x${'ab'.repeat(32)}`
    circle.listTransactions.mockResolvedValue({ data: { transactions: [{ id: 'old', txHash: hash }] } })
    circle.getUserChallenge.mockResolvedValue({ data: { challenge: { correlationIds: ['mine'] } } })
    circle.getTransaction.mockResolvedValue({ data: { transaction: { id: 'mine', state: 'QUEUED' } } })
    expect(await (await call('pollTransactionHash', { userToken: 't', challengeId: 'c' })).json()).toMatchObject({ txHash: null, state: 'QUEUED', id: 'mine' })
    expect((await call('getLatestTransaction', { userToken: 't' })).status).toBe(400)
    expect(circle.listTransactions).not.toHaveBeenCalled()
  })
})
