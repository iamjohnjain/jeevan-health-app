/**
 * Exercise-science formulas used across Jeevan's coaching — standard,
 * widely published exercise-physiology equations (not taken from any one
 * text). Pure functions, unit-tested in exerciseScience.test.ts.
 *
 * Sources of the individual equations (all public research literature):
 * - HRmax ≈ 208 − 0.7 × age            Tanaka, Monahan & Seals (2001)
 * - Heart-rate reserve target           Karvonen, Kentala & Mustala (1957)
 * - kcal/min = METs × 3.5 × kg / 200    1 MET = 3.5 mL O₂·kg⁻¹·min⁻¹; 5 kcal per L O₂
 * - Walking / running VO₂ from speed & grade — standard metabolic equations
 * - HR-based energy expenditure (sex-specific) — Keytel et al. (2005)
 * - 1RM estimates — Epley (1985), Brzycki (1993)
 */

// ─── Heart rate ───────────────────────────────────────────────────────────────

/** Estimated max heart rate (bpm). More accurate across ages than 220 − age. */
export function hrMax(ageYears: number): number {
  return Math.round(208 - 0.7 * ageYears)
}

/** Target heart rate at `fraction` (0–1) of heart-rate reserve (Karvonen). */
export function karvonenTarget(maxHr: number, restingHr: number, fraction: number): number {
  return Math.round((maxHr - restingHr) * fraction + restingHr)
}

export interface HrZone { label: string; min: number; max: number }

/**
 * Moderate and vigorous aerobic intensity in bpm. Uses heart-rate reserve
 * when resting HR is known (moderate 40–59 %HRR, vigorous 60–89 %HRR);
 * otherwise %HRmax (moderate 64–76 %, vigorous 77–95 %).
 */
export function intensityZones(ageYears: number, restingHr?: number): { basis: 'HRR' | 'HRmax'; maxHr: number; moderate: HrZone; vigorous: HrZone } {
  const maxHr = hrMax(ageYears)
  if (restingHr && restingHr > 30 && restingHr < maxHr) {
    return {
      basis: 'HRR', maxHr,
      moderate: { label: 'Moderate', min: karvonenTarget(maxHr, restingHr, 0.40), max: karvonenTarget(maxHr, restingHr, 0.59) },
      vigorous: { label: 'Vigorous', min: karvonenTarget(maxHr, restingHr, 0.60), max: karvonenTarget(maxHr, restingHr, 0.89) },
    }
  }
  return {
    basis: 'HRmax', maxHr,
    moderate: { label: 'Moderate', min: Math.round(maxHr * 0.64), max: Math.round(maxHr * 0.76) },
    vigorous: { label: 'Vigorous', min: Math.round(maxHr * 0.77), max: Math.round(maxHr * 0.95) },
  }
}

// ─── Energy expenditure ───────────────────────────────────────────────────────

/** kcal per minute at a given MET level for a body weight in kg. */
export function metsToKcalPerMin(mets: number, bodyWeightKg: number): number {
  return (mets * 3.5 * bodyWeightKg) / 200
}

/** Intensity class of an activity by METs (absolute intensity). */
export function metIntensity(mets: number): 'light' | 'moderate' | 'vigorous' {
  return mets < 3 ? 'light' : mets < 6 ? 'moderate' : 'vigorous'
}

/** Walking VO₂ (mL·kg⁻¹·min⁻¹); speed in m/min (valid ~50–100), grade as a fraction. */
export function vo2Walking(speedMPerMin: number, grade = 0): number {
  return 0.1 * speedMPerMin + 1.8 * speedMPerMin * grade + 3.5
}

/** Running VO₂ (mL·kg⁻¹·min⁻¹); speed in m/min (valid > ~134), grade as a fraction. */
export function vo2Running(speedMPerMin: number, grade = 0): number {
  return 0.2 * speedMPerMin + 0.9 * speedMPerMin * grade + 3.5
}

/** Gross kcal for a walk/run from distance and time, choosing the right equation by pace. */
export function walkRunKcal(distanceKm: number, durationMin: number, bodyWeightKg: number, grade = 0): number {
  if (distanceKm <= 0 || durationMin <= 0) return 0
  const speed = (distanceKm * 1000) / durationMin // m/min
  const vo2 = speed >= 134 ? vo2Running(speed, grade) : vo2Walking(speed, grade)
  return metsToKcalPerMin(vo2 / 3.5, bodyWeightKg) * durationMin
}

/** Energy expenditure from average heart rate (Keytel, sex-specific). */
export function heartRateKcal(avgHr: number, durationMin: number, bodyWeightKg: number, ageYears: number, sex?: string): number {
  const perMin = sex === 'female'
    ? (-20.4022 + 0.4472 * avgHr - 0.1263 * bodyWeightKg + 0.074 * ageYears) / 4.184
    : (-55.0969 + 0.6309 * avgHr + 0.1988 * bodyWeightKg + 0.2017 * ageYears) / 4.184
  return Math.max(0, perMin * durationMin)
}

// ─── Strength ─────────────────────────────────────────────────────────────────

/** Estimated 1-rep max — Epley; switches to Brzycki for very low reps (≤ 3) where it's steadier. */
export function estimate1RM(weight: number, reps: number): number {
  if (weight <= 0 || reps <= 0) return 0
  if (reps === 1) return weight
  if (reps <= 3) return weight * (36 / (37 - reps)) // Brzycki
  return weight * (1 + reps / 30)                   // Epley
}

/** Load expected to allow `reps` reps given an estimated 1RM (inverse Epley). */
export function loadForReps(oneRepMax: number, reps: number): number {
  if (oneRepMax <= 0 || reps <= 0) return 0
  return reps === 1 ? oneRepMax : oneRepMax / (1 + reps / 30)
}

/** %1RM a given rep target corresponds to (inverse Epley), 0–1. */
export function percent1RMForReps(reps: number): number {
  return reps <= 1 ? 1 : 1 / (1 + reps / 30)
}

export type TrainingGoal = 'strength' | 'hypertrophy' | 'endurance' | 'general'

/** Evidence-based resistance-training dosing by goal. */
export const RESISTANCE_PRESCRIPTION: Record<TrainingGoal, {
  pct1RM: [number, number]; reps: [number, number]; sets: [number, number]; restSec: [number, number]; daysPerMuscle: [number, number]
}> = {
  strength:    { pct1RM: [0.80, 0.90], reps: [3, 6],   sets: [3, 5], restSec: [120, 300], daysPerMuscle: [2, 3] },
  hypertrophy: { pct1RM: [0.67, 0.80], reps: [6, 12],  sets: [3, 4], restSec: [60, 120],  daysPerMuscle: [2, 3] },
  endurance:   { pct1RM: [0.40, 0.60], reps: [15, 25], sets: [2, 3], restSec: [30, 60],   daysPerMuscle: [2, 3] },
  general:     { pct1RM: [0.60, 0.70], reps: [8, 12],  sets: [2, 4], restSec: [60, 180],  daysPerMuscle: [2, 3] },
}

/**
 * Next load step for progression: ~2–10 % of the working weight, rounded to
 * what the equipment can actually load (barbell 5 lb, dumbbell 5 lb pairs,
 * machine/cable 5 lb), never more than one equipment step for big lifts and
 * never 0 unless bodyweight. Keeps light accessory lifts from 20 %+ jumps.
 */
export function progressionStep(weightLbs: number, equipment?: string): number {
  if (equipment === 'bodyweight') return 0
  const maxStep = equipment === 'dumbbell' ? 5 : 10
  const minStep = equipment === 'dumbbell' || equipment === 'machine' || equipment === 'cable' ? 2.5 : 5
  const target = weightLbs * 0.05 // 5 % — the middle of the 2–10 % range
  const stepped = Math.round(target / minStep) * minStep
  return Math.min(maxStep, Math.max(minStep, stepped))
}

// ─── Weekly volume targets (adults) ───────────────────────────────────────────

export const WEEKLY_TARGETS = {
  moderateAerobicMin: [150, 300] as [number, number],
  vigorousAerobicMin: [75, 150] as [number, number],
  /** 1 vigorous minute ≈ 2 moderate minutes. */
  vigorousToModerate: 2,
  resistanceDaysPerWeek: 2,
  /** Rest before training the same muscle group hard again. */
  restHoursSameMuscle: 48,
} as const

/** Moderate-equivalent aerobic minutes this week vs the 150-minute minimum. */
export function aerobicMinutesProgress(moderateMin: number, vigorousMin: number): { equivalentMin: number; pctOfMinimum: number } {
  const equivalentMin = moderateMin + vigorousMin * WEEKLY_TARGETS.vigorousToModerate
  return { equivalentMin, pctOfMinimum: Math.round((equivalentMin / WEEKLY_TARGETS.moderateAerobicMin[0]) * 100) }
}

/** Compact, model-readable rules — fed to the AI coach so its workout,
    template and coaching advice follows the same numbers as the app. */
export const PRESCRIPTION_RULES = [
  'Resistance: train each major muscle group 2–3 days/week with ≥48 h before hitting the same group hard again.',
  'Dosing by goal — strength 80–90% 1RM, 3–6 reps, 3–5 sets, 2–5 min rest; hypertrophy 67–80% 1RM, 6–12 reps, 3–4 sets, 1–2 min rest; muscular endurance 40–60% 1RM, 15–25 reps, 2–3 sets, 30–60 s rest; general/novice 60–70% 1RM, 8–12 reps, 2–4 sets.',
  'Progression: increase load ~2–10% (one realistic plate/dumbbell step) only when target reps are completed with good form at RPE ≤ 8, ideally across two sessions; otherwise add a rep or hold. Never progress through pain.',
  'Aerobic: 150–300 min/week moderate (40–59% HRR, 3–5.9 METs) or 75–150 min vigorous (60–89% HRR, ≥ 6 METs), or a mix where 1 vigorous min ≈ 2 moderate min. Build volume gradually (≈10% per week or less).',
  'Use the user\'s own numbers in userNumbers (HRmax, zones, e1RMs) when giving targets; say "about" for estimates.',
]
