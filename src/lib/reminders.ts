/**
 * Smart reminders: times learned from the user's own logging habits, and a
 * rolling 7-day schedule of one-shot notifications that skips anything
 * already done today (weighed in, meal logged, workout done) — so reminders
 * help build the habit without nagging about something finished.
 */

export interface ReminderPrefs {
  enabled: boolean
  weighIn: { on: boolean; time?: string }            // 'HH:MM'; undefined = learned
  meals: { on: boolean; times?: string[] }           // undefined = learned
  workout: { on: boolean; days?: number[]; time?: string } // days: 0=Sun..6=Sat
  /** Evening nudge to finish logging (always during the metabolism check-in). */
  eveningWrap: { on: boolean; time?: string }
  /** Monday-morning nudge that last week's Weekly Wrap is ready. */
  weeklySummary?: { on: boolean }
}

export const DEFAULT_PREFS: ReminderPrefs = {
  enabled: false,
  weighIn: { on: true },
  meals: { on: true },
  workout: { on: true },
  eveningWrap: { on: true },
  weeklySummary: { on: true },
}

export interface Habits {
  weighInTime: string
  mealTimes: { label: string; time: string }[]
  workoutDays: number[]
  workoutTime: string
}

export interface ScheduledReminder {
  id: string
  fireAt: string   // local 'YYYY-MM-DDTHH:MM'
  title: string
  body: string
}

export interface TodayStatus {
  weighedIn: boolean
  /** Meal labels already logged today (lowercase). */
  mealsLogged: string[]
  workedOut: boolean
  caloriesLogged: number
}

const pad = (n: number) => String(n).padStart(2, '0')
export const toHHMM = (minutes: number) => `${pad(Math.floor(minutes / 60) % 24)}:${pad(Math.round(minutes % 60))}`
export const toMinutes = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + (m || 0) }

/** Median minute-of-day, rounded to 15 minutes. */
export function typicalTime(timestamps: string[], fallback: string): string {
  const mins = timestamps
    .map(t => { const d = new Date(t); return isNaN(d.getTime()) ? null : d.getHours() * 60 + d.getMinutes() })
    .filter((m): m is number => m != null)
    .sort((a, b) => a - b)
  if (mins.length < 3) return fallback
  const median = mins[Math.floor(mins.length / 2)]
  return toHHMM(Math.round(median / 15) * 15)
}

const MEAL_DEFAULTS: Record<string, string> = { breakfast: '08:00', lunch: '12:30', dinner: '18:30', snack: '15:30' }

/**
 * Learn habits from history. Reminders fire a little *before* the usual
 * time (meals −15 min, workouts −30 min) so they prompt rather than lag.
 */
export function learnHabits(input: {
  mealEntries: { mealType: string; createdAt: string }[]
  weighInTimes: string[]
  workouts: { date: string; createdAt?: string }[]
}): Habits {
  const byMeal = new Map<string, string[]>()
  for (const e of input.mealEntries) {
    const k = (e.mealType || '').toLowerCase()
    byMeal.set(k, [...(byMeal.get(k) ?? []), e.createdAt])
  }
  const mainMeals = ['breakfast', 'lunch', 'dinner']
  const mealTimes = mainMeals.map(label => {
    const t = typicalTime(byMeal.get(label) ?? [], MEAL_DEFAULTS[label])
    return { label, time: toHHMM(Math.max(0, toMinutes(t) - 15)) }
  })

  // Workout days: weekdays trained at least twice in the history window.
  const dayCounts = new Array(7).fill(0)
  for (const w of input.workouts) dayCounts[new Date(w.date + 'T12:00:00').getDay()]++
  let workoutDays = dayCounts.map((c, d) => (c >= 2 ? d : -1)).filter(d => d >= 0)
  if (workoutDays.length === 0) workoutDays = [1, 3, 5]
  const wt = typicalTime(input.workouts.map(w => w.createdAt ?? '').filter(Boolean), '17:30')

  return {
    weighInTime: typicalTime(input.weighInTimes, '07:30'),
    mealTimes,
    workoutDays,
    workoutTime: toHHMM(Math.max(0, toMinutes(wt) - 30)),
  }
}

const addDays = (date: string, n: number) => {
  const d = new Date(date + 'T12:00:00'); d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/**
 * Next `days` days of one-shot reminders. Today's entries that are already
 * done, or whose time has passed, are skipped. Max ~5/day.
 */
export function buildSchedule(opts: {
  prefs: ReminderPrefs
  habits: Habits
  today: string          // 'YYYY-MM-DD'
  nowMinutes: number     // minutes since midnight
  status: TodayStatus
  checkInActive: boolean
  calorieTarget?: number
  days?: number
}): ScheduledReminder[] {
  const { prefs, habits, today, nowMinutes, status, checkInActive } = opts
  if (!prefs.enabled) return []
  const days = opts.days ?? 7
  const out: ScheduledReminder[] = []
  const push = (date: string, time: string, key: string, title: string, body: string) => {
    if (date === today && toMinutes(time) <= nowMinutes + 1) return
    out.push({ id: `${key}.${date}`, fireAt: `${date}T${time}`, title, body })
  }

  for (let i = 0; i < days; i++) {
    const date = addDays(today, i)
    const isToday = i === 0
    const weekday = new Date(date + 'T12:00:00').getDay()

    if (prefs.weighIn.on && !(isToday && status.weighedIn)) {
      push(date, prefs.weighIn.time ?? habits.weighInTime, 'weigh', 'Morning weigh-in',
        checkInActive ? 'Step on the scale before eating — it powers your metabolism check-in.' : 'Quick weigh-in before breakfast keeps your trend accurate.')
    }

    if (prefs.meals.on) {
      const times = prefs.meals.times?.length
        ? prefs.meals.times.map((t, idx) => ({ label: habits.mealTimes[idx]?.label ?? `meal ${idx + 1}`, time: t }))
        : habits.mealTimes
      for (const m of times) {
        if (isToday && status.mealsLogged.includes(m.label.toLowerCase())) continue
        push(date, m.time, `meal-${m.label.replace(/\s+/g, '-')}`, `Log ${cap(m.label)}`,
          'Snap a photo or add it now — logging as you eat is the most accurate.')
      }
    }

    if (prefs.workout.on && (prefs.workout.days ?? habits.workoutDays).includes(weekday) && !(isToday && status.workedOut)) {
      push(date, prefs.workout.time ?? habits.workoutTime, 'workout', 'Training day',
        'Your session is coming up — open Jeevan to see today\'s plan and targets.')
    }

    if ((prefs.weeklySummary?.on ?? true) && weekday === 1) {
      push(date, '09:00', 'weekly', 'Your Weekly Wrap is ready',
        'See last week\'s workouts, calories, weight trend and your targets for this week.')
    }

    const wrapOn = prefs.eveningWrap.on || checkInActive
    if (wrapOn) {
      const t = prefs.eveningWrap.time ?? '20:30'
      const target = opts.calorieTarget
      const skipToday = isToday && !checkInActive && target != null && status.caloriesLogged >= target * 0.6
      if (!skipToday) {
        push(date, t, 'wrap', checkInActive ? 'Finish today\'s food log' : 'Close out your day',
          checkInActive
            ? 'Add anything you haven\'t logged yet — drinks, snacks, cooking oil. Complete days make your check-in accurate.'
            : 'Anything left to log? A complete day keeps your targets accurate.')
      }
    }
  }
  return out.slice(0, 60) // iOS allows 64 pending
}
