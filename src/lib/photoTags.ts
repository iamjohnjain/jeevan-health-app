/**
 * Progress-photo tags: the five preset poses plus user-made custom tags,
 * each with its own colour dot so a mixed grid is readable at a glance.
 */
import type { ProgressPhotoPose } from '../db'

export interface PhotoTag {
  /** 'front' | 'back' | … | `custom:<label>` */
  key: string
  pose: ProgressPhotoPose
  customLabel?: string
  label: string
  color: string
}

export const PRESET_TAGS: PhotoTag[] = [
  { key: 'front', pose: 'front', label: 'Front', color: '#FB8A4C' },
  { key: 'back', pose: 'back', label: 'Back', color: '#D47C99' },
  { key: 'side-left', pose: 'side-left', label: 'Side (L)', color: '#AE6EE6' },
  { key: 'side-right', pose: 'side-right', label: 'Side (R)', color: '#8574F9' },
  { key: 'flexed', pose: 'flexed', label: 'Flexed', color: '#5B7FFF' },
]

// Presets sit at even steps along the brand gradient (orange → violet →
// blue); custom tags take the in-between steps so the row still flows.
const CUSTOM_COLORS = ['#E8839F', '#C175C0', '#9971F0', '#7079FC', '#F7877A', '#BB71D9']

export function customTagColor(label: string): string {
  let h = 0
  for (const ch of label.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return CUSTOM_COLORS[h % CUSTOM_COLORS.length]
}

export function customTag(label: string): PhotoTag {
  const l = label.trim()
  return { key: `custom:${l.toLowerCase()}`, pose: 'custom', customLabel: l, label: l, color: customTagColor(l) }
}

export function tagFor(photo: { pose: ProgressPhotoPose; customLabel?: string }): PhotoTag {
  if (photo.pose === 'custom') return customTag(photo.customLabel || 'Custom')
  if (photo.pose === 'side') return { ...PRESET_TAGS[2], key: 'side', pose: 'side', label: 'Side' }
  return PRESET_TAGS.find(t => t.pose === photo.pose) ?? PRESET_TAGS[0]
}

/** Presets + custom labels (saved list and any already used), de-duplicated. */
export function allTags(customLabels: string[]): PhotoTag[] {
  const seen = new Set<string>()
  const custom: PhotoTag[] = []
  for (const l of customLabels) {
    const t = customTag(l)
    if (l.trim() && !seen.has(t.key)) { seen.add(t.key); custom.push(t) }
  }
  return [...PRESET_TAGS, ...custom]
}

export function matchesTag(photo: { pose: ProgressPhotoPose; customLabel?: string }, key: string | 'all'): boolean {
  if (key === 'all') return true
  const k = tagFor(photo).key
  return k === key || (key === 'side-left' && photo.pose === 'side')
}
