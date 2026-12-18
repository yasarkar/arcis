import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fetchUcwMainnetServerConfigured,
  isUcwMainnetConfigured,
  setServerUcwMainnetConfigured,
} from '../walletAuthPolicy'

describe('walletAuthPolicy server UCW Mainnet sync', () => {
  const originalAppId = process.env.VITE_CIRCLE_MAINNET_APP_ID

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    setServerUcwMainnetConfigured(null)
    if (originalAppId === undefined) delete process.env.VITE_CIRCLE_MAINNET_APP_ID
    else process.env.VITE_CIRCLE_MAINNET_APP_ID = originalAppId
  })

  it('disables Mainnet UCW when client App ID is set but server budgetStatus reports mainnetConfigured=false', async () => {
    process.env.VITE_CIRCLE_MAINNET_APP_ID = 'mainnet-app-id-123'
    expect(isUcwMainnetConfigured()).toBe(true)

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ success: true, mainnetConfigured: false }),
      })
    )

    const ready = await fetchUcwMainnetServerConfigured()
    expect(ready).toBe(false)
    expect(isUcwMainnetConfigured()).toBe(false)
  })

  it('keeps Mainnet UCW enabled when server confirms mainnetConfigured=true', async () => {
    process.env.VITE_CIRCLE_MAINNET_APP_ID = 'mainnet-app-id-123'

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ success: true, mainnetConfigured: true }),
      })
    )

    const ready = await fetchUcwMainnetServerConfigured()
    expect(ready).toBe(true)
    expect(isUcwMainnetConfigured()).toBe(true)
  })
})
