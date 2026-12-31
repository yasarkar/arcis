// src/components/copilot/CopilotRobotWidget.tsx
// Floating "Ask Arco" Pill Widget in Bottom-Right Corner (USDC Liquid Meridian)

import { createPortal } from 'react-dom'
import { Bot } from 'lucide-react'

interface CopilotRobotWidgetProps {
  isOpen: boolean
  onClick: () => void
  isAnalyzing?: boolean
  surface?: 'light' | 'dark'
}

export default function CopilotRobotWidget({
  isOpen,
  onClick,
  isAnalyzing = false,
}: CopilotRobotWidgetProps) {
  return createPortal(
    <div
      className="fixed bottom-6 right-6 z-50 select-none flex items-center justify-center"
      style={{
        position: 'fixed',
        bottom: '24px',
        right: '24px',
        zIndex: 9999,
      }}
    >
      {/* "Ask Arco" Capsule Pill Button */}
      <button
        onClick={onClick}
        type="button"
        aria-label="Ask Arco — toggle AI Copilot"
        data-surface="light"
        className={`relative group p-0.5 rounded-full transition-transform duration-300 cursor-pointer v2-focus-ring ${
          isOpen ? 'scale-95' : 'hover:-translate-y-0.5 hover:scale-[1.03] active:scale-[0.98]'
        }`}
      >
        {/* Outer Halo */}
        <div
          aria-hidden="true"
          className="absolute -inset-1 rounded-full bg-gradient-to-r from-[#0B53BF]/24 via-[#0EA5E9]/28 to-[#2775CA]/24 blur-md opacity-65 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none"
        />

        {/* Capsule Pill Body — USDC Liquid Meridian Daylight Frosted Glass */}
        <div
          className="meridian-cta-btn meridian-arco-pill relative pl-1.5 pr-4 py-1.5 rounded-full flex items-center gap-2.5 border border-[#0B53BF]/16 group-hover:border-[#0B53BF]/32 transition-[background-color,border-color,box-shadow] duration-300"
          style={{
            fontFamily: "'IBM Plex Sans', 'Inter', system-ui, sans-serif",
            background:
              'linear-gradient(135deg, rgba(255, 255, 255, 0.94) 0%, rgba(232, 241, 253, 0.88) 100%)',
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            boxShadow:
              '0 18px 40px -14px rgba(11, 83, 191, 0.30), 0 6px 16px -8px rgba(11, 26, 51, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.95)',
          }}
        >
          {/* Top Luminous Hairline */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-4 right-4 h-[1px] bg-gradient-to-r from-transparent via-[#2775CA]/45 to-transparent opacity-70 group-hover:opacity-100 group-hover:via-[#0EA5E9]/85 transition-opacity duration-300"
          />

          {/* Left: Minted Meridian Medallion Avatar */}
          <div
            className="relative w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-105"
            style={{
              background: 'linear-gradient(145deg, #084196 0%, #0B53BF 52%, #2775CA 100%)',
              boxShadow:
                '0 6px 16px -6px rgba(11, 83, 191, 0.58), inset 0 1px 1px rgba(186, 230, 253, 0.65)',
            }}
          >
            <Bot
              aria-hidden="true"
              className={`w-[18px] h-[18px] text-white transition-transform duration-300 ${
                isAnalyzing ? 'motion-safe:animate-pulse' : 'group-hover:scale-110'
              }`}
            />
            {/* Subtle Meridian Sky Beacon (pulses only while analyzing) */}
            <span
              aria-hidden="true"
              className="absolute bottom-0 right-0 flex h-2.5 w-2.5 items-center justify-center rounded-full bg-white shadow-[0_0_0_1px_rgba(11,83,191,0.16)]"
            >
              {isAnalyzing && (
                <span className="meridian-live-ping absolute inset-0 rounded-full bg-[#0EA5E9]" />
              )}
              <span className="relative h-1.5 w-1.5 rounded-full bg-[#0EA5E9]" />
            </span>
          </div>

          {/* Right: "Ask Arco" Label */}
          <span className="text-[13px] md:text-sm font-semibold tracking-[-0.01em] text-[#0B1A33] group-hover:text-[#0B53BF] transition-colors duration-200">
            Ask Arco
          </span>
        </div>
      </button>
    </div>,
    document.body
  )
}
