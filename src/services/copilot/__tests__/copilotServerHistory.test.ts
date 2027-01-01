// Contact names stay in the browser: what /api/copilot receives of the chat has no name, no card and no receipt.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryArcisLLM } from '../../llmService'
import type { PortfolioSnapshot } from '../../portfolioContextService'
import type { CopilotMessage } from '../../../types/marketplace'
import { isDraftDecimal } from '../../../utils/copilotAmount'
import { withoutContactNames } from '../../../utils/copilotContacts'
import { saveRecipient, setRecipientOwner } from '../../../utils/recentRecipients'

const ME = '0x1111111111111111111111111111111111111111'
const OTHER_WALLET = '0x4444444444444444444444444444444444444444'
const AHMET = '0x2222222222222222222222222222222222222222'
const ZEYNEP = '0x3333333333333333333333333333333333333333'

let sent: any[] = []
beforeEach(() => {
  const store = new Map<string, string>()
  const localStorage = {
    get length() { return store.size },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  }
  vi.stubGlobal('localStorage', localStorage)
  vi.stubGlobal('window', { localStorage, dispatchEvent: () => true })
  sent = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes('/api/copilot')) sent.push(JSON.parse(String(init?.body)))
    return Response.json({ success: true, message: 'ok' })
  }))
  setRecipientOwner(OTHER_WALLET)
  saveRecipient({ address: ZEYNEP, chainFamily: 'evm', label: 'Zeynep' })
  setRecipientOwner(ME)
  saveRecipient({ address: AHMET, chainFamily: 'evm', label: 'Ahmet Yılmaz' })
})
afterEach(() => {
  setRecipientOwner('')
  vi.unstubAllGlobals()
})

describe('history sent to the server', () => {
  it('has only the role and the text of a turn, without the names of any wallet', async () => {
    const history = [
      { id: '1', role: 'user', content: "ahmet yılmaz'a 5 USDC gönder", timestamp: 1 },
      { id: '2', role: 'assistant', content: 'Review the transfer.', timestamp: 2, actionPayload: { type: 'interactive_send', title: '', data: { recipient: AHMET, amount: 5 } }, receipt: { status: 'SUCCESS', recipient: AHMET } },
      { id: '3', role: 'user', content: 'Zeynebe değil, Zeynep için ne önerirsin?', timestamp: 3 },
    ] as unknown as CopilotMessage[]
    await queryArcisLLM('merhaba, nasılsın?', ME, history, { liquidUsdc: 5 } as unknown as PortfolioSnapshot)
    expect(sent).toHaveLength(1)
    expect(sent[0].chatHistory[0]).toEqual({ role: 'user', content: "[contact]'a 5 USDC gönder" })
    expect(sent[0].chatHistory[1]).toEqual({ role: 'assistant', content: 'Review the transfer.' })
    expect(sent[0].chatHistory[2].content).toContain('[contact] için')
    expect(JSON.stringify(sent[0].chatHistory)).not.toContain(AHMET)
  })

  it('replaces whole names with their endings and nothing else', () => {
    const names = ['Ahmet', 'Ahmet Yılmaz', 'Ayşe', 'Can']
    expect(withoutContactNames('AHMETE, ayseye ve Ahmet Yılmaz\'ın cüzdanına', names)).toBe("[contact], [contact] ve [contact]'ın cüzdanına")
    for (const text of ['can you send 5 USDC?', 'Ahmetoğlu kim?', 'cancel', 'canlı fiyat', '5 USDC']) expect(withoutContactNames(text, names)).toBe(text)
    expect(withoutContactNames('Ahmet', [])).toBe('Ahmet')
  })
})

describe('amount text of a draft', () => {
  it('is a plain decimal of at most 80 characters', () => {
    for (const value of ['1', '0.5', '5.', '.5', '1'.repeat(80)]) expect(isDraftDecimal(value), value).toBe(true)
    for (const value of ['', '.', '1e5', '-1', '1,5', `${'1'.repeat(40)}x`, '1'.repeat(81), 5, undefined]) expect(isDraftDecimal(value), String(value)).toBe(false)
  })
})
