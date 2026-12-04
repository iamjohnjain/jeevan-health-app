import { supabase, isSupabaseConfigured } from './supabase'
import { withTimeout } from '../context/AuthContext'
import { getSetting, setSetting } from '../db'
import { execGetHealthContext } from './coachTools'
import { compressImageToDataUrl } from './imageUtils'

// Client for the coach-insight edge function. Every call is cached in the
// settings store under a key that changes when the answer should (today's
// date, the week, a photo pair), so the AI runs once per day/week/pair and
// the UI is instant afterwards. Any failure resolves to null — callers just
// don't render the AI piece (no error screens).

export const isAiInsightsAvailable = isSupabaseConfigured

export interface DailyAiNote { tone: 'win' | 'action' | 'watch'; title: string; body: string }
export interface PhotoInsight { observations: string[]; caveat: string }

const TIMEOUT_MS = 30_000
const inflight = new Map<string, Promise<unknown>>()

async function invoke<T>(kind: string, context: unknown, images?: string[]): Promise<T | null> {
  if (!supabase) return null
  try {
    const { data, error } = await withTimeout(
      () => supabase!.functions.invoke<{ ok: boolean; result?: T }>('coach-insight', {
        body: { kind, context: JSON.stringify(context), images },
      }),
      TIMEOUT_MS,
    )
    return !error && data?.ok && data.result ? data.result : null
  } catch {
    return null
  }
}

async function cached<T>(key: string, force: boolean, run: () => Promise<T | null>): Promise<T | null> {
  const k = `ai-insight:${key}`
  if (!force) {
    const hit = await getSetting<T | null>(k, null)
    if (hit) return hit
  }
  if (inflight.has(k)) return inflight.get(k) as Promise<T | null>
  const p = run().then(async r => { if (r) await setSetting(k, r); return r }).finally(() => inflight.delete(k))
  inflight.set(k, p)
  return p
}

const clientTime = () => new Date().toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** Today's AI coach notes. Re-generated at most every 3 hours so they keep
    up with what's been logged since, or on demand with force. */
export async function getDailyNotes(date: string, force = false): Promise<DailyAiNote[] | null> {
  const slot = Math.floor(new Date().getHours() / 3)
  const r = await cached<{ notes: DailyAiNote[] }>(`daily:${date}:${slot}`, force, async () => {
    const ctx = await execGetHealthContext()
    return invoke('daily', { now: clientTime(), ...ctx })
  })
  const notes = r?.notes?.filter(n => n && n.title && n.body).slice(0, 3)
  return notes?.length ? notes : null
}

/** The coach's take on a finished week. */
export async function getWeeklyTake(review: { weekStart: string; stats: { workoutCount: number } } & object): Promise<string | null> {
  const r = await cached<{ take: string }>(`weekly2:${review.weekStart}:${review.stats.workoutCount}`, false, async () => {
    const ctx = await execGetHealthContext()
    return invoke('weekly', { weekReview: review, ...ctx })
  })
  return r?.take?.trim() || null
}

/** Why today's suggested workout fits. */
export async function getWorkoutNote(date: string, suggestion: object): Promise<string | null> {
  const r = await cached<{ note: string }>(`workout:${date}:${JSON.stringify(suggestion).length}`, false, async () => {
    const ctx = await execGetHealthContext()
    return invoke('workout', { now: clientTime(), suggestion, ...ctx })
  })
  return r?.note?.trim() || null
}

const shrink = async (url: string) => {
  try { return await compressImageToDataUrl(await (await fetch(url)).blob(), 1024, 0.8) } catch { return url }
}

/** Visible changes between two progress photos (earlier first). Sends the
    two photos to the AI — only ever called from an explicit tap. */
export async function getPhotoInsight(
  a: { id: string; date: string; weightLbs?: number | null; photoDataUrl: string },
  b: { id: string; date: string; weightLbs?: number | null; photoDataUrl: string },
): Promise<PhotoInsight | null> {
  const [first, second] = a.date <= b.date ? [a, b] : [b, a]
  const r = await cached<PhotoInsight>(`photos:${first.id}:${second.id}`, false, async () =>
    invoke('photos', {
      earlier: { date: first.date, weightLbs: first.weightLbs ?? null },
      later: { date: second.date, weightLbs: second.weightLbs ?? null },
    }, await Promise.all([first, second].map(p => shrink(p.photoDataUrl)))))
  return r?.observations?.length ? { observations: r.observations.slice(0, 4), caveat: r.caveat ?? '' } : null
}
