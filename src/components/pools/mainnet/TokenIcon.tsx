import { isVerifiedToken, resolveTokenIcon, shortTokenAddress, type TokenRef } from '../../../config/tokenIdentity'

/** The one token icon of the Mainnet pool views. An unverified token gets its initials, never a known logo. */
export function TokenIcon({
  token,
  className,
  label = token.symbol,
  fontSize = 8,
}: {
  token: TokenRef
  className: string
  label?: string
  fontSize?: number
}) {
  const icon = resolveTokenIcon(token)
  if (icon) return <img src={icon} alt={label} className={className} />
  return (
    <span
      role="img"
      aria-label={label}
      className={`inline-flex items-center justify-center font-semibold ${className}`}
      style={{
        background: 'var(--v2-accent-soft)',
        color: 'var(--v2-accent-hover)',
        fontFamily: 'var(--v2-font-mono)',
        fontSize,
      }}
    >
      {token.symbol.slice(0, 2).toUpperCase()}
    </span>
  )
}

/** Renders nothing for a verified token. */
export function UnverifiedTokenNote({ token }: { token: TokenRef }) {
  if (isVerifiedToken(token)) return null
  return (
    <span
      title={`${token.symbol} at ${token.address || 'an unknown address'} is not a verified token. Check the contract address.`}
      className="inline-flex w-fit items-center px-1.5 py-px rounded-full text-[10px] font-semibold whitespace-nowrap shrink-0 border border-[var(--v2-testnet)]/25"
      style={{ color: 'var(--v2-testnet)', background: 'var(--v2-testnet-soft)', fontFamily: 'var(--v2-font-mono)' }}
    >
      Unverified token · {shortTokenAddress(token.address)}
    </span>
  )
}
