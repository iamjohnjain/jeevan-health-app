import { describe, expect, it } from 'vitest'
import { estimateCardioCalories, findCardio, healthActivity, isCardioName, withCalories, fmtMinSec } from './cardio'
import { sessionCalories, dayActivity } from './workoutCalories'
import type { WorkoutSession } from '../db'

const body = { weightKg: 90, ageYears: 30, sex: 'male' }

describe('cardio catalog', () => {
  it('finds activities by name, id or common alias', () => {
    expect(findCardio('Stair Climber').id).toBe('stairmaster')
    expect(findCardio('Stationary Bike').id).toBe('indoor-cycling')
    expect(findCardio('treadmill').id).toBe('treadmill')
    expect(findCardio('Underwater Basket Weaving')).toMatchObject({ id: 'other-cardio', name: 'Underwater Basket Weaving' })
  })
  it('tells cardio names from lifts', () => {
    expect(isCardioName('Running')).toBe(true)
    expect(isCardioName('Stairmaster')).toBe(true)
    expect(isCardioName('Bench Press')).toBe(false)
  })
  it('formats pace', () => { expect(fmtMinSec(8.25)).toBe('8:15') })
})

describe('calorie estimates (active, resting burn removed)', () => {
  it('uses heart rate when there is one', () => {
    const e = estimateCardioCalories({ type: 'stairmaster', durationMin: 30, avgHeartRate: 150 }, body)
    expect(e?.method).toBe('heart-rate')
    expect(e!.kcal).toBeGreaterThan(250)
    expect(e!.kcal).toBeLessThan(500)
  })
  it('uses distance for walks and runs', () => {
    const e = estimateCardioCalories({ type: 'running', durationMin: 30, distanceKm: 5 }, body)
    expect(e?.method).toBe('distance')
    expect(e!.kcal).toBeGreaterThan(300)
    expect(e!.kcal).toBeLessThan(480)
  })
  it('falls back to METs', () => {
    const e = estimateCardioCalories({ type: 'basketball', durationMin: 60 }, body)
    expect(e).toEqual({ kcal: Math.round(((6.5 - 1) * 3.5 * 90) / 200 * 60), method: 'estimated' })
  })
  it('never overwrites device or typed calories', () => {
    const imported = withCalories({ type: 'running', durationMin: 40, calories: 512, caloriesSource: 'imported', source: 'Apple Health' }, body)
    expect(imported.calories).toBe(512)
    const typed = withCalories({ type: 'running', durationMin: 40, calories: 300, caloriesSource: 'manual', source: 'Manual' }, body)
    expect(typed.calories).toBe(300)
    const est = withCalories({ type: 'running', durationMin: 40, source: 'Manual' }, body)
    expect(est.caloriesSource).toBe('estimated')
  })
})

describe('Apple Health activity types', () => {
  it('maps cardio, sports and strength', () => {
    expect(healthActivity(37, false)).toEqual({ kind: 'cardio', id: 'running', name: 'Outdoor Run' })
    expect(healthActivity(37, true)).toEqual({ kind: 'cardio', id: 'treadmill', name: 'Indoor Run' })
    expect(healthActivity(44)).toMatchObject({ kind: 'cardio', id: 'stairmaster' })
    expect(healthActivity(6)).toMatchObject({ kind: 'cardio', id: 'basketball' })
    expect(healthActivity(50)).toMatchObject({ kind: 'strength' })
    expect(healthActivity(9999)).toMatchObject({ kind: 'cardio', name: 'Workout' })
  })
})

const base = (o: Partial<WorkoutSession>): WorkoutSession => ({
  id: 'x', date: '2026-12-01', type: 'cardio', title: 'Run', durationMin: 30, exercises: [], cardioEntries: [],
  createdAt: '', updatedAt: '', ...o,
})

describe('workout calories', () => {
  it('counts an imported session once', () => {
    const w = base({
      externalId: 'hk:1', estimatedCalories: 400, caloriesCalcMethod: 'imported',
      cardioEntries: [{ type: 'running', durationMin: 30, calories: 400, caloriesSource: 'imported', source: 'Apple Health', externalId: 'hk:1' }],
    })
    expect(sessionCalories(w)).toEqual({ kcal: 400, measured: true })
  })
  it('adds watch strength calories and a separate treadmill entry', () => {
    const w = base({
      type: 'lifting', externalId: 'hk:2', estimatedCalories: 250, caloriesCalcMethod: 'imported',
      cardioEntries: [{ type: 'treadmill', durationMin: 15, calories: 150, caloriesSource: 'estimated', source: 'Manual' }],
    })
    expect(sessionCalories(w)).toEqual({ kcal: 400, measured: false })
  })
  it('has no number for lifting without a device reading', () => {
    expect(sessionCalories(base({ type: 'lifting' }))).toBeNull()
  })
  it('totals a day and skips rest days', () => {
    const d = dayActivity([
      base({ id: 'a', durationMin: 30, cardioEntries: [{ type: 'running', durationMin: 30, calories: 300, caloriesSource: 'imported', source: 'x' }] }),
      base({ id: 'b', title: 'Rest Day', durationMin: 0 }),
    ])
    expect(d).toEqual({ kcal: 300, measured: true, minutes: 30, sessions: 1 })
  })
})

describe('cardio progress vs past sessions', () => {
  const past = [
    { date: '2026-12-03', durationMin: 32, distanceKm: 3.24 * 1.609344 },
    { date: '2026-12-01', durationMin: 30, distanceKm: 3.0 * 1.609344 },
  ]
  it('leads with personal bests', async () => {
    const { cardioProgress } = await import('./cardio')
    const notes = cardioProgress({ type: 'running', durationMin: 25.5, distanceKm: 3.1 * 1.609344 }, past, 'mi')
    expect(notes[0]).toEqual({ kind: 'best', text: 'Fastest pace yet — 8:14 /mi' })
    expect(notes.filter(n => n.kind === 'down')).toHaveLength(1)
  })
  it('names a first session as the baseline', async () => {
    const { cardioProgress } = await import('./cardio')
    expect(cardioProgress({ type: 'stairmaster', durationMin: 20 }, [], 'mi')[0]).toEqual({ kind: 'first', text: 'First Stair Master logged — your baseline to beat.' })
  })
  it('counts treadmill runs with outdoor runs', async () => {
    const { activityFamily } = await import('./cardio')
    expect(activityFamily('treadmill')).toBe(activityFamily('running'))
  })
  it('cleans display names', async () => {
    const { displayActivityName } = await import('./cardio')
    expect(displayActivityName('StairMaster')).toBe('Stair Master')
    expect(displayActivityName('push day')).toBe('Push Day')
    expect(displayActivityName('HIIT')).toBe('HIIT')
  })
})
