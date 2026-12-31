// A topic or a transaction word must be the word itself, not letters inside another one (ASK-ARCO-INCELEME.md, 31).
import { describe, expect, it } from 'vitest'
import { EXPLORE_TOPIC_CATEGORIES, isActionOrStrategyIntent, isTopicPrompt } from '../copilotTopics'

describe('topic matching', () => {
  it.each(['arc', 'usdc', 'a', 'base', 'fees', 'how', 'payment', 'What makes it', ' ? '])('does not take a fragment for a topic: %s', (text) => {
    expect(isTopicPrompt(text)).toBe(false)
  })

  it('knows every suggested question, with or without its end', () => {
    for (const { prompt, title } of EXPLORE_TOPIC_CATEGORIES.flatMap((topic) => topic.questions)) {
      expect(isTopicPrompt(prompt), prompt).toBe(true)
      expect(isTopicPrompt(title), title).toBe(true)
      expect(isTopicPrompt(`${prompt.replace(/[?.]$/, '').toUpperCase()} `), prompt).toBe(true)
    }
    expect(isTopicPrompt('How do token swaps work on Arcis')).toBe(true)
  })
})

describe('transaction words', () => {
  it.each(['scan all pools for arbitrage', 'total value locked', 'what is a wallet', 'signal', 'database fees', 'learn more', 'payment options', 'salary'])(
    'is not an action: %s', (text) => expect(isActionOrStrategyIntent(text)).toBe(false)
  )

  it.each(['EURC al', 'satın al', 'EURC almak istiyorum', '10 EURC sat', 'WETH satmak istiyorum', 'buy EURC', 'swapla', 'EURC çevir',
    "vault'a yatır", 'unstake', 'havuzları göster', 'start earning', "Base'e köprüle", 'bridge to base', 'gönder', 'öde', 'pay', 'transfer'])(
    'is still an action: %s', (text) => expect(isActionOrStrategyIntent(text)).toBe(true)
  )
})
