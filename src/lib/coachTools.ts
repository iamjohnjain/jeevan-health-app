// The Coach chat's Phase 1 tool set. Each tool is a small JSON-schema
// definition (sent to the chat-coach Edge Function, which hands it to Groq)
// paired with a client-side executor that calls the exact same functions the
// rest of the app already uses — the LLM never touches data directly, it
// only ever asks the client to run one of these.
//
// Deliberately a focused subset, not every store function in the app: enough
// to cover logging, templates, goals, and looking up real data on demand,
// without wrapping all ~30 store functions (and the hallucinated-tool-call
// risk that would add) on day one.

import type { NavigateFunction } from 'react-router-dom'
import { saveWorkout, getRecentWorkouts, getCurrentWorkoutStreak, getWorkoutsByDateRange } from '../db/workoutStore'
import type { WorkoutExerciseEntry } from '../db'
import { addNutritionEntry, getDailyTotals, getCurrentStreak as getNutritionStreak } from '../db/nutritionStore'
import { saveTemplate } from '../db/templateStore'
import { getProfile, saveProfile } from '../db/profileStore'
import { getLatestSnapshots } from '../db/healthStore'
import { calcWeightTrend } from '../engine/healthIntelligence'
import type { WeightPoint } from '../engine/healthIntelligence'
import { getSetting, setSetting } from '../db'
import type { NutritionGoals } from '../db'
import { DEFAULT_GOALS } from '../hooks/useNutritionSettings'
import { localDateStr, kgToLbs, addLocalDays } from '../data/config'
import { regionsForExerciseNames, REGION_LABEL, type VisualRegion } from './muscleMap'
import { computeMuscleLoad } from '../hooks/useMuscleLoad'
import { hrMax, intensityZones, estimate1RM, PRESCRIPTION_RULES, WEEKLY_TARGETS } from './exerciseScience'
import { ageFromDob } from './nutritionMath'

export interface GroqToolDef {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

// Fixed allow-list — the model can only navigate somewhere real, never an
// arbitrary path it invents.
const NAVIGABLE_ROUTES: Record<string, string> = {
  workouts: '/workouts',
  workout_history: '/workouts/history',
  workout_progress: '/workouts/progress',
  workout_templates: '/workouts',
  workout_checkins: '/workouts/progress',
  nutrition: '/nutrition',
  goals: '/goals',
  settings: '/settings',
  profile: '/profile',
  progress: '/progress',
  recovery: '/recovery',
}

export const COACH_TOOLS: GroqToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'log_workout',
      description: 'Log a completed workout session for today.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short name for the session, e.g. "Push Day" or "Morning Run".' },
          type: { type: 'string', enum: ['lifting', 'cardio'] },
          durationMin: { type: 'number', description: 'Total duration in minutes.' },
          exercises: {
            type: 'array',
            description: 'Lifting exercises performed, if any.',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                sets: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      reps: { type: 'number' },
                      weightLbs: { type: 'number' },
                    },
                    required: ['reps', 'weightLbs'],
                  },
                },
              },
              required: ['name', 'sets'],
            },
          },
          notes: { type: 'string' },
        },
        required: ['title', 'type', 'durationMin'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_workout',
      description: "Hand the user a concrete workout plan to review — exercises, sets, reps — WITHOUT logging or saving it. Call this (not log_workout or create_template directly) whenever you're recommending a specific session, so the app can show it with 'Save as Template' / 'Log for Today' buttons the user can tap, or reply to adjust it first. Call it again with a revised plan if they ask for changes. Before building it, call get_health_context and follow exercisePrescription (rules + the user's estimated 1RMs, zones and recent RPE/notes): pick sets/reps/% of 1RM for their goal, progress loads only ~2–10% when recent RPE ≤ 8, and keep it realistic.",
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short name for the session, e.g. "Push Day" or "Leg Day".' },
          exercises: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                sets: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      reps: { type: 'number' },
                      weightLbs: { type: 'number', description: 'Working weight in lbs: about the dosing % of their estimated 1RM for this lift (from the briefing). Use 0 only if they have no history for it.' },
                    },
                    required: ['reps', 'weightLbs'],
                  },
                },
              },
              required: ['name', 'sets'],
            },
          },
          notes: { type: 'string' },
        },
        required: ['title', 'exercises'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'log_meal',
      description: "Log one or more food/drink entries to today's nutrition. When the user lists several distinct foods in one message (e.g. separated by commas or \"and\"), pass each as its own entry in `items` — never combine them into a single merged entry with summed values.",
      parameters: {
        type: 'object',
        properties: {
          mealType: { type: 'string', enum: ['breakfast', 'lunch', 'dinner', 'snack'] },
          items: {
            type: 'array',
            description: 'One entry per distinct food/drink item.',
            items: {
              type: 'object',
              properties: {
                food: { type: 'string' },
                calories: { type: 'number' },
                proteinG: { type: 'number' },
                carbsG: { type: 'number' },
                fatG: { type: 'number' },
              },
              required: ['food', 'calories', 'proteinG'],
            },
          },
        },
        required: ['mealType', 'items'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_template',
      description: "Save a reusable workout template the user can start from later. Before building it, call get_health_context and follow exercisePrescription (rules + the user's estimated 1RMs, zones and recent RPE/notes): pick sets/reps/% of 1RM for their goal, progress loads only ~2–10% when recent RPE ≤ 8, and keep it realistic.",
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          exercises: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                sets: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      reps: { type: 'number' },
                      weightLbs: { type: 'number' },
                    },
                    required: ['reps', 'weightLbs'],
                  },
                },
              },
              required: ['name', 'sets'],
            },
          },
          notes: { type: 'string' },
        },
        required: ['name', 'exercises'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_nutrition_goals',
      description: "Update the user's daily nutrition targets. Only pass the fields that should change.",
      parameters: {
        type: 'object',
        properties: {
          calories: { type: 'number' },
          proteinG: { type: 'number' },
          carbsG: { type: 'number' },
          fatG: { type: 'number' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_goals',
      description: "Update the user's goal weight, goal date, or activity level. Only pass the fields that should change.",
      parameters: {
        type: 'object',
        properties: {
          goalWeightLbs: { type: 'number' },
          goalDate: { type: 'string', description: 'YYYY-MM-DD' },
          activityLevel: { type: 'string', enum: ['sedentary', 'light', 'moderate', 'active', 'very-active'] },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'reference_workout',
      description: "Attach a clickable link to a specific day's logged workout under your reply, when you're telling the user what they did on a particular date (e.g. answering \"what did I do Monday\" or mentioning a past session). Call this alongside your text reply, not instead of it — your reply should still briefly say what it was in words; this just adds a tap-through to the real logged entry. Don't call it for every single date you mention in passing, only when seeing the actual log would be useful.",
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD of the workout being referenced.' },
          label: { type: 'string', description: 'Short label for the link, e.g. "Push Day" or the workout title. Optional.' },
        },
        required: ['date'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_health_context',
      description: "Look up everything known about the user: profile and goals, weight trend, recent nutrition (today and the last week), recent workouts, and logging streaks. Call this whenever a question depends on their actual history, trends, or current goals rather than general knowledge — e.g. before suggesting a calorie change, commenting on progress, or recalling what they've logged. Missing data just comes back as null/empty — that's normal, especially for new accounts, and isn't an error.",
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'navigate_to',
      description: 'Take the user to a specific screen in the app.',
      parameters: {
        type: 'object',
        properties: {
          screen: { type: 'string', enum: Object.keys(NAVIGABLE_ROUTES) },
        },
        required: ['screen'],
      },
    },
  },
]

type ToolArgs = Record<string, unknown>

async function execLogWorkout(args: ToolArgs) {
  const exercises: WorkoutExerciseEntry[] = Array.isArray(args.exercises)
    ? (args.exercises as WorkoutExerciseEntry[])
    : []
  const session = await saveWorkout({
    date: localDateStr(),
    type: (args.type as string) === 'cardio' ? 'cardio' : 'lifting',
    title: String(args.title ?? 'Workout'),
    durationMin: Number(args.durationMin ?? 0),
    exercises,
    notes: typeof args.notes === 'string' ? args.notes : undefined,
  })
  return { ok: true, id: session.id, title: session.title }
}

// No-op by design — this tool exists purely as a structured hand-off to the
// client UI (see useCoachChat, which stashes the parsed args on the
// assistant message as `proposedWorkout` for CoachChat to render as action
// buttons). Nothing is written to any store until the user actually taps
// Save/Log, so there's no hallucinated-write risk even if the model
// proposes something the user never acts on.
async function execProposeWorkout() {
  return { ok: true }
}

// Same no-op-by-design pattern as propose_workout — purely a structured
// hand-off to the client UI (useCoachChat stashes the parsed args as
// `workoutReference` for CoachChat to render as a tap-through link).
async function execReferenceWorkout() {
  return { ok: true }
}

async function execLogMeal(args: ToolArgs) {
  const date = localDateStr()
  const mealType = String(args.mealType ?? 'snack')
  // Back-compat: older/malformed tool calls might still send a single flat
  // item instead of `items` — treat that as a one-item list rather than
  // dropping the log.
  const rawItems = Array.isArray(args.items) && args.items.length > 0
    ? args.items
    : [{ food: args.food, calories: args.calories, proteinG: args.proteinG, carbsG: args.carbsG, fatG: args.fatG }]

  const entries = await Promise.all(rawItems.map((item: ToolArgs) => addNutritionEntry({
    date,
    mealType,
    food: String(item.food ?? 'Food'),
    calories: Number(item.calories ?? 0),
    proteinG: Number(item.proteinG ?? 0),
    carbsG: typeof item.carbsG === 'number' ? item.carbsG : undefined,
    fatG: typeof item.fatG === 'number' ? item.fatG : undefined,
  })))

  return { ok: true, items: entries.map(e => ({ id: e.id, food: e.food })) }
}

async function execCreateTemplate(args: ToolArgs) {
  const exercises: WorkoutExerciseEntry[] = Array.isArray(args.exercises)
    ? (args.exercises as WorkoutExerciseEntry[])
    : []
  const template = await saveTemplate({
    name: String(args.name ?? 'Template'),
    exercises,
    notes: typeof args.notes === 'string' ? args.notes : undefined,
  })
  return { ok: true, id: template.id, name: template.name }
}

async function execUpdateNutritionGoals(args: ToolArgs) {
  const current = await getSetting<NutritionGoals>('nutrition-goals', DEFAULT_GOALS)
  const merged: NutritionGoals = {
    ...current,
    ...(typeof args.calories === 'number' ? { calories: args.calories } : {}),
    ...(typeof args.proteinG === 'number' ? { proteinG: args.proteinG } : {}),
    ...(typeof args.carbsG === 'number' ? { carbsG: args.carbsG } : {}),
    ...(typeof args.fatG === 'number' ? { fatG: args.fatG } : {}),
  }
  await setSetting('nutrition-goals', merged)
  return { ok: true, goals: merged }
}

async function execUpdateGoals(args: ToolArgs) {
  const profile = await getProfile()
  if (!profile) return { ok: false, reason: 'No profile set up yet.' }
  const goalWeightKg = typeof args.goalWeightLbs === 'number' ? args.goalWeightLbs / 2.20462 : profile.goalWeightKg
  await saveProfile({
    ...profile,
    goalWeightKg,
    goalDate: typeof args.goalDate === 'string' ? args.goalDate : profile.goalDate,
    activityLevel: typeof args.activityLevel === 'string'
      ? (args.activityLevel as typeof profile.activityLevel)
      : profile.activityLevel,
  })
  return { ok: true }
}

/** "Monday, November 16, 2026" from a YYYY-MM-DD string — computing the
    weekday is left entirely to the JS Date object (always correct) rather
    than the model, which was observed getting it wrong (e.g. calling
    11/16/2026 a Wednesday when it's actually a Monday) when only handed a
    bare date and asked to work out the day itself. Every date surfaced to
    the model goes through this so it never has to compute one. */
function formatDateWithWeekday(dateStr: string): string {
  return new Date(`${dateStr}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
}

/** One consolidated snapshot instead of several narrow lookups — fewer tool
    round-trips, and the model sees the whole picture (or the whole absence
    of one) at once rather than piecing it together call by call. Every
    field is independently nullable/empty; a brand-new account with nothing
    logged yet gets back a mostly-empty object, never a thrown error. */
/** The user's own exercise numbers (age, resting/max HR, zones, e1RMs). */
async function computeUserNumbers() {
  const today = localDateStr()
  const [profile, snapshots, last60] = await Promise.all([
    getProfile(),
    getLatestSnapshots(30),
    getWorkoutsByDateRange(addLocalDays(today, -59), today),
  ])
  const age = ageFromDob(profile?.dob)
  const restingHr = snapshots.map(sn => sn.restingHeartRate).find(v => v != null && v > 0)
  const bestE1rm = new Map<string, { e1rm: number; weightLbs: number; reps: number; rpe?: number; date: string }>()
  for (const w of last60) {
    for (const e of w.exercises ?? []) {
      if (e.isBreak) continue
      for (const st of e.sets) {
        if (st.isWarmup || st.reps <= 0 || st.weightLbs <= 0 || st.reps > 15) continue
        const est = estimate1RM(st.weightLbs, st.reps)
        const cur = bestE1rm.get(e.name)
        if (!cur || est > cur.e1rm) bestE1rm.set(e.name, { e1rm: Math.round(est), weightLbs: st.weightLbs, reps: st.reps, rpe: st.rpe, date: w.date })
      }
    }
  }
  return {
    ageYears: age ?? null,
    restingHeartRate: restingHr ?? null,
    estimatedMaxHeartRate: age != null ? hrMax(age) : null,
    aerobicZonesBpm: age != null ? intensityZones(age, restingHr) : null,
    estimated1RMs: [...bestE1rm.entries()]
      .sort((a, b) => b[1].e1rm - a[1].e1rm)
      .slice(0, 12)
      .map(([name, v]) => ({ exercise: name, e1rmLbs: v.e1rm, from: `${v.weightLbs} × ${v.reps}${v.rpe != null ? ` @RPE ${v.rpe}` : ''}`, date: v.date })),
  }
}

let briefingCache: { at: number; text: string } | null = null

/** Compact rules + the user's own numbers, appended to the coach's
    instructions on EVERY message (not just when it decides to look up
    data), so generic textbook answers like "220 − age" don't happen.
    Kept short for the model provider's tokens-per-minute budget; cached
    for a minute so rapid messages don't recompute it. */
export async function buildCoachBriefing(): Promise<string> {
  if (briefingCache && Date.now() - briefingCache.at < 60_000) return briefingCache.text
  try {
    const n = await computeUserNumbers()
    const z = n.aerobicZonesBpm
    const lines = [
      'EXERCISE_SCIENCE (source of truth for every workout, template and coaching answer — use these, not generic formulas like 220−age):',
      ...PRESCRIPTION_RULES.map(r => `- ${r}`),
      'PLANS: when proposing a workout, give every lift a working weight from the user\'s e1RMs and the dosing % (round to a realistic plate/dumbbell step); use 0 only for lifts with no history.',
      typeof window !== 'undefined' && window.innerWidth < 768
        ? 'APP (phone): the only screens are the Workout, Today, Meals and Coach tabs, plus Profile, Settings and Weekly Wrap. Never mention any other screen (no Recovery, Timeline, Goals or Progress on phone).'
        : 'APP: screens are Today, Coach, Timeline, Recovery, Meals, Workouts, Goals, Progress, Profile, Settings and Weekly Wrap. Never mention screens not in that list.',
      'Plain text only: no markdown headings, tables or italics; **bold** sparingly.',
      'USER_NUMBERS:',
      `- Age ${n.ageYears ?? 'unknown'}; resting HR ${n.restingHeartRate ?? 'unknown'} bpm; est. max HR ${n.estimatedMaxHeartRate ?? 'unknown'} bpm (208 − 0.7×age).`,
      z ? `- Aerobic zones (${z.basis === 'HRR' ? 'heart-rate reserve' : '% of max HR'}): moderate ${z.moderate.min}–${z.moderate.max} bpm, vigorous ${z.vigorous.min}–${z.vigorous.max} bpm.` : '- Aerobic zones: need date of birth in profile.',
      n.estimated1RMs.length
        ? `- Est. 1RMs (lbs, last 60 days): ${n.estimated1RMs.slice(0, 6).map(e => `${e.exercise} ${e.e1rmLbs} (${e.from})`).join('; ')}.`
        : '- No recent lifts logged yet.',
    ]
    briefingCache = { at: Date.now(), text: lines.join('\n') }
    return briefingCache.text
  } catch {
    return ''
  }
}

export async function execGetHealthContext() {
  const today = localDateStr()
  const weekAgo = addLocalDays(today, -6)
  const [profile, snapshots, todayTotals, recentWorkouts, workoutStreak, nutritionStreak, lastWeekWorkouts, muscleLoad] = await Promise.all([
    getProfile(),
    getLatestSnapshots(30),
    getDailyTotals(today),
    getRecentWorkouts(5),
    getCurrentWorkoutStreak(),
    getNutritionStreak(),
    getWorkoutsByDateRange(weekAgo, today),
    computeMuscleLoad(weekAgo, today),
  ])
  const userNumbers = await computeUserNumbers()

  // Which visual muscle regions got trained in the last 7 days — lets the
  // model reason about split/recovery ("hit chest yesterday, legs are
  // untrained this week") instead of suggesting the same thing on repeat.
  const exerciseNamesLast7Days = lastWeekWorkouts
    .filter(w => w.type === 'lifting')
    .flatMap(w => w.exercises.map(e => e.name))
  const muscleGroupsTrainedLast7Days = regionsForExerciseNames(exerciseNamesLast7Days).map(r => REGION_LABEL[r])

  // Real per-region volume vs. each muscle's own weekly target (the same
  // calculation and thresholds backing the muscle heatmap's own
  // under/on-target/over buckets, via computeMuscleLoad — not a guess from
  // the trained-regions list above) — this is the actual signal for which
  // muscles are genuinely under/untrained, not just "touched vs. not."
  const muscleStatus = Object.fromEntries(
    (Object.keys(muscleLoad.regions) as VisualRegion[]).map(region => {
      const load = muscleLoad.regions[region]
      return [REGION_LABEL[region], {
        status: load.status, // 'none' | 'under' | 'onTarget' | 'over'
        setsThisWeek: load.trained,
        weeklyTarget: Math.round(load.target),
      }]
    })
  )

  const weightPoints: WeightPoint[] = snapshots
    .filter(s => s.weight != null)
    .map(s => ({ date: s.date, weightKg: s.weight! }))
  const trend = calcWeightTrend(weightPoints)
  const latestWeightKg = weightPoints[0]?.weightKg ?? null

  const nutritionDays = snapshots.filter(s => s.caloriesIn != null).slice(0, 7)
  const avg = (nums: number[]) => nums.length > 0 ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length) : null

  const goals = await getSetting<NutritionGoals>('nutrition-goals', DEFAULT_GOALS)

  return {
    // Anchor for "today"/"yesterday"/"this week" reasoning — always use
    // this (or the per-item dateFormatted fields below) instead of
    // computing a weekday from a bare date yourself.
    today: { date: today, dateFormatted: formatDateWithWeekday(today) },
    profile: profile ? {
      name: profile.name || null,
      heightCm: profile.heightCm ?? null,
      currentWeightLbs: profile.startWeightKg != null ? Math.round(kgToLbs(profile.startWeightKg)) : null,
      goalWeightLbs: profile.goalWeightKg != null ? Math.round(kgToLbs(profile.goalWeightKg)) : null,
      goalDate: profile.goalDate ?? null,
      activityLevel: profile.activityLevel ?? null,
    } : null,
    weightTrend: {
      latestLbs: latestWeightKg != null ? Math.round(kgToLbs(latestWeightKg) * 10) / 10 : null,
      dataPointsLast30Days: weightPoints.length,
      recentDirection: trend?.direction ?? null,        // 'up' | 'down' | 'flat' | null (null = not enough data)
      recentRateLbsPerWeek: trend ? Math.round(trend.rateLbsPerWeek * 10) / 10 : null,
    },
    nutrition: {
      calorieGoal: goals.calories,
      proteinGoalG: goals.proteinG,
      today: { calories: todayTotals.calories, proteinG: todayTotals.proteinG, entryCount: todayTotals.entryCount },
      last7DaysAvgCalories: avg(nutritionDays.map(s => s.caloriesIn!)),
      last7DaysAvgProteinG: avg(nutritionDays.filter(s => s.proteinG != null).map(s => s.proteinG!)),
      daysLoggedLast7: nutritionDays.length,
      currentLoggingStreak: nutritionStreak,
    },
    // Source of truth for workout, template and coaching advice: standard
    // exercise-science dosing + the user's own computed numbers.
    exercisePrescription: {
      rules: PRESCRIPTION_RULES,
      weeklyTargets: WEEKLY_TARGETS,
      userNumbers,
    },
    workouts: {
      // Read alongside recent[].exercises[].sets[].rpe / .note (both optional —
      // many sets won't have them; that's normal, don't nag about it).
      rpeGuide: 'Per-set RPE is the user\'s own effort rating on a reps-in-reserve scale: 11 = FAILED a rep (back off ~10%), 10 = all-out but completed, 9 = 1 rep left, 8 = 2 left, 7 = 3 left, 6 = 4 left, 5 = easy (5+ left). Treat each set\'s free-text note as first-class input for the next set\'s weight and reps (e.g. form breaking, grip, felt easy, fatigue). Progression is the goal but keep it realistic: RPE ≤ 8 on a top set means there is room to add a small amount (one plate step / a rep); RPE 9–9.5 means hold the weight and own it before adding; RPE 10 means back off ~5%. Any note mentioning pain, tweaks or injury overrides progression — suggest lighter work or a swap and to stop if it persists. Quote their own notes back when relevant.',
      currentStreak: workoutStreak,
      recent: recentWorkouts.map(w => ({
        date: w.date,
        dateFormatted: formatDateWithWeekday(w.date),
        title: w.title,
        type: w.type,
        durationMin: w.durationMin,
        // Full set detail incl. the user's optional per-set RPE (6–10,
        // reps-in-reserve scale) and notes — use these to judge whether to
        // progress (RPE ≤ 8 → room to add), hold (RPE 9–9.5) or back off
        // (RPE 10, or any note about pain). Warm-ups are excluded.
        exercises: w.exercises.filter(e => !e.isBreak).map(e => ({
          name: e.name,
          ...(e.notes ? { notes: e.notes } : {}),
          sets: e.sets.filter(st => !st.isWarmup && st.reps > 0).map(st => ({
            weightLbs: st.weightLbs,
            reps: st.reps,
            ...(st.rpe != null ? { rpe: st.rpe } : {}),
            ...(st.note ? { note: st.note } : {}),
          })),
        })),
        ...(w.rpe != null ? { sessionRpe: w.rpe } : {}),
        ...(w.notes ? { sessionNotes: w.notes } : {}),
      })),
      // Muscle regions actually trained in the last 7 days — a coarse
      // "what did they touch" list; muscleStatus below is the real signal
      // for what's actually under/untrained.
      muscleGroupsTrainedLast7Days,
      muscleStatus,
    },
  }
}

async function execNavigateTo(args: ToolArgs, ctx: { navigate: NavigateFunction }) {
  const screen = String(args.screen ?? '')
  const path = NAVIGABLE_ROUTES[screen]
  if (!path) return { ok: false, reason: 'Unknown screen.' }
  ctx.navigate(path)
  return { ok: true, path }
}

export const TOOL_EXECUTORS: Record<
  string,
  (args: ToolArgs, ctx: { navigate: NavigateFunction }) => Promise<unknown>
> = {
  log_workout: execLogWorkout,
  propose_workout: execProposeWorkout,
  reference_workout: execReferenceWorkout,
  log_meal: execLogMeal,
  create_template: execCreateTemplate,
  update_nutrition_goals: execUpdateNutritionGoals,
  update_goals: execUpdateGoals,
  get_health_context: execGetHealthContext,
  navigate_to: execNavigateTo,
}
