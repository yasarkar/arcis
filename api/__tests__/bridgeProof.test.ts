import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as chains from '@circle-fin/app-kit/chains'

const mockReceipt = vi.hoisted(() => vi.fn())
vi.mock('viem', async (importOriginal) => ({
  ...(await importOriginal<typeof import('viem')>()),
  createPublicClient: vi.fn(() => ({ getTransactionReceipt: mockReceipt })),
}))

import { CCTPX_SERVICE_ADDRESS, getBridgeTokenAddress, parseBridgeMessage, readCctpDelivery, readGatewayDelivery, readSourceBurn } from '../_utils/bridgeProof.js'
import { getNonUsdcTokenDeploymentsForMode } from '../../src/config/bridgeRouteMatrix.js'
import { bridgeMessage, burnReceipt, gatewayMintReceipt, mintReceipt, transferLog, type BurnSpec } from './helpers/bridgeFixtures.js'

const WALLET = '0x1111111111111111111111111111111111111111'
const OTHER = '0x2222222222222222222222222222222222222222'
const RECIPIENT = '0x3333333333333333333333333333333333333333'
const HASH = `0x${'a'.repeat(64)}`

const burn: BurnSpec = { from: 'Arc', to: 'Base', amount: 10_000_000n, recipient: RECIPIENT, sender: WALLET, fast: true }
const claim = {
  networkMode: 'mainnet' as const, sourceChain: 'Arc', destChain: 'Base', tokenSymbol: 'USDC', amount: '10',
  recipientAddress: RECIPIENT, userAddress: WALLET, burnTxHash: HASH,
}
const proves = async (spec: BurnSpec, over: Partial<typeof claim> = {}, txFrom = spec.sender, logs: unknown[] = []) => {
  mockReceipt.mockResolvedValue(burnReceipt(HASH, spec, txFrom, logs))
  return (await readSourceBurn({ ...claim, ...over })).status
}

beforeEach(() => vi.clearAllMocks())

describe('source burn', () => {
  it('accepts the burn that was claimed, with the speed it was signed for', async () => {
    mockReceipt.mockResolvedValue(burnReceipt(HASH, burn))
    expect(await readSourceBurn(claim)).toEqual({ status: 'verified', sourceMessage: bridgeMessage(burn), transferSpeed: 'FAST' })
  })

  it('refuses a claim that differs from the burn in any field', async () => {
    for (const over of [
      { recipientAddress: OTHER }, { userAddress: OTHER }, { amount: '9' }, { amount: '11' }, { destChain: 'Ethereum' }, { tokenSymbol: 'EURC' },
    ]) expect(await proves(burn, over), JSON.stringify(over)).toBe('mismatch')
    mockReceipt.mockResolvedValue({ ...burnReceipt(HASH, burn), status: 'reverted' })
    expect((await readSourceBurn(claim)).status).toBe('mismatch')
    mockReceipt.mockResolvedValue({ ...burnReceipt(HASH, burn), logs: [] })
    expect((await readSourceBurn(claim)).status).toBe('mismatch')
  })

  it('refuses a message that another contract sent through the transmitter', async () => {
    expect(await proves({ ...burn, envelopeSender: OTHER })).toBe('mismatch')
  })

  it('allows the fee that the burn itself reserves, and no more', async () => {
    const forwarded = { ...burn, amount: 13_500_000n, maxFee: 3_500_000n }
    expect(await proves(forwarded)).toBe('verified')
    expect(await proves(forwarded, { amount: '9.9' })).toBe('mismatch')
  })

  it('finds the wallet behind a bridge contract, but not through an empty transfer', async () => {
    const viaContract = { ...burn, sender: OTHER }
    const usdc = getBridgeTokenAddress('Arc', 'USDC')!
    expect(await proves(viaContract, {}, WALLET)).toBe('verified')
    expect(await proves(viaContract, {}, OTHER, [transferLog(usdc, WALLET, OTHER, 10_000_000n)])).toBe('verified')
    expect(await proves(viaContract, {}, OTHER, [transferLog(usdc, WALLET, OTHER, 0n)])).toBe('mismatch')
    expect(await proves(viaContract, {}, OTHER, [transferLog(OTHER, WALLET, OTHER, 10_000_000n)])).toBe('mismatch')
  })

  it('tells a missing transaction from an unreadable chain', async () => {
    mockReceipt.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'TransactionReceiptNotFoundError' }))
    expect((await readSourceBurn(claim)).status).toBe('not_found')
    mockReceipt.mockRejectedValueOnce(new Error('rpc down'))
    expect((await readSourceBurn(claim)).status).toBe('unavailable')
  })

  it('reads a CCTP-X transfer by its registry token id', async () => {
    const { cirBTC, WETH } = getNonUsdcTokenDeploymentsForMode('mainnet')
    const spec: BurnSpec = { from: 'Arc', to: 'Ethereum', amount: 5_000_000n, recipient: RECIPIENT, sender: WALLET, tokenId: cirBTC.tokenId }
    const over = { destChain: 'Ethereum', tokenSymbol: 'cirBTC', amount: '0.05' }
    expect(await proves(spec, over)).toBe('verified')
    expect(await proves({ ...spec, tokenId: WETH.tokenId }, over)).toBe('mismatch')
    const delivered = { ...spec, nonce: 7n }
    const message = parseBridgeMessage(bridgeMessage(delivered), 'Arc')!
    const token = getBridgeTokenAddress('Ethereum', 'cirBTC')!
    expect(readCctpDelivery(mintReceipt(HASH, delivered, 'cirBTC') as any, message, 'Ethereum', token)).toBe(5_000_000n)
  })

  it('reads a real CCTP-X message and uses the proxy of the SDK', () => {
    // Arc Testnet 0x41b023d7…c133, read on 2027-01-01.
    const real = '0x000000010000001a0000000669df8ec3702226d574e48cf9fda84b98300fdfdfecc8a3ddc54353b31c1c5cef00000000000000000000000063753e722bd2c2a5df6ee19c5106662208b8107700000000000000000000000063753e722bd2c2a5df6ee19c5106662208b810770000000000000000000000000000000000000000000000000000000000000000000007d0000007d08b99e90a00000000000000020986be33e8af7a1187e7b3dcdd9d72dab9c49aae56d3b6faa09d00c08bde80d000000000000000000000000000000000000000000000003635c9adc5dea000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000140000001400000000a6f14e02f58181a71b7d6dc02e9b34d3dac81f31a6f14e02f58181a71b7d6dc02e9b34d3dac81f31'
    expect(parseBridgeMessage(real, 'Arc_Testnet')).toMatchObject({
      kind: 'cctpx', sourceDomain: 26, destDomain: 6, amount: 10n ** 21n,
      sender: '0xa6f14e02f58181a71b7d6dc02e9b34d3dac81f31', recipient: '0xa6f14e02f58181a71b7d6dc02e9b34d3dac81f31',
    })
    for (const mode of ['testnet', 'mainnet'] as const) {
      const proxies = Object.values(chains)
        .filter((c: any) => c?.cctpx?.serviceAddress && c.isTestnet === (mode === 'testnet'))
        .map((c: any) => c.cctpx.serviceAddress.toLowerCase())
      expect(proxies.length).toBeGreaterThan(5)
      expect(new Set(proxies)).toEqual(new Set([CCTPX_SERVICE_ADDRESS[mode]]))
    }
  })
})

describe('delivery', () => {
  const delivered = { ...burn, nonce: 42n }
  const message = parseBridgeMessage(bridgeMessage(delivered), 'Arc')!
  const usdc = getBridgeTokenAddress('Base', 'USDC')!

  it('needs the same nonce, body and amount', () => {
    expect(readCctpDelivery(mintReceipt(HASH, delivered) as any, message, 'Base', usdc)).toBe(10_000_000n)
    expect(readCctpDelivery(mintReceipt(HASH, { ...delivered, nonce: 43n }) as any, message, 'Base', usdc)).toBeNull()
    // An older bridge of the same wallet with the same amount.
    expect(readCctpDelivery(mintReceipt(HASH, { ...delivered, sender: OTHER }) as any, message, 'Base', usdc)).toBeNull()
    const received = mintReceipt(HASH, delivered)
    expect(readCctpDelivery({ ...received, logs: received.logs.slice(0, 1) } as any, message, 'Base', usdc)).toBeNull()
  })

  it('takes the payer of a Gateway transfer from its own mint', () => {
    const mint = { to: 'Base', mode: 'mainnet' as const, recipient: RECIPIENT, depositor: WALLET, amount: 10_000_000n }
    const goal = { destChain: 'Base', recipientAddress: RECIPIENT, amount: '10' }
    const details = { burnIntents: [{ transferSpecHash: `0x${'5e'.repeat(32)}` }] }
    expect(readGatewayDelivery(gatewayMintReceipt(HASH, mint) as any, details, goal, 'mainnet')).toEqual({ units: 10_000_000n, owners: [WALLET] })
    expect(readGatewayDelivery(gatewayMintReceipt(HASH, { ...mint, specHash: `0x${'77'.repeat(32)}` }) as any, details, goal, 'mainnet')).toBeNull()
    expect(readGatewayDelivery(gatewayMintReceipt(HASH, { ...mint, recipient: OTHER }) as any, details, goal, 'mainnet')).toBeNull()
    expect(readGatewayDelivery(gatewayMintReceipt(HASH, { ...mint, amount: 9_000_000n }) as any, details, goal, 'mainnet')).toBeNull()
  })
})
