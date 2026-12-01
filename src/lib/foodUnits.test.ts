import { describe, it, expect } from 'vitest'
import { convertAmount, servingGramsFor } from './foodUnits'

describe('convertAmount', () => {
  it('cup of rice → grams and back', () => {
    expect(convertAmount('White rice', 1, 'cup', 'g')).toBe(158)
    expect(convertAmount('White rice', 158, 'g', 'cup')).toBe(1)
  })
  it('g ↔ oz', () => { expect(convertAmount('Chicken', 100, 'g', 'oz')).toBe(3.5) })
  it('serving uses the item’s own serving weight', () => {
    const s = servingGramsFor('Johnny’s meatloaf', 220, 'g')
    expect(convertAmount('Johnny’s meatloaf', 1, 'serving', 'g', s)).toBe(220)
    expect(convertAmount('Johnny’s meatloaf', 330, 'g', 'serving', s)).toBe(1.5)
  })
  it('tbsp of peanut butter is dense', () => { expect(convertAmount('Peanut butter', 2, 'tbsp', 'g')).toBe(32) })
})
