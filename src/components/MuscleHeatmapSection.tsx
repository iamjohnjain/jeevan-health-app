import { useState, useEffect, useMemo, lazy, Suspense } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { localDateStr, addLocalDays } from '../data/config'
import { getISOWeek, getWeekDates, addWeeks, formatWeekLabel } from '../lib/weekUtils'
import { getProfile } from '../db/profileStore'
import type { ProfileData } from '../db/profileStore'
import { useMuscleLoad } from '../hooks/useMuscleLoad'
import { REGION_MUSCLES, REGION_LABEL, MUSCLE_LABEL, type VisualRegion } from '../lib/muscleMap'
import DatePickerCalendar from './DatePickerCalendar'
import '../pages/ComparePage.css'
import './MuscleHeatmapSection.css'

const BodyHeatmap3D = lazy(() => import('./BodyHeatmap3D'))

type Mode = 'day' | 'week' | 'range'
type RangePreset = '7d' | '30d' | '90d' | 'custom'

function formatDayLabel(dateStr: string) {
  return new Date(dateStr + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

export default function MuscleHeatmapSection() {
  const today = localDateStr()
  const [mode, setMode] = useState<Mode>('week')
  const [singleDate, setSingleDate] = useState(today)
  const [showDatePicker, setShowDatePicker] = useState(false)
  const [weekInfo, setWeekInfo] = useState(() => getISOWeek(new Date()))
  const [rangePreset, setRangePreset] = useState<RangePreset>('30d')
  const [rangeStart, setRangeStart] = useState(addLocalDays(today, -30))
  const [rangeEnd, setRangeEnd] = useState(today)
  const [profile, setProfile] = useState<ProfileData | null>(null)
  // The body model depends on the profile's sex — wait for it so a female
  // profile never flashes the male figure first.
  const [profileLoaded, setProfileLoaded] = useState(false)
  const [selectedRegion, setSelectedRegion] = useState<VisualRegion | null>(null)

  useEffect(() => { getProfile().then(p => { setProfile(p); setProfileLoaded(true) }, () => setProfileLoaded(true)) }, [])

  const range = useMemo(() => {
    if (mode === 'day') return { start: singleDate, end: singleDate }
    if (mode === 'week') { const dates = getWeekDates(weekInfo.week, weekInfo.year); return { start: dates[0], end: dates[6] } }
    return { start: rangeStart, end: rangeEnd }
  }, [mode, singleDate, weekInfo, rangeStart, rangeEnd])

  const { fine, regions, loading } = useMuscleLoad(range)
  const showStatusLabels = mode !== 'day'

  function applyRangePreset(p: RangePreset) {
    setRangePreset(p)
    if (p === 'custom') return
    const days = p === '7d' ? 7 : p === '30d' ? 30 : 90
    setRangeStart(addLocalDays(today, -days))
    setRangeEnd(today)
  }

  const weekDates = getWeekDates(weekInfo.week, weekInfo.year)
  const isCurrentWeek = weekInfo.week === getISOWeek(new Date()).week && weekInfo.year === getISOWeek(new Date()).year

  const detail = selectedRegion ? regions[selectedRegion] : null


  return (
    <section className="muscle-heatmap glass-surface">
      <div className="mh-mode-toggle">
        {(['day', 'week', 'range'] as Mode[]).map(m => (
          <button key={m} className={`mh-mode-btn ${mode === m ? 'mh-mode-btn--on' : ''}`} onClick={() => setMode(m)}>
            {m === 'day' ? 'Day' : m === 'week' ? 'Week' : 'Range'}
          </button>
        ))}
      </div>

      {mode === 'day' && (
        <button className="mh-day-picker" onClick={() => setShowDatePicker(true)}>
          {formatDayLabel(singleDate)}
        </button>
      )}

      {mode === 'week' && (
        <div className="mh-week-nav">
          <button className="week-cal-nav" onClick={() => setWeekInfo(w => addWeeks(w.week, w.year, -1))}><ChevronLeft size={16} /></button>
          <span className="week-cal-range">{formatWeekLabel(weekDates)}</span>
          <button className="week-cal-nav" onClick={() => setWeekInfo(w => addWeeks(w.week, w.year, 1))}><ChevronRight size={16} /></button>
          {!isCurrentWeek && (
            <button className="week-cal-today" onClick={() => setWeekInfo(getISOWeek(new Date()))}>This Week</button>
          )}
        </div>
      )}

      {mode === 'range' && (
        <>
          <div className="cmp-presets-row">
            {(['7d', '30d', '90d', 'custom'] as RangePreset[]).map(p => (
              <button key={p} className={`cmp-preset ${rangePreset === p ? 'cmp-preset--active' : ''}`} onClick={() => applyRangePreset(p)}>
                {p === '7d' ? '7 days' : p === '30d' ? '30 days' : p === '90d' ? '90 days' : 'Custom'}
              </button>
            ))}
          </div>
          {rangePreset === 'custom' && (
            <div className="mh-date-row">
              <label className="mh-date-group">
                <span className="mh-date-label">From</span>
                <input type="date" className="mh-date-input" value={rangeStart} max={rangeEnd}
                  onChange={e => setRangeStart(e.target.value)} />
              </label>
              <label className="mh-date-group">
                <span className="mh-date-label">To</span>
                <input type="date" className="mh-date-input" value={rangeEnd} min={rangeStart} max={today}
                  onChange={e => setRangeEnd(e.target.value)} />
              </label>
            </div>
          )}
        </>
      )}

      <Suspense fallback={<div className="bh3d-loading">Loading 3D view…</div>}>
        {!profileLoaded ? <div className="bh3d-loading">Loading 3D view…</div> : <BodyHeatmap3D
          regions={regions}
          sex={profile?.sex}
          selectedRegion={selectedRegion}
          onSelectRegion={r => setSelectedRegion(prev => prev === r ? null : r)}
        />}
      </Suspense>

      {/* One simple, non-overlapping set of numbers shared by every region —
          see useMuscleLoad.ts's statusFor() for the matching thresholds
          (under 10, 10-20 on target, over 20) this legend describes. */}
      <div className="mh-legend">
        <span className="mh-legend-item"><i className="mh-dot mh-dot--none" /><span className="mh-legend-text">Untrained (0 Sets)</span></span>
        <span className="mh-legend-item"><i className="mh-dot mh-dot--under" /><span className="mh-legend-text">Under-Trained (Under 10 Sets)</span></span>
        <span className="mh-legend-item"><i className="mh-dot mh-dot--on" /><span className="mh-legend-text">On Target (10-20 Sets)</span></span>
        <span className="mh-legend-item"><i className="mh-dot mh-dot--over" /><span className="mh-legend-text">Possibly Overtrained (20+ Sets)</span></span>
      </div>

      {!loading && detail && selectedRegion && createPortal(
        <div className="mh-detail" onClick={() => setSelectedRegion(null)}>
          <div className="mh-detail-card" onClick={e => e.stopPropagation()}>
            <div className="mh-detail-header">
              <span className="mh-detail-title">{REGION_LABEL[selectedRegion]}</span>
              <button className="mh-detail-close" onClick={() => setSelectedRegion(null)}>×</button>
            </div>
            {showStatusLabels && (() => {
              // `detail.target` is the universal "possibly overtrained" cutoff
              // (useMuscleLoad.ts's OVER_TRAINED_WEEKLY, scaled to this range);
              // the "under-trained" cutoff is always exactly half of it.
              const overMax = Math.round(detail.target)
              const underMax = Math.round(detail.target / 2)
              const needed = Math.max(1, underMax - detail.trained)
              return (
                <>
                  <div className="mh-detail-summary">
                    {detail.trained} sets · {
                      detail.status === 'none' ? 'Not trained' :
                      detail.status === 'under' ? 'Under target' :
                      detail.status === 'onTarget' ? 'On target' : 'Possibly overtrained'
                    }
                  </div>
                  <div className="mh-detail-optimal">
                    Optimal range: {underMax}-{overMax} sets/week
                  </div>
                  <div className="mh-detail-tip">
                    {detail.status === 'under' || detail.status === 'none'
                      ? `Add ${needed} more set${needed === 1 ? '' : 's'} this week to reach the optimal range.`
                      : detail.status === 'onTarget'
                      ? "You're in the optimal range — keep this volume up for steady progress."
                      : 'Consider trimming volume next week to stay within a recoverable range.'}
                  </div>
                </>
              )
            })()}
            {!showStatusLabels && <div className="mh-detail-summary">{detail.trained} sets logged</div>}
            <div className="mh-detail-breakdown">
              {REGION_MUSCLES[selectedRegion].map(m => (
                <div key={m} className="mh-detail-row">
                  <span>{MUSCLE_LABEL[m]}</span>
                  <span>{fine[m] ?? 0} sets</span>
                </div>
              ))}
            </div>
          </div>
        </div>,
        document.body
      )}

      {showDatePicker && (
        <DatePickerCalendar
          value={singleDate}
          markedDates={new Set()}
          maxDate={today}
          onChange={d => { setSingleDate(d); setShowDatePicker(false) }}
          onClose={() => setShowDatePicker(false)}
        />
      )}
    </section>
  )
}
