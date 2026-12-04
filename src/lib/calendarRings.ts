import { getDB, getSetting } from '../db'
import type { RingId } from './ringConfig'

/** Per-day fill (0–1) of each Daily Goals ring, for the date-picker calendar.
    Days where no ring moved at all are left out entirely. */
export async function getDayRings(calorieGoal: number): Promise<Map<string, Record<RingId, number>>> {
  const db = await getDB()
  const [metrics, logs, meals, stepGoal] = await Promise.all([
    db.getAll('health_metrics'),
    db.getAll('daily_logs'),
    db.getAll('nutrition_entries'),
    getSetting<number>('step-goal', 10_000),
  ])
  const out = new Map<string, Record<RingId, number>>()
  const day = (d: string) => {
    let r = out.get(d)
    if (!r) { r = { weight: 0, steps: 0, calories: 0 }; out.set(d, r) }
    return r
  }
  const clamp = (n: number) => Math.max(0, Math.min(1, n))
  for (const m of metrics) {
    if (m.dataMode === 'mock' || typeof m.value !== 'number') continue
    if (m.type === 'weight' && m.value > 0) day(m.date).weight = 1
    else if (m.type === 'steps' && m.value > 0 && stepGoal > 0) day(m.date).steps = Math.max(day(m.date).steps, clamp(m.value / stepGoal))
  }
  for (const l of logs) if (l.weightKg) day(l.date).weight = 1
  const cals = new Map<string, number>()
  for (const e of meals) cals.set(e.date, (cals.get(e.date) ?? 0) + (e.calories || 0))
  for (const [d, c] of cals) if (c > 0 && calorieGoal > 0) day(d).calories = clamp(c / calorieGoal)
  for (const [d, r] of out) if (!r.weight && !r.steps && !r.calories) out.delete(d)
  return out
}
