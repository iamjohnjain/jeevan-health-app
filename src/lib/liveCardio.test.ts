import { describe, expect, it } from 'vitest'
import { sanitizeLiveResult, sessionFromLiveResult } from './liveCardio'

const raw = {
  id: '6F1C2B9A-0D3E-4C55-9E21-7A0B5C3D2E10', activity: 'running', title: 'Tempo Run',
  startTime: '2026-12-04T07:05:00-08:00', endTime: '2026-12-04T07:40:00-08:00',
  durationSec: 1845, distanceM: 5034.6, elevationGainM: 21.4,
  route: [[37.77, -122.42], [37.771, -122.419], ['x', 1], [37.772, -122.418]],
  splits: [{ distanceKm: 1.609344, durationSec: 590 }, { distanceKm: 1.609344, durationSec: 584 }],
}
const body = { weightKg: 80, ageYears: 34, sex: 'male' }

describe('live GPS hand-off', () => {
  it('keeps a valid result and drops bad points', () => {
    const r = sanitizeLiveResult(raw)!
    expect(r.activity).toBe('running')
    expect(r.route).toHaveLength(3)
    expect(r.splits).toHaveLength(2)
    expect(r.avgHeartRate).toBeUndefined()
  })
  it('rejects malformed results', () => {
    expect(sanitizeLiveResult({ ...raw, id: '../../etc' })).toBeNull()
    expect(sanitizeLiveResult({ ...raw, activity: 'swimming' })).toBeNull()
    expect(sanitizeLiveResult({ ...raw, durationSec: -5 })).toBeNull()
    expect(sanitizeLiveResult(null)).toBeNull()
  })
  it('becomes a cardio session with estimated calories and no heart rate', () => {
    const s = sessionFromLiveResult(sanitizeLiveResult(raw)!, body)
    expect(s).toMatchObject({ type: 'cardio', cardioSubtype: 'running', title: 'Tempo Run', durationMin: 31, liveId: raw.id, elevationGainM: 21 })
    const e = s.cardioEntries![0]
    expect(e).toMatchObject({ type: 'running', distanceKm: 5.035, sourceName: 'Live GPS', caloriesSource: 'distance' })
    expect(e.durationMin).toBeCloseTo(30.75, 2)
    expect(e.avgHeartRate).toBeUndefined()
    expect(e.hrMeasured).toBeUndefined()
    expect(e.calories).toBeGreaterThan(250)
  })
  it('uses measured heart rate only when the watch sent it', () => {
    const s = sessionFromLiveResult(sanitizeLiveResult({ ...raw, title: undefined, avgHeartRate: 152.4, maxHeartRate: 171 })!, body)
    const e = s.cardioEntries![0]
    expect(e).toMatchObject({ avgHeartRate: 152, maxHeartRate: 171, hrMeasured: true, caloriesSource: 'heart-rate' })
    expect(s.title).toMatch(/Run$/)
  })
})
