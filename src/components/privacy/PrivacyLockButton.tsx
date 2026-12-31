import React, { useState } from 'react';
import { Lock, Unlock, ShieldCheck } from 'lucide-react';
import { PRIVACY_LOCK_LABEL } from '../../types/privacy';

interface PrivacyLockButtonProps {
  isPrivate: boolean;
  onToggle: () => void;
  disabled?: boolean;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  tooltipPosition?: 'top' | 'bottom' | 'left' | 'right';
  surface?: 'light' | 'dark';
}

export const PrivacyLockButton: React.FC<PrivacyLockButtonProps> = ({
  isPrivate,
  onToggle,
  disabled = false,
  size = 'md',
  className = '',
  tooltipPosition = 'bottom',
}) => {
  const [showTooltip, setShowTooltip] = useState(false);

  const sizeClasses = {
    sm: 'w-7 h-7 rounded-full',
    md: 'w-8 h-8 rounded-full',
    lg: 'w-9 h-9 rounded-full',
  };

  const iconSizes = {
    sm: 14,
    md: 16,
    lg: 18,
  };

  const tooltipPosClasses = {
    top: 'bottom-full mb-2 left-1/2 -translate-x-1/2',
    bottom: 'top-full mt-2 right-0',
    left: 'right-full mr-2 top-1/2 -translate-y-1/2',
    right: 'left-full ml-2 top-1/2 -translate-y-1/2',
  };

  const tooltipArrowClasses = {
    top: 'top-full left-1/2 -translate-x-1/2 border-t-white',
    bottom: 'bottom-full right-3 border-b-white',
    left: 'left-full top-1/2 -translate-y-1/2 border-l-white',
    right: 'right-full top-1/2 -translate-y-1/2 border-r-white',
  };

  return (
    <div
      className={`relative inline-flex items-center select-none ${showTooltip ? 'z-[9999999]' : 'z-20'} ${className}`}
      onMouseEnter={() => setShowTooltip(true)}
      onMouseLeave={() => setShowTooltip(false)}
    >
      <button
        type="button"
        disabled={disabled}
        aria-pressed={isPrivate}
        onClick={onToggle}
        aria-label={isPrivate ? 'Privacy Masking Active (Click to disable)' : 'Privacy Masking Off (Click to enable)'}
        className={`group relative flex items-center justify-center cursor-pointer ${
          sizeClasses[size]
        } transition-[transform,background-color,border-color,color] duration-150 v2-focus-ring ${
          disabled ? 'opacity-45 cursor-not-allowed' : 'active:scale-95'
        } ${
          isPrivate
            ? 'bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/35 text-[var(--v2-accent)]'
            : 'bg-[var(--v2-surface-solid)] hover:bg-[var(--v2-surface-subtle)] border border-[var(--v2-border)] hover:border-[var(--v2-border-strong)] text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)]'
        }`}
      >
        {/* Lock / Unlock Icon with micro-transition */}
        <div className="relative z-10 transition-transform duration-200 group-hover:scale-110">
          {isPrivate ? (
            <>
              <Lock
                size={iconSizes[size]}
                className="text-[var(--v2-accent)] transition-colors"
                strokeWidth={2.2}
              />
              <span className="sr-only">{PRIVACY_LOCK_LABEL}</span>
            </>
          ) : (
            <Unlock
              size={iconSizes[size]}
              className="text-[var(--v2-ink-muted)] group-hover:text-[var(--v2-ink)] transition-colors"
              strokeWidth={2}
            />
          )}
        </div>
      </button>

      {/* Floating Micro Tooltip */}
      {showTooltip && (
        <div
          role="tooltip"
          style={{ zIndex: 9999999 }}
          className={`absolute z-[9999999] pointer-events-none px-3 py-2 rounded-xl text-[12px] font-normal leading-snug whitespace-nowrap select-none animate-fade-in text-[var(--v2-ink)] bg-[var(--v2-surface-solid)] border border-[var(--v2-border)] shadow-[0_14px_32px_-12px_rgba(11,26,51,0.2)] ${tooltipPosClasses[tooltipPosition]}`}
        >
          <div className="flex items-center gap-1.5 font-medium">
            {isPrivate ? (
              <>
                <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-[var(--v2-accent)]" />
                <span className="text-[var(--v2-ink)]">{PRIVACY_LOCK_LABEL}</span>
              </>
            ) : (
              <>
                <Unlock className="w-3.5 h-3.5 shrink-0 text-[var(--v2-ink-muted)]" />
                <span className="text-[var(--v2-ink-muted)]">Public Transfer</span>
              </>
            )}
          </div>
          <span
            style={{ zIndex: 10000000 }}
            className={`absolute border-4 border-transparent pointer-events-none ${tooltipArrowClasses[tooltipPosition]}`}
          />
        </div>
      )}
    </div>
  );
};
