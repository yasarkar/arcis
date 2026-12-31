// src/components/copilot/CopilotSlashMenu.tsx
// Slash Command Palette for Ask Arco Copilot (USDC Liquid Meridian)

import React, { useEffect, useRef } from 'react'
import { Terminal, CornerDownLeft } from 'lucide-react'
import type { SlashCommandItem } from '../../config/copilotSlashCommands'

interface CopilotSlashMenuProps {
  isOpen: boolean
  commands: SlashCommandItem[]
  selectedIndex: number
  onSelectCommand: (command: SlashCommandItem) => void
  onHoverIndex: (index: number) => void
  surface?: 'light' | 'dark'
}

export const CopilotSlashMenu: React.FC<CopilotSlashMenuProps> = ({
  isOpen,
  commands,
  selectedIndex,
  onSelectCommand,
  onHoverIndex,
}) => {
  const listRef = useRef<HTMLDivElement>(null)

  // Auto-scroll the active item into view
  useEffect(() => {
    if (!isOpen || !listRef.current) return
    const activeEl = listRef.current.children[selectedIndex] as HTMLElement | undefined
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [selectedIndex, isOpen])

  if (!isOpen || commands.length === 0) return null

  return (
    <div className="absolute bottom-full left-0 right-0 mb-2 z-40 animate-in fade-in slide-in-from-bottom-2 duration-200">
      <div className="mx-2 rounded-2xl border overflow-hidden flex flex-col max-h-[300px] bg-[var(--v2-surface-solid)] border-[var(--v2-border)] shadow-[0_20px_48px_-16px_rgba(11,26,51,0.22)]">
        {/* Header bar */}
        <div className="px-3.5 py-2 border-b flex items-center justify-between border-[var(--v2-border)] bg-[var(--v2-surface-subtle)]/70">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--v2-accent)]">
            <Terminal className="w-3.5 h-3.5 text-[var(--v2-accent)]" />
            <span>Quick commands</span>
          </div>
        </div>

        {/* Scrollable Command List */}
        <div
          ref={listRef}
          className="overflow-y-auto p-1.5 space-y-1 custom-scrollbar"
        >
          {commands.map((cmd, idx) => {
            const isSelected = idx === selectedIndex

            return (
              <button
                key={cmd.id}
                type="button"
                onMouseEnter={() => onHoverIndex(idx)}
                onClick={() => onSelectCommand(cmd)}
                className={`w-full text-left p-2 rounded-xl flex items-center justify-between cursor-pointer group select-none transition-[background-color,border-color,box-shadow] duration-150 v2-focus-ring ${
                  isSelected
                    ? 'bg-[var(--v2-accent-soft)] border border-[var(--v2-accent)]/25 shadow-[0_2px_10px_-6px_rgba(11,83,191,0.28)]'
                    : 'bg-transparent border border-transparent hover:bg-[var(--v2-surface-subtle)]/75'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 pr-2">
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center text-sm flex-shrink-0 transition-transform ${
                      isSelected
                        ? 'bg-[var(--v2-surface-solid)] border border-[var(--v2-accent)]/20 scale-105 shadow-xs'
                        : 'bg-[var(--v2-surface-subtle)] text-[var(--v2-ink-muted)]'
                    }`}
                  >
                    <span>{cmd.icon}</span>
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs font-bold font-mono tracking-tight ${
                          isSelected ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink)]'
                        }`}
                      >
                        {cmd.command}
                      </span>
                      <span className="text-xs font-medium truncate text-[var(--v2-ink)]">
                        {cmd.title}
                      </span>
                    </div>
                    <p className="text-[11px] truncate mt-0.5 text-[var(--v2-ink-muted)]">
                      {cmd.description}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-shrink-0 pl-2">
                  <span className="text-[10px] font-mono hidden sm:inline-block text-[var(--v2-ink-muted)]">
                    {cmd.syntax}
                  </span>
                  {isSelected && (
                    <div className="px-1.5 py-0.5 rounded-md border text-[10px] font-mono flex items-center gap-1 bg-[var(--v2-surface-solid)] border-[var(--v2-accent)]/25 text-[var(--v2-accent)]">
                      <span>Enter</span>
                      <CornerDownLeft className="w-2.5 h-2.5" />
                    </div>
                  )}
                </div>
              </button>
            )
          })}
        </div>

        {/* Footer shortcuts bar */}
        <div className="px-3 py-1.5 border-t flex items-center justify-between text-[11px] font-mono bg-[var(--v2-surface-subtle)]/70 border-[var(--v2-border)] text-[var(--v2-ink-muted)]">
          <div className="flex items-center gap-2">
            <span>↑↓ Go</span>
            <span>•</span>
            <span>Enter / Tab Select</span>
            <span>•</span>
            <span>Esc Close</span>
          </div>
        </div>
      </div>
    </div>
  )
}
