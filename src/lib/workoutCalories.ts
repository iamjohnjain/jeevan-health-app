import type { WorkoutSession } from '../db'
import { getDB, getSetting, setSetting } from '../db'
import { getProfile } from '../db/profileStore'
import type { BodyStats } from './cardio'
import { localDateStr } from '../data/config'

/**
 * Calories burned in workouts — what the Workouts tab shows, and (only if
 * the user turns it on) what gets added to the day's calorie budget.
 *
 * A session's number comes from, in order: a value the user typed for the
 * whole session, a device reading (Apple Watch via Apple Health), then the
 * cardio entries' own calories (device, typed, or estimated). Lifting with
 * no device reading has no number — a guess there would be noise.
 */

export const COUNT_WORKOUT_CALORIES_KEY = 'count-workout-calories'
export const CALORIE_BUDGET_EVENT = 'calorie-budget-changed'

export interface Burn { kcal: number; measured: boolean }

export function sessionCalories(w: WorkoutSession): Burn | null {
  if (w.overrideCalories != null) return { kcal: Math.round(w.overrideCalories), measured: true }
  let kcal = 0
  let any = false
  let measured = true
  // A device reading for the session as a whole (an imported cardio
  // workout, or a watch strength workout linked to this lifting session).
  if (w.caloriesCalcMethod === 'imported' && w.estimatedCalories != null) {
    kcal += w.estimatedCalories
    any = true
  }
  for (const c of w.cardioEntries ?? []) {
    // The entry an imported session was built from is already counted above.
    if (c.calories == null || (w.externalId && c.externalId === w.externalId)) continue
    kcal += c.calories
    any = true
    if (c.caloriesSource !== 'imported' && c.caloriesSource !== 'manual') measured = false
  }
  if (!any && w.estimatedCalories != null) {
    kcal = w.estimatedCalories
    any = true
    measured = w.caloriesConfidence === 'high'
  }
  return any ? { kcal: Math.round(kcal), measured } : null
}

export interface DayActivity { kcal: number; measured: boolean; minutes: number; sessions: number }

/** Totals for one day's sessions (plans for later days aren't passed in). */
export function dayActivity(sessions: WorkoutSession[]): DayActivity {
  let kcal = 0, minutes = 0, count = 0, measured = true
  for (const w of sessions) {
    if (w.type === 'cardio' && w.title === 'Rest Day' && !(w.cardioEntries?.length)) continue
    count++
    const cardioMin = (w.cardioEntries ?? []).reduce((n, c) => n + (c.durationMin || 0), 0)
    minutes += Math.max(w.durationMin || 0, cardioMin)
    const b = sessionCalories(w)
    if (b) { kcal += b.kcal; if (!b.measured) measured = false }
  }
  return { kcal: Math.round(kcal), measured, minutes: Math.round(minutes), sessions: count }
}

/** Calories burned in workouts on a date (0 for days still ahead). */
export async function getBurnedCalories(date: string): Promise<DayActivity> {
  if (date > localDateStr()) return { kcal: 0, measured: true, minutes: 0, sessions: 0 }
  const db = await getDB()
  return dayActivity(await db.getAllFromIndex('workouts', 'by-date', date))
}

export async function getCountWorkoutCalories(): Promise<boolean> {
  return getSetting<boolean>(COUNT_WORKOUT_CALORIES_KEY, false)
}

export async function setCountWorkoutCalories(on: boolean): Promise<void> {
  await setSetting(COUNT_WORKOUT_CALORIES_KEY, on)
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(CALORIE_BUDGET_EVENT))
}

/** Weight, age and sex for calorie estimates — latest logged or synced
    weight, else the profile's starting weight. */
export async function getBodyStats(): Promise<BodyStats> {
  const db = await getDB()
  const [profile, metrics, logs] = await Promise.all([
    getProfile().catch(() => null),
    db.getAll('health_metrics'),
    db.getAll('daily_logs'),
  ])
  const weights: { date: string; kg: number }[] = [
    ...metrics.filter(m => m.type === 'weight' && m.dataMode !== 'mock').map(m => ({ date: m.date, kg: Number(m.value) })),
    ...logs.filter(l => l.weightKg).map(l => ({ date: l.date, kg: Number(l.weightKg) })),
  ].filter(w => w.kg > 20 && w.kg < 400)
  weights.sort((a, b) => b.date.localeCompare(a.date))
  const weightKg = weights[0]?.kg ?? profile?.startWeightKg ?? 80
  let ageYears: number | undefined
  if (profile?.dob) {
    const dob = new Date(profile.dob + 'T12:00:00')
    const now = new Date()
    ageYears = now.getFullYear() - dob.getFullYear() - (now < new Date(now.getFullYear(), dob.getMonth(), dob.getDate()) ? 1 : 0)
  }
  return { weightKg, ageYears, sex: profile?.sex }
}
