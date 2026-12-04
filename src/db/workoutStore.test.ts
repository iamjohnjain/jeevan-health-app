// Planned workouts: sessions saved on a future date are plans, so every
// "training done" read (PRs, recent sessions, date ranges, counts, streak)
// leaves them out until their day arrives, while the Workouts page's own
// day and week views still show them.
import 'fake-indexeddb/auto'
import { beforeAll, describe, expect, it } from 'vitest'
import type { WorkoutSession } from './index'
import { localDateStr, addLocalDays } from '../data/config'

if (typeof globalThis.localStorage === 'undefined') {
  const store = new Map<string, string>()
  globalThis.localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
    clear: () => { store.clear() },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() { return store.size },
  } as Storage
}

const today = localDateStr()
const yesterday = addLocalDays(today, -1)
const nextWeek = addLocalDays(today, 7)

function lift(id: string, date: string, weightLbs: number, reps: number): WorkoutSession {
  return {
    id, date, type: 'lifting', title: 'Push', durationMin: 0,
    exercises: [{ name: 'Bench Press', sets: [{ weightLbs, reps }] }],
    createdAt: `${today}T08:00:00Z`, updatedAt: `${today}T08:00:00Z`,
  } as WorkoutSession
}

describe('planned (future-dated) workouts', () => {
  let store: typeof import('./workoutStore')

  beforeAll(async () => {
    const db = await import('./index')
    await db.setActiveDbIdentity('planned-workouts-test')
    const d = await db.getDB()
    await d.put('workouts', lift('done-1', yesterday, 185, 5))
    await d.put('workouts', lift('done-2', today, 185, 6))
    // A heavier plan for next week — must not count as lifted yet.
    await d.put('workouts', lift('plan-1', nextWeek, 225, 5))
    store = await import('./workoutStore')
  })

  it('knows a future date is a plan', () => {
    expect(store.isPlannedDate(nextWeek)).toBe(true)
    expect(store.isPlannedDate(today)).toBe(false)
    expect(store.isPlannedDate(yesterday)).toBe(false)
  })

  it('keeps plans out of PRs', async () => {
    const prs = await store.getAllTimePRs()
    expect(prs.get('Bench Press')).toBe(store.estimateOneRM(185, 6))
    const details = await store.getAllTimePRDetails()
    expect(details.get('Bench Press')?.heaviestWeightLbs).toBe(185)
  })

  it('keeps plans out of recent sessions, ranges, counts and the streak', async () => {
    expect((await store.getRecentWorkouts(10)).map(w => w.id).sort()).toEqual(['done-1', 'done-2'])
    expect((await store.getWorkoutsByDateRange(yesterday, addLocalDays(today, 30))).map(w => w.id).sort()).toEqual(['done-1', 'done-2'])
    expect(await store.getWorkoutsCount()).toBe(2)
    expect(await store.getWorkoutDates(30)).not.toContain(nextWeek)
    expect(await store.getCurrentWorkoutStreak()).toBe(2)
  })

  it('still shows plans on their own day and in the week strip', async () => {
    expect((await store.getWorkoutsForDate(nextWeek)).map(w => w.id)).toEqual(['plan-1'])
    const week = await store.getWorkoutsForWeekDates([today, nextWeek])
    expect(week.get(nextWeek)?.map(w => w.id)).toEqual(['plan-1'])
    expect((await store.getWorkoutDateTypes(30)).get(nextWeek)).toBe('lift')
  })

  it('plans a future session from the sessions before it', async () => {
    const last = await store.getLastSessionSets('Bench Press', nextWeek)
    expect(last?.date).toBe(today)
    // …but today's own coaching never looks at next week's plan.
    const forToday = await store.getLastSessionSets('Bench Press', today)
    expect(forToday?.date).toBe(yesterday)
  })
})
