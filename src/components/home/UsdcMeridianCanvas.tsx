import { useEffect, useRef } from 'react'

interface UsdcMeridianCanvasProps {
  isMainnet: boolean
}

const MERIDIAN_NODES = [
  { cx: 600, cy: 118, r: 4.5 },
  { cx: 834, cy: 178, r: 3.5 },
  { cx: 1004, cy: 342, r: 4.5 },
  { cx: 1076, cy: 564, r: 3.5 },
  { cx: 1018, cy: 808, r: 4.5 },
  { cx: 846, cy: 992, r: 3.5 },
  { cx: 618, cy: 1082, r: 4.5 },
  { cx: 368, cy: 1016, r: 3.5 },
  { cx: 196, cy: 846, r: 4.5 },
  { cx: 124, cy: 612, r: 3.5 },
  { cx: 186, cy: 368, r: 4.5 },
  { cx: 356, cy: 196, r: 3.5 },
  { cx: 486, cy: 294, r: 4 },
] as const

const CONVERGING_ARCS = [
  'M 600 118 Q 622 248 600 356',
  'M 1004 342 Q 912 406 812 478',
  'M 1018 808 Q 914 756 812 722',
  'M 618 1082 Q 592 948 600 844',
  'M 196 846 Q 296 778 388 722',
  'M 186 368 Q 292 426 388 478',
] as const

// Official Circle USDC emblem paths in 96x96 coordinate space
export const USDC_EMBLEM_PATHS = [
  'M56.4609 13.7778V19.8291C68.5341 23.4716 77.3759 34.6928 77.3759 47.9997C77.3759 61.3066 68.5341 72.5278 56.4609 76.1703V82.2216C71.8534 78.4616 83.2509 64.5672 83.2509 47.9997C83.2509 31.4322 71.8534 17.5378 56.4609 13.7778Z',
  'M18.625 47.9997C18.625 34.6928 27.4669 23.4716 39.54 19.8291V13.7778C24.1475 17.5378 12.75 31.4322 12.75 47.9997C12.75 64.5672 24.1475 78.4616 39.54 82.2216V76.1703C27.4669 72.5572 18.625 61.3066 18.625 47.9997Z',
  'M60.6319 54.5506C60.6319 42.5362 41.8025 47.4713 41.8025 40.8325C41.8025 38.4531 43.7119 36.9256 47.3544 36.9256C51.7019 36.9256 53.2 39.0406 53.67 41.89H59.6625C59.1279 36.5426 56.0588 33.1662 50.9382 32.1604V27.4375H45.0632V31.9918C39.4534 32.7062 35.9275 35.973 35.9275 40.8325C35.9275 52.9056 54.7863 48.3819 54.7863 54.9031C54.7863 57.3706 52.4069 59.0156 48.3825 59.0156C43.1244 59.0156 41.3913 56.695 40.745 53.4931H34.8994C35.2781 59.3502 38.8897 63.0159 45.0632 63.9307V68.5625H50.9382V63.9923C56.9633 63.2139 60.6319 59.7089 60.6319 54.5506Z',
] as const

// 48-facet true 3D cylindrical rim with machined reeding and studio metallic shading
const RIM_FACET_COUNT = 48
const RIM_FACETS = Array.from({ length: RIM_FACET_COUNT }, (_, i) => {
  const angle = (i / RIM_FACET_COUNT) * 360
  const keyLight = 0.5 + 0.5 * Math.cos(((angle + 130) * Math.PI) / 180)
  const bounceLight = 0.5 + 0.5 * Math.cos(((angle - 50) * Math.PI) / 180)
  const brightness = Math.min(1, keyLight * 0.82 + bounceLight * 0.24)
  const r = Math.round(6 + brightness * 96)
  const g = Math.round(42 + brightness * 140)
  const b = Math.round(108 + brightness * 144)
  const edgeR = Math.min(255, r + 52)
  const edgeG = Math.min(255, g + 56)
  const edgeB = Math.min(255, b + 40)
  const base = `rgb(${r}, ${g}, ${b})`
  const edge = `rgb(${edgeR}, ${edgeG}, ${edgeB})`
  return {
    angle,
    transform: `rotateZ(${angle.toFixed(2)}deg) translateX(145.5px) rotateY(90deg)`,
    background: `repeating-linear-gradient(0deg, rgba(255,255,255,0.22) 0px, rgba(255,255,255,0.22) 1.4px, rgba(4,20,54,0.34) 1.4px, rgba(4,20,54,0.34) 3.4px), linear-gradient(90deg, ${edge} 0%, ${base} 18%, ${base} 82%, ${edge} 100%)`,
  }
})

// True 3D spin choreography: each transition sweeps naturally in the direction of travel
const CHAPTER_KEYFRAMES = [
  // Chapter 0: Hero — right-docked, angled toward hero copy showing thick milled right rim
  { x: 81.5, y: -34, scale: 1.0, opacity: 0.98, rotY: -24, rotX: 10, rotZ: -4 },
  // Chapter 1: Liquidity Hub — glides LEFT with full 336deg 3D turn, lands dead-center in visible area below fixed header
  { x: 50, y: 32, scale: 0.88, opacity: 0.99, rotY: -360, rotX: 4, rotZ: 0 },
  // Chapter 2: Modules Hub — glides LEFT with full 336deg 3D turn, lands at +24deg (-696) facing modules
  { x: 24, y: 44, scale: 0.88, opacity: 0.99, rotY: -696, rotX: 10, rotZ: 4 },
  // Chapter 3: Why Arcis Compare — full S-curve mirror of Modules, right-docked facing left toward comparison card
  { x: 79, y: 28, scale: 0.88, opacity: 0.99, rotY: -384, rotX: 10, rotZ: -4 },
  // Chapter 4: FAQ Finale — glides LEFT completing the full S-curve, facing right toward active FAQ card (+24deg)
  { x: 24, y: 44, scale: 0.88, opacity: 0.99, rotY: -696, rotX: 10, rotZ: 4 },
] as const

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function smoothstep(t: number): number {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}

export function computeFooterPinOffset(lastChapterTop: number, zoomScale = 1): number {
  if (lastChapterTop >= 0) return 0
  const safeZoom = zoomScale > 0.1 ? zoomScale : 1
  return lastChapterTop / safeZoom
}

export function sampleChapterPose(chapterPos: number) {
  const last = CHAPTER_KEYFRAMES.length - 1
  const clamped = Math.min(last, Math.max(0, chapterPos))
  const i = Math.min(last - 1, Math.floor(clamped))
  const t = smoothstep(clamped - i)
  const from = CHAPTER_KEYFRAMES[i]
  const to = CHAPTER_KEYFRAMES[i + 1]
  return {
    x: lerp(from.x, to.x, t),
    y: lerp(from.y, to.y, t),
    scale: lerp(from.scale, to.scale, t),
    opacity: lerp(from.opacity, to.opacity, t),
    rotY: lerp(from.rotY, to.rotY, t),
    rotX: lerp(from.rotX, to.rotX, t),
    rotZ: lerp(from.rotZ, to.rotZ, t),
  }
}

export function resolveCanvasPose(chapterPos: number, reducedMotion: boolean) {
  if (!reducedMotion) return sampleChapterPose(chapterPos)
  const base = CHAPTER_KEYFRAMES[0]
  return { ...base, opacity: 0.38 }
}

export default function UsdcMeridianCanvas({ isMainnet }: UsdcMeridianCanvasProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const progressRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = rootRef.current
    if (!el || typeof window === 'undefined') return

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    let reducedMotion = motionQuery.matches
    let current = 0
    let target = 0
    let currentChapter = 0
    let targetChapter = 0
    let footerPinOffset = 0
    let rafId: number | null = null

    const computeScrollProgress = () => {
      const doc = document.documentElement
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight)
      return Math.min(1, Math.max(0, window.scrollY / maxScroll))
    }

    const computeChapterState = (fallbackP: number) => {
      const chapterEls = Array.from(document.querySelectorAll<HTMLElement>('[data-chapter]'))
      if (chapterEls.length < 2) {
        return { chPos: fallbackP * (CHAPTER_KEYFRAMES.length - 1), pinOffset: 0 }
      }
      const rects = chapterEls.map((node) => node.getBoundingClientRect())
      const tops = rects.map((r) => r.top)
      const lastIdx = tops.length - 1
      const lastEl = chapterEls[lastIdx]
      const lastRect = rects[lastIdx]
      const zoomScale = lastEl.offsetHeight > 0 ? lastRect.height / lastEl.offsetHeight : 1
      const pinOffset = computeFooterPinOffset(lastRect.top, zoomScale)

      // Chapter 0 sits below the 64px fixed header spacer at scrollY=0; Chapters 1..4 snap to top=0
      if (window.scrollY <= 2 || tops[0] >= 56) return { chPos: 0, pinOffset: 0 }
      if (tops[lastIdx] <= 2) return { chPos: lastIdx, pinOffset }
      if (tops[1] > 2) {
        const span = Math.max(1, tops[1] - tops[0])
        return { chPos: Math.min(1, Math.max(0, (64 - tops[0]) / span)), pinOffset: 0 }
      }
      for (let i = 1; i < lastIdx; i++) {
        if (tops[i] <= 2 && tops[i + 1] > 2) {
          const span = Math.max(1, tops[i + 1] - tops[i])
          return { chPos: i + (2 - tops[i]) / span, pinOffset: 0 }
        }
      }
      return { chPos: fallbackP * lastIdx, pinOffset }
    }

    const applyProgress = (p: number, chPos: number, pinOffset: number) => {
      const value = p.toFixed(4)
      const effectiveP = reducedMotion ? 0 : p
      const mid = reducedMotion ? '0' : Math.sin(p * Math.PI).toFixed(4)
      const deep = reducedMotion ? '0' : Math.min(1, Math.max(0, (p - 0.42) / 0.58)).toFixed(4)
      const pose = resolveCanvasPose(chPos, reducedMotion)
      const radY = (pose.rotY * Math.PI) / 180
      const facing = Math.abs(Math.cos(radY))
      const shadowScaleX = (0.3 + 0.7 * facing).toFixed(3)
      const shadowShiftX = (-Math.sin(radY) * 18).toFixed(1)
      const effectivePinOffset = reducedMotion ? 0 : pinOffset

      el.style.setProperty('--meridian-p', effectiveP.toFixed(4))
      el.style.setProperty('--meridian-mid', mid)
      el.style.setProperty('--meridian-deep', deep)
      el.style.setProperty('--usdc-x', `${pose.x.toFixed(2)}%`)
      el.style.setProperty('--usdc-y', `${(pose.y + effectivePinOffset).toFixed(1)}px`)
      el.style.setProperty('--usdc-scale', pose.scale.toFixed(4))
      el.style.setProperty('--usdc-opacity', pose.opacity.toFixed(4))
      el.style.setProperty('--usdc-rot-y', `${pose.rotY.toFixed(2)}deg`)
      el.style.setProperty('--usdc-rot-x', `${pose.rotX.toFixed(2)}deg`)
      el.style.setProperty('--usdc-rot-z', `${pose.rotZ.toFixed(2)}deg`)
      el.style.setProperty('--usdc-shadow-sx', shadowScaleX)
      el.style.setProperty('--usdc-shadow-x', `${shadowShiftX}px`)
      if (progressRef.current) {
        progressRef.current.style.setProperty('--meridian-p', value)
      }
    }

    const step = () => {
      rafId = null
      if (document.hidden) return
      const deltaP = target - current
      const deltaC = targetChapter - currentChapter
      if ((Math.abs(deltaP) < 0.0005 && Math.abs(deltaC) < 0.0008) || reducedMotion) {
        current = target
        currentChapter = targetChapter
        applyProgress(current, currentChapter, footerPinOffset)
        return
      }
      current += deltaP * 0.14
      currentChapter += deltaC * 0.14
      applyProgress(current, currentChapter, footerPinOffset)
      rafId = window.requestAnimationFrame(step)
    }

    const schedule = () => {
      target = computeScrollProgress()
      const state = computeChapterState(target)
      targetChapter = state.chPos
      const prevPinOffset = footerPinOffset
      footerPinOffset = state.pinOffset
      if (reducedMotion) {
        current = target
        currentChapter = targetChapter
        applyProgress(current, currentChapter, footerPinOffset)
        return
      }
      // Lock the coin 1:1 with Chapter 5 as the user scrolls past it into the Footer
      if (footerPinOffset !== prevPinOffset) {
        applyProgress(current, currentChapter, footerPinOffset)
      }
      if (rafId === null && !document.hidden) {
        rafId = window.requestAnimationFrame(step)
      }
    }

    const handleMotionChange = (e: MediaQueryListEvent) => {
      reducedMotion = e.matches
      if (reducedMotion && rafId !== null) {
        window.cancelAnimationFrame(rafId)
        rafId = null
      }
      schedule()
    }

    const handleVisibility = () => {
      if (document.hidden && rafId !== null) {
        window.cancelAnimationFrame(rafId)
        rafId = null
      } else if (!document.hidden) {
        schedule()
      }
    }

    target = computeScrollProgress()
    const initial = computeChapterState(target)
    targetChapter = initial.chPos
    footerPinOffset = initial.pinOffset
    current = target
    currentChapter = targetChapter
    applyProgress(current, currentChapter, footerPinOffset)

    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule, { passive: true })
    document.addEventListener('visibilitychange', handleVisibility)
    motionQuery.addEventListener('change', handleMotionChange)

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      document.removeEventListener('visibilitychange', handleVisibility)
      motionQuery.removeEventListener('change', handleMotionChange)
    }
  }, [])

  return (
    <>
      <div
        ref={rootRef}
        aria-hidden="true"
        className="meridian-stage fixed inset-0 pointer-events-none select-none overflow-hidden z-0"
        data-mode={isMainnet ? 'mainnet' : 'testnet'}
      >
        {/* Base porcelain-to-glacial atmospheric sky gradient */}
        <div className="meridian-base-field absolute inset-0" />

        {/* Scroll-phased mid-page sapphire-glacier atmosphere */}
        <div className="meridian-tint-mid absolute inset-0" />

        {/* Scroll-phased deep horizon cobalt mist */}
        <div className="meridian-tint-deep absolute inset-0" />

        {/* Scroll-shifting USDC Cobalt atmospheric light wash */}
        <div className="meridian-wash-primary absolute" />

        {/* Counter-drifting secondary wash (mint-sky on Mainnet, soft amber-sky on Testnet) */}
        <div className="meridian-wash-secondary absolute" />

        {/* Diagonal luminous aurora ribbon sweeping smoothly with scroll */}
        <div className="meridian-wash-ribbon absolute" />

        {/* Monumental Architectural USDC Meridian — locked to the main content grid */}
        <div className="mx-auto w-full max-w-[1380px] h-full px-4 sm:px-6 md:px-8">
          <div className="relative w-full h-full">
            <div className="meridian-emblem-track absolute inset-0 pointer-events-none">
              <div className="meridian-emblem-wrap absolute">
              {/* Layer 1: Original Concentric Architectural Meridian Rings, Converging Arcs & Cast Shadow */}
              <svg
                viewBox="0 0 1200 1200"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                className="meridian-svg absolute inset-0 z-[1]"
              >
                <defs>
                  <linearGradient id="meridianArcStroke" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#2775CA" stopOpacity="0.42" />
                    <stop offset="50%" stopColor="#0EA5E9" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="#0B53BF" stopOpacity="0.34" />
                  </linearGradient>
                  <radialGradient id="meridianCoinShadow" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="#052459" stopOpacity="0.32" />
                    <stop offset="58%" stopColor="#0B53BF" stopOpacity="0.11" />
                    <stop offset="100%" stopColor="#0B53BF" stopOpacity="0" />
                  </radialGradient>
                </defs>

                {/* Outer Meridian Ring — scroll rotation + slow living orbital drift */}
                <g className="meridian-ring-outer">
                  <g className="meridian-ambient-cw">
                    <circle
                      cx="600"
                      cy="600"
                      r="492"
                      stroke="url(#meridianArcStroke)"
                      strokeWidth="1.4"
                      strokeDasharray="6 12"
                    />
                    <circle
                      cx="600"
                      cy="600"
                      r="440"
                      stroke="#2775CA"
                      strokeOpacity="0.18"
                      strokeWidth="1"
                    />
                    {/* Cardinal architectural compass ticks */}
                    <path
                      d="M 600 94 V 126 M 600 1074 V 1106 M 94 600 H 126 M 1074 600 H 1106"
                      stroke="#0B53BF"
                      strokeOpacity="0.38"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                    {/* 13 chain liquidity nodes with living signal halos on cardinal points */}
                    {MERIDIAN_NODES.map((node, i) => (
                      <g key={i}>
                        <circle
                          cx={node.cx}
                          cy={node.cy}
                          r={node.r + 6}
                          fill="#2775CA"
                          fillOpacity="0.12"
                          className={i % 3 === 0 ? 'meridian-node-pulse' : undefined}
                          style={
                            i % 3 === 0
                              ? {
                                  transformOrigin: `${node.cx}px ${node.cy}px`,
                                  animationDelay: `${(i / 3) * 1.1}s`,
                                }
                              : undefined
                          }
                        />
                        <circle
                          cx={node.cx}
                          cy={node.cy}
                          r={node.r}
                          fill={i % 3 === 0 ? '#0B53BF' : '#2775CA'}
                          fillOpacity="0.68"
                        />
                      </g>
                    ))}
                  </g>
                </g>

                {/* Middle Meridian Ring — counter-rotates with scroll + gentle ambient motion */}
                <g className="meridian-ring-mid">
                  <g className="meridian-ambient-ccw">
                    <circle
                      cx="600"
                      cy="600"
                      r="348"
                      stroke="#2775CA"
                      strokeOpacity="0.26"
                      strokeWidth="1.35"
                    />
                    <path
                      d="M 600 252 A 348 348 0 0 1 948 600"
                      stroke="#0B53BF"
                      strokeOpacity="0.52"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                    <path
                      d="M 600 948 A 348 348 0 0 1 252 600"
                      stroke="#0EA5E9"
                      strokeOpacity="0.44"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                    {/* Cross-chain converging liquidity arcs */}
                    {CONVERGING_ARCS.map((d, i) => (
                      <path
                        key={i}
                        d={d}
                        stroke="#2775CA"
                        strokeOpacity="0.32"
                        strokeWidth="1.35"
                        strokeDasharray="6 10"
                        className="meridian-flow-line"
                        style={{ animationDelay: `${i * -1.1}s` }}
                      />
                    ))}
                  </g>
                </g>

                {/* Dynamic soft cast shadow compressing naturally as the coin turns edge-on */}
                <g className="meridian-coin-shadow-wrap">
                  <ellipse
                    cx="600"
                    cy="856"
                    rx="184"
                    ry="34"
                    fill="url(#meridianCoinShadow)"
                    className="meridian-coin-shadow-pulse"
                  />
                </g>
              </svg>

              {/* Layer 2: True GPU 3D Volumetric Minted USDC Coin (transform-style: preserve-3d) */}
              <div className="usdc-3d-scene absolute inset-0 flex items-center justify-center z-[2]">
                <div className="usdc-3d-buoyancy">
                  <div className="usdc-3d-nudge">
                    <div className="usdc-coin-body meridian-usdc-core">
                    {/* 48-facet solid extruded cylindrical milled metallic coin edge (28px Z-thickness) */}
                    {RIM_FACETS.map((facet, i) => (
                      <div
                        key={i}
                        className="usdc-coin-rim-facet"
                        style={{
                          transform: facet.transform,
                          background: facet.background,
                        }}
                      />
                    ))}

                    {/* Front & back metallic core seal discs prevent subpixel seams at grazing angles */}
                    <div className="usdc-coin-seal usdc-coin-seal-front" />
                    <div className="usdc-coin-seal usdc-coin-seal-back" />

                    {/* Front Minted Sapphire Coin Face (z = +14px) */}
                    <div className="usdc-coin-face usdc-coin-front">
                      <svg
                        viewBox="0 0 294 294"
                        fill="none"
                        xmlns="http://www.w3.org/2000/svg"
                        className="w-full h-full"
                      >
                        <defs>
                          <linearGradient id="meridianUsdcBevel" x1="12%" y1="8%" x2="88%" y2="92%">
                            <stop offset="0%" stopColor="#E6F2FF" stopOpacity="0.98" />
                            <stop offset="28%" stopColor="#60A5FA" stopOpacity="0.88" />
                            <stop offset="68%" stopColor="#0B53BF" stopOpacity="0.95" />
                            <stop offset="100%" stopColor="#052A6B" stopOpacity="0.98" />
                          </linearGradient>
                          <radialGradient id="meridianUsdcFace" cx="31%" cy="24%" r="76%">
                            <stop offset="0%" stopColor="#60A8F8" />
                            <stop offset="32%" stopColor="#2775CA" />
                            <stop offset="72%" stopColor="#0B53BF" />
                            <stop offset="100%" stopColor="#06317B" />
                          </radialGradient>
                          <radialGradient id="meridianUsdcBasin" cx="65%" cy="72%" r="72%">
                            <stop offset="0%" stopColor="#3B89E0" stopOpacity="0.32" />
                            <stop offset="65%" stopColor="#0A47A6" stopOpacity="0.16" />
                            <stop offset="100%" stopColor="#041F4D" stopOpacity="0.4" />
                          </radialGradient>
                          <linearGradient id="meridianSheenBand" x1="0%" y1="0%" x2="100%" y2="0%">
                            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
                            <stop offset="24%" stopColor="#E0F2FE" stopOpacity="0.16" />
                            <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.64" />
                            <stop offset="76%" stopColor="#BAE6FD" stopOpacity="0.16" />
                            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                          </linearGradient>
                          <linearGradient id="meridianSheenThin" x1="0%" y1="0%" x2="100%" y2="0%">
                            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
                            <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.48" />
                            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                          </linearGradient>
                          <clipPath id="meridianUsdcCoinClip">
                            <circle cx="147" cy="147" r="137.5" />
                          </clipPath>
                        </defs>

                        {/* Machined outer chamfer bezel */}
                        <circle cx="147" cy="147" r="147" fill="url(#meridianUsdcBevel)" />
                        <circle
                          cx="147"
                          cy="147"
                          r="142.2"
                          stroke="#FFFFFF"
                          strokeOpacity="0.32"
                          strokeWidth="1.2"
                          strokeDasharray="1.5 5.4"
                        />

                        {/* Domed sapphire face & recessed basin */}
                        <circle cx="147" cy="147" r="137.5" fill="url(#meridianUsdcFace)" />
                        <circle
                          cx="147"
                          cy="147"
                          r="122"
                          fill="url(#meridianUsdcBasin)"
                          stroke="#FFFFFF"
                          strokeOpacity="0.26"
                          strokeWidth="1.1"
                        />
                        <path
                          d="M 52 62 A 127 127 0 0 1 242 62"
                          stroke="#FFFFFF"
                          strokeOpacity="0.42"
                          strokeWidth="2.1"
                          strokeLinecap="round"
                        />

                        {/* Cast shadow directly on the sapphire face under the raised 3D relief */}
                        <g transform="translate(23.8 24.4) scale(2.6)" opacity="0.34">
                          {USDC_EMBLEM_PATHS.map((d, idx) => (
                            <path key={`f-sh-${idx}`} d={d} fill="#041940" />
                          ))}
                        </g>

                        {/* Periodic specular light-sweep reflections clipped to the coin face */}
                        <g clipPath="url(#meridianUsdcCoinClip)">
                          <g className="meridian-usdc-sheen">
                            <rect
                              x="-20"
                              y="-40"
                              width="84"
                              height="400"
                              transform="rotate(24 22 160)"
                              fill="url(#meridianSheenBand)"
                            />
                          </g>
                          <g className="meridian-usdc-sheen-thin">
                            <rect
                              x="16"
                              y="-40"
                              width="20"
                              height="400"
                              transform="rotate(24 26 160)"
                              fill="url(#meridianSheenThin)"
                            />
                          </g>
                        </g>

                        {/* Chamfer starlight glint timed with the sheen sweep */}
                        <g className="meridian-rim-glint" style={{ transformOrigin: '52px 48px' }}>
                          <path
                            d="M 52 38 L 54 46 L 62 48 L 54 50 L 52 58 L 50 50 L 42 48 L 50 46 Z"
                            fill="#FFFFFF"
                          />
                        </g>
                      </svg>
                    </div>

                    {/* Front Raised 3D Pearlescent Relief Layer (floats 4px above coin face in Z) */}
                    <div className="usdc-coin-relief usdc-coin-relief-front">
                      <svg
                        viewBox="0 0 294 294"
                        fill="none"
                        xmlns="http://www.w3.org/2000/svg"
                        className="w-full h-full"
                      >
                        <defs>
                          <linearGradient id="meridianUsdcReliefFront" x1="20%" y1="10%" x2="80%" y2="90%">
                            <stop offset="0%" stopColor="#FFFFFF" />
                            <stop offset="70%" stopColor="#F0F7FF" />
                            <stop offset="100%" stopColor="#CFE4FC" />
                          </linearGradient>
                        </defs>
                        <g transform="translate(22.2 22.2) scale(2.6)">
                          {USDC_EMBLEM_PATHS.map((d, idx) => (
                            <path key={`f-rel-${idx}`} d={d} fill="url(#meridianUsdcReliefFront)" />
                          ))}
                        </g>
                      </svg>
                    </div>

                    {/* Back Minted Sapphire-Platinum Coin Face (rotateY(180deg), z = +14px) */}
                    <div className="usdc-coin-face usdc-coin-back">
                      <svg
                        viewBox="0 0 294 294"
                        fill="none"
                        xmlns="http://www.w3.org/2000/svg"
                        className="w-full h-full"
                      >
                        <defs>
                          <linearGradient id="meridianUsdcBevelBack" x1="88%" y1="8%" x2="12%" y2="92%">
                            <stop offset="0%" stopColor="#DCEEFF" stopOpacity="0.98" />
                            <stop offset="32%" stopColor="#4F96EE" stopOpacity="0.9" />
                            <stop offset="72%" stopColor="#0945A3" stopOpacity="0.96" />
                            <stop offset="100%" stopColor="#042258" stopOpacity="0.98" />
                          </linearGradient>
                          <radialGradient id="meridianUsdcFaceBack" cx="68%" cy="26%" r="76%">
                            <stop offset="0%" stopColor="#4B95ED" />
                            <stop offset="38%" stopColor="#1C63BE" />
                            <stop offset="78%" stopColor="#08409B" />
                            <stop offset="100%" stopColor="#052766" />
                          </radialGradient>
                        </defs>

                        <circle cx="147" cy="147" r="147" fill="url(#meridianUsdcBevelBack)" />
                        <circle
                          cx="147"
                          cy="147"
                          r="142.2"
                          stroke="#FFFFFF"
                          strokeOpacity="0.28"
                          strokeWidth="1.2"
                          strokeDasharray="1.5 5.4"
                        />
                        <circle cx="147" cy="147" r="137.5" fill="url(#meridianUsdcFaceBack)" />
                        <circle
                          cx="147"
                          cy="147"
                          r="122"
                          stroke="#FFFFFF"
                          strokeOpacity="0.26"
                          strokeWidth="1.2"
                        />
                        <circle
                          cx="147"
                          cy="147"
                          r="112"
                          stroke="#93C5FD"
                          strokeOpacity="0.24"
                          strokeWidth="1"
                          strokeDasharray="3 7"
                        />
                        <g transform="translate(23.8 24.4) scale(2.6)" opacity="0.34">
                          {USDC_EMBLEM_PATHS.map((d, idx) => (
                            <path key={`b-sh-${idx}`} d={d} fill="#031436" />
                          ))}
                        </g>
                      </svg>
                    </div>

                    {/* Back Raised 3D Pearlescent Relief Layer (rotateY(180deg), z = +18px) */}
                    <div className="usdc-coin-relief usdc-coin-relief-back">
                      <svg
                        viewBox="0 0 294 294"
                        fill="none"
                        xmlns="http://www.w3.org/2000/svg"
                        className="w-full h-full"
                      >
                        <defs>
                          <linearGradient id="meridianUsdcReliefBack" x1="20%" y1="10%" x2="80%" y2="90%">
                            <stop offset="0%" stopColor="#F5FAFF" />
                            <stop offset="70%" stopColor="#DBEAFE" />
                            <stop offset="100%" stopColor="#93C5FD" />
                          </linearGradient>
                        </defs>
                        <g transform="translate(22.2 22.2) scale(2.6)">
                          {USDC_EMBLEM_PATHS.map((d, idx) => (
                            <path key={`b-rel-${idx}`} d={d} fill="url(#meridianUsdcReliefBack)" />
                          ))}
                        </g>
                      </svg>
                    </div>
                    </div>
                  </div>
                </div>
              </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Ultra-thin USDC scroll-depth rail pinned cleanly at the top edge */}
      <div
        ref={progressRef}
        aria-hidden="true"
        className="meridian-progress-rail fixed top-0 left-0 right-0 h-[2px] pointer-events-none z-[60]"
      >
        <div className="meridian-progress-fill h-full w-full origin-left" />
      </div>
    </>
  )
}
