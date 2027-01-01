// The life of a session key: encrypted at rest, bound to one wallet, and deleted only when its account is empty.
import { decodeFunctionData, erc20Abi, type Address, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeIndexedDb, createMemoryStorage } from './helpers/fakeIndexedDb'

const chain = vi.hoisted(() => ({
  balances: new Map<string, bigint>(),
  gateway: '0',
  readFails: false,
  transferFails: false,
  sent: [] as { from: string; to: string; data: `0x${string}` }[],
}))

vi.mock('../rpc/index.js', () => ({
  getResilientPublicClient: () => ({
    readContract: async ({ address, args }: any) => {
      if (chain.readFails) throw new Error('RPC is down')
      return chain.balances.get(`${address}:${args[0]}`.toLowerCase()) ?? 0n
    },
    waitForTransactionReceipt: async () => ({ status: 'success' }),
  }),
}))
vi.mock('viem', async (importOriginal) => ({
  ...(await importOriginal<typeof import('viem')>()),
  createWalletClient: ({ account }: any) => ({
    sendTransaction: async ({ to, data }: { to: Address; data: Hex }) => {
      if (chain.transferFails) throw new Error('The transfer was refused')
      const { args } = decodeFunctionData({ abi: erc20Abi, data })
      const key = `${to}:${account.address}`.toLowerCase()
      chain.balances.set(key, (chain.balances.get(key) ?? 0n) - (args![1] as bigint))
      chain.sent.push({ from: account.address, to, data })
      return `0x${'a'.repeat(64)}`
    },
  }),
}))
vi.mock('../gatewayService.js', () => ({
  getGatewayBalances: async () => (chain.gateway === 'error' ? { error: 'unavailable' } : { balances: [{ balance: chain.gateway }] }),
}))

const OWNER = '0x1111111111111111111111111111111111111111'
const OTHER = '0x2222222222222222222222222222222222222222'
const USDC = '0x3600000000000000000000000000000000000000'

let local: Record<string, string>
let session: Record<string, string>
type Services = typeof import('../sessionKeyService') & typeof import('../sessionEnclaveService')
let keys: Services

/** A page load: new module state, the same browser storage. */
async function reload(): Promise<Services> {
  vi.resetModules()
  keys = { ...(await import('../sessionEnclaveService')), ...(await import('../sessionKeyService')) } as Services
  return keys
}

beforeEach(async () => {
  local = {}
  session = {}
  Object.assign(chain, { balances: new Map(), gateway: '0', readFails: false, transferFails: false, sent: [] })
  vi.stubGlobal('localStorage', createMemoryStorage(local))
  vi.stubGlobal('sessionStorage', createMemoryStorage(session))
  vi.stubGlobal('indexedDB', createFakeIndexedDb())
  vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => true })
  await reload()
})

const fund = (address: string, units: bigint, token = USDC) => chain.balances.set(`${token}:${address}`.toLowerCase(), units)
const start = (wallet = OWNER, extra = {}) =>
  keys.activateSessionKey({ userApproved: true, walletAddress: wallet, maxSpendUsdc: 50, enableEnclave: true, ...extra })
const expire = (wallet = OWNER) => {
  const meta = `arcis_session_meta_v3_${wallet}`
  const past = Date.now() - 3600_000
  local[meta] = JSON.stringify({ ...JSON.parse(local[meta]), expiresAt: past })
  for (const key of Object.keys(local).filter((name) => name.startsWith('arcis_enclave_key_v3_'))) {
    local[key] = JSON.stringify({ ...JSON.parse(local[key]), endsAt: past, fundedAt: past - 3600_000 })
  }
}

describe('a session key at rest', () => {
  it('is stored encrypted and still works after a reload', async () => {
    const { sessionPublicKey } = await start()
    const privateKey = keys.getEphemeralSessionPrivateKey(OWNER, 'copilot', sessionPublicKey)!
    expect(privateKey).toMatch(/^0x[0-9a-f]{64}$/)
    expect(JSON.stringify([local, session])).not.toContain(privateKey.slice(2))

    await reload()
    expect(keys.getEphemeralSessionAccount(OWNER, 'copilot', sessionPublicKey)).toBeNull()
    await keys.restoreSessionKeys()
    expect(keys.getEphemeralSessionPrivateKey(OWNER, 'copilot', sessionPublicKey)).toBe(privateKey)
  })

  it('is not handed out for funding when it cannot be stored', async () => {
    vi.stubGlobal('indexedDB', undefined)
    await expect(keys.prepareSessionKey(OWNER, 'copilot')).rejects.toThrow('No funds were moved')
  })

  it('does not open in the record of another wallet', async () => {
    const { sessionPublicKey } = await start()
    const slot = Object.keys(local).find((name) => name.startsWith('arcis_enclave_key_v3_'))!
    local[slot.replace(OWNER, OTHER)] = local[slot]
    await reload()
    await keys.restoreSessionKeys()
    expect(keys.getEphemeralSessionAccount(OTHER, 'copilot', sessionPublicKey)).toBeNull()
    expect(keys.getEphemeralSessionAccount(OWNER, 'copilot', sessionPublicKey)).not.toBeNull()
  })

  it.each([
    ['arcis_enclave_key_v2_copilot_', 'copilot'],
    ['arcis_enclave_key_v2_marketplace_', 'marketplace'],
    ['arcis_enclave_key_v1_', 'copilot'],
  ] as const)('replaces a plain text key under %s', async (prefix, scope) => {
    const privateKey = generatePrivateKey()
    local[prefix + OWNER] = privateKey
    session[prefix + OWNER] = privateKey
    await keys.restoreSessionKeys()
    expect(keys.getEphemeralSessionPrivateKey(OWNER, scope)).toBe(privateKey)
    expect(JSON.stringify([local, session])).not.toContain(privateKey.slice(2))
  })

  it('keeps a plain text key that it cannot encrypt, because the account may hold funds', async () => {
    vi.stubGlobal('indexedDB', undefined)
    const privateKey = generatePrivateKey()
    local[`arcis_enclave_key_v2_copilot_${OWNER}`] = privateKey
    await keys.restoreSessionKeys()
    expect(local[`arcis_enclave_key_v2_copilot_${OWNER}`]).toBe(privateKey)
    expect(keys.getEphemeralSessionPrivateKey(OWNER, 'copilot')).toBe(privateKey)
  })
})

describe('a session key belongs to one wallet', () => {
  it('gives a key without an owner only to the wallet whose session names it', async () => {
    const privateKey = generatePrivateKey()
    const { address } = privateKeyToAccount(privateKey)
    local['arcis_enclave_key_v2_copilot_default'] = privateKey
    local[`arcis_session_meta_v3_${OWNER}`] = JSON.stringify({ sessionPublicKey: address, expiresAt: Date.now() + 60_000 })
    await keys.restoreSessionKeys()
    expect(keys.getEphemeralSessionAccount(OTHER, 'copilot')).toBeNull()
    expect(keys.getEphemeralSessionAccount(OTHER, 'copilot', address)).toBeNull()
    expect(keys.getEphemeralSessionAccount(OWNER, 'copilot', address)?.address).toBe(address)
  })

  it('leaves a key that no session names unclaimed', async () => {
    const privateKey = generatePrivateKey()
    local['arcis_enclave_key_v2_copilot_default'] = privateKey
    await keys.restoreSessionKeys()
    expect(keys.getEphemeralSessionAccount(OWNER, 'copilot', privateKeyToAccount(privateKey).address)).toBeNull()
    expect(Object.keys(local).some((name) => name.startsWith('arcis_enclave_key_v3_copilot_default_'))).toBe(true)
  })

  it('returns funds to the owner only', async () => {
    const { sessionPublicKey } = await start()
    fund(sessionPublicKey, 5_000_000n)
    expect((await keys.sweepEnclaveUsdc(OTHER, OWNER, 'copilot', sessionPublicKey)).success).toBe(false)
    expect((await keys.sweepEnclaveUsdc(OTHER, OTHER, 'copilot', sessionPublicKey)).success).toBe(false)
    expect(chain.sent).toHaveLength(0)
  })

  it('reads the shared record of old versions only for the wallet it names', () => {
    const old = { isActive: true, maxSpendUsdc: 10, expiresAt: Date.now() + 60_000, allowedActions: ['send'], spentUsdc: 0 }
    local['arcis_autonomous_session_meta_v2'] = JSON.stringify(old)
    expect(keys.getSessionKeyConfig(OWNER).isActive).toBe(false)
    local['arcis_autonomous_session_meta_v2'] = JSON.stringify({ ...old, walletAddress: OWNER })
    expect(keys.getSessionKeyConfig(OWNER).isActive).toBe(true)
    expect(keys.getSessionKeyConfig(OTHER).isActive).toBe(false)
  })
})

const hoursLater = (hours: number) => vi.spyOn(Date, 'now').mockReturnValue(Date.now() + hours * 3600_000)
afterEach(() => void vi.restoreAllMocks())

describe('closing a session', () => {
  it('waits for a late funding transfer before it deletes the key of an empty account', async () => {
    const { sessionPublicKey } = await start()
    expect((await keys.closeSession(OWNER, 'copilot', sessionPublicKey)).status).toBe('closed')
    expect(keys.getSessionKeyConfig(OWNER).isActive).toBe(false)
    expect(keys.listEndedSessionKeys(OWNER, 'copilot')).toHaveLength(0)
    expect(keys.listSessionKeys(OWNER, 'copilot')).toMatchObject([{ isSettled: true }])

    fund(sessionPublicKey, 5_000_000n) // The Circle Wallet transfer arrives now.
    await reload()
    await keys.settleEndedSessions(OWNER)
    expect(chain.sent).toHaveLength(0)
    hoursLater(2)
    await keys.settleEndedSessions(OWNER)
    expect(chain.sent).toHaveLength(1)
    expect(keys.listSessionKeys(OWNER, 'copilot')).toHaveLength(0)
  })

  it('lists an account whose funding result is unknown', async () => {
    const { address } = await keys.prepareSessionKey(OWNER, 'copilot')
    keys.markSessionKeyActivated(OWNER, 'copilot', address, Date.now())
    expect(keys.listEndedSessionKeys(OWNER, 'copilot').map((key) => key.address)).toEqual([address])
    expect(keys.listSessionKeys(OWNER, 'copilot')[0]).not.toHaveProperty('privateKey')
  })

  it('returns the funds, then deletes the key', async () => {
    const { sessionPublicKey } = await start()
    fund(sessionPublicKey, 5_000_000n)
    hoursLater(2)
    expect(await keys.closeSession(OWNER, 'copilot', sessionPublicKey)).toMatchObject({ status: 'closed', sweptUsdc: 4.998 })
    const { args } = decodeFunctionData({ abi: erc20Abi, data: chain.sent[0].data })
    expect(String(args![0]).toLowerCase()).toBe(OWNER)
    expect(keys.listSessionKeys(OWNER, 'copilot')).toHaveLength(0)
    expect(Object.keys(local).some((name) => name.startsWith('arcis_enclave_key_v3_'))).toBe(false)
  })

  it.each([
    ['the transfer fails', () => { chain.transferFails = true }, 'refused'],
    ['the balance cannot be read', () => { chain.readFails = true }, 'RPC is down'],
    ['Circle Gateway still holds USDC', () => { chain.gateway = '1.5' }, '1.5 USDC in Circle Gateway'],
    ['the Gateway balance is unknown', () => { chain.gateway = 'error' }, 'could not be read'],
  ])('keeps the key when %s, and still ends the session', async (_name, breakIt, reason) => {
    const { sessionPublicKey } = await start()
    fund(sessionPublicKey, 5_000_000n)
    breakIt()
    const result = await keys.closeSession(OWNER, 'copilot', sessionPublicKey)
    expect(result).toMatchObject({ status: 'kept', error: expect.stringContaining(reason) })
    expect(keys.getSessionKeyConfig(OWNER).isActive).toBe(false)
    expect(keys.listEndedSessionKeys(OWNER, 'copilot')).toMatchObject([{ address: sessionPublicKey, isOpen: true }])

    // After a reload the same account can still be emptied.
    Object.assign(chain, { transferFails: false, readFails: false, gateway: '0' })
    await reload()
    expect((await keys.closeSession(OWNER, 'copilot', sessionPublicKey)).status).toBe('closed')
  })

  it('returns other tokens too', async () => {
    const { ARC_TESTNET_TOKENS } = await import('../../config/arcChain')
    const { sessionPublicKey } = await start()
    fund(sessionPublicKey, 1_000_000n)
    fund(sessionPublicKey, 7_000_000n, ARC_TESTNET_TOKENS.EURC)
    expect((await keys.closeSession(OWNER, 'copilot', sessionPublicKey)).status).toBe('closed')
    expect(chain.sent.map((call) => call.to.toLowerCase())).toEqual([ARC_TESTNET_TOKENS.EURC.toLowerCase(), USDC])
  })

  it('asks before it drops a session whose key is gone and whose account is not proved empty', async () => {
    const { sessionPublicKey } = await start()
    fund(sessionPublicKey, 5_000_000n)
    keys.clearEphemeralSessionAccount(OWNER, 'copilot', sessionPublicKey)
    expect(await keys.closeSession(OWNER, 'copilot', sessionPublicKey)).toEqual({ status: 'key_missing', isLocked: false, remaining: '5 USDC' })
    chain.readFails = true
    expect(await keys.closeSession(OWNER, 'copilot', sessionPublicKey)).toEqual({ status: 'key_missing', isLocked: false, remaining: undefined })
    expect(keys.getSessionKeyConfig(OWNER).isActive).toBe(true)
    expect(keys.forgetLostSession(OWNER, 'copilot', sessionPublicKey).isActive).toBe(false)
  })

  it('says when the key is stored but cannot be opened, and keeps the record', async () => {
    const { sessionPublicKey } = await start()
    fund(sessionPublicKey, 5_000_000n)
    vi.stubGlobal('indexedDB', createFakeIndexedDb())
    await reload()
    expect(await keys.closeSession(OWNER, 'copilot', sessionPublicKey)).toMatchObject({ status: 'key_missing', isLocked: true })
    expect(keys.listSessionKeys(OWNER, 'copilot')).toMatchObject([{ isOpen: false }])
  })

  it('does not delete the key when a session is refused or revoked', async () => {
    const { sessionPublicKey } = await start()
    await keys.activateSessionKey({ userApproved: false, walletAddress: OWNER })
    keys.revokeSessionKey(OWNER, 'copilot')
    expect(keys.getEphemeralSessionAccount(OWNER, 'copilot', sessionPublicKey)).not.toBeNull()
  })
})

describe('after the end of a session', () => {
  it('returns the funds without a request and deletes the key', async () => {
    const { sessionPublicKey } = await start()
    fund(sessionPublicKey, 5_000_000n)
    await keys.settleEndedSessions(OWNER)
    expect(chain.sent).toHaveLength(0) // Still running.

    expire()
    await reload()
    await keys.settleEndedSessions(OTHER)
    expect(chain.sent).toHaveLength(0)
    await keys.settleEndedSessions(OWNER)
    expect(chain.sent).toHaveLength(1)
    expect(keys.listSessionKeys(OWNER, 'copilot')).toHaveLength(0)
  })

  it('uses a new key for each session, and the same one when a session is extended', async () => {
    const first = await start()
    expect((await start()).sessionPublicKey).toBe(first.sessionPublicKey)
    keys.revokeSessionKey(OWNER, 'copilot')
    const second = await start()
    expect(second.sessionPublicKey).not.toBe(first.sessionPublicKey)
    expect(keys.listEndedSessionKeys(OWNER, 'copilot').map((key) => key.address)).toEqual([first.sessionPublicKey])
  })

  it('uses a prepared key again when its funding was canceled', async () => {
    const prepared = await keys.prepareSessionKey(OWNER, 'copilot')
    expect((await keys.prepareSessionKey(OWNER, 'copilot')).address).toBe(prepared.address)
    expect(keys.listEndedSessionKeys(OWNER, 'copilot')).toHaveLength(0)
    expect((await start(OWNER, { sessionPublicKey: prepared.address })).sessionPublicKey).toBe(prepared.address)
  })
})

it('an empty action list forbids every action', async () => {
  await start(OWNER, { allowedActions: [] })
  expect(keys.getSessionKeyConfig(OWNER).allowedActions).toEqual([])
  for (const action of ['swap', 'deposit', 'bridge', 'send'] as const) {
    expect(keys.verifySessionLimits(action, 1, OWNER).allowed).toBe(false)
  }
})

it('an unreadable balance is an error, not zero', async () => {
  chain.readFails = true
  await expect(keys.fetchEnclaveUsdcBalance(OWNER)).rejects.toThrow('RPC is down')
})
