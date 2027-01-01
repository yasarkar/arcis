import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { limitAmount, poolGasReserveNotice, readPoolBalance } from '../poolAmounts'
import { acceptMorphoTerms, hasMorphoConsent } from '../../utils/morphoConsent'
import { poolWallet } from '../poolWallet'
import { parsePoolAction, poolDirection } from '../../utils/poolAction'
import { settledAaveAmount } from '../aaveV4Service'
import { verifyAavePlan } from '../aavePlan'
import { encodeAbiParameters, encodeEventTopics, encodeFunctionData, maxInt256, maxUint256, parseAbi } from 'viem'
import { fetchAaveUserPositions, executeAaveAction, PendingTransaction } from '../aaveV4Service'
import { computeAaveBorrowQuote } from '../../components/pools/mainnet/BorrowActionModal'
import { aaveSupplyVault, aaveDebtMarket } from '../../components/pools/mainnet/aavePositions'
import { collateralKey, readCollateral, collateralIndexed } from '../aaveCollateral'
import { normalizeBorrowLoans } from '../borrowService'
import { isStalePendingLoan, isUnmatchedPendingCircleLoan, isVerifiedZeroMorphoPosition, mergeLoans, STALE_PENDING_LOAN_MAX_AGE_MS } from '../loanIdentity'
import { checkBatch, currentReview, extractBorrowWriteResult, isConfirmedBorrow, reviewBorrow } from '../borrowService'
import { executeEarnClaimRewards, fetchEarnPositionsOnchain, normalizeEarnVaults } from '../earnService'

const mocks = vi.hoisted(() => ({
  receipt: vi.fn(), lookup: vi.fn(), multi: vi.fn(), quote: vi.fn(), position: vi.fn(), claim: vi.fn(),
  readContract: vi.fn(), getBalance: vi.fn(), getGasPrice: vi.fn(), getBlock: vi.fn(), estimateFeesPerGas: vi.fn(),
}))
vi.mock('../rpc', () => ({
  getResilientPublicClient: () => ({
    chain: { id: 5042 },
    waitForTransactionReceipt: mocks.receipt,
    getTransactionReceipt: mocks.lookup,
    readContract: mocks.readContract,
    getBalance: mocks.getBalance,
    getGasPrice: mocks.getGasPrice,
    getBlock: mocks.getBlock,
    estimateFeesPerGas: mocks.estimateFeesPerGas,
  }),
  resilientMulticall: mocks.multi,
}))
vi.mock('../sendService', () => ({ createViemAdapter: async () => ({}) }))
vi.mock('@circle-fin/app-kit', async importOriginal => ({
  ...await importOriginal<typeof import('@circle-fin/app-kit')>(),
  AppKit: class {
    borrow = { getBorrowQuote: mocks.quote }
    earn = { getPosition: mocks.position, claimRewards: mocks.claim }
  },
}))

const sender = '0x1111111111111111111111111111111111111111' as const
const hash = '0x' + '1'.repeat(64)
const params = { reserveId: 'NTA0Mjo6MHhCODQzYmRDM2E4N0EwNUU3N0UwN0RmOUZFNDg5MjhiM0EzNGIxMzRkOjow', sender, amount: '1', targetHf: 2 }
const send = vi.fn()
const provider = { request: async ({ method }: { method: string }) => {
  if (method === 'eth_chainId') return '0x13b2'
  if (method === 'eth_accounts') return [sender]
  if (method === 'eth_sendTransaction') return send()
  throw new Error(method)
} }
const spoke: `0x${string}` = '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d'
const token: `0x${string}` = '0x3600000000000000000000000000000000000000'
const tx = { chainId: 5042, from: sender, to: spoke, value: '0', data: '0x' }
const approval = { ...tx, to: token, data: encodeFunctionData({
  abi: parseAbi(['function approve(address,uint256)']), args: [spoke, 1000000n],
}) }
function actionTx(action: string, amount = 1000000n) {
  return { ...tx, data: encodeFunctionData({
    abi: parseAbi([`function ${action}(uint256,uint256,address)`]), args: [0n, amount, sender],
  }) }
}
function plan(steps?: typeof tx[], after = 2) {
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const { action } = JSON.parse(String(init.body))
    if (action === 'preview') return Response.json({ after })
    if (action === 'preview-withdraw') return Response.json({ preview: { before: 3, after: 2, premiumBefore: 0, premiumAfter: 0 } })
    return Response.json({ success: true, plan: {
      kind: steps?.length === 2 ? 'approval_required' : 'ready',
      transactions: steps ?? [actionTx(action)],
    } })
  })
}
beforeEach(() => {
  const map = new Map()
  vi.stubGlobal('localStorage', { getItem: map.get.bind(map), setItem: map.set.bind(map), removeItem: map.delete.bind(map) })
  plan()
  send.mockResolvedValue(hash)
  mocks.receipt.mockResolvedValue({ status: 'success', transactionHash: hash })
})
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks() })

describe('Arc Mainnet transaction safety', () => {
  it('uses the smallest exact cap for percentage, Max and typed amounts', () => {
    const cap = limitAmount(6, '100', '20')
    expect(cap.max).toBe('20')
    expect(cap.percent(25)).toBe('5')
    expect(cap.accepts('20.000001')).toBe(false)
    expect(limitAmount(6, '0').accepts('0.000001')).toBe(false)
    const precise = limitAmount(18, '0.004000000000000001')
    expect(precise.max).toBe('0.004000000000000001')
    expect(precise.percent(50)).toBe('0.002')
    expect(precise.accepts('0.004000000000000002')).toBe(false)
  })
  it('shows the Arc gas reserve notice only for native USDC at MAX / full spendable balance', async () => {
    mocks.readContract.mockResolvedValue(1_000_000n)
    mocks.getBalance.mockResolvedValue(1_000_000_000_000_000_000n)
    mocks.getGasPrice.mockRejectedValue(new Error('offline'))
    mocks.getBlock.mockRejectedValue(new Error('offline'))
    mocks.estimateFeesPerGas.mockRejectedValue(new Error('offline'))

    const usdcBal = await readPoolBalance(sender, token, 6, 'earnDeposit')
    expect(usdcBal.paysGasFromAsset).toBe(true)
    expect(usdcBal.reserve).toBe(7_200_000_000_000_000n)
    expect(usdcBal.spendable).toBe(992_800n)
    expect(poolGasReserveNotice(usdcBal, '', 6)).toBeNull()
    expect(poolGasReserveNotice(usdcBal, '0.5', 6)).toBeNull()
    expect(poolGasReserveNotice(usdcBal, '0.9928', 6)).toBe('0.0072 USDC reserved automatically for gas on Arc.')
    expect(poolGasReserveNotice(usdcBal, '1', 6)).toBe('0.0072 USDC reserved automatically for gas on Arc.')

    const weth = '0x128cc466b61f542da60c70e3aa11c10e19b84edb'
    mocks.readContract.mockResolvedValue(2_000_000_000_000_000_000n)
    const wethBal = await readPoolBalance(sender, weth, 18, 'earnDeposit')
    expect(wethBal.paysGasFromAsset).toBe(false)
    expect(wethBal.reserve).toBe(0n)
    expect(wethBal.spendable).toBe(2_000_000_000_000_000_000n)
    expect(wethBal.gasShort).toBe(false)
    expect(poolGasReserveNotice(wethBal, '2', 18)).toBeNull()

    // Non-native tokens still flag gasShort when native USDC cannot cover gas
    mocks.getBalance.mockResolvedValue(1_000_000_000_000_000n)
    const wethGasShort = await readPoolBalance(sender, weth, 18, 'borrowAction')
    expect(wethGasShort.gasShort).toBe(true)
    expect(poolGasReserveNotice(wethGasShort, '2', 18)).toBeNull()
  })
  it('preserves structured warnings, native yield and missing allocations', () => {
    const [vault] = normalizeEarnVaults([{
      vaultAddress: sender, asset: 'USDC', apyProfile: { native: 0.071, current: 0.085, rewardShare: 0.16 },
      riskSignals: { warnings: [{ type: 'ShortTimelock', level: 'YELLOW', description: 'One day' }] },
      collateral: [{ asset: 'EURC', allocationPct: null }], status: 'low_liquidity',
    }])
    expect(vault).toMatchObject({ nativeApy: 0.071, currentApy: 0.085, rewardShare: 0.16,
      warnings: ['YELLOW · ShortTimelock · One day'], collateral: [{ allocationPct: null }] })
  })
  it('requires explicit consent per wallet before a Morpho signing request', async () => {
    const guarded = poolWallet(provider, sender, 'MORPHO')
    expect(hasMorphoConsent(sender)).toBe(false)
    await expect(guarded.request({ method: 'eth_sendTransaction' })).rejects.toThrow('Accept')
    expect(send).not.toHaveBeenCalled()
    acceptMorphoTerms(sender)
    expect(hasMorphoConsent(token)).toBe(false)
    await guarded.request({ method: 'eth_sendTransaction' })
    expect(send).toHaveBeenCalledTimes(1)
  })
  it.each(['repay', 'add_collateral', 'close_loan', 'claim_rewards'] as const)('preserves %s in the history record', action => {
    const item = { action, protocol: 'MORPHO', productId: 'id', gross: '2', direction: poolDirection(action) }
    expect(parsePoolAction(item)).toMatchObject(item)
    expect(parsePoolAction({ ...item, gross: 'MAX' })).toBeNull()
  })
  it('reads the settled withdrawal from the selected Spoke and reserve', () => {
    const abi = parseAbi(['event Withdraw(uint256 indexed reserveId,address indexed caller,address indexed user,uint256 shares,uint256 amount)'])
    const log = {
      address: spoke,
      topics: encodeEventTopics({ abi, eventName: 'Withdraw', args: { reserveId: 0n, caller: sender, user: sender } }),
      data: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [10n, 1234567n]),
    } as unknown as Parameters<typeof settledAaveAmount>[0][number]
    const intent = { ...params, action: 'withdraw' as const, max: true }
    expect(settledAaveAmount([log], intent)).toBe('1.234567')
    expect(settledAaveAmount([log], { ...intent, sender: token })).toBeNull()
  })
  it('keeps separate USDC supplies and a repayable debt outside the discovery list', () => {
    const supply = {
      id: 'main', reserveId: 'main-usdc', spokeAddress: spoke, spokeName: 'Main', symbol: 'USDC',
      assetAddress: token, decimals: 6, isCollateral: true, balance: 10, balanceFormatted: '10',
      balanceUsd: 10, withdrawable: 9, withdrawableFormatted: '9', canWithdraw: true,
    }
    const forex = { ...supply, id: 'forex', reserveId: 'forex-usdc', spokeAddress: sender, spokeName: 'Forex' }
    const main = aaveSupplyVault(supply, [])
    const other = aaveSupplyVault(forex, [main])
    expect(other.id).not.toEqual(main.id)
    expect(other).toMatchObject({ spokeAddress: sender, canWithdraw: true, aaveReserveId: 'forex-usdc' })
    const hubAddr = '0x17288dfc86205301064577b98B02b81017e6F79C'
    const hubVault = { ...main, vaultAddress: hubAddr as typeof main.vaultAddress, currentApy: 0.04, apy7d: 0.035, totalDeposits: 5000, availableLiquidity: 2000, performanceFee: 0.1 }
    const forexWithHub = aaveSupplyVault({ ...forex, hubAddress: hubAddr }, [hubVault])
    expect(forexWithHub).toMatchObject({
      id: 'aave:5042:forex-usdc', spokeAddress: sender, aaveReserveId: 'forex-usdc', spokeName: 'Forex',
      currentApy: 0.04, apy7d: 0.035, totalDeposits: 5000, availableLiquidity: 2000, performanceFee: 0.1,
    })
    const debt = aaveDebtMarket({
      ...forex, marketId: 'aave:5042:forex-usdc', debt: 5, debtFormatted: '5', debtUsd: 5,
      principal: 5, interest: 0, borrowApy: null, canRepay: true, canBorrow: false,
    }, new Map())
    expect(debt).toMatchObject({ canBorrow: false, aaveReserveId: 'forex-usdc', loanAsset: { address: token } })
  })
  it('keeps a pending loan distinct from a zero balance and retains signed net cost', () => {
    const base = { walletAddress: sender, loanId: 'a', dataStatus: 'PENDING', borrowed: null }
    const [pending, ready] = normalizeBorrowLoans([base, {
      ...base, dataStatus: 'LIVE', borrowed: { amount: '0', token: 'USDC' }, netBorrowCost: { amount: '-0.001' },
    }])
    expect(pending).toMatchObject({ wallet: sender, borrowedNumber: null, borrowedSymbol: '—' })
    expect(ready).toMatchObject({ borrowedNumber: 0, netBorrowCost: '-0.001' })
  })
  it('restores a collateral step only for the same wallet and market after indexing', () => {
    const key = collateralKey(sender, params.reserveId)
    const step = { reserveId: 'other', previousBalance: 10, amount: '2', symbol: 'USDC', txHash: hash, confirmed: true }
    localStorage.setItem(key, JSON.stringify(step))
    expect(readCollateral(collateralKey(sender, 'different'))).toBeNull()
    expect(readCollateral(collateralKey(token, params.reserveId))).toBeNull()
    const restored = readCollateral(key)!
    expect(collateralIndexed({ ...restored, confirmed: false }, 12)).toBe(false)
    expect(collateralIndexed(restored, 11)).toBe(false)
    expect(collateralIndexed(restored, 12)).toBe(true)
    // Live Aave V4 share->asset floor rounding (1 EURC indexed as 0.999999) and float summation (0.1 + 0.2)
    expect(collateralIndexed({ ...restored, previousBalance: 0, amount: '1' }, 0.999999, 6)).toBe(true)
    expect(collateralIndexed({ ...restored, previousBalance: 0, amount: '1' }, 0.99999, 6)).toBe(false)
    expect(collateralIndexed({ ...restored, previousBalance: 0.1, amount: '0.2' }, 0.3, 6)).toBe(true)
    expect(collateralIndexed({ ...restored, previousBalance: 0, amount: '0.000001' }, 0, 6)).toBe(false)
    expect(collateralIndexed({ ...restored, previousBalance: 0.999999, amount: '1' }, 1.999998, 6)).toBe(true)
  })
  it.each(['supply', 'withdraw', 'borrow', 'repay'] as const)('routes %s through the real viem client on 5042', async action => {
    await expect(executeAaveAction({ ...params, provider, action })).resolves.toMatchObject({ txHash: hash })
    expect(send).toHaveBeenCalledTimes(1)
  })
  it.each([false, true])('verifies supply multicall calldata when useAsCollateral is %s', async useAsCollateral => {
    const multicall = (flag: boolean) => ({
      ...tx,
      data: encodeFunctionData({
        abi: parseAbi(['function multicall(bytes[])']),
        args: [[
          actionTx('supply').data,
          encodeFunctionData({
            abi: parseAbi(['function setUsingAsCollateral(uint256,bool,address)']),
            args: [0n, flag, sender],
          }),
        ]],
      }),
    })
    plan([approval, multicall(useAsCollateral)])
    await expect(executeAaveAction({ ...params, provider, action: 'supply', useAsCollateral })).resolves.toMatchObject({ txHash: hash })
    expect(send).toHaveBeenCalledTimes(2)
    send.mockClear()
    plan([approval, multicall(!useAsCollateral)])
    await expect(executeAaveAction({ ...params, provider, action: 'supply', useAsCollateral })).rejects.toThrow('does not match')
    plan([actionTx('supply')])
    await expect(executeAaveAction({ ...params, provider, action: 'supply', useAsCollateral })).rejects.toThrow('does not match')
    expect(send).not.toHaveBeenCalled()
  })
  it('accepts Aave V4 maxInt256 and maxUint256 sentinels for max withdraw and rejects exact amounts', () => {
    const intent = { ...params, action: 'withdraw' as const, max: true }
    expect(() => verifyAavePlan({ kind: 'ready', transactions: [actionTx('withdraw', maxInt256)] }, intent)).not.toThrow()
    expect(() => verifyAavePlan({ kind: 'ready', transactions: [actionTx('withdraw', maxUint256)] }, intent)).not.toThrow()
    expect(() => verifyAavePlan({ kind: 'ready', transactions: [actionTx('withdraw', 1000000n)] }, intent)).toThrow('does not match')
    expect(() => verifyAavePlan({ kind: 'ready', transactions: [actionTx('withdraw', maxInt256 - 1n)] }, intent)).toThrow('does not match')
  })
  it('accepts bounded buffered max repay with matching approval and rejects inflated or unlimited approvals', () => {
    const intent = { ...params, action: 'repay' as const, amount: '1', max: true }
    const approveFor = (amt: bigint) => ({
      ...tx, to: token, data: encodeFunctionData({ abi: parseAbi(['function approve(address,uint256)']), args: [spoke, amt] }),
    })
    // Aave V4 max repay buffers debt by ~1% (1.01 USDC) in both approve and repay
    expect(() => verifyAavePlan({ kind: 'approval_required', reason: 'Approve', transactions: [approveFor(1010000n), actionTx('repay', 1010000n)] }, intent)).not.toThrow()
    expect(() => verifyAavePlan({ kind: 'ready', transactions: [actionTx('repay', 1010000n)] }, intent)).not.toThrow()
    expect(() => verifyAavePlan({ kind: 'ready', transactions: [actionTx('repay', maxInt256)] }, intent)).not.toThrow()
    // Rejects >5% buffer inflation, mismatched approval, and unlimited sentinel approval
    expect(() => verifyAavePlan({ kind: 'approval_required', reason: 'Approve', transactions: [approveFor(1060000n), actionTx('repay', 1060000n)] }, intent)).toThrow('does not match')
    expect(() => verifyAavePlan({ kind: 'approval_required', reason: 'Approve', transactions: [approveFor(1020000n), actionTx('repay', 1010000n)] }, intent)).toThrow('does not match')
    expect(() => verifyAavePlan({ kind: 'approval_required', reason: 'Approve', transactions: [approveFor(maxUint256), actionTx('repay', maxUint256)] }, intent)).toThrow('does not match')
  })
  it.each([1, 2])('stops at a reverted receipt with %i planned steps', async n => {
    plan(n === 2 ? [approval, actionTx('supply')] : [actionTx('supply')])
    mocks.receipt.mockResolvedValue({ status: 'reverted' })
    await expect(executeAaveAction({ ...params, provider, action: 'supply' })).rejects.toThrow('reverted')
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('never records a reverted final step after a successful approval', async () => {
    plan([approval, actionTx('supply')])
    mocks.receipt.mockResolvedValueOnce({ status: 'success', transactionHash: hash })
      .mockResolvedValueOnce({ status: 'reverted' })
    await expect(executeAaveAction({ ...params, provider, action: 'supply' })).rejects.toThrow('reverted')
    expect(send).toHaveBeenCalledTimes(2)
  })
  it('keeps an uncertain hash and checks it before any retry', async () => {
    mocks.receipt.mockRejectedValue(new Error('timeout'))
    mocks.lookup.mockResolvedValue(null)
    for (let i = 0; i < 2; i++) {
      await expect(executeAaveAction({ ...params, provider, action: 'supply' })).rejects.toBeInstanceOf(PendingTransaction)
    }
    expect(send).toHaveBeenCalledTimes(1)
    expect(mocks.lookup).toHaveBeenCalledWith({ hash })
    mocks.lookup.mockResolvedValue({ status: 'success' })
    await expect(executeAaveAction({ ...params, provider, action: 'supply' })).rejects.toMatchObject({ hash, status: 'success' })
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('rejects mismatched plan identity before any wallet transaction', async () => {
    plan([{ ...tx, chainId: 1 }])
    await expect(executeAaveAction({ ...params, provider, action: 'withdraw' })).rejects.toThrow('account and network')
    expect(send).not.toHaveBeenCalled()
  })
  it.each([
    [{ ...actionTx('supply'), to: sender }],
    [actionTx('supply', 2000000n)],
    [actionTx('borrow')],
    [{ ...actionTx('supply'), value: '1' }],
    [actionTx('supply'), approval],
    [{ ...approval, data: approval.data.replace(spoke.slice(2).toLowerCase(), sender.slice(2)) }, actionTx('supply')],
  ].map(steps => [steps]))('rejects unexpected calldata before prompting the wallet', async steps => {
    plan(steps)
    await expect(executeAaveAction({ ...params, provider, action: 'supply' })).rejects.toThrow('does not match')
    expect(send).not.toHaveBeenCalled()
  })
  it('rejects an HTTP failure and preserves unknown shares', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 502 }))
    await expect(fetchAaveUserPositions(sender)).rejects.toThrow('unavailable')
    mocks.multi.mockResolvedValue([{ status: 'failure' }])
    const vault = normalizeEarnVaults([{ vaultAddress: sender, protocol: 'MORPHO', asset: 'USDC' }])[0]
    expect((await fetchEarnPositionsOnchain(sender, [vault])).failedVaults).toEqual([sender])
  })
  it('stops before the second signature when the account changes', async () => {
    plan([approval, actionTx('supply')])
    const accounts = vi.fn().mockResolvedValueOnce([sender]).mockResolvedValue([token])
    const changingWallet = { request: async (req: { method: string }) =>
      req.method === 'eth_accounts' ? accounts() : provider.request(req) }
    await expect(executeAaveAction({ ...params, provider: changingWallet, action: 'supply' })).rejects.toThrow('Wallet changed')
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('rejects a provider preview below target', async () => {
    plan(undefined, 1.25)
    await expect(executeAaveAction({ ...params, provider, action: 'borrow' })).rejects.toThrow('health factor')
    expect(send).not.toHaveBeenCalled()
  })
  it('subtracts existing Spoke debt after applying the health target', () => {
    const base = { collateralAmount: 0, collateralPriceUsd: 1, collateralFactor: 0.8, loanPriceUsd: 1,
      loanDecimals: 6, existingBorrowableTokens: 40, marketLiquidityTokens: 1000, targetHf: 2,
      weightedUsd: 100, debtUsd: 60 }
    expect(computeAaveBorrowQuote(base).borrowNum).toBe(0)
    expect(computeAaveBorrowQuote({ ...base, collateralAmount: 50 }).borrowNum).toBe(10)
    expect(computeAaveBorrowQuote({ ...base, loanPriceUsd: null }).borrowNum).toBe(0)
  })
  it('keeps raw Veda shares separate even if valuation fails', async () => {
    const [v] = normalizeEarnVaults([{ protocol: 'VEDA', vaultAddress: sender, assetDecimals: 6 }])
    mocks.multi.mockResolvedValue([{ status: 'success', result: 1000000n }])
    mocks.position.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ currentBalance: '1.01' })
    expect((await fetchEarnPositionsOnchain(sender, [v], provider))[sender]).toMatchObject({ sharesRaw: 1000000n, assetsNumber: null })
    expect((await fetchEarnPositionsOnchain(sender, [v], provider))[sender].assetsNumber).toBe(1.01)
    expect(mocks.multi).toHaveBeenCalledTimes(2)
  })
  it('returns no_rewards without a fabricated receipt and preserves multi-token claims', async () => {
    const rewards = [{ amount: '1', symbol: 'A' }, { amount: '2', symbol: 'B' }]
    mocks.claim.mockResolvedValueOnce({ status: 'no_rewards' }).mockResolvedValueOnce({ status: 'claimed', txHash: hash, rewards })
    const request = { provider, vaultAddress: sender }
    expect(await executeEarnClaimRewards(request)).toEqual({ status: 'no_rewards' })
    expect(await executeEarnClaimRewards(request)).toMatchObject({ rewards, txHash: hash })
  })
  it('rejects a claimed result without a valid transaction hash', async () => {
    mocks.claim.mockResolvedValueOnce({ status: 'claimed', rewards: [], txHash: '' })
    await expect(executeEarnClaimRewards({ provider, vaultAddress: sender })).rejects.toThrow('Missing claim receipt')
  })
  it('retains pending batch identity, unknown details and residual debt', async () => {
    expect(extractBorrowWriteResult({ status: 'submitted', batchId: 'abc' }, 'Arc')).toMatchObject({ batchId: 'abc', amount: '', status: 'submitted' })
    expect(extractBorrowWriteResult({ status: 'confirmed-details-unavailable', txHash: hash }, 'Arc').amount).toBe('')
    expect(extractBorrowWriteResult({ status: 'confirmed', closed: false, position: {
      borrowed: { amount: '1', token: 'X' }, collateral: { amount: '2', token: 'Y' },
    } }, 'Arc').residual).toContain('1 X debt')
    expect(await checkBatch({ request: async () => ({ chainId: 5042, status: 100 }) }, 'abc')).toBe('pending')
  })
  it('requires explicit closure, a receipt and decoded amount before recording a close', () => {
    const closed = { status: 'confirmed', closed: true, txHash: hash, amountRepaid: { amount: '10' } }
    const confirmed = (raw: unknown) => isConfirmedBorrow(extractBorrowWriteResult(raw, 'Arc'), true)
    expect(confirmed(closed)).toBe(true)
    for (const change of [{ closed: false }, { closed: undefined }, { amountRepaid: undefined }, { txHash: '0x' }]) {
      expect(confirmed({ ...closed, ...change })).toBe(false)
    }
  })
  it('requires a successful batch receipt from the intended chain', async () => {
    const batch = (chainId: number, status: number) => checkBatch({
      request: async () => ({ chainId, status: 200, receipts: [{ status }] }),
    }, 'batch')
    expect(await batch(1, 1)).toBe('pending')
    expect(await batch(5042, 0)).toBe('pending')
    expect(await batch(5042, 1)).toBe('confirmed')
  })
  it('reconciles by market and owner without dropping Circle-only loans', () => {
    const loanId = 'c94df102-6d34-4a28-aca8-c9d4dbe68285'
    const loan = { loanId, chain: 'Arc', walletAddress: sender, marketId: 'm', status: 'active' }
    const blue = [{ positionKey: 'key', marketId: 'm', walletAddress: sender, chain: 'Arc' }]
    expect(mergeLoans(blue, [], sender, 'Arc')).toEqual([{ ...blue[0], loanId: null }])
    expect(mergeLoans([{ ...blue[0], chain: 'Other' }], [loan], sender, 'Arc')[0].loanId).toBeNull()
    expect(mergeLoans([], [loan], sender, 'Arc')).toEqual([loan])
    expect(mergeLoans(blue, [loan], sender, 'Arc')[0].loanId).toBe(loanId)
    expect(mergeLoans([{ ...blue[0], borrowApy: null }], [{ ...loan, borrowApy: 0.042 }], sender, 'Arc')[0].borrowApy).toBe(0.042)
    expect(mergeLoans([{ ...blue[0], borrowApy: 0.03 }], [{ ...loan, borrowApy: 0.042 }], sender, 'Arc')[0].borrowApy).toBe(0.03)
    for (const other of [{ ...loan, chain: 'Other' }, { ...loan, walletAddress: 'other' }, { ...loan, loanId: 'key' }]) {
      expect(mergeLoans(blue, [other], sender, 'Arc')[0].loanId).toBeNull()
    }
  })
  it('identifies unmatched Circle PENDING records and verifies explicit Morpho zero positions strictly', () => {
    const loanId = '43692487-6346-5cca-9c12-7375eca905f1'
    const marketId = '0x' + 'a'.repeat(64)
    const pendingRow = { loanId, marketId, dataStatus: 'PENDING', borrowed: null, collateral: null }
    expect(isUnmatchedPendingCircleLoan(pendingRow)).toBe(true)
    expect(isUnmatchedPendingCircleLoan({ ...pendingRow, dataStatus: 'LIVE' })).toBe(false)
    expect(isUnmatchedPendingCircleLoan({ ...pendingRow, borrowed: { amount: '1' } })).toBe(false)
    expect(isUnmatchedPendingCircleLoan({ ...pendingRow, loanId: null })).toBe(false)

    const zeroPos = {
      market_id: marketId,
      user_address: sender,
      borrow_shares: '0',
      borrow_assets: '0',
      collateral_assets: '0',
    }
    expect(isVerifiedZeroMorphoPosition(zeroPos, marketId, sender)).toBe(true)
    expect(isVerifiedZeroMorphoPosition({ ...zeroPos, borrow_shares: '1' }, marketId, sender)).toBe(false)
    expect(isVerifiedZeroMorphoPosition({ ...zeroPos, collateral_assets: '1' }, marketId, sender)).toBe(false)
    expect(isVerifiedZeroMorphoPosition({ ...zeroPos, borrow_assets: null }, marketId, sender)).toBe(false)
    expect(isVerifiedZeroMorphoPosition({ ...zeroPos, user_address: token }, marketId, sender)).toBe(false)
    expect(isVerifiedZeroMorphoPosition({ ...zeroPos, market_id: '0x' + 'b'.repeat(64) }, marketId, sender)).toBe(false)

    const now = Date.parse('2026-12-30T21:00:00Z')
    expect(isStalePendingLoan('2026-12-23T19:32:38.542381Z', now)).toBe(true)
    expect(isStalePendingLoan(new Date(now - STALE_PENDING_LOAN_MAX_AGE_MS - 1).toISOString(), now)).toBe(true)
    expect(isStalePendingLoan(new Date(now - 5 * 60_000).toISOString(), now)).toBe(false)
    expect(isStalePendingLoan(new Date(now + 60_000).toISOString(), now)).toBe(false)
    expect(isStalePendingLoan(null, now)).toBe(false)
    expect(isStalePendingLoan('not-a-date', now)).toBe(false)
  })
  it('invalidates an old quote immediately and enforces the actual collateral and health limits', async () => {
    const old = { key: '100', until: Date.now() + 30000, data: 100 }
    vi.useFakeTimers()
    try {
      vi.advanceTimersByTime(349)
      for (const key of ['10', '', 'other-wallet']) expect(currentReview(old, key)).toBeNull()
      const newer = { ...old, key: '10', data: 10 }
      expect(currentReview(newer, '10')?.data).toBe(10)
      expect(currentReview(old, '10')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
    expect(currentReview({ ...old, until: 0 }, '100')).toBeNull()
    const token = { tokenAddress: sender, token: 'USDC', decimals: 6, amount: '10' }
    const asset = { symbol: 'USDC', address: sender, decimals: 6 }
    const market = { marketId: 'm', collateralAsset: asset, loanAsset: asset } as Parameters<typeof reviewBorrow>[1]
    mocks.quote.mockResolvedValue({ chain: 'Arc', collateralAmount: token, loanAssetAmount: token,
      resultingHealthFactor: 1.5, fees: [{ amount: { ...token, amount: '1' } }] })
    expect(await reviewBorrow(sender, market, '10', '10', 1.5)).toMatchObject({ allowed: true, net: '9' })
    expect((await reviewBorrow(sender, market, '10', '9', 1.5)).allowed).toBe(false)
    expect((await reviewBorrow(sender, market, '10', '10', 2)).allowed).toBe(false)
  })
})

it('reads all unique vaults in batches and retains successful results if one batch fails', async () => {
  const { fetchMorphoPositionPerformances } = await import('../earnService')
  const addresses = Array.from({ length: 42 }, (_, i) => '0x' + String(i).padStart(40, '0'))
  const sizes: number[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    const params = new URL(url, 'https://local').searchParams
    const batch = params.get('vaults')!.split(',')
    sizes.push(batch.length)
    expect(params.get('refresh')).toBe('true')
    if (sizes.length === 2) return new Response(null, { status: 503 })
    return Response.json({ success: true, performances: Object.fromEntries(batch.map(address => [address, { vaultAddress: address }])) })
  })
  try {
    const result = await fetchMorphoPositionPerformances(addresses[0], [...addresses, addresses[0]], true)
    expect(sizes).toEqual([20, 20, 2])
    expect(result[addresses[20]]).toBeNull()
    expect(result[addresses[41]]?.vaultAddress).toBe(addresses[41])
  } finally {
    vi.unstubAllGlobals()
  }
})
