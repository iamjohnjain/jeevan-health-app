import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, Bell, Scale, Utensils, Dumbbell, Moon, CalendarCheck } from 'lucide-react'
import { getReminderPrefs, saveReminderPrefs, getHabits, computeSchedule } from '../db/reminderStore'
import type { ReminderPrefs, Habits, ScheduledReminder } from '../lib/reminders'
import { isInsideNativeApp } from '../layout/BottomNav'
import { Tile } from './Settings'
import './Settings.css'

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const pretty = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return new Date(2000, 0, 1, h, m).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} data-no-press-glow
      className={`rem-switch ${on ? 'rem-switch--on' : ''}`} onClick={() => onChange(!on)}>
      <span className="rem-knob" />
    </button>
  )
}

export default function ReminderSettings() {
  const navigate = useNavigate()
  const [prefs, setPrefs] = useState<ReminderPrefs | null>(null)
  const [habits, setHabits] = useState<Habits | null>(null)
  const [upcoming, setUpcoming] = useState<ScheduledReminder[]>([])
  const native = isInsideNativeApp()

  useEffect(() => { getReminderPrefs().then(setPrefs); getHabits().then(setHabits) }, [])
  useEffect(() => { if (prefs) computeSchedule().then(s => setUpcoming(s.slice(0, 4))) }, [prefs])

  if (!prefs || !habits) return <div className="jset-page" />

  const update = (next: ReminderPrefs) => { setPrefs(next); void saveReminderPrefs(next) }
  const mealTimes = prefs.meals.times ?? habits.mealTimes.map(m => m.time)
  const workoutDays = prefs.workout.days ?? habits.workoutDays

  return (
    <div className="jset-page">
      <header className="jset-title-block">
        <button type="button" className="jset-back" data-no-press-glow onClick={() => navigate('/settings')}>
          <ChevronLeft size={16} /> Settings
        </button>
        <h1 className="page-title">Reminders</h1>
        <p className="jset-subtitle">Timed from your own habits. Anything you've already done today is skipped — no nagging.</p>
      </header>

      <div className="jset-card">
        <div className="jset-row jset-row--static">
          <Tile icon={Bell} />
          <span className="jset-row-text">
            <span className="jset-row-label">Smart Reminders</span>
            <span className="jset-row-desc">{native ? 'iOS will ask for permission the first time' : 'Reminders work in the Jeevan iPhone app'}</span>
          </span>
          <Toggle on={prefs.enabled} label="Smart reminders" onChange={v => update({ ...prefs, enabled: v })} />
        </div>
      </div>

      <section className={`jset-section ${prefs.enabled ? '' : 'rem-disabled'}`} aria-disabled={!prefs.enabled}>
        <h2 className="jset-section-title">What to Remind</h2>
        <div className="jset-card jset-card--rows">
          <div className="jset-row jset-row--static rem-row--stack">
            <div className="rem-row-top">
              <Tile icon={Scale} />
              <span className="jset-row-text">
                <span className="jset-row-label">Morning Weigh-In</span>
                <span className="jset-row-desc">{prefs.weighIn.time ? 'Custom time' : 'From your habits'}</span>
              </span>
              <Toggle on={prefs.weighIn.on} label="Weigh-in reminder" onChange={v => update({ ...prefs, weighIn: { ...prefs.weighIn, on: v } })} />
            </div>
            <div className="rem-under">
              <input type="time" className="rem-time" aria-label="Weigh-in time" value={prefs.weighIn.time ?? habits.weighInTime}
                onChange={e => update({ ...prefs, weighIn: { ...prefs.weighIn, time: e.target.value } })} />
            </div>
          </div>

          <div className="jset-row jset-row--static rem-row--stack">
            <div className="rem-row-top">
              <Tile icon={Utensils} />
              <span className="jset-row-text">
                <span className="jset-row-label">Log Meals</span>
                <span className="jset-row-desc">{prefs.meals.times ? 'Custom times' : 'Just before you usually eat'}</span>
              </span>
              <Toggle on={prefs.meals.on} label="Meal reminders" onChange={v => update({ ...prefs, meals: { ...prefs.meals, on: v } })} />
            </div>
            <div className="rem-chips">
              {habits.mealTimes.map((m, i) => (
                <label key={m.label} className="rem-meal">
                  <span>{m.label.charAt(0).toUpperCase() + m.label.slice(1)}</span>
                  <input type="time" className="rem-time" value={mealTimes[i]} aria-label={`${m.label} reminder time`}
                    onChange={e => { const t = [...mealTimes]; t[i] = e.target.value; update({ ...prefs, meals: { ...prefs.meals, times: t } }) }} />
                </label>
              ))}
            </div>
          </div>

          <div className="jset-row jset-row--static rem-row--stack">
            <div className="rem-row-top">
              <Tile icon={Dumbbell} />
              <span className="jset-row-text">
                <span className="jset-row-label">Training Days</span>
                <span className="jset-row-desc">{prefs.workout.days ? 'Custom days' : 'Days you usually train'}</span>
              </span>
              <Toggle on={prefs.workout.on} label="Workout reminders" onChange={v => update({ ...prefs, workout: { ...prefs.workout, on: v } })} />
            </div>
            <div className="rem-under">
              <input type="time" className="rem-time" aria-label="Workout reminder time" value={prefs.workout.time ?? habits.workoutTime}
                onChange={e => update({ ...prefs, workout: { ...prefs.workout, time: e.target.value } })} />
            </div>
            <div className="rem-days" role="group" aria-label="Training days">
              {DAY_LETTERS.map((d, i) => (
                <button key={i} type="button" data-no-press-glow aria-pressed={workoutDays.includes(i)}
                  className={`rem-day ${workoutDays.includes(i) ? 'rem-day--on' : ''}`}
                  onClick={() => {
                    const next = workoutDays.includes(i) ? workoutDays.filter(x => x !== i) : [...workoutDays, i].sort()
                    update({ ...prefs, workout: { ...prefs.workout, days: next } })
                  }}>{d}</button>
              ))}
            </div>
          </div>

          <div className="jset-row jset-row--static rem-row--stack">
            <div className="rem-row-top">
              <Tile icon={Moon} />
              <span className="jset-row-text">
                <span className="jset-row-label">Evening Wrap-Up</span>
                <span className="jset-row-desc">Only if today's log looks incomplete · always during a metabolism check-in</span>
              </span>
              <Toggle on={prefs.eveningWrap.on} label="Evening wrap-up" onChange={v => update({ ...prefs, eveningWrap: { ...prefs.eveningWrap, on: v } })} />
            </div>
            <div className="rem-under">
              <input type="time" className="rem-time" aria-label="Evening reminder time" value={prefs.eveningWrap.time ?? '20:30'}
                onChange={e => update({ ...prefs, eveningWrap: { ...prefs.eveningWrap, time: e.target.value } })} />
            </div>
          </div>

          <div className="jset-row jset-row--static">
            <Tile icon={CalendarCheck} />
            <span className="jset-row-text">
              <span className="jset-row-label">Weekly Summary</span>
              <span className="jset-row-desc">Monday 9:00 AM · last week's wrap and this week's targets</span>
            </span>
            <Toggle on={prefs.weeklySummary?.on ?? true} label="Weekly summary" onChange={v => update({ ...prefs, weeklySummary: { on: v } })} />
          </div>
        </div>
      </section>

      {prefs.enabled && upcoming.length > 0 && (
        <section className="jset-section">
          <h2 className="jset-section-title">Coming Up</h2>
          <div className="jset-card rem-upcoming">
            {upcoming.map(r => (
              <div key={r.id} className="rem-up">
                <span className="rem-up-when">{new Date(r.fireAt).toLocaleDateString('en-US', { weekday: 'short' })} {pretty(r.fireAt.slice(11))}</span>
                <span className="rem-up-title">{r.title}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
