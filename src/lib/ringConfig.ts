/**
 * Daily Goals rings — which rings show, their order (outer → inner) and each
 * ring's colour scheme. The calories scheme is shared with the Meals page's
 * calorie ring so the two always match.
 */
import { useEffect, useState } from 'react'
import { getSetting, setSetting } from '../db/index'

export type RingId = 'weight' | 'calories' | 'steps'
export const RING_IDS: RingId[] = ['weight', 'steps', 'calories']
export const RING_LABEL: Record<RingId, string> = { weight: 'Weight', calories: 'Calories', steps: 'Steps' }

export const SCHEMES = {
  sunrise:  { name: 'Sunrise',  stops: ['#FB8A4C', '#E97AA6', '#C774E8'] },
  jeevan:   { name: 'Jeevan',   stops: ['#FB8A4C', '#A66BF5', '#5B7FFF'] },
  twilight: { name: 'Twilight', stops: ['#A66BF5', '#7F74FB', '#5B7FFF'] },
  rose:     { name: 'Rose',     stops: ['#F47C86', '#E06FB8', '#A66BF5'] },
  ember:    { name: 'Ember',    stops: ['#FFB36B', '#FB8A4C', '#F47C86'] },
  ocean:    { name: 'Ocean',    stops: ['#8B7CF8', '#5B7FFF', '#4FA3FF'] },
  lagoon:   { name: 'Lagoon',   stops: ['#3FE0D0', '#22B8CF', '#3B82F6'] },
  mint:     { name: 'Mint',     stops: ['#A7F3D0', '#34D399', '#10B981'] },
  lime:     { name: 'Lime',     stops: ['#E2F562', '#A3E635', '#4ADE80'] },
  gold:     { name: 'Gold',     stops: ['#FDE68A', '#FBBF24', '#F59E0B'] },
  crimson:  { name: 'Crimson',  stops: ['#FF6B6B', '#EF4444', '#B91C3C'] },
  berry:    { name: 'Berry',    stops: ['#F472B6', '#DB2777', '#9D174D'] },
  aurora:   { name: 'Aurora',   stops: ['#4ADE80', '#22D3EE', '#A78BFA'] },
  steel:    { name: 'Steel',    stops: ['#A8B4C8', '#7385A3', '#4B5C7A'] },
} as const
export type SchemeId = keyof typeof SCHEMES
export const SCHEME_IDS = Object.keys(SCHEMES) as SchemeId[]

export interface RingConfig {
  order: RingId[]
  hidden: RingId[]
  schemes: Record<RingId, SchemeId>
}

export const DEFAULT_RING_CONFIG: RingConfig = {
  order: ['weight', 'steps', 'calories'],
  hidden: [],
  schemes: { weight: 'sunrise', calories: 'jeevan', steps: 'twilight' },
}

const KEY = 'ring-config'
const EVENT = 'ring-config-updated'

/** Repairs anything missing or stale (e.g. a ring added in a later version). */
export function normalizeRingConfig(c: Partial<RingConfig> | null | undefined): RingConfig {
  const order = [...new Set([...(c?.order ?? []).filter(r => RING_IDS.includes(r)), ...RING_IDS])]
  const hidden = (c?.hidden ?? []).filter(r => RING_IDS.includes(r))
  const schemes = { ...DEFAULT_RING_CONFIG.schemes }
  for (const r of RING_IDS) { const s = c?.schemes?.[r]; if (s && s in SCHEMES) schemes[r] = s }
  // Never hide every ring.
  return { order, hidden: hidden.length >= RING_IDS.length ? [] : hidden, schemes }
}

export async function getRingConfig(): Promise<RingConfig> {
  return normalizeRingConfig(await getSetting<RingConfig | null>(KEY, null))
}
export async function saveRingConfig(c: RingConfig): Promise<void> {
  await setSetting(KEY, normalizeRingConfig(c))
  window.dispatchEvent(new CustomEvent(EVENT))
}

export function useRingConfig(): RingConfig {
  const [cfg, setCfg] = useState<RingConfig>(DEFAULT_RING_CONFIG)
  useEffect(() => {
    const load = () => { getRingConfig().then(setCfg) }
    load()
    const evs = [EVENT, 'jeevan-data-reloaded']
    evs.forEach(e => window.addEventListener(e, load))
    return () => evs.forEach(e => window.removeEventListener(e, load))
  }, [])
  return cfg
}

export const schemeCss = (id: SchemeId, angle = 135) =>
  `linear-gradient(${angle}deg, ${SCHEMES[id].stops[0]}, ${SCHEMES[id].stops[1]} 55%, ${SCHEMES[id].stops[2]})`

/** Ring geometry for 1–3 concentric bands in a 208×208 box, outer first. */
export function ringGeometry(count: number): { r: number; stroke: number }[] {
  if (count <= 1) return [{ r: 88, stroke: 16 }]
  if (count === 2) return [{ r: 88, stroke: 14 }, { r: 74, stroke: 13 }]
  return [{ r: 90, stroke: 12 }, { r: 77, stroke: 12 }, { r: 64, stroke: 12 }]
}
