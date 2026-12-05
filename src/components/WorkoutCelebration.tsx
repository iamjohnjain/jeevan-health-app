import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence } from 'motion/react'
import { toPng } from 'html-to-image'
import { Download, Share2, Check, X, Award, TrendingUp, TrendingDown, Flag, Trophy } from 'lucide-react'
import type { WorkoutSession, CardioEntry } from '../db'
import { sessionCalories } from '../lib/workoutCalories'
import { displayActivityName, findCardio, fmtMinSec, activityFamily, cardioProgress, type ProgressNote, type PastCardio } from '../lib/cardio'
import { getRecentWorkouts } from '../db/workoutStore'
import CardioIcon from './icons/CardioIcon'
import RouteTrace from './RouteTrace'
import BadgeArt from './BadgeArt'
import { computeAchievements, newlyEarned, type BadgeState, type RunLevel } from '../lib/achievements'
import { useUnits } from '../hooks/useUnits'
import Confetti from './Confetti'
import AnimatedOverlay from './motion/AnimatedOverlay'
import AnimatedSheet from './motion/AnimatedSheet'
import './WorkoutCelebration.css'

function formatDuration(min: number): string {
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60), m = min % 60
  return m ? `${h}h ${m}m` : `${h}h`
}

function formatDate(dateStr: string): string {
  return new Date(dateStr + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })
}

interface Props {
  session: WorkoutSession
  onDone: () => void
}

/** The post-save "you did it" moment — a brief confetti burst, then a
    clean, minimal shareable summary card (download or native share).
    Deliberately NOT chaotic: one stat row, a short PR callout, nothing
    the user has to parse. Reads from `session` as saved (its sets'
    `isPR`/`e1rm` were set by annotateExercises() during saveWorkout(),
    so this isn't recomputing PR status independently. */
export default function WorkoutCelebration({ session, onDone }: Props) {
  const [showConfetti, setShowConfetti] = useState(true)
  const [sharing, setSharing] = useState(false)
  const [saved, setSaved] = useState(false)
  // Local mount state, not an immediate onDone() — this is the single
  // biggest "reward" moment in the whole app, so it deserves a real exit
  // animation (the card/overlay animating away) instead of just vanishing
  // the instant Done is tapped. AnimatePresence plays AnimatedOverlay/
  // AnimatedSheet's `exit` transitions once `visible` flips false, then
  // its `onExitComplete` fires the real `onDone` the parent gave us.
  const [visible, setVisible] = useState(true)
  const cardRef = useRef<HTMLDivElement>(null)

  function handleDone() { setVisible(false) }

  const sets = session.exercises.flatMap(e => e.sets.filter(s => !s.isWarmup))
  const totalSets = sets.length
  const totalVolume = sets.reduce((v, s) => v + s.weightLbs * s.reps, 0)
  const prExercises = session.exercises.filter(e => e.sets.some(s => s.isPR)).map(e => e.name)
  // Stats that fit what was done: sets and volume for lifting; time,
  // distance, pace and calories for cardio (heart rate only when a watch
  // measured it); the most telling of each for a mix.
  const { distance } = useUnits()
  const unit: 'mi' | 'km' = distance === 'km' ? 'km' : 'mi'
  const toUnit = (km: number) => (unit === 'mi' ? km / 1.609344 : km)
  const cardio = session.cardioEntries ?? []
  const km = cardio.reduce((n, c) => n + (c.distanceKm ?? 0), 0)
  const cardioMin = cardio.reduce((n, c) => n + (c.durationMin || 0), 0)
  const burn = sessionCalories(session)
  const measuredHr = cardio.find(c => c.avgHeartRate && (c.hrMeasured || c.caloriesSource === 'imported' || c.externalId))?.avgHeartRate
  const main: CardioEntry | undefined = [...cardio].sort((a, b) => (b.durationMin || 0) - (a.durationMin || 0))[0]
  const mainFamily = main ? activityFamily(main.type) : ''
  const ride = mainFamily === 'cycling'
  const elevGain = session.elevationGainM ?? 0
  const noun = totalSets > 0 || !main ? 'Workout'
    : ({ running: 'Run', cycling: 'Ride', walking: 'Walk', hiking: 'Hike' } as Record<string, string>)[mainFamily] ?? 'Cardio'
  const fmtVolume = totalVolume >= 1000 ? `${(totalVolume / 1000).toFixed(1)}k` : totalVolume.toLocaleString()
  const calStat = burn ? { val: burn.kcal.toLocaleString(), label: burn.measured ? 'Calories' : 'Cal · Est.' } : null
  const stats: { val: string; label: string }[] = []
  if (totalSets > 0) {
    stats.push({ val: formatDuration(session.durationMin), label: 'Duration' }, { val: String(totalSets), label: 'Sets' })
    stats.push(cardio.length && calStat ? calStat : { val: fmtVolume, label: 'lbs lifted' })
  } else {
    // The logged cardio time to the second; the session clock otherwise.
    stats.push({ val: fmtMinSec(cardioMin > 0 ? cardioMin : session.durationMin), label: 'Time' })
    if (km > 0) {
      stats.push({ val: toUnit(km).toFixed(2), label: unit === 'mi' ? 'Miles' : 'Km' })
      if (cardioMin > 0) {
        stats.push(ride
          ? { val: (toUnit(km) / (cardioMin / 60)).toFixed(1), label: unit === 'mi' ? 'Avg mph' : 'Avg km/h' }
          : { val: fmtMinSec(cardioMin / toUnit(km)), label: `Pace /${unit}` })
      }
    }
    if (calStat) stats.push(calStat)
    if (measuredHr) stats.push({ val: String(measuredHr), label: 'Avg BPM' })
    if (elevGain >= 1) stats.push({ val: `+${Math.round(unit === 'mi' ? elevGain * 3.28084 : elevGain)}`, label: unit === 'mi' ? 'Elev ft' : 'Elev m' })
  }

  // Splits from a live GPS session: fastest one highlighted.
  const splits = (session.splits ?? []).map((sp, i) => {
    const d = toUnit(sp.distanceKm)
    const full = d >= 0.97
    return {
      key: i,
      label: full ? `${unit === 'mi' ? 'Mile' : 'Km'} ${Math.round(toUnit((session.splits ?? []).slice(0, i + 1).reduce((n, x) => n + x.distanceKm, 0)))}` : `${d.toFixed(2)} ${unit}`,
      value: ride ? `${(d / (sp.durationSec / 3600)).toFixed(1)} ${unit === 'mi' ? 'mph' : 'km/h'}` : `${fmtMinSec(sp.durationSec / 60 / d)} /${unit}`,
      speed: d / sp.durationSec,
      full,
    }
  })
  const fullSplits = splits.filter(sp => sp.full)
  const fastest = fullSplits.length > 1 ? fullSplits.reduce((a, b) => (b.speed > a.speed ? b : a)).key : -1
  const maxSpeed = Math.max(...splits.map(sp => sp.speed), 0)

  // How this compares with earlier sessions of the main activity, and any
  // badges or run level this session just unlocked.
  const [progress, setProgress] = useState<ProgressNote[] | null>(null)
  const [unlocked, setUnlocked] = useState<{ badges: BadgeState[]; level: RunLevel | null }>({ badges: [], level: null })
  useEffect(() => {
    let alive = true
    getRecentWorkouts(100000).then(all => {
      const others = all.filter(w => w.id !== session.id)
      const withThis = others.length === all.length ? [...others, session] : all
      if (main) {
        const fam = activityFamily(main.type)
        const past: PastCardio[] = others
          .flatMap(w => (w.cardioEntries ?? [])
            .filter(c => activityFamily(c.type) === fam && (c.durationMin > 0 || (c.distanceKm ?? 0) > 0))
            .map(c => ({ date: w.date, durationMin: c.durationMin, distanceKm: c.distanceKm })))
        if (alive) setProgress(cardioProgress(main, past, unit))
      }
      const before = computeAchievements(others, unit), after = computeAchievements(withThis, unit)
      if (alive) {
        setUnlocked({
          badges: newlyEarned(before.badges, after.badges).slice(0, 3),
          level: after.level.index > before.level.index ? after.level.level : null,
        })
      }
    }).catch(() => {})
    return () => { alive = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id])

  async function captureCard(): Promise<Blob | null> {
    if (!cardRef.current) return null
    const dataUrl = await toPng(cardRef.current, { pixelRatio: 2 })
    const res = await fetch(dataUrl)
    return res.blob()
  }

  async function handleShare() {
    setSharing(true)
    try {
      const blob = await captureCard()
      if (!blob) return
      const file = new File([blob], 'workout.png', { type: 'image/png' })
      const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean }
      if (nav.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: session.title })
      } else {
        await handleDownload(blob)
      }
    } catch {
      // User cancelled the share sheet, or the browser doesn't support it —
      // either way, falling back to a download keeps this from being a dead end.
      await handleDownload()
    } finally {
      setSharing(false)
    }
  }

  async function handleDownload(preBlob?: Blob) {
    const blob = preBlob ?? await captureCard()
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${session.title.replace(/\s+/g, '-').toLowerCase()}-${session.date}.png`
    a.click()
    URL.revokeObjectURL(url)
    setSaved(true)
    setTimeout(() => setSaved(false), 1800)
  }

  return createPortal(
    <AnimatePresence onExitComplete={onDone}>
      {visible && (
    <AnimatedOverlay className="wc-overlay">
      {showConfetti && <Confetti onDone={() => setShowConfetti(false)} />}

      <button className="wc-close" onClick={handleDone} aria-label="Close">
        <X size={18} />
      </button>

      <AnimatedSheet className="wc-sheet">
        <div className="wc-card" ref={cardRef}>
          <div className="wc-card-header">
            <span className="wc-card-title">{displayActivityName(session.title)}</span>
            <span className="wc-card-date">{formatDate(session.date)}</span>
          </div>

          {session.route && session.route.length > 1 && (
            <div className="wc-route"><RouteTrace route={session.route} width={300} height={150} stroke={4} animate /></div>
          )}

          <div className={`wc-card-stats ${stats.length > 4 ? 'wc-card-stats--grid wc-card-stats--grid3' : stats.length > 3 ? 'wc-card-stats--grid' : ''}`}>
            {stats.map(st => (
              <div key={st.label} className="wc-card-stat">
                <span className="wc-card-stat-val">{st.val}</span>
                <span className="wc-card-stat-label">{st.label}</span>
              </div>
            ))}
          </div>

          {(cardio.length > 1 || (cardio.length > 0 && totalSets > 0)) && (
            <div className="wc-acts">
              {cardio.map((c, i) => {
                const d = c.distanceKm ? toUnit(c.distanceKm) : 0
                return (
                  <div key={i} className="wc-act">
                    <span className="wc-act-icon"><CardioIcon type={c.type} size={15} /></span>
                    <span className="wc-act-name">{displayActivityName(c.name || findCardio(c.type).name)}</span>
                    <span className="wc-act-stats">
                      {[c.durationMin ? fmtMinSec(c.durationMin) : '', d ? `${d.toFixed(2)} ${unit}` : '', d && c.durationMin ? `${fmtMinSec(c.durationMin / d)} /${unit}` : ''].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                )
              })}
            </div>
          )}

          {splits.length > 0 && (
            <div className="wc-splits">
              <span className="wc-progress-label">Splits</span>
              {splits.slice(0, 8).map(sp => (
                <div key={sp.key} className={`wc-split ${sp.key === fastest ? 'wc-split--best' : ''}`}>
                  <span className="wc-split-label">{sp.label}</span>
                  <span className="wc-split-bar" aria-hidden="true"><span style={{ width: `${Math.max(12, Math.round((sp.speed / maxSpeed) * 100))}%` }} /></span>
                  <span className="wc-split-val">{sp.value}</span>
                </div>
              ))}
              {splits.length > 8 && <span className="wc-split-more">+{splits.length - 8} more</span>}
            </div>
          )}

          {(unlocked.level || unlocked.badges.length > 0) && (
            <div className="wc-unlocked">
              <span className="wc-progress-label">Unlocked</span>
              <div className="wc-unlocked-row">
                {unlocked.level && (
                  <div className="wc-unlocked-item">
                    <BadgeArt shape="shield" label={unlocked.level.name} icon="run" colors={unlocked.level.colors} size={64} />
                    <span>Level Up: {unlocked.level.name}</span>
                  </div>
                )}
                {unlocked.badges.slice(0, unlocked.level ? 2 : 3).map(b => (
                  <div key={b.id} className="wc-unlocked-item">
                    <BadgeArt shape={b.shape} label={b.label} icon={b.icon} colors={b.colors} size={64} />
                    <span>{b.title}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {progress && progress.length > 0 && (
            <div className="wc-progress">
              <span className="wc-progress-label">Progress</span>
              {progress.map((n, i) => {
                const Icon = n.kind === 'best' ? Trophy : n.kind === 'down' ? TrendingDown : n.kind === 'first' ? Flag : TrendingUp
                return (
                  <div key={i} className={`wc-progress-row wc-progress-row--${n.kind}`}>
                    <Icon size={14} aria-hidden="true" />
                    <span>{n.text}</span>
                  </div>
                )
              })}
            </div>
          )}

          {prExercises.length > 0 && (
            <div className="wc-card-prs">
              <span className="wc-card-prs-label"><Award size={13} aria-hidden="true" /> New PR</span>
              <span className="wc-card-prs-list">
                {prExercises.slice(0, 3).join(' · ')}
                {prExercises.length > 3 ? ` +${prExercises.length - 3} more` : ''}
              </span>
            </div>
          )}

          <div className="wc-card-brand">Jeevan</div>
        </div>

        <h2 className="wc-headline">{noun} Complete!</h2>

        <div className="wc-actions">
          <button className="wc-action-btn" onClick={() => handleDownload()} disabled={sharing}>
            {saved ? <><Check size={16} /> Saved</> : <><Download size={16} /> Download</>}
          </button>
          <button className="wc-action-btn wc-action-btn--primary" onClick={handleShare} disabled={sharing}>
            <Share2 size={16} /> Share
          </button>
        </div>

        <button className="wc-done-btn" onClick={handleDone}>Done</button>
      </AnimatedSheet>
    </AnimatedOverlay>
      )}
    </AnimatePresence>,
    document.body
  )
}
