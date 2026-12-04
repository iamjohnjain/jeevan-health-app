import { progressionStep } from './exerciseScience'

/**
 * Set coach — turns what the user has logged (weight, reps, and the optional
 * per-set RPE + note) into the next-set hint shown on every exercise, both
 * in the day log and during a live / template workout.
 *
 * Principles:
 * - Progression is the goal, but only when the last effort says there's room
 *   (RPE ≤ 8). Hard sets (RPE 9+) hold or ease the load instead of pushing.
 * - RPE and notes are optional. With no RPE it falls back to the rep-based
 *   rule the app always used, so skipping them never breaks anything.
 * - A note that mentions pain/injury always wins: no increases, keep it light.
 * - Jumps stay small and realistic: ~2–10% of the load rounded to real plates
 *   (progressionStep in exerciseScience.ts), or −5% to back off.
 */

export interface CoachSet {
  reps: number
  weightLbs: number
  rpe?: number
  note?: string
  isWarmup?: boolean
}

export interface CoachHint {
  weightLbs: number
  reps: number
  /** One short line shown under the exercise name. */
  message: string
  tone: 'push' | 'hold' | 'ease' | 'caution'
  /** True when based on sets done earlier in THIS workout. */
  live: boolean
}

/** RPE choices offered in the picker (Reps-in-Reserve based scale). */
/** Effort scale in plain words. Stored as RPE numbers so history, the AI
    coach and charts keep working; 11 is reserved for "failed a rep". */
export const RPE_LEVELS = [
  { value: 5,  label: 'Easy',          detail: 'Could do 5+ more reps',        tone: 'easy' },
  { value: 6,  label: 'Comfortable',   detail: '4 reps left',                  tone: 'easy' },
  { value: 7,  label: 'Working',       detail: '3 reps left',                  tone: 'mid' },
  { value: 8,  label: 'Hard',          detail: '2 reps left',                  tone: 'mid' },
  { value: 9,  label: 'Very Hard',     detail: '1 rep left',                   tone: 'hard' },
  { value: 10, label: 'All-Out',       detail: 'Completed it, nothing left',   tone: 'max' },
  { value: 11, label: 'Failed A Rep',  detail: "Couldn't finish the last rep", tone: 'fail' },
] as const
export const RPE_OPTIONS = RPE_LEVELS.map(l => l.value)

export function rpeLabel(rpe: number): string {
  if (rpe >= 11) return 'Failed A Rep'
  const l = [...RPE_LEVELS].reverse().find(x => rpe >= x.value)
  return l ? l.label : 'Easy'
}

export function rpeMeaning(rpe: number): string {
  if (rpe >= 11) return "Failed a rep — couldn't finish it"
  if (rpe >= 10) return 'All-out, completed with nothing left'
  if (rpe >= 9.5) return 'Maybe 1 more rep'
  if (rpe >= 9) return '1 rep left'
  if (rpe >= 8.5) return '1–2 reps left'
  if (rpe >= 8) return '2 reps left'
  if (rpe >= 7.5) return '2–3 reps left'
  if (rpe >= 7) return '3 reps left'
  if (rpe >= 6) return '4 reps left'
  return '5+ reps left — easy'
}

const PAIN_WORDS = /\b(pain|painful|hurt|hurts|hurting|injur\w*|tweak\w*|strain\w*|sharp|pinch\w*|sprain\w*|ache|aching)\b/i

export function mentionsPain(note?: string): boolean {
  return !!note && PAIN_WORDS.test(note)
}

/** Realistic load step (~2–10% of the weight, rounded to loadable plates). */
export function weightIncrement(equipment?: string, weightLbs = 200): number {
  return progressionStep(weightLbs, equipment)
}

const roundTo = (n: number, step: number) => Math.max(0, Math.round(n / step) * step)
const isWorking = (s: CoachSet) => !s.isWarmup && s.reps > 0 && s.weightLbs > 0

/** Heaviest-by-e1RM working set, the session's "top set". */
function topSet(sets: CoachSet[]): CoachSet | null {
  let best: CoachSet | null = null
  let bestE = 0
  for (const s of sets) {
    if (!isWorking(s)) continue
    const e = s.weightLbs * (1 + s.reps / 30)
    if (e > bestE) { best = s; bestE = e }
  }
  return best
}

function quoteNote(note?: string): string {
  if (!note) return ''
  const t = note.trim().replace(/\s+/g, ' ')
  return t.length > 48 ? `${t.slice(0, 45)}…` : t
}

/**
 * @param lastSession  this exercise's sets from the most recent previous session (may be empty)
 * @param current      this exercise's sets in the workout being logged right now
 * @param equipment    for the weight increment (dumbbell +5, bodyweight 0, else +10)
 */
export function coachNextSet(lastSession: CoachSet[], current: CoachSet[], equipment?: string): CoachHint | null {

  // ── Live: react to the most recent working set done in this workout ──
  const doneToday = current.filter(isWorking)
  const latest = doneToday[doneToday.length - 1]
  if (latest) {
    const { weightLbs: w, reps: r, rpe, note } = latest
    const inc = weightIncrement(equipment, w)
    if (mentionsPain(note)) {
      return { weightLbs: roundTo(w * 0.9, 2.5), reps: r, tone: 'caution', live: true,
        message: `Pain noted. Drop 10% or stop.` }
    }
    if (rpe != null && rpe >= 11) {
      return { weightLbs: roundTo(w * 0.9, 2.5), reps: r, tone: 'ease', live: true,
        message: `Missed a rep. Drop 10%, keep it clean.` }
    }
    if (note && /\b(form (broke|slipped|went)|sloppy|grip (gave|slipp))/i.test(note)) {
      return { weightLbs: roundTo(w * 0.95, 2.5), reps: r, tone: 'caution', live: true,
        message: `Form slipped. Take 5% off.` }
    }
    if (rpe != null) {
      if (rpe <= 7 && inc > 0) {
        return { weightLbs: w + inc, reps: r, tone: 'push', live: true,
          message: `Felt easy. Add ${inc} lbs.` }
      }
      if (rpe <= 7) {
        return { weightLbs: w, reps: r + 2, tone: 'push', live: true,
          message: `Felt easy. Go for 2 more reps.` }
      }
      if (rpe <= 8.5) {
        return { weightLbs: w, reps: r, tone: 'hold', live: true,
          message: `Right in the zone. Repeat it.` }
      }
      if (rpe < 10) {
        return { weightLbs: w, reps: Math.max(1, r - 1), tone: 'hold', live: true,
          message: `Getting hard. Hold ${w}, lose a rep if needed.` }
      }
      return { weightLbs: roundTo(w * 0.95, 2.5), reps: r, tone: 'ease', live: true,
        message: `Max effort. Drop 5% next set.` }
    }
    // No RPE: compare against last session's top set so the hint still
    // reacts to every number typed.
    const prevTop = topSet(lastSession)
    if (prevTop) {
      if (w > prevTop.weightLbs || (w === prevTop.weightLbs && r > prevTop.reps)) {
        return { weightLbs: w, reps: r, tone: 'push', live: true, message: `Beat last time. Hold ${w} lbs.` }
      }
      if (w === prevTop.weightLbs && r === prevTop.reps) {
        return { weightLbs: w, reps: r + 1, tone: 'push', live: true, message: `Matched last time. Go for ${r + 1}.` }
      }
      return { weightLbs: prevTop.weightLbs, reps: prevTop.reps, tone: 'hold', live: true,
        message: `Build to ${prevTop.weightLbs} × ${prevTop.reps}.` }
    }
  }

  // ── Before the first working set: plan from last session ──
  const top = topSet(lastSession)
  if (!top) {
    if (!latest) return null
    return { weightLbs: latest.weightLbs, reps: latest.reps, tone: 'hold', live: true,
      message: 'Rate the set and hints will adapt.' }
  }
  const { weightLbs: w, reps: r, rpe } = top
  const inc = weightIncrement(equipment, w)
  const anyPain = lastSession.some(s => mentionsPain(s.note))
  const prefix = `Last time: ${w} lbs × ${r}${rpe != null ? ` @ RPE ${rpe}` : ''}.`

  if (anyPain) {
    return { weightLbs: w, reps: r, tone: 'caution', live: false,
      message: `${prefix} You noted "${quoteNote(lastSession.find(s => mentionsPain(s.note))?.note)}" — hold the weight.` }
  }

  let hint: CoachHint
  if (rpe != null) {
    if (rpe <= 7 && inc > 0) {
      hint = { weightLbs: w + inc, reps: r, tone: 'push', live: false, message: `${prefix} Felt easy. Add ${inc} lbs.` }
    } else if (rpe <= 8.5) {
      hint = r >= 8 && inc > 0
        ? { weightLbs: w + inc, reps: Math.max(r - 2, 5), tone: 'push', live: false, message: `${prefix} Ready to add weight.` }
        : { weightLbs: w, reps: r + 1, tone: 'push', live: false, message: `${prefix} Aim for 1 more rep.` }
    } else if (rpe < 10) {
      hint = { weightLbs: w, reps: r, tone: 'hold', live: false, message: `${prefix} Match it before adding weight.` }
    } else if (rpe >= 11) {
      hint = { weightLbs: roundTo(w * 0.9, 2.5), reps: r, tone: 'ease', live: false, message: `${prefix} Start 10% lighter.` }
    } else {
      hint = { weightLbs: roundTo(w * 0.95, 2.5), reps: r, tone: 'ease', live: false, message: `${prefix} Start 5% lighter, build up.` }
    }
  } else if (r >= 8 && inc > 0) {
    hint = { weightLbs: w + inc, reps: r, tone: 'push', live: false, message: `${prefix} Ready to add weight.` }
  } else if (r >= 8) {
    hint = { weightLbs: w, reps: r + 1, tone: 'push', live: false, message: `${prefix} Try 1 more rep.` }
  } else {
    hint = { weightLbs: w, reps: r + 1, tone: 'hold', live: false, message: `${prefix} Hold the weight, add a rep.` }
  }
  return hint
}
