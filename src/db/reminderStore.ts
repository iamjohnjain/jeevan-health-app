import { getDB, getSetting, setSetting } from './index'
import type { NutritionGoals } from './index'
import { DEFAULT_PREFS, learnHabits, buildSchedule } from '../lib/reminders'
import type { ReminderPrefs, Habits, ScheduledReminder } from '../lib/reminders'
import { getMetabolismState } from './metabolismStore'
import { localDateStr, addLocalDays } from '../data/config'
import { isInsideNativeApp } from '../layout/BottomNav'

const KEY = 'reminders.prefs'

export async function getReminderPrefs(): Promise<ReminderPrefs> {
  const p = await getSetting<ReminderPrefs>(KEY, DEFAULT_PREFS)
  return { ...DEFAULT_PREFS, ...p, weighIn: { ...DEFAULT_PREFS.weighIn, ...p.weighIn }, meals: { ...DEFAULT_PREFS.meals, ...p.meals },
    workout: { ...DEFAULT_PREFS.workout, ...p.workout }, eveningWrap: { ...DEFAULT_PREFS.eveningWrap, ...p.eveningWrap },
    weeklySummary: { on: true, ...p.weeklySummary } }
}

export async function saveReminderPrefs(p: ReminderPrefs): Promise<void> {
  await setSetting(KEY, p)
  await syncReminders()
}

/** Habits from the last 60 days of the user's own logging. */
export async function getHabits(): Promise<Habits> {
  const db = await getDB()
  const since = addLocalDays(localDateStr(), -60)
  const [meals, logs, workouts] = await Promise.all([db.getAll('nutrition_entries'), db.getAll('daily_logs'), db.getAll('workouts')])
  return learnHabits({
    mealEntries: meals.filter(m => m.date >= since).map(m => ({ mealType: m.mealType, createdAt: m.createdAt })),
    weighInTimes: logs.filter(l => l.date >= since && l.weightKg && l.updatedAt).map(l => l.updatedAt as string),
    workouts: workouts.filter(w => w.date >= since && w.date <= localDateStr()).map(w => ({ date: w.date, createdAt: (w as { createdAt?: string }).createdAt })),
  })
}

async function todayStatus(today: string) {
  const db = await getDB()
  const [meals, log, workouts, metrics] = await Promise.all([
    db.getAll('nutrition_entries'),
    db.get('daily_logs', today),
    db.getAll('workouts'),
    db.getAll('health_metrics'),
  ])
  const todays = meals.filter(m => m.date === today)
  return {
    weighedIn: !!log?.weightKg || metrics.some(m => m.type === 'weight' && m.date === today && m.dataMode !== 'mock'),
    mealsLogged: [...new Set(todays.map(m => (m.mealType || '').toLowerCase()))],
    workedOut: workouts.some(w => w.date === today && (w.exercises?.some(e => e.sets.some(s => s.reps > 0)) || (w.cardioEntries?.length ?? 0) > 0)),
    caloriesLogged: todays.reduce((n, m) => n + (m.calories || 0), 0),
  }
}

export async function computeSchedule(): Promise<ScheduledReminder[]> {
  const today = localDateStr()
  const now = new Date()
  const [prefs, habits, status, ms, goals] = await Promise.all([
    getReminderPrefs(), getHabits(), todayStatus(today), getMetabolismState(),
    getSetting<NutritionGoals | null>('nutrition-goals', null),
  ])
  return buildSchedule({
    prefs, habits, today, status,
    nowMinutes: now.getHours() * 60 + now.getMinutes(),
    checkInActive: ms.status === 'calibrating',
    calorieTarget: goals?.calories,
  })
}

/** Push the next 7 days of reminders to iOS (replaces any pending ones). */
export async function syncReminders(): Promise<void> {
  if (!isInsideNativeApp()) return
  const w = window as unknown as { webkit?: { messageHandlers?: { jeevanNative?: { postMessage: (m: unknown) => void } } } }
  const bridge = w.webkit?.messageHandlers?.jeevanNative
  if (!bridge) return
  const prefs = await getReminderPrefs()
  const items = prefs.enabled ? await computeSchedule() : []
  bridge.postMessage({ type: 'scheduleReminders', items })
}
