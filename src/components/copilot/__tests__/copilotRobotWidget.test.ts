import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('react-dom', () => ({
  createPortal: (children: React.ReactNode) => children,
}))

import CopilotRobotWidget from '../CopilotRobotWidget'

describe('CopilotRobotWidget surface styling', () => {
  beforeAll(() => {
    vi.stubGlobal('document', { body: {} })
  })

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it('renders the Meridian light surface both closed and open on the light surface', () => {
    const lightClosed = renderToStaticMarkup(
      React.createElement(CopilotRobotWidget, {
        isOpen: false,
        onClick: vi.fn(),
        surface: 'light',
      }),
    )
    expect(lightClosed).toContain('data-surface="light"')
    expect(lightClosed).toContain('meridian-cta-btn')
    expect(lightClosed).toContain('meridian-arco-pill')
    expect(lightClosed).not.toContain('meridian-live-ping')
    expect(lightClosed).toContain('Ask Arco')
    expect(lightClosed).not.toContain('purple-600')

    const lightAnalyzing = renderToStaticMarkup(
      React.createElement(CopilotRobotWidget, {
        isOpen: false,
        isAnalyzing: true,
        onClick: vi.fn(),
        surface: 'light',
      }),
    )
    expect(lightAnalyzing).toContain('meridian-live-ping')

    const lightOpen = renderToStaticMarkup(
      React.createElement(CopilotRobotWidget, {
        isOpen: true,
        onClick: vi.fn(),
        surface: 'light',
      }),
    )
    expect(lightOpen).toContain('data-surface="light"')
    expect(lightOpen).toContain('meridian-arco-pill')
    expect(lightOpen).toContain('scale-95')
    expect(lightOpen).not.toContain('purple-600')
  })
})
