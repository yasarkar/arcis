import { decodeFunctionData, encodeFunctionData, maxInt256, maxUint256, parseAbi, parseUnits, type Address } from 'viem'
export type AaveExecutionAction = 'supply' | 'withdraw' | 'borrow' | 'repay'
export interface AaveTxRequest {
  to: Address
  from: Address
  data: `0x${string}`
  value: string
  chainId: number
}
export type AaveExecutionPlan =
  | { kind: 'ready'; transactions: AaveTxRequest[]; reason?: string }
  | { kind: 'approval_required'; transactions: AaveTxRequest[]; reason: string }
  | { kind: 'pre_action_required'; transactions: AaveTxRequest[]; reason: string }
  | { kind: 'insufficient_balance'; required: string; available: string; reason: string }

// Arc Mainnet AaveV4ArcSpokes address book and onChainId / underlying pairs.
const main = '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d'
const forex = '0x4164EBCAF74670aa74C8D4F59de6157c0780F1bB'
const maple = '0x18Dde098d25722C14e09842a6Fa7db6aAFC395a2'
const usdc = '0x3600000000000000000000000000000000000000'
const eurc = '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1'
const reserves = [
  [main, 0, usdc, 6], [main, 1, eurc, 6],
  [main, 2, '0x171A4217b86A807A64eB94757Db6849fb4bDbAA0', 8],
  [main, 3, '0x128cC466B61f542da60c70e3aA11c10e19B84EDB', 18],
  [forex, 0, usdc, 6], [forex, 1, eurc, 6],
  [maple, 0, '0x0dC6b79F3c3854E4d74514fD4d29BE6c96Beee39', 6], [maple, 1, usdc, 6],
] as const

const abi = parseAbi([
  'function supply(uint256,uint256,address)',
  'function withdraw(uint256,uint256,address)',
  'function repay(uint256,uint256,address)',
  'function borrow(uint256,uint256,address)',
  'function setUsingAsCollateral(uint256,bool,address)',
  'function multicall(bytes[])',
  'function approve(address,uint256)',
])

export interface AaveIntent {
  sender: string
  reserveId: string
  action: AaveExecutionAction
  amount?: string
  max?: boolean
  useAsCollateral?: boolean
  assetAddress?: string
  spokeAddress?: string
}

export function arcReserve(reserveId: string) {
  return reserves.find(([spoke, id]) => btoa(`5042::${spoke}::${id}`) === reserveId)
}

export function verifyAavePlan(plan: AaveExecutionPlan, intent: AaveIntent) {
  if (plan.kind === 'insufficient_balance') return
  const mismatch = new Error('Aave transaction plan does not match the requested account and network, reserve, action or amount.')
  const reserve = arcReserve(intent.reserveId)
  if (!reserve || !Array.isArray(plan.transactions) || !/^0x[0-9a-f]{40}$/i.test(intent.sender)) throw mismatch
  const [spoke, id, token, decimals] = reserve
  if ((intent.assetAddress && token.toLowerCase() !== intent.assetAddress.toLowerCase()) ||
      (intent.spokeAddress && spoke.toLowerCase() !== intent.spokeAddress.toLowerCase())) throw mismatch
  if (intent.max && !['repay', 'withdraw'].includes(intent.action)) throw mismatch
  const hasAmount = Boolean(intent.amount && intent.amount.trim() !== '')
  if ((!intent.max || (intent.action === 'repay' && hasAmount)) &&
      (!/^\d+(\.\d+)?$/.test(intent.amount ?? '') || (intent.amount?.split('.')[1]?.length ?? 0) > decimals)) throw mismatch
  const sender = intent.sender as Address
  const approval = plan.kind === 'approval_required'
  if ((!approval && plan.kind !== 'ready') || plan.transactions.length !== (approval ? 2 : 1) ||
      (approval && !['supply', 'repay'].includes(intent.action))) throw mismatch

  let amounts: bigint[]
  if (intent.max && intent.action === 'repay') {
    // Aave V4 max repay encodes a bounded concrete amount (~1.01x debt) in both approve and repay,
    // or a max sentinel without approval.
    const finalTx = plan.transactions[plan.transactions.length - 1]
    let decoded: ReturnType<typeof decodeFunctionData<typeof abi>>
    try {
      decoded = decodeFunctionData({ abi, data: finalTx.data })
    } catch {
      throw mismatch
    }
    if (decoded.functionName !== 'repay') throw mismatch
    const repayAmount = decoded.args[1] as bigint
    if (repayAmount === maxInt256 || repayAmount === maxUint256) {
      if (approval) throw mismatch
      amounts = [repayAmount]
    } else {
      if (repayAmount <= 0n || repayAmount >= maxInt256) throw mismatch
      if (hasAmount) {
        const debtCap = parseUnits(intent.amount!, decimals)
        if (debtCap <= 0n || repayAmount > debtCap * 105n / 100n + 10n) throw mismatch
      }
      amounts = [repayAmount]
    }
  } else if (intent.max) {
    if (approval) throw mismatch
    // Aave V4 encodes max withdraw as maxInt256 (2^255 - 1); also accept maxUint256 sentinel.
    amounts = [maxInt256, maxUint256]
  } else {
    const exact = parseUnits(intent.amount!, decimals)
    if (exact <= 0n || exact >= maxInt256) throw mismatch
    amounts = [exact]
  }

  const expectedData = amounts.map(amount => {
    const call = encodeFunctionData({ abi, functionName: intent.action, args: [BigInt(id), amount, sender] })
    return intent.action === 'supply' && typeof intent.useAsCollateral === 'boolean' ? encodeFunctionData({
      abi, functionName: 'multicall', args: [[call, encodeFunctionData({
        abi, functionName: 'setUsingAsCollateral', args: [BigInt(id), intent.useAsCollateral, sender],
      })]],
    }) : call
  })
  for (const [index, tx] of plan.transactions.entries()) {
    const approve = approval && index === 0
    const allowed = approve ? [encodeFunctionData({ abi, functionName: 'approve', args: [spoke, amounts[0]] })] : expectedData
    if (tx.chainId !== 5042 || tx.from?.toLowerCase() !== sender.toLowerCase() ||
        tx.to?.toLowerCase() !== (approve ? token : spoke).toLowerCase() ||
        !allowed.some(expected => tx.data?.toLowerCase() === expected.toLowerCase()) || !/^(0+|0x0+)$/i.test(tx.value)) throw mismatch
  }
}
