import { describe, it, expect } from 'vitest'
import { milestoneToCelebrate } from './streaks'
describe('milestoneToCelebrate', () => {
  it('celebrates the highest new milestone once', () => {
    expect(milestoneToCelebrate(2, 0)).toBeNull()
    expect(milestoneToCelebrate(3, 0)).toBe(3)
    expect(milestoneToCelebrate(8, 3)).toBe(7)
    expect(milestoneToCelebrate(8, 7)).toBeNull()
  })
  it('a broken streak never re-celebrates a lower milestone', () => {
    expect(milestoneToCelebrate(4, 7)).toBeNull()
  })
})
