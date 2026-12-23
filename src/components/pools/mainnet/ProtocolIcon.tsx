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
  const entry = PROTOCOL_ICON_MAP[protocol.trim().toUpperCase()]
  if (!entry) {
    return (
      <span
        className={`text-[10px] font-semibold uppercase ${className}`}
        style={{ fontFamily: 'var(--fonts--space-mono)', color: 'var(--purple-1)' }}
      >
        {protocol}
      </span>
    )
  }

  return (
    <span
      title={entry.label}
      className={`inline-flex items-center justify-center rounded-full shrink-0 ${className}`}
      style={{
        width: size + 10,
        height: size + 10,
        background: 'rgba(255, 255, 255, 0.05)',
        border: '1px solid rgba(255, 255, 255, 0.1)',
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
