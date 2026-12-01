import { describe, it, expect } from 'vitest'
import { allTags, tagFor, matchesTag, customTagColor } from './photoTags'

describe('photo tags', () => {
  it('presets come first and custom labels are de-duplicated', () => {
    const t = allTags(['Vacuum', 'vacuum ', 'Lat spread'])
    expect(t.slice(0, 5).map(x => x.label)).toEqual(['Front', 'Back', 'Side (L)', 'Side (R)', 'Flexed'])
    expect(t.slice(5).map(x => x.label)).toEqual(['Vacuum', 'Lat spread'])
  })
  it('custom tag colour is stable', () => { expect(customTagColor('Vacuum')).toBe(customTagColor('vacuum')) })
  it('filters by tag key', () => {
    expect(matchesTag({ pose: 'custom', customLabel: 'Vacuum' }, 'custom:vacuum')).toBe(true)
    expect(matchesTag({ pose: 'front' }, 'back')).toBe(false)
    expect(tagFor({ pose: 'flexed' }).color).toBe('#5B7FFF')
  })
})
