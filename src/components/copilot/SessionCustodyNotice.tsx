import { useState } from 'react'
import type { SessionCustody } from '../../types/sessionKey'
import { recoverSessionToken } from '../../services/copilot/sessionSpend'

/** Says that tokens are still in the session account and offers to move them to the user's wallet. */
export function SessionCustodyNotice({
  custody,
  owner,
}: {
  custody: SessionCustody
  owner?: string | null
  surface?: 'light' | 'dark'
}) {
  const [state, setState] = useState<'idle' | 'moving' | 'moved' | 'empty' | 'unconfirmed' | 'failed'>('idle')
  const [error, setError] = useState('')
  const token = custody.tokenSymbol
  const account = `${custody.sessionAddress.slice(0, 6)}...${custody.sessionAddress.slice(-4)}`

  const move = async () => {
    if (!owner || state === 'moving') return
    setState('moving')
    try {
      setState(await recoverSessionToken(owner, custody))
    } catch (err) {
      setError((err as Error).message)
      setState('failed')
    }
  }

  const text = {
    idle: `Your ${token} is in session account ${account}. Move it to your wallet before you close the session.`,
    moving: `Moving your ${token} to your wallet...`,
    moved: `Your ${token} is now in your wallet.`,
    empty: `Session account ${account} holds no ${token} right now.`,
    unconfirmed: `The transfer of your ${token} was sent but is not confirmed yet. Check your wallet before trying again.`,
    failed: `Your ${token} could not be moved: ${error}`,
  }[state]

  return (
    <div
      className="mt-2 p-3 rounded-xl border border-[var(--v2-testnet)]/25 bg-[var(--v2-testnet-soft)] text-xs space-y-2"
      role="status"
    >
      <p className="leading-relaxed text-[var(--v2-testnet)]">{text}</p>
      {state !== 'moved' && (
        <button
          type="button"
          onClick={() => void move()}
          disabled={state === 'moving' || !owner}
          className="w-full py-2.5 px-3 rounded-full bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-accent-soft)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink)] text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed v2-focus-ring"
        >
          {state === 'moving' ? 'Moving...' : `Move ${token} to my wallet`}
        </button>
      )}
    </div>
  )
}
