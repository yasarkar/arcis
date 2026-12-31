import { getTokenIcon } from '../../config/tokenIcons'
import { PinnedTokenIcon } from '../common/PinnedIcons'

export function cleanTokenSymbol(raw?: string): string {
  if (!raw) return 'USDC'
  return raw.replace(/\s*\(.*?\)/g, '').trim() || 'USDC'
}

export function RenderTokenIcon({
  symbol,
  sizeClass = 'w-4 h-4',
  size = 16,
}: {
  symbol?: string
  sizeClass?: string
  size?: number
}) {
  const clean = cleanTokenSymbol(symbol)
  const symUpper = clean.toUpperCase()

  const fallbackSymbol = ['USDC', 'EURC', 'ETH'].find((known) => symUpper.includes(known))
  const icon = getTokenIcon(clean) ?? getTokenIcon(fallbackSymbol)
  if (icon) {
    return <img src={icon} alt={clean} className={`${sizeClass} rounded-full inline-block shrink-0 object-contain`} />
  }

  return (
    <PinnedTokenIcon
      symbol={clean.toLowerCase()}
      className={`${sizeClass} rounded-full inline-block shrink-0`}
      size={size}
      fallback={
        <span className={`${sizeClass} rounded-full bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/25 inline-flex items-center justify-center text-[8px] font-bold text-[var(--v2-accent-hover)] select-none`}>
          {clean.slice(0, 2).toUpperCase()}
        </span>
      }
    />
  )
}
