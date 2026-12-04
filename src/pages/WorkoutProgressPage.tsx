import { useState, useEffect, useCallback, useRef } from 'react'
import { Search, TrendingUp, Award, Camera, Info, X, Dumbbell } from 'lucide-react'
import { getExerciseHistory, getExerciseLibrary } from '../db/trainingStore'
import type { ExerciseHistory } from '../db/trainingStore'
import { getAllTimePRDetails } from '../db/workoutStore'
import type { ExercisePRDetails } from '../db/workoutStore'
import SubNav from '../components/WorkoutsSubNav'
import CheckInsSection from './ProgressCheckIns'
import { PhotoLockButton, PhotoLockGate } from '../components/PhotoLock'
import { EQUIPMENT_LABEL, type EquipmentId } from '../lib/equipment'
import './WorkoutProgressPage.css'

// Drawn from the app's brand / ring schemes so the chart matches the rest of the UI.
const EQ_COLOR: Record<string, string> = {
  barbell: '#FB8A4C', dumbbell: '#A66BF5', machine: '#5B7FFF', cable: '#E97AA6', smith: '#7F74FB', bodyweight: '#FFB36B', other: '#9A97A6',
}
// Line style per equipment so series never depend on colour alone.
const EQ_DASH: Record<string, string | undefined> = {
  barbell: undefined, dumbbell: '6 4', machine: '2 4', cable: '10 4 2 4', smith: '1 3', bodyweight: '8 3', other: '3 3',
}
const EQ_ORDER = ['barbell', 'dumbbell', 'machine', 'cable', 'smith', 'bodyweight', 'other']
const SHORT_DATE = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const fmtShort = (d: string) => SHORT_DATE.format(new Date(d + 'T12:00:00'))

/** e1RM over time: every working set is a faint dot, each session's best
    per equipment is a solid dot joined by that equipment's line. */
function E1rmChart({ history }: { history: ExerciseHistory }) {
  const [active, setActive] = useState<string | null>(null)
  const [picked, setPicked] = useState<{ date: string; eq: string } | null>(null)
  const sessions = [...history.sessions].reverse() // oldest first
  type Pt = { date: string; e1rm: number; eq: string; reps: number; w: number }
  const sets: Pt[] = []
  for (const s of sessions) for (const st of s.sets) {
    if ((st as { isWarmup?: boolean }).isWarmup || !st.reps || !st.weightLbs) continue
    sets.push({ date: s.date, eq: st.equipment || 'other', reps: st.reps, w: st.weightLbs,
      e1rm: Math.round(st.e1rm ?? st.weightLbs * (1 + st.reps / 30)) })
  }
  if (!sets.length) return null
  const dates = [...new Set(sessions.map(s => s.date))]
  const eqs = EQ_ORDER.filter(e => sets.some(p => p.eq === e))
  const lines = eqs.map(eq => ({
    eq,
    pts: dates.map(d => sets.filter(p => p.date === d && p.eq === eq).sort((x, y) => y.e1rm - x.e1rm)[0]).filter(Boolean) as Pt[],
  }))
  const shown = (eq: string) => !active || active === eq
  const vals = sets.filter(p => shown(p.eq)).map(p => p.e1rm)
  let lo = Math.min(...vals), hi = Math.max(...vals)
  const padV = Math.max(5, (hi - lo) * 0.12); lo = Math.max(0, Math.floor((lo - padV) / 5) * 5); hi = Math.ceil((hi + padV) / 5) * 5
  const W = 320, H = 180, L = 46, R = 10, T = 10, B = 24
  const x = (d: string) => dates.length === 1 ? (L + W - R) / 2 : L + dates.indexOf(d) / (dates.length - 1) * (W - L - R)
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B)
  const ticks = [lo, Math.round((lo + hi) / 2), hi]
  const pr = Math.max(...vals)
  const shownCount = lines.filter(l => shown(l.eq)).length
  const pickedPt = picked ? lines.find(l => l.eq === picked.eq)?.pts.find(p => p.date === picked.date) : undefined
  const firstBest = lines[0]?.pts[0], lastBest = lines[0]?.pts[lines[0].pts.length - 1]
  const summary = `${history.name}: ${dates.length} sessions from ${fmtShort(dates[0])} to ${fmtShort(dates[dates.length - 1])}. `
    + (firstBest && lastBest ? `${EQUIPMENT_LABEL[lines[0].eq as EquipmentId] ?? 'Best'} e1RM went from ${firstBest.e1rm} to ${lastBest.e1rm} lb. ` : '')
    + `All-time best ${pr} lb.`
  return (
    <div className="wpr-chart">
      <div className="wpr-chart-readout" aria-live="polite">
        {pickedPt ? (
          <>
            <span className="wpr-legend-dot" style={{ background: EQ_COLOR[picked!.eq] }} />
            <strong>{pickedPt.e1rm} lb</strong>
            <span>{pickedPt.w} × {pickedPt.reps} · {fmtShort(pickedPt.date)}</span>
          </>
        ) : <span>Tap a dot for the set behind it</span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="wpr-chart-svg" aria-label={summary}>
        <defs>
          <linearGradient id="wpr-line-grad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#FB8A4C" /><stop offset=".55" stopColor="#A66BF5" /><stop offset="1" stopColor="#5B7FFF" />
          </linearGradient>
          <linearGradient id="wpr-area-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#A66BF5" stopOpacity=".28" /><stop offset="1" stopColor="#A66BF5" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map(t => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="wpr-chart-grid" />
            <text x={L - 6} y={y(t) + 3} className="wpr-chart-tick" textAnchor="end">{t === hi ? `${t} lb` : t}</text>
          </g>
        ))}
        <line x1={L} x2={W - R} y1={y(pr)} y2={y(pr)} className="wpr-chart-pr" />
        {sets.filter(p => shown(p.eq)).map((p, i) => (
          <circle key={i} cx={x(p.date)} cy={y(p.e1rm)} r={2.4} fill={EQ_COLOR[p.eq]} opacity={0.3} />
        ))}
        {(() => {
          const prim = lines.filter(l => shown(l.eq))[0]
          if (!prim || prim.pts.length < 2) return null
          const pts = prim.pts.map(p => `${x(p.date)},${y(p.e1rm)}`)
          return <polygon points={`${x(prim.pts[0].date)},${H - B} ${pts.join(' ')} ${x(prim.pts[prim.pts.length - 1].date)},${H - B}`} fill="url(#wpr-area-grad)" />
        })()}
        {lines.filter(l => shown(l.eq)).map((l, li) => (
          <g key={l.eq}>
            {l.pts.length > 1 && (
              <polyline fill="none" stroke={li === 0 && shownCount === 1 ? 'url(#wpr-line-grad)' : EQ_COLOR[l.eq]} strokeWidth={2.6} strokeDasharray={EQ_DASH[l.eq]} strokeLinejoin="round" strokeLinecap="round"
                points={l.pts.map(p => `${x(p.date)},${y(p.e1rm)}`).join(' ')} />
            )}
            {l.pts.map(p => {
              const isPicked = picked?.date === p.date && picked.eq === l.eq
              return (
                <g key={p.date} className="wpr-chart-pt" role="button" tabIndex={0}
                  aria-label={`${EQUIPMENT_LABEL[l.eq as EquipmentId] ?? 'Other'}, ${fmtShort(p.date)}: ${p.w} lb for ${p.reps} reps, ${p.e1rm} lb e1RM`}
                  aria-pressed={isPicked}
                  onClick={() => setPicked(isPicked ? null : { date: p.date, eq: l.eq })}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPicked(isPicked ? null : { date: p.date, eq: l.eq }) } }}>
                  <circle cx={x(p.date)} cy={y(p.e1rm)} r={16} fill="transparent" />
                  {isPicked && <circle cx={x(p.date)} cy={y(p.e1rm)} r={8} fill="none" stroke={EQ_COLOR[l.eq]} strokeWidth={1.5} opacity={0.6} />}
                  <circle cx={x(p.date)} cy={y(p.e1rm)} r={p.e1rm === pr ? 5 : 4}
                    fill={EQ_COLOR[l.eq]} stroke="var(--bg-card)" strokeWidth={1.5} />
                </g>
              )
            })}
          </g>
        ))}
        <text x={L} y={H - 6} className="wpr-chart-tick">{fmtShort(dates[0])}</text>
        {dates.length > 1 && <text x={W - R} y={H - 6} className="wpr-chart-tick" textAnchor="end">{fmtShort(dates[dates.length - 1])}</text>}
      </svg>
      <div className="wpr-chart-legend">
        {eqs.map(eq => (
          <button key={eq} aria-pressed={active === eq} className={`wpr-legend-chip ${active === eq ? 'is-on' : ''} ${active && active !== eq ? 'is-dim' : ''}`}
            onClick={() => setActive(a => a === eq ? null : eq)}>
            <svg width="18" height="8" aria-hidden="true"><line x1="1" y1="4" x2="17" y2="4" stroke={EQ_COLOR[eq]} strokeWidth="2.5" strokeLinecap="round" strokeDasharray={EQ_DASH[eq]} /></svg>
            {eq === 'other' ? 'Other' : EQUIPMENT_LABEL[eq as EquipmentId]}
          </button>
        ))}
        <span className="wpr-legend-note">Solid dots: session best · faint dots: every set · dashed line: all-time PR</span>
      </div>
    </div>
  )
}

function HistoryCard({ history }: { history: ExerciseHistory }) {
  const sessions = history.sessions.slice(0, 10)
  const first = sessions[sessions.length - 1]
  const latest = sessions[0]
  const improvement = first && latest && first.bestE1RM > 0
    ? ((latest.bestE1RM - first.bestE1RM) / first.bestE1RM * 100)
    : null

  const prDate = history.sessions.find(s => s.bestE1RM === history.allTimePR)?.date
  return (
    <div className="wpr-card wpr-card--hero">
      <div className="wpr-card-header">
        <div>
          <div className="wpr-card-name">{history.name}</div>
          <div className="wpr-card-sessions">{history.sessions.length} sessions logged</div>
        </div>
        <span className="wpr-card-icon" aria-hidden="true"><Dumbbell size={18} /></span>
      </div>

      <div className="wpr-stats">
        <div className="wpr-stat wpr-stat--pr">
          <span className="wpr-stat-label"><Award size={12} aria-hidden="true" /> Best</span>
          <span className="wpr-stat-value wpr-gradient-text">{history.allTimePR || '—'}<small> lb</small></span>
          {prDate && <span className="wpr-stat-sub">{fmtShort(prDate)}</span>}
        </div>
        <div className="wpr-stat">
          <span className="wpr-stat-label">Latest</span>
          <span className="wpr-stat-value">{latest?.bestE1RM || '—'}<small> lb</small></span>
          {latest && <span className="wpr-stat-sub">{fmtShort(latest.date)}</span>}
        </div>
        <div className="wpr-stat">
          <span className="wpr-stat-label">Change</span>
          <span className={`wpr-stat-value ${improvement == null ? '' : improvement >= 0 ? 'is-up' : 'is-down'}`}>
            {improvement == null ? '—' : `${improvement > 0 ? '+' : ''}${improvement.toFixed(0)}%`}
          </span>
          <span className="wpr-stat-sub">{improvement == null ? '' : improvement >= 0 ? 'Trending up' : 'Below first'}</span>
        </div>
      </div>

      <E1rmChart history={history} />

      <div className="wpr-suggestion">
        <span className="wpr-sugg-badge" aria-hidden="true"><TrendingUp size={14} /></span>
        <div>
          <span className="wpr-sugg-label">Next session</span>
          <span className="wpr-sugg-text">{history.suggestion}</span>
        </div>
      </div>
    </div>
  )
}

function PrTrackingSection() {
  const [query,     setQuery]     = useState('')
  const [history,   setHistory]   = useState<ExerciseHistory | null>(null)
  const [loading,   setLoading]   = useState(false)
  const [allNames,  setAllNames]  = useState<string[]>([])
  const [searched,  setSearched]  = useState(false)
  // Default view: every lifted exercise's best e1RM (a real recorded value
  // when the set itself was flagged a PR, Epley-estimated otherwise) AND
  // the heaviest weight actually lifted regardless of reps — two different
  // "best," heaviest-e1RM first — "the number one priority is seeing my
  // 1-rep max whenever I see this tab", not an empty search prompt.
  const [allPRs, setAllPRs] = useState<(ExercisePRDetails & { name: string })[] | null>(null)
  const [showE1rmInfo, setShowE1rmInfo] = useState(false)
  const infoRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!showE1rmInfo) return
    function handleClick(e: MouseEvent) {
      if (infoRef.current && !infoRef.current.contains(e.target as Node)) setShowE1rmInfo(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [showE1rmInfo])

  const loadAllPRs = useCallback(async () => {
    const prs = await getAllTimePRDetails()
    setAllPRs(Array.from(prs.entries()).map(([name, d]) => ({ name, ...d })).sort((a, b) => b.bestE1RM - a.bestE1RM))
  }, [])

  useEffect(() => {
    getExerciseLibrary().then(lib => setAllNames(lib.map(e => e.name)))
    void loadAllPRs()
  }, [loadAllPRs])

  async function search(name?: string) {
    const target = (name ?? query).trim()
    if (!target) return
    setLoading(true)
    setSearched(true)
    const h = await getExerciseHistory(target)
    setHistory(h)
    setLoading(false)
  }

  function handleSelect(name: string) {
    setQuery(name)
    search(name)
  }

  function backToAll() {
    setSearched(false)
    setQuery('')
    setHistory(null)
  }

  return (
    <>
      <div className="wpr-search-wrap">
        <Search size={14} className="wpr-search-icon" />
        <input
          list="progress-exercise-list"
          className="wpr-search" placeholder="Search an exercise…"
          value={query} onChange={e => { setQuery(e.target.value); setSearched(false) }}
          onKeyDown={e => e.key === 'Enter' && search()} />
        <datalist id="progress-exercise-list">
          {allNames.map(n => <option key={n} value={n} />)}
        </datalist>
        <button className="wpr-search-btn" onClick={() => search()}>Go</button>
      </div>

      {!searched && (
        <div className="wpr-quick-picks">
          {['Back Squat','Bench Press','Deadlift','Overhead Press','Pull-up','Barbell Row','Romanian Deadlift'].map(name => (
            <button key={name} className="wpr-quick-chip" onClick={() => handleSelect(name)}>{name}</button>
          ))}
        </div>
      )}

      {loading && <div className="wpr-loading">Loading history…</div>}

      {!loading && history && searched && (
        history.sessions.length === 0 ? (
          <div className="wpr-empty">
            <p>No sessions logged for <strong>{history.name}</strong> yet.</p>
            <p className="wpr-empty-hint">Log this exercise in the Workouts tab to start tracking progress.</p>
          </div>
        ) : (
          <>
            <button className="wpr-back-to-all" onClick={backToAll}>← All workouts</button>
            <HistoryCard history={history} />
          </>
        )
      )}

      {!searched && !loading && (
        <div className="wpr-all-list">
          <div className="wpr-all-list-header-row" ref={infoRef}>
            <div className="wpr-all-list-header">All Workouts</div>
            <button className="wpr-e1rm-info-btn" onClick={() => setShowE1rmInfo(v => !v)} aria-label="What's the difference?">
              <Info size={13} />
            </button>
            {showE1rmInfo && (
              <div className="wpr-e1rm-info-popover">
                <button className="wpr-e1rm-info-close" onClick={() => setShowE1rmInfo(false)} aria-label="Close">
                  <X size={13} />
                </button>
                <p><strong>Heaviest lift</strong> is literally the most weight you've put on the bar for this exercise, whatever the rep count was.</p>
                <p><strong>e1RM</strong> (estimated 1-rep max) is a formula-based projection of what you could lift once at full effort, calculated from a higher-rep set — it's an estimate, not something you actually did, so it can read higher than your heaviest real lift.</p>
              </div>
            )}
          </div>
          {allPRs === null ? (
            <div className="wpr-loading">Loading…</div>
          ) : allPRs.length === 0 ? (
            <div className="wpr-prompt">
              <TrendingUp size={32} className="wpr-prompt-icon" />
              <p>Log a workout to start tracking your 1-rep max estimates here.</p>
            </div>
          ) : (
            allPRs.map(({ name, bestE1RM, heaviestWeightLbs }) => (
              <button key={name} className="wpr-all-list-row" onClick={() => handleSelect(name)}>
                <span className="wpr-all-list-name">{name}</span>
                <span className="wpr-all-list-stats">
                  <span className="wpr-all-list-heaviest">
                    <Dumbbell size={12} className="wpr-pr-icon" />
                    {heaviestWeightLbs > 0 ? `${heaviestWeightLbs} lb` : '—'}
                  </span>
                  <span className="wpr-all-list-e1rm">
                    <Award size={13} className="wpr-pr-icon" />
                    {bestE1RM > 0 ? `${bestE1RM} lb e1RM` : '—'}
                  </span>
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </>
  )
}

export default function WorkoutProgressPage() {
  // Check-Ins loads first — "the first thing they see when they click
  // progress" — with PR Tracking a tap away, same toggle pattern already
  // used inside Check-Ins itself for Capture/Compare.
  const [mode, setMode] = useState<'checkins' | 'pr'>('checkins')

  return (
    <div className="workout-progress-page">
      <SubNav />

      <header className="page-header">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="wpr-title-row">
            <h1 className="page-title">Progress</h1>
            {mode === 'checkins' && <PhotoLockButton />}
          </div>
          <p className="page-subtitle">
            {mode === 'checkins' ? 'Photo check-ins, tagged by pose and date' : 'Your 1-rep max estimates & overload suggestions'}
          </p>
        </div>
      </header>

      <div className="wpr-mode-toggle">
        <button className={mode === 'checkins' ? 'wpr-mode-active' : ''} onClick={() => setMode('checkins')}>
          <Camera size={14} /> Check-in
        </button>
        <button className={mode === 'pr' ? 'wpr-mode-active' : ''} onClick={() => setMode('pr')}>
          <TrendingUp size={14} /> Progress
        </button>
      </div>

      {mode === 'checkins' ? <PhotoLockGate><CheckInsSection /></PhotoLockGate> : <PrTrackingSection />}
    </div>
  )
}
