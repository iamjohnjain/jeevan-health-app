import { describe, it, expect } from 'vitest'
import { suggestNextWorkout } from './nextWorkout'

const ppl = [
  { id: 'a', name: 'Push', group: 'PPL', groupOrder: 1 },
  { id: 'b', name: 'Pull', group: 'PPL', groupOrder: 2 },
  { id: 'c', name: 'Legs', group: 'PPL', groupOrder: 3 },
  { id: 'd', name: 'Arms' },
]

describe('suggestNextWorkout', () => {
  it('suggests the next template in the group', () => {
    const s = suggestNextWorkout(ppl, [{ date: '2026-11-30', title: 'Pull' }, { date: '2026-11-28', title: 'Push' }])
    expect(s!.template.name).toBe('Legs')
    expect(s!.reason).toMatch(/PPL/)
  })
  it('wraps around to the first', () => {
    expect(suggestNextWorkout(ppl, [{ date: '2026-11-30', title: 'legs' }])!.template.name).toBe('Push')
  })
  it('skips cardio and unmatched sessions', () => {
    const s = suggestNextWorkout(ppl, [{ date: '2026-12-01', title: 'Run', type: 'cardio' }, { date: '2026-11-30', title: 'Push' }])
    expect(s!.template.name).toBe('Pull')
  })
  it('without a group, picks the template done longest ago', () => {
    const t = [{ id: 'x', name: 'Upper' }, { id: 'y', name: 'Lower' }, { id: 'z', name: 'Full' }]
    const s = suggestNextWorkout(t, [{ date: '2026-11-30', title: 'Upper' }, { date: '2026-11-29', title: 'Full' }, { date: '2026-11-20', title: 'Lower' }])
    expect(s!.template.name).toBe('Lower')
  })
  it('null with no templates', () => { expect(suggestNextWorkout([], [])).toBeNull() })
})
