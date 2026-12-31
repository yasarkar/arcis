import aaveIcon from '../../../assets/protocols/aave.svg'
import morphoIcon from '../../../assets/protocols/morpho.svg'
import vedaIcon from '../../../assets/protocols/veda.svg'

const PROTOCOL_ICON_MAP: Record<string, { src: string; label: string }> = {
  AAVE: { src: aaveIcon, label: 'Aave V4' },
  MORPHO: { src: morphoIcon, label: 'Morpho' },
  VEDA: { src: vedaIcon, label: 'Veda' },
}

export function ProtocolIcon({
  protocol,
  size = 14,
  className = '',
}: {
  protocol: string
  size?: number
  className?: string
}) {
  const normalized = protocol.trim().toUpperCase()
  const entry = PROTOCOL_ICON_MAP[normalized]
  if (!entry) {
    return (
      <span
        className={`text-[10px] font-semibold uppercase text-[var(--v2-accent-hover)] ${className}`}
        style={{ fontFamily: 'var(--v2-font-mono)' }}
      >
        {protocol}
      </span>
    )
  }

  // Morpho's bundled SVG path is white, so keep a deep midnight well so the mark stays crisp on daylight glass.
  const isLightMark = normalized === 'MORPHO'

  return (
    <span
      title={entry.label}
      className={`inline-flex items-center justify-center rounded-full shrink-0 ${className}`}
      style={{
        width: size + 10,
        height: size + 10,
        background: isLightMark ? 'var(--v2-ink)' : 'var(--v2-accent-soft)',
        border: isLightMark ? '1px solid rgba(11, 26, 51, 0.16)' : '1px solid var(--v2-border)',
      }}
    >
      <img
        src={entry.src}
        alt={entry.label}
        width={size}
        height={size}
        className="object-contain"
        style={{ width: size, height: size }}
      />
    </span>
  )
}
