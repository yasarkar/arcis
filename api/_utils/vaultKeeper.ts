// api/_utils/vaultKeeper.ts
// Arcis Protocol - Automated USDC Yield Vault Keeper Service
// Periodically checks accumulated platform revenue and executes on-chain distributeYield.

import {
  createPublicClient,
  createWalletClient,
  parseUnits,
  formatUnits,
  parseAbi,
} from 'viem'
import {
  arcTestnet,
  createNetworkTransport,
  getExplorerTxUrl,
} from '../../src/config/networks/networkRegistry.js'
import { POOL_CONTRACTS } from '../../src/config/poolsConfig.js'
import { checkRateLimit } from './rateLimiter.js'
import { getServerSignerAccount } from './serverSigner.js'

const ARC_USDC = POOL_CONTRACTS.USDC
const YIELD_VAULT = POOL_CONTRACTS.YIELD_VAULT

const ERC20_ABI = parseAbi([
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
])

const YIELD_VAULT_ABI = parseAbi([
  'function owner() view returns (address)',
  'function totalAssets() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function totalYieldDistributed() view returns (uint256)',
  'function performanceFeeBps() view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function distributeYield(uint256 amount) external',
])

/**
 * Hard limits for every distribution, scheduled or requested. They bound the loss when the operator
 * token leaks or a setting is wrong; the hourly default (5 USDC) stays far below both.
 */
export const MAX_DISTRIBUTION_USDC = 25
export const MAX_DISTRIBUTIONS_PER_DAY = 48
const DAY_MS = 24 * 60 * 60 * 1000

/** A distribution that was refused before anything was signed. */
export class DistributionRefusedError extends Error {
  constructor(message: string, readonly code: string, readonly status: number) {
    super(message)
    this.name = 'DistributionRefusedError'
  }
}

/** USDC units of a plain decimal amount within the limit. "5abc", "1e3" and a seventh decimal are refused. */
export function parseDistributionAmount(amount: unknown): bigint {
  const text = typeof amount === 'number' || typeof amount === 'string' ? String(amount).trim() : ''
  const units = /^\d{1,9}(\.\d{1,6})?$/.test(text) ? parseUnits(text, 6) : 0n
  if (units <= 0n) {
    throw new DistributionRefusedError('Invalid amount. Must be a positive number of USDC.', 'INVALID_AMOUNT', 400)
  }
  if (units > parseUnits(String(MAX_DISTRIBUTION_USDC), 6)) {
    throw new DistributionRefusedError(`Amount exceeds the limit of ${MAX_DISTRIBUTION_USDC} USDC per distribution.`, 'AMOUNT_LIMIT_EXCEEDED', 400)
  }
  return units
}

export interface KeeperStatus {
  enabled: boolean
  isRunning: boolean
  lastRunTimestamp: number | null
  lastRunTxHash: string | null
  lastError: string | null
  intervalMinutes: number
  distributeAmountUsdc: number
  totalAutomatedDistributions: number
}

const keeperState: KeeperStatus = {
  enabled: process.env.VAULT_KEEPER_TESTNET_ENABLED !== 'false',
  isRunning: false,
  lastRunTimestamp: null,
  lastRunTxHash: null,
  lastError: null,
  intervalMinutes: parseInt(process.env.VAULT_KEEPER_TESTNET_INTERVAL_MINUTES || '60', 10), // Default: every 1 hour
  distributeAmountUsdc: parseFloat(process.env.VAULT_KEEPER_TESTNET_AMOUNT_USDC || '5'), // Default: 5 USDC per tick
  totalAutomatedDistributions: 0,
}

let timerHandle: NodeJS.Timeout | null = null
let isDistributing = false

function getPublicClient() {
  return createPublicClient({
    chain: arcTestnet,
    transport: createNetworkTransport('Arc_Testnet'),
  })
}

// ARC-011: the vault signer is a dedicated key (RELAYER_TESTNET_PRIVATE_KEY).
// The Foundry deploy key (PRIVATE_KEY) is never used for fund movement.
function getRelayerAccount() {
  return getServerSignerAccount({ forVault: true })
}

/**
 * Execute on-chain yield distribution via the relayer account. One runs at a time in this process:
 * two would share the signer's nonce and allowance.
 */
export async function executeYieldDistribution(amountUsdc?: number | string) {
  const amountUnits = parseDistributionAmount(amountUsdc ?? keeperState.distributeAmountUsdc)
  if (isDistributing) {
    throw new DistributionRefusedError('Another distribution is still running.', 'DISTRIBUTION_IN_PROGRESS', 409)
  }
  isDistributing = true
  try {
    return await distribute(amountUnits)
  } finally {
    isDistributing = false
  }
}

async function distribute(amountUnits: bigint) {
  const amountToDistribute = formatUnits(amountUnits, 6)
  const client = getPublicClient()
  const relayer = getRelayerAccount()
  if (!relayer) {
    throw new Error('No server signer key configured: set RELAYER_TESTNET_PRIVATE_KEY (PRIVATE_KEY is reserved for the Foundry deploy scripts)')
  }

  const vaultOwner = await client.readContract({
    address: YIELD_VAULT,
    abi: YIELD_VAULT_ABI,
    functionName: 'owner',
  })

  if (relayer.address.toLowerCase() !== vaultOwner.toLowerCase()) {
    throw new Error(`Relayer (${relayer.address}) is not the owner of YieldVault (${vaultOwner})`)
  }

  // Verify USDC Balance
  const signerBal = await client.readContract({
    address: ARC_USDC,
    abi: ERC20_ABI,
    functionName: 'balanceOf',
    args: [relayer.address],
  })

  if (signerBal < amountUnits) {
    throw new Error(`Insufficient relayer USDC. Required: ${amountToDistribute}, Available: ${formatUnits(signerBal, 6)}`)
  }

  const daily = await checkRateLimit('vaultDistribution', MAX_DISTRIBUTIONS_PER_DAY, DAY_MS)
  if (!daily.allowed) {
    throw new DistributionRefusedError(`The limit of ${MAX_DISTRIBUTIONS_PER_DAY} distributions per day is reached.`, 'DISTRIBUTION_LIMIT_REACHED', 429)
  }

  const walletClient = createWalletClient({
    account: relayer,
    chain: arcTestnet,
    transport: createNetworkTransport('Arc_Testnet'),
  })

  // Approve if needed
  const currentAllowance = await client.readContract({
    address: ARC_USDC,
    abi: ERC20_ABI,
    functionName: 'allowance',
    args: [relayer.address, YIELD_VAULT],
  })

  if (currentAllowance < amountUnits) {
    console.log(`[VaultKeeper] Approving ${amountToDistribute} USDC for YieldVault...`)
    const approveTx = await walletClient.writeContract({
      address: ARC_USDC,
      abi: ERC20_ABI,
      functionName: 'approve',
      args: [YIELD_VAULT, amountUnits],
    })
    const approval = await client.waitForTransactionReceipt({ hash: approveTx })
    if (approval.status !== 'success') throw new Error(`USDC approval reverted (${approveTx})`)
  }

  // Execute distributeYield
  console.log(`[VaultKeeper] Broadcasting distributeYield(${amountToDistribute} USDC)...`)
  const txHash = await walletClient.writeContract({
    address: YIELD_VAULT,
    abi: YIELD_VAULT_ABI,
    functionName: 'distributeYield',
    args: [amountUnits],
  })

  const receipt = await client.waitForTransactionReceipt({ hash: txHash })
  if (receipt.status !== 'success') throw new Error(`distributeYield reverted (${txHash})`)

  const [newAssets, newDistributed] = await Promise.all([
    client.readContract({ address: YIELD_VAULT, abi: YIELD_VAULT_ABI, functionName: 'totalAssets' }),
    client.readContract({ address: YIELD_VAULT, abi: YIELD_VAULT_ABI, functionName: 'totalYieldDistributed' }),
  ])

  keeperState.lastRunTimestamp = Date.now()
  keeperState.lastRunTxHash = txHash
  keeperState.lastError = null
  keeperState.totalAutomatedDistributions += 1

  console.log(`[VaultKeeper] ✅ Yield Distributed successfully! Tx: ${txHash} | Total Assets: ${formatUnits(newAssets, 6)} USDC`)

  return {
    txHash,
    status: receipt.status,
    grossDistributedUsdc: amountToDistribute,
    newTotalAssetsUsdc: formatUnits(newAssets, 6),
    newTotalYieldDistributedUsdc: formatUnits(newDistributed, 6),
    explorerUrl: getExplorerTxUrl(undefined, txHash),
  }
}

/**
 * Single keeper tick: checks readiness and executes distribution.
 */
async function keeperTick() {
  if (keeperState.isRunning) {
    return
  }

  keeperState.isRunning = true
  try {
    const relayer = getRelayerAccount()
    if (!relayer) {
      console.log('[VaultKeeper] Skipping: relayer key not configured.')
      return
    }

    const client = getPublicClient()
    const vaultOwner = await client.readContract({
      address: YIELD_VAULT,
      abi: YIELD_VAULT_ABI,
      functionName: 'owner',
    })

    if (relayer.address.toLowerCase() !== vaultOwner.toLowerCase()) {
      console.log(`[VaultKeeper] Relayer (${relayer.address}) is not vault owner (${vaultOwner}). Skipping.`)
      return
    }

    const relayerBal = await client.readContract({
      address: ARC_USDC,
      abi: ERC20_ABI,
      functionName: 'balanceOf',
      args: [relayer.address],
    })

    const requiredUnits = parseUnits(keeperState.distributeAmountUsdc.toString(), 6)
    if (relayerBal < requiredUnits) {
      console.warn(`[VaultKeeper] Low relayer balance: ${formatUnits(relayerBal, 6)} USDC < ${keeperState.distributeAmountUsdc} USDC`)
      return
    }

    await executeYieldDistribution(keeperState.distributeAmountUsdc)
  } catch (err: any) {
    keeperState.lastError = err?.message || String(err)
    console.error('[VaultKeeper] Tick failed:', keeperState.lastError)
  } finally {
    keeperState.isRunning = false
  }
}

/**
 * Start the Vault Keeper background loop.
 */
export function startVaultKeeper() {
  if (!keeperState.enabled) {
    console.log('[VaultKeeper] Disabled via VAULT_KEEPER_TESTNET_ENABLED=false')
    return
  }

  if (timerHandle) {
    clearInterval(timerHandle)
  }

  const intervalMs = Math.max(keeperState.intervalMinutes, 1) * 60 * 1000
  console.log(`[VaultKeeper] 🤖 Initialized. Running every ${keeperState.intervalMinutes}m (${keeperState.distributeAmountUsdc} USDC/tick).`)

  // Initial check after 30 seconds of server startup
  setTimeout(() => {
    keeperTick().catch((e) => console.error('[VaultKeeper] Initial tick error:', e))
  }, 30000)

  // Periodic timer
  timerHandle = setInterval(() => {
    keeperTick().catch((e) => console.error('[VaultKeeper] Interval tick error:', e))
  }, intervalMs)
}

/**
 * Stop the Vault Keeper background loop.
 */
export function stopVaultKeeper() {
  if (timerHandle) {
    clearInterval(timerHandle)
    timerHandle = null
  }
  console.log('[VaultKeeper] Stopped.')
}

/**
 * Get current keeper diagnostics and stats.
 */
export function getKeeperStatus(): KeeperStatus {
  return { ...keeperState }
}
