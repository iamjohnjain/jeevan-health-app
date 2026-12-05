import { metsToKcalPerMin, walkRunKcal, heartRateKcal } from './exerciseScience'
import type { CardioEntry, TemplateCardio } from '../db'

/**
 * Cardio and sports — the activity catalog the pickers, day cards, live
 * session and templates share, plus calorie estimates and the mapping from
 * Apple Health workout types.
 *
 * Calories are ACTIVE calories (what Apple Watch calls "active energy"):
 * resting burn is taken out, so a manual estimate and a watch reading mean
 * the same thing. Measured beats estimated: a device reading or a number the
 * user typed always wins over any formula here.
 */

export interface CardioActivity {
  id: string
  name: string
  /** Compendium of Physical Activities METs for a typical session. */
  met: number
  /** Distance is a normal thing to log for this activity. */
  distance: boolean
  /** Walk/run family — distance + time gives a better estimate than METs. */
  walkRun?: boolean
  aliases?: string[]
}

export const CARDIO_ACTIVITIES: CardioActivity[] = [
  { id: 'running',        name: 'Running',        met: 9.8, distance: true, walkRun: true, aliases: ['run', 'outdoor run', 'jog', 'jogging', 'sprint', 'sprints', 'sprinting'] },
  { id: 'treadmill',      name: 'Treadmill Run',  met: 9.0, distance: true, walkRun: true, aliases: ['treadmill', 'indoor run'] },
  { id: 'walking',        name: 'Walking',        met: 3.5, distance: true, walkRun: true, aliases: ['walk', 'outdoor walk', 'indoor walk'] },
  { id: 'recovery-walk',  name: 'Recovery Walk',  met: 2.8, distance: true, walkRun: true },
  { id: 'hiking',         name: 'Hiking',         met: 6.0, distance: true, aliases: ['hike'] },
  { id: 'stairmaster',    name: 'Stair Master',   met: 9.0, distance: false, aliases: ['stairmaster', 'stair climber', 'stair climbing', 'stairs', 'stairmill'] },
  { id: 'cycling',        name: 'Cycling',        met: 7.5, distance: true, aliases: ['bike', 'outdoor cycle', 'road bike', 'biking'] },
  { id: 'indoor-cycling', name: 'Indoor Cycling', met: 7.0, distance: true, aliases: ['stationary bike', 'spin', 'spin class', 'indoor cycle', 'peloton'] },
  { id: 'elliptical',     name: 'Elliptical',     met: 5.0, distance: true },
  { id: 'rowing',         name: 'Rowing',         met: 7.0, distance: true, aliases: ['rower', 'erg', 'rowing machine'] },
  { id: 'swimming',       name: 'Swimming',       met: 6.0, distance: true, aliases: ['swim', 'pool swim', 'open water swim'] },
  { id: 'jump-rope',      name: 'Jump Rope',      met: 11.0, distance: false, aliases: ['skipping'] },
  { id: 'hiit',           name: 'HIIT',           met: 8.0, distance: false, aliases: ['hiit intervals', 'intervals', 'cross training', 'circuit'] },
  { id: 'boxing',         name: 'Boxing',         met: 7.8, distance: false, aliases: ['kickboxing', 'martial arts'] },
  { id: 'dance',          name: 'Dance',          met: 5.0, distance: false, aliases: ['cardio dance', 'zumba'] },
  { id: 'basketball',     name: 'Basketball',     met: 6.5, distance: false, aliases: ['hoops'] },
  { id: 'soccer',         name: 'Soccer',         met: 7.0, distance: false, aliases: ['football'] },
  { id: 'tennis',         name: 'Tennis',         met: 7.3, distance: false },
  { id: 'pickleball',     name: 'Pickleball',     met: 4.1, distance: false },
  { id: 'volleyball',     name: 'Volleyball',     met: 4.0, distance: false },
  { id: 'badminton',      name: 'Badminton',      met: 5.5, distance: false },
  { id: 'golf',           name: 'Golf',           met: 4.8, distance: false },
  { id: 'climbing',       name: 'Climbing',       met: 8.0, distance: false, aliases: ['rock climbing', 'bouldering'] },
  { id: 'skiing',         name: 'Skiing',         met: 5.3, distance: true, aliases: ['downhill skiing', 'cross-country skiing'] },
  { id: 'snowboarding',   name: 'Snowboarding',   met: 5.3, distance: false },
  { id: 'skating',        name: 'Skating',        met: 7.0, distance: true, aliases: ['ice skating', 'rollerblading'] },
  { id: 'yoga',           name: 'Yoga',           met: 2.5, distance: false },
  { id: 'pilates',        name: 'Pilates',        met: 3.0, distance: false },
  { id: 'mobility',       name: 'Mobility',       met: 2.3, distance: false, aliases: ['stretching', 'flexibility', 'cooldown', 'recovery'] },
  { id: 'sports',         name: 'Sports',         met: 6.0, distance: false, aliases: ['sport', 'game'] },
  { id: 'other-cardio',   name: 'Other Cardio',   met: 6.0, distance: false, aliases: ['cardio', 'workout'] },
]

const BY_ID = new Map(CARDIO_ACTIVITIES.map(a => [a.id, a]))
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** Resolves an activity from its id, name or a common alias ("Treadmill",
    "Stationary Bike", "Stair Climber"…). Unknown names fall back to a
    generic cardio activity that keeps the typed name. */
export function findCardio(nameOrId: string): CardioActivity {
  const byId = BY_ID.get(nameOrId)
  if (byId) return byId
  const n = norm(nameOrId)
  const hit = CARDIO_ACTIVITIES.find(a => norm(a.name) === n || a.aliases?.some(al => norm(al) === n))
  if (hit) return hit
  return { ...BY_ID.get('other-cardio')!, name: nameOrId.trim() || 'Cardio' }
}

/** Clean display name: "StairMaster" → "Stair Master", "lifting session"
    → "Lifting Session". All-caps words (HIIT) are left alone. */
export function displayActivityName(name: string): string {
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map(w => (w === w.toUpperCase() ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
}

/** True when a picked name is a cardio/sport rather than a lift. */
export function isCardioName(name: string): boolean {
  const n = norm(name)
  return CARDIO_ACTIVITIES.some(a => a.id !== 'other-cardio' && (norm(a.name) === n || a.aliases?.some(al => norm(al) === n)))
}

export function paceMinPerKm(durationMin: number, distanceKm?: number): number | undefined {
  if (!distanceKm || distanceKm <= 0 || durationMin <= 0) return undefined
  return durationMin / distanceKm
}

/** "8:15" from minutes (pace or duration); "1:05:00" past an hour. */
export function fmtMinSec(min: number): string {
  const total = Math.round(min * 60)
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), sec = total % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}

export interface BodyStats { weightKg: number; ageYears?: number; sex?: string }

export interface CalorieEstimate { kcal: number; method: 'heart-rate' | 'distance' | 'estimated' }

/** Active calories for a cardio entry the user logged by hand. */
export function estimateCardioCalories(
  entry: { type: string; durationMin: number; distanceKm?: number; avgHeartRate?: number },
  body: BodyStats,
): CalorieEstimate | null {
  const { durationMin } = entry
  if (!durationMin || durationMin <= 0 || !body.weightKg) return null
  const act = findCardio(entry.type)
  const restPerMin = metsToKcalPerMin(1, body.weightKg)
  // Heart rate tracks the actual effort best (Keytel; valid for working HRs).
  if (entry.avgHeartRate && entry.avgHeartRate >= 90 && body.ageYears) {
    const gross = heartRateKcal(entry.avgHeartRate, durationMin, body.weightKg, body.ageYears, body.sex)
    return { kcal: Math.max(0, Math.round(gross - restPerMin * durationMin)), method: 'heart-rate' }
  }
  if (act.walkRun && entry.distanceKm && entry.distanceKm > 0) {
    const gross = walkRunKcal(entry.distanceKm, durationMin, body.weightKg)
    return { kcal: Math.max(0, Math.round(gross - restPerMin * durationMin)), method: 'distance' }
  }
  return { kcal: Math.round(metsToKcalPerMin(Math.max(0, act.met - 1), body.weightKg) * durationMin), method: 'estimated' }
}

/** A fresh, hand-logged entry for an activity. */
export function newCardioEntry(a: CardioActivity, target?: { durationMin?: number; distanceKm?: number }): CardioEntry {
  return { type: a.id, name: a.name, durationMin: target?.durationMin ?? 0, distanceKm: target?.distanceKm, source: 'Manual' }
}

/** Re-derives pace and, unless the calories came from a device or the user
    typed them, the calorie estimate — called on every edit. */
export function withCalories(e: CardioEntry, body: BodyStats | null): CardioEntry {
  const out: CardioEntry = { ...e, paceMinPerKm: paceMinPerKm(e.durationMin, e.distanceKm) }
  if (e.caloriesSource === 'manual' || e.caloriesSource === 'imported' || !body) return out
  const est = estimateCardioCalories(e, body)
  return est && est.kcal > 0
    ? { ...out, calories: est.kcal, caloriesSource: est.method }
    : { ...out, calories: undefined, caloriesSource: undefined }
}

/** Template cardio → a day entry with the template's targets filled in. */
export function entryFromTemplate(t: TemplateCardio, body: BodyStats | null): CardioEntry {
  const a = findCardio(t.type)
  return withCalories({ ...newCardioEntry(a, t), name: t.name || a.name }, body)
}

// ─── Progress vs past sessions ────────────────────────────────────────────────

/** Treadmill runs count with runs, spin with rides, recovery walks with walks. */
export function activityFamily(type: string): string {
  const id = findCardio(type).id
  return id === 'treadmill' ? 'running' : id === 'indoor-cycling' ? 'cycling' : id === 'recovery-walk' ? 'walking' : id
}

export interface PastCardio { date: string; durationMin: number; distanceKm?: number }
export interface ProgressNote { kind: 'best' | 'up' | 'down' | 'first'; text: string }

const KM_PER_MI_ = 1.609344
const fmtGap = (min: number) => fmtMinSec(Math.abs(min))

/** What changed since earlier sessions of the same activity — personal bests
    first, then the difference from last time. `past` is newest first and
    excludes this session. */
export function cardioProgress(entry: { type: string; durationMin: number; distanceKm?: number }, past: PastCardio[], unit: 'mi' | 'km'): ProgressNote[] {
  const name = displayActivityName(findCardio(entry.type).name)
  const outdoor: Record<string, string> = { running: 'run', cycling: 'ride', walking: 'walk', hiking: 'hike' }
  if (!past.length) return [{ kind: 'first', text: `First ${outdoor[findCardio(entry.type).id] ?? name} logged — your baseline to beat.` }]
  const toUnit = (km: number) => (unit === 'mi' ? km / KM_PER_MI_ : km)
  const notes: ProgressNote[] = []
  const last = past[0]
  const dist = entry.distanceKm && entry.distanceKm > 0 ? toUnit(entry.distanceKm) : undefined
  const withDist = past.filter(p => p.distanceKm && p.distanceKm > 0 && p.durationMin > 0)

  if (dist && entry.durationMin > 0) {
    const pace = entry.durationMin / dist
    const paces = withDist.map(p => p.durationMin / toUnit(p.distanceKm!))
    const lastPace = last.distanceKm && last.durationMin ? last.durationMin / toUnit(last.distanceKm) : undefined
    if (paces.length && pace < Math.min(...paces) - 1 / 60) notes.push({ kind: 'best', text: `Fastest pace yet — ${fmtMinSec(pace)} /${unit}` })
    else if (lastPace && Math.abs(pace - lastPace) >= 3 / 60) {
      notes.push(pace < lastPace
        ? { kind: 'up', text: `${fmtGap(lastPace - pace)} /${unit} faster than last time` }
        : { kind: 'down', text: `${fmtGap(pace - lastPace)} /${unit} slower than last time` })
    }
  }
  if (dist) {
    const dists = withDist.map(p => toUnit(p.distanceKm!))
    const lastDist = last.distanceKm ? toUnit(last.distanceKm) : undefined
    if (dists.length && dist > Math.max(...dists) + 0.005) notes.push({ kind: 'best', text: `Farthest ${name} yet — ${dist.toFixed(2)} ${unit}` })
    else if (lastDist && Math.abs(dist - lastDist) >= 0.05) {
      notes.push(dist > lastDist
        ? { kind: 'up', text: `${(dist - lastDist).toFixed(2)} ${unit} farther than last time` }
        : { kind: 'down', text: `${(lastDist - dist).toFixed(2)} ${unit} shorter than last time` })
    }
  }
  if (entry.durationMin > 0) {
    const longest = Math.max(...past.map(p => p.durationMin || 0))
    if (entry.durationMin > longest + 0.5) notes.push({ kind: 'best', text: `Longest ${name} yet — ${fmtMinSec(entry.durationMin)}` })
    else if (last.durationMin && Math.abs(entry.durationMin - last.durationMin) >= 1) {
      notes.push(entry.durationMin > last.durationMin
        ? { kind: 'up', text: `${fmtGap(entry.durationMin - last.durationMin)} longer than last time` }
        : { kind: 'down', text: `${fmtGap(last.durationMin - entry.durationMin)} shorter than last time` })
    }
  }
  if (!notes.length) notes.push({ kind: 'up', text: `Matched your last ${name} — consistency counts.` })
  // Bests first, then gains, and at most one step back — three lines max.
  return [
    ...notes.filter(n => n.kind === 'best'),
    ...notes.filter(n => n.kind === 'up'),
    ...notes.filter(n => n.kind === 'down').slice(0, 1),
  ].slice(0, 3)
}

// ─── Apple Health workout types ───────────────────────────────────────────────
//
// HKWorkoutActivityType raw values → our activity ids. Strength types are
// kept apart: those attach to (or become) a lifting session instead of a
// cardio card.

export interface HealthActivity { kind: 'strength' | 'cardio'; id: string; name: string }

const HK_TYPES: Record<number, [HealthActivity['kind'], string, string]> = {
  1: ['cardio', 'sports', 'American Football'], 2: ['cardio', 'sports', 'Archery'],
  3: ['cardio', 'sports', 'Australian Football'], 4: ['cardio', 'badminton', 'Badminton'],
  5: ['cardio', 'sports', 'Baseball'], 6: ['cardio', 'basketball', 'Basketball'],
  7: ['cardio', 'sports', 'Bowling'], 8: ['cardio', 'boxing', 'Boxing'],
  9: ['cardio', 'climbing', 'Climbing'], 10: ['cardio', 'sports', 'Cricket'],
  11: ['cardio', 'hiit', 'Cross Training'], 12: ['cardio', 'sports', 'Curling'],
  13: ['cardio', 'cycling', 'Cycling'], 14: ['cardio', 'dance', 'Dance'],
  15: ['cardio', 'dance', 'Dance'], 16: ['cardio', 'elliptical', 'Elliptical'],
  17: ['cardio', 'sports', 'Equestrian'], 18: ['cardio', 'sports', 'Fencing'],
  19: ['cardio', 'other-cardio', 'Fishing'], 20: ['strength', 'strength', 'Functional Strength Training'],
  21: ['cardio', 'golf', 'Golf'], 22: ['cardio', 'sports', 'Gymnastics'],
  23: ['cardio', 'sports', 'Handball'], 24: ['cardio', 'hiking', 'Hiking'],
  25: ['cardio', 'sports', 'Hockey'], 26: ['cardio', 'other-cardio', 'Hunting'],
  27: ['cardio', 'sports', 'Lacrosse'], 28: ['cardio', 'boxing', 'Martial Arts'],
  29: ['cardio', 'yoga', 'Mind & Body'], 30: ['cardio', 'hiit', 'Mixed Cardio'],
  31: ['cardio', 'rowing', 'Paddle Sports'], 32: ['cardio', 'other-cardio', 'Play'],
  33: ['cardio', 'mobility', 'Recovery'], 34: ['cardio', 'sports', 'Racquetball'],
  35: ['cardio', 'rowing', 'Rowing'], 36: ['cardio', 'sports', 'Rugby'],
  37: ['cardio', 'running', 'Running'], 38: ['cardio', 'sports', 'Sailing'],
  39: ['cardio', 'skating', 'Skating'], 40: ['cardio', 'skiing', 'Snow Sports'],
  41: ['cardio', 'soccer', 'Soccer'], 42: ['cardio', 'sports', 'Softball'],
  43: ['cardio', 'sports', 'Squash'], 44: ['cardio', 'stairmaster', 'Stair Climbing'],
  45: ['cardio', 'sports', 'Surfing'], 46: ['cardio', 'swimming', 'Swimming'],
  47: ['cardio', 'sports', 'Table Tennis'], 48: ['cardio', 'tennis', 'Tennis'],
  49: ['cardio', 'running', 'Track & Field'], 50: ['strength', 'strength', 'Strength Training'],
  51: ['cardio', 'volleyball', 'Volleyball'], 52: ['cardio', 'walking', 'Walking'],
  53: ['cardio', 'swimming', 'Water Fitness'], 54: ['cardio', 'swimming', 'Water Polo'],
  55: ['cardio', 'sports', 'Water Sports'], 56: ['cardio', 'sports', 'Wrestling'],
  57: ['cardio', 'yoga', 'Yoga'], 58: ['cardio', 'pilates', 'Barre'],
  59: ['strength', 'strength', 'Core Training'], 60: ['cardio', 'skiing', 'Cross-Country Skiing'],
  61: ['cardio', 'skiing', 'Downhill Skiing'], 62: ['cardio', 'mobility', 'Flexibility'],
  63: ['cardio', 'hiit', 'HIIT'], 64: ['cardio', 'jump-rope', 'Jump Rope'],
  65: ['cardio', 'boxing', 'Kickboxing'], 66: ['cardio', 'pilates', 'Pilates'],
  67: ['cardio', 'snowboarding', 'Snowboarding'], 68: ['cardio', 'stairmaster', 'Stairs'],
  69: ['cardio', 'hiit', 'Step Training'], 70: ['cardio', 'walking', 'Wheelchair Walk'],
  71: ['cardio', 'running', 'Wheelchair Run'], 72: ['cardio', 'yoga', 'Tai Chi'],
  73: ['cardio', 'hiit', 'Mixed Cardio'], 74: ['cardio', 'cycling', 'Hand Cycling'],
  75: ['cardio', 'sports', 'Disc Sports'], 76: ['cardio', 'other-cardio', 'Fitness Gaming'],
  77: ['cardio', 'dance', 'Cardio Dance'], 78: ['cardio', 'dance', 'Social Dance'],
  79: ['cardio', 'pickleball', 'Pickleball'], 80: ['cardio', 'mobility', 'Cooldown'],
  82: ['cardio', 'other-cardio', 'Triathlon'], 83: ['cardio', 'other-cardio', 'Transition'],
  84: ['cardio', 'swimming', 'Diving'],
}

export function healthActivity(rawType: number, indoor?: boolean): HealthActivity {
  const t = HK_TYPES[rawType]
  if (!t) return { kind: 'cardio', id: 'other-cardio', name: 'Workout' }
  const [kind, id, name] = t
  // Apple's own wording for the indoor/outdoor variants.
  if (indoor != null) {
    if (rawType === 37) return { kind, id: indoor ? 'treadmill' : 'running', name: indoor ? 'Indoor Run' : 'Outdoor Run' }
    if (rawType === 52) return { kind, id, name: indoor ? 'Indoor Walk' : 'Outdoor Walk' }
    if (rawType === 13) return { kind, id: indoor ? 'indoor-cycling' : 'cycling', name: indoor ? 'Indoor Cycle' : 'Outdoor Cycle' }
  }
  return { kind, id, name }
}
