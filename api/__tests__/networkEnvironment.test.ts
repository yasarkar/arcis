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
})
