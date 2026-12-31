import { useState } from 'react'

import { acceptMorphoTerms, disclaimer, hasMorphoConsent } from '../../../utils/morphoConsent'
export { hasMorphoConsent }

export function useMorphoConsent(wallet: string, required: boolean) {
  const [, refresh] = useState(0)
  const ready = !required || hasMorphoConsent(wallet)
  return {
    ready,
    notice: required && !ready ? <MorphoConsent key={wallet} wallet={wallet} onAccept={() => refresh(v => v + 1)} /> : null,
  }
}

export function MorphoConsent({ wallet, onAccept }: { wallet: string; onAccept: () => void }) {
  const [error, setError] = useState('')
  return (
    <section
      className="meridian-glass-quiet rounded-2xl p-4 sm:p-5 space-y-3 text-xs sm:text-sm text-[var(--v2-ink-muted)] leading-relaxed"
      aria-label="Morpho terms"
    >
      <p className="text-[var(--v2-ink)] font-medium">Arcis operates this interface. Your transactions interact with Morpho smart contracts.</p>
      <p>
        Accessing the Morpho Protocol through this app is governed by Arcis’ Terms of Use and{' '}
        <a className="underline text-[var(--v2-accent-hover)] hover:text-[var(--v2-accent)] rounded-sm v2-focus-ring" href={disclaimer} target="_blank" rel="noreferrer">Morpho’s Disclaimer</a>.
        By using it, you acknowledge that you have read and understood these terms and the risks involved.
      </p>
      <details>
        <summary className="cursor-pointer underline text-[var(--v2-accent-hover)] hover:text-[var(--v2-accent)] rounded-sm v2-focus-ring w-fit">Arcis Terms of Use for Earn and Borrow</summary>
        <p className="mt-2">Review the selected vault or market, amounts, fees and wallet prompts before signing.
          You control your wallet and authorize each transaction. Rates and liquidity can change.
          Deposits can lose value and collateral can be liquidated. Confirmed transactions are irreversible.</p>
      </details>
      <label className="flex items-start gap-2.5 cursor-pointer text-[var(--v2-ink)]">
        <input type="checkbox" className="mt-1 accent-[#0B53BF] cursor-pointer" disabled={!wallet}
          onChange={event => {
            if (!event.target.checked) return
            try {
              acceptMorphoTerms(wallet)
              onAccept()
            } catch {
              event.target.checked = false
              setError('Unable to save your acceptance. Check browser storage and try again.')
            }
          }} />
        <span>I have read and accept the terms and understand the risks.</span>
      </label>
      {error && <p role="alert" className="text-xs font-medium text-[var(--v2-danger)]">{error}</p>}
    </section>
  )
}
