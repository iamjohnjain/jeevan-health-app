import { useEffect, useRef, useState } from 'react'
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
  const start = useRef<number | null>(null)
  const [dy, setDy] = useState(0)
  const [leaving, setLeaving] = useState(false)
  const dismiss = () => { setLeaving(true); setTimeout(onDismiss, 180) }

  // Any tap elsewhere (a tab, a button, another pop-up) closes it.
  // Click, not pointerdown, so scrolling the page doesn't.
  useEffect(() => {
    const onClick = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) dismiss() }
    const t = setTimeout(() => document.addEventListener('click', onClick, true), 0)
    return () => { clearTimeout(t); document.removeEventListener('click', onClick, true) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div ref={ref} className={`wwb-banner ${leaving ? 'wwb-banner--leaving' : ''}`} role="button" tabIndex={0}
      aria-description="Swipe down to dismiss"
      style={dy ? { translate: `0 ${dy}px`, opacity: Math.max(0.3, 1 - dy / 140), transition: 'none' } : undefined}
      onClick={() => { if (!dy) onOpen() }}
      onTouchStart={e => { start.current = e.touches[0].clientY }}
      onTouchMove={e => { if (start.current != null) setDy(Math.max(0, e.touches[0].clientY - start.current)) }}
      onTouchEnd={() => { start.current = null; if (dy > 50) dismiss(); else setTimeout(() => setDy(0), 0) }}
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
