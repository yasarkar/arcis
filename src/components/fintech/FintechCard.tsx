import React from 'react'

interface FintechCardProps {
  title: string
  titleId?: string
  icon?: React.ReactNode
  subtitle?: string
  pill?: React.ReactNode
  headerActions?: React.ReactNode
  children: React.ReactNode
  isInline?: boolean
  maxWidth?: number | string
  minHeight?: number | string
  className?: string
  surface?: 'light' | 'dark'
}

export const FintechCard: React.FC<FintechCardProps> = ({
  title,
  titleId,
  icon,
  subtitle,
  pill,
  headerActions,
  children,
  isInline = false,
  maxWidth = 580,
  minHeight,
  className = '',
}) => {
  const effectiveMaxWidth = typeof maxWidth === 'number' ? `${maxWidth}px` : maxWidth
  const effectiveMinHeight = minHeight !== undefined
    ? typeof minHeight === 'number'
      ? `${minHeight}px`
      : minHeight
    : isInline
    ? '620px'
    : undefined

  return (
    <div
      className={`relative w-full arc-animate-reveal flex flex-col justify-between meridian-glass rounded-2xl transition-[border-color,box-shadow] duration-200 ${
        isInline ? 'p-6 sm:p-8' : 'p-5 sm:p-7 overflow-y-auto max-h-[92vh]'
      } ${className}`}
      style={{
        maxWidth: effectiveMaxWidth,
        minHeight: effectiveMinHeight,
        margin: isInline ? '0 auto' : undefined,
        fontFamily: 'var(--v2-font-sans)',
      }}
    >
      {/* Card Header */}
      <div className="relative z-30 flex items-center justify-between gap-3 flex-wrap pb-5 mb-5 border-b border-[var(--v2-border)]">
        <div className="flex items-center gap-2.5 min-w-0">
          {icon && (
            <div className="w-9 h-9 rounded-xl flex items-center justify-center bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] shrink-0">
              {icon}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2
                id={titleId}
                className="text-lg sm:text-xl font-semibold tracking-[-0.02em] leading-[1.15] text-[var(--v2-ink)]"
              >
                {title}
              </h2>
              {pill}
            </div>
            {subtitle && (
              <p className="text-xs text-[var(--v2-ink-muted)] font-normal leading-tight mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
        </div>

        {headerActions && (
          <div className="flex items-center gap-1.5">
            {headerActions}
          </div>
        )}
      </div>

      {/* Card Body */}
      <div className="relative z-10 flex-1 flex flex-col">
        {children}
      </div>
    </div>
  )
}
