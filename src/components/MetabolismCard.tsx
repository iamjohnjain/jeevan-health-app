import { useCallback, useEffect, useState } from 'react'
import { Flame, Scale, Utensils, Check } from 'lucide-react'
import {
  startCalibration, cancelCalibration, tryCompleteCalibration, getDayRecords,
  applyMeasuredTargets, goalPaceLbsPerWeek, getWeeklyReview, markWeeklyReviewed, updateTdee,
} from '../db/metabolismStore'
import type { MetabolismState } from '../db/metabolismStore'
import type { DayRecord, WeeklyReview, Plateau } from '../lib/metabolism'
import { CALIBRATION_MIN, targetCalories, predictedWeeklyChange, bmi, restingFromTdee } from '../lib/metabolism'
import { minSafeCalories, ACTIVITY_FACTORS } from '../lib/nutritionMath'
import { getProfile } from '../db/profileStore'
import type { ProfileData } from '../db/profileStore'
import { localDateStr, addLocalDays } from '../data/config'
import QuickWeightModal from './QuickWeightModal'
import { AnimatePresence } from 'motion/react'
import './MetabolismCard.css'

const fmt = (n: number) => Math.round(n).toLocaleString()
const dayLetter = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'narrow' })

/** 7-day metabolism check-in on the Meals page: measures real burn from
    logged food + daily weigh-ins, then checks it every week (1 lb = 3,500 cal). */
export default function MetabolismCard({ onLogFood }: {
  /** Open the meal entry form for a given day (Meals page switches to it). */
  onLogFood?: (date: string) => void
} = {}) {
  const [weighDate, setWeighDate] = useState<string | null>(null)
  const today = localDateStr()
  const [state, setState] = useState<MetabolismState | null>(null)
  const [days, setDays] = useState<DayRecord[]>([])
  const [profile, setProfile] = useState<ProfileData | null>(null)
  const [pace, setPace] = useState(0)
  const [weekly, setWeekly] = useState<{ review: WeeklyReview; plateau?: Plateau | null; start: string; end: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [applied, setApplied] = useState(false)

  const load = useCallback(async () => {
    const s = await tryCompleteCalibration(today)
    setState(s)
    setProfile(await getProfile())
    if (s.status === 'calibrating' && s.startDate) setDays(await getDayRecords(s.startDate, addLocalDays(s.startDate, 6)))
    const recent = await getDayRecords(addLocalDays(today, -6), today)
    setPace(await goalPaceLbsPerWeek([...recent].reverse().find(d => d.weightLbs)?.weightLbs))
    setWeekly(await getWeeklyReview(today))
  }, [today])

  useEffect(() => {
    load()
    const on = () => { load() }
    window.addEventListener('jeevan-data-changed', on)
    window.addEventListener('daily-log-updated', on)
    window.addEventListener('native-health-sync-complete', on)
    return () => {
      window.removeEventListener('jeevan-data-changed', on)
      window.removeEventListener('daily-log-updated', on)
      window.removeEventListener('native-health-sync-complete', on)
    }
  }, [load])

  if (!state) return null

  // ── Weekly check (after calibration) ─────────────────────────────────────
  if (state.status === 'calibrated' && state.calibration && weekly) {
    const r = weekly.review
    return (
      <section className={`mb-card mb-card--${r.verdict}`} aria-live="polite">
        <div className="mb-head">
          <span className="mb-icon"><Flame size={18} /></span>
          <div className="mb-head-text">
            <span className="mb-title">Weekly Metabolism Check</span>
            <span className="mb-sub">{weekly.start.slice(5).replace('-', '/')} – {weekly.end.slice(5).replace('-', '/')}</span>
          </div>
        </div>
        {r.verdict !== 'not-enough-data' && (
          <div className="mb-stats">
            <div className="mb-stat"><span className="mb-num">{r.expectedChangeLbs > 0 ? '+' : ''}{r.expectedChangeLbs.toFixed(1)}</span><span className="mb-lbl">Expected lb</span></div>
            <div className="mb-stat"><span className="mb-num">{r.actualChangeLbs > 0 ? '+' : ''}{r.actualChangeLbs.toFixed(1)}</span><span className="mb-lbl">Actual lb</span></div>
            <div className="mb-stat"><span className="mb-num">{fmt(Math.abs(r.deficitPerDay))}</span><span className="mb-lbl">{r.deficitPerDay >= 0 ? 'Deficit' : 'Surplus'}/day</span></div>
          </div>
        )}
        <p className="mb-text">{r.message}</p>
        {weekly.plateau && (
          <div className="mb-plateau">
            <strong>Plateau · {weekly.plateau.weeks} weeks</strong>
            <span>{weekly.plateau.message}</span>
            {weekly.plateau.advice === 'recalculate' && (
              <button type="button" className="mb-secondary" disabled={busy}
                onClick={async () => { setBusy(true); setState(await startCalibration()); setBusy(false) }}>Start New Check-In</button>
            )}
          </div>
        )}
        <div className="mb-actions">
          {r.newTdee && (
            <button type="button" className="mb-primary" disabled={busy} onClick={async () => {
              setBusy(true)
              await updateTdee(r.newTdee!)
              await applyMeasuredTargets(r.newTdee!, pace)
              await markWeeklyReviewed(today)
              setBusy(false); load()
            }}>Update Targets to {fmt(targetCalories(r.newTdee, pace, minSafeCalories(profile?.sex)))} cal</button>
          )}
          <button type="button" className="mb-secondary" onClick={async () => { await markWeeklyReviewed(today); load() }}>
            {r.newTdee ? 'Keep Current' : 'Got It'}
          </button>
        </div>
      </section>
    )
  }

  // ── Results ──────────────────────────────────────────────────────────────
  if (state.status === 'calibrated' && state.calibration && !state.appliedAt) {
    const c = state.calibration
    const target = targetCalories(c.tdee, pace, minSafeCalories(profile?.sex))
    const weekly = predictedWeeklyChange(target, c.tdee)
    const factor = ACTIVITY_FACTORS[profile?.activityLevel ?? 'sedentary'] ?? 1.2
    const heightCm = profile?.heightCm
    const weightLbs = profile?.startWeightKg ? profile.startWeightKg * 2.20462 : undefined
    return (
      <section className="mb-card mb-card--result">
        <div className="mb-head">
          <span className="mb-icon"><Flame size={18} /></span>
          <div className="mb-head-text">
            <span className="mb-title">Your Real Metabolism</span>
            <span className="mb-sub">Measured from {c.loggedDays} days of food and {c.weighIns} weigh-ins</span>
          </div>
        </div>
        <div className="mb-hero">
          <span className="mb-hero-num">{fmt(c.tdee)}</span>
          <span className="mb-hero-lbl">cal/day burned{c.equationTdee ? ` · estimate was ${fmt(c.equationTdee)}` : ''}</span>
        </div>
        <div className="mb-stats">
          <div className="mb-stat"><span className="mb-num">{fmt(restingFromTdee(c.tdee, factor))}</span><span className="mb-lbl">Resting cal</span></div>
          {heightCm && weightLbs ? <div className="mb-stat"><span className="mb-num">{bmi(weightLbs, heightCm)}</span><span className="mb-lbl">BMI</span></div> : null}
          <div className="mb-stat"><span className="mb-num">{c.trendLbsPerWeek > 0 ? '+' : ''}{c.trendLbsPerWeek.toFixed(1)}</span><span className="mb-lbl">lb/week trend</span></div>
        </div>
        {c.warning && <p className="mb-warning">{c.warning}</p>}
        <p className="mb-text">
          {pace === 0
            ? <>To maintain, eat about <strong>{fmt(target)} cal/day</strong>.</>
            : <>Eating <strong>{fmt(target)} cal/day</strong> → about <strong>{weekly > 0 ? '+' : ''}{weekly.toFixed(1)} lb/week</strong>{pace > 0 ? ` (${fmt(c.tdee - target)} cal/day deficit × 7 ÷ 3,500)` : ''}.</>}
        </p>
        <div className="mb-actions">
          <button type="button" className="mb-primary" disabled={busy} onClick={async () => {
            setBusy(true); await applyMeasuredTargets(c.tdee, pace); setApplied(true); setBusy(false); load()
          }}>{applied ? 'Applied' : `Use ${fmt(target)} cal Target`}</button>
          <button type="button" className="mb-secondary" onClick={async () => { await startCalibration(today); load() }}>Redo Check-In</button>
        </div>
      </section>
    )
  }

  // ── In progress ──────────────────────────────────────────────────────────
  if (state.status === 'calibrating' && state.startDate) {
    const dayNum = Math.min(7, Math.round((new Date(today + 'T12:00:00').getTime() - new Date(state.startDate + 'T12:00:00').getTime()) / 86_400_000) + 1)
    const loggedDays = days.filter(d => d.caloriesIn).length
    const weighIns = days.filter(d => d.weightLbs).length
    const todayRec = days.find(d => d.date === today)
    const ended = dayNum >= 7 && today > addLocalDays(state.startDate, 6)
    return (
      <section className="mb-card">
        <div className="mb-head">
          <span className="mb-icon"><Flame size={18} /></span>
          <div className="mb-head-text">
            <span className="mb-title">Metabolism Check-In · Day {dayNum} of 7</span>
            <span className="mb-sub">Log everything you eat and weigh in each morning</span>
          </div>
        </div>
        <div className="mb-days" role="list">
          {days.map(d => (
            <div key={d.date} role="listitem"
              className={`mb-day ${d.date === today ? 'mb-day--today' : ''} ${d.date > today ? 'mb-day--future' : ''} ${d.date < today && (!d.caloriesIn || !d.weightLbs) ? 'mb-day--missed' : ''}`}>
              <span className="mb-day-letter">{dayLetter(d.date)}</span>
              <button type="button" className={`mb-tick ${d.caloriesIn ? 'mb-tick--on' : ''} ${d.date < today && !d.caloriesIn ? 'mb-tick--missed' : ''}`}
                disabled={d.date > today} data-no-press-glow
                aria-label={`${d.caloriesIn ? 'Food logged' : 'Log food'} for ${d.date}`}
                onClick={() => onLogFood?.(d.date)}><Utensils size={11} /></button>
              <button type="button" className={`mb-tick ${d.weightLbs ? 'mb-tick--on' : ''} ${d.date < today && !d.weightLbs ? 'mb-tick--missed' : ''}`}
                disabled={d.date > today} data-no-press-glow
                aria-label={`${d.weightLbs ? 'Weighed in' : 'Log weight'} for ${d.date}`}
                onClick={() => setWeighDate(d.date)}><Scale size={11} /></button>
            </div>
          ))}
        </div>
        {!ended && todayRec && (
          <ul className="mb-todo">
            <li className={todayRec.weightLbs ? 'done' : ''}>{todayRec.weightLbs ? <Check size={14} /> : <Scale size={14} />} Morning weigh-in{todayRec.weightLbs ? ` · ${todayRec.weightLbs} lb` : ' (after the bathroom, before food)'}</li>
            <li className={todayRec.caloriesIn ? 'done' : ''}>{todayRec.caloriesIn ? <Check size={14} /> : <Utensils size={14} />} Log every meal, snack and drink{todayRec.caloriesIn ? ` · ${fmt(todayRec.caloriesIn)} cal so far` : ''}</li>
          </ul>
        )}
        {ended && (
          <p className="mb-warning">
            Not enough data yet — needs food logged on {CALIBRATION_MIN.loggedDays}+ days (you have {loggedDays}) and {CALIBRATION_MIN.weighIns}+ weigh-ins (you have {weighIns}). Keep going, or restart.
          </p>
        )}
        <p className="mb-tip">Tip: weigh food and log cooking oil, sauces and drinks — accurate logs give an accurate burn.</p>
        <div className="mb-actions">
          {ended && <button type="button" className="mb-primary" onClick={async () => { await startCalibration(today); load() }}>Restart Check-In</button>}
          <button type="button" className="mb-secondary" onClick={async () => { await cancelCalibration(); load() }}>Cancel</button>
        </div>
        <AnimatePresence>
          {weighDate && <QuickWeightModal date={weighDate} onClose={() => setWeighDate(null)} onSaved={() => load()} />}
        </AnimatePresence>
      </section>
    )
  }

  // ── Not started ─────────────────────────────────────────────────────────
  if (state.status === 'calibrated' && state.appliedAt) return null
  return (
    <section className="mb-card mb-card--intro">
      <div className="mb-head">
        <span className="mb-icon"><Flame size={18} /></span>
        <div className="mb-head-text">
          <span className="mb-title">Find Your Real Metabolism</span>
          <span className="mb-sub">7-day check-in · more accurate than any formula</span>
        </div>
      </div>
      <p className="mb-text">
        Log everything you eat and weigh in each morning for 7 days. Jeevan then measures how many calories you actually burn and sets your target from it — then re-checks every week.
      </p>
      <div className="mb-actions">
        <button type="button" className="mb-primary" onClick={async () => { await startCalibration(today); load() }}>Start 7-Day Check-In</button>
      </div>
    </section>
  )
}
