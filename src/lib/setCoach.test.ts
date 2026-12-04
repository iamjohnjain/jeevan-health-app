import { describe, it, expect } from 'vitest'
import { coachNextSet, mentionsPain, rpeMeaning } from './setCoach'

const last = (weightLbs: number, reps: number, rpe?: number, note?: string) => [{ weightLbs, reps, rpe, note }]

describe('coachNextSet — planning from last session', () => {
  it('falls back to the rep rule when no RPE was logged', () => {
    const h = coachNextSet(last(285, 12), [], 'barbell')!
    expect(h).toMatchObject({ weightLbs: 295, reps: 12, live: false })
  })
  it('adds weight when last session felt easy', () => {
    expect(coachNextSet(last(200, 5, 7), [], 'barbell')).toMatchObject({ weightLbs: 210, reps: 5, tone: 'push' })
  })
  it('holds the weight after a hard (RPE 9) session — realistic, not forced progression', () => {
    expect(coachNextSet(last(200, 5, 9), [], 'barbell')).toMatchObject({ weightLbs: 200, reps: 5, tone: 'hold' })
  })
  it('backs off ~5% after a max-effort (RPE 10) session', () => {
    expect(coachNextSet(last(200, 5, 10), [], 'barbell')).toMatchObject({ weightLbs: 190, tone: 'ease' })
  })
  it('never increases when a note mentions pain', () => {
    const h = coachNextSet(last(200, 8, 7, 'lower back pain on rep 6'), [], 'barbell')!
    expect(h.tone).toBe('caution')
    expect(h.weightLbs).toBe(200)
  })
  it('keeps hints short', () => {
    expect(coachNextSet(last(100, 10, 8, 'grip slipping'), [], 'dumbbell')!.message.length).toBeLessThan(60)
  })
  it('uses a realistic dumbbell step (2.5 lb on a 50 lb dumbbell, not +10%)', () => {
    expect(coachNextSet(last(50, 6, 7), [], 'dumbbell')!.weightLbs).toBe(52.5)
  })
  it('keeps light barbell jumps to ~5%', () => {
    expect(coachNextSet(last(95, 8, 7), [], 'barbell')!.weightLbs).toBe(100)
  })
})

describe('coachNextSet — live, adapting within the workout', () => {
  it('pushes after an easy set today', () => {
    expect(coachNextSet(last(200, 5, 9), [{ weightLbs: 200, reps: 5, rpe: 7 }], 'barbell'))
      .toMatchObject({ weightLbs: 210, reps: 5, live: true, tone: 'push' })
  })
  it('repeats inside the 7.5–8.5 target zone', () => {
    expect(coachNextSet([], [{ weightLbs: 200, reps: 5, rpe: 8 }], 'barbell')).toMatchObject({ weightLbs: 200, reps: 5, tone: 'hold' })
  })
  it('allows a dropped rep at RPE 9', () => {
    expect(coachNextSet([], [{ weightLbs: 200, reps: 5, rpe: 9 }], 'barbell')).toMatchObject({ weightLbs: 200, reps: 4 })
  })
  it('drops ~5% after a max-effort set', () => {
    expect(coachNextSet([], [{ weightLbs: 200, reps: 5, rpe: 10 }], 'barbell')).toMatchObject({ weightLbs: 190, tone: 'ease' })
  })
  it('goes lighter when a set note mentions pain', () => {
    expect(coachNextSet([], [{ weightLbs: 200, reps: 5, note: 'knee hurts' }], 'barbell')).toMatchObject({ weightLbs: 180, tone: 'caution' })
  })
  it('ignores warm-up sets', () => {
    expect(coachNextSet(last(200, 5, 7), [{ weightLbs: 95, reps: 10, rpe: 5, isWarmup: true }], 'barbell'))
      .toMatchObject({ weightLbs: 210, live: false })
  })
  it('without RPE, reacts to matching last time', () => {
    expect(coachNextSet(last(200, 5, 7), [{ weightLbs: 200, reps: 5 }], 'barbell')).toMatchObject({ weightLbs: 200, reps: 6, live: true })
  })
  it('without RPE, notices beating last time', () => {
    expect(coachNextSet(last(200, 5, 7), [{ weightLbs: 210, reps: 5 }], 'barbell')!.message).toMatch(/Beat last time/)
  })
  it('returns null with no history and nothing logged', () => {
    expect(coachNextSet([], [], 'barbell')).toBeNull()
  })
})

describe('helpers', () => {
  it('detects pain words, not lookalikes', () => {
    expect(mentionsPain('shoulder pain')).toBe(true)
    expect(mentionsPain('felt a tweak')).toBe(true)
    expect(mentionsPain('painted my nails')).toBe(false)
    expect(mentionsPain(undefined)).toBe(false)
  })
  it('explains RPE in reps-in-reserve terms', () => {
    expect(rpeMeaning(8)).toBe('2 reps left')
    expect(rpeMeaning(10)).toMatch(/All-out/)
    expect(rpeMeaning(11)).toMatch(/Failed/)
  })
})
