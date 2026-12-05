import { describe, expect, it } from 'vitest'
import { computeAchievements, newlyEarned, runLevel } from './achievements'
import type { WorkoutSession } from '../db'

const run = (id: string, date: string, km: number, min = km * 6): WorkoutSession => ({
  id, date, type: 'cardio', title: 'Run', durationMin: Math.round(min), exercises: [],
  cardioEntries: [{ type: 'running', durationMin: min, distanceKm: km, source: 'Manual' }], createdAt: '', updatedAt: '',
})
const lift = (id: string, date: string, sets: [number, number, boolean?][], name = 'Bench Press'): WorkoutSession => ({
  id, date, type: 'lifting', title: 'Lift', durationMin: 50, cardioEntries: [],
  exercises: [{ name, sets: sets.map(([weightLbs, reps, isPR]) => ({ weightLbs, reps, isPR })) }], createdAt: '', updatedAt: '',
})
const byId = (ws: WorkoutSession[]) => Object.fromEntries(computeAchievements(ws).badges.map(b => [b.id, b]))

describe('achievements', () => {
  it('awards running milestones by single-run distance', () => {
    const b = byId([run('a', '2026-12-01', 5.1), run('b', '2026-12-02', 10.2)])
    expect(b['run-first'].count).toBe(2)
    expect(b['run-5k'].count).toBe(2)
    expect(b['run-10k']).toMatchObject({ earned: true, count: 1, firstDate: '2026-12-02' })
    expect(b['run-half'].earned).toBe(false)
    expect(b['run-half'].progress?.text).toContain('of 13.1 mi')
  })
  it('levels up by lifetime run distance', () => {
    expect(runLevel(10).level.name).toBe('Spark')
    expect(runLevel(30)).toMatchObject({ level: { name: 'Ember' }, next: { name: 'Flame' } })
    expect(runLevel(30).toNextMi).toBe(70)
  })
  it('counts day streaks and 3-workout weeks', () => {
    const ws = ['2026-11-30', '2026-12-01', '2026-12-02'].map((d, i) => run(`r${i}`, d, 3))
    const b = byId(ws)
    expect(b['streak-3'].earned).toBe(true)
    expect(b['streak-7'].progress?.value).toBe(3)
    expect(b['week-3x'].count).toBe(1)
  })
  it('awards strength badges from PRs and volume', () => {
    const b = byId([lift('l1', '2026-12-01', [[225, 10, true], [225, 10], [225, 10], [225, 10], [225, 5, true]])])
    expect(b['pr-1'].earned).toBe(true)
    expect(b['vol-10k'].earned).toBe(true) // 225×45 = 10,125
  })
  it('spots newly earned badges', () => {
    const before = computeAchievements([run('a', '2026-12-01', 3)]).badges
    const after = computeAchievements([run('a', '2026-12-01', 3), run('b', '2026-12-02', 5)]).badges
    expect(newlyEarned(before, after).map(b => b.id)).toEqual(expect.arrayContaining(['run-first', 'run-5k']))
  })
})
