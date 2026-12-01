import { CalendarCheck, ChevronRight, X } from 'lucide-react'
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
  return (
    <div className="wwb-banner" role="button" tabIndex={0} data-no-press-glow onClick={onOpen}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') onOpen() }}>
      <span className="wwb-icon" aria-hidden="true"><CalendarCheck size={18} strokeWidth={2.2} /></span>
      <span className="wwb-copy">
        <span className="wwb-text">Review Weekly Wrap</span>
        <span className="wwb-sub">{teaser(review)}</span>
      </span>
      <ChevronRight size={18} className="wwb-chevron" aria-hidden="true" />
      <button className="wwb-close" aria-label="Dismiss" onClick={e => { e.stopPropagation(); onDismiss() }}>
        <X size={12} strokeWidth={2.5} />
      </button>
    </div>
  )
}
