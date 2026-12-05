import { getDB, type CardioEntry, type WorkoutSession } from '../db'
import { saveWorkout } from '../db/workoutStore'
import { localDateStr } from '../data/config'
import { showToast } from '../utils/toast'
import { findCardio, withCalories, type BodyStats } from './cardio'
import { getBodyStats } from './workoutCalories'
import { postNative } from './nativeBridge'

// A live GPS session recorded by the iPhone app. The app keeps each finished
// session until this page confirms it's saved ("liveCardioSaved"), so a
// reload or a crash mid-hand-off never loses a run; `id` makes re-deliveries
// harmless.

export type LiveActivity = 'running' | 'cycling' | 'walking' | 'hiking'

export interface LiveCardioResult {
  id: string
  activity: LiveActivity
  /** The suggested session's name when it was run as a goal ("Tempo Run"). */
  title?: string
  startTime: string            // ISO
  endTime: string              // ISO
  /** Moving time — pauses excluded. */
  durationSec: number
  distanceM: number
  elevationGainM?: number
  /** [lat, lon], already thinned on the phone. */
  route?: [number, number][]
  splits?: { distanceKm: number; durationSec: number }[]
  /** Only present when a watch measured heart rate live during the session. */
  avgHeartRate?: number
  maxHeartRate?: number
  /** Rebuilt from the last checkpoint after the app was closed mid-session. */
  recovered?: boolean
}

const NOUN: Record<LiveActivity, string> = { running: 'Run', cycling: 'Ride', walking: 'Walk', hiking: 'Hike' }
const num = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && isFinite(v) && v >= lo && v <= hi ? v : undefined

/** Checks shape and ranges; anything off is dropped rather than trusted. */
export function sanitizeLiveResult(raw: unknown): LiveCardioResult | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = typeof r.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(r.id) ? r.id : null
  const activity = (['running', 'cycling', 'walking', 'hiking'] as const).find(a => a === r.activity)
  const start = typeof r.startTime === 'string' ? new Date(r.startTime) : null
  const end = typeof r.endTime === 'string' ? new Date(r.endTime) : null
  const durationSec = num(r.durationSec, 0, 48 * 3600)
  const distanceM = num(r.distanceM, 0, 1_000_000)
  if (!id || !activity || !start || !end || !isFinite(start.getTime()) || !isFinite(end.getTime()) || durationSec == null || distanceM == null) return null
  const route = Array.isArray(r.route)
    ? (r.route as unknown[]).filter((p): p is [number, number] => Array.isArray(p) && num(p[0], -90, 90) != null && num(p[1], -180, 180) != null)
      .slice(0, 2000).map(p => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6] as [number, number])
    : undefined
  const splits = Array.isArray(r.splits)
    ? (r.splits as unknown[]).map(s => s as Record<string, unknown>)
      .filter(s => num(s.distanceKm, 0.01, 200) != null && num(s.durationSec, 1, 48 * 3600) != null)
      .slice(0, 500).map(s => ({ distanceKm: s.distanceKm as number, durationSec: Math.round(s.durationSec as number) }))
    : undefined
  const avgHr = num(r.avgHeartRate, 30, 230)
  return {
    id, activity,
    title: typeof r.title === 'string' && r.title.trim() ? r.title.trim().slice(0, 60) : undefined,
    startTime: start.toISOString(), endTime: end.toISOString(),
    durationSec, distanceM,
    elevationGainM: num(r.elevationGainM, 0, 10_000),
    route: route && route.length > 1 ? route : undefined,
    splits: splits?.length ? splits : undefined,
    avgHeartRate: avgHr,
    maxHeartRate: avgHr != null ? num(r.maxHeartRate, avgHr, 240) : undefined,
    recovered: r.recovered === true || undefined,
  }
}

function timeOfDay(d: Date): string {
  const h = d.getHours()
  return h < 5 ? 'Night' : h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : h < 21 ? 'Evening' : 'Night'
}

/** The workout a live result becomes: one cardio entry with time, distance
    and pace, heart rate only if a watch measured it, calories estimated
    from the same formulas as everything else (labelled as estimates). */
export function sessionFromLiveResult(r: LiveCardioResult, body: BodyStats | null): Omit<WorkoutSession, 'id' | 'createdAt' | 'updatedAt'> {
  const start = new Date(r.startTime)
  const a = findCardio(r.activity)
  const hr = r.avgHeartRate != null ? Math.round(r.avgHeartRate) : undefined
  const entry: CardioEntry = withCalories({
    type: a.id, name: a.name,
    durationMin: Math.round((r.durationSec / 60) * 100) / 100,
    distanceKm: r.distanceM >= 10 ? Math.round(r.distanceM) / 1000 : undefined,
    avgHeartRate: hr, maxHeartRate: hr != null && r.maxHeartRate ? Math.round(r.maxHeartRate) : undefined,
    hrMeasured: hr != null || undefined,
    source: 'Jeevan GPS', sourceName: 'Live GPS', startTime: r.startTime,
  }, body)
  return {
    date: localDateStr(start), type: 'cardio', cardioSubtype: a.id,
    title: r.title || `${timeOfDay(start)} ${NOUN[r.activity]}`,
    durationMin: Math.max(1, Math.round(r.durationSec / 60)),
    exercises: [], cardioEntries: [entry],
    avgHeartRate: hr, sourceName: 'Live GPS', startTime: r.startTime,
    route: r.route, splits: r.splits,
    elevationGainM: r.elevationGainM != null ? Math.round(r.elevationGainM) : undefined,
    liveId: r.id,
  }
}

/** Saves what's new; returns the sessions it created (newest last). */
export async function saveLiveResults(list: LiveCardioResult[]): Promise<{ created: WorkoutSession[]; handled: string[] }> {
  const db = await getDB()
  const existing = new Set((await db.getAll('workouts')).map(w => w.liveId).filter(Boolean) as string[])
  const body = await getBodyStats().catch(() => null)
  const created: WorkoutSession[] = []
  const handled: string[] = []
  for (const r of list) {
    if (!existing.has(r.id) && (r.durationSec >= 30 || r.distanceM >= 50)) {
      created.push(await saveWorkout(sessionFromLiveResult(r, body), { silent: true }))
      existing.add(r.id)
    }
    handled.push(r.id)
  }
  return { created, handled }
}

/** Picks up sessions the iPhone app hands over (including any queued before
    the page loaded) and calls `onSaved` with the newest one so it can be
    celebrated. Returns an unsubscribe. */
export function installLiveCardioListener(onSaved: (session: WorkoutSession, recovered: boolean) => void): () => void {
  let chain: Promise<unknown> = Promise.resolve()
  const run = () => {
    const w = window as unknown as { __jeevanLiveCardioResults?: unknown[] }
    const raw = Array.isArray(w.__jeevanLiveCardioResults) ? w.__jeevanLiveCardioResults : []
    if (!raw.length) return
    w.__jeevanLiveCardioResults = []
    const list = raw.map(sanitizeLiveResult).filter((r): r is LiveCardioResult => !!r)
    chain = chain.then(async () => {
      const { created, handled } = await saveLiveResults(list)
      if (handled.length) postNative('liveCardioSaved', { ids: handled })
      const recoveredIds = new Set(list.filter(r => r.recovered).map(r => r.id))
      const fresh = created.filter(s => !recoveredIds.has(s.liveId ?? ''))
      const recovered = created.length - fresh.length
      if (recovered > 0) showToast(`${recovered} unfinished session${recovered === 1 ? '' : 's'} saved`, 'info')
      const last = fresh[fresh.length - 1]
      if (last) onSaved(last, false)
    }).catch(() => {})
  }
  run()
  window.addEventListener('native-live-cardio-result', run)
  return () => window.removeEventListener('native-live-cardio-result', run)
}
