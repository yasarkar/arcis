import React from 'react'
import { RefreshCw } from 'lucide-react'

interface FintechActionButtonProps {
  children: React.ReactNode
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void
  type?: 'button' | 'submit'
  disabled?: boolean
  loading?: boolean
  loadingText?: string
  icon?: React.ReactNode
  className?: string
  style?: React.CSSProperties
  surface?: 'light' | 'dark'
}

export const FintechActionButton: React.FC<FintechActionButtonProps> = ({
  children,
  onClick,
  type = 'submit',
  disabled = false,
  loading = false,
  loadingText,
  icon,
  className = '',
  style,
}) => {
  const isActionable = !disabled && !loading

  return (
    <button
      type={type}
      onClick={onClick}
      disabled={!isActionable}
      className={`w-full rounded-full font-semibold flex items-center justify-center gap-2 select-none py-3.5 px-6 text-sm transition-[transform,background-color,box-shadow,color] duration-150 v2-focus-ring ${
        isActionable
          ? 'meridian-cta-btn bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white shadow-[0_14px_32px_-10px_rgba(11,83,191,0.48)] active:scale-[0.98] cursor-pointer'
          : 'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-subtle)] border border-[var(--v2-border)] cursor-not-allowed'
      } ${className}`}
      style={{ fontFamily: 'var(--v2-font-sans)', ...style }}
    >
      {loading ? (
        <>
          <RefreshCw className="w-4 h-4 animate-spin text-[var(--v2-ink-subtle)]" />
          <span>{loadingText || 'Processing…'}</span>
        </>
      ) : (
        <>
          {icon}
          <span>{children}</span>
        </>
      )}
    </button>
  )
}
