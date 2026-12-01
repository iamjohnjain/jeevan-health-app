/**
 * Metabolic calibration from real data.
 *
 * Instead of trusting an equation-based estimate (height/weight/age/activity),
 * this measures the user's actual Total Daily Energy Expenditure (TDEE):
 *
 *   TDEE = average daily calories eaten − (weight trend in lbs/day × 3,500)
 *
 * 1 lb of body fat ≈ 3,500 kcal. The weight trend is a least-squares slope
 * across every weigh-in, so normal day-to-day water swings largely cancel out
 * instead of being read as fat gain/loss.
 *
 * The same identity runs the weekly check: expected change vs actual change.
 * If the user should have lost ≥ 1 lb but didn't, either food is being
 * under-measured or their burn has changed — and the burn is re-measured.
 */

export const KCAL_PER_LB = 3500
const LB_PER_KG = 2.20462

export interface DayRecord {
  date: string            // YYYY-MM-DD
  caloriesIn?: number     // total eaten that day (undefined = not logged)
  weightLbs?: number      // morning weigh-in (undefined = none)
}

export interface Calibration {
  tdee: number                    // measured daily burn, kcal
  avgIntake: number               // kcal/day over logged days
  trendLbsPerWeek: number         // negative = losing
  loggedDays: number
  weighIns: number
  days: number                    // calendar span covered
  confidence: 'high' | 'medium' | 'low'
  /** Set when the result looks implausible next to the equation estimate. */
  warning?: string
}

const dayIndex = (d: string) => Math.round(new Date(d + 'T12:00:00').getTime() / 86_400_000)

/** Least-squares slope of weight (lbs) per day. Needs ≥ 2 distinct days. */
export function weightSlopePerDay(points: { date: string; weightLbs: number }[]): number | null {
  if (points.length < 2) return null
  const xs = points.map(p => dayIndex(p.date))
  const ys = points.map(p => p.weightLbs)
  const n = xs.length
  const mx = xs.reduce((a, b) => a + b, 0) / n
  const my = ys.reduce((a, b) => a + b, 0) / n
  let num = 0, den = 0
  for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2 }
  return den === 0 ? null : num / den
}

/** Requirements for a trustworthy 7-day calibration. */
export const CALIBRATION_MIN = { loggedDays: 5, weighIns: 4, spanDays: 6 }

/**
 * Measure TDEE from day records. Returns null until there's enough data
 * (≥ 5 days of full food logs and ≥ 4 weigh-ins spanning ≥ 6 days).
 * `equationTdee` (Mifflin-St Jeor × activity) is only used to sanity-check.
 */
export function calibrateTdee(days: DayRecord[], equationTdee?: number): Calibration | null {
  const logged = days.filter(d => d.caloriesIn != null && d.caloriesIn > 0)
  const weighed = days.filter(d => d.weightLbs != null && d.weightLbs > 0) as { date: string; weightLbs: number }[]
  if (logged.length < CALIBRATION_MIN.loggedDays || weighed.length < CALIBRATION_MIN.weighIns) return null
  const sortedW = [...weighed].sort((a, b) => a.date.localeCompare(b.date))
  const span = dayIndex(sortedW[sortedW.length - 1].date) - dayIndex(sortedW[0].date)
  if (span < CALIBRATION_MIN.spanDays) return null

  const slope = weightSlopePerDay(sortedW)
  if (slope == null) return null
  const avgIntake = logged.reduce((s, d) => s + (d.caloriesIn as number), 0) / logged.length
  const tdee = avgIntake - slope * KCAL_PER_LB

  const completeness = Math.min(logged.length, weighed.length) / 7
  let confidence: Calibration['confidence'] = completeness >= 1 ? 'high' : completeness >= 0.7 ? 'medium' : 'low'
  let warning: string | undefined
  if (equationTdee && equationTdee > 0) {
    const ratio = tdee / equationTdee
    if (ratio < 0.7) {
      warning = 'Your measured burn came out much lower than expected — that usually means some food went unlogged (oils, drinks, snacks, bites). Try weighing food for a more accurate result.'
      confidence = 'low'
    } else if (ratio > 1.4) {
      warning = 'Your measured burn came out much higher than expected — a large water-weight drop (e.g. less salt or carbs) can do this. A second week will confirm it.'
      confidence = 'low'
    }
  }
  return {
    tdee: Math.round(tdee),
    avgIntake: Math.round(avgIntake),
    trendLbsPerWeek: +(slope * 7).toFixed(2),
    loggedDays: logged.length,
    weighIns: weighed.length,
    days: span + 1,
    confidence,
    warning,
  }
}

/** Daily calories for a goal pace (lbs/week; positive = lose, negative = gain). */
export function targetCalories(tdee: number, paceLbsPerWeek: number, minSafe: number): number {
  const raw = tdee - (paceLbsPerWeek * KCAL_PER_LB) / 7
  return Math.max(minSafe, Math.round(raw / 10) * 10)
}

/** Predicted weekly weight change (lbs, negative = loss) for an intake. */
export function predictedWeeklyChange(intake: number, tdee: number): number {
  return +(((intake - tdee) * 7) / KCAL_PER_LB).toFixed(2)
}

export type WeeklyVerdict = 'on-track' | 'ahead' | 'behind' | 'not-enough-data'

export interface WeeklyReview {
  verdict: WeeklyVerdict
  expectedChangeLbs: number       // from logged intake vs current TDEE (negative = loss)
  actualChangeLbs: number         // from the weight trend over the week
  deficitPerDay: number           // TDEE − avg intake
  newTdee?: number                // re-measured burn when off track
  message: string
}

/**
 * Week-by-week check using 1 lb = 3,500 kcal. A loss goal that didn't yield
 * at least 1 lb (when ≥ 1 lb was expected) is flagged: food is likely
 * under-measured or metabolism has shifted, so TDEE is re-measured from
 * this week's actual data.
 */
export function reviewWeek(week: DayRecord[], currentTdee: number, paceLbsPerWeek: number): WeeklyReview {
  const cal = calibrateTdee(week)
  const logged = week.filter(d => d.caloriesIn != null && d.caloriesIn > 0)
  if (!cal || logged.length === 0) {
    return { verdict: 'not-enough-data', expectedChangeLbs: 0, actualChangeLbs: 0, deficitPerDay: 0,
      message: `Log food on at least ${CALIBRATION_MIN.loggedDays} days and weigh in at least ${CALIBRATION_MIN.weighIns} times this week for an accurate check.` }
  }
  const avgIntake = cal.avgIntake
  const expected = predictedWeeklyChange(avgIntake, currentTdee)
  const actual = cal.trendLbsPerWeek
  const deficitPerDay = Math.round(currentTdee - avgIntake)
  const losing = paceLbsPerWeek > 0

  if (losing) {
    const expectedLoss = -expected
    const actualLoss = -actual
    // Ate at or above burn on a loss goal: no loss was expected, so this
    // isn't a metabolism problem — it's intake. Don't re-measure the burn.
    if (expectedLoss < 0.25) {
      return {
        verdict: 'behind', expectedChangeLbs: expected, actualChangeLbs: actual, deficitPerDay,
        message: `You averaged ${avgIntake.toLocaleString()} kcal/day, ${deficitPerDay < 0 ? `${(-deficitPerDay).toLocaleString()} above` : 'right at'} your ${currentTdee.toLocaleString()} burn — so no loss was expected this week. Aim for your target to get back on pace.`,
      }
    }
    if (expectedLoss >= 1 && actualLoss < 1) {
      return {
        verdict: 'behind', expectedChangeLbs: expected, actualChangeLbs: actual, deficitPerDay, newTdee: cal.tdee,
        message: `Your logs show a ${deficitPerDay.toLocaleString()} kcal/day deficit, which should be about ${expectedLoss.toFixed(1)} lb this week — but your trend moved ${actualLoss >= 0 ? `only ${actualLoss.toFixed(1)} lb down` : `${(-actualLoss).toFixed(1)} lb up`}. Either some food isn't being measured (weigh portions, log oils and drinks) or your burn has dropped. Based on this week, your burn is about ${cal.tdee.toLocaleString()} kcal/day.`,
      }
    }
    if (actualLoss > expectedLoss + 1) {
      return { verdict: 'ahead', expectedChangeLbs: expected, actualChangeLbs: actual, deficitPerDay, newTdee: cal.tdee,
        message: `You lost ${actualLoss.toFixed(1)} lb vs ${expectedLoss.toFixed(1)} lb expected — some may be water. If it continues, your burn is higher (about ${cal.tdee.toLocaleString()} kcal/day).` }
    }
    return { verdict: 'on-track', expectedChangeLbs: expected, actualChangeLbs: actual, deficitPerDay,
      message: `On track: about ${actualLoss.toFixed(1)} lb down, in line with your ${deficitPerDay.toLocaleString()} kcal/day deficit.` }
  }

  // Gaining or maintaining: compare against the goal pace directly.
  const goalChange = -paceLbsPerWeek
  const off = Math.abs(actual - goalChange) > 0.75
  return {
    verdict: off ? (actual < goalChange ? 'behind' : 'ahead') : 'on-track',
    expectedChangeLbs: expected, actualChangeLbs: actual, deficitPerDay, newTdee: off ? cal.tdee : undefined,
    message: off
      ? `Your trend moved ${actual >= 0 ? '+' : ''}${actual.toFixed(1)} lb vs a goal of ${goalChange >= 0 ? '+' : ''}${goalChange.toFixed(1)} lb. Your burn is about ${cal.tdee.toLocaleString()} kcal/day — adjusting targets will fix the pace.`
      : `On track: ${actual >= 0 ? '+' : ''}${actual.toFixed(1)} lb this week.`,
  }
}

export interface Plateau {
  weeks: number
  trendLbsPerWeek: number
  advice: 'logging-audit' | 'diet-break' | 'recalculate'
  message: string
}

/**
 * A loss goal whose weight trend has been flat (> −0.25 lb/week) for at
 * least 3 weeks. Advice depends on why: patchy logging → audit the log;
 * long, consistent deficit → a 1–2 week diet break at maintenance;
 * otherwise re-measure the burn. Never suggests cutting calories further.
 */
export function detectPlateau(days: DayRecord[], paceLbsPerWeek: number, weeksInDeficit = 0): Plateau | null {
  if (paceLbsPerWeek <= 0 || days.length < 21) return null
  const recent = days.slice(-28)
  const pts = recent.filter(d => d.weightLbs != null).map(d => ({ date: d.date, weightLbs: d.weightLbs! }))
  if (pts.length < 8) return null
  const slope = weightSlopePerDay(pts)
  if (slope == null) return null
  const perWeek = slope * 7
  if (perWeek <= -0.25) return null
  const weeks = Math.floor(recent.length / 7)
  const loggedShare = recent.filter(d => (d.caloriesIn ?? 0) > 0).length / recent.length
  const t = `${perWeek >= 0 ? '+' : ''}${perWeek.toFixed(1)} lb/week`
  if (loggedShare < 0.75) {
    return { weeks, trendLbsPerWeek: perWeek, advice: 'logging-audit',
      message: `Your weight has been flat for ${weeks} weeks (${t}), but only ${Math.round(loggedShare * 100)}% of days were logged. Before changing anything, log every day for a week — weigh portions, include oils, drinks and weekends.` }
  }
  if (weeksInDeficit >= 8) {
    return { weeks, trendLbsPerWeek: perWeek, advice: 'diet-break',
      message: `Flat for ${weeks} weeks (${t}) after ${weeksInDeficit} weeks of dieting. Consider a 1–2 week diet break at maintenance — it eases hunger and fatigue, then resume your deficit. Cutting calories further isn't recommended.` }
  }
  return { weeks, trendLbsPerWeek: perWeek, advice: 'recalculate',
    message: `Flat for ${weeks} weeks (${t}) despite consistent logging. Your burn has likely dropped as you've lost weight — re-measure it with a new 7-day check-in rather than guessing a lower number.` }
}

/** BMI from weight and height. */
export function bmi(weightLbs: number, heightCm: number): number {
  const m = heightCm / 100
  return +((weightLbs / LB_PER_KG) / (m * m)).toFixed(1)
}

/** Resting metabolic rate implied by a measured TDEE and an activity multiplier. */
export function restingFromTdee(tdee: number, activityFactor: number): number {
  return Math.round(tdee / (activityFactor || 1.2))
}
