import { encodeFunctionData, maxUint256, parseAbi, parseUnits, type Address } from 'viem'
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
  if (!intent.max && (!/^\d+(\.\d+)?$/.test(intent.amount ?? '') ||
      (intent.amount?.split('.')[1]?.length ?? 0) > decimals)) throw mismatch
  const amount = intent.max ? maxUint256 : parseUnits(intent.amount!, decimals)
  if (amount <= 0n || (!intent.max && amount >= maxUint256)) throw mismatch
  const sender = intent.sender as Address
  const call = encodeFunctionData({ abi, functionName: intent.action, args: [BigInt(id), amount, sender] })
  const collateral = intent.action === 'supply' && intent.useAsCollateral
  const data = collateral ? encodeFunctionData({
    abi, functionName: 'multicall', args: [[call, encodeFunctionData({
      abi, functionName: 'setUsingAsCollateral', args: [BigInt(id), true, sender],
    })]],
  }) : call
  const approval = plan.kind === 'approval_required'
  if ((!approval && plan.kind !== 'ready') || plan.transactions.length !== (approval ? 2 : 1) ||
      (approval && (!['supply', 'repay'].includes(intent.action) || intent.max))) throw mismatch
  for (const [index, tx] of plan.transactions.entries()) {
    const approve = approval && index === 0
    const expected = approve ? encodeFunctionData({ abi, functionName: 'approve', args: [spoke, amount] }) : data
    if (tx.chainId !== 5042 || tx.from?.toLowerCase() !== sender.toLowerCase() ||
        tx.to?.toLowerCase() !== (approve ? token : spoke).toLowerCase() ||
        tx.data?.toLowerCase() !== expected.toLowerCase() || !/^(0+|0x0+)$/i.test(tx.value)) throw mismatch
  }
}
