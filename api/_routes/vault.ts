// api/vault.ts
// Arcis Protocol - USDC Yield Vault Backend Controller
// Provides vault metrics inspection, keeper diagnostics, and on-chain automated yield distribution.

import { createPublicClient, formatUnits, parseAbi } from 'viem'
import { arcTestnet, createNetworkTransport } from '../../src/config/networks/networkRegistry.js'
import { POOL_CONTRACTS } from '../../src/config/poolsConfig.js'
import { apiSuccess, apiError } from '../_utils/apiResponse.js'
import { executeYieldDistribution, getKeeperStatus } from '../_utils/vaultKeeper.js'
import { getServerSignerAccount } from '../_utils/serverSigner.js'

const ARC_USDC = POOL_CONTRACTS.USDC
const YIELD_VAULT = POOL_CONTRACTS.YIELD_VAULT

const ERC20_ABI = parseAbi([
  'function balanceOf(address account) view returns (uint256)',
])

const YIELD_VAULT_ABI = parseAbi([
  'function owner() view returns (address)',
  'function totalAssets() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function totalYieldDistributed() view returns (uint256)',
  'function performanceFeeBps() view returns (uint256)',
  'function decimals() view returns (uint8)',
])

function getPublicClient() {
  return createPublicClient({
    chain: arcTestnet,
    transport: createNetworkTransport('Arc_Testnet'),
  })
}

// ARC-011: dedicated server signer only (RELAYER_TESTNET_PRIVATE_KEY); the deploy key
// in PRIVATE_KEY is never used to sign vault operations.
function getRelayerAccount() {
  return getServerSignerAccount({ forVault: true })
}

/**
 * GET /api/vault
 * Returns current vault on-chain stats, relayer distributor readiness, and keeper status.
 */
export async function GET(_req: Request) {
  try {
    const client = getPublicClient()
    const relayer = getRelayerAccount()

    const [vaultOwner, totalAssets, totalDistributed, feeBps, shareDecimals] = await Promise.all([
      client.readContract({ address: YIELD_VAULT, abi: YIELD_VAULT_ABI, functionName: 'owner' }),
      client.readContract({ address: YIELD_VAULT, abi: YIELD_VAULT_ABI, functionName: 'totalAssets' }),
      client.readContract({ address: YIELD_VAULT, abi: YIELD_VAULT_ABI, functionName: 'totalYieldDistributed' }),
      client.readContract({ address: YIELD_VAULT, abi: YIELD_VAULT_ABI, functionName: 'performanceFeeBps' }),
      client.readContract({ address: YIELD_VAULT, abi: YIELD_VAULT_ABI, functionName: 'decimals' }),
    ])

    let relayerUsdcBal = '0'
    let isRelayerOwner = false

    if (relayer) {
      isRelayerOwner = relayer.address.toLowerCase() === vaultOwner.toLowerCase()
      try {
        const bal = await client.readContract({
          address: ARC_USDC,
          abi: ERC20_ABI,
          functionName: 'balanceOf',
          args: [relayer.address],
        })
        relayerUsdcBal = formatUnits(bal, 6)
      } catch (e) {
        console.warn('[api/vault] Failed to read relayer USDC balance:', e)
      }
    }

    return apiSuccess({
      vaultAddress: YIELD_VAULT,
      vaultOwner,
      totalAssetsUsdc: formatUnits(totalAssets, 6),
      totalYieldDistributedUsdc: formatUnits(totalDistributed, 6),
      performanceFeePct: Number(feeBps) / 100,
      shareDecimals,
      relayerAddress: relayer ? relayer.address : null,
      isRelayerOwner,
      relayerUsdcBalance: relayerUsdcBal,
      keeper: getKeeperStatus(),
    })
  } catch (err: any) {
    return apiError(err.message || 'Failed to inspect Yield Vault', 'VAULT_QUERY_FAILED', 500)
  }
}

/**
 * POST /api/vault
 * Triggers yield injection into YieldVault via relayer.
 * Body: { amount?: number | string } (default: 5 USDC)
 */
export async function POST(req: Request) {
  try {
    let body: any = {}
    try {
      body = await req.json()
    } catch {
      // Empty body is okay, use default
    }

    const amountNum = body.amount !== undefined ? parseFloat(String(body.amount)) : 5
    if (isNaN(amountNum) || amountNum <= 0) {
      return apiError('Invalid amount. Must be a positive number of USDC.', 'INVALID_AMOUNT', 400)
    }

    const result = await executeYieldDistribution(amountNum)
    return apiSuccess(result)
  } catch (err: any) {
    return apiError(err.shortMessage || err.message || 'Yield distribution failed', 'DISTRIBUTION_FAILED', 500)
  }
}
