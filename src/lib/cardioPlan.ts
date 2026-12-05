import { getSetting, setSetting } from '../db'
import { activityFamily } from './cardio'

/**
 * Cardio goals (set once in a short onboarding) and today's suggested
 * session. The suggestion is rule-based — standard training structure,
 * not AI: easy days build the base, one or two quality days a week for
 * speed, a weekly long session that grows ~10% for distance/duration, and
 * an easy day after anything hard.
 */

export type CardioFocus = 'health' | 'speed' | 'distance' | 'duration' | 'calories' | 'race'
export type GpsActivity = 'running' | 'cycling' | 'walking' | 'hiking'

export interface CardioGoals {
  focus: CardioFocus
  activity: GpsActivity
  daysPerWeek: number
  /** speed: the distance the target time is for; distance/race: the goal distance. */
  targetDistanceKm?: number
  /** speed: finish time to beat for targetDistanceKm. */
  targetTimeMin?: number
  /** duration: session length to build to. */
  targetDurationMin?: number
  /** calories: per session. */
  targetCalories?: number
  /** health: weekly active minutes (150 is the standard minimum). */
  weeklyMinutes?: number
  raceDate?: string
  /** What's comfortable today, as a starting point. */
  currentDistanceKm?: number
  updatedAt: string
}

const KEY = 'cardio-goals'
export const CARDIO_GOALS_EVENT = 'cardio-goals-changed'

export async function getCardioGoals(): Promise<CardioGoals | null> {
  return getSetting<CardioGoals | null>(KEY, null)
}
export async function saveCardioGoals(g: Omit<CardioGoals, 'updatedAt'>): Promise<void> {
  await setSetting(KEY, { ...g, updatedAt: new Date().toISOString() })
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(CARDIO_GOALS_EVENT))
}

export interface PastSession { date: string; type: string; durationMin: number; distanceKm?: number }

export interface CardioSuggestion {
  activity: GpsActivity
  kind: 'easy' | 'tempo' | 'intervals' | 'long' | 'recovery' | 'steady' | 'calorie'
  title: string
  why: string
  target: { distanceKm?: number; durationMin?: number; calories?: number }
  /** Run/walk/hike: min per km range. */
  paceMinPerKm?: [number, number]
  /** Ride: km/h range. */
  speedKmh?: [number, number]
  /** Interval/tempo structure, plain words. */
  structure?: string
}

const DEFAULTS: Record<GpsActivity, { distKm: number; paceMinPerKm: number; noun: string; easy: string; long: string }> = {
  running: { distKm: 3.2, paceMinPerKm: 6.6, noun: 'Run', easy: 'Easy Run', long: 'Long Run' },
  walking: { distKm: 3.2, paceMinPerKm: 10.5, noun: 'Walk', easy: 'Brisk Walk', long: 'Long Walk' },
  hiking: { distKm: 5, paceMinPerKm: 13, noun: 'Hike', easy: 'Easy Hike', long: 'Long Hike' },
  cycling: { distKm: 16, paceMinPerKm: 60 / 22, noun: 'Ride', easy: 'Endurance Ride', long: 'Long Ride' },
}

const median = (xs: number[]) => {
  if (!xs.length) return undefined
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const round = (x: number, step: number) => Math.round(x / step) * step
const dayDiff = (a: string, b: string) => Math.round((new Date(b + 'T12:00:00').getTime() - new Date(a + 'T12:00:00').getTime()) / 86400000)
const mondayOf = (date: string) => {
  const d = new Date(date + 'T12:00:00')
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Today's suggested session for the goal's activity. `history` is past
    sessions (newest first is fine — it's sorted here). */
export function suggestCardio(goals: CardioGoals | null, history: PastSession[], today: string, activity?: GpsActivity): CardioSuggestion {
  const act: GpsActivity = activity ?? goals?.activity ?? 'running'
  // Goals are set for one activity. For another, keep the intent but drop
  // the numbers — a 5K time or a comfortable run distance means nothing on a bike.
  if (goals && act !== goals.activity) {
    goals = {
      ...goals,
      focus: goals.focus === 'distance' || goals.focus === 'race' ? 'duration' : goals.focus,
      targetDistanceKm: undefined, targetTimeMin: undefined, currentDistanceKm: undefined, raceDate: undefined,
    }
  }
  const d = DEFAULTS[act]
  const fam = activityFamily(act)
  const past = history.filter(h => activityFamily(h.type) === fam && h.date < today && (h.durationMin > 0 || (h.distanceKm ?? 0) > 0))
    .sort((a, b) => b.date.localeCompare(a.date))
  const recent = past.slice(0, 6)
  const withDist = recent.filter(h => (h.distanceKm ?? 0) > 0 && h.durationMin > 0)
  const baseDist = median(withDist.map(h => h.distanceKm!)) ?? goals?.currentDistanceKm ?? d.distKm
  const basePace = median(withDist.map(h => h.durationMin / h.distanceKm!)) ?? d.paceMinPerKm
  const last = past[0]
  const lastWasHard = !!last && dayDiff(last.date, today) <= 1 && ((last.distanceKm ?? 0) >= baseDist * 1.3 || last.durationMin >= 50)
  const weekStart = mondayOf(today)
  const thisWeek = past.filter(h => h.date >= weekStart)
  const longDone = thisWeek.some(h => (h.distanceKm ?? 0) >= baseDist * 1.3)
  const dow = new Date(today + 'T12:00:00').getDay() // 0 Sun … 6 Sat
  const weekend = dow === 0 || dow === 6
  const ride = act === 'cycling'
  const rangeAround = (p: number, lo: number, hi: number): [number, number] => [p + lo, p + hi]
  const easyPace = rangeAround(basePace, ride ? 0 : 0.35, ride ? 0 : 0.75)
  const speedRange = (km_h: number): [number, number] => [round(km_h * 0.9, 0.5), round(km_h * 1.0, 0.5)]
  const baseSpeed = 60 / basePace

  const easy = (why: string, distKm = baseDist): CardioSuggestion => ({
    activity: act, kind: 'easy', title: d.easy, why,
    target: { distanceKm: round(distKm, ride ? 1 : 0.1) },
    ...(ride ? { speedKmh: speedRange(baseSpeed) } : { paceMinPerKm: easyPace }),
  })

  if (!goals) return easy('A comfortable session to build your base. Set your cardio goals for a plan that fits them.')
  if (lastWasHard) {
    return {
      activity: act, kind: 'recovery', title: `Recovery ${d.noun}`,
      why: 'Yesterday was a big one — keep today short and easy so you come back stronger.',
      target: { durationMin: ride ? 30 : 20 },
      ...(ride ? { speedKmh: [round(baseSpeed * 0.75, 0.5), round(baseSpeed * 0.85, 0.5)] as [number, number] } : { paceMinPerKm: rangeAround(basePace, 0.6, 1.0) }),
    }
  }

  switch (goals.focus) {
    case 'speed': {
      const goalPace = goals.targetDistanceKm && goals.targetTimeMin ? goals.targetTimeMin / goals.targetDistanceKm : basePace * 0.93
      const qualityDone = thisWeek.filter(h => h.durationMin > 0 && h.distanceKm && h.durationMin / h.distanceKm <= basePace * 0.97).length
      if (qualityDone >= 2 || weekend) return easy(`Easy miles make the fast ones possible — keep it conversational.`)
      if (thisWeek.length % 2 === 0) {
        return {
          activity: act, kind: 'intervals', title: ride ? 'Interval Ride' : 'Speed Intervals',
          why: ride ? 'Short, hard efforts lift the speed you can hold.' : 'Short, fast repeats at goal pace teach your legs the speed.',
          target: { durationMin: ride ? 45 : 35 },
          ...(ride ? { speedKmh: speedRange(baseSpeed * 1.12) } : { paceMinPerKm: [goalPace - 0.1, goalPace] as [number, number] }),
          structure: ride ? '5 × 4 min hard, 3 min easy between'
            : act === 'running' ? '6 × 400 m at goal pace, 90 s easy jog between' : '6 × 2 min fast, 2 min easy between',
        }
      }
      return {
        activity: act, kind: 'tempo', title: ride ? 'Tempo Ride' : 'Tempo Run',
        why: 'Comfortably hard for 20 minutes — the session that moves race pace the most.',
        target: { durationMin: ride ? 50 : 35 },
        ...(ride ? { speedKmh: speedRange(baseSpeed * 1.06) } : { paceMinPerKm: [goalPace + 0.15, goalPace + 0.3] as [number, number] }),
        structure: ride ? '10 min easy, 25 min steady-hard, 10 min easy' : '10 min easy, 20 min at tempo, 5 min easy',
      }
    }
    case 'distance':
    case 'race': {
      const goalKm = goals.targetDistanceKm ?? baseDist * 2
      const cap = goals.focus === 'race' && goalKm > 30 ? 32 : goalKm
      const lastLong = Math.max(0, ...past.filter(h => dayDiff(h.date, today) <= 21).map(h => h.distanceKm ?? 0))
      if ((weekend || dow === 5) && !longDone) {
        const next = Math.min(cap, Math.max(baseDist * 1.3, lastLong * 1.1))
        const left = goals.raceDate ? dayDiff(today, goals.raceDate) : undefined
        const taper = left != null && left >= 0 && left <= 10
        return {
          activity: act, kind: 'long', title: taper ? `Taper ${d.noun}` : d.long,
          why: taper ? `${left} days to race day — shorter now so you arrive fresh.`
            : 'Builds toward your goal distance — about 10% more than your recent longest.',
          target: { distanceKm: round(taper ? baseDist : next, ride ? 1 : 0.1) },
          ...(ride ? { speedKmh: speedRange(baseSpeed * 0.95) } : { paceMinPerKm: rangeAround(basePace, 0.45, 0.9) }),
        }
      }
      return easy('An easy day between long efforts — this is where endurance is built.')
    }
    case 'duration': {
      const goalMin = goals.targetDurationMin ?? 45
      const lastLongMin = Math.max(0, ...past.filter(h => dayDiff(h.date, today) <= 21).map(h => h.durationMin))
      if (weekend && !thisWeek.some(h => h.durationMin >= goalMin * 0.8)) {
        const next = Math.min(goalMin, Math.max(25, round(lastLongMin * 1.1, 5)))
        return {
          activity: act, kind: 'long', title: d.long,
          why: `Working up to ${goalMin} minutes — about 10% longer than your recent longest.`,
          target: { durationMin: next },
          ...(ride ? { speedKmh: speedRange(baseSpeed * 0.95) } : { paceMinPerKm: rangeAround(basePace, 0.45, 0.9) }),
        }
      }
      return { ...easy('Steady and easy — consistency is what makes the long ones feel short.'), target: { durationMin: Math.max(20, round(goalMin * 0.6, 5)) } }
    }
    case 'calories': {
      const cal = goals.targetCalories ?? 300
      return {
        activity: act, kind: 'calorie', title: `${cal}-Calorie ${d.noun}`,
        why: `Steady effort until you've burned about ${cal} calories — your session goal.`,
        target: { calories: cal },
        ...(ride ? { speedKmh: speedRange(baseSpeed) } : { paceMinPerKm: rangeAround(basePace, 0.1, 0.4) }),
      }
    }
    case 'health':
    default: {
      const weekly = goals.weeklyMinutes ?? 150
      const done = thisWeek.reduce((n, h) => n + h.durationMin, 0)
      const daysLeft = Math.max(1, 7 - ((dow + 6) % 7))
      const sessionsLeft = Math.max(1, Math.min(daysLeft, goals.daysPerWeek - thisWeek.length))
      const mins = Math.max(20, Math.min(60, round((weekly - done) / sessionsLeft, 5)))
      return {
        activity: act, kind: 'steady', title: d.easy,
        why: done >= weekly ? `You've hit ${weekly} active minutes this week — this one's a bonus.` : `${Math.max(0, Math.round(weekly - done))} of your ${weekly} weekly minutes to go.`,
        target: { durationMin: mins },
        ...(ride ? { speedKmh: speedRange(baseSpeed * 0.95) } : { paceMinPerKm: easyPace }),
      }
    }
  }
}
