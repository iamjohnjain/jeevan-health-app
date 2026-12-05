import { describe, expect, it } from 'vitest'
import { suggestCardio, type CardioGoals, type PastSession } from './cardioPlan'

const goals = (o: Partial<CardioGoals>): CardioGoals => ({ focus: 'health', activity: 'running', daysPerWeek: 4, updatedAt: '', ...o })
const run = (date: string, min: number, km: number): PastSession => ({ date, type: 'running', durationMin: min, distanceKm: km })
const history = [run('2026-12-01', 30, 5), run('2026-11-28', 32, 5), run('2026-11-25', 28, 4.6)]

describe('suggested cardio session', () => {
  it('suggests an easy base session without goals', () => {
    const s = suggestCardio(null, history, '2026-12-03')
    expect(s.kind).toBe('easy')
    expect(s.target.distanceKm).toBeCloseTo(5, 1)
    expect(s.paceMinPerKm![0]).toBeGreaterThan(6) // easier than ~6:00/km recent pace
  })
  it('backs off the day after a big session', () => {
    const s = suggestCardio(goals({ focus: 'distance', targetDistanceKm: 21.1 }), [run('2026-12-02', 70, 10), ...history], '2026-12-03')
    expect(s.kind).toBe('recovery')
  })
  it('builds the weekend long run ~10% past the recent longest', () => {
    const s = suggestCardio(goals({ focus: 'distance', targetDistanceKm: 21.1 }), [run('2026-11-29', 55, 8), ...history], '2026-12-05')
    expect(s.kind).toBe('long')
    expect(s.target.distanceKm).toBeCloseTo(8.8, 1)
  })
  it('alternates intervals and tempo for speed', () => {
    const g = goals({ focus: 'speed', targetDistanceKm: 5, targetTimeMin: 25 })
    const s = suggestCardio(g, history, '2026-12-01')
    expect(['intervals', 'tempo']).toContain(s.kind)
    expect(s.structure).toBeTruthy()
  })
  it('keeps a run goal\'s numbers off a ride', () => {
    const g = goals({ focus: 'distance', targetDistanceKm: 21.1, currentDistanceKm: 3.2 })
    const s = suggestCardio(g, [], '2026-12-05', 'cycling')
    expect(s.activity).toBe('cycling')
    expect(s.paceMinPerKm).toBeUndefined()
    expect(s.speedKmh).toBeTruthy()
    expect(s.target.distanceKm ?? 99).toBeGreaterThan(10) // a ride, not a 3 km jog
  })
  it('sizes a calorie session by the goal', () => {
    const s = suggestCardio(goals({ focus: 'calories', targetCalories: 400 }), history, '2026-12-03')
    expect(s).toMatchObject({ kind: 'calorie', target: { calories: 400 }, title: '400-Calorie Run' })
  })
  it('splits the weekly minutes for general health', () => {
    const s = suggestCardio(goals({ focus: 'health', weeklyMinutes: 150, daysPerWeek: 3 }), [], '2026-11-30')
    expect(s.target.durationMin).toBe(50)
  })
  it('uses speed (not pace) for rides', () => {
    const s = suggestCardio(goals({ activity: 'cycling' }), [], '2026-12-03', 'cycling')
    expect(s.speedKmh).toBeTruthy()
    expect(s.paceMinPerKm).toBeUndefined()
  })
})
