import {
  ArrowRight,
  ArrowRightLeft,
  ArrowUpRight,
  Bot,
  ChevronDown,
  Coins,
  Droplets,
  Fingerprint,
  Globe,
  Layers,
  Pause,
  Play,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNetworkMode } from '../../context/NetworkModeContext'

type TabType = 'home' | 'unified' | 'send' | 'swap' | 'bridge' | 'pools' | 'ai-services' | 'history'

interface HomePageProps {
  onNavigate: (tab: TabType) => void
  onOpenCircleAuth?: () => void
  onOpenFaucet?: () => void
  walletConnected?: boolean
  walletAddress?: string
}

const CHAPTERS = [
  { id: 'chapter-hero', label: 'Overview' },
  { id: 'chapter-liquidity', label: 'Liquidity' },
  { id: 'chapter-modules', label: 'Modules' },
  { id: 'chapter-compare', label: 'Why Arcis' },
  { id: 'chapter-faq', label: 'Questions' },
] as const

const COMPARISON_ROWS = [
  {
    id: 'gas',
    label: 'Gas',
    traditional: 'Volatile native gas token required per network.',
    arcis: 'Native USDC gas with predictable dollar fees.',
    nudgeY: -12,
    nudgeX: 5,
    pinOffsetY: -16,
  },
  {
    id: 'finality',
    label: 'Finality',
    traditional: '12 to 60s confirmation windows.',
    arcis: 'Under 1.0s deterministic finality on Arc.',
    nudgeY: -4,
    nudgeX: -5,
    pinOffsetY: 10,
  },
  {
    id: 'liquidity',
    label: 'Liquidity',
    traditional: 'Fragmented balances across separate wallets.',
    arcis: 'One unified USDC balance across 13 networks.',
    nudgeY: 8,
    nudgeX: 4,
    pinOffsetY: -8,
  },
  {
    id: 'bridging',
    label: 'Bridging',
    traditional: 'Wrapped assets and lock-and-wait queues.',
    arcis: 'Native CCTP v2 and CCTP-X across 22 EVM chains.',
    nudgeY: 14,
    nudgeX: -4,
    pinOffsetY: 16,
  },
  {
    id: 'yield',
    label: 'Yield',
    traditional: 'Opaque single-venue lending flows.',
    arcis: 'Morpho, Aave V4, and Veda on Mainnet; V4 pools on Testnet.',
    nudgeY: -8,
    nudgeX: -6,
    pinOffsetY: -12,
  },
  {
    id: 'ai',
    label: 'AI',
    traditional: 'API keys, cards, and monthly plans.',
    arcis: 'x402 pay-per-call USDC settlement on Testnet.',
    nudgeY: 10,
    nudgeX: 6,
    pinOffsetY: 6,
  },
] as const

const CHAPTER_GLIDE_MS = 640
const DESKTOP_STEPPER_MIN_WIDTH = 1024
const COMPARE_AUTOPLAY_MS = 5600
const COMPARE_EXIT_MS = 140
const COMPARE_ENTER_MS = 220

export function computeChapterStops(chapterTops: number[], maxScroll: number): number[] {
  if (chapterTops.length === 0) return [0]
  const safeMax = Math.max(0, Math.round(maxScroll))
  const stops = chapterTops.map((top, idx) =>
    idx === 0 ? 0 : Math.max(0, Math.min(safeMax, Math.round(top))),
  )
  const lastChapterTop = stops[stops.length - 1] ?? 0
  if (safeMax - lastChapterTop > 80) {
    stops.push(safeMax)
  }
  return stops
}

export function resolveChapterStepTarget(
  stops: number[],
  currentY: number,
  direction: 1 | -1,
  tolerance = 28,
): number | null {
  if (stops.length < 2) return null
  if (direction === 1) {
    for (let i = 0; i < stops.length; i++) {
      if (stops[i] > currentY + tolerance) return i
    }
    return null
  }
  for (let i = stops.length - 1; i >= 0; i--) {
    if (stops[i] < currentY - tolerance) return i
  }
  return null
}

function shouldBypassChapterScroll(target: EventTarget | null, deltaY: number): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return true
  if (
    document.body.style.overflow === 'hidden' ||
    document.documentElement.style.overflow === 'hidden'
  ) {
    return true
  }
  const startEl = target instanceof HTMLElement ? target : null
  if (!startEl) return false
  if (startEl.closest('[role="dialog"], [aria-modal="true"], [data-chapter-scroll-ignore]')) {
    return true
  }
  let node: HTMLElement | null = startEl
  while (node && node !== document.body && node !== document.documentElement) {
    const overflowY = window.getComputedStyle(node).overflowY
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight + 2) {
      const canScrollDown = deltaY > 0 && node.scrollTop + node.clientHeight < node.scrollHeight - 2
      const canScrollUp = deltaY < 0 && node.scrollTop > 2
      if (canScrollDown || canScrollUp) return true
    }
    node = node.parentElement
  }
  return false
}

function useSectionReveal() {
  const ref = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'visible' | 'pending'>('visible')

  useEffect(() => {
    const el = ref.current
    if (!el || typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const rect = el.getBoundingClientRect()
    if (rect.top < window.innerHeight * 0.92) return

    setState('pending')
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setState('visible')
          observer.disconnect()
        }
      },
      { threshold: 0.14, rootMargin: '0px 0px -40px 0px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return { ref, state }
}

export default function HomePage({
  onNavigate,
  onOpenCircleAuth,
  onOpenFaucet,
  walletConnected,
}: HomePageProps) {
  const { isMainnet, isTestnet } = useNetworkMode()
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0)
  const [activeChapter, setActiveChapter] = useState<number>(0)
  const [footerInView, setFooterInView] = useState<boolean>(false)
  const [hoveredLiquidityCard, setHoveredLiquidityCard] = useState<'unified' | 'pools' | null>(null)
  const [conduitsVisible, setConduitsVisible] = useState<boolean>(false)
  const [hoveredModuleCard, setHoveredModuleCard] = useState<string | null>(null)
  const [moduleConduitsVisible, setModuleConduitsVisible] = useState<boolean>(false)
  const [selectedCompareIndex, setSelectedCompareIndex] = useState<number>(0)
  const [displayedCompareIndex, setDisplayedCompareIndex] = useState<number>(0)
  const [comparePhase, setComparePhase] = useState<'idle' | 'exiting' | 'entering'>('idle')
  const [compareConduitsVisible, setCompareConduitsVisible] = useState<boolean>(false)
  const [faqConduitsVisible, setFaqConduitsVisible] = useState<boolean>(false)
  const [comparePaused, setComparePaused] = useState<boolean>(false)
  const [compareUserPaused, setCompareUserPaused] = useState<boolean>(false)
  const [compareCycleKey, setCompareCycleKey] = useState<number>(0)

  const compareContainerRef = useRef<HTMLDivElement>(null)
  const compareTabRefs = useRef<Array<HTMLButtonElement | null>>([])

  const compareExitTimerRef = useRef<number | null>(null)
  const compareEnterTimerRef = useRef<number | null>(null)

  const liquiditySectionRef = useRef<HTMLElement>(null)
  const liquidityStageRef = useRef<HTMLDivElement>(null)
  const poolsPinRef = useRef<HTMLSpanElement>(null)
  const unifiedPinRef = useRef<HTMLSpanElement>(null)

  const modulesSectionRef = useRef<HTMLElement>(null)
  const modulesStageRef = useRef<HTMLDivElement>(null)
  const modulePinRefs = useRef<Record<string, HTMLSpanElement | null>>({})

  const compareSectionRef = useRef<HTMLElement>(null)
  const compareStageRef = useRef<HTMLDivElement>(null)
  const compareFocusPinRef = useRef<HTMLSpanElement>(null)

  const faqSectionRef = useRef<HTMLElement>(null)
  const faqStageRef = useRef<HTMLDivElement>(null)
  const faqPinRefs = useRef<Array<HTMLSpanElement | null>>([])

  const scrollAnimRafRef = useRef<number | null>(null)
  const isChapterGlidingRef = useRef<boolean>(false)
  const glideCooldownUntilRef = useRef<number>(0)
  const lastWheelTsRef = useRef<number>(0)
  const lastWheelAbsRef = useRef<number>(0)
  const lastWheelDirRef = useRef<1 | -1 | 0>(0)
  const wheelAccumRef = useRef<number>(0)

  const [conduitGeom, setConduitGeom] = useState({
    w: 1200,
    h: 580,
    cx: 600,
    cy: 290,
    poolsX: 800,
    poolsY: 145,
    unifiedX: 400,
    unifiedY: 435,
  })

  const [modulesGeom, setModulesGeom] = useState<{
    w: number
    h: number
    cx: number
    cy: number
    pins: Record<string, { x: number; y: number }>
  }>({
    w: 1200,
    h: 560,
    cx: 288,
    cy: 324,
    pins: {
      send: { x: 700, y: 82 },
      swap: { x: 700, y: 222 },
      bridge: { x: 700, y: 362 },
      'ai-services': { x: 700, y: 502 },
    },
  })

  const [compareGeom, setCompareGeom] = useState({
    w: 1200,
    h: 560,
    cx: 948,
    cy: 280,
    pinX: 680,
    pinY: 320,
  })

  const [faqGeom, setFaqGeom] = useState<{
    w: number
    h: number
    cx: number
    cy: number
    pins: Array<{ x: number; y: number } | undefined>
  }>({
    w: 1200,
    h: 540,
    cx: 288,
    cy: 314,
    pins: [
      { x: 640, y: 110 },
      { x: 640, y: 200 },
      { x: 640, y: 280 },
      { x: 640, y: 360 },
      { x: 640, y: 440 },
    ],
  })

  const liquidityReveal = useSectionReveal()
  const modulesReveal = useSectionReveal()
  const compareReveal = useSectionReveal()
  const faqReveal = useSectionReveal()

  // Enable gentle desktop proximity scroll-snap only while Overview is mounted
  useEffect(() => {
    if (typeof document === 'undefined') return
    document.documentElement.dataset.arcisChapters = 'true'
    return () => {
      delete document.documentElement.dataset.arcisChapters
    }
  }, [])

  // Track active full-viewport chapter for the right-edge chapter rail
  useEffect(() => {
    if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return
    const chapterEls = CHAPTERS.map((c) => document.getElementById(c.id)).filter(
      (el): el is HTMLElement => el !== null,
    )
    if (chapterEls.length === 0) return

    const observer = new IntersectionObserver(
      (entries) => {
        if (isChapterGlidingRef.current) return
        let bestIdx = -1
        let bestRatio = 0
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= bestRatio) {
            const idx = Number(entry.target.getAttribute('data-chapter') ?? -1)
            if (idx >= 0) {
              bestRatio = entry.intersectionRatio
              bestIdx = idx
            }
          }
        }
        if (bestIdx >= 0) {
          setActiveChapter(bestIdx)
        }
      },
      { threshold: [0.35, 0.6] },
    )

    chapterEls.forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [])

  // Gently fade out the right-edge chapter rail once the footer enters the viewport
  useEffect(() => {
    if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return
    const footer = document.querySelector('footer')
    if (!footer) return

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry) setFooterInView(entry.isIntersecting)
      },
      { threshold: 0, rootMargin: '0px 0px -80px 0px' },
    )
    observer.observe(footer)
    return () => observer.disconnect()
  }, [])

  // Show conduits when Liquidity chapter is in focus; smoothly retract when scrolling up or down away from it
  useEffect(() => {
    const section = liquiditySectionRef.current
    if (!section || typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      (entries) => {
        if (isChapterGlidingRef.current) return
        const entry = entries[0]
        if (!entry) return
        setConduitsVisible(entry.isIntersecting && entry.intersectionRatio >= 0.52)
      },
      { threshold: [0, 0.25, 0.52, 0.75] },
    )
    observer.observe(section)
    return () => observer.disconnect()
  }, [])

  // Show 4-way fan conduits when Modules chapter is in focus; smoothly retract on scroll up or down
  useEffect(() => {
    const section = modulesSectionRef.current
    if (!section || typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      (entries) => {
        if (isChapterGlidingRef.current) return
        const entry = entries[0]
        if (!entry) return
        setModuleConduitsVisible(entry.isIntersecting && entry.intersectionRatio >= 0.52)
      },
      { threshold: [0, 0.25, 0.52, 0.75] },
    )
    observer.observe(section)
    return () => observer.disconnect()
  }, [])

  // Show 6-way comparison fan conduits when Why Arcis chapter is in focus; smoothly retract on scroll up or down
  useEffect(() => {
    const section = compareSectionRef.current
    if (!section || typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      (entries) => {
        if (isChapterGlidingRef.current) return
        const entry = entries[0]
        if (!entry) return
        setCompareConduitsVisible(entry.isIntersecting && entry.intersectionRatio >= 0.52)
      },
      { threshold: [0, 0.25, 0.52, 0.75] },
    )
    observer.observe(section)
    return () => observer.disconnect()
  }, [])

  const clearComparePhaseTimers = () => {
    if (typeof window === 'undefined') return
    if (compareExitTimerRef.current !== null) {
      window.clearTimeout(compareExitTimerRef.current)
      compareExitTimerRef.current = null
    }
    if (compareEnterTimerRef.current !== null) {
      window.clearTimeout(compareEnterTimerRef.current)
      compareEnterTimerRef.current = null
    }
  }

  const transitionCompareTo = (nextIdx: number, restartBar = true) => {
    setSelectedCompareIndex(nextIdx)
    if (restartBar) setCompareCycleKey((k) => k + 1)

    if (typeof window === 'undefined') {
      setDisplayedCompareIndex(nextIdx)
      setComparePhase('idle')
      return
    }

    if (nextIdx === displayedCompareIndex && comparePhase === 'idle') return

    clearComparePhaseTimers()

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDisplayedCompareIndex(nextIdx)
      setComparePhase('idle')
      return
    }

    const exitDuration = comparePhase === 'exiting' ? 240 : COMPARE_EXIT_MS
    setComparePhase('exiting')

    compareExitTimerRef.current = window.setTimeout(() => {
      compareExitTimerRef.current = null
      setDisplayedCompareIndex(nextIdx)
      setComparePhase('entering')

      compareEnterTimerRef.current = window.setTimeout(() => {
        compareEnterTimerRef.current = null
        setComparePhase('idle')
      }, COMPARE_ENTER_MS)
    }, exitDuration)
  }

  // Clean up phase timers on unmount
  useEffect(() => () => clearComparePhaseTimers(), [])

  // Reset to Gas (index 0) whenever the user enters Chapter 4
  useEffect(() => {
    if (compareConduitsVisible) {
      clearComparePhaseTimers()
      setSelectedCompareIndex(0)
      setDisplayedCompareIndex(0)
      setComparePhase('entering')
      setCompareCycleKey((k) => k + 1)
      if (typeof window !== 'undefined') {
        compareEnterTimerRef.current = window.setTimeout(() => {
          compareEnterTimerRef.current = null
          setComparePhase('idle')
        }, COMPARE_ENTER_MS)
      }
    }
  }, [compareConduitsVisible])

  // Auto-advance Chapter 4 comparison topics while visible and not paused by user interaction
  useEffect(() => {
    if (!compareConduitsVisible || comparePaused || compareUserPaused || typeof window === 'undefined') return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const timer = window.setTimeout(() => {
      if (document.hidden) return
      const nextIdx = (selectedCompareIndex + 1) % COMPARISON_ROWS.length
      transitionCompareTo(nextIdx, true)
    }, COMPARE_AUTOPLAY_MS)

    return () => window.clearTimeout(timer)
  }, [compareConduitsVisible, comparePaused, compareUserPaused, selectedCompareIndex, compareCycleKey])

  // Re-measure Chapter 4 pin coordinates right before paint when the displayed card/pin position changes
  useLayoutEffect(() => {
    const cmpStage = compareStageRef.current
    const cmpPin = compareFocusPinRef.current
    if (!cmpStage || !cmpPin) return
    const cs = cmpStage.getBoundingClientRect()
    if (cs.width < 10 || cs.height < 10) return
    const layoutW = cmpStage.offsetWidth || cs.width
    const layoutH = cmpStage.offsetHeight || cs.height
    const scaleX = cs.width / layoutW
    const scaleY = cs.height / layoutH
    const r = cmpPin.getBoundingClientRect()
    setCompareGeom({
      w: layoutW,
      h: layoutH,
      cx: layoutW * 0.79,
      cy: layoutH / 2,
      pinX: (r.left + r.width / 2 - cs.left) / scaleX,
      pinY: (r.top + r.height / 2 - cs.top) / scaleY,
    })
  }, [displayedCompareIndex])

  // Show FAQ active conduit when Questions chapter is in focus; smoothly retract on scroll away
  useEffect(() => {
    const section = faqSectionRef.current
    if (!section || typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      (entries) => {
        if (isChapterGlidingRef.current) return
        const entry = entries[0]
        if (!entry) return
        setFaqConduitsVisible(entry.isIntersecting && entry.intersectionRatio >= 0.45)
      },
      { threshold: [0, 0.25, 0.45, 0.7] },
    )
    observer.observe(section)
    return () => observer.disconnect()
  }, [])

  // Subtle 3D USDC coin angle reaction applied directly to .usdc-3d-nudge (avoids root style recalc)
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return
    const nudgeEl = document.querySelector<HTMLElement>('.usdc-3d-nudge')
    if (!nudgeEl) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      nudgeEl.style.transform = ''
      return
    }
    if (compareConduitsVisible) {
      const active = COMPARISON_ROWS[selectedCompareIndex] ?? COMPARISON_ROWS[0]
      nudgeEl.style.transform = `rotateY(${active.nudgeY}deg) rotateX(${active.nudgeX}deg)`
    } else if (faqConduitsVisible && openFaqIndex !== null) {
      const faqNudgeY = [-8, -3, 3, 8, 12][openFaqIndex] ?? 0
      const faqNudgeX = [5, 2, -2, -5, -7][openFaqIndex] ?? 0
      nudgeEl.style.transform = `rotateY(${faqNudgeY}deg) rotateX(${faqNudgeX}deg)`
    } else {
      nudgeEl.style.transform = 'rotateY(0deg) rotateX(0deg)'
    }
    return () => {
      nudgeEl.style.transform = ''
    }
  }, [compareConduitsVisible, selectedCompareIndex, faqConduitsVisible, openFaqIndex])

  // Measure exact pixel coordinates of each card's single docking pin relative to the stage
  useEffect(() => {
    const measure = () => {
      const stage = liquidityStageRef.current
      const poolsPin = poolsPinRef.current
      const unifiedPin = unifiedPinRef.current
      if (stage && poolsPin && unifiedPin) {
        const s = stage.getBoundingClientRect()
        if (s.width >= 10 && s.height >= 10) {
          const layoutW = stage.offsetWidth || s.width
          const layoutH = stage.offsetHeight || s.height
          const scaleX = s.width / layoutW
          const scaleY = s.height / layoutH
          const p = poolsPin.getBoundingClientRect()
          const u = unifiedPin.getBoundingClientRect()
          setConduitGeom({
            w: layoutW,
            h: layoutH,
            cx: layoutW / 2,
            cy: layoutH / 2,
            poolsX: (p.left + p.width / 2 - s.left) / scaleX,
            poolsY: (p.top + p.height / 2 - s.top) / scaleY,
            unifiedX: (u.left + u.width / 2 - s.left) / scaleX,
            unifiedY: (u.top + u.height / 2 - s.top) / scaleY,
          })
        }
      }

      const modStage = modulesStageRef.current
      if (modStage) {
        const ms = modStage.getBoundingClientRect()
        if (ms.width >= 10 && ms.height >= 10) {
          const layoutW = modStage.offsetWidth || ms.width
          const layoutH = modStage.offsetHeight || ms.height
          const scaleX = ms.width / layoutW
          const scaleY = ms.height / layoutH
          const pins: Record<string, { x: number; y: number }> = {}
          for (const id of ['send', 'swap', 'bridge', 'ai-services'] as const) {
            const pin = modulePinRefs.current[id]
            if (pin) {
              const r = pin.getBoundingClientRect()
              pins[id] = {
                x: (r.left + r.width / 2 - ms.left) / scaleX,
                y: (r.top + r.height / 2 - ms.top) / scaleY,
              }
            }
          }
          if (Object.keys(pins).length > 0) {
            setModulesGeom({
              w: layoutW,
              h: layoutH,
              cx: layoutW * 0.24,
              cy: layoutH / 2 + 44,
              pins,
            })
          }
        }
      }

      const cmpStage = compareStageRef.current
      const cmpPin = compareFocusPinRef.current
      if (cmpStage && cmpPin) {
        const cs = cmpStage.getBoundingClientRect()
        if (cs.width >= 10 && cs.height >= 10) {
          const layoutW = cmpStage.offsetWidth || cs.width
          const layoutH = cmpStage.offsetHeight || cs.height
          const scaleX = cs.width / layoutW
          const scaleY = cs.height / layoutH
          const r = cmpPin.getBoundingClientRect()
          setCompareGeom({
            w: layoutW,
            h: layoutH,
            cx: layoutW * 0.79,
            cy: layoutH / 2,
            pinX: (r.left + r.width / 2 - cs.left) / scaleX,
            pinY: (r.top + r.height / 2 - cs.top) / scaleY,
          })
        }
      }
      const faqStage = faqStageRef.current
      if (faqStage) {
        const fs = faqStage.getBoundingClientRect()
        if (fs.width >= 10 && fs.height >= 10) {
          const layoutW = faqStage.offsetWidth || fs.width
          const layoutH = faqStage.offsetHeight || fs.height
          const scaleX = fs.width / layoutW
          const scaleY = fs.height / layoutH
          const pins = faqPinRefs.current.map((pin) => {
            if (!pin) return undefined
            const r = pin.getBoundingClientRect()
            return {
              x: (r.left + r.width / 2 - fs.left) / scaleX,
              y: (r.top + r.height / 2 - fs.top) / scaleY,
            }
          })
          if (pins.some(Boolean)) {
            setFaqGeom({
              w: layoutW,
              h: layoutH,
              cx: layoutW * 0.24,
              cy: layoutH / 2 + 44,
              pins,
            })
          }
        }
      }
    }

    measure()
    window.addEventListener('resize', measure, { passive: true })
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(measure)
        : null
    if (ro && liquidityStageRef.current) ro.observe(liquidityStageRef.current)
    if (ro && modulesStageRef.current) ro.observe(modulesStageRef.current)
    if (ro && compareStageRef.current) ro.observe(compareStageRef.current)
    if (ro && faqStageRef.current) ro.observe(faqStageRef.current)

    // Track FAQ pin coordinates across the 260ms accordion grid-row transition so the conduit stays pixel-locked
    let rafId: number | null = null
    const trackStart = typeof performance !== 'undefined' ? performance.now() : 0
    const trackAccordion = (now: number) => {
      measure()
      if (now - trackStart < 340) {
        rafId = window.requestAnimationFrame(trackAccordion)
      } else {
        rafId = null
      }
    }
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      rafId = window.requestAnimationFrame(trackAccordion)
    }

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      window.removeEventListener('resize', measure)
      ro?.disconnect()
    }
  }, [isMainnet, isTestnet, walletConnected, openFaqIndex])

  const getLiveChapterStops = () => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return [0]
    const chapterTops = CHAPTERS.map((c) => {
      const el = document.getElementById(c.id)
      return el ? window.scrollY + el.getBoundingClientRect().top : 0
    })
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
    return computeChapterStops(chapterTops, maxScroll)
  }

  const glideToStop = (stopIndex: number, stops?: number[]) => {
    if (typeof window === 'undefined') return
    const list = stops ?? getLiveChapterStops()
    const clampedIdx = Math.max(0, Math.min(list.length - 1, stopIndex))
    const targetY = list[clampedIdx] ?? 0

    if (scrollAnimRafRef.current !== null) {
      window.cancelAnimationFrame(scrollAnimRafRef.current)
      scrollAnimRafRef.current = null
    }

    const chapterIdx = Math.min(clampedIdx, CHAPTERS.length - 1)
    setActiveChapter(chapterIdx)
    setConduitsVisible(chapterIdx === 1)
    setModuleConduitsVisible(chapterIdx === 2)
    setCompareConduitsVisible(chapterIdx === 3)
    setFaqConduitsVisible(chapterIdx === 4)

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const startY = window.scrollY
    const distance = targetY - startY

    if (reduced || Math.abs(distance) < 2) {
      isChapterGlidingRef.current = false
      window.scrollTo({ top: targetY, behavior: 'auto' })
      return
    }

    isChapterGlidingRef.current = true
    const startTime = performance.now()

    const tick = (now: number) => {
      const progress = Math.min(1, (now - startTime) / CHAPTER_GLIDE_MS)
      // Fast-response quartic deceleration: immediate start, gentle magnetic settle
      const eased = 1 - Math.pow(1 - progress, 3.4)
      window.scrollTo({ top: startY + distance * eased, behavior: 'auto' })
      if (progress < 1) {
        scrollAnimRafRef.current = window.requestAnimationFrame(tick)
      } else {
        scrollAnimRafRef.current = null
        isChapterGlidingRef.current = false
        glideCooldownUntilRef.current = performance.now() + 90
      }
    }

    scrollAnimRafRef.current = window.requestAnimationFrame(tick)
  }

  // One-step desktop chapter navigation via mouse wheel, trackpad, or keyboard
  useEffect(() => {
    if (typeof window === 'undefined') return

    const canStepChapters = () =>
      window.innerWidth >= DESKTOP_STEPPER_MIN_WIDTH &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const hasInternalChapterRoom = (direction: 1 | -1) => {
      for (const c of CHAPTERS) {
        const el = document.getElementById(c.id)
        if (!el) continue
        const rect = el.getBoundingClientRect()
        if (rect.top <= 40 && rect.bottom > 40 && rect.height > window.innerHeight + 36) {
          if (direction === 1 && rect.bottom > window.innerHeight + 32) return true
          if (direction === -1 && rect.top < -32) return true
        }
      }
      return false
    }

    const handleWheel = (e: WheelEvent) => {
      if (!canStepChapters()) return
      // Preserve browser zoom (Ctrl/Cmd+wheel) and horizontal scrolling
      if (e.ctrlKey || e.metaKey || e.shiftKey) return
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      if (Math.abs(e.deltaY) < 1) return
      if (shouldBypassChapterScroll(e.target, e.deltaY)) return

      const now = performance.now()
      const dir: 1 | -1 = e.deltaY > 0 ? 1 : -1
      const absDelta = Math.abs(e.deltaY)
      const gap = now - lastWheelTsRef.current

      if (isChapterGlidingRef.current) {
        e.preventDefault()
        lastWheelTsRef.current = now
        lastWheelAbsRef.current = absDelta
        lastWheelDirRef.current = dir
        wheelAccumRef.current = 0
        return
      }

      // Absorb trailing trackpad momentum from the previous chapter glide
      const isTrailingInertia =
        dir === lastWheelDirRef.current &&
        gap < 140 &&
        absDelta < 50 &&
        absDelta <= lastWheelAbsRef.current * 1.35

      if (now < glideCooldownUntilRef.current || isTrailingInertia) {
        e.preventDefault()
        lastWheelTsRef.current = now
        lastWheelAbsRef.current = absDelta
        return
      }

      if (hasInternalChapterRoom(dir)) {
        lastWheelTsRef.current = now
        lastWheelAbsRef.current = absDelta
        lastWheelDirRef.current = dir
        wheelAccumRef.current = 0
        return
      }

      if (gap > 180 || dir !== lastWheelDirRef.current) {
        wheelAccumRef.current = 0
      }
      wheelAccumRef.current += e.deltaY
      lastWheelTsRef.current = now
      lastWheelAbsRef.current = absDelta
      lastWheelDirRef.current = dir

      if (Math.abs(wheelAccumRef.current) < 20) {
        e.preventDefault()
        return
      }

      const stops = getLiveChapterStops()
      const nextStopIdx = resolveChapterStepTarget(stops, window.scrollY, dir)
      wheelAccumRef.current = 0
      if (nextStopIdx === null) return

      e.preventDefault()
      glideToStop(nextStopIdx, stops)
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!canStepChapters()) return
      if (e.altKey || e.ctrlKey || e.metaKey) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.closest('[role="dialog"], [aria-modal="true"], [role="tablist"], [role="menu"], [role="listbox"]'))
      ) {
        return
      }

      let dir: 1 | -1 | null = null
      if (e.key === 'PageDown') dir = 1
      else if (e.key === 'PageUp') dir = -1
      else if (e.key === 'Home') {
        e.preventDefault()
        glideToStop(0)
        return
      } else if (e.key === 'End') {
        const stops = getLiveChapterStops()
        e.preventDefault()
        glideToStop(stops.length - 1, stops)
        return
      }

      if (dir === null || hasInternalChapterRoom(dir)) return
      const stops = getLiveChapterStops()
      const nextStopIdx = resolveChapterStepTarget(stops, window.scrollY, dir)
      if (nextStopIdx === null) return
      e.preventDefault()
      glideToStop(nextStopIdx, stops)
    }

    window.addEventListener('wheel', handleWheel, { passive: false })
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('wheel', handleWheel)
      window.removeEventListener('keydown', handleKeyDown)
      if (scrollAnimRafRef.current !== null) {
        window.cancelAnimationFrame(scrollAnimRafRef.current)
        scrollAnimRafRef.current = null
      }
      isChapterGlidingRef.current = false
    }
  }, [])

  const scrollToChapter = (chapterId: string) => {
    const idx = CHAPTERS.findIndex((c) => c.id === chapterId)
    if (idx < 0) return
    glideToStop(idx)
  }

  const activeNetworkLabel = isMainnet ? 'Arc Mainnet' : 'Arc Testnet'
  const activeChainIdLabel = isMainnet ? 'Chain ID 5042' : 'Chain ID 5042002'

  const faqItems = [
    {
      q: 'What makes Arc different from general-purpose chains?',
      a: 'Arc is a Layer-1 network where native USDC serves as the gas token. Fees remain denominated in dollars rather than a volatile native coin, and transactions reach deterministic finality in under 1.0s.',
    },
    {
      q: 'How does Unified Balance move USDC without manual bridging?',
      a: 'Circle Gateway pools USDC deposited across 13 supported networks into a single spendable balance. Withdrawals and cross-chain transfers settle natively with a target latency under 500ms.',
    },
    {
      q: 'Which non-USDC assets can be bridged to and from Arc?',
      a: 'USDC moves across 22 EVM networks via CCTP v2. EURC connects Arc with Ethereum, Base, Avalanche, World Chain, and Ink. wETH and cirBTC bridge between Arc and Ethereum via CCTP-X, where the recipient receives the full amount and the fee is paid in source gas.',
    },
    {
      q: 'How do Mainnet Earn & Borrow and Testnet Pools differ?',
      a: 'On Arc Mainnet (5042), the tab opens Earn & Borrow with Morpho, Aave V4, and Veda signed directly in your connected EVM wallet. On Arc Testnet (5042002), it displays the Arcis V4 test pools and ERC-4626 vault.',
    },
    {
      q: 'Where can I get testnet funds to try Arcis?',
      a: 'Switch to Testnet Mode from the wallet menu and use the Faucet button to request free testnet USDC, EURC, and gas balances on Arc Testnet.',
    },
  ]

  const railModules: Array<{
    id: TabType
    title: string
    desc: string
    cta: string
    icon: typeof ArrowUpRight
    testnetBadge?: boolean
  }> = [
    {
      id: 'send',
      title: 'Send',
      desc: 'Direct USDC and EURC transfers paid in native USDC gas.',
      cta: 'Open Send',
      icon: ArrowUpRight,
    },
    {
      id: 'swap',
      title: 'Swap',
      desc: 'Live route quoting and verified calldata signed in your wallet.',
      cta: 'Open Swap',
      icon: ArrowRightLeft,
    },
    {
      id: 'bridge',
      title: 'Bridge',
      desc: '22 EVM CCTP routes for USDC, plus EURC, wETH, and cirBTC.',
      cta: 'Open Bridge',
      icon: Globe,
    },
    {
      id: 'ai-services',
      title: 'AI Services',
      desc: 'x402 pay-per-call endpoints settled in USDC on Arc Testnet.',
      cta: 'Open AI Services',
      icon: Bot,
      testnetBadge: isMainnet,
    },
  ]

  return (
    <div className="w-full flex flex-col text-[var(--v2-ink)]">
      {/* Right-Edge Chapter Navigation Rail (Desktop) */}
      <nav
        aria-label="Overview chapters"
        aria-hidden={footerInView || undefined}
        data-hidden={footerInView ? 'true' : 'false'}
        className="meridian-chapter-rail hidden lg:flex fixed right-5 top-1/2 z-40 flex-col items-end gap-3"
      >
        {CHAPTERS.map((chapter, idx) => {
          const isCurrent = activeChapter === idx
          return (
            <button
              key={chapter.id}
              type="button"
              onClick={() => scrollToChapter(chapter.id)}
              tabIndex={footerInView ? -1 : undefined}
              aria-label={`Jump to ${chapter.label}`}
              aria-current={isCurrent ? 'step' : undefined}
              className="group flex items-center gap-2.5 py-0.5 cursor-pointer v2-focus-ring rounded-full"
            >
              <span
                className={`text-xs font-medium transition-[opacity,transform,color] duration-200 ${
                  isCurrent
                    ? 'opacity-100 text-[var(--v2-accent-hover)] translate-x-0'
                    : 'opacity-0 translate-x-1 text-[var(--v2-ink-muted)] group-hover:opacity-100 group-hover:translate-x-0'
                }`}
              >
                {chapter.label}
              </span>
              <span
                aria-hidden="true"
                className={`block rounded-full transition-[width,height,background-color,box-shadow] duration-200 ${
                  isCurrent
                    ? 'w-1.5 h-7 bg-[var(--v2-accent)] shadow-[0_0_12px_rgba(11,83,191,0.4)]'
                    : 'w-1.5 h-2.5 bg-[var(--v2-rail-dot)] group-hover:bg-[var(--v2-accent)] group-hover:h-4'
                }`}
              />
            </button>
          )
        })}
      </nav>

      {/* ── Chapter 1: Isolated Opening Stage (Hero + 3D USDC + 5-Box Horizon Bar) ── */}
      <section
        id="chapter-hero"
        data-chapter="0"
        className="meridian-chapter relative min-h-[calc(100dvh/0.9-6.75rem)] xl:min-h-[calc(100dvh/0.9-4rem)] flex flex-col justify-between gap-10 pt-10 pb-8 lg:pb-10"
      >
        <div className="flex-1 flex items-center">
          <div className="max-w-[34rem] xl:max-w-[44rem] flex flex-col gap-6 text-left">
            <h1 className="text-4xl sm:text-5xl lg:text-[4rem] font-semibold tracking-[-0.035em] leading-[1.03] text-[var(--v2-ink)] text-balance">
              USDC-native settlement for on-chain finance.
            </h1>

            <p className="text-base sm:text-lg text-[var(--v2-ink-muted)] leading-relaxed max-w-[48ch] text-pretty">
              Pool spendable USDC across 13 networks, bridge native assets across 22 EVM chains through CCTP, and settle every transaction on Arc in under 1.0s using USDC as gas.
            </p>

            <div className="flex flex-wrap items-center gap-3.5 pt-2">
              <button
                type="button"
                onClick={() => onNavigate('unified')}
                className="meridian-cta-btn group inline-flex items-center gap-2.5 px-6 py-3.5 rounded-full bg-[var(--v2-accent)] hover:bg-[var(--v2-accent-hover)] text-white text-sm font-semibold shadow-[0_14px_32px_-10px_rgba(11,83,191,0.52)] transition-[transform,background-color,box-shadow] duration-150 active:scale-[0.97] cursor-pointer v2-focus-ring"
              >
                <span>Open Unified Balance</span>
                <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1" />
              </button>

              {isMainnet ? (
                <button
                  type="button"
                  onClick={() => onNavigate('pools')}
                  className="meridian-glass meridian-glass-btn inline-flex items-center gap-2 px-6 py-3.5 rounded-full text-[var(--v2-ink)] text-sm font-semibold transition-[transform,background-color,border-color,box-shadow] duration-150 active:scale-[0.97] cursor-pointer v2-focus-ring"
                >
                  <span>Explore Earn & Borrow</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => (onOpenFaucet ? onOpenFaucet() : onNavigate('pools'))}
                  className="meridian-glass meridian-glass-btn inline-flex items-center gap-2 px-6 py-3.5 rounded-full text-[var(--v2-ink)] text-sm font-semibold transition-[transform,background-color,border-color,box-shadow] duration-150 active:scale-[0.97] cursor-pointer v2-focus-ring"
                >
                  {onOpenFaucet && <Droplets className="w-4 h-4 text-[var(--v2-testnet)]" />}
                  <span>Request testnet funds</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Architectural Protocol Horizon Bar */}
        <div
          aria-label="Protocol specifications"
          className="meridian-glass-bar w-full border-y border-[var(--v2-border)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-[var(--v2-border)]"
        >
          <div className="px-5 py-5 flex flex-col gap-1">
            <span className="text-2xl font-semibold tracking-tight text-[var(--v2-ink)] v2-tabular">&lt; 1.0s</span>
            <span className="text-xs text-[var(--v2-ink-muted)]">Deterministic finality on Arc L1</span>
          </div>
          <div className="px-5 py-5 flex flex-col gap-1">
            <span className="text-2xl font-semibold tracking-tight text-[var(--v2-accent)]">USDC</span>
            <span className="text-xs text-[var(--v2-ink-muted)]">Native gas token, zero ETH needed</span>
          </div>
          <div className="px-5 py-5 flex flex-col gap-1">
            <span className="text-2xl font-semibold tracking-tight text-[var(--v2-ink)] v2-tabular">13 / 22</span>
            <span className="text-xs text-[var(--v2-ink-muted)]">13 Gateway chains · 22 EVM CCTP routes</span>
          </div>
          <div className="px-5 py-5 flex flex-col gap-1">
            <div className="flex items-baseline gap-1.5 flex-wrap">
              <span className="text-2xl font-semibold tracking-tight text-[var(--v2-accent)] v2-tabular">1:1</span>
              <span className="text-xs font-semibold text-[var(--v2-ink)]">native USDC settlement</span>
            </div>
            <span className="text-xs text-[var(--v2-ink-muted)] leading-snug">
              Direct routing between unified cross-chain balances
            </span>
          </div>
          <div className="sm:col-span-2 lg:col-span-1 px-5 py-5 flex flex-col justify-center gap-1.5">
            <div className="inline-flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className={`inline-flex rounded-full h-2.5 w-2.5 shrink-0 ${
                  isMainnet ? 'bg-[var(--v2-mainnet)]' : 'bg-[var(--v2-testnet)]'
                }`}
              />
              <span className="text-sm font-semibold text-[var(--v2-ink)]">{activeNetworkLabel}</span>
            </div>
            <span className="text-xs text-[var(--v2-ink-muted)] v2-tabular">
              {activeChainIdLabel}
            </span>
          </div>
        </div>
      </section>

      {/* ── Chapter 2: Diagonal USDC Constellation Stage (Unified Balance bottom-left, Earn & Borrow top-right, 3D USDC centered) ── */}
      <section
        ref={liquiditySectionRef}
        id="chapter-liquidity"
        data-chapter="1"
        className="meridian-chapter min-h-[calc(100dvh/0.9)] flex flex-col justify-center pt-28 xl:pt-24 pb-8"
      >
        <div ref={liquidityReveal.ref} data-reveal={liquidityReveal.state} className="meridian-reveal flex flex-col gap-6">
          <div
            ref={liquidityStageRef}
            className="relative w-full lg:min-h-[580px] grid grid-cols-1 lg:grid-cols-12 lg:grid-rows-[auto_1fr] gap-6 lg:gap-y-12 lg:gap-x-6 items-stretch"
          >
            {/* Desktop Conduits: emerge from ONE pin per card and tuck seamlessly BEHIND the central 3D USDC coin */}
            {(() => {
              const { w, h, cx, cy, poolsX, poolsY, unifiedX, unifiedY } = conduitGeom
              // Smooth S-curves authored FROM each card's single pin -> INTO the exact center behind the 3D USDC coin
              const poolsPath = `M ${poolsX.toFixed(1)} ${poolsY.toFixed(1)} C ${(poolsX - (poolsX - cx) * 0.48).toFixed(1)} ${poolsY.toFixed(1)}, ${(cx + (poolsX - cx) * 0.42).toFixed(1)} ${cy.toFixed(1)}, ${cx.toFixed(1)} ${cy.toFixed(1)}`
              const unifiedPath = `M ${unifiedX.toFixed(1)} ${unifiedY.toFixed(1)} C ${(unifiedX + (cx - unifiedX) * 0.48).toFixed(1)} ${unifiedY.toFixed(1)}, ${(cx - (cx - unifiedX) * 0.42).toFixed(1)} ${cy.toFixed(1)}, ${cx.toFixed(1)} ${cy.toFixed(1)}`

              return (
                <svg
                  aria-hidden="true"
                  viewBox={`0 0 ${w} ${h}`}
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  className="hidden lg:block absolute inset-0 w-full h-full pointer-events-none z-10 overflow-visible"
                >
                  <defs>
                    <linearGradient id="conduitFromPools" x1={poolsX} y1={poolsY} x2={cx} y2={cy} gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#0C8A61" stopOpacity="0.92" />
                      <stop offset="55%" stopColor="#0EA5E9" stopOpacity="0.82" />
                      <stop offset="100%" stopColor="#2775CA" stopOpacity="0.9" />
                    </linearGradient>
                    <linearGradient id="conduitFromUnified" x1={unifiedX} y1={unifiedY} x2={cx} y2={cy} gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#0B53BF" stopOpacity="0.92" />
                      <stop offset="55%" stopColor="#2775CA" stopOpacity="0.86" />
                      <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0.9" />
                    </linearGradient>
                    {/* Feathered circular cutout matching the 3D USDC coin so lines tuck cleanly behind it with no endpoint dot */}
                    <radialGradient id="usdcCutoutFeather" cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor="#000000" />
                      <stop offset="84%" stopColor="#000000" />
                      <stop offset="100%" stopColor="#FFFFFF" />
                    </radialGradient>
                    <mask id="liquidityUsdcMask" maskUnits="userSpaceOnUse" x="0" y="0" width={w} height={h}>
                      <rect x="0" y="0" width={w} height={h} fill="#FFFFFF" />
                      <circle cx={cx} cy={cy} r="128" fill="url(#usdcCutoutFeather)" />
                    </mask>
                  </defs>

                  <g mask="url(#liquidityUsdcMask)">
                    {/* Conduit 1: Top-Right Earn & Borrow card pin -> behind center 3D USDC */}
                    <g
                      className="liquidity-conduit-group"
                      data-active={hoveredLiquidityCard === 'pools' ? 'true' : 'false'}
                      data-dimmed={hoveredLiquidityCard === 'unified' ? 'true' : 'false'}
                      data-visible={conduitsVisible ? 'true' : 'false'}
                    >
                      <path
                        d={poolsPath}
                        pathLength={100}
                        stroke="url(#conduitFromPools)"
                        strokeOpacity="0.38"
                        strokeWidth="2"
                        strokeLinecap="round"
                        className="liquidity-conduit-draw"
                      />
                      <path
                        d={poolsPath}
                        stroke="url(#conduitFromPools)"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeDasharray="12 18"
                        className="liquidity-conduit-flow"
                      />
                    </g>

                    {/* Conduit 2: Bottom-Left Unified Balance card pin -> behind center 3D USDC */}
                    <g
                      className="liquidity-conduit-group"
                      data-active={hoveredLiquidityCard === 'unified' ? 'true' : 'false'}
                      data-dimmed={hoveredLiquidityCard === 'pools' ? 'true' : 'false'}
                      data-visible={conduitsVisible ? 'true' : 'false'}
                    >
                      <path
                        d={unifiedPath}
                        pathLength={100}
                        stroke="url(#conduitFromUnified)"
                        strokeOpacity="0.38"
                        strokeWidth="2"
                        strokeLinecap="round"
                        className="liquidity-conduit-draw liquidity-conduit-draw-delayed"
                      />
                      <path
                        d={unifiedPath}
                        stroke="url(#conduitFromUnified)"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeDasharray="12 18"
                        className="liquidity-conduit-flow"
                      />
                    </g>
                  </g>
                </svg>
              )
            })()}

            {/* Top-Left: Chapter Title & Positioning */}
            <div className="lg:col-span-4 lg:col-start-1 lg:row-start-1 flex flex-col justify-start lg:justify-center gap-3 text-left z-20 lg:pt-12">
              <h2 className="text-3xl sm:text-4xl lg:text-[2.5rem] font-semibold tracking-[-0.03em] leading-[1.06] text-[var(--v2-ink)] text-balance">
                Built around one liquid dollar
              </h2>
              <p className="text-sm sm:text-base text-[var(--v2-ink-muted)] leading-relaxed max-w-[38ch]">
                USDC sits at the center of Arcis, connecting your 13-chain unified balance directly with live lending and yield venues.
              </p>
            </div>

            {/* Top-Right: Earn & Borrow / Pools & Vault Card (single left-edge origin pin) */}
            <div className="lg:col-span-4 lg:col-start-9 lg:row-start-1 flex items-start z-20">
              <button
                type="button"
                onClick={() => onNavigate('pools')}
                onMouseEnter={() => setHoveredLiquidityCard('pools')}
                onMouseLeave={() => setHoveredLiquidityCard(null)}
                onFocus={() => setHoveredLiquidityCard('pools')}
                onBlur={() => setHoveredLiquidityCard(null)}
                className="meridian-tile relative group w-full text-left cursor-pointer focus:outline-none v2-focus-ring rounded-2xl"
              >
                {/* Seamless left-edge conduit anchor (no visible ring) */}
                <span
                  ref={poolsPinRef}
                  aria-hidden="true"
                  className="hidden lg:block absolute left-0 top-1/2 w-0 h-0 pointer-events-none"
                />

                <div className="meridian-tile-surface meridian-glass h-full rounded-2xl p-6 sm:p-7 flex flex-col justify-between gap-7">
                  <div className="flex flex-col gap-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="w-10 h-10 rounded-xl bg-[var(--v2-mainnet-soft)] text-[var(--v2-mainnet-text)] flex items-center justify-center transition-transform duration-200 group-hover:scale-105">
                        <Layers className="w-5 h-5" />
                      </div>
                      <span
                        className="text-xs font-medium text-[var(--v2-mainnet-text)]"
                        style={{ fontFamily: 'var(--v2-font-mono)' }}
                      >
                        {isMainnet ? 'Morpho / Aave V4 / Veda' : 'V4 Pools / ERC-4626'}
                      </span>
                    </div>
                    <h3 className="text-xl sm:text-2xl font-semibold tracking-[-0.02em] text-[var(--v2-ink)]">
                      {isMainnet ? 'Earn & Borrow' : 'Pools & Vault'}
                    </h3>
                    <p className="text-sm text-[var(--v2-ink-muted)] leading-relaxed">
                      {isMainnet
                        ? 'Supply into curated vaults and borrow across Morpho, Aave V4, and Veda on Arc Mainnet with verified calldata and chain 5042 checks.'
                        : 'Explore stablecoin liquidity pools, concentrated positions, and ERC-4626 vault deposits on Arc Testnet.'}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-4 border-t border-[var(--v2-border)]">
                    <span className="text-sm font-semibold text-[var(--v2-accent)]">
                      {isMainnet ? 'Open Earn & Borrow' : 'Open Pools'}
                    </span>
                    <ArrowRight className="w-4 h-4 text-[var(--v2-accent)] transition-transform duration-200 group-hover:translate-x-1" />
                  </div>
                </div>
              </button>
            </div>

            {/* Bottom-Left: Unified Balance Card (docked to center USDC) */}
            <div className="lg:col-span-4 lg:col-start-1 lg:row-start-2 flex items-end z-20">
              <button
                type="button"
                onClick={() => onNavigate('unified')}
                onMouseEnter={() => setHoveredLiquidityCard('unified')}
                onMouseLeave={() => setHoveredLiquidityCard(null)}
                onFocus={() => setHoveredLiquidityCard('unified')}
                onBlur={() => setHoveredLiquidityCard(null)}
                className="meridian-tile relative group w-full text-left cursor-pointer focus:outline-none v2-focus-ring rounded-2xl"
              >
                {/* Seamless right-edge conduit anchor (no visible ring) */}
                <span
                  ref={unifiedPinRef}
                  aria-hidden="true"
                  className="hidden lg:block absolute right-0 top-1/2 w-0 h-0 pointer-events-none"
                />

                <div className="meridian-tile-surface meridian-glass h-full rounded-2xl p-6 sm:p-7 flex flex-col justify-between gap-7">
                  <div className="flex flex-col gap-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="w-10 h-10 rounded-xl bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] flex items-center justify-center transition-transform duration-200 group-hover:scale-105">
                        <Coins className="w-5 h-5" />
                      </div>
                      <span
                        className="text-xs font-medium text-[var(--v2-accent)] v2-tabular"
                        style={{ fontFamily: 'var(--v2-font-mono)' }}
                      >
                        13 chains
                      </span>
                    </div>
                    <h3 className="text-xl sm:text-2xl font-semibold tracking-[-0.02em] text-[var(--v2-ink)]">
                      Unified Balance
                    </h3>
                    <p className="text-sm text-[var(--v2-ink-muted)] leading-relaxed">
                      Consolidate USDC across Ethereum, Solana, Base, Arbitrum, and Arc into one spendable Gateway balance settling in under 500ms.
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-4 border-t border-[var(--v2-border)]">
                    <span className="text-sm font-semibold text-[var(--v2-accent)]">Open Unified Balance</span>
                    <ArrowRight className="w-4 h-4 text-[var(--v2-accent)] transition-transform duration-200 group-hover:translate-x-1" />
                  </div>
                </div>
              </button>
            </div>

            {/* Bottom-Right: Testnet Circle Sign-in */}
            {isTestnet && onOpenCircleAuth && !walletConnected && (
              <div className="lg:col-span-4 lg:col-start-9 lg:row-start-2 flex flex-col justify-end z-20">
                <div className="meridian-glass-quiet rounded-2xl p-5 flex flex-col gap-4">
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-xl bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] flex items-center justify-center shrink-0">
                      <Fingerprint className="w-4 h-4" />
                    </div>
                    <div className="flex flex-col gap-1">
                      <div className="text-sm font-semibold text-[var(--v2-ink)]">
                        Passkey or Circle wallet sign-in
                      </div>
                      <p className="text-xs text-[var(--v2-ink-muted)] leading-relaxed">
                        Testnet onboarding without managing a recovery phrase. Standard network fees apply.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenCircleAuth}
                    className="meridian-glass meridian-glass-btn w-fit px-4 py-2 rounded-full text-[var(--v2-accent)] hover:text-[var(--v2-accent-hover)] text-xs font-semibold transition-[transform,background-color,color,border-color] duration-150 active:scale-[0.97] cursor-pointer v2-focus-ring"
                  >
                    Open Circle sign-in
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ── Chapter 3: S-Curve Modules Stage (Left 3D USDC Hub + Right 4-Card Fan Conduits) ── */}
      <section
        ref={modulesSectionRef}
        id="chapter-modules"
        data-chapter="2"
        className="meridian-chapter min-h-[calc(100dvh/0.9)] flex flex-col justify-center pt-16 pb-16"
      >
        <div ref={modulesReveal.ref} data-reveal={modulesReveal.state} className="meridian-reveal flex flex-col gap-6">
          <div
            ref={modulesStageRef}
            className="relative w-full lg:min-h-[560px] grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-6 items-center"
          >
            {/* Desktop 4-Way Fan Conduits: emerge from ONE pin per module card and tuck seamlessly BEHIND the left 3D USDC coin */}
            {(() => {
              const { w, h, cx, cy, pins } = modulesGeom
              return (
                <svg
                  aria-hidden="true"
                  viewBox={`0 0 ${w} ${h}`}
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  className="hidden lg:block absolute inset-0 w-full h-full pointer-events-none z-10 overflow-visible"
                >
                  <defs>
                    <linearGradient id="moduleFanGradient" x1={w * 0.58} y1={h / 2} x2={cx} y2={cy} gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#0B53BF" stopOpacity="0.92" />
                      <stop offset="55%" stopColor="#2775CA" stopOpacity="0.86" />
                      <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0.92" />
                    </linearGradient>
                    <radialGradient id="modulesUsdcCutoutFeather" cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor="#000000" />
                      <stop offset="84%" stopColor="#000000" />
                      <stop offset="100%" stopColor="#FFFFFF" />
                    </radialGradient>
                    <mask id="modulesUsdcMask" maskUnits="userSpaceOnUse" x="0" y="0" width={w} height={h}>
                      <rect x="0" y="0" width={w} height={h} fill="#FFFFFF" />
                      <circle cx={cx} cy={cy} r="128" fill="url(#modulesUsdcCutoutFeather)" />
                    </mask>
                  </defs>

                  <g mask="url(#modulesUsdcMask)">
                    {railModules.map((mod, idx) => {
                      const pin = pins[mod.id]
                      if (!pin) return null
                      const dx = pin.x - cx
                      const pathD = `M ${pin.x.toFixed(1)} ${pin.y.toFixed(1)} C ${(pin.x - dx * 0.46).toFixed(1)} ${pin.y.toFixed(1)}, ${(cx + dx * 0.44).toFixed(1)} ${cy.toFixed(1)}, ${cx.toFixed(1)} ${cy.toFixed(1)}`
                      const isActive = hoveredModuleCard === mod.id
                      const isDimmed = hoveredModuleCard !== null && hoveredModuleCard !== mod.id
                      return (
                        <g
                          key={mod.id}
                          className="liquidity-conduit-group module-fan-conduit"
                          data-active={isActive ? 'true' : 'false'}
                          data-dimmed={isDimmed ? 'true' : 'false'}
                          data-visible={moduleConduitsVisible ? 'true' : 'false'}
                          style={{ ['--fan-delay' as string]: `${110 + idx * 65}ms` }}
                        >
                          <path
                            d={pathD}
                            pathLength={100}
                            stroke="url(#moduleFanGradient)"
                            strokeOpacity="0.36"
                            strokeWidth="2"
                            strokeLinecap="round"
                            className="liquidity-conduit-draw module-fan-draw"
                          />
                          <path
                            d={pathD}
                            stroke="url(#moduleFanGradient)"
                            strokeWidth="2.35"
                            strokeLinecap="round"
                            strokeDasharray="11 18"
                            className="liquidity-conduit-flow"
                          />
                        </g>
                      )
                    })}
                  </g>
                </svg>
              )
            })()}

            {/* Left Column: Top Title over open left stage where the 3D USDC coin docks */}
            <div className="lg:col-span-5 lg:col-start-1 self-start flex flex-col gap-3 text-left z-20 lg:pt-2">
              <h2 className="text-3xl sm:text-4xl lg:text-[2.5rem] font-semibold tracking-[-0.03em] leading-[1.06] text-[var(--v2-ink)] text-balance">
                Move, swap, and settle directly
              </h2>
              <p className="text-sm sm:text-base text-[var(--v2-ink-muted)] leading-relaxed max-w-[38ch]">
                Every daily execution rail connects straight back to the same USDC settlement core on Arc.
              </p>
            </div>

            {/* Right Column: 4 Sleek Stacked Module Cards with single left-edge origin pins */}
            <div className="lg:col-span-5 lg:col-start-8 flex flex-col gap-3.5 z-20">
              {railModules.map((mod) => {
                const Icon = mod.icon
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => onNavigate(mod.id)}
                    onMouseEnter={() => setHoveredModuleCard(mod.id)}
                    onMouseLeave={() => setHoveredModuleCard(null)}
                    onFocus={() => setHoveredModuleCard(mod.id)}
                    onBlur={() => setHoveredModuleCard(null)}
                    className="meridian-tile relative group w-full text-left cursor-pointer focus:outline-none v2-focus-ring rounded-2xl"
                  >
                    {/* Seamless left-edge conduit anchor per module card */}
                    <span
                      ref={(el) => {
                        modulePinRefs.current[mod.id] = el
                      }}
                      aria-hidden="true"
                      className="hidden lg:block absolute left-0 top-1/2 w-0 h-0 pointer-events-none"
                    />

                    <div className="meridian-tile-surface meridian-glass-quiet rounded-2xl px-5 py-4 sm:px-6 sm:py-4.5 flex items-center justify-between gap-4">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-[var(--v2-accent-soft)] text-[var(--v2-accent)] flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105">
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-base font-semibold text-[var(--v2-ink)]">{mod.title}</span>
                            {mod.testnetBadge && (
                              <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-[var(--v2-testnet-soft)] text-[var(--v2-testnet)]">
                                Testnet
                              </span>
                            )}
                          </div>
                          <p className="text-xs sm:text-sm text-[var(--v2-ink-muted)] leading-snug">{mod.desc}</p>
                        </div>
                      </div>
                      <div className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--v2-accent)] shrink-0">
                        <span className="hidden sm:inline">{mod.cta}</span>
                        <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1" />
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ── Chapter 4: Focused Comparison Stage (6 Topic Selector + Focus Card + Live 3D USDC Reaction) ── */}
      <section
        ref={compareSectionRef}
        id="chapter-compare"
        data-chapter="3"
        className="meridian-chapter min-h-[calc(100dvh/0.9)] flex flex-col justify-center pt-28 xl:pt-24 pb-8"
      >
        <div ref={compareReveal.ref} data-reveal={compareReveal.state} className="meridian-reveal flex flex-col gap-6">
          <div
            ref={compareStageRef}
            className="relative w-full lg:min-h-[540px] grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-6 items-center"
          >
            {/* Desktop Conduit: fresh curved stream shooting FROM behind right 3D USDC -> INTO the Focus Card pin on every switch */}
            {(() => {
              const { w, h, cx, cy, pinX, pinY } = compareGeom
              const dx = cx - pinX
              // Authored FROM behind 3D USDC -> INTO card pin so each topic switch visibly arrives from the coin
              const pathD = `M ${cx.toFixed(1)} ${cy.toFixed(1)} C ${(cx - dx * 0.44).toFixed(1)} ${cy.toFixed(1)}, ${(pinX + dx * 0.48).toFixed(1)} ${pinY.toFixed(1)}, ${pinX.toFixed(1)} ${pinY.toFixed(1)}`
              return (
                <svg
                  aria-hidden="true"
                  viewBox={`0 0 ${w} ${h}`}
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  className="hidden lg:block absolute inset-0 w-full h-full pointer-events-none z-10 overflow-visible"
                >
                  <defs>
                    <linearGradient id="compareFocusGradient" x1={cx} y1={cy} x2={pinX} y2={pinY} gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.94" />
                      <stop offset="50%" stopColor="#2775CA" stopOpacity="0.88" />
                      <stop offset="100%" stopColor="#0B53BF" stopOpacity="0.96" />
                    </linearGradient>
                    <radialGradient id="compareUsdcCutoutFeather" cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor="#000000" />
                      <stop offset="84%" stopColor="#000000" />
                      <stop offset="100%" stopColor="#FFFFFF" />
                    </radialGradient>
                    <mask id="compareUsdcMask" maskUnits="userSpaceOnUse" x="0" y="0" width={w} height={h}>
                      <rect x="0" y="0" width={w} height={h} fill="#FFFFFF" />
                      <circle cx={cx} cy={cy} r="128" fill="url(#compareUsdcCutoutFeather)" />
                    </mask>
                  </defs>

                  <g mask="url(#compareUsdcMask)">
                    <g
                      className="liquidity-conduit-group compare-focus-conduit"
                      data-active="true"
                      data-visible={compareConduitsVisible ? 'true' : 'false'}
                      data-phase={comparePhase}
                    >
                      <path
                        key={`compare-beam-${displayedCompareIndex}-${comparePhase}`}
                        d={pathD}
                        pathLength={100}
                        stroke="url(#compareFocusGradient)"
                        strokeOpacity="0.48"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        className={
                          !compareConduitsVisible
                            ? 'liquidity-conduit-draw'
                            : comparePhase === 'exiting'
                              ? 'compare-conduit-to-usdc'
                              : comparePhase === 'entering'
                                ? 'compare-conduit-from-usdc'
                                : 'compare-conduit-steady'
                        }
                      />
                      <path
                        key={`compare-flow-${displayedCompareIndex}`}
                        d={pathD}
                        stroke="url(#compareFocusGradient)"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeDasharray="11 18"
                        className={
                          comparePhase === 'idle' && compareConduitsVisible
                            ? 'liquidity-conduit-flow'
                            : 'compare-conduit-flow-hidden'
                        }
                      />
                    </g>
                  </g>
                </svg>
              )
            })()}

            {/* Left Column: Minimal Heading + Auto-Advancing Topic Strip with Border Progress + 2-Phase Refresh Card */}
            {(() => {
              const displayedRow = COMPARISON_ROWS[displayedCompareIndex] ?? COMPARISON_ROWS[0]
              const isProgressRunning = compareConduitsVisible && !comparePaused && !compareUserPaused
              const handleCompareTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
                let nextIdx: number | null = null
                if (e.key === 'ArrowRight') nextIdx = (idx + 1) % COMPARISON_ROWS.length
                else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + COMPARISON_ROWS.length) % COMPARISON_ROWS.length
                else if (e.key === 'Home') nextIdx = 0
                else if (e.key === 'End') nextIdx = COMPARISON_ROWS.length - 1
                if (nextIdx === null) return
                e.preventDefault()
                e.stopPropagation()
                transitionCompareTo(nextIdx, !compareUserPaused)
                compareTabRefs.current[nextIdx]?.focus()
              }
              return (
                <div
                  ref={compareContainerRef}
                  className="lg:col-span-7 lg:col-start-1 flex flex-col gap-7 z-20"
                  onMouseEnter={() => setComparePaused(true)}
                  onMouseLeave={() => {
                    if (compareContainerRef.current?.contains(document.activeElement)) return
                    setComparePaused(false)
                    if (!compareUserPaused) setCompareCycleKey((k) => k + 1)
                  }}
                >
                  <h2 className="text-3xl sm:text-4xl lg:text-[2.5rem] font-semibold tracking-[-0.03em] leading-[1.06] text-[var(--v2-ink)] text-balance">
                    Why Arcis on Arc?
                  </h2>

                  {/* Minimal borderless topic rail with continuous bottom-border progress bar and explicit Pause/Resume control */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--v2-border)]">
                    <div
                      role="tablist"
                      aria-label="Arcis comparison topics"
                      className="flex flex-nowrap items-center gap-6 overflow-x-auto no-scrollbar max-w-full min-w-0"
                    >
                      {COMPARISON_ROWS.map((row, idx) => {
                        const isSelected = idx === selectedCompareIndex
                        const isCompleted = idx < selectedCompareIndex
                        return (
                          <button
                            key={row.id}
                            ref={(el) => {
                              compareTabRefs.current[idx] = el
                            }}
                            id={`compare-tab-${row.id}`}
                            type="button"
                            role="tab"
                            tabIndex={isSelected ? 0 : -1}
                            aria-selected={isSelected}
                            aria-controls="compare-focus-panel"
                            onClick={() => transitionCompareTo(idx, !compareUserPaused)}
                            onKeyDown={(e) => handleCompareTabKeyDown(e, idx)}
                            onFocus={() => {
                              setComparePaused(true)
                              if (idx !== selectedCompareIndex) transitionCompareTo(idx, false)
                            }}
                            onBlur={() => {
                              setComparePaused(false)
                              if (!compareUserPaused) setCompareCycleKey((k) => k + 1)
                            }}
                            className={`relative pb-3 px-0 shrink-0 whitespace-nowrap text-sm font-medium transition-colors duration-200 cursor-pointer v2-focus-ring ${
                              isSelected ? 'text-[var(--v2-accent-hover)]' : 'text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)]'
                            }`}
                          >
                            <span>{row.label}</span>
                            {isCompleted && (
                              <span
                                aria-hidden="true"
                                className="absolute left-0 right-0 bottom-0 h-[2px] bg-[var(--v2-accent)]/35"
                              />
                            )}
                            {isSelected && (
                              <span
                                key={`${row.id}-${compareCycleKey}`}
                                aria-hidden="true"
                                data-running={isProgressRunning ? 'true' : 'false'}
                                style={{ ['--compare-duration' as string]: `${COMPARE_AUTOPLAY_MS}ms` }}
                                className="compare-tab-progress absolute left-0 right-0 bottom-0 h-[2px] bg-[var(--v2-accent)]"
                              />
                            )}
                          </button>
                        )
                      })}
                    </div>

                    <button
                      type="button"
                      aria-pressed={compareUserPaused}
                      aria-label={compareUserPaused ? 'Resume topic rotation' : 'Pause topic rotation'}
                      onClick={() => {
                        setCompareUserPaused((prev) => {
                          const next = !prev
                          if (!next) setCompareCycleKey((k) => k + 1)
                          return next
                        })
                      }}
                      className="meridian-glass-quiet meridian-glass-btn mb-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium text-[var(--v2-ink-muted)] hover:text-[var(--v2-ink)] transition-[transform,background-color,color,border-color] duration-150 active:scale-[0.97] cursor-pointer v2-focus-ring shrink-0"
                    >
                      {compareUserPaused ? (
                        <>
                          <Play className="w-3 h-3" aria-hidden="true" />
                          <span>Resume</span>
                        </>
                      ) : (
                        <>
                          <Pause className="w-3 h-3" aria-hidden="true" />
                          <span>Pause</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Single airy Focus Card: fades out with pin/conduit retracting to USDC, then emerges with fresh USDC link */}
                  <div
                    id="compare-focus-panel"
                    role="tabpanel"
                    aria-labelledby={`compare-tab-${displayedRow.id}`}
                    className="relative"
                  >
                    {/* Seamless right-edge conduit anchor (preserves .compare-focus-pin ref for geometry) */}
                    <span
                      ref={compareFocusPinRef}
                      aria-hidden="true"
                      style={{ top: `calc(50% + ${displayedRow.pinOffsetY}px)` }}
                      className="compare-focus-pin hidden lg:block absolute right-0 w-0 h-0 pointer-events-none"
                    />

                    <div
                      key={displayedRow.id}
                      data-phase={comparePhase}
                      className="compare-card-stage meridian-glass rounded-2xl px-7 py-8 sm:px-8 sm:py-9 flex flex-col gap-5"
                    >
                      <p className="text-2xl sm:text-[1.75rem] font-semibold tracking-[-0.025em] leading-[1.2] text-[var(--v2-ink)]">
                        {displayedRow.arcis}
                      </p>

                      <p className="text-sm sm:text-base text-[var(--v2-ink-muted)] leading-relaxed">
                        <span className="font-medium text-[var(--v2-ink)]">Traditional: </span>
                        {displayedRow.traditional}
                      </p>
                    </div>
                  </div>
                </div>
              )
            })()}
          </div>
        </div>
      </section>

      {/* ── Chapter 5: S-Curve Finale Questions Stage (Left Live 3D USDC + Right Connected FAQ Cards) ── */}
      <section
        ref={faqSectionRef}
        id="chapter-faq"
        data-chapter="4"
        className="meridian-chapter min-h-[calc(100dvh/0.9)] flex flex-col justify-center pt-28 xl:pt-24 pb-16"
      >
        <div ref={faqReveal.ref} data-reveal={faqReveal.state} className="meridian-reveal flex flex-col gap-6">
          <div
            ref={faqStageRef}
            className="relative w-full lg:min-h-[540px] grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-6 items-center"
          >
            {/* Desktop Active FAQ Conduit: connects left 3D USDC -> ONLY the currently open FAQ card */}
            {(() => {
              const { w, h, cx, cy, pins } = faqGeom
              const activePin = openFaqIndex !== null ? pins[openFaqIndex] : undefined
              const dx = activePin ? activePin.x - cx : 360
              const pathD = activePin
                ? `M ${cx.toFixed(1)} ${cy.toFixed(1)} C ${(cx + dx * 0.44).toFixed(1)} ${cy.toFixed(1)}, ${(activePin.x - dx * 0.46).toFixed(1)} ${activePin.y.toFixed(1)}, ${activePin.x.toFixed(1)} ${activePin.y.toFixed(1)}`
                : ''
              const showFaqConduit = faqConduitsVisible && activePin !== undefined

              return (
                <svg
                  aria-hidden="true"
                  viewBox={`0 0 ${w} ${h}`}
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  className="hidden lg:block absolute inset-0 w-full h-full pointer-events-none z-10 overflow-visible"
                >
                  <defs>
                    <linearGradient id="faqActiveGradient" x1={cx} y1={cy} x2={activePin?.x ?? w * 0.56} y2={activePin?.y ?? h / 2} gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.94" />
                      <stop offset="50%" stopColor="#2775CA" stopOpacity="0.88" />
                      <stop offset="100%" stopColor="#0B53BF" stopOpacity="0.96" />
                    </linearGradient>
                    <radialGradient id="faqUsdcCutoutFeather" cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor="#000000" />
                      <stop offset="84%" stopColor="#000000" />
                      <stop offset="100%" stopColor="#FFFFFF" />
                    </radialGradient>
                    <mask id="faqUsdcMask" maskUnits="userSpaceOnUse" x="0" y="0" width={w} height={h}>
                      <rect x="0" y="0" width={w} height={h} fill="#FFFFFF" />
                      <circle cx={cx} cy={cy} r="128" fill="url(#faqUsdcCutoutFeather)" />
                    </mask>
                  </defs>

                  {pathD && (
                    <g mask="url(#faqUsdcMask)">
                      <g
                        className="liquidity-conduit-group faq-active-conduit"
                        data-active="true"
                        data-visible={showFaqConduit ? 'true' : 'false'}
                      >
                        <path
                          key={`faq-beam-${openFaqIndex}`}
                          d={pathD}
                          pathLength={100}
                          stroke="url(#faqActiveGradient)"
                          strokeOpacity="0.46"
                          strokeWidth="2.1"
                          strokeLinecap="round"
                          className={showFaqConduit ? 'compare-conduit-from-usdc' : 'liquidity-conduit-draw'}
                        />
                        <path
                          key={`faq-flow-${openFaqIndex}`}
                          d={pathD}
                          stroke="url(#faqActiveGradient)"
                          strokeWidth="2.35"
                          strokeLinecap="round"
                          strokeDasharray="11 18"
                          className="liquidity-conduit-flow"
                        />
                      </g>
                    </g>
                  )}
                </svg>
              )
            })()}

            {/* Left Column: Top Title over open left stage where the 3D USDC coin docks */}
            <div className="lg:col-span-5 lg:col-start-1 self-start flex flex-col gap-3 text-left z-20 lg:pt-2">
              <h2 className="text-3xl sm:text-4xl lg:text-[2.5rem] font-semibold tracking-[-0.03em] leading-[1.06] text-[var(--v2-ink)] text-balance">
                Common questions
              </h2>
              <p className="text-sm sm:text-base text-[var(--v2-ink-muted)] leading-relaxed max-w-[36ch]">
                Key details about Arc networks, supported assets, and wallet modes.
              </p>
            </div>

            {/* Right Column: 5 Connected Frosted Glass FAQ Cards */}
            <div className="lg:col-span-6 lg:col-start-7 flex flex-col gap-3 z-20">
              {faqItems.map((item, idx) => {
                const isOpen = openFaqIndex === idx
                const panelId = `faq-panel-${idx}`
                return (
                  <div
                    key={item.q}
                    className={`relative rounded-2xl transition-[background-color,box-shadow,border-color] duration-200 ${
                      isOpen
                        ? 'meridian-glass meridian-glass-active'
                        : 'meridian-glass-quiet meridian-glass-interactive'
                    }`}
                  >
                    {/* Seamless left-edge conduit anchor for active FAQ card */}
                    <span
                      ref={(el) => {
                        faqPinRefs.current[idx] = el
                      }}
                      aria-hidden="true"
                      className="hidden lg:block absolute left-0 top-[1.85rem] w-0 h-0 pointer-events-none"
                    />

                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                      className="w-full py-4.5 px-6 text-left flex items-center justify-between gap-4 cursor-pointer rounded-2xl v2-focus-ring"
                    >
                      <span
                        className={`text-sm sm:text-base font-medium transition-colors duration-200 ${
                          isOpen ? 'text-[var(--v2-accent)]' : 'text-[var(--v2-ink)]'
                        }`}
                      >
                        {item.q}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                          isOpen ? 'rotate-180 text-[var(--v2-accent)]' : 'text-[var(--v2-ink-muted)]'
                        }`}
                      />
                    </button>

                    <div
                      id={panelId}
                      data-open={isOpen ? 'true' : 'false'}
                      inert={!isOpen}
                      className="meridian-accordion-body"
                    >
                      <div className="meridian-accordion-inner">
                        <div className="px-6 pb-5 text-xs sm:text-sm text-[var(--v2-ink-muted)] leading-relaxed flex flex-col gap-3">
                          <p>{item.a}</p>
                          {idx === 4 && isTestnet && onOpenFaucet && (
                            <div>
                              <button
                                type="button"
                                onClick={onOpenFaucet}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold text-[var(--v2-testnet)] bg-[var(--v2-testnet-soft)] hover:bg-[var(--v2-testnet-soft)]/80 border border-transparent transition-[transform,background-color] duration-150 active:scale-[0.97] cursor-pointer v2-focus-ring"
                              >
                                <Droplets className="w-3.5 h-3.5" />
                                <span>Open testnet faucet</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
