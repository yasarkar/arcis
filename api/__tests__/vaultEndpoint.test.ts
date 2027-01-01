import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const SIGNER_KEY = `0x${'11'.repeat(32)}`
const SIGNER = '0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A'
const TX = `0x${'ab'.repeat(32)}`
const TOKEN = 'operator-token-for-tests'

const chain = vi.hoisted(() => ({ readContract: vi.fn(), waitForTransactionReceipt: vi.fn(), writeContract: vi.fn() }))
const limit = vi.hoisted(() => vi.fn())

vi.mock('viem', async (original) => ({
  ...(await original<typeof import('viem')>()),
  createPublicClient: () => chain,
  createWalletClient: () => chain,
}))
vi.mock('../_utils/rateLimiter.js', () => ({ checkRateLimit: limit }))

import { GET, POST } from '../_routes/vault.js'
import { MAX_DISTRIBUTION_USDC, MAX_DISTRIBUTIONS_PER_DAY, parseDistributionAmount } from '../_utils/vaultKeeper.js'

const post = (body?: unknown, token: string | null = TOKEN) =>
  POST(new Request('http://localhost/api/vault', {
    method: 'POST',
    headers: token === null ? {} : { 'x-vault-operator-token': token },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  }))

beforeEach(() => {
  vi.stubEnv('RELAYER_TESTNET_PRIVATE_KEY', SIGNER_KEY)
  vi.stubEnv('VAULT_OPERATOR_TOKEN', TOKEN)
  vi.stubEnv('HEALTH_CHECK_TOKEN', 'health-token')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  limit.mockReset().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 })
  chain.writeContract.mockReset().mockResolvedValue(TX)
  chain.waitForTransactionReceipt.mockReset().mockResolvedValue({ status: 'success' })
  chain.readContract.mockReset().mockImplementation(async ({ functionName }: { functionName: string }) => ({
    owner: SIGNER, balanceOf: 1_000_000_000n, allowance: 0n, totalAssets: 5_000_000n,
    totalYieldDistributed: 1_000_000n, performanceFeeBps: 1000n, decimals: 12,
  })[functionName])
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('POST /api/vault', () => {
  it.each([null, '', 'wrong', `${TOKEN}x`])('refuses the token %j and publishes nothing', async (token) => {
    expect((await post({ amount: 5 }, token)).status).toBe(401)
    expect(chain.writeContract).not.toHaveBeenCalled()
    expect(chain.readContract).not.toHaveBeenCalled()
  })

  it('refuses everyone when no operator token is configured', async () => {
    vi.stubEnv('VAULT_OPERATOR_TOKEN', '')
    expect((await post({ amount: 5 }, TOKEN)).status).toBe(401)
    expect((await post({ amount: 5 }, '')).status).toBe(401)
    expect(chain.writeContract).not.toHaveBeenCalled()
  })

  it('distributes the exact amount for the operator', async () => {
    const res = await post({ amount: '7.25' })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ txHash: TX, grossDistributedUsdc: '7.25' })
    expect(chain.writeContract.mock.calls.map(([call]) => [call.functionName, call.args.at(-1)])).toEqual([
      ['approve', 7_250_000n], ['distributeYield', 7_250_000n],
    ])
  })

  it.each([0, -1, '5abc', '1e3', 'NaN', '0.0000001', null, [5], MAX_DISTRIBUTION_USDC + 0.000001, 1e9])('refuses the amount %j', async (amount) => {
    // `null` is an absent amount for the keeper default, which stays within the limit.
    const res = await post({ amount })
    if (amount === null) return expect(res.status).toBe(200)
    expect(res.status).toBe(400)
    expect(chain.writeContract).not.toHaveBeenCalled()
  })

  it('refuses malformed JSON instead of paying the default amount', async () => {
    expect((await post('{"amount":')).status).toBe(400)
    expect(chain.writeContract).not.toHaveBeenCalled()
  })

  it('stops at the daily limit', async () => {
    limit.mockResolvedValue({ allowed: false, retryAfterSeconds: 60 })
    expect((await post({ amount: 5 })).status).toBe(429)
    expect(limit).toHaveBeenCalledWith('vaultDistribution', MAX_DISTRIBUTIONS_PER_DAY, 86_400_000)
    expect(chain.writeContract).not.toHaveBeenCalled()
  })

  it('runs one distribution at a time, and frees the slot after a failure', async () => {
    const statuses = (await Promise.all([post({ amount: 1 }), post({ amount: 1 })])).map((r) => r.status).sort()
    expect(statuses).toEqual([200, 409])
    chain.writeContract.mockRejectedValueOnce(new Error('rpc https://node.example/secret-key'))
    const failed = await post({ amount: 1 })
    expect(failed.status).toBe(500)
    expect(await failed.text()).not.toContain('secret-key')
    expect((await post({ amount: 1 })).status).toBe(200)
  })

  it('does not report a reverted transaction as a distribution', async () => {
    chain.waitForTransactionReceipt.mockResolvedValueOnce({ status: 'success' }).mockResolvedValueOnce({ status: 'reverted' })
    expect((await post({ amount: 1 })).status).toBe(500)
  })

  it('keeps the limit inside the parser that the scheduled keeper uses too', () => {
    expect(parseDistributionAmount(MAX_DISTRIBUTION_USDC)).toBe(25_000_000n)
    expect(() => parseDistributionAmount(MAX_DISTRIBUTION_USDC + 1)).toThrow(/limit/)
  })
})

describe('GET /api/vault', () => {
  const get = (headers: Record<string, string> = {}) => GET(new Request('http://localhost/api/vault', { headers }))

  it('serves only vault metrics to the public', async () => {
    const res = await get({ 'x-health-token': 'wrong' })
    const text = await res.text()
    expect(JSON.parse(text)).toMatchObject({ totalAssetsUsdc: '5', performanceFeePct: 10 })
    expect(text.toLowerCase()).not.toContain(SIGNER.toLowerCase())
    expect(text).not.toMatch(/relayer|owner|keeper/i)
  })

  it('serves the signer details to a holder of HEALTH_CHECK_TOKEN', async () => {
    expect(await (await get({ 'x-health-token': 'health-token' })).json()).toMatchObject({
      relayerAddress: SIGNER, isRelayerOwner: true, relayerUsdcBalance: '1000',
    })
  })

  it('does not repeat a provider message, which can hold an RPC key', async () => {
    chain.readContract.mockRejectedValue(new Error('https://node.example/secret-key failed'))
    const res = await get()
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('secret-key')
  })
})

describe('distribute-yield.mjs', () => {
  const script = fileURLToPath(new URL('../../scripts/distribute-yield.mjs', import.meta.url))

  it.each([['--key', 'not-a-real-key'], ['-k', 'not-a-real-key'], ['--key=not-a-real-key']])('refuses a key on the command line: %s', (...args) => {
    const run = spawnSync(process.execPath, [script, ...args, '--help'], { encoding: 'utf8' })
    expect(run.status).toBe(1)
    expect(run.stdout + run.stderr).not.toContain('not-a-real-key')
  })

  it('does not offer it in the help', () => {
    expect(execFileSync(process.execPath, [script, '--help'], { encoding: 'utf8' })).not.toContain('--key')
  })
})
