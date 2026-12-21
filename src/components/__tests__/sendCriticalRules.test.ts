import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  isCircleUcwChain,
  normalizeCircleBlockchain,
} from '../../utils/circleBlockchain'
import {
  isGatewayBalanceInsufficient,
  maxUsdcAfterFee,
  parseUsdcUnits,
} from '../../utils/bridgeAmountUtils'
import { GATEWAY_DOMAINS_TESTNET } from '../../config/gatewayConfig'

describe('normalizeCircleBlockchain fail-closed mapping (critical fix #2)', () => {
  it('keeps resolving every whitelisted chain correctly', () => {
    expect(normalizeCircleBlockchain('Arc_Testnet')).toBe('ARC-TESTNET')
    expect(normalizeCircleBlockchain('Base_Sepolia')).toBe('BASE-SEPOLIA')
    expect(normalizeCircleBlockchain('Ethereum_Sepolia')).toBe('ETH-SEPOLIA')
    expect(normalizeCircleBlockchain('Arbitrum_Sepolia')).toBe('ARB-SEPOLIA')
    expect(normalizeCircleBlockchain('Optimism_Sepolia')).toBe('OP-SEPOLIA')
    expect(normalizeCircleBlockchain('Avalanche_Fuji')).toBe('AVAX-FUJI')
    expect(normalizeCircleBlockchain('Polygon_Amoy_Testnet')).toBe('MATIC-AMOY')
    expect(normalizeCircleBlockchain('Polygon_Amoy')).toBe('MATIC-AMOY')
    expect(normalizeCircleBlockchain('Unichain_Sepolia')).toBe('UNI-SEPOLIA')
    expect(normalizeCircleBlockchain('Monad_Testnet')).toBe('MONAD-TESTNET')
  })

  it('keeps the documented empty/undefined default', () => {
    expect(normalizeCircleBlockchain()).toBe('ARC-TESTNET')
    expect(normalizeCircleBlockchain('')).toBe('ARC-TESTNET')
  })

  it('still tolerates display-style inputs via key canonicalization', () => {
    expect(normalizeCircleBlockchain('Arc Testnet')).toBe('ARC-TESTNET')
    expect(normalizeCircleBlockchain('base sepolia')).toBe('BASE-SEPOLIA')
  })

  it('never guesses a substitute chain for unknown networks', () => {
    // regression: these used to collapse into ETH-SEPOLIA (wrong-chain transfer risk)
    expect(() => normalizeCircleBlockchain('World_Chain_Sepolia')).toThrow()
    expect(() => normalizeCircleBlockchain('Linea_Sepolia')).toThrow()
    expect(() => normalizeCircleBlockchain('HyperEVM_Testnet')).toThrow()
    expect(() => normalizeCircleBlockchain('Sei_Testnet')).toThrow()
    expect(() => normalizeCircleBlockchain('Sonic_Testnet')).toThrow()
    expect(() => normalizeCircleBlockchain('Cronos_Testnet')).toThrow()
    expect(() => normalizeCircleBlockchain('Plasma_Testnet')).toThrow()
  })

  it('flags exactly the Circle-UCW-capable chains', () => {
    expect(isCircleUcwChain('Arc_Testnet')).toBe(true)
    expect(isCircleUcwChain('Base_Sepolia')).toBe(true)
    expect(isCircleUcwChain('Unichain_Sepolia')).toBe(true)
    expect(isCircleUcwChain('Monad_Testnet')).toBe(true)
    expect(isCircleUcwChain('HyperEVM_Testnet')).toBe(false)
    expect(isCircleUcwChain('Cronos_Testnet')).toBe(false)
    expect(isCircleUcwChain(undefined)).toBe(false)
  })
})

describe('Gateway live-quote balance math — exact 6-decimal amount + maxFee rule (critical fix #3)', () => {
  it('allows sub-dollar L2 transfers when live /estimate fee is small (no 1.0 USDC static floor)', () => {
    expect(parseUsdcUnits('0.09')).toBe(90_000n)
    expect(isGatewayBalanceInsufficient('0.078', '0.09', 11_001n)).toBe(false)
    expect(isGatewayBalanceInsufficient('0.079', '0.09', 11_001n)).toBe(true)
    expect(maxUsdcAfterFee('0.09', 13_001n)).toBe('0.076999')
  })

  it('returns 0 max sendable when balance is below the live Gateway fee', () => {
    expect(maxUsdcAfterFee('0.01', 11_001n)).toBe('0')
    expect(isGatewayBalanceInsufficient('0.001', '0.01', 11_001n)).toBe(true)
  })

  it('matches exact BigInt single-domain requirement amount + live maxFee', () => {
    expect(isGatewayBalanceInsufficient('98.9', '100', 1_100_000n)).toBe(false)
    expect(isGatewayBalanceInsufficient('98.900001', '100', 1_100_000n)).toBe(true)
  })
})

describe('SendModal Gateway mode network restrictions & safeguards', () => {
  const sendModalSource = readFileSync(new URL('../SendModal.tsx', import.meta.url), 'utf8')

  it('does not contain misleading "Bridge is not supported on" in Gateway send error message', () => {
    expect(sendModalSource).not.toMatch(/Bridge is not supported on/)
    expect(sendModalSource).toMatch(/Circle Gateway is not supported on/)
  })

  it('filters out non-Gateway and unsupported wallet networks dynamically via walletNetworkResolver', () => {
    expect(sendModalSource).toContain('getWalletSupportedChains(')
    expect(sendModalSource).toContain("surface: 'send'")
    expect(sendModalSource).toContain('mode: sendMode')
    expect(sendModalSource).toContain('getChainSupportedTokens(')
  })

  it('locks CTA button with explicit message if an unsupported Gateway network is active', () => {
    expect(sendModalSource).toMatch(/sendMode === 'gateway' && gatewayDomains\[selectedChain\] === undefined/)
    expect(sendModalSource).toMatch(/NOT SUPPORTED ON GATEWAY/)
  })

  it('guarantees Morph Testnet is not in GATEWAY_DOMAINS_TESTNET', () => {
    expect(GATEWAY_DOMAINS_TESTNET['Morph_Testnet']).toBeUndefined()
  })

  it('wires Mainnet & Testnet Transaction Settings honestly and hides settings in Gateway mode', () => {
    expect(sendModalSource).toContain("sendMode !== 'gateway'")
    expect(sendModalSource).toContain('mainnetPriority={isMainnet ? (isUcwSession ? \'circle\' : \'evm\') : undefined}')
    expect(sendModalSource).toContain('feeMode={sendFeeMode}')
    expect(sendModalSource).toContain("'circle-testnet'")
    expect(sendModalSource).toContain('SPONSORED')
    expect(sendModalSource).toContain('mainnetFeePreview={')
    expect(sendModalSource).toContain('arcLiveFeePreview={')
    expect(sendModalSource).toMatch(/sendToken\(provider,\s*selectedChain,\s*activeToken,\s*recipient,\s*amount,\s*\{[\s\S]*speedTier[\s\S]*networkMode/)
  })
})

