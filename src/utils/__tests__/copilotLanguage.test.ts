import { describe, expect, it } from 'vitest'
import { EXPLORE_TOPIC_CATEGORIES } from '../../config/copilotTopics'
import { conversationLanguage, detectCopilotLanguage } from '../copilotLanguage'

const TO = '0x2222222222222222222222222222222222222222'

describe('the language Ask Arco answers in', () => {
  it.each([
    'merhaba', 'Arcis nedir?', "USDC'yi EURC'ye cevir", "Base'e 5 USDC köprüle", 'bakiyem ne kadar', 'ne yapmaliyim',
    'memo nedir?', 'arbitraj tara', 'son 24 saatin gateway akış raporu', '250 yap', 'evet', `/send 5 USDC ${TO} adresine gönder`,
  ])('Turkish: %s', (text) => expect(detectCopilotLanguage(text)).toBe('tr'))

  it.each([
    'hello', 'What is EURC?', "what's my balance", 'swap 10 USDC to EURC', 'make it 250', 'I have 5 USDC on Arc',
    // A memo is data: its language is the recipient's business.
    `send 5 USDC to ${TO} memo: Ayşe için kira`,
  ])('English: %s', (text) => expect(detectCopilotLanguage(text)).toBe('en'))

  it.each(['', 'not: kira', '250 USDC', 'usdc eurc', '/swap 10 USDC to EURC', '/strategy', TO])('does not guess: "%s"', (text) =>
    expect(detectCopilotLanguage(text)).toBeUndefined())

  it('reads nothing from a button', () => {
    for (const { prompt, title } of EXPLORE_TOPIC_CATEGORIES.flatMap((category) => category.questions)) {
      expect(detectCopilotLanguage(prompt), prompt).toBeUndefined()
      expect(detectCopilotLanguage(title), title).toBeUndefined()
    }
  })

  it('falls back to the newest message of the user that shows one', () => {
    const history = [
      { role: 'user', content: 'What is EURC?' }, { role: 'user', content: 'bakiyem ne kadar' },
      { role: 'assistant', content: 'Here is your balance.' }, { role: 'user', content: '250 USDC' },
    ]
    expect(conversationLanguage('/strategy', history)).toBe('tr')
    expect(conversationLanguage('send it to me', history)).toBe('en')
    expect(conversationLanguage('/strategy')).toBeUndefined()
  })
})
