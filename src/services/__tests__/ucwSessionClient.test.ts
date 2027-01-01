import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearUcwSession,
  finishPendingUcwSignOut,
  persistUcwSession,
  restoreUcwSession,
  signOutOfUcw,
  ucwMemorySessions,
  ucwStorageKey,
  watchUcwSignOut,
} from '../ucwSessionClient'

const OWN = '0x1111111111111111111111111111111111111111'
const OTHER = '0x2222222222222222222222222222222222222222'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
  }
}

const fetchMock = vi.fn()
let events: EventTarget

const answer = (ok: boolean, data: object = {}) => ({ ok, json: async () => ({ success: ok, ...data }) })
const clearedModes = () => fetchMock.mock.calls
  .filter(([url]) => String(url).includes('clearSession'))
  .map(([, init]) => JSON.parse(init.body).networkMode)

function signIn(mode: 'testnet' | 'mainnet', address = OWN) {
  localStorage.setItem(ucwStorageKey('address', mode), address)
  localStorage.setItem(ucwStorageKey('encryption_key', mode), 'key')
  localStorage.setItem(ucwStorageKey('token_expires_at', mode), String(Date.now() + 60_000))
  ucwMemorySessions[mode].userToken = `token-${mode}`
}

beforeEach(() => {
  events = new EventTarget()
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('sessionStorage', memoryStorage())
  vi.stubGlobal('window', events)
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  fetchMock.mockReset().mockResolvedValue(answer(true))
  for (const mode of ['testnet', 'mainnet'] as const) ucwMemorySessions[mode].userToken = ''
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('signing out', () => {
  it('ends the session of both network modes', async () => {
    signIn('testnet')
    signIn('mainnet')
    const done = signOutOfUcw(0)
    // Local credentials are gone before any request finishes.
    for (const mode of ['testnet', 'mainnet'] as const) {
      expect(ucwMemorySessions[mode].userToken).toBe('')
      expect(localStorage.getItem(ucwStorageKey('address', mode))).toBeNull()
      expect(localStorage.getItem(ucwStorageKey('encryption_key', mode))).toBeNull()
    }
    expect(await done).toBe(true)
    expect(clearedModes().sort()).toEqual(['mainnet', 'testnet'])
  })

  it('does not take an error answer for a sign-out, and finishes it later', async () => {
    fetchMock.mockResolvedValue(answer(false))
    expect(await clearUcwSession('mainnet', 0)).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(localStorage.getItem(ucwStorageKey('logout_pending', 'mainnet'))).toBe('1')

    fetchMock.mockReset().mockResolvedValue(answer(true))
    expect(await finishPendingUcwSignOut(0)).toBe(true)
    expect(clearedModes()).toEqual(['mainnet'])
    expect(localStorage.getItem(ucwStorageKey('logout_pending', 'mainnet'))).toBeNull()
    expect(await finishPendingUcwSignOut(0)).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('retries after a network error', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    expect(await clearUcwSession('testnet', 0)).toBe(true)
  })

  it('reaches the other tabs', () => {
    signIn('mainnet')
    const signedOut = vi.fn()
    const stop = watchUcwSignOut(signedOut)
    const send = (key: string | null, oldValue: string | null, newValue: string | null) =>
      events.dispatchEvent(Object.assign(new Event('storage'), { key, oldValue, newValue }))

    send('something_else', 'a', null)
    send(ucwStorageKey('address', 'mainnet'), null, OWN) // a sign-in where nobody was signed in
    expect(signedOut).not.toHaveBeenCalled()
    send(ucwStorageKey('address', 'mainnet'), OWN, null)
    expect(signedOut.mock.calls).toEqual([['mainnet']])
    expect(ucwMemorySessions.mainnet.userToken).toBe('')
    send(ucwStorageKey('address', 'mainnet'), OWN, OTHER)
    expect(signedOut).toHaveBeenCalledTimes(2)
    stop()
    send(null, null, null)
    expect(signedOut).toHaveBeenCalledTimes(2)
  })
})

describe('restoring a session', () => {
  it('accepts only the wallet this browser signed in with', async () => {
    signIn('testnet')
    fetchMock.mockResolvedValue(answer(true, { userToken: 't', address: OWN.toUpperCase().replace('0X', '0x') }))
    expect(await restoreUcwSession('testnet')).toMatchObject({ userToken: 't' })
    expect(ucwMemorySessions.testnet.userToken).toBe('t')
  })

  it.each([OTHER, '', undefined])('drops a cookie that names %s', async (address) => {
    signIn('testnet')
    fetchMock.mockResolvedValue(answer(true, { userToken: 'attacker', address }))
    expect(await restoreUcwSession('testnet')).toBe('mismatch')
    expect(ucwMemorySessions.testnet.userToken).toBe('')
    expect(localStorage.getItem(ucwStorageKey('address', 'testnet'))).toBeNull()
    expect(clearedModes()).toEqual(['testnet'])
  })

  it('asks for no token when nobody is signed in here', async () => {
    expect(await restoreUcwSession('testnet')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('storing a session', () => {
  it('takes the cookie back when the user signed out meanwhile', async () => {
    signIn('testnet')
    fetchMock.mockImplementationOnce(async () => {
      localStorage.removeItem(ucwStorageKey('address', 'testnet'))
      return answer(true, { address: OWN })
    })
    expect(await persistUcwSession({ userToken: 't' }, 'testnet')).toBeNull()
    expect(clearedModes()).toEqual(['testnet'])
  })
})

describe('app wiring', () => {
  const app = readFileSync(new URL('../../App.tsx', import.meta.url), 'utf8')
  const hook = readFileSync(new URL('../../hooks/useUserControlledWallet.ts', import.meta.url), 'utf8')

  it('Disconnect All signs out of Circle whichever wallet is active, and a failure is shown', () => {
    const handler = app.slice(app.indexOf('const handleDisconnectAll'), app.indexOf('setPreferredAuthSource(null)'))
    expect(handler).toContain('disconnectUcw()')
    expect(handler).not.toContain('if (isUcwConnected)')
    expect(app).toContain('{isSignOutUnconfirmed && (')
  })

  it('closes the previous session before a new login creates anything', () => {
    const login = hook.slice(hook.indexOf('const onLoginComplete = useCallback('))
    expect(login.indexOf('await clearUcwSession(mode)')).toBeGreaterThan(-1)
    expect(login.indexOf('await clearUcwSession(mode)')).toBeLessThan(login.indexOf('persistUcwSession('))
    expect(hook).toContain('watchUcwSignOut(')
  })
})
