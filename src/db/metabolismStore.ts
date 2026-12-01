import { getDB, getSetting, setSetting } from './index'
import type { NutritionGoals } from './index'
import type { Calibration, DayRecord } from '../lib/metabolism'
import { calibrateTdee, reviewWeek, detectPlateau, targetCalories } from '../lib/metabolism'
import { maintenanceCalories, minSafeCalories, rebalanceMacros } from '../lib/nutritionMath'
import { getProfile } from './profileStore'
import { localDateStr, addLocalDays } from '../data/config'

const KEY = 'metabolism.state'
const LB_PER_KG = 2.20462

export interface MetabolismState {
  status: 'idle' | 'calibrating' | 'calibrated'
  /** First day of the 7-day check-in. */
  startDate?: string
  /** Most recent measured result. */
  calibration?: Calibration & { measuredAt: string; equationTdee?: number }
  /** When the measured targets were applied to nutrition goals. */
  appliedAt?: string
  /** Last weekly review shown, so it isn't repeated. */
  lastReviewDate?: string
}

export async function getMetabolismState(): Promise<MetabolismState> {
  return getSetting<MetabolismState>(KEY, { status: 'idle' })
}

export async function saveMetabolismState(s: MetabolismState): Promise<void> {
  await setSetting(KEY, s)
}

export async function startCalibration(startDate = localDateStr()): Promise<MetabolismState> {
  const prev = await getMetabolismState()
  const next: MetabolismState = { ...prev, status: 'calibrating', startDate }
  await saveMetabolismState(next)
  return next
}

export async function cancelCalibration(): Promise<MetabolismState> {
  const prev = await getMetabolismState()
  const next: MetabolismState = { ...prev, status: prev.calibration ? 'calibrated' : 'idle', startDate: undefined }
  await saveMetabolismState(next)
  return next
}

/**
 * One record per calendar day in [start, end]: total calories eaten (meal
 * entries, falling back to the daily log's manual total) and the morning
 * weight (daily log, falling back to an Apple Health / smart-scale reading).
 */
export async function getDayRecords(start: string, end: string): Promise<DayRecord[]> {
  const db = await getDB()
  const [entries, logs, metrics] = await Promise.all([
    db.getAll('nutrition_entries'),
    db.getAll('daily_logs'),
    db.getAll('health_metrics'),
  ])
  const cal = new Map<string, number>()
  for (const e of entries) if (e.date >= start && e.date <= end) cal.set(e.date, (cal.get(e.date) ?? 0) + (e.calories || 0))
  const logByDate = new Map(logs.filter(l => l.date >= start && l.date <= end).map(l => [l.date, l]))
  const hkWeight = new Map<string, number>()
  for (const m of metrics) {
    if (m.type === 'weight' && m.dataMode !== 'mock' && m.date >= start && m.date <= end) hkWeight.set(m.date, Number(m.value))
  }
  const out: DayRecord[] = []
  for (let d = start; d <= end; d = addLocalDays(d, 1)) {
    const log = logByDate.get(d)
    const caloriesIn = cal.get(d) || log?.caloriesIn || undefined
    const kg = log?.weightKg ?? hkWeight.get(d)
    out.push({ date: d, caloriesIn, weightLbs: kg ? +(kg * LB_PER_KG).toFixed(1) : undefined })
  }
  return out
}

/** Equation-based estimate (Mifflin-St Jeor × activity) — used only as a sanity check. */
export async function equationTdee(): Promise<number | undefined> {
  const p = await getProfile()
  const lbs = p?.startWeightKg ? p.startWeightKg * LB_PER_KG : undefined
  if (!p || !lbs) return undefined
  return maintenanceCalories({
    sex: p.sex, dob: p.dob, heightCm: p.heightCm, currentWeightLbs: lbs,
    goalWeightLbs: p.goalWeightKg ? p.goalWeightKg * LB_PER_KG : lbs,
    activityLevel: p.activityLevel,
  })
}

/** Weekly pace from the profile goal (lbs/week; positive = lose). */
export async function goalPaceLbsPerWeek(currentLbs?: number): Promise<number> {
  const p = await getProfile()
  if (!p?.goalWeightKg) return 0
  const goal = p.goalWeightKg * LB_PER_KG
  const cur = currentLbs ?? (p.startWeightKg ? p.startWeightKg * LB_PER_KG : goal)
  const diff = cur - goal
  if (Math.abs(diff) < 1) return 0
  if (p.goalDate) {
    const weeks = Math.max(1, (new Date(p.goalDate + 'T12:00:00').getTime() - Date.now()) / (7 * 86_400_000))
    const pace = diff / weeks
    return Math.max(-1, Math.min(2, +pace.toFixed(2))) // keep it realistic
  }
  return diff > 0 ? 1 : -0.5
}

/** Finish the check-in if 7 days have passed and the data is good enough. */
export async function tryCompleteCalibration(today = localDateStr()): Promise<MetabolismState> {
  const s = await getMetabolismState()
  if (s.status !== 'calibrating' || !s.startDate) return s
  const end = addLocalDays(s.startDate, 6)
  if (today <= end) return s
  const eq = await equationTdee()
  const result = calibrateTdee(await getDayRecords(s.startDate, end), eq)
  if (!result) return s
  const next: MetabolismState = { ...s, status: 'calibrated', calibration: { ...result, measuredAt: today, equationTdee: eq } }
  await saveMetabolismState(next)
  return next
}

/** Write the measured burn + goal pace into the user's calorie target. */
export async function applyMeasuredTargets(tdee: number, paceLbsPerWeek: number): Promise<NutritionGoals> {
  const p = await getProfile()
  const goals = await getSetting<NutritionGoals | null>('nutrition-goals', null)
  const calories = targetCalories(tdee, paceLbsPerWeek, minSafeCalories(p?.sex))
  const base = goals ?? { calories, proteinG: 160, carbsG: 220, fatG: 70, waterMl: 3785, macroFirstMode: false }
  const next: NutritionGoals = { ...base, ...rebalanceMacros(base, 'calories', calories) }
  await setSetting('nutrition-goals', next)
  const s = await getMetabolismState()
  await saveMetabolismState({ ...s, appliedAt: localDateStr() })
  window.dispatchEvent(new CustomEvent('jeevan-data-changed'))
  return next
}

/** The weekly check for the most recent full week, once per week after calibration. */
export async function getWeeklyReview(today = localDateStr()) {
  const s = await getMetabolismState()
  if (s.status !== 'calibrated' || !s.calibration) return null
  const since = s.lastReviewDate ?? s.appliedAt ?? s.calibration.measuredAt
  if (addLocalDays(since, 7) > today) return null
  const end = addLocalDays(today, -1)
  const start = addLocalDays(end, -6)
  const days = await getDayRecords(start, end)
  const lastW = [...days].reverse().find(d => d.weightLbs)?.weightLbs
  const pace = await goalPaceLbsPerWeek(lastW)
  const long = await getDayRecords(addLocalDays(end, -27), end)
  const since0 = s.appliedAt ?? s.calibration.measuredAt
  const weeksInDeficit = Math.max(0, Math.floor((new Date(end).getTime() - new Date(since0.slice(0, 10)).getTime()) / (7 * 86_400_000)))
  return { review: reviewWeek(days, s.calibration.tdee, pace), plateau: detectPlateau(long, pace, weeksInDeficit), start, end }
}

export async function markWeeklyReviewed(today = localDateStr()): Promise<void> {
  const s = await getMetabolismState()
  await saveMetabolismState({ ...s, lastReviewDate: today })
}

/** Re-measured burn from a weekly review becomes the new baseline. */
export async function updateTdee(newTdee: number): Promise<void> {
  const s = await getMetabolismState()
  if (!s.calibration) return
  await saveMetabolismState({ ...s, calibration: { ...s.calibration, tdee: Math.round(newTdee), measuredAt: localDateStr() } })
}
