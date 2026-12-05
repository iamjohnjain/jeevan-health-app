import type { WorkoutSession, CardioEntry } from '../db'
import { getDB, getSetting } from '../db'
import { saveWorkout, updateWorkout, DISMISSED_IMPORTS_KEY } from '../db/workoutStore'
import { activityFamily, healthActivity, paceMinPerKm } from './cardio'
import { localDateStr } from '../data/config'
import { showToast } from '../utils/toast'

/**
 * Apple Health workouts → Jeevan sessions. The iOS app reads workouts from
 * HealthKit (Apple Watch, or any app that writes to Apple Health — Strava,
 * Peloton, Nike Run Club…) and hands them to the web app; this turns each
 * one into a session the user can see and edit:
 *
 * - Cardio & sports become their own card with the device's time, distance,
 *   heart rate and active calories — or, when the user already logged the
 *   same activity by hand that day, fill in that entry instead of adding a
 *   duplicate.
 * - Strength workouts attach their calories/heart rate to the day's lifting
 *   session, or become an empty lifting session to add exercises to.
 * - Each workout is imported once (its HealthKit id is kept), and one the
 *   user deletes here never comes back.
 */

/** One workout as the iOS app sends it (see HealthKitManager.fetchWorkouts). */
export interface NativeWorkout {
  id: string            // HKWorkout UUID
  activityType: number  // HKWorkoutActivityType raw value
  start: string         // ISO 8601
  end: string
  durationSec: number
  kcal?: number         // active energy
  distanceM?: number
  avgHr?: number
  maxHr?: number
  indoor?: boolean
  sourceName: string    // "Apple Watch", "Strava"…
}

type NewSession = Omit<WorkoutSession, 'id' | 'createdAt' | 'updatedAt'>

export interface ImportPlan {
  create: NewSession[]
  update: { id: string; patch: Partial<WorkoutSession> }[]
}

const keyOf = (w: NativeWorkout) => `hk:${w.id}`
const isRest = (s: WorkoutSession) => s.type === 'cardio' && s.title === 'Rest Day'

/** Pure: what to create/update for a batch, given what's already stored. */
export function planHealthImport(list: NativeWorkout[], existing: WorkoutSession[], dismissed: Set<string>, now = new Date()): ImportPlan {
  const plan: ImportPlan = { create: [], update: [] }
  // Working copy so several workouts in one batch see each other's effects.
  const sessions = existing.map(s => ({ ...s, cardioEntries: [...(s.cardioEntries ?? [])] }))
  const known = new Set<string>()
  for (const s of sessions) {
    if (s.externalId) known.add(s.externalId)
    for (const c of s.cardioEntries) if (c.externalId) known.add(c.externalId)
  }
  const sorted = [...list].sort((a, b) => a.start.localeCompare(b.start))

  for (const w of sorted) {
    const key = keyOf(w)
    const start = new Date(w.start)
    if (known.has(key) || dismissed.has(key)) continue
    if (!isFinite(start.getTime()) || w.durationSec < 60 || new Date(w.end).getTime() > now.getTime() + 5 * 60_000) continue
    known.add(key)

    const date = localDateStr(start)
    const act = healthActivity(w.activityType, w.indoor)
    const durationMin = Math.max(1, Math.round(w.durationSec / 60))
    const kcal = w.kcal != null && w.kcal > 0 ? Math.round(w.kcal) : undefined
    const avgHr = w.avgHr ? Math.round(w.avgHr) : undefined
    const distanceKm = w.distanceM && w.distanceM > 0 ? Math.round(w.distanceM) / 1000 : undefined
    const device = {
      source: 'apple_health' as const, externalId: key, sourceName: w.sourceName,
      avgHeartRate: avgHr, startTime: w.start,
    }
    const measured = kcal != null
      ? { estimatedCalories: kcal, caloriesCalcMethod: 'imported' as const, caloriesConfidence: 'high' as const, caloriesSource: w.sourceName }
      : {}
    const day = sessions.filter(s => s.date === date && !isRest(s))

    if (act.kind === 'strength') {
      const lift = day.find(s => !s.externalId && s.type === 'lifting' && s.exercises.some(e => !e.isBreak))
      if (lift) {
        const patch: Partial<WorkoutSession> = {
          ...device,
          ...(lift.overrideCalories == null ? measured : {}),
          ...(lift.durationMin ? {} : { durationMin }),
        }
        plan.update.push({ id: lift.id, patch })
        Object.assign(lift, patch)
      } else {
        const s: NewSession = { date, type: 'lifting', title: act.name, durationMin, exercises: [], cardioEntries: [], ...measured, ...device }
        plan.create.push(s)
        sessions.push({ ...s, id: `planned-${key}`, createdAt: '', updatedAt: '', cardioEntries: [] })
      }
      continue
    }

    // Entries keep the watch's seconds (32:05); the session shows minutes.
    const exactMin = Math.round((w.durationSec / 60) * 100) / 100
    const entry: CardioEntry = {
      type: act.id, name: act.name, durationMin: exactMin,
      distanceKm, paceMinPerKm: paceMinPerKm(durationMin, distanceKm),
      avgHeartRate: avgHr, maxHeartRate: w.maxHr ? Math.round(w.maxHr) : undefined,
      calories: kcal, caloriesSource: kcal != null ? 'imported' : undefined,
      source: 'Apple Health', sourceName: w.sourceName, externalId: key, startTime: w.start,
    }
    // The same activity typed in by hand that day → fill it in from the
    // device (its numbers are the real ones) instead of a second card.
    const family = activityFamily
    // An entry with a clock time (a Jeevan GPS session) only takes the
    // watch workout it actually overlaps — two runs that day stay two.
    const ws = start.getTime(), we = new Date(w.end).getTime()
    const overlaps = (c: CardioEntry) => {
      const cs = c.startTime ? new Date(c.startTime).getTime() : NaN
      if (!isFinite(cs)) return true
      const ce = cs + (c.durationMin || 0) * 60_000
      return cs <= we + 10 * 60_000 && ws <= ce + 10 * 60_000
    }
    let linked = false
    for (const s of day) {
      if (s.externalId) continue
      const i = s.cardioEntries.findIndex(c => !c.externalId && family(c.type) === family(entry.type) && overlaps(c))
      if (i < 0) continue
      const manual = s.cardioEntries[i]
      s.cardioEntries[i] = {
        ...manual,
        durationMin: entry.durationMin || manual.durationMin,
        distanceKm: entry.distanceKm ?? manual.distanceKm,
        paceMinPerKm: paceMinPerKm(entry.durationMin || manual.durationMin, entry.distanceKm ?? manual.distanceKm),
        avgHeartRate: entry.avgHeartRate ?? manual.avgHeartRate,
        maxHeartRate: entry.maxHeartRate ?? manual.maxHeartRate,
        calories: entry.calories ?? manual.calories,
        caloriesSource: entry.calories != null ? 'imported' : manual.caloriesSource,
        sourceName: w.sourceName, externalId: key, startTime: w.start,
      }
      plan.update.push({ id: s.id, patch: { cardioEntries: [...s.cardioEntries] } })
      linked = true
      break
    }
    if (linked) continue

    const s: NewSession = {
      date, type: 'cardio', cardioSubtype: act.id, title: act.name, durationMin,
      exercises: [], cardioEntries: [entry], ...measured, ...device,
    }
    plan.create.push(s)
    sessions.push({ ...s, id: `planned-${key}`, createdAt: '', updatedAt: '', cardioEntries: [entry] })
  }
  return plan
}

/** Stores a batch from the iOS app. Returns how many workouts it added or
    filled in. */
export async function importHealthWorkouts(list: NativeWorkout[]): Promise<number> {
  if (!list.length) return 0
  const db = await getDB()
  const [existing, dismissed] = await Promise.all([
    db.getAll('workouts'),
    getSetting<string[]>(DISMISSED_IMPORTS_KEY, []),
  ])
  const plan = planHealthImport(list, existing, new Set(dismissed))
  // Several updates can target one session — apply them in order, merged.
  const merged = new Map<string, Partial<WorkoutSession>>()
  for (const u of plan.update) merged.set(u.id, { ...(merged.get(u.id) ?? {}), ...u.patch })
  for (const [id, patch] of merged) await updateWorkout(id, patch, { silent: true })
  for (const s of plan.create) await saveWorkout(s, { silent: true })
  const n = plan.create.length + merged.size
  if (n > 0) showToast(`${n} workout${n === 1 ? '' : 's'} from Apple Health`)
  return n
}

/** Listens for workouts the iOS app hands over (and picks up any that
    arrived before the app finished loading). Returns an unsubscribe. */
export function installHealthWorkoutImport(): () => void {
  let chain: Promise<unknown> = Promise.resolve()
  const run = () => {
    const w = window as unknown as { __jeevanPendingWorkouts?: NativeWorkout[] }
    const list = Array.isArray(w.__jeevanPendingWorkouts) ? w.__jeevanPendingWorkouts : []
    if (!list.length) return
    w.__jeevanPendingWorkouts = []
    chain = chain.then(() => importHealthWorkouts(list)).catch(() => {})
  }
  run()
  window.addEventListener('native-health-workouts', run)
  return () => window.removeEventListener('native-health-workouts', run)
}
