import { describe, it, expect } from 'vitest'
import { typicalTime, learnHabits, buildSchedule, DEFAULT_PREFS, type Habits, type TodayStatus } from './reminders'

const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00`).toISOString()

describe('typicalTime', () => {
  it('median rounded to 15 min', () => {
    expect(typicalTime([at('2026-11-01', '07:05'), at('2026-11-02', '07:20'), at('2026-11-03', '07:40')], '06:00')).toBe('07:15')
  })
  it('falls back with < 3 samples', () => { expect(typicalTime([at('2026-11-01', '09:00')], '07:30')).toBe('07:30') })
})

describe('learnHabits', () => {
  it('learns meal times (15 min early) and training weekdays', () => {
    const lunch = ['2026-11-02', '2026-11-03', '2026-11-04'].map(d => ({ mealType: 'lunch', createdAt: at(d, '13:00') }))
    const h = learnHabits({
      mealEntries: lunch,
      weighInTimes: [],
      workouts: [{ date: '2026-11-02' }, { date: '2026-11-09' }, { date: '2026-11-04' }], // Mon ×2, Wed ×1
    })
    expect(h.mealTimes.find(m => m.label === 'lunch')!.time).toBe('12:45')
    expect(h.workoutDays).toEqual([1])
    expect(h.weighInTime).toBe('07:30')
  })
})

const habits: Habits = {
  weighInTime: '07:30',
  mealTimes: [{ label: 'breakfast', time: '07:45' }, { label: 'lunch', time: '12:15' }, { label: 'dinner', time: '18:15' }],
  workoutDays: [1, 3, 5],
  workoutTime: '17:00',
}
const none: TodayStatus = { weighedIn: false, mealsLogged: [], workedOut: false, caloriesLogged: 0 }
const on = { ...DEFAULT_PREFS, enabled: true }

describe('buildSchedule', () => {
  it('nothing when reminders are off', () => {
    expect(buildSchedule({ prefs: DEFAULT_PREFS, habits, today: '2026-11-30', nowMinutes: 0, status: none, checkInActive: false })).toEqual([])
  })
  it('skips what is already done today and what has passed', () => {
    const s = buildSchedule({ prefs: on, habits, today: '2026-11-30', nowMinutes: 10 * 60, days: 1, checkInActive: false,
      status: { weighedIn: true, mealsLogged: ['breakfast'], workedOut: false, caloriesLogged: 500 }, calorieTarget: 2000 })
    const ids = s.map(r => r.id)
    expect(ids).not.toContain('weigh.2026-11-30')
    expect(ids).not.toContain('meal-breakfast.2026-11-30')
    expect(ids).toContain('meal-lunch.2026-11-30')
    expect(ids).toContain('workout.2026-11-30') // Monday
  })
  it('skips the evening wrap when the day is mostly logged (outside check-in)', () => {
    const s = buildSchedule({ prefs: on, habits, today: '2026-11-30', nowMinutes: 19 * 60, days: 1, checkInActive: false,
      status: { ...none, caloriesLogged: 1800 }, calorieTarget: 2000 })
    expect(s.map(r => r.id)).not.toContain('wrap.2026-11-30')
  })
  it('during the check-in, always nudges to finish the log', () => {
    const s = buildSchedule({ prefs: { ...on, eveningWrap: { on: false } }, habits, today: '2026-11-30', nowMinutes: 19 * 60, days: 1, checkInActive: true,
      status: { ...none, caloriesLogged: 1800 }, calorieTarget: 2000 })
    expect(s.find(r => r.id === 'wrap.2026-11-30')!.title).toMatch(/Finish/)
  })
  it('stays under the iOS pending-notification limit', () => {
    expect(buildSchedule({ prefs: on, habits, today: '2026-11-30', nowMinutes: 0, status: none, checkInActive: true, days: 30 }).length).toBeLessThanOrEqual(60)
  })
  it('Monday weekly summary at 9am', () => {
    const s = buildSchedule({ prefs: on, habits, today: '2026-11-29', nowMinutes: 0, status: none, checkInActive: false, days: 2 })
    expect(s.find(r => r.id === 'weekly.2026-11-30')!.fireAt).toBe('2026-11-30T09:00')
    expect(s.some(r => r.id === 'weekly.2026-11-29')).toBe(false)
  })
})
