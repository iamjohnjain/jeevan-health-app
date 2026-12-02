import { describe, it, expect } from 'vitest'
import { normalizeRingConfig, ringGeometry, DEFAULT_RING_CONFIG } from './ringConfig'

describe('ring config', () => {
  it('defaults to weight, steps, calories', () => { expect(normalizeRingConfig(null)).toEqual(DEFAULT_RING_CONFIG) })
  it('adds rings missing from an older saved order', () => {
    expect(normalizeRingConfig({ order: ['calories', 'weight'] }).order).toEqual(['calories', 'weight', 'steps'])
  })
  it('never hides every ring and drops unknown schemes', () => {
    const c = normalizeRingConfig({ hidden: ['weight', 'calories', 'steps'], schemes: { weight: 'nope' as never, calories: 'ocean', steps: 'rose' } })
    expect(c.hidden).toEqual([])
    expect(c.schemes).toEqual({ weight: 'sunrise', calories: 'ocean', steps: 'rose' })
  })
  it('three bands sit flush, inside out', () => {
    const g = ringGeometry(3)
    expect(g[0].r - g[1].r).toBeCloseTo((g[0].stroke + g[1].stroke) / 2 + 1, 0)
  })
})
