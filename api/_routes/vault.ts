// api/vault.ts
// Arcis Protocol - USDC Yield Vault Backend Controller
// Provides vault metrics inspection, keeper diagnostics, and on-chain automated yield distribution.

import { createPublicClient, formatUnits, parseAbi } from 'viem'
import { arcTestnet, createNetworkTransport } from '../../src/config/networks/networkRegistry.js'
import { POOL_CONTRACTS } from '../../src/config/poolsConfig.js'
import { apiSuccess, apiError } from '../_utils/apiResponse.js'
import { hasOperatorToken } from '../_utils/operatorToken.js'
import { DistributionRefusedError, executeYieldDistribution, getKeeperStatus } from '../_utils/vaultKeeper.js'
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
 * Returns the public vault metrics. The server signer, its balance and the keeper status are added
 * only for a caller that presents HEALTH_CHECK_TOKEN as `x-health-token`, as in /api/health.
 */
export async function GET(req: Request) {
  try {
    const client = getPublicClient()
    const isOperator = hasOperatorToken(req, 'x-health-token', 'HEALTH_CHECK_TOKEN')
    const relayer = isOperator ? getRelayerAccount() : null

    const [totalAssets, totalDistributed, feeBps, shareDecimals] = await Promise.all([
      client.readContract({ address: YIELD_VAULT, abi: YIELD_VAULT_ABI, functionName: 'totalAssets' }),
      client.readContract({ address: YIELD_VAULT, abi: YIELD_VAULT_ABI, functionName: 'totalYieldDistributed' }),
      client.readContract({ address: YIELD_VAULT, abi: YIELD_VAULT_ABI, functionName: 'performanceFeeBps' }),
      client.readContract({ address: YIELD_VAULT, abi: YIELD_VAULT_ABI, functionName: 'decimals' }),
    ])

    const metrics = {
      vaultAddress: YIELD_VAULT,
      totalAssetsUsdc: formatUnits(totalAssets, 6),
      totalYieldDistributedUsdc: formatUnits(totalDistributed, 6),
      performanceFeePct: Number(feeBps) / 100,
      shareDecimals,
    }
    if (!isOperator) return apiSuccess(metrics)

    const vaultOwner = await client.readContract({ address: YIELD_VAULT, abi: YIELD_VAULT_ABI, functionName: 'owner' })
    let relayerUsdcBal: string | null = null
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
      ...metrics,
      vaultOwner,
      relayerAddress: relayer ? relayer.address : null,
      isRelayerOwner,
      relayerUsdcBalance: relayerUsdcBal,
      keeper: getKeeperStatus(),
    }, 200, { 'Cache-Control': 'no-store' })
  } catch (err: any) {
    // The full provider message can quote the RPC URL, which may carry an access key.
    console.error('[api/vault] Vault query failed:', err?.shortMessage || err?.name || 'unknown error')
    return apiError('Failed to inspect Yield Vault', 'VAULT_QUERY_FAILED', 500)
  }
}

/**
 * POST /api/vault
 * Distributes yield from the server signer. It spends the signer's USDC, so only an operator that
 * presents VAULT_OPERATOR_TOKEN as `x-vault-operator-token` may call it; without that secret in the
 * server environment nobody can, and the scheduled keeper is the only way.
 * Body: { amount?: number | string } (default: the keeper's amount)
 */
export async function POST(req: Request) {
  // Before the body is read or any key is loaded.
  if (!hasOperatorToken(req, 'x-vault-operator-token', 'VAULT_OPERATOR_TOKEN')) {
    return apiError('Operator token required.', 'UNAUTHORIZED', 401)
  }
  try {
    const text = await req.text()
    let body: any
    try {
      body = text.trim() ? JSON.parse(text) : {}
    } catch {
      return apiError('Invalid JSON body.', 'INVALID_JSON', 400)
    }

    const result = await executeYieldDistribution(body?.amount)
    return apiSuccess(result)
  } catch (err: any) {
    if (err instanceof DistributionRefusedError) return apiError(err.message, err.code, err.status)
    // viem errors keep the RPC URL in `message`, so only the short form is logged for them.
    console.error('[api/vault] Distribution failed:', err?.shortMessage || (err?.details ? err.name : err?.message))
    return apiError(err.shortMessage || 'Yield distribution failed', 'DISTRIBUTION_FAILED', 500)
  }
}
