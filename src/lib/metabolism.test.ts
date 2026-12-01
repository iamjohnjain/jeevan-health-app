import { describe, it, expect } from 'vitest'
import {
  weightSlopePerDay, calibrateTdee, targetCalories, predictedWeeklyChange, reviewWeek, bmi, restingFromTdee,
} from './metabolism'

const week = (intake: number | (number | undefined)[], weights: (number | undefined)[]) =>
  weights.map((w, i) => ({
    date: `2026-11-${String(10 + i).padStart(2, '0')}`,
    caloriesIn: Array.isArray(intake) ? intake[i] : intake,
    weightLbs: w,
  }))

describe('weight trend', () => {
  it('slope of a steady 1 lb/week loss', () => {
    const pts = [0, 1, 2, 3, 4, 5, 6].map(i => ({ date: `2026-11-${10 + i}`, weightLbs: 200 - i / 7 }))
    expect(weightSlopePerDay(pts)! * 7).toBeCloseTo(-1, 5)
  })
  it('noisy water swings still give the underlying trend', () => {
    const noise = [0.8, -0.6, 0.5, -0.9, 0.7, -0.4, 0.2]
    const pts = noise.map((n, i) => ({ date: `2026-11-${10 + i}`, weightLbs: 200 - i * (1 / 7) + n }))
    expect(weightSlopePerDay(pts)! * 7).toBeLessThan(0)
  })
})

describe('calibrateTdee', () => {
  it('measures burn: 2,000/day eaten while losing 1 lb/week → ~2,500 TDEE', () => {
    const c = calibrateTdee(week(2000, [200, 199.86, 199.71, 199.57, 199.43, 199.29, 199.14]))!
    expect(c.tdee).toBeGreaterThan(2480)
    expect(c.tdee).toBeLessThan(2520)
    expect(c.trendLbsPerWeek).toBeCloseTo(-1, 1)
    expect(c.confidence).toBe('high')
  })
  it('stable weight means TDEE equals intake', () => {
    expect(calibrateTdee(week(2400, [180, 180, 180, 180, 180, 180, 180]))!.tdee).toBe(2400)
  })
  it('needs ≥ 5 logged days and ≥ 4 weigh-ins', () => {
    expect(calibrateTdee(week([2000, 2000, 2000, 2000, undefined, undefined, undefined], [200, 199, 199, 198, 198, 197, 197]))).toBeNull()
    expect(calibrateTdee(week(2000, [200, undefined, undefined, 199, undefined, undefined, 198]))).toBeNull()
  })
  it('flags likely under-logging when far below the equation estimate', () => {
    const c = calibrateTdee(week(1200, [200, 200, 200, 200, 200, 200, 200]), 2600)!
    expect(c.warning).toMatch(/unlogged/)
    expect(c.confidence).toBe('low')
  })
})

describe('targets and predictions', () => {
  it('1 lb/week = 500 kcal/day under TDEE', () => { expect(targetCalories(2500, 1, 1500)).toBe(2000) })
  it('never below the safe minimum', () => { expect(targetCalories(1800, 2, 1500)).toBe(1500) })
  it('gaining adds calories', () => { expect(targetCalories(2500, -0.5, 1500)).toBe(2750) })
  it('3,500 kcal weekly deficit = −1 lb', () => { expect(predictedWeeklyChange(2000, 2500)).toBe(-1) })
})

describe('weekly review (1 lb = 3,500 kcal)', () => {
  it('on track when actual loss matches the deficit', () => {
    const r = reviewWeek(week(2000, [200, 199.86, 199.71, 199.57, 199.43, 199.29, 199.14]), 2500, 1)
    expect(r.verdict).toBe('on-track')
  })
  it('flags under-measured food or a changed burn when < 1 lb was lost but ≥ 1 lb was expected', () => {
    const r = reviewWeek(week(2000, [200, 200, 199.9, 200, 199.9, 199.9, 199.9]), 2500, 1)
    expect(r.verdict).toBe('behind')
    expect(r.message).toMatch(/measured|burn/)
    expect(r.newTdee).toBeLessThan(2500)
  })
  it('a surplus week on a loss goal is an intake problem, not a reason to raise calories', () => {
    const r = reviewWeek(week(2900, [200, 200.1, 200, 200.1, 200.2, 200.1, 200.2]), 2500, 1)
    expect(r.verdict).toBe('behind')
    expect(r.newTdee).toBeUndefined()
    expect(r.message).toMatch(/above/)
  })
  it('asks for more data when the week is thin', () => {
    expect(reviewWeek(week([2000, undefined, undefined, undefined, undefined, undefined, undefined], [200, undefined, undefined, undefined, undefined, undefined, 199]), 2500, 1).verdict).toBe('not-enough-data')
  })
})

describe('body metrics', () => {
  it('BMI', () => { expect(bmi(211.4, 188)).toBe(27.1) })
  it('resting rate from TDEE', () => { expect(restingFromTdee(2500, 1.375)).toBe(1818) })
})

import { detectPlateau } from './metabolism'
describe('detectPlateau', () => {
  const mk = (n: number, w: (i: number) => number, logged = (_i: number) => true) =>
    Array.from({ length: n }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, '0')}`, weightLbs: w(i), caloriesIn: logged(i) ? 2000 : undefined }))
  it('none while losing', () => { expect(detectPlateau(mk(28, i => 200 - i * 0.1), 1)).toBeNull() })
  it('none for gain goals or short history', () => {
    expect(detectPlateau(mk(28, () => 200), -0.5)).toBeNull()
    expect(detectPlateau(mk(14, () => 200), 1)).toBeNull()
  })
  it('patchy logging → audit first', () => { expect(detectPlateau(mk(28, () => 200, i => i % 2 === 0), 1)!.advice).toBe('logging-audit') })
  it('long diet → diet break, never cut further', () => {
    const p = detectPlateau(mk(28, () => 200), 1, 10)!
    expect(p.advice).toBe('diet-break'); expect(p.weeks).toBe(4)
  })
  it('otherwise re-measure burn', () => { expect(detectPlateau(mk(21, () => 200), 1, 3)!.advice).toBe('recalculate') })
})
