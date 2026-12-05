import { describe, expect, it } from 'vitest'
import { planHealthImport, type NativeWorkout } from './healthWorkouts'
import type { WorkoutSession } from '../db'

const now = new Date('2026-12-04T20:00:00')
const run: NativeWorkout = {
  id: 'AAA', activityType: 37, start: '2026-12-03T07:00:00', end: '2026-12-03T07:32:00',
  durationSec: 1920, kcal: 412.6, distanceM: 5210, avgHr: 151.4, indoor: false, sourceName: 'Apple Watch',
}
const lift: NativeWorkout = {
  id: 'BBB', activityType: 50, start: '2026-12-03T18:00:00', end: '2026-12-03T19:00:00',
  durationSec: 3600, kcal: 280, avgHr: 118, sourceName: 'Apple Watch',
}
const session = (o: Partial<WorkoutSession>): WorkoutSession => ({
  id: 's1', date: '2026-12-03', type: 'lifting', title: 'Push Day', durationMin: 0,
  exercises: [{ name: 'Bench Press', sets: [{ weightLbs: 185, reps: 8 }] }], cardioEntries: [],
  createdAt: '', updatedAt: '', ...o,
})

describe('Apple Health workout import', () => {
  it('turns a run into its own cardio session with device numbers', () => {
    const p = planHealthImport([run], [], new Set(), now)
    expect(p.update).toEqual([])
    expect(p.create).toHaveLength(1)
    const s = p.create[0]
    expect(s).toMatchObject({
      date: '2026-12-03', type: 'cardio', title: 'Outdoor Run', durationMin: 32,
      externalId: 'hk:AAA', source: 'apple_health', sourceName: 'Apple Watch',
      estimatedCalories: 413, caloriesCalcMethod: 'imported', avgHeartRate: 151,
    })
    expect(s.cardioEntries?.[0]).toMatchObject({ type: 'running', distanceKm: 5.21, calories: 413, caloriesSource: 'imported' })
  })

  it('links a GPS session only to the watch workout it overlaps', () => {
    const gps = (startTime: string) => session({
      id: 'g', type: 'cardio', title: 'Morning Run', exercises: [], liveId: 'x',
      cardioEntries: [{ type: 'running', durationMin: 31, distanceKm: 5.1, source: 'Jeevan GPS', startTime }],
    })
    const same = planHealthImport([run], [gps('2026-12-03T07:00:30')], new Set(), now)
    expect(same.create).toHaveLength(0)
    expect(same.update[0].patch.cardioEntries?.[0]).toMatchObject({ distanceKm: 5.21, externalId: 'hk:AAA' })
    const evening = planHealthImport([run], [gps('2026-12-03T18:30:00')], new Set(), now)
    expect(evening.update).toHaveLength(0)
    expect(evening.create).toHaveLength(1)
  })

  it('never imports the same workout twice, or one the user deleted', () => {
    const existing = [session({ id: 'r', type: 'cardio', exercises: [], externalId: 'hk:AAA' })]
    expect(planHealthImport([run], existing, new Set(), now).create).toHaveLength(0)
    expect(planHealthImport([run], [], new Set(['hk:AAA']), now).create).toHaveLength(0)
  })

  it('fills in a run the user already logged by hand instead of duplicating it', () => {
    const manual = session({ id: 'm', type: 'cardio', exercises: [], title: 'Running',
      cardioEntries: [{ type: 'treadmill', durationMin: 30, calories: 300, caloriesSource: 'estimated', source: 'Manual' }] })
    const p = planHealthImport([run], [manual], new Set(), now)
    expect(p.create).toHaveLength(0)
    expect(p.update).toHaveLength(1)
    expect(p.update[0].patch.cardioEntries?.[0]).toMatchObject({ durationMin: 32, calories: 413, caloriesSource: 'imported', externalId: 'hk:AAA' })
  })

  it('attaches watch strength calories to the day\'s lifting session', () => {
    const p = planHealthImport([lift], [session({})], new Set(), now)
    expect(p.create).toHaveLength(0)
    expect(p.update[0]).toMatchObject({ id: 's1', patch: { externalId: 'hk:BBB', estimatedCalories: 280, caloriesCalcMethod: 'imported', durationMin: 60 } })
  })

  it('makes an empty lifting session when nothing was logged by hand', () => {
    const p = planHealthImport([lift], [], new Set(), now)
    expect(p.create[0]).toMatchObject({ type: 'lifting', title: 'Strength Training', exercises: [], estimatedCalories: 280 })
  })

  it('skips sub-minute and future workouts', () => {
    const short = { ...run, id: 'S', durationSec: 30 }
    const future = { ...run, id: 'F', start: '2026-12-05T07:00:00', end: '2026-12-05T07:30:00' }
    expect(planHealthImport([short, future], [], new Set(), now).create).toHaveLength(0)
  })
})
