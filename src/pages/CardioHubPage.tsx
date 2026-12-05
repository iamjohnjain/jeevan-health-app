import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createPortal } from 'react-dom'
import { Target, Sparkles, Navigation, X, ChevronRight } from 'lucide-react'
import WorkoutsSubNav from '../components/WorkoutsSubNav'
import CardioIcon from '../components/icons/CardioIcon'
import CardioGoalsSheet from '../components/CardioGoalsSheet'
import RunLevelCard from '../components/RunLevelCard'
import RouteTrace from '../components/RouteTrace'
import { getRecentWorkouts } from '../db/workoutStore'
import { getCardioGoals, suggestCardio, CARDIO_GOALS_EVENT, type CardioGoals, type GpsActivity, type PastSession } from '../lib/cardioPlan'
import { computeAchievements } from '../lib/achievements'
import { activityFamily, displayActivityName, findCardio, fmtMinSec } from '../lib/cardio'
import { getBodyStats } from '../lib/workoutCalories'
import { hasNativeBridge, hasNativeFeature, postNative } from '../lib/nativeBridge'
import { useUnits } from '../hooks/useUnits'
import { localDateStr } from '../data/config'
import type { WorkoutSession } from '../db'
import './BadgesPage.css'
import './CardioHubPage.css'

const KM_PER_MI = 1.609344
const GPS: { id: GpsActivity; label: string }[] = [
  { id: 'running', label: 'Run' }, { id: 'cycling', label: 'Ride' }, { id: 'walking', label: 'Walk' }, { id: 'hiking', label: 'Hike' },
]
const INDOOR = ['treadmill', 'stairmaster', 'indoor-cycling', 'elliptical', 'rowing', 'hiit', 'basketball', 'swimming']

/** The cardio home: pick Run / Ride / Walk / Hike, see today's suggested
    session from your goals, and START a live GPS session (in the iPhone
    app). Also your run level, this week, and recent routes. */
export default function CardioHubPage() {
  const navigate = useNavigate()
  const { distance } = useUnits()
  const unit: 'mi' | 'km' = distance === 'km' ? 'km' : 'mi'
  const [goals, setGoals] = useState<CardioGoals | null | undefined>(undefined)
  const [activity, setActivity] = useState<GpsActivity>('running')
  const [workouts, setWorkouts] = useState<WorkoutSession[]>([])
  const [useTarget, setUseTarget] = useState(true)
  const [showGoals, setShowGoals] = useState(false)
  const [webNotice, setWebNotice] = useState<null | 'web' | 'update'>(null)

  const pickedActivity = useRef(false)
  const load = useCallback(() => {
    getCardioGoals().then(g => {
      setGoals(g)
      // Open on the goal's activity, unless they've already picked one here.
      if (g && !pickedActivity.current) setActivity(g.activity)
    })
    getRecentWorkouts(100000).then(setWorkouts).catch(() => {})
  }, [])
  useEffect(() => {
    load()
    const events = [CARDIO_GOALS_EVENT, 'workout-saved', 'jeevan-data-changed', 'jeevan-data-reloaded']
    events.forEach(e => window.addEventListener(e, load))
    return () => events.forEach(e => window.removeEventListener(e, load))
  }, [load])

  const today = localDateStr()
  const history: PastSession[] = useMemo(() => workouts.flatMap(w => (w.cardioEntries ?? []).map(c => ({
    date: w.date, type: c.type, durationMin: c.durationMin, distanceKm: c.distanceKm,
  }))), [workouts])
  const sugg = useMemo(() => suggestCardio(goals ?? null, history, today, activity), [goals, history, today, activity])
  const ach = useMemo(() => computeAchievements(workouts, unit), [workouts, unit])
  const earned = ach.badges.filter(b => b.earned).length

  // This week, for the chosen activity.
  const weekStart = (() => { const d = new Date(today + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return localDateStr(d) })()
  const fam = activityFamily(activity)
  const week = history.filter(h => h.date >= weekStart && activityFamily(h.type) === fam)
  const weekKm = week.reduce((n, h) => n + (h.distanceKm ?? 0), 0)
  const weekMin = week.reduce((n, h) => n + (h.durationMin || 0), 0)
  const weekDays = new Set(week.map(h => h.date)).size

  const recent = workouts.filter(w => (w.cardioEntries ?? []).some(c => ['running', 'cycling', 'walking', 'hiking'].includes(activityFamily(c.type))))
    .slice(0, 4)

  const dist = (km: number) => (unit === 'mi' ? km / KM_PER_MI : km)
  const ride = activity === 'cycling'
  const targetText = sugg.target.distanceKm ? `${dist(sugg.target.distanceKm).toFixed(1)} ${unit}`
    : sugg.target.durationMin ? `${sugg.target.durationMin} min` : sugg.target.calories ? `${sugg.target.calories} cal` : ''
  const effortText = sugg.paceMinPerKm
    ? `${fmtMinSec(unit === 'mi' ? sugg.paceMinPerKm[0] * KM_PER_MI : sugg.paceMinPerKm[0])}–${fmtMinSec(unit === 'mi' ? sugg.paceMinPerKm[1] * KM_PER_MI : sugg.paceMinPerKm[1])} /${unit}`
    : sugg.speedKmh ? `${dist(sugg.speedKmh[0]).toFixed(1)}–${dist(sugg.speedKmh[1]).toFixed(1)} ${unit === 'mi' ? 'mph' : 'km/h'}` : ''

  async function start() {
    const b = await getBodyStats().catch(() => null)
    const sent = hasNativeFeature('liveCardio') && postNative('startLiveCardio', {
      activity, unit, voice: true,
      title: useTarget && goals ? sugg.title : undefined,
      targetDistanceM: useTarget && goals && sugg.target.distanceKm ? Math.round(sugg.target.distanceKm * 1000) : undefined,
      targetDurationSec: useTarget && goals && sugg.target.durationMin ? Math.round(sugg.target.durationMin * 60) : undefined,
      targetCalories: useTarget && goals ? sugg.target.calories : undefined,
      weightKg: b?.weightKg ?? 80, ageYears: b?.ageYears ?? 0, sex: b?.sex ?? '',
    })
    if (!sent) setWebNotice(hasNativeBridge() ? 'update' : 'web')
  }

  return (
    <div className="workouts-page cardio-hub">
      <WorkoutsSubNav />
      <header className="ch-head">
        <h1 className="page-title">Cardio</h1>
        <button type="button" className="ch-goals-btn" onClick={() => setShowGoals(true)}>
          <Target size={15} aria-hidden="true" /> {goals ? 'Goals' : 'Set Goals'}
        </button>
      </header>

      <div className="ch-acts" role="tablist" aria-label="Activity">
        {GPS.map(a => (
          <button key={a.id} type="button" role="tab" aria-selected={activity === a.id}
            className={`ch-act ${activity === a.id ? 'ch-act--on' : ''}`} onClick={() => { pickedActivity.current = true; setActivity(a.id) }}>
            <CardioIcon type={a.id} size={22} /><span>{a.label}</span>
          </button>
        ))}
      </div>

      {goals === null ? (
        <button type="button" className="ch-setup" onClick={() => setShowGoals(true)}>
          <span className="ch-setup-icon"><Sparkles size={18} aria-hidden="true" /></span>
          <span className="ch-setup-text"><strong>Set Your Cardio Goals</strong><span>Get a suggested {ride ? 'ride' : 'run'} every day — faster, farther, longer or just feeling good.</span></span>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      ) : goals && (
        <section className={`ch-sugg ${useTarget ? 'ch-sugg--on' : ''}`} aria-label="Suggested session">
          <div className="ch-sugg-top">
            <span className="ch-kicker"><Sparkles size={13} aria-hidden="true" /> Suggested Today</span>
            <button type="button" role="switch" aria-checked={useTarget} className="ch-use" onClick={() => setUseTarget(v => !v)}>
              {useTarget ? 'Using As Goal' : 'Use As Goal'}
            </button>
          </div>
          <div className="ch-sugg-title">{sugg.title}</div>
          <div className="ch-sugg-target">
            {targetText && <strong>{targetText}</strong>}
            {effortText && <span>{effortText}</span>}
          </div>
          {sugg.structure && <p className="ch-sugg-structure">{sugg.structure}</p>}
          <p className="ch-sugg-why">{sugg.why}</p>
        </section>
      )}

      <div className="ch-start-wrap">
        <button type="button" className="ch-start" onClick={() => void start()} aria-label={`Start ${GPS.find(a => a.id === activity)?.label} with GPS`}>
          <span>START</span>
        </button>
        <span className="ch-start-sub"><Navigation size={12} aria-hidden="true" /> Live GPS · {ride ? 'speed' : 'pace'} · {activity === 'hiking' ? 'elevation' : 'splits'}{useTarget && goals && targetText ? ` · goal ${targetText}` : ''}</span>
      </div>

      <section className="ch-week" aria-label="This week">
        <div><strong>{dist(weekKm).toFixed(1)}</strong><span>{unit} This Week</span></div>
        <div><strong>{Math.round(weekMin)}</strong><span>Minutes</span></div>
        <div><strong>{weekDays}{goals ? `/${goals.daysPerWeek}` : ''}</strong><span>Days</span></div>
      </section>

      <RunLevelCard level={ach.level} unit={unit} earned={earned} total={ach.badges.length} onOpen={() => navigate('/workouts/badges')} />

      {recent.length > 0 && (
        <section className="ch-recent">
          <h2>Recent</h2>
          {recent.map(w => {
            const c = (w.cardioEntries ?? [])[0]
            const d = c?.distanceKm ? dist(c.distanceKm) : 0
            return (
              <button key={w.id} type="button" className="ch-recent-row" onClick={() => navigate(`/workouts?date=${w.date}`)}>
                <span className="ch-recent-map">
                  {w.route && w.route.length > 1 ? <RouteTrace route={w.route} width={56} height={44} stroke={2.4} /> : <CardioIcon type={c?.type ?? 'running'} size={20} />}
                </span>
                <span className="ch-recent-text">
                  <strong>{displayActivityName(w.title)}</strong>
                  <span>{new Date(w.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</span>
                </span>
                <span className="ch-recent-stats">
                  {d ? <strong>{d.toFixed(2)} {unit}</strong> : null}
                  <span>{c?.durationMin ? fmtMinSec(c.durationMin) : `${w.durationMin} min`}</span>
                </span>
              </button>
            )
          })}
        </section>
      )}

      <section className="ch-indoor">
        <h2>Indoor & More</h2>
        <div className="ch-indoor-row">
          {INDOOR.map(id => (
            <button key={id} type="button" className="ch-indoor-chip" onClick={() => navigate(`/workouts?live=cardio&activity=${id}`)}>
              <CardioIcon type={id} size={16} /> {findCardio(id).name}
            </button>
          ))}
        </div>
      </section>

      {showGoals && <CardioGoalsSheet initial={goals} onClose={() => setShowGoals(false)} onSaved={load} />}
      {webNotice && createPortal(
        <div className="cgs-overlay" onClick={() => setWebNotice(null)}>
          <div className="ch-notice" role="dialog" aria-modal="true" aria-labelledby="ch-notice-title" onClick={e => e.stopPropagation()}>
            <button type="button" className="cgs-icon-btn ch-notice-x" onClick={() => setWebNotice(null)} aria-label="Close"><X size={18} /></button>
            <Navigation size={26} aria-hidden="true" />
            <h2 id="ch-notice-title">{webNotice === 'update' ? 'Update Jeevan for Live GPS' : 'Live GPS Runs in the iPhone App'}</h2>
            <p>{webNotice === 'update'
              ? 'This version of the iPhone app can’t record GPS sessions yet. Update it to track pace, splits and your route. You can still log a session by hand.'
              : 'Open Jeevan on your iPhone to track pace, splits and your route with GPS. Here you can still log a session by hand.'}</p>
            <button type="button" className="cgs-next" onClick={() => navigate(`/workouts?live=cardio&activity=${activity}`)}>Log It Instead</button>
          </div>
        </div>, document.body)}
    </div>
  )
}
