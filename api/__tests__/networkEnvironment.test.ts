import { afterEach, describe, expect, it, vi } from 'vitest'
import { getCircleApiKey } from '../_utils/circleCredentials.js'

describe('network environment isolation', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('never substitutes the other Circle credential', () => {
    vi.stubEnv('CIRCLE_TESTNET_API_KEY', 'sandbox')
    vi.stubEnv('CIRCLE_MAINNET_API_KEY', '')
    expect(getCircleApiKey('mainnet')).toBe('')
    expect(getCircleApiKey('testnet')).toBe('sandbox')
    vi.stubEnv('CIRCLE_TESTNET_API_KEY', '')
    vi.stubEnv('CIRCLE_MAINNET_API_KEY', 'production')
    expect(getCircleApiKey('testnet')).toBe('')
    expect(getCircleApiKey('mainnet')).toBe('production')
  })

  it.each(['testnet', 'mainnet'])('selects the %s treasury and fee settings', async (mode) => {
    vi.stubEnv('VITE_APP_ENV', mode)
    vi.stubEnv('VITE_TESTNET_EVM_TREASURY_ADDRESS', '0x1111111111111111111111111111111111111111')
    vi.stubEnv('VITE_MAINNET_EVM_TREASURY_ADDRESS', '0x2222222222222222222222222222222222222222')
    vi.stubEnv('VITE_TESTNET_BRIDGE_FEE_BPS', '5')
    vi.stubEnv('VITE_MAINNET_BRIDGE_FEE_BPS', '9')
    const { TREASURY_ADDRESS, BRIDGE_CUSTOM_FEE_CONFIG } = await import('../../src/config/fees.js')
    expect(TREASURY_ADDRESS).toBe(process.env[`VITE_${mode.toUpperCase()}_EVM_TREASURY_ADDRESS`])
    expect(BRIDGE_CUSTOM_FEE_CONFIG.percentageBps).toBe(mode === 'testnet' ? 5 : 9)
  })

  it('isolates runtime Mainnet bridge fees and treasury when VITE_APP_ENV=testnet (dual-mode)', async () => {
    vi.stubEnv('VITE_APP_ENV', 'testnet')
    vi.stubEnv('VITE_TESTNET_EVM_TREASURY_ADDRESS', '0x1111111111111111111111111111111111111111')
    vi.stubEnv('VITE_TESTNET_BRIDGE_FEE_ENABLED', 'true')
    vi.stubEnv('VITE_TESTNET_BRIDGE_FEE_BPS', '5')
    vi.stubEnv('VITE_TESTNET_BRIDGE_FEE_MIN_USDC', '0.10')
    vi.stubEnv('VITE_TESTNET_BRIDGE_FEE_MAX_USDC', '1.00')
    vi.stubEnv('VITE_TESTNET_BRIDGE_FEE_RECIPIENT', '')

    vi.stubEnv('VITE_MAINNET_EVM_TREASURY_ADDRESS', '0x2222222222222222222222222222222222222222')
    vi.stubEnv('VITE_MAINNET_BRIDGE_FEE_ENABLED', 'false')
    vi.stubEnv('VITE_MAINNET_BRIDGE_FEE_BPS', '12')
    vi.stubEnv('VITE_MAINNET_BRIDGE_FEE_MIN_USDC', '0.25')
    vi.stubEnv('VITE_MAINNET_BRIDGE_FEE_MAX_USDC', '2.50')
    vi.stubEnv('VITE_MAINNET_BRIDGE_FEE_RECIPIENT', '')

    const {
      getBridgeCustomFeeConfig,
      getBridgeFeeRecipient,
      getBridgePlatformFeeValue,
      isBridgePlatformFeeCharged,
    } = await import('../../src/config/fees.js')

    // Testnet remains enabled and routes to testnet treasury
    expect(isBridgePlatformFeeCharged({ bridgeMode: 'direct', authSource: 'evm', networkMode: 'testnet' })).toBe(true)
    expect(getBridgePlatformFeeValue(1000, 'testnet')).toBe(0.5)
    expect(getBridgeFeeRecipient('Arc_Testnet', 'testnet')).toBe('0x1111111111111111111111111111111111111111')

    // Mainnet stays disabled (must NOT inherit testnet enabled flag or testnet treasury)
    expect(isBridgePlatformFeeCharged({ bridgeMode: 'direct', authSource: 'evm', networkMode: 'mainnet' })).toBe(false)
    expect(getBridgePlatformFeeValue(1000, 'mainnet')).toBe(0)
    expect(getBridgeFeeRecipient('Arc', 'mainnet')).toBe('0x2222222222222222222222222222222222222222')
    expect(getBridgeCustomFeeConfig('mainnet')).toMatchObject({
      enabled: false,
      percentageBps: 12,
      minUsdc: 0.25,
      maxUsdc: 2.5,
      recipientAddress: '0x2222222222222222222222222222222222222222',
    })

    // Enabling mainnet fee with missing mainnet treasury must fail closed (never fall back to testnet treasury)
    vi.stubEnv('VITE_MAINNET_BRIDGE_FEE_ENABLED', 'true')
    vi.stubEnv('VITE_MAINNET_EVM_TREASURY_ADDRESS', '')
    expect(isBridgePlatformFeeCharged({ bridgeMode: 'direct', authSource: 'evm', networkMode: 'mainnet' })).toBe(false)
    expect(getBridgeFeeRecipient('Arc', 'mainnet')).toBe('')
    expect(getBridgePlatformFeeValue(1000, 'mainnet')).toBe(0)

    // Percentage-only Mainnet bridge fee (minUsdc=0, bps>0) must still be treated as charged
    vi.stubEnv('VITE_MAINNET_EVM_TREASURY_ADDRESS', '0x2222222222222222222222222222222222222222')
    vi.stubEnv('VITE_MAINNET_BRIDGE_FEE_MIN_USDC', '0')
    vi.stubEnv('VITE_MAINNET_BRIDGE_FEE_BPS', '5')
    expect(isBridgePlatformFeeCharged({ bridgeMode: 'direct', authSource: 'evm', networkMode: 'mainnet' })).toBe(true)
    expect(getBridgePlatformFeeValue(1000, 'mainnet')).toBe(0.5)
  })
})
