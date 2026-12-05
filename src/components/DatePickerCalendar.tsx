import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronLeft, ChevronRight, Scale, X } from 'lucide-react'
import TrendChart from './TrendChart'
import { useScrollLock } from '../hooks/useScrollLock'
import { useSwipeToClose } from '../hooks/useSwipeToClose'
import { localDateStr } from '../data/config'
import { SCHEMES, type RingId, type SchemeId } from '../lib/ringConfig'
import './DatePickerCalendar.css'

export interface DayRing { id: RingId; pct: number; scheme: SchemeId }

/** Mini concentric Daily Goals rings around a day number: rings that moved
    fill in their colour; rings that didn't stay as a grey track. */
function MiniRings({ rings }: { rings: DayRing[] }) {
  const geo = rings.length >= 3 ? [19, 15.5, 12] : rings.length === 2 ? [19, 15.5] : [19]
  const C = (r: number) => 2 * Math.PI * r
  return (
    <svg className="dp-rings" viewBox="0 0 44 44" aria-hidden="true">
      <defs>
        {rings.map(r => (
          <linearGradient key={r.id} id={`dp-ring-${r.id}`} x1="0" y1="0" x2="0" y2="1">
            {SCHEMES[r.scheme].stops.map((c, i) => <stop key={i} offset={i / 2} stopColor={c} />)}
          </linearGradient>
        ))}
      </defs>
      {rings.map((r, i) => {
        const rad = geo[i]
        if (rad == null) return null
        return (
          <g key={r.id} transform="rotate(-90 22 22)">
            <circle cx="22" cy="22" r={rad} fill="none" className="dp-ring-track" strokeWidth="2.6" />
            {r.pct > 0 && (
              <circle cx="22" cy="22" r={rad} fill="none" stroke={`url(#dp-ring-${r.id})`} strokeWidth="2.6"
                strokeLinecap="round" strokeDasharray={`${Math.max(r.pct, 0.04) * C(rad)} ${C(rad)}`} />
            )}
          </g>
        )
      })}
    </svg>
  )
}

const WEEKDAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const MONTH_FMT = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })

function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * Full month-grid date picker — jump straight to any day instead of
 * stepping through one at a time. Days with logged or synced data get a
 * dot so a glance at the month shows coverage, not just the one day
 * being viewed.
 */
export default function DatePickerCalendar({ value, markedDates, minDate, maxDate, onChange, onClose, dotBackground, dayRings, weights, weightUnit = 'lbs', goalWeight }: {
  value: string
  markedDates: Set<string>
  /** Disables any date before this — used for future-only pickers (a
      weight-loss target date can't be in the past) where `maxDate` is
      instead set far out to just mean "no real upper bound." */
  minDate?: string
  maxDate: string
  onChange: (date: string) => void
  onClose: () => void
  /** Per-date dot color/gradient override (e.g. different colors for
      different data types on a given day) — any valid CSS `background`
      value, so a plain color or a split gradient both work. Falls back to
      the default green dot (via CSS) when omitted or returning undefined
      for a given date. */
  dotBackground?: (date: string) => string | undefined
  /** When given, days with data show the Daily Goals rings instead of a dot. */
  dayRings?: (date: string) => DayRing[] | undefined
  /** Weigh-ins by date, already in the display unit. When given, a
      Dates / Weight switch shows each day's weight and a month chart. */
  weights?: Map<string, number>
  weightUnit?: string
  goalWeight?: number
}) {
  const [mode, setMode] = useState<'dates' | 'weight'>('dates')
  const weightMode = mode === 'weight' && !!weights
  const [pressing, setPressing] = useState<string | null>(null)
  const [viewMonth, setViewMonth] = useState(() => {
    const d = new Date(value + 'T12:00:00')
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })

  useScrollLock()
  const swipe = useSwipeToClose(onClose)

  const maxMonth = new Date(maxDate + 'T12:00:00')
  const atMaxMonth = viewMonth.getFullYear() === maxMonth.getFullYear() && viewMonth.getMonth() === maxMonth.getMonth()

  function changeMonth(delta: number) {
    setViewMonth(m => new Date(m.getFullYear(), m.getMonth() + delta, 1))
  }

  const realToday = localDateStr()
  const todayInRange = realToday >= (minDate ?? realToday) && realToday <= maxDate

  function pick(dateStr: string) {
    if (dateStr > maxDate || (minDate != null && dateStr < minDate)) return
    onChange(dateStr)
    onClose()
  }

  const firstOfMonth = viewMonth
  const daysInMonth = new Date(firstOfMonth.getFullYear(), firstOfMonth.getMonth() + 1, 0).getDate()
  const leadingBlanks = firstOfMonth.getDay()

  const cells: Array<{ dateStr: string; day: number } | null> = []
  for (let i = 0; i < leadingBlanks; i++) cells.push(null)
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({ dateStr: toDateStr(new Date(firstOfMonth.getFullYear(), firstOfMonth.getMonth(), day)), day })
  }

  // Weight view: this month's weigh-ins, each compared with the one before
  // it (green when moving toward the goal), plus a month summary + chart.
  const monthKey = toDateStr(firstOfMonth).slice(0, 7)
  const sortedWeights = useMemo(() => [...(weights ?? new Map()).entries()].sort((a, b) => a[0].localeCompare(b[0])), [weights])
  const monthPoints = sortedWeights.filter(([d]) => d.startsWith(monthKey)).map(([date, value]) => ({ date, value }))
  const prevOf = (date: string) => {
    let prev: number | undefined
    for (const [d, v] of sortedWeights) { if (d >= date) break; prev = v }
    return prev
  }
  const startWeight = sortedWeights[0]?.[1]
  const losing = goalWeight != null && startWeight != null ? goalWeight < startWeight : true
  const trendClass = (date: string, v: number) => {
    const p = prevOf(date)
    if (p == null || Math.abs(v - p) < 0.05) return ''
    const toward = losing ? v < p : v > p
    return toward ? 'dp-w--toward' : 'dp-w--away'
  }
  const monthChange = monthPoints.length >= 2 ? monthPoints[monthPoints.length - 1].value - monthPoints[0].value : null
  const lowest = monthPoints.length ? Math.min(...monthPoints.map(p => p.value)) : null

  return createPortal(
    <div className="dp-overlay" onClick={onClose}>
      <div className="dp-modal" onClick={e => e.stopPropagation()} style={swipe.style}>
        <div className="dp-header" {...swipe.handlers}>
          <div className="modal-grabber" />
          <h2>Select Date</h2>
          <button className="dp-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>

        <div className="dp-body">
          <div className="dp-month-nav">
            <button className="dp-month-btn" onClick={() => changeMonth(-1)} aria-label="Previous month">
              <ChevronLeft size={18} />
            </button>
            <span className="dp-month-label">{MONTH_FMT.format(viewMonth)}</span>
            <button className="dp-month-btn" onClick={() => changeMonth(1)} disabled={atMaxMonth} aria-label="Next month">
              <ChevronRight size={18} />
            </button>
          </div>

          {weights && (
            <div className="dp-mode" role="tablist" aria-label="Calendar view">
              <button type="button" role="tab" aria-selected={!weightMode}
                className={`dp-mode-btn ${!weightMode ? 'dp-mode-btn--on' : ''}`} onClick={() => setMode('dates')}>
                <CalendarDays size={15} aria-hidden="true" /> Dates
              </button>
              <button type="button" role="tab" aria-selected={weightMode}
                className={`dp-mode-btn ${weightMode ? 'dp-mode-btn--on' : ''}`} onClick={() => setMode('weight')}>
                <Scale size={15} aria-hidden="true" /> Weight
              </button>
            </div>
          )}

          <div className="dp-weekdays">
            {WEEKDAY_LABELS.map((w, i) => <span key={i}>{w}</span>)}
          </div>

          <div className="dp-grid" onPointerLeave={() => setPressing(null)}>
            {cells.map((cell, i) => {
              if (!cell) return <span key={i} className="dp-cell dp-cell--blank" />
              const isOutOfRange = cell.dateStr > maxDate || (minDate != null && cell.dateStr < minDate)
              // While a finger is down on another day, that day takes the
              // highlight; releasing elsewhere (or dragging off) restores it.
              const isSelected = pressing ? cell.dateStr === pressing : cell.dateStr === value
              const isMarked = markedDates.has(cell.dateStr)
              const isToday = cell.dateStr === realToday
              const rings = weightMode ? undefined : dayRings?.(cell.dateStr)
              const w = weightMode ? weights!.get(cell.dateStr) : undefined
              return (
                <button
                  key={i}
                  aria-label={w != null ? `${cell.dateStr}, ${w.toFixed(1)} ${weightUnit}` : undefined}
                  className={`dp-cell ${rings ? 'dp-cell--rings' : ''} ${weightMode ? 'dp-cell--weight' : ''} ${w != null ? `dp-cell--has-w ${trendClass(cell.dateStr, w)}` : ''} ${isSelected ? 'dp-cell--selected' : ''} ${isToday && !isSelected ? 'dp-cell--today' : ''}`}
                  disabled={isOutOfRange}
                  data-no-press-glow
                  onPointerDown={() => setPressing(cell.dateStr)}
                  onPointerUp={() => setPressing(null)}
                  onPointerCancel={() => setPressing(null)}
                  onPointerLeave={() => setPressing(p => (p === cell.dateStr ? null : p))}
                  onClick={() => pick(cell.dateStr)}
                >
                  {rings && <MiniRings rings={rings} />}
                  {w != null ? (
                    <>
                      <span className="dp-cell-day">{cell.day}</span>
                      <span className="dp-cell-w">{w.toFixed(1)}</span>
                    </>
                  ) : (
                    <span className="dp-cell-num">{cell.day}</span>
                  )}
                  {isMarked && !dayRings && !weightMode && (
                    <span
                      className="dp-cell-dot"
                      style={dotBackground ? { background: dotBackground(cell.dateStr) } : undefined}
                    />
                  )}
                </button>
              )
            })}
          </div>

          {weightMode && (
            <div className="dp-wsum">
              {monthPoints.length ? (
                <>
                  <div className="dp-wsum-stats">
                    <div><strong>{monthChange == null ? '—' : `${monthChange > 0 ? '+' : ''}${monthChange.toFixed(1)}`}</strong><span>{weightUnit} This Month</span></div>
                    <div><strong>{lowest?.toFixed(1)}</strong><span>Lowest</span></div>
                    <div><strong>{monthPoints.length}</strong><span>Weigh-Ins</span></div>
                  </div>
                  {monthPoints.length >= 2 && (
                    <TrendChart data={monthPoints} period="all" color="var(--accent)" gradient unit={` ${weightUnit}`}
                      formatValue={v => v.toFixed(1)} goalValue={goalWeight} height={120} />
                  )}
                </>
              ) : (
                <p className="dp-wsum-empty">No weigh-ins this month yet.</p>
              )}
            </div>
          )}

          {todayInRange && <button className="dp-today-link" onClick={() => pick(realToday)}>Today</button>}
        </div>
      </div>
    </div>,
    document.body
  )
}
