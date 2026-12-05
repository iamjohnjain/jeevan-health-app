import type { WorkoutSession } from '../db'
import { activityFamily } from './cardio'
import { sessionCalories } from './workoutCalories'

/**
 * Badges and run levels, worked out from the saved workouts every time —
 * nothing is stored, so editing or deleting a workout can't leave a badge
 * stranded. Original level names and art (see BadgeArt), inspired by the
 * collect-them feel of running apps.
 */

export type BadgeGroup = 'running' | 'riding' | 'streaks' | 'strength' | 'cardio'
export type BadgeShape = 'medal' | 'hex' | 'octagon' | 'shield'
export type BadgeIcon = 'run' | 'ride' | 'flame' | 'calendar' | 'barbell' | 'trophy' | 'sunrise' | 'moon' | 'bolt' | 'heart' | 'mountain'

export interface BadgeState {
  id: string
  group: BadgeGroup
  title: string
  desc: string
  shape: BadgeShape
  /** Big text on the badge ("5K", "7", "1M"). */
  label: string
  icon: BadgeIcon
  colors: string[]
  earned: boolean
  count: number
  firstDate?: string
  lastDate?: string
  /** Toward the badge while it's locked. */
  progress?: { value: number; target: number; text: string }
}

export interface RunLevel { id: string; name: string; minMi: number; colors: string[] }

export const RUN_LEVELS: RunLevel[] = [
  { id: 'spark',   name: 'Spark',   minMi: 0,    colors: ['#FCD34D', '#FB8A4C'] },
  { id: 'ember',   name: 'Ember',   minMi: 25,   colors: ['#FB8A4C', '#F47C86'] },
  { id: 'flame',   name: 'Flame',   minMi: 100,  colors: ['#F47C86', '#C774E8'] },
  { id: 'blaze',   name: 'Blaze',   minMi: 500,  colors: ['#A66BF5', '#5B7FFF'] },
  { id: 'inferno', name: 'Inferno', minMi: 1000, colors: ['#5B7FFF', '#22D3EE'] },
  { id: 'nova',    name: 'Nova',    minMi: 2500, colors: ['#22D3EE', '#34D399'] },
  { id: 'legend',  name: 'Legend',  minMi: 5000, colors: ['#FB8A4C', '#A66BF5', '#5B7FFF'] },
]

export interface LevelInfo { level: RunLevel; index: number; next?: RunLevel; totalMi: number; toNextMi?: number; pct: number }

const KM_PER_MI = 1.609344
const isRest = (w: WorkoutSession) => w.type === 'cardio' && w.title === 'Rest Day' && !(w.cardioEntries?.length) && !w.exercises?.some(e => !e.isBreak)

export function runLevel(totalMi: number): LevelInfo {
  let index = 0
  RUN_LEVELS.forEach((l, i) => { if (totalMi >= l.minMi) index = i })
  const level = RUN_LEVELS[index], next = RUN_LEVELS[index + 1]
  const pct = next ? Math.min(1, (totalMi - level.minMi) / (next.minMi - level.minMi)) : 1
  return { level, index, next, totalMi, toNextMi: next ? Math.max(0, next.minMi - totalMi) : undefined, pct }
}

interface Hit { date: string }

/** Everything earned so far. `unit` only changes the progress wording. */
export function computeAchievements(workouts: WorkoutSession[], unit: 'mi' | 'km' = 'mi'): { badges: BadgeState[]; level: LevelInfo } {
  const sessions = workouts.filter(w => !isRest(w)).sort((a, b) => a.date.localeCompare(b.date))
  const cardio = sessions.flatMap(w => (w.cardioEntries ?? []).map(c => ({ ...c, date: w.date })))
  const runs = cardio.filter(c => activityFamily(c.type) === 'running')
  const rides = cardio.filter(c => activityFamily(c.type) === 'cycling')
  const fmtDist = (km: number) => unit === 'mi' ? `${(km / KM_PER_MI).toFixed(1)} mi` : `${km.toFixed(1)} km`

  const badges: BadgeState[] = []
  const add = (b: Omit<BadgeState, 'earned' | 'count' | 'firstDate' | 'lastDate'>, hits: Hit[], progress?: BadgeState['progress']) => {
    const dates = hits.map(h => h.date).sort()
    badges.push({ ...b, earned: hits.length > 0, count: hits.length, firstDate: dates[0], lastDate: dates[dates.length - 1], progress: hits.length ? undefined : progress })
  }

  // ── Running milestones (one run at least this far) ──
  const longestRun = Math.max(0, ...runs.map(r => r.distanceKm ?? 0))
  const runMilestones: [string, string, string, number][] = [
    ['run-first', 'First Run', 'Logged your first run.', 0],
    ['run-1mi', 'One Mile', 'Ran a full mile in one go.', KM_PER_MI],
    ['run-5k', '5K', 'Ran 5 kilometres in one run.', 5],
    ['run-10k', '10K', 'Ran 10 kilometres in one run.', 10],
    ['run-half', 'Half Marathon', 'Ran 13.1 miles in one run.', 21.0975],
    ['run-marathon', 'Marathon', 'Ran 26.2 miles in one run.', 42.195],
  ]
  const runLabel: Record<string, string> = { 'run-first': '1st', 'run-1mi': '1MI', 'run-5k': '5K', 'run-10k': '10K', 'run-half': '13.1', 'run-marathon': '26.2' }
  // Each milestone a step further along the brand palette.
  const runColors: Record<string, string[]> = {
    'run-first': ['#FCD34D', '#FB8A4C'], 'run-1mi': ['#FB8A4C', '#F47C86'], 'run-5k': ['#F47C86', '#C774E8'],
    'run-10k': ['#A66BF5', '#5B7FFF'], 'run-half': ['#5B7FFF', '#22D3EE'], 'run-marathon': ['#FB8A4C', '#A66BF5', '#5B7FFF'],
  }
  for (const [id, title, desc, km] of runMilestones) {
    const hits = runs.filter(r => km === 0 ? (r.durationMin > 0 || (r.distanceKm ?? 0) > 0) : (r.distanceKm ?? 0) >= km * 0.99)
    add({ id, group: 'running', title, desc, shape: 'medal', label: runLabel[id], icon: 'run', colors: runColors[id] }, hits,
      km ? { value: longestRun, target: km, text: `Longest ${fmtDist(longestRun)} of ${fmtDist(km)}` } : undefined)
  }

  // ── Riding milestones ──
  const longestRide = Math.max(0, ...rides.map(r => r.distanceKm ?? 0))
  const rideMilestones: [string, string, number, string][] = [
    ['ride-10', 'Ten-Mile Ride', 10, '10'], ['ride-25', 'Quarter Century', 25, '25'],
    ['ride-50', 'Half Century', 50, '50'], ['ride-100', 'Century Ride', 100, '100'],
  ]
  const rideColors: Record<string, string[]> = {
    'ride-10': ['#22D3EE', '#34D399'], 'ride-25': ['#5B7FFF', '#22D3EE'], 'ride-50': ['#A66BF5', '#5B7FFF'], 'ride-100': ['#FB8A4C', '#A66BF5', '#5B7FFF'],
  }
  for (const [id, title, mi, label] of rideMilestones) {
    const km = mi * KM_PER_MI
    add({ id, group: 'riding', title, desc: `Rode ${mi} miles in one ride.`, shape: 'medal', label, icon: 'ride', colors: rideColors[id] },
      rides.filter(r => (r.distanceKm ?? 0) >= km * 0.99), { value: longestRide, target: km, text: `Longest ${fmtDist(longestRide)} of ${fmtDist(km)}` })
  }

  // ── Streaks: consecutive days, and 3-workout weeks ──
  const days = [...new Set(sessions.map(w => w.date))].sort()
  const runsOfDays: { start: string; end: string; len: number }[] = []
  for (const d of days) {
    const last = runsOfDays[runsOfDays.length - 1]
    const prev = last ? new Date(last.end + 'T12:00:00') : null
    if (prev) prev.setDate(prev.getDate() + 1)
    if (last && prev && prev.toISOString().slice(0, 10) === d) { last.end = d; last.len++ }
    else runsOfDays.push({ start: d, end: d, len: 1 })
  }
  const bestStreak = Math.max(0, ...runsOfDays.map(r => r.len))
  for (const n of [3, 7, 14, 30]) {
    add({ id: `streak-${n}`, group: 'streaks', title: `${n}-Day Streak`, desc: `Worked out ${n} days in a row.`, shape: 'hex', label: String(n), icon: 'flame', colors: ['#FB8A4C', '#F47C86'] },
      runsOfDays.filter(r => r.len >= n).map(r => ({ date: r.end })), { value: bestStreak, target: n, text: `Best ${bestStreak} of ${n} days` })
  }
  const weekOf = (date: string) => {
    const d = new Date(date + 'T12:00:00')
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
    return d.toISOString().slice(0, 10)
  }
  const perWeek = new Map<string, Set<string>>()
  for (const d of days) { const k = weekOf(d); perWeek.set(k, (perWeek.get(k) ?? new Set()).add(d)) }
  const strongWeeks = [...perWeek.entries()].filter(([, s]) => s.size >= 3).map(([k]) => k).sort()
  add({ id: 'week-3x', group: 'streaks', title: '3× Week', desc: 'Worked out 3 or more days in one week.', shape: 'hex', label: '3×', icon: 'calendar', colors: ['#A66BF5', '#5B7FFF'] },
    strongWeeks.map(k => ({ date: k })), { value: Math.max(0, ...[...perWeek.values()].map(s => s.size)), target: 3, text: 'Best week so far' })
  const weekRuns: number[] = []
  let cur = 0, prevWeek: string | null = null
  for (const k of strongWeeks) {
    if (prevWeek) {
      const p = new Date(prevWeek + 'T12:00:00'); p.setDate(p.getDate() + 7)
      cur = p.toISOString().slice(0, 10) === k ? cur + 1 : 1
    } else cur = 1
    weekRuns.push(cur)
    prevWeek = k
  }
  const bestWeeks = Math.max(0, ...weekRuns)
  for (const n of [4, 8, 12]) {
    add({ id: `weeks-${n}`, group: 'streaks', title: `${n}-Week Streak`, desc: `${n} weeks in a row with 3+ workouts.`, shape: 'hex', label: `${n}W`, icon: 'calendar', colors: ['#A66BF5', '#5B7FFF'] },
      weekRuns.map((len, i) => ({ len, date: strongWeeks[i] })).filter(r => r.len === n).map(r => ({ date: r.date })),
      { value: bestWeeks, target: n, text: `Best ${bestWeeks} of ${n} weeks` })
  }

  // ── Strength ──
  const prSets = sessions.flatMap(w => w.exercises.flatMap(e => e.sets.filter(s => s.isPR && !s.isWarmup).map(() => ({ date: w.date }))))
  for (const [n, label] of [[1, 'PR'], [10, '10'], [50, '50']] as [number, string][]) {
    add({ id: `pr-${n}`, group: 'strength', title: n === 1 ? 'First PR' : `${n} PRs`, desc: n === 1 ? 'Set your first personal record.' : `Set ${n} personal records.`, shape: 'octagon', label, icon: 'trophy', colors: ['#FCD34D', '#FB8A4C'] },
      prSets.length >= n ? prSets.slice(n - 1).map(p => p) : [], { value: prSets.length, target: n, text: `${prSets.length} of ${n} PRs` })
  }
  const vol = (w: WorkoutSession) => w.exercises.reduce((n, e) => n + e.sets.reduce((m, s) => m + (s.isWarmup ? 0 : s.weightLbs * s.reps), 0), 0)
  const bestSessionVol = Math.max(0, ...sessions.map(vol))
  add({ id: 'vol-10k', group: 'strength', title: 'Ten-Ton Session', desc: 'Moved 10,000 lbs in one workout.', shape: 'octagon', label: '10K', icon: 'barbell', colors: ['#A66BF5', '#F47C86'] },
    sessions.filter(w => vol(w) >= 10000).map(w => ({ date: w.date })), { value: bestSessionVol, target: 10000, text: `Best ${Math.round(bestSessionVol).toLocaleString()} of 10,000 lbs` })
  let running = 0
  const volHits = (target: number) => { running = 0; const out: Hit[] = []; for (const w of sessions) { running += vol(w); if (running >= target && !out.length) out.push({ date: w.date }) } return out }
  const lifetime = sessions.reduce((n, w) => n + vol(w), 0)
  add({ id: 'vol-100k', group: 'strength', title: '100K Club', desc: 'Lifted 100,000 lbs in total.', shape: 'octagon', label: '100K', icon: 'barbell', colors: ['#5B7FFF', '#A66BF5'] },
    volHits(100000), { value: lifetime, target: 100000, text: `${Math.round(lifetime / 1000)}K of 100K lbs` })
  add({ id: 'vol-1m', group: 'strength', title: 'Million Pound Club', desc: 'Lifted 1,000,000 lbs in total.', shape: 'octagon', label: '1M', icon: 'barbell', colors: ['#FB8A4C', '#A66BF5', '#5B7FFF'] },
    volHits(1000000), { value: lifetime, target: 1000000, text: `${Math.round(lifetime / 1000)}K of 1M lbs` })
  const best = (re: RegExp, not?: RegExp) => {
    let b = 0, date = ''
    for (const w of sessions) for (const e of w.exercises) {
      if (!re.test(e.name) || (not && not.test(e.name))) continue
      for (const s of e.sets) {
        if (s.isWarmup || !s.reps || !s.weightLbs) continue
        const e1 = s.reps === 1 ? s.weightLbs : s.weightLbs * (1 + s.reps / 30)
        if (e1 > b) { b = e1; date = w.date }
      }
    }
    return { b, date }
  }
  const sq = best(/squat/i, /split|jump|goblet|front|hack/i), bp = best(/bench/i, /incline/i), dl = best(/dead ?lift/i, /romanian|rdl|stiff/i)
  const total = sq.b + bp.b + dl.b
  add({ id: 'club-1000', group: 'strength', title: '1,000-lb Club', desc: 'Squat + bench + deadlift (estimated maxes) total 1,000 lbs.', shape: 'octagon', label: '1000', icon: 'barbell', colors: ['#FCD34D', '#A66BF5'] },
    total >= 1000 ? [{ date: [sq.date, bp.date, dl.date].sort().pop()! }] : [], { value: total, target: 1000, text: `${Math.round(total)} of 1,000 lbs` })

  // ── Cardio ──
  const calHits = sessions.filter(w => (sessionCalories(w)?.kcal ?? 0) >= 500).map(w => ({ date: w.date }))
  add({ id: 'cal-500', group: 'cardio', title: 'Furnace', desc: 'Burned 500 calories in one workout.', shape: 'medal', label: '500', icon: 'bolt', colors: ['#FB8A4C', '#F47C86'] },
    calHits, { value: Math.max(0, ...sessions.map(w => sessionCalories(w)?.kcal ?? 0)), target: 500, text: 'Best session so far' })
  const minsPerWeek = new Map<string, number>()
  for (const w of sessions) {
    const cm = (w.cardioEntries ?? []).reduce((n, c) => n + (c.durationMin || 0), 0)
    minsPerWeek.set(weekOf(w.date), (minsPerWeek.get(weekOf(w.date)) ?? 0) + Math.max(w.durationMin || 0, cm))
  }
  add({ id: 'active-150', group: 'cardio', title: 'Active Week', desc: '150 active minutes in one week.', shape: 'medal', label: '150', icon: 'heart', colors: ['#34D399', '#22D3EE'] },
    [...minsPerWeek.entries()].filter(([, m]) => m >= 150).map(([k]) => ({ date: k })),
    { value: Math.max(0, ...minsPerWeek.values()), target: 150, text: 'Best week so far' })
  const hourOf = (w: WorkoutSession) => w.startTime ? new Date(w.startTime).getHours() : (w.cardioEntries?.find(c => c.startTime)?.startTime ? new Date(w.cardioEntries.find(c => c.startTime)!.startTime!).getHours() : null)
  add({ id: 'early-bird', group: 'cardio', title: 'Early Bird', desc: 'Started a workout before 7 AM.', shape: 'medal', label: '6AM', icon: 'sunrise', colors: ['#FCD34D', '#FB8A4C'] },
    sessions.filter(w => { const h = hourOf(w); return h != null && h < 7 }).map(w => ({ date: w.date })))
  add({ id: 'night-owl', group: 'cardio', title: 'Night Owl', desc: 'Started a workout after 9 PM.', shape: 'medal', label: '9PM', icon: 'moon', colors: ['#5B7FFF', '#A66BF5'] },
    sessions.filter(w => { const h = hourOf(w); return h != null && h >= 21 }).map(w => ({ date: w.date })))
  const hikes = cardio.filter(c => activityFamily(c.type) === 'hiking')
  add({ id: 'trailblazer', group: 'cardio', title: 'Trailblazer', desc: 'Logged your first hike.', shape: 'medal', label: 'HIKE', icon: 'mountain', colors: ['#34D399', '#5B7FFF'] }, hikes)

  const totalMi = runs.reduce((n, r) => n + (r.distanceKm ?? 0), 0) / KM_PER_MI
  return { badges, level: runLevel(totalMi) }
}

/** Badges newly earned (or earned again) between two snapshots. */
export function newlyEarned(before: BadgeState[], after: BadgeState[]): BadgeState[] {
  const prev = new Map(before.map(b => [b.id, b.count]))
  return after.filter(b => b.earned && b.count > (prev.get(b.id) ?? 0))
}
