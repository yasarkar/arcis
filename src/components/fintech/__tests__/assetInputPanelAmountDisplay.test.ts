import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AssetInputPanel } from '../AssetInputPanel'
import { formatTokenAmountDisplay } from '../../../utils/tokenAmountDisplay'

describe('AssetInputPanel amount display', () => {
  const amount = '0.004373739396023445'
  const amountDisplay = formatTokenAmountDisplay(amount, { decimals: 18 })

  it('shows a compact read-only output and exposes the exact amount in its title', () => {
    const html = renderToStaticMarkup(createElement(AssetInputPanel, {
      label: 'YOU RECEIVE', tokenSymbol: 'ETH', amount, amountDisplay, readOnly: true,
    }))
    expect(html).toContain('value="0.00437373"')
    expect(html).toContain(`title="${amount}"`)
  })

  it('shows a compact editable amount and balance while exposing their exact values', () => {
    const html = renderToStaticMarkup(createElement(AssetInputPanel, {
      label: 'YOU PAY', tokenSymbol: 'ETH', amount, amountDisplay, balanceDisplay: amountDisplay,
    }))
    expect(html).toContain('value="0.00437373"')
    expect(html).toContain(`title="${amount}"`)
    expect(html).not.toContain('readonly=""')
    expect(html).toContain('>0.00437373 ETH</button>')
    expect(html).toContain(`title="${amount} ETH"`)
  })

  it('keeps an editable threshold display from blocking form submission', () => {
    const tinyAmount = '0.000000000000000001'
    const html = renderToStaticMarkup(createElement(AssetInputPanel, {
      label: 'YOU PAY', tokenSymbol: 'ETH', amount: tinyAmount,
      amountDisplay: formatTokenAmountDisplay(tinyAmount, { decimals: 18 }),
    }))
    expect(html).toContain('value="&lt;0.00000001"')
    expect(html).not.toContain('pattern=')
  })
})
