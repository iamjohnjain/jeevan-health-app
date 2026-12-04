import { useEffect, useRef } from 'react'
import { CalendarCheck, ChevronRight } from 'lucide-react'
import type { WeeklyReview } from '../db/index'
import './WeeklyWrapBanner.css'

const md = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/** One-line teaser from the week's numbers — gives a reason to tap. */
function teaser(r?: WeeklyReview): string {
  if (!r) return 'Your week, summarised'
  const bits: string[] = []
  bits.push(`${r.stats.workoutCount} workout${r.stats.workoutCount === 1 ? '' : 's'}`)
  const w = r.stats.weightChangeLbs
  if (w != null && Math.abs(w) >= 0.1) bits.push(`${w > 0 ? '+' : '−'}${Math.abs(w).toFixed(1)} lb`)
  else if (r.stats.avgProteinG != null) bits.push(`${Math.round(r.stats.avgProteinG)}g protein`)
  const a = md(r.weekStart), b = md(r.weekEnd)
  const range = a.split(' ')[0] === b.split(' ')[0] ? `${a}–${b.split(' ')[1]}` : `${a} – ${b}`
  return `${range} · ${bits.join(' · ')}`
}

export default function WeeklyWrapBanner({ review, onOpen, onDismiss }: {
  review?: WeeklyReview
  onOpen: () => void
  onDismiss: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  // The drag writes straight to the element (no React re-render per frame),
  // so the banner tracks the finger 1:1.
  const drag = useRef({ y0: 0, dy: 0, t: 0, v: 0, active: false, moved: false })
  const closed = useRef(false)

  const set = (dy: number, animate: boolean) => {
    const el = ref.current; if (!el) return
    el.style.transition = animate ? 'translate 0.22s cubic-bezier(.2,.8,.2,1), opacity 0.22s ease' : 'none'
    el.style.translate = `0 ${dy}px`
    el.style.opacity = String(Math.max(0, 1 - dy / 160))
  }
  const dismiss = () => {
    if (closed.current) return
    closed.current = true
    const el = ref.current
    if (el) { el.style.pointerEvents = 'none'; set((el.offsetHeight || 80) + 120, true) }
    setTimeout(onDismiss, 220)
  }

  // Any tap elsewhere (a tab, a button, another pop-up) closes it.
  // Click, not pointerdown, so scrolling the page doesn't.
  useEffect(() => {
    const onClick = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) dismiss() }
    const t = setTimeout(() => document.addEventListener('click', onClick, true), 0)
    return () => { clearTimeout(t); document.removeEventListener('click', onClick, true) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div ref={ref} className="wwb-banner" role="button" tabIndex={0} data-no-press-glow data-press-plain
      aria-description="Swipe down to dismiss"
      onClick={() => { if (!drag.current.moved) onOpen() }}
      onTouchStart={e => { drag.current = { y0: e.touches[0].clientY, dy: 0, t: e.timeStamp, v: 0, active: true, moved: false } }}
      onTouchMove={e => {
        const d = drag.current; if (!d.active) return
        const raw = e.touches[0].clientY - d.y0
        // Down follows the finger; up resists.
        const dy = raw >= 0 ? raw : raw / 4
        const dt = Math.max(1, e.timeStamp - d.t)
        d.v = (dy - d.dy) / dt; d.dy = dy; d.t = e.timeStamp
        if (Math.abs(raw) > 4) d.moved = true
        set(dy, false)
      }}
      onTouchEnd={() => {
        const d = drag.current; d.active = false
        if (d.dy > 50 || d.v > 0.5) dismiss()
        else set(0, true)
        setTimeout(() => { d.moved = false }, 0)
      }}
      onTouchCancel={() => { drag.current.active = false; set(0, true) }}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') onOpen(); if (e.key === 'Escape') dismiss() }}>
      <span className="wwb-icon" aria-hidden="true"><CalendarCheck size={18} strokeWidth={2.2} /></span>
      <span className="wwb-copy">
        <span className="wwb-text">Review Weekly Wrap</span>
        <span className="wwb-sub">{teaser(review)}</span>
      </span>
      <ChevronRight size={18} className="wwb-chevron" aria-hidden="true" />
    </div>
  )
}
