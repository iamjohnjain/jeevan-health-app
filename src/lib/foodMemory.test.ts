import { describe, it, expect } from 'vitest'
import { findMemoryMatch, rememberMeal, photoSimilarity, type FoodMemory } from './foodMemory'

const color = (v: string) => v.repeat(48)
const sigA = 'f0f0f0f0f0f0f0f0' + color('80')
const sigNear = 'f0f0f0f0f0f0f0f1' + color('84')
const sigOther = '0f0f0f0f0f0f0f0f' + color('20')

const meatloaf: FoodMemory = {
  id: 'm1', sig: sigA, aiNames: ['Meatloaf with mashed potatoes'],
  items: [{ food: "Johnny's meatloaf", qtyNum: 250, qtyUnit: 'g', calories: 520, proteinG: 38, carbsG: 30, fatG: 26 }],
  lastUsed: '2026-11-28', uses: 2,
}

describe('food memory', () => {
  it('near-identical photo matches', () => {
    expect(photoSimilarity(sigA, sigNear)).toBeGreaterThan(0.78)
    expect(findMemoryMatch([meatloaf], sigNear, ['Beef casserole'])!.memory.id).toBe('m1')
  })
  it('different photo with a different name does not match', () => {
    expect(findMemoryMatch([meatloaf], sigOther, ['Caesar salad'])).toBeNull()
  })
  it('same AI name alone is not enough when the photo looks different', () => {
    expect(findMemoryMatch([meatloaf], sigOther, ['Meatloaf with mashed potatoes'])).toBeNull()
  })
  it('describe flow (no photo) matches by name', () => {
    expect(findMemoryMatch([meatloaf], undefined, ["johnny's meatloaf"])!.how).toBe('name')
  })
  it('remembering the same meal again updates instead of duplicating', () => {
    const next = rememberMeal([meatloaf], { sig: sigNear, aiNames: ['Meatloaf'], items: meatloaf.items, lastUsed: '2026-12-01' })
    expect(next).toHaveLength(1)
    expect(next[0].uses).toBe(3)
  })
})
