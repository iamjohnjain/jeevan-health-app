import ExerciseIcon from '../components/icons/ExerciseIcon'
import { useState, useEffect, useCallback, useRef } from 'react'
import { Search, TrendingUp, Award, Camera, Info, X, Dumbbell, ChevronRight, ChevronLeft } from 'lucide-react'
import { getExerciseHistory, getExerciseLibrary, getExerciseGroups } from '../db/trainingStore'
import type { ExerciseGroupSummary } from '../db/trainingStore'
import type { ExerciseHistory } from '../db/trainingStore'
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
const fmtVol = (v: number) => v >= 10000 ? `${(v / 1000).toFixed(1)}k` : Math.round(v).toLocaleString()
const fmtShort = (d: string) => SHORT_DATE.format(new Date(d + 'T12:00:00'))

type SetPt = { date: string; eq: string; reps: number; w: number; e1rm: number }
type Metric = 'weight' | 'e1rm'

/** Every working set of an exercise, oldest session first. */
function collectSets(history: ExerciseHistory) {
  const sessions = [...history.sessions].reverse()
  const sets: SetPt[] = []
  for (const s of sessions) for (const st of s.sets) {
    if ((st as { isWarmup?: boolean }).isWarmup || !st.reps || !st.weightLbs) continue
    sets.push({ date: s.date, eq: st.equipment || 'other', reps: st.reps, w: st.weightLbs,
      e1rm: Math.round(st.e1rm ?? st.weightLbs * (1 + st.reps / 30)) })
  }
  const dates = [...new Set(sets.map(p => p.date))]
  const eqs = EQ_ORDER.filter(e => sets.some(p => p.eq === e))
  return { sets, dates, eqs }
}

/** One line chart. Drag (or tap, or ←/→ when focused) to scrub between
    sessions; the scrub position is shared with the other chart. */
function LiftChart({ data, metric, hidden, idx, setIdx, height, title }: {
  data: ReturnType<typeof collectSets>; metric: Metric; hidden: Set<string>
  idx: number; setIdx: (i: number) => void; height: number; title: string
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  const dragging = useRef(false)
  const { sets, dates, eqs } = data
  const val = (p: SetPt) => metric === 'weight' ? p.w : p.e1rm
  const shown = (eq: string) => !hidden.has(eq)
  const visible = sets.filter(p => shown(p.eq))
  const lines = eqs.filter(shown).map(eq => ({
    eq,
    pts: dates.map(d => visible.filter(p => p.date === d && p.eq === eq).sort((x, y) => val(y) - val(x))[0]).filter(Boolean) as SetPt[],
  }))
  const vals = visible.map(val)
  if (!vals.length) return null
  let lo = Math.min(...vals), hi = Math.max(...vals)
  const padV = Math.max(5, (hi - lo) * 0.12); lo = Math.max(0, Math.floor((lo - padV) / 5) * 5); hi = Math.ceil((hi + padV) / 5) * 5
  const W = 320, H = height, L = 46, R = 12, T = 10, B = 22
  const x = (d: string) => dates.length === 1 ? (L + W - R) / 2 : L + dates.indexOf(d) / (dates.length - 1) * (W - L - R)
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B)
  const best = Math.max(...vals)
  const single = lines.length === 1
  const gid = `wpr-${metric}`
  function idxFromEvent(e: React.PointerEvent) {
    const r = svgRef.current!.getBoundingClientRect()
    const vx = (e.clientX - r.left) / r.width * W
    if (dates.length === 1) return 0
    const t = (vx - L) / (W - L - R) * (dates.length - 1)
    return Math.max(0, Math.min(dates.length - 1, Math.round(t)))
  }
  const sel = dates[idx]
  return (
    <figure className={`wpr-lchart wpr-lchart--${metric}`}>
      <figcaption className="wpr-lchart-title">{title}</figcaption>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="wpr-chart-svg wpr-scrub" tabIndex={0}
        role="slider" aria-label={`${title}. Use left and right arrows to move between sessions.`}
        aria-valuemin={1} aria-valuemax={dates.length} aria-valuenow={idx + 1}
        aria-valuetext={sel ? `${fmtShort(sel)}` : undefined}
        onPointerDown={e => { dragging.current = true; (e.target as Element).setPointerCapture?.(e.pointerId); setIdx(idxFromEvent(e)) }}
        onPointerMove={e => { if (dragging.current) setIdx(idxFromEvent(e)) }}
        onPointerUp={() => { dragging.current = false }} onPointerCancel={() => { dragging.current = false }}
        onKeyDown={e => {
          if (e.key === 'ArrowLeft') { e.preventDefault(); setIdx(Math.max(0, idx - 1)) }
          if (e.key === 'ArrowRight') { e.preventDefault(); setIdx(Math.min(dates.length - 1, idx + 1)) }
        }}>
        <defs>
          <linearGradient id={`${gid}-line`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#FB8A4C" /><stop offset=".55" stopColor="#A66BF5" /><stop offset="1" stopColor="#5B7FFF" />
          </linearGradient>
          <linearGradient id={`${gid}-area`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#A66BF5" stopOpacity={metric === 'weight' ? .3 : .14} /><stop offset="1" stopColor="#A66BF5" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[lo, Math.round((lo + hi) / 2), hi].map(t => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="wpr-chart-grid" />
            <text x={L - 6} y={y(t) + 3} className="wpr-chart-tick" textAnchor="end">{t === hi ? `${t} lb` : t}</text>
          </g>
        ))}
        <line x1={L} x2={W - R} y1={y(best)} y2={y(best)} className="wpr-chart-pr" />
        {single && lines[0].pts.length > 1 && (
          <polygon fill={`url(#${gid}-area)`}
            points={`${x(lines[0].pts[0].date)},${H - B} ${lines[0].pts.map(p => `${x(p.date)},${y(val(p))}`).join(' ')} ${x(lines[0].pts[lines[0].pts.length - 1].date)},${H - B}`} />
        )}
        {visible.map((p, i) => <circle key={i} cx={x(p.date)} cy={y(val(p))} r={2.2} fill={EQ_COLOR[p.eq]} opacity={0.3} />)}
        {lines.map(l => (
          <g key={l.eq}>
            {l.pts.length > 1 && (
              <polyline fill="none" stroke={single ? `url(#${gid}-line)` : EQ_COLOR[l.eq]} strokeDasharray={EQ_DASH[l.eq]}
                strokeWidth={metric === 'weight' ? 2.8 : 2} strokeLinejoin="round" strokeLinecap="round"
                points={l.pts.map(p => `${x(p.date)},${y(val(p))}`).join(' ')} />
            )}
            {l.pts.map(p => (
              <circle key={p.date} cx={x(p.date)} cy={y(val(p))} r={p.date === sel ? 5.5 : 3.6}
                fill={EQ_COLOR[l.eq]} stroke="var(--bg-card)" strokeWidth={1.5} />
            ))}
          </g>
        ))}
        {sel && <line x1={x(sel)} x2={x(sel)} y1={T} y2={H - B} className="wpr-scrub-line" />}
        <text x={L} y={H - 5} className="wpr-chart-tick">{fmtShort(dates[0])}</text>
        {dates.length > 1 && <text x={W - R} y={H - 5} className="wpr-chart-tick" textAnchor="end">{fmtShort(dates[dates.length - 1])}</text>}
      </svg>
    </figure>
  )
}

/** Weight lifted (the evidence) as the main chart, estimated 1RM below it. */
function ProgressCharts({ history }: { history: ExerciseHistory }) {
  const data = collectSets(history)
  const [idx, setIdx] = useState(data.dates.length - 1)
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  if (!data.sets.length) return null
  const sel = data.dates[Math.min(idx, data.dates.length - 1)]
  const daySets = data.sets.filter(p => p.date === sel && !hidden.has(p.eq))
  const byEq = data.eqs.filter(eq => !hidden.has(eq)).map(eq => ({ eq, sets: daySets.filter(p => p.eq === eq) })).filter(g => g.sets.length)
  function toggle(eq: string) {
    setHidden(h => {
      const n = new Set(h)
      if (n.has(eq)) n.delete(eq)
      else if (data.eqs.length - n.size > 1) n.add(eq) // always keep one visible
      return n
    })
  }
  return (
    <div className="wpr-charts">
      <div className="wpr-scrub-readout" aria-live="polite">
        <span className="wpr-scrub-date">{fmtShort(sel)}</span>
        {byEq.length === 0 && <span className="wpr-scrub-est">Nothing logged for the shown equipment this day</span>}
        {byEq.map(g => {
          const top = g.sets.reduce((m, p) => p.w > m.w ? p : m, g.sets[0])
          return (
            <div key={g.eq} className="wpr-scrub-variant">
              <div className="wpr-scrub-head">
                <span className="wpr-scrub-eq">
                  <svg width="18" height="8" aria-hidden="true"><line x1="1" y1="4" x2="17" y2="4" stroke={EQ_COLOR[g.eq]} strokeWidth="2.5" strokeLinecap="round" strokeDasharray={EQ_DASH[g.eq]} /></svg>
                  {g.eq === 'other' ? 'Other' : EQUIPMENT_LABEL[g.eq as EquipmentId]}
                </span>
                <span className="wpr-scrub-top"><strong>{top.w}</strong> lb × {top.reps}</span>
              </div>
              <div className="wpr-scrub-sets">
                {g.sets.map((p, i) => (
                  <span key={i} className={`wpr-set-chip ${p === top ? 'is-top' : ''}`}>{p.w} × {p.reps}</span>
                ))}
              </div>
            </div>
          )
        })}
      </div>
      <LiftChart data={data} metric="weight" hidden={hidden} idx={idx} setIdx={setIdx} height={190} title="Weight Lifted · Heaviest Set" />
      <LiftChart data={data} metric="e1rm" hidden={hidden} idx={idx} setIdx={setIdx} height={110} title="Estimated 1RM · Epley" />
      {data.eqs.length > 1 && (
        <div className="wpr-chart-legend" role="group" aria-label="Show equipment">
          {data.eqs.map(eq => (
            <button key={eq} aria-pressed={!hidden.has(eq)} className={`wpr-legend-chip ${!hidden.has(eq) ? 'is-on' : 'is-dim'}`}
              onClick={() => toggle(eq)}>
              <svg width="18" height="8" aria-hidden="true"><line x1="1" y1="4" x2="17" y2="4" stroke={EQ_COLOR[eq]} strokeWidth="2.5" strokeLinecap="round" strokeDasharray={EQ_DASH[eq]} /></svg>
              {eq === 'other' ? 'Other' : EQUIPMENT_LABEL[eq as EquipmentId]}
            </button>
          ))}
        </div>
      )}
      <p className="wpr-chart-hint">Drag across a chart to see each session · tap a tag to show or hide it</p>
    </div>
  )
}

function HistoryCard({ history }: { history: ExerciseHistory }) {
  const all = collectSets(history).sets
  const heaviest = all.reduce<SetPt | undefined>((m, p) => !m || p.w > m.w || (p.w === m.w && p.reps > m.reps) ? p : m, undefined)
  const bestDay = history.sessions.reduce<{ date: string; volume: number } | null>((m, s) => !m || s.volume > m.volume ? { date: s.date, volume: s.volume } : m, null)
  const lastDate = all.length ? all[all.length - 1].date : undefined
  const lastTop = all.filter(p => p.date === lastDate).reduce<SetPt | undefined>((m, p) => !m || p.w > m.w ? p : m, undefined)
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
          <span className="wpr-stat-label"><Award size={12} aria-hidden="true" /> Heaviest</span>
          <span className="wpr-stat-value wpr-gradient-text">{heaviest?.w ?? '—'}<small> lb</small></span>
          {heaviest && <span className="wpr-stat-sub">× {heaviest.reps} · {fmtShort(heaviest.date)}</span>}
        </div>
        <div className="wpr-stat">
          <span className="wpr-stat-label">Latest</span>
          <span className="wpr-stat-value">{lastTop?.w ?? '—'}<small> lb</small></span>
          {lastTop && <span className="wpr-stat-sub">× {lastTop.reps} · {fmtShort(lastTop.date)}</span>}
        </div>
        <div className="wpr-stat">
          <span className="wpr-stat-label">Best Day</span>
          <span className="wpr-stat-value">{bestDay ? fmtVol(bestDay.volume) : '—'}<small> lb</small></span>
          <span className="wpr-stat-sub">{bestDay ? `Volume · ${fmtShort(bestDay.date)}` : ''}</span>
        </div>
      </div>

      <ProgressCharts history={history} />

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
  const [allPRs, setAllPRs] = useState<ExerciseGroupSummary[] | null>(null)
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
    setAllPRs(await getExerciseGroups())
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
            <button className="wpr-back-to-all" onClick={backToAll}><ChevronLeft size={16} aria-hidden="true" /> All Workouts</button>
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
            allPRs.map(({ name, heaviestWeightLbs, heaviestReps, bestDayVolume, variants }) => (
              <button key={name} className="wpr-all-list-row" onClick={() => handleSelect(name)}
                aria-label={`${name}: heaviest ${heaviestWeightLbs} lb for ${heaviestReps}, best day volume ${bestDayVolume} lb`}>
                <span className="wpr-row-icon" aria-hidden="true"><ExerciseIcon name={name} size={24} /></span>
                <span className="wpr-row-main">
                  <span className="wpr-all-list-name">{name}</span>
                  <span className="wpr-row-sub">
                    Best day {fmtVol(bestDayVolume)} lb
                    {variants.length > 1 && <> · {variants.map(v => v === 'other' ? 'Other' : EQUIPMENT_LABEL[v as EquipmentId]).join(', ')}</>}
                  </span>
                </span>
                <span className="wpr-row-weight">
                  <strong>{heaviestWeightLbs}</strong><small> lb × {heaviestReps}</small>
                </span>
                <ChevronRight size={16} className="wpr-row-chev" aria-hidden="true" />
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
