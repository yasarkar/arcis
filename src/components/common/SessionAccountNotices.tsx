import { useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { closeSession, forgetLostSession, listEndedSessionKeys, type CloseSessionResult } from '../../services/sessionKeyService'
import type { SessionScope } from '../../types/sessionKey'

export type LostSessionKey = Extract<CloseSessionResult, { status: 'key_missing' }> & { address: string }

const shortAddress = (address: string) => `${address.slice(0, 6)}...${address.slice(-4)}`

const BUTTON =
  'v2-focus-ring px-4 py-1.5 rounded-full border bg-[var(--v2-surface-solid)] text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed'

/** Session accounts that ended but whose key is still here. Each can return its funds to the wallet. */
export function EndedSessionAccounts({
  walletAddress,
  scope,
  onLostKey,
}: {
  walletAddress?: string
  scope: SessionScope
  onLostKey: (lost: LostSessionKey) => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const accounts = walletAddress ? listEndedSessionKeys(walletAddress, scope) : []
  if (accounts.length === 0 && !message) return null

  const returnFunds = async (address: string) => {
    if (!walletAddress || busy) return
    setBusy(address)
    setMessage('')
    try {
      const result = await closeSession(walletAddress, scope, address)
      if (result.status === 'key_missing') onLostKey({ ...result, address })
      else if (result.status === 'kept') setMessage(`${result.error} You can try again.`)
      else setMessage(result.sweptUsdc > 0 ? `${result.sweptUsdc.toFixed(2)} USDC returned to your wallet.` : 'The account is empty and was closed.')
    } catch (err) {
      setMessage(`The funds could not be returned: ${(err as Error).message}`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div role="status" className="shrink-0 p-3.5 rounded-xl border border-[var(--v2-testnet)]/25 bg-[var(--v2-testnet-soft)] space-y-2 text-xs">
      {accounts.length > 0 && (
        <p className="leading-relaxed text-[var(--v2-testnet)]">
          A session ended, and its account is still open. Return what it holds to your wallet.
        </p>
      )}
      {accounts.map(({ address }) => (
        <div key={address} className="flex items-center justify-between gap-2">
          <span className="font-mono text-[var(--v2-ink)]" title={address}>{shortAddress(address)}</span>
          <button
            type="button"
            onClick={() => void returnFunds(address)}
            disabled={busy !== null}
            className={`${BUTTON} border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink)] flex items-center gap-1.5`}
          >
            {busy === address && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{busy === address ? 'Returning...' : 'Return funds to my wallet'}</span>
          </button>
        </div>
      ))}
      {message && <p className="leading-relaxed text-[var(--v2-ink)]">{message}</p>}
    </div>
  )
}

/** The key is missing. The session can be removed only after the user accepts that its funds are lost. */
export function LostSessionKeyNotice({
  lost,
  walletAddress,
  scope,
  onRetry,
  onRemoved,
}: {
  lost: LostSessionKey
  walletAddress: string
  scope: SessionScope
  onRetry: () => void
  onRemoved: () => void
}) {
  const [accepted, setAccepted] = useState(false)
  return (
    <div role="alert" className="shrink-0 p-3.5 my-3 rounded-xl border space-y-2 text-xs animate-fade-in bg-[var(--v2-danger-soft)] border-[var(--v2-danger)]/25">
      <div className="flex items-center gap-1.5 font-semibold text-[var(--v2-danger)]">
        <AlertTriangle className="w-4 h-4 flex-shrink-0" />
        <span>{lost.isLocked ? 'The session key cannot be opened' : 'The session key is not in this browser'}</span>
      </div>
      <p className="leading-relaxed text-[var(--v2-ink-muted)]">
        {lost.isLocked ? 'The key is stored here, but this browser could not decrypt it. Reload the page and try again first. ' : ''}
        {lost.remaining
          ? `Session account ${shortAddress(lost.address)} still holds ${lost.remaining}.`
          : `The balance of session account ${shortAddress(lost.address)} could not be read, so it may still hold funds.`}{' '}
        Without the key nobody can move them. If you opened the session in another browser, revoke it there.
      </p>
      <label className="flex items-start gap-2 text-[var(--v2-ink)] cursor-pointer">
        <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} className="v2-focus-ring mt-0.5" />
        <span>I understand that the funds in this session account cannot be recovered here.</span>
      </label>
      <div className="flex items-center gap-2">
        <button type="button" onClick={onRetry} className={`${BUTTON} border-[var(--v2-border)] hover:bg-[var(--v2-accent-soft)] text-[var(--v2-ink)]`}>
          Check again
        </button>
        <button
          type="button"
          disabled={!accepted}
          onClick={() => {
            forgetLostSession(walletAddress, scope, lost.address)
            onRemoved()
          }}
          className={`${BUTTON} border-[var(--v2-danger)]/35 hover:bg-[var(--v2-danger-soft)] text-[var(--v2-danger)]`}
        >
          Remove this session
        </button>
      </div>
    </div>
  )
}
