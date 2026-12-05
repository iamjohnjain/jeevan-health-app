import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, X, Heart, Gauge, Route, Timer, Flame, Flag } from 'lucide-react'
import CardioIcon from './icons/CardioIcon'
import { saveCardioGoals, type CardioFocus, type CardioGoals, type GpsActivity } from '../lib/cardioPlan'
import { useUnits } from '../hooks/useUnits'
import { useScrollLock } from '../hooks/useScrollLock'
import './CardioGoalsSheet.css'

const KM_PER_MI = 1.609344

const FOCUS: { id: CardioFocus; title: string; sub: string; Icon: typeof Heart }[] = [
  { id: 'health', title: 'Feel Good & Stay Healthy', sub: 'Steady, enjoyable movement most days', Icon: Heart },
  { id: 'speed', title: 'Get Faster', sub: 'Beat a time over a set distance', Icon: Gauge },
  { id: 'distance', title: 'Go Farther', sub: 'Build up to a longer distance', Icon: Route },
  { id: 'duration', title: 'Go Longer', sub: 'Build up to longer sessions', Icon: Timer },
  { id: 'calories', title: 'Burn Calories', sub: 'Hit a calorie target each session', Icon: Flame },
  { id: 'race', title: 'Train for a Race', sub: 'Peak for a race on a date', Icon: Flag },
]
const ACTIVITIES: { id: GpsActivity; label: string }[] = [
  { id: 'running', label: 'Run' }, { id: 'cycling', label: 'Ride' }, { id: 'walking', label: 'Walk' }, { id: 'hiking', label: 'Hike' },
]
const RACES: { label: string; km: number }[] = [
  { label: '5K', km: 5 }, { label: '10K', km: 10 }, { label: 'Half', km: 21.0975 }, { label: 'Marathon', km: 42.195 },
]

/** Cardio goals in five quick taps — what for, what activity, how often,
    the target, and where you are now. Feeds the suggested session. */
export default function CardioGoalsSheet({ initial, onClose, onSaved }: {
  initial?: CardioGoals | null
  onClose: () => void
  onSaved?: () => void
}) {
  useScrollLock()
  const { distance } = useUnits()
  const mi = distance !== 'km'
  const toKm = (v: number) => (mi ? v * KM_PER_MI : v)
  const unit = mi ? 'mi' : 'km'
  const [step, setStep] = useState(0)
  const [focus, setFocus] = useState<CardioFocus>(initial?.focus ?? 'health')
  const [activity, setActivity] = useState<GpsActivity>(initial?.activity ?? 'running')
  const [days, setDays] = useState(initial?.daysPerWeek ?? 3)
  const [targetKm, setTargetKm] = useState<number | undefined>(initial?.targetDistanceKm ?? 5)
  const [timeMin, setTimeMin] = useState(initial?.targetTimeMin ? String(Math.floor(initial.targetTimeMin)) : '')
  const [timeSec, setTimeSec] = useState(initial?.targetTimeMin ? String(Math.round((initial.targetTimeMin % 1) * 60)).padStart(2, '0') : '')
  const [durationMin, setDurationMin] = useState(initial?.targetDurationMin ?? 45)
  const [calories, setCalories] = useState(initial?.targetCalories ?? 300)
  const [weeklyMin, setWeeklyMin] = useState(initial?.weeklyMinutes ?? 150)
  const [raceDate, setRaceDate] = useState(initial?.raceDate ?? '')
  const [currentKm, setCurrentKm] = useState<number | undefined>(initial?.currentDistanceKm)
  const [saving, setSaving] = useState(false)

  const ride = activity === 'cycling'
  const currentChoices = ride ? [5, 10, 20, 30] : activity === 'hiking' ? [2, 4, 6, 10] : [1, 2, 3, 5, 8]
  const steps = ['Goal', 'Activity', 'Days', 'Target', 'Today']
  const last = step === steps.length - 1

  async function save() {
    setSaving(true)
    const t = (timeMin ? parseInt(timeMin, 10) : 0) + (timeSec ? Math.min(59, parseInt(timeSec, 10)) / 60 : 0)
    await saveCardioGoals({
      focus, activity, daysPerWeek: days,
      targetDistanceKm: focus === 'speed' || focus === 'distance' || focus === 'race' ? targetKm : undefined,
      targetTimeMin: focus === 'speed' && t > 0 ? t : undefined,
      targetDurationMin: focus === 'duration' ? durationMin : undefined,
      targetCalories: focus === 'calories' ? calories : undefined,
      weeklyMinutes: focus === 'health' ? weeklyMin : undefined,
      raceDate: focus === 'race' && raceDate ? raceDate : undefined,
      currentDistanceKm: currentKm,
    })
    setSaving(false)
    onSaved?.()
    onClose()
  }

  const Chip = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) => (
    <button type="button" className={`cgs-chip ${on ? 'cgs-chip--on' : ''}`} aria-pressed={on} onClick={onClick}>{children}</button>
  )

  return createPortal(
    <div className="cgs-overlay" onClick={onClose}>
      <div className="cgs-sheet" role="dialog" aria-modal="true" aria-label="Cardio goals" onClick={e => e.stopPropagation()}>
        <div className="cgs-head">
          {step > 0
            ? <button type="button" className="cgs-icon-btn" onClick={() => setStep(s => s - 1)} aria-label="Back"><ChevronLeft size={18} /></button>
            : <span className="cgs-icon-btn cgs-icon-btn--ghost" />}
          <div className="cgs-progress" aria-label={`Step ${step + 1} of ${steps.length}`}>
            {steps.map((s, i) => <span key={s} className={`cgs-dot ${i <= step ? 'cgs-dot--on' : ''}`} />)}
          </div>
          <button type="button" className="cgs-icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>

        <div className="cgs-body">
          {step === 0 && (
            <>
              <h2 className="cgs-title">What's Your Cardio Goal?</h2>
              <div className="cgs-options">
                {FOCUS.map(f => (
                  <button key={f.id} type="button" className={`cgs-option ${focus === f.id ? 'cgs-option--on' : ''}`} aria-pressed={focus === f.id} onClick={() => setFocus(f.id)}>
                    <span className="cgs-option-icon"><f.Icon size={18} aria-hidden="true" /></span>
                    <span className="cgs-option-text"><strong>{f.title}</strong><span>{f.sub}</span></span>
                  </button>
                ))}
              </div>
            </>
          )}

          {step === 1 && (
            <>
              <h2 className="cgs-title">What Do You Do Most?</h2>
              <div className="cgs-grid2">
                {ACTIVITIES.map(a => (
                  <button key={a.id} type="button" className={`cgs-tile ${activity === a.id ? 'cgs-tile--on' : ''}`} aria-pressed={activity === a.id} onClick={() => setActivity(a.id)}>
                    <CardioIcon type={a.id} size={28} /><span>{a.label}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <h2 className="cgs-title">How Many Days a Week?</h2>
              <p className="cgs-sub">Counting cardio days only — lifting days are separate.</p>
              <div className="cgs-chips">
                {[2, 3, 4, 5, 6].map(n => <Chip key={n} on={days === n} onClick={() => setDays(n)}>{n} days</Chip>)}
              </div>
            </>
          )}

          {step === 3 && (
            <>
              {focus === 'health' && (<>
                <h2 className="cgs-title">Active Minutes Each Week</h2>
                <p className="cgs-sub">150 minutes a week is the standard health guideline.</p>
                <div className="cgs-chips">{[90, 150, 200, 300].map(n => <Chip key={n} on={weeklyMin === n} onClick={() => setWeeklyMin(n)}>{n} min</Chip>)}</div>
              </>)}
              {(focus === 'speed' || focus === 'distance' || focus === 'race') && (<>
                <h2 className="cgs-title">{focus === 'speed' ? 'Which Distance?' : focus === 'race' ? 'Race Distance' : 'Distance to Reach'}</h2>
                <div className="cgs-chips">
                  {(ride ? [16.09, 40.23, 80.47, 160.93].map(km => ({ label: `${Math.round(mi ? km / KM_PER_MI : km)} ${unit}`, km })) : RACES).map(r => (
                    <Chip key={r.label} on={!!targetKm && Math.abs(targetKm - r.km) < 0.05} onClick={() => setTargetKm(r.km)}>{r.label}</Chip>
                  ))}
                </div>
              </>)}
              {focus === 'speed' && (<>
                <h3 className="cgs-subtitle">Time to Beat</h3>
                <div className="cgs-time">
                  <input inputMode="numeric" value={timeMin} placeholder="25" aria-label="Target minutes" onChange={e => setTimeMin(e.target.value.replace(/\D/g, '').slice(0, 3))} />
                  <span>:</span>
                  <input inputMode="numeric" value={timeSec} placeholder="00" aria-label="Target seconds" onChange={e => setTimeSec(e.target.value.replace(/\D/g, '').slice(0, 2))} />
                  <em>min : sec</em>
                </div>
              </>)}
              {focus === 'race' && (<>
                <h3 className="cgs-subtitle">Race Day</h3>
                <input className="cgs-date" type="date" value={raceDate} onChange={e => setRaceDate(e.target.value)} aria-label="Race date" />
              </>)}
              {focus === 'duration' && (<>
                <h2 className="cgs-title">Session Length to Build To</h2>
                <div className="cgs-chips">{[30, 45, 60, 90].map(n => <Chip key={n} on={durationMin === n} onClick={() => setDurationMin(n)}>{n} min</Chip>)}</div>
              </>)}
              {focus === 'calories' && (<>
                <h2 className="cgs-title">Calories Per Session</h2>
                <p className="cgs-sub">Active calories — what your watch counts, not resting burn.</p>
                <div className="cgs-chips">{[200, 300, 400, 500].map(n => <Chip key={n} on={calories === n} onClick={() => setCalories(n)}>{n} cal</Chip>)}</div>
              </>)}
            </>
          )}

          {step === 4 && (
            <>
              <h2 className="cgs-title">What's Comfortable Right Now?</h2>
              <p className="cgs-sub">One easy {ride ? 'ride' : activity === 'hiking' ? 'hike' : activity === 'walking' ? 'walk' : 'run'}, no stopping. Your history takes over once you've logged a few.</p>
              <div className="cgs-chips">
                {currentChoices.map(n => (
                  <Chip key={n} on={!!currentKm && Math.abs(currentKm - toKm(n)) < 0.05} onClick={() => setCurrentKm(toKm(n))}>{n} {unit}</Chip>
                ))}
                <Chip on={currentKm == null} onClick={() => setCurrentKm(undefined)}>Not Sure</Chip>
              </div>
            </>
          )}
        </div>

        <div className="cgs-foot">
          <button type="button" className="cgs-next" disabled={saving}
            onClick={() => (last ? void save() : setStep(s => s + 1))}>
            {last ? (saving ? 'Saving…' : 'Save Goals') : 'Continue'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
