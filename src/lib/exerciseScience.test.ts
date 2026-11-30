import { describe, it, expect } from 'vitest'
import {
  hrMax, karvonenTarget, intensityZones, metsToKcalPerMin, metIntensity,
  vo2Walking, vo2Running, walkRunKcal, heartRateKcal, estimate1RM, loadForReps,
  percent1RMForReps, progressionStep, aerobicMinutesProgress,
} from './exerciseScience'

describe('heart rate', () => {
  it('HRmax 208 − 0.7·age', () => { expect(hrMax(30)).toBe(187); expect(hrMax(50)).toBe(173) })
  it('Karvonen target', () => { expect(karvonenTarget(187, 60, 0.5)).toBe(124) }) // 127×0.5+60 = 123.5
  it('zones use HRR when resting HR is known', () => {
    const z = intensityZones(30, 60)
    expect(z.basis).toBe('HRR')
    expect(z.moderate).toMatchObject({ min: 111, max: 135 })
    expect(z.vigorous.min).toBe(136)
  })
  it('zones fall back to %HRmax without resting HR', () => {
    const z = intensityZones(30)
    expect(z.basis).toBe('HRmax')
    expect(z.moderate).toMatchObject({ min: 120, max: 142 })
  })
})

describe('energy expenditure', () => {
  it('METs → kcal/min', () => { expect(metsToKcalPerMin(8, 80)).toBeCloseTo(11.2, 5) })
  it('classifies METs', () => { expect(metIntensity(2)).toBe('light'); expect(metIntensity(4)).toBe('moderate'); expect(metIntensity(8)).toBe('vigorous') })
  it('walking VO₂ at 80 m/min, flat = 11.5', () => { expect(vo2Walking(80)).toBeCloseTo(11.5, 5) })
  it('running VO₂ at 200 m/min, flat = 43.5', () => { expect(vo2Running(200)).toBeCloseTo(43.5, 5) })
  it('5 km in 25 min at 80 kg ≈ 435 kcal (running equation, 12.4 METs)', () => {
    expect(Math.round(walkRunKcal(5, 25, 80))).toBe(435)
  })
  it('Keytel HR kcal differs by sex', () => {
    const m = heartRateKcal(140, 30, 80, 30, 'male')
    const f = heartRateKcal(140, 30, 80, 30, 'female')
    expect(m).toBeGreaterThan(f)
    expect(Math.round(m)).toBe(396)
  })
})

describe('strength', () => {
  it('Epley 1RM', () => { expect(estimate1RM(285, 12)).toBeCloseTo(399, 0) })
  it('Brzycki for low reps', () => { expect(estimate1RM(300, 3)).toBeCloseTo(317.6, 1) })
  it('1 rep is the weight', () => { expect(estimate1RM(315, 1)).toBe(315) })
  it('inverse: load for reps', () => { expect(loadForReps(400, 10)).toBeCloseTo(300, 5) })
  it('%1RM for 10 reps ≈ 75%', () => { expect(percent1RMForReps(10)).toBeCloseTo(0.75, 5) })
})

describe('progression step (2–10% realistic jumps)', () => {
  it('big barbell lift caps at 10 lb', () => { expect(progressionStep(285, 'barbell')).toBe(10) })
  it('moderate barbell lift ~5%', () => { expect(progressionStep(135, 'barbell')).toBe(5) })
  it('light dumbbell gets 2.5 lb, not a 20% jump', () => { expect(progressionStep(25, 'dumbbell')).toBe(2.5) })
  it('heavy dumbbell caps at 5', () => { expect(progressionStep(100, 'dumbbell')).toBe(5) })
  it('bodyweight never adds load', () => { expect(progressionStep(0, 'bodyweight')).toBe(0) })
})

describe('weekly aerobic', () => {
  it('vigorous counts double', () => {
    expect(aerobicMinutesProgress(60, 45)).toEqual({ equivalentMin: 150, pctOfMinimum: 100 })
  })
})
