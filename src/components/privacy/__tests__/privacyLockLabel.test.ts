import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PRIVACY_LOCK_LABEL } from '../../../types/privacy'
import { PrivacyLockButton } from '../PrivacyLockButton'

const COMPONENTS = resolve(process.cwd(), 'src/components')
const sources = (readdirSync(COMPONENTS, { recursive: true }) as string[])
  .filter((file) => file.endsWith('.tsx'))
  .map((file) => ({ file, source: readFileSync(join(COMPONENTS, file), 'utf8') }))

describe('privacy lock wording', () => {
  it('says the details stay public on-chain', () => {
    expect(PRIVACY_LOCK_LABEL).toMatch(/hidden in this app/i)
    expect(PRIVACY_LOCK_LABEL).toMatch(/public on-chain/i)
  })

  // The lock only masks amounts on screen; no component encrypts a transaction.
  it('never claims encryption in a component', () => {
    expect(sources.length).toBeGreaterThan(50)
    const claims = sources.filter(({ source }) => /encrypted|post-quantum|lock & encrypt/i.test(source))
    expect(claims.map(({ file }) => file)).toEqual([])
  })

  it.each([
    'privacy/PrivacyLockButton.tsx',
    'history/HistoryItemCells.tsx',
    'history/HistoryQuickPreviewPopover.tsx',
    'ReceiptModal.tsx',
  ])('%s shows the shared label', (name) => {
    const entry = sources.find(({ file }) => file.replace(/\\/g, '/') === name)
    expect(entry?.source).toMatch(/\{PRIVACY_LOCK_LABEL\}/)
  })

  it('renders the honest label on the locked button', () => {
    const html = renderToStaticMarkup(createElement(PrivacyLockButton, { isPrivate: true, onToggle: () => {}, surface: 'light' }))
    expect(html).toContain(PRIVACY_LOCK_LABEL)
  })
})
