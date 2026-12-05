import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence } from 'motion/react'
import { useSearchParams } from 'react-router-dom'
import {
  ChevronDown, ChevronUp, Trash2, Dumbbell,
  Lightbulb, Flame,
  ChevronLeft, ChevronRight, Copy, Clipboard,
  LayoutTemplate, Check, X, AlertTriangle, Play, Sparkles,
  GripVertical, Clock, CalendarDays, CalendarClock, Watch, HeartPulse, Navigation,
  Pencil, Timer, Pause, Square, Award,
} from 'lucide-react'
import { useRestTimer, formatRestTime } from '../hooks/useRestTimer'
import { DndContext, closestCenter, PointerSensor, KeyboardSensor, useSensor, useSensors } from '@dnd-kit/core'
import type { DragEndEvent } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy, useSortable, arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import ActiveWorkout, { ExercisePicker } from './ActiveWorkout'
import type { ParsedExercise } from '../lib/aiWorkoutParser'
import TemplateModal from '../components/TemplateModal'
import CreateTemplateModal from '../components/CreateTemplateModal'
import {
  saveWorkout, updateWorkout, deleteWorkout, getAllTimePRs, annotateExercises, estimateOneRM,
  getWorkoutsForDate, getWorkoutDateTypes, getCurrentWorkoutStreak,
  getWorkoutsForWeekDates,
  getLastExercisePerformance, getLastSessionSets,
  WORKOUT_TYPES, CARDIO_SUBTYPES, EXERCISE_LIBRARY,
  getRecentWorkouts, isPlannedDate,
} from '../db/workoutStore'
import type { ExerciseLastPerf } from '../db/workoutStore'
import { coachNextSet } from '../lib/setCoach'
import { findCardio, newCardioEntry, withCalories, entryFromTemplate, displayActivityName, type BodyStats, type CardioActivity } from '../lib/cardio'
import { sessionCalories, getBodyStats } from '../lib/workoutCalories'
import CardioEntryRow from '../components/CardioEntryRow'
import CardioIcon from '../components/icons/CardioIcon'
import DayActivityCard from '../components/DayActivityCard'
import SetRpeButton from '../components/SetRpeButton'
import {
  seedExerciseLibraryIfEmpty,
  getAllExerciseNames, capitalizeExerciseName,
} from '../db/trainingStore'
import { getTemplates, deleteTemplate, workoutToTemplate } from '../db/templateStore'
import { suggestNextWorkout, groupMembers, type NextSuggestion } from '../lib/nextWorkout'
import type { WorkoutTemplate } from '../db/templateStore'
import { useWorkoutSuggestion } from '../hooks/useWorkoutSuggestion'
import AiInsight from '../components/AiInsight'
import { getWorkoutNote, isAiInsightsAvailable } from '../lib/aiInsights'
import { getProfile } from '../db/profileStore'
import type { ProfileData } from '../db/profileStore'
import type { WorkoutSession, ExerciseSet, WorkoutExerciseEntry, CardioEntry, TemplateCardio } from '../db'
import { useScrollLock } from '../hooks/useScrollLock'
import { useSwipeToClose } from '../hooks/useSwipeToClose'
import { localDateStr, addLocalDays } from '../data/config'
import { getISOWeek, getWeekDates } from '../lib/weekUtils'
import DatePickerCalendar from '../components/DatePickerCalendar'
import WorkoutsSubNav from '../components/WorkoutsSubNav'
import WheelPicker from '../components/WheelPicker'
import { haptic } from '../lib/haptics'
import { explicitEquipment, setEquipment } from '../lib/equipment'
import './WorkoutsPage.css'
import '../components/PhotoLock.css'

function todayStr() { return localDateStr() }
/** How far ahead the day nav and calendar go, for planning workouts. */
const PLAN_AHEAD_DAYS = 365

// Rest-timer duration choices — short compound-lift rests up through a
// longer break, rather than always silently starting a fixed 90s.
const TIMER_MINUTES = Array.from({ length: 31 }, (_, i) => String(i))
const TIMER_SECONDS = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'))

const DOW_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const EQUIPMENT_OPTS = [
  { id: 'barbell',    short: 'Bar'  },
  { id: 'dumbbell',   short: 'DB'   },
  { id: 'machine',    short: 'Mach' },
  { id: 'cable',      short: 'Cable'},
  { id: 'smith',      short: 'Smith'},
  { id: 'bodyweight', short: 'BW'   },
] as const

const FALLBACK_EXERCISE_NAMES = EXERCISE_LIBRARY.map(e => e.name)

// ─── Sub-nav ──────────────────────────────────────────────────────────────────

// ─── Suggestion card ──────────────────────────────────────────────────────────

function SuggestionCard({ onLog }: { onLog: () => void }) {
  const { suggestion, loading } = useWorkoutSuggestion()
  const [aiNote, setAiNote] = useState<string | null>(null)
  useEffect(() => {
    if (!suggestion || suggestion.type === 'rest' || !isAiInsightsAvailable) return
    let alive = true
    getWorkoutNote(localDateStr(), suggestion).then(n => { if (alive) setAiNote(n) })
    return () => { alive = false }
  }, [suggestion])
  if (loading || !suggestion || suggestion.type === 'rest') return null
  return (
    <>
    <div className="ws-suggestion">
      <Lightbulb size={15} className="ws-sugg-icon-luc" />
      <div className="ws-sugg-body">
        <div className="ws-sugg-label">Suggested today</div>
        <div className="ws-sugg-name">{suggestion.name}</div>
        {suggestion.warning && <div className="ws-sugg-warning">⚠️ {suggestion.warning}</div>}
        <div className="ws-sugg-meta">{suggestion.durationMin}min · {suggestion.intensity}</div>
      </div>
      <button className="ws-sugg-log-btn" onClick={onLog}>
        Log it <ChevronRight size={13} />
      </button>
    </div>
    {aiNote && <AiInsight label="Why Today" className="ws-ai-note">{aiNote}</AiInsight>}
    </>
  )
}

// ─── Weekly calendar ──────────────────────────────────────────────────────────

interface WeekCalendarProps {
  selectedDate: string
  onSelectDate: (d: string) => void
  copiedWorkout: WorkoutSession | null
  onPasteDay: (date: string) => void
  onMarkRest: (date: string) => void
  refreshKey: number
  onPrevDay: () => void
  onNextDay: () => void
  canGoNext: boolean
}

function WeekCalendar({
  selectedDate, onSelectDate, copiedWorkout, onPasteDay, onMarkRest, refreshKey,
  onPrevDay, onNextDay, canGoNext,
}: WeekCalendarProps) {
  const today = todayStr()
  // The displayed week just follows whichever day is selected — no
  // separate week-navigation state, since the page's own day nav already
  // handles moving between dates.
  const weekInfo = useMemo(() => getISOWeek(new Date(selectedDate + 'T12:00:00')), [selectedDate])
  const weekDates = useMemo(() => getWeekDates(weekInfo.week, weekInfo.year), [weekInfo])
  const [dayWorkouts, setDayWorkouts] = useState<Map<string, WorkoutSession[]>>(new Map())
  useEffect(() => {
    getWorkoutsForWeekDates(weekDates).then(setDayWorkouts)
  }, [weekDates, refreshKey])

  function getDotColor(workouts: WorkoutSession[]) {
    if (!workouts.length) return null
    const hasLift   = workouts.some(w => w.type === 'lifting')
    const hasCardio = workouts.some(w => w.type === 'cardio')
    if (hasLift && hasCardio) return 'both'
    if (hasLift)   return 'lift'
    if (hasCardio) return 'cardio'
    return null
  }

  return (
    <div className="week-cal">
      <button className="week-cal-nav week-cal-nav--edge" onClick={onPrevDay} aria-label="Previous day">
        <ChevronLeft size={16} />
      </button>
      <div className="week-cal-days">
        {weekDates.map((date, i) => {
          const workouts = dayWorkouts.get(date) ?? []
          const dot = getDotColor(workouts)
          const isToday = date === today
          const isSelected = date === selectedDate
          const planned = date > today && dot != null
          const d = new Date(date + 'T12:00:00')

          return (
            <div key={date} className="week-cal-day-wrap">
              <button
                className={`week-cal-day ${isToday ? 'week-cal-day--today' : ''} ${isSelected ? 'week-cal-day--selected' : ''} ${dot ? `week-cal-day--has-${dot}` : ''}`}
                aria-label={planned ? `${d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })}, planned` : undefined}
                onClick={() => onSelectDate(date)}>
                <span className="week-cal-dow">{DOW_SHORT[i]}</span>
                <span className="week-cal-date">{d.getUTCDate()}</span>
                <span className={`week-cal-dot ${dot ? `week-cal-dot--${dot}` : ''} ${planned ? 'week-cal-dot--planned' : ''}`} />
              </button>
              {isSelected && (
                <div className="week-cal-day-actions">
                  {copiedWorkout && (
                    <button className="wcda-btn wcda-btn--paste" onClick={() => onPasteDay(date)}>
                      <Clipboard size={11} />Paste
                    </button>
                  )}
                  <button className="wcda-btn" onClick={() => onMarkRest(date)}>Rest</button>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <button className="week-cal-nav week-cal-nav--edge" onClick={onNextDay} disabled={!canGoNext} aria-label="Next day">
        <ChevronRight size={16} />
      </button>
    </div>
  )
}

// ─── SetRow ───────────────────────────────────────────────────────────────────

type ExSet = ExerciseSet & { equipment?: string; /** stopwatch seconds when the set was logged */ atSec?: number }

/** Rest between this set and the previous one, from their stopwatch stamps. */
function restBefore(sets: ExSet[], i: number): number | undefined {
  const cur = sets[i]?.atSec
  if (cur == null) return undefined
  for (let j = i - 1; j >= 0; j--) if (sets[j].atSec != null) return Math.max(0, cur - sets[j].atSec!)
  return undefined
}

const REPS_VALUES   = Array.from({ length: 31 }, (_, i) => i)                 // 0-30
const WEIGHT_VALUES = Array.from({ length: 201 }, (_, i) => i * 2.5)          // 0-500 in 2.5lb steps

function SetRow({
  idx, set, onChange, onRemove, prMap, exerciseName, defaultEquipment, restBefore, planned,
}: {
  idx: number; set: ExSet; onChange: (u: ExSet) => void; onRemove: () => void
  prMap: Map<string, number>; exerciseName: string; defaultEquipment?: string; restBefore?: number
  /** A set planned for a future day — not lifted yet, so never a PR. */
  planned?: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const e1rm = !set.isWarmup && set.reps > 0 && set.weightLbs > 0
    ? Math.round(set.weightLbs * (1 + set.reps / 30)) : null
  const currentPR = prMap.get(exerciseName) ?? 0
  const isPR = !planned && e1rm != null && e1rm > currentPR
  const activeEq = setEquipment(exerciseName, defaultEquipment, set.equipment)

  return (
    <div className={`set-row-wrap ${set.isWarmup ? 'set-row-wrap--warmup' : ''}`}>
      {restBefore != null && (
        <div className="set-rest" aria-label={`Rested ${formatRestTime(restBefore)} before this set`}>
          <Timer size={11} aria-hidden="true" /> {formatRestTime(restBefore)} rest
        </div>
      )}
      <div className={`set-row ${isPR ? 'set-row--pr' : ''}`}>
        <button
          className={`set-warmup-btn ${set.isWarmup ? 'set-warmup-btn--on' : ''}`}
          onClick={() => onChange({ ...set, isWarmup: !set.isWarmup })}
          aria-label={set.isWarmup ? 'Unmark warm-up' : 'Mark as warm-up'}
          title="Warm-up set"
        >
          <Flame size={12} />
        </button>
        <span className="set-num">{idx + 1}</span>
        {set.isWarmup && <span className="set-warmup-label">Warm-up</span>}
        <button className="set-value-btn" onClick={() => setExpanded(e => !e)}>
          {set.reps || 0}<span className="set-value-unit">reps</span>
        </button>
        <span className="set-x">×</span>
        <button className="set-value-btn" onClick={() => setExpanded(e => !e)}>
          {set.weightLbs || 0}<span className="set-value-unit">lbs</span>
        </button>
        {e1rm && <span className="set-e1rm">{e1rm} 1RM</span>}
        {isPR && <span className="set-pr-badge">PR!</span>}
        {!set.isWarmup && (
          <SetRpeButton rpe={set.rpe} note={set.note} setLabel={`set ${idx + 1}`}
            onChange={p => onChange({ ...set, rpe: p.rpe, note: p.note })} />
        )}
        <button className="set-remove" onClick={onRemove} aria-label="Remove set">×</button>
      </div>

      {expanded && (
        <div className="set-expand">
          <div className="set-expand-wheels">
            <div className="set-expand-col">
              <span className="set-expand-label">Reps</span>
              <WheelPicker values={REPS_VALUES} value={set.reps || 0} onChange={v => onChange({ ...set, reps: Math.round(+v) })} itemHeight={32} allowTyping typingLabel="reps" />
            </div>
            <div className="set-expand-col">
              <span className="set-expand-label">Weight</span>
              <WheelPicker values={WEIGHT_VALUES} value={set.weightLbs || 0} onChange={v => onChange({ ...set, weightLbs: +v })} itemHeight={32} allowTyping typingLabel="weight in pounds" />
            </div>
          </div>
          <div className="set-eq-picker" role="radiogroup" aria-label="Equipment">
            {EQUIPMENT_OPTS.map(opt => (
              <button key={opt.id} title={opt.id}
                role="radio" aria-checked={activeEq === opt.id}
                className={`set-eq-btn ${activeEq === opt.id ? 'set-eq-btn--on' : ''}`}
                onClick={() => onChange({ ...set, equipment: opt.id })}>{opt.short}</button>
            ))}
          </div>
          <button className="set-expand-done" onClick={() => setExpanded(false)}>Done</button>
        </div>
      )}
    </div>
  )
}

// ─── ExerciseBlock ────────────────────────────────────────────────────────────

type ExEntry = WorkoutExerciseEntry & { equipment?: string }

/** Renaming to "… DB" / "(Smith)" / "Cable …" switches the equipment for the
    whole exercise, overriding chips picked under the old name. */
function renameExercise(ex: ExEntry, name: string): ExEntry {
  const before = explicitEquipment(ex.name), after = explicitEquipment(name)
  if (!after || after === before) return { ...ex, name }
  return { ...ex, name, equipment: after, sets: ex.sets.map(s => ({ ...s, equipment: undefined })) }
}

function ExerciseBlock({
  ex, onChange, onRemove, prMap, exerciseNames, dragHandleProps, stampNow, workoutDate,
}: {
  workoutDate: string
  ex: ExEntry; onChange: (u: ExEntry) => void; onRemove: () => void; prMap: Map<string, number>
  stampNow?: () => number | undefined
  exerciseNames: string[]
  dragHandleProps?: React.HTMLAttributes<HTMLButtonElement>
}) {
  // Warm-up sets don't count as "working volume" — matches how they're
  // excluded from e1RM/PR and the progressive-overload suggestion.
  const volume = ex.sets.reduce((n, s) => n + (s.isWarmup ? 0 : s.weightLbs * s.reps), 0)
  const [lastPerf, setLastPerf] = useState<ExerciseLastPerf | null>(null)
  const [lastSets, setLastSets] = useState<ExerciseSet[]>([])
  const [lastSetsDate, setLastSetsDate] = useState<string | null>(null)

  useEffect(() => {
    if (!ex.name.trim()) { setLastPerf(null); setLastSets([]); return }
    getLastExercisePerformance(ex.name).then(setLastPerf)
    getLastSessionSets(ex.name, workoutDate).then(r => { setLastSets(r?.sets ?? []); setLastSetsDate(r?.date ?? null) })
  }, [ex.name, ex.equipment, workoutDate])

  // Re-computed on every edit, so rating a set (RPE / note) immediately
  // changes the advice for the next one.
  // A past day is a finished session: the hint looks ahead to the next
  // workout instead of suggesting another set on a day that's over.
  const isPast = workoutDate < localDateStr()
  // A future day is a plan: the hint is the target for that session, built
  // from the last session before it, and doesn't react to the planned sets.
  const isPlan = isPlannedDate(workoutDate)
  const suggestion = useMemo(() => {
    const lower = (m: string) => {
      const msg = m.replace(/^Last time:[^.]*\.\s*/, '').replace(/\.$/, '')
      return `${msg.charAt(0).toLowerCase()}${msg.slice(1)}`
    }
    if (isPlan) {
      const target = coachNextSet(lastSets, [], ex.equipment)
      return target ? { ...target, message: `Plan: ${lower(target.message)}.` } : null
    }
    if (!isPast) return coachNextSet(lastSets, ex.sets as ExSet[], ex.equipment)
    const next = coachNextSet(ex.sets as ExSet[], [], ex.equipment)
    if (!next) return null
    return { ...next, message: `Next workout: ${lower(next.message)}.` }
  }, [isPast, isPlan, lastSets, ex.sets, ex.equipment])

  function addSet() {
    const last = ex.sets[ex.sets.length - 1]
    onChange({ ...ex, sets: [...ex.sets, { reps: last?.reps ?? 0, weightLbs: last?.weightLbs ?? 0, equipment: (last as ExSet)?.equipment ?? ex.equipment }] })
  }

  function useSuggestion() {
    if (!suggestion) return
    onChange({ ...ex, sets: [...ex.sets, { reps: suggestion.reps, weightLbs: suggestion.weightLbs, equipment: ex.equipment }] })
  }

  function daysAgo(date: string) {
    const diff = Math.round((new Date(localDateStr() + 'T12:00:00').getTime() - new Date(date + 'T12:00:00').getTime()) / 86400000)
    if (diff === 0) return 'today'
    if (diff === 1) return 'yesterday'
    // The previous session can itself be a plan when planning further ahead.
    if (diff === -1) return 'tomorrow'
    if (diff < 0) return `in ${-diff}d`
    return `${diff}d ago`
  }

  return (
    <div className="exercise-block">
      <div className="exercise-block-header">
        <input list="exercise-datalist" className="exercise-name-input" placeholder="Exercise name"
          value={ex.name}
          onChange={e => onChange(renameExercise(ex, e.target.value))}
          onBlur={e => { if (e.target.value.trim()) onChange(renameExercise(ex, capitalizeExerciseName(e.target.value))) }} />
        <datalist id="exercise-datalist">
          {exerciseNames.map(n => <option key={n} value={n} />)}
        </datalist>
        {dragHandleProps && <DragHandle {...dragHandleProps} />}
        <button className="exercise-remove-btn" onClick={onRemove}>Remove</button>
      </div>

      {(lastPerf || suggestion) && (() => {
        // One line: what you did last time (with set count) + the coach's
        // next step, and a single action button — no repeated numbers.
        // "Last" = the previous session (not today's own sets).
        const prevWorking = lastSets.filter(st => !st.isWarmup && st.reps > 0 && st.weightLbs > 0)
        const prevTop = prevWorking.reduce<ExerciseSet | null>((m, st) => !m || st.weightLbs > m.weightLbs ? st : m, null)
        const lastSetCount = prevWorking.length
        const shown = prevTop && lastSetsDate
          ? { weight: prevTop.weightLbs, reps: prevTop.reps, date: lastSetsDate, isAllTimePB: !!lastPerf?.isAllTimePB && lastPerf.date === lastSetsDate }
          : lastPerf ? { ...lastPerf } : null
        const tip = suggestion?.message.replace(/^Last time:[^.]*\.\s*/, '')
        return (
          <div className={`exercise-coach-line ${suggestion ? `exercise-coach-line--${suggestion.tone}` : ''}`} aria-live="polite">
            <div className="ecl-text">
              {shown && (
                <span className="ecl-last">
                  <span className="ecl-label">{isPlannedDate(shown.date) ? 'Planned' : 'Last'}</span>
                  <strong>{shown.weight} × {shown.reps}</strong>
                  {shown.isAllTimePB && <span className="ecl-pr" title="Personal record"><Award size={10} aria-hidden="true" />PR</span>}
                  {prevTop && lastSetCount > 0 && <span> · {lastSetCount} set{lastSetCount === 1 ? '' : 's'}</span>}
                  <span> · {daysAgo(shown.date)}</span>
                </span>
              )}
              {tip && <span className="ecl-tip"><Lightbulb size={12} aria-hidden="true" /> {tip}</span>}
            </div>
            {suggestion && !isPast && (
              <button className="ecl-use" onClick={useSuggestion}>
                Use {suggestion.weightLbs} × {suggestion.reps}
              </button>
            )}
          </div>
        )
      })()}

      {ex.sets.map((s, i) => (
        <SetRow key={i} idx={i} set={s as ExSet} prMap={prMap} exerciseName={ex.name}
          defaultEquipment={ex.equipment} planned={isPlan}
          restBefore={restBefore(ex.sets as ExSet[], i)}
          onChange={upd => {
            const n = [...ex.sets]
            // Stamp the set with the stopwatch time the first time it's filled in.
            const filled = upd.reps > 0 && upd.weightLbs > 0
            const t = filled && (upd as ExSet).atSec == null ? stampNow?.() : undefined
            n[i] = t != null ? { ...upd, atSec: t } as ExSet : upd
            onChange({ ...ex, sets: n })
          }}
          onRemove={() => onChange({ ...ex, sets: ex.sets.filter((_, j) => j !== i) })} />
      ))}
      <div className="exercise-block-footer">
        <button className="add-set-btn" onClick={addSet}>+ Add Set</button>
        {volume > 0 && <span className="exercise-volume">{volume.toLocaleString()} lbs volume</span>}
      </div>
    </div>
  )
}

// ─── Confirm dialog ───────────────────────────────────────────────────────────

function ConfirmDialog({ message, onConfirm, onCancel }: { message: string; onConfirm: () => void; onCancel: () => void }) {
  return createPortal(
    <div className="confirm-overlay" onClick={onCancel}>
      <div className="confirm-box" onClick={e => e.stopPropagation()}>
        <AlertTriangle size={20} className="confirm-icon" />
        <p className="confirm-msg">{message}</p>
        <div className="confirm-btns">
          <button className="confirm-cancel" onClick={onCancel}>Cancel</button>
          <button className="confirm-delete" onClick={onConfirm}>Delete</button>
        </div>
      </div>
    </div>,
    document.body
  )
}

// ─── Sortable list item (drag handle + content) ────────────────────────────────

function SortableItem({ id, children }: {
  id: string
  children: (dragHandleProps: React.HTMLAttributes<HTMLButtonElement>) => ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  }
  return (
    <div ref={setNodeRef} style={style} className="sortable-item">
      {children({ ...attributes, ...listeners } as React.HTMLAttributes<HTMLButtonElement>)}
    </div>
  )
}

function DragHandle(props: React.HTMLAttributes<HTMLButtonElement>) {
  return (
    <button className="sortable-drag-handle" {...props} aria-label="Drag to reorder" onClick={e => e.preventDefault()}>
      <GripVertical size={15} />
    </button>
  )
}

// ─── Break marker ───────────────────────────────────────────────────────────────

function BreakMarker({ onRemove, dragHandleProps }: { onRemove: () => void; dragHandleProps?: React.HTMLAttributes<HTMLButtonElement> }) {
  return (
    <div className="break-marker">
      <Clock size={14} aria-hidden="true" />
      <span>Break</span>
      {dragHandleProps && <DragHandle {...dragHandleProps} />}
      <button className="break-marker-remove" onClick={onRemove} aria-label="Remove break">
        <X size={13} />
      </button>
    </div>
  )
}

// ─── WorkoutCard ──────────────────────────────────────────────────────────────

function WorkoutCard({ w, prMap, exerciseNames, onDelete, onCopy, body }: {
  w: WorkoutSession
  prMap: Map<string, number>
  exerciseNames: string[]
  onDelete: () => void
  onCopy: () => void
  /** Weight/age/sex for cardio calorie estimates. */
  body: BodyStats | null
}) {
  const [open, setOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [exercises, setExercises] = useState<ExEntry[]>(w.exercises)
  const [cardio, setCardio] = useState<CardioEntry[]>(w.cardioEntries ?? [])
  // Our own edits persist via `persist()` without refetching, so `w` only
  // changes reference when something external updated this session (e.g. a
  // template merged into it from the picker) — safe to always resync then.
  useEffect(() => { setExercises(w.exercises); setCardio(w.cardioEntries ?? []) }, [w.id, w.updatedAt])
  const [showExercisePicker, setShowExercisePicker] = useState(false)
  const [showSaveAsTmpl, setShowSaveAsTmpl] = useState(false)
  const [tmplName, setTmplName] = useState('')
  const [tmplSaving, setTmplSaving] = useState(false)
  const [tmplSaved, setTmplSaved] = useState(false)
  const cals  = w.overrideCalories ?? w.estimatedCalories
  const subtype = w.cardioSubtype
  // handleMarkRest saves a plain cardio session titled "Rest Day" — not a
  // real cardio workout, so it shouldn't wear a "Cardio" badge. A simple
  // purple "Rest" tag is the whole point of marking the day, and repeating
  // that same information as a title line right under it ("Rest Day") was
  // just restating the tag in different words.
  const isRestDay = w.type === 'cardio' && w.title === 'Rest Day'
  // Saved on a future day: a plan, so no timer, no PR flags, and a label.
  const planned = isPlannedDate(w.date)
  const typeLabel = isRestDay
    ? 'Rest'
    : w.type === 'cardio' && subtype
    ? CARDIO_SUBTYPES.find(s => s.id === subtype)?.label ?? subtype
    : (WORKOUT_TYPES.find(t => t.id === w.type)?.label ?? w.type)
  const hasPR = !planned && exercises.some(ex => ex.sets.some(s => {
    if ((s as ExSet).isWarmup || !s.reps || !s.weightLbs) return false
    return estimateOneRM(s.weightLbs, s.reps) > (prMap.get(ex.name) ?? 0)
  }))

  // A rest timer outside the live "Start" session — for logging sets
  // directly or from a template without starting a timed session. Only
  // offered once something's actually been entered here (not on a totally
  // empty card), same persisted timer `ActiveWorkout` uses, so starting it
  // from either place behaves the same and survives a reload.
  const hasLoggedSets = !planned && exercises.some(ex => ex.sets.length > 0)
  // One session can hold lifts and cardio — each gets its own pill.
  const showLift = exercises.some(e => !e.isBreak) || (w.type === 'lifting' && cardio.length === 0)
  const showCardio = cardio.length > 0 || (w.type === 'cardio' && !isRestDay)
  const burn = sessionCalories({ ...w, cardioEntries: cardio })
  const cardioMinutes = cardio.reduce((n, c) => n + (c.durationMin || 0), 0)
  const itemCount = exercises.filter(e => !e.isBreak).length + cardio.length
  const { restSecs, start: startRest, elapsedSecs, swPaused, startStopwatch, pauseStopwatch, resumeStopwatch, endStopwatch, stopwatchNow, stopAll: stopRest } = useRestTimer(() => {})
  const [swMenu, setSwMenu] = useState(false)
  const [durationMin, setDurationMin] = useState(w.durationMin)
  function endWorkoutTimer() {
    const secs = endStopwatch()
    setSwMenu(false)
    const mins = Math.max(1, Math.round(secs / 60))
    setDurationMin(mins)
    void updateWorkout(w.id, { durationMin: mins }, { silent: true })
    haptic('success')
  }
  const [showTimerPicker, setShowTimerPicker] = useState(false)
  const [timerMode, setTimerMode] = useState<'stopwatch' | 'countdown'>('countdown')
  const [cdMin, setCdMin] = useState('1')
  const [cdSec, setCdSec] = useState('30')
  const cdTotal = Number(cdMin) * 60 + Number(cdSec)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const typeFor = (ex: ExEntry[], cd: CardioEntry[]) =>
    ex.some(e => !e.isBreak) ? 'lifting' : cd.length > 0 ? 'cardio' : w.type

  function persist(next: ExEntry[]) {
    setExercises(next)
    annotateExercises(next).then(annotated => updateWorkout(w.id, { exercises: annotated, type: typeFor(next, cardio) }, { silent: true }))
  }

  function persistCardio(next: CardioEntry[]) {
    setCardio(next)
    // A cardio-only session hand-logged here lasts as long as its entries;
    // a timed or imported one keeps its own clock.
    const cardioOnly = !exercises.some(e => !e.isBreak)
    const total = Math.round(next.reduce((n, c) => n + (c.durationMin || 0), 0))
    const patch: Partial<WorkoutSession> = { cardioEntries: next, type: typeFor(exercises, next) }
    if (cardioOnly && w.source !== 'apple_health' && total > 0) { patch.durationMin = total; setDurationMin(total) }
    void updateWorkout(w.id, patch, { silent: true })
  }

  function pickCardio(a: CardioActivity) {
    persistCardio([...cardio, withCalories(newCardioEntry(a), body)])
  }

  // Same picker as the "Start" live session — pick an existing exercise,
  // type a new one, or propose it from a photo/voice description — instead
  // of the blank name field (native <datalist> only) this used to add.
  function pickExercise(name: string) {
    persist([...exercises, { name, sets: [{ reps: 0, weightLbs: 0 }], equipment: 'barbell' }])
  }
  function addAiExercises(parsed: ParsedExercise[]) {
    persist([
      ...exercises,
      ...parsed.map(p => ({
        name: p.name,
        sets: p.sets.map(s => ({ weightLbs: s.weightLbs, reps: s.reps })),
        equipment: 'barbell',
      })),
    ])
  }

  function handleDragEnd(e: DragEndEvent) {
    const { active, over } = e
    if (!over || active.id === over.id) return
    const oldIndex = Number(active.id)
    const newIndex = Number(over.id)
    persist(arrayMove(exercises, oldIndex, newIndex))
  }

  async function handleSaveAsTemplate() {
    if (!tmplName.trim()) return
    setTmplSaving(true)
    try {
      await workoutToTemplate(tmplName, exercises.filter(ex => ex.name.trim() && !ex.isBreak), {
        notes: w.notes,
        estimatedDurationMin: w.durationMin || Math.round(cardioMinutes) || undefined,
        cardio: cardio.map(c => ({ type: c.type, name: c.name || findCardio(c.type).name, durationMin: c.durationMin || undefined, distanceKm: c.distanceKm })),
      })
      setTmplSaved(true)
      setShowSaveAsTmpl(false)
      setTmplName('')
      setTimeout(() => setTmplSaved(false), 2500)
    } finally {
      setTmplSaving(false)
    }
  }

  if (!isRestDay) {
    return (
      <>
        <div className={`wk-flat-session ${hasPR ? 'wk-flat-session--pr' : ''}`}>
          <div className="wk-flat-header">
            <div className="wk-flat-header-left">
              <div className="wk-pill-row">
                {showLift && <span className="workout-type-pill workout-type-pill--lifting">Lifting</span>}
                {showCardio && <span className="workout-type-pill workout-type-pill--cardio">Cardio</span>}
                {planned && <span className="workout-type-pill workout-type-pill--planned"><CalendarClock size={11} aria-hidden="true" />Planned</span>}
                {w.sourceName && <span className="workout-type-pill workout-type-pill--source">{w.sourceName === 'Live GPS' ? <Navigation size={11} aria-hidden="true" /> : <Watch size={11} aria-hidden="true" />}{w.sourceName}</span>}
              </div>
              <div className="workout-card-title">{displayActivityName(w.title)}</div>
              <div className="workout-card-meta">
                {planned && !durationMin ? `${itemCount} ${itemCount === 1 ? 'item' : 'items'}` : `${durationMin || Math.round(cardioMinutes)} min`}{w.rpe ? ` · RPE ${w.rpe}` : ''}
                {w.avgHeartRate ? <span className="wc-hr"><HeartPulse size={11} aria-hidden="true" />{w.avgHeartRate} bpm</span> : null}
                {burn ? (
                  <span className={`wc-cal ${burn.measured ? 'wc-cal--high' : 'wc-cal--medium'}`}>
                    <Flame size={11} aria-hidden="true" />{burn.kcal} cal{burn.measured ? '' : ' est.'}
                  </span>
                ) : null}
                {hasPR && <span className="workout-pr-badge"><Award size={11} aria-hidden="true" /> PR</span>}
              </div>
            </div>
            <div className="wk-flat-header-actions">
              {hasLoggedSets && (
                restSecs != null ? (
                  <button className="wc-icon-btn wc-icon-btn--timer-active" onClick={stopRest} title="Stop rest timer">
                    {formatRestTime(restSecs)}
                  </button>
                ) : elapsedSecs != null ? (
                  <div className="wc-timer-picker-wrap">
                    <button className={`wc-icon-btn wc-icon-btn--timer-active wc-icon-btn--stopwatch ${swPaused ? 'is-paused' : ''}`}
                      onClick={() => setSwMenu(v => !v)} aria-expanded={swMenu} aria-haspopup="menu"
                      title={swPaused ? 'Stopwatch paused' : 'Stopwatch running'}>
                      {swPaused ? <Pause size={12} aria-hidden="true" /> : <span className="wc-sw-live" aria-hidden="true" />}
                      {formatRestTime(elapsedSecs)}
                    </button>
                    {swMenu && (
                      <div className="wc-timer-picker wc-sw-menu" role="menu" onClick={e => e.stopPropagation()}>
                        <div className="wc-timer-sw-face">{formatRestTime(elapsedSecs)}</div>
                        <button role="menuitem" className="wc-sw-action" onClick={() => { (swPaused ? resumeStopwatch : pauseStopwatch)(); setSwMenu(false) }}>
                          {swPaused ? <><Play size={15} aria-hidden="true" /> Resume</> : <><Pause size={15} aria-hidden="true" /> Pause</>}
                        </button>
                        <button role="menuitem" className="wc-timer-start" onClick={endWorkoutTimer}>
                          <Square size={13} aria-hidden="true" /> End &amp; Save Duration
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="wc-timer-picker-wrap">
                    <button className="wc-icon-btn" onClick={() => setShowTimerPicker(v => !v)} title="Timer"><Timer size={14} /></button>
                    {showTimerPicker && (
                      <div className="wc-timer-picker" onClick={e => e.stopPropagation()}>
                        <div className="wc-timer-tabs" role="tablist">
                          <button role="tab" aria-selected={timerMode === 'countdown'} className={`wc-timer-tab ${timerMode === 'countdown' ? 'is-active' : ''}`} onClick={() => setTimerMode('countdown')}>Countdown</button>
                          <button role="tab" aria-selected={timerMode === 'stopwatch'} className={`wc-timer-tab ${timerMode === 'stopwatch' ? 'is-active' : ''}`} onClick={() => setTimerMode('stopwatch')}>Stopwatch</button>
                        </div>
                        {timerMode === 'countdown' ? (
                          <>
                            <div className="wc-timer-wheels">
                              <div className="wc-timer-wheel">
                                <WheelPicker values={TIMER_MINUTES} value={cdMin} onChange={v => setCdMin(String(v))} itemHeight={34} visibleCount={3} />
                                <span>min</span>
                              </div>
                              <span className="wc-timer-colon">:</span>
                              <div className="wc-timer-wheel">
                                <WheelPicker values={TIMER_SECONDS} value={cdSec} onChange={v => setCdSec(String(v))} itemHeight={34} visibleCount={3} />
                                <span>sec</span>
                              </div>
                            </div>
                            <button className="wc-timer-start" disabled={cdTotal === 0} onClick={() => { startRest(cdTotal); setShowTimerPicker(false) }}>
                              Start {formatRestTime(cdTotal)}
                            </button>
                          </>
                        ) : (
                          <>
                            <div className="wc-timer-sw-face">0:00</div>
                            <button className="wc-timer-start" onClick={() => { startStopwatch(); setShowTimerPicker(false) }}>Start stopwatch</button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )
              )}
              <button className="wc-icon-btn" onClick={onCopy} title="Copy to another day"><Copy size={14} /></button>
              <button className="wc-icon-btn" onClick={() => setShowSaveAsTmpl(v => !v)} title="Save as template"><LayoutTemplate size={14} /></button>
              <button className="wc-icon-btn wc-icon-btn--del" onClick={() => setConfirmDelete(true)} title="Delete"><Trash2 size={14} /></button>
            </div>
          </div>

          {showSaveAsTmpl && (
            <div className="log-save-tmpl">
              <input className="log-tmpl-name-input" placeholder="Template name…"
                value={tmplName} onChange={e => setTmplName(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleSaveAsTemplate()} />
              <button className="log-tmpl-save-btn" onClick={handleSaveAsTemplate} disabled={!tmplName.trim() || tmplSaving}>
                <Check size={14} /> {tmplSaving ? 'Saving…' : 'Save'}
              </button>
              <button className="log-tmpl-cancel-btn" onClick={() => setShowSaveAsTmpl(false)}>×</button>
            </div>
          )}
          {tmplSaved && <div className="log-tmpl-saved"><Check size={13} /> Saved as template!</div>}

          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={exercises.map((_, i) => String(i))} strategy={verticalListSortingStrategy}>
              {exercises.map((ex, i) => (
                <SortableItem key={i} id={String(i)}>
                  {dragHandleProps => ex.isBreak ? (
                    <BreakMarker onRemove={() => persist(exercises.filter((_, j) => j !== i))} dragHandleProps={dragHandleProps} />
                  ) : (
                    <ExerciseBlock ex={ex} workoutDate={w.date} prMap={prMap} exerciseNames={exerciseNames} stampNow={stopwatchNow}
                      onChange={upd => { const n = [...exercises]; n[i] = upd; persist(n) }}
                      onRemove={() => persist(exercises.filter((_, j) => j !== i))}
                      dragHandleProps={dragHandleProps} />
                  )}
                </SortableItem>
              ))}
            </SortableContext>
          </DndContext>

          {cardio.length > 0 && (
            <div className="wk-cardio-list">
              {cardio.map((c, i) => (
                <CardioEntryRow key={c.externalId ?? `c${i}`} entry={c} body={body} planned={planned}
                  onChange={upd => persistCardio(cardio.map((x, j) => (j === i ? upd : x)))}
                  onRemove={() => persistCardio(cardio.filter((_, j) => j !== i))} />
              ))}
            </div>
          )}

          <div className="wk-flat-add-row">
            <button className="add-exercise-btn" onClick={() => setShowExercisePicker(true)}>
              {showLift ? '+ Exercise' : '+ Activity'}
            </button>
            {showLift && (
              <button className="add-break-btn"
                onClick={() => persist([...exercises, { name: 'Break', sets: [], isBreak: true }])}>
                <Clock size={13} aria-hidden="true" /> Break
              </button>
            )}
          </div>

          {w.notes && <p className="workout-notes-view">{w.notes}</p>}
        </div>

        {confirmDelete && (
          <ConfirmDialog
            message={`Delete "${w.title}"? This cannot be undone.`}
            onConfirm={() => { setConfirmDelete(false); onDelete() }}
            onCancel={() => setConfirmDelete(false)} />
        )}

        {showExercisePicker && (
          <ExercisePicker
            mode={showLift ? 'lifting' : 'cardio'}
            onPick={pickExercise}
            onPickCardio={pickCardio}
            onAiExercises={addAiExercises}
            onClose={() => setShowExercisePicker(false)}
          />
        )}
      </>
    )
  }

  return (
    <>
      <div className={`workout-card ${hasPR ? 'workout-card--pr' : ''}`}>
        <div className="workout-card-top" onClick={() => setOpen(o => !o)}>
          <div className="workout-card-left">
            <div className="wk-pill-row">
              <span className={`workout-type-pill workout-type-pill--${isRestDay ? 'rest' : w.type}`}>{typeLabel}</span>
              {planned && <span className="workout-type-pill workout-type-pill--planned"><CalendarClock size={11} aria-hidden="true" />Planned</span>}
            </div>
            {!isRestDay && <div className="workout-card-title">{displayActivityName(w.title)}</div>}
            {!isRestDay && (
              <div className="workout-card-meta">
                {durationMin}min{w.rpe ? ` · RPE ${w.rpe}` : ''}
                {cals ? (
                  <span className={`wc-cal wc-cal--${w.caloriesConfidence ?? 'medium'}`}>
                    <Flame size={11} />{cals} cal{w.caloriesConfidence === 'low' ? ' est.' : ''}
                  </span>
                ) : null}
              </div>
            )}
          </div>
          <div className="workout-card-toggle">{open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</div>
        </div>

        {open && (
          <div className="workout-card-body">
            {w.bodyAreas?.length ? (
              <div className="workout-areas">{w.bodyAreas.map(a => <span key={a} className="area-chip">{a}</span>)}</div>
            ) : null}
            {w.cardioEntries?.map((c, i) => (
              <div key={i} className="wc-cardio-row">
                <span className="wc-cardio-source">{c.source}</span>
                {c.distanceKm ? <span>{c.distanceKm.toFixed(1)} km</span> : null}
                {c.avgHeartRate ? <span>{c.avgHeartRate} bpm</span> : null}
              </div>
            ))}
            {cals && (
              <div className="wc-calories-row">
                <Flame size={13} /><span>{cals} cal · {w.caloriesSource ?? 'Estimated'}</span>
                {w.caloriesConfidence && (
                  <span className={`wc-cal-badge wc-cal-badge--${w.caloriesConfidence}`}>
                    {w.caloriesConfidence.toUpperCase()}
                  </span>
                )}
              </div>
            )}
            {w.notes && <p className="workout-notes-view">{w.notes}</p>}
            <div className="workout-card-actions">
              <button className="wc-action-btn" onClick={onCopy}><Copy size={13} /> Copy</button>
              <button className="wc-action-btn wc-action-btn--del" onClick={() => setConfirmDelete(true)}>
                <Trash2 size={13} /> Delete
              </button>
            </div>
          </div>
        )}
      </div>

      {confirmDelete && (
        <ConfirmDialog
          message={`Delete "${w.title}"? This cannot be undone.`}
          onConfirm={() => { setConfirmDelete(false); onDelete() }}
          onCancel={() => setConfirmDelete(false)} />
      )}
    </>
  )
}

/** "4 exercises · 1 cardio" */
function templateSummary(t: WorkoutTemplate): string {
  const n = t.exercises.filter(e => !e.isBreak).length
  const c = t.cardio?.length ?? 0
  return [n ? `${n} exercise${n === 1 ? '' : 's'}` : '', c ? `${c} cardio` : ''].filter(Boolean).join(' · ') || 'Empty'
}

// Grouped templates first (in rotation order), ungrouped after.
function groupTemplates(list: WorkoutTemplate[]): [string | null, WorkoutTemplate[]][] {
  const groups = new Map<string, WorkoutTemplate[]>()
  const loose: WorkoutTemplate[] = []
  for (const t of list) {
    if (t.group) { const k = t.group; groups.set(k, [...(groups.get(k) ?? []), t]) }
    else loose.push(t)
  }
  const out: [string | null, WorkoutTemplate[]][] = [...groups].map(([g, l]) => [g, groupMembers(l, g)])
  if (loose.length) out.push([null, loose])
  return out
}

// ─── Up next (empty Today) ───────────────────────────────────────────────────

function UpNextCard({ onUse, onChoose, refreshKey }: {
  onUse: (t: WorkoutTemplate) => void
  onChoose: () => void
  refreshKey: number
}) {
  const [sugg, setSugg] = useState<NextSuggestion<WorkoutTemplate> | null | undefined>(undefined)
  useEffect(() => {
    Promise.all([getTemplates(), getRecentWorkouts(60)]).then(([t, w]) => setSugg(suggestNextWorkout(t, w)))
  }, [refreshKey])
  if (sugg === undefined) return null
  if (!sugg) {
    return (
      <div className="workouts-empty-today">
        <span>No workout logged today.</span>
        <button onClick={onChoose}>Log Workout →</button>
      </div>
    )
  }
  const t = sugg.template
  const lastWhen = sugg.lastDate
    ? new Date(sugg.lastDate + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
    : null
  return (
    <div className="upnext-card">
      <div className="upnext-top">
        <span className="upnext-kicker"><Sparkles size={13} /> Suggested Workout</span>
        {t.group && <span className="tmpl-group-badge">{t.group}</span>}
      </div>
      <div className="upnext-name">{displayActivityName(t.name)}</div>
      <div className="upnext-meta">
        {templateSummary(t)}
        {t.estimatedDurationMin ? ` · ~${t.estimatedDurationMin} min` : ''}
      </div>
      {sugg.last && lastWhen
        ? <p className="upnext-reason">Last workout: <strong>{sugg.last.name}</strong> · {lastWhen}</p>
        : <p className="upnext-reason">{sugg.reason}.</p>}
      <div className="upnext-actions">
        <button className="upnext-btn upnext-btn--primary" onClick={() => onUse(t)} aria-label={`Start ${t.name}`}>
          <Play size={14} /><span className="upnext-btn-label">{displayActivityName(t.name)}</span>
        </button>
        <button className="upnext-btn" onClick={onChoose}>Select Template</button>
      </div>
    </div>
  )
}

// ─── Template card (view/edit/delete/use) ─────────────────────────────────────

function TemplateCard({ t, onUse, onEdit, onDelete }: {
  t: WorkoutTemplate
  onUse: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const updatedDate = new Date(t.updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

  return (
    <>
      <div className="template-card">
        <div className="template-card-header">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="template-card-name">{displayActivityName(t.name)}</div>
            {t.group && <div className="tmpl-group-badge">{t.group}{t.groupOrder ? ` · #${t.groupOrder}` : ''}</div>}
            <div className="template-card-meta">
              {templateSummary(t)}
              {t.estimatedDurationMin ? ` · ~${t.estimatedDurationMin} min` : ''}
              {' · Updated '}{updatedDate}
            </div>
          </div>
          <div className="template-card-actions">
            <button className="tmpl-action-btn" onClick={() => setExpanded(e => !e)}>
              {expanded ? 'Hide' : 'View'}
            </button>
            <button className="tmpl-action-btn" onClick={onEdit}>
              <Pencil size={12} /> Edit
            </button>
            <button className="tmpl-action-btn tmpl-action-btn--del" onClick={() => setConfirmDelete(true)}>
              <Trash2 size={12} />
            </button>
          </div>
        </div>

        {expanded && (
          <div className="template-exercises">
            {(t.cardio ?? []).map((c, i) => (
              <div key={`c${i}`} className="tmpl-exercise-row">
                <span className="tmpl-ex-name tmpl-ex-name--cardio"><CardioIcon type={c.type} size={14} /> {displayActivityName(c.name)}</span>
                <span className="tmpl-ex-sets">
                  {[c.durationMin ? `${c.durationMin} min` : '', c.distanceKm ? `${+(c.distanceKm / 1.609344).toFixed(2)} mi` : ''].filter(Boolean).join(' · ') || 'Cardio'}
                </span>
              </div>
            ))}
            {t.exercises.map((ex, i) => (
              <div key={i} className="tmpl-exercise-row">
                <span className="tmpl-ex-name">{ex.name}</span>
                <span className="tmpl-ex-sets">
                  {ex.sets.length} sets
                  {ex.sets[0]?.reps ? ` × ${ex.sets[0].reps} reps` : ''}
                  {ex.sets[0]?.weightLbs ? ` @ ${ex.sets[0].weightLbs} lbs` : ''}
                </span>
              </div>
            ))}
            {t.notes && <p style={{ fontSize: 13, color: 'var(--text-tertiary)', margin: '8px 0 0', fontStyle: 'italic' }}>{t.notes}</p>}
          </div>
        )}

        <button className="log-workout-btn" style={{ width: '100%', marginTop: 10, justifyContent: 'center' }} onClick={onUse}>
          <Play size={14} /> Use This Template
        </button>
      </div>

      {confirmDelete && (
        <ConfirmDialog
          message={`Delete template "${t.name}"? This cannot be undone.`}
          onConfirm={() => { setConfirmDelete(false); onDelete() }}
          onCancel={() => setConfirmDelete(false)} />
      )}
    </>
  )
}

// ─── Template picker (quick-start "+ Template" from the Today page) ──────────
// Opened by the Today page's "Template" button — the full template
// management experience (search, view/edit/delete, use) as a sheet rather
// than a separate page, per explicit request: "instead of seeing the small
// page that says choose a template, I wanted to actually open up the full
// template page."

function TemplatePickerSheet({ onPick, onCreateNew, onClose, dayWorkout, dayLabel }: {
  onPick: (t: WorkoutTemplate) => void
  onCreateNew: () => void
  onClose: () => void
  /** The selected day's own logged lifting session, if any — lets someone
      turn a day they already trained into a reusable template right from
      here, instead of only being able to start a *new* workout. */
  dayWorkout?: WorkoutSession
  dayLabel: string
}) {
  const [templates, setTemplates] = useState<WorkoutTemplate[] | null>(null)
  const [search, setSearch] = useState('')
  const [editTarget, setEditTarget] = useState<WorkoutTemplate | null>(null)
  const [savingFromDay, setSavingFromDay] = useState(false)
  const [dayTmplName, setDayTmplName] = useState(dayWorkout?.title ?? '')
  const [dayTmplSaving, setDayTmplSaving] = useState(false)
  const [dayTmplSaved, setDayTmplSaved] = useState(false)
  useScrollLock()
  const swipe = useSwipeToClose(onClose)

  const load = useCallback(() => { getTemplates().then(setTemplates) }, [])
  useEffect(() => { load() }, [load])

  async function handleDelete(id: string) {
    await deleteTemplate(id)
    load()
  }

  const filtered = templates == null
    ? null
    : search.trim()
      ? templates.filter(t => t.name.toLowerCase().includes(search.toLowerCase()))
      : templates

  async function handleSaveDayAsTemplate() {
    if (!dayWorkout || !dayTmplName.trim()) return
    setDayTmplSaving(true)
    try {
      await workoutToTemplate(
        dayTmplName,
        dayWorkout.exercises.filter(ex => ex.name.trim() && !ex.isBreak),
        { notes: dayWorkout.notes, estimatedDurationMin: dayWorkout.durationMin },
      )
      setDayTmplSaved(true)
      setSavingFromDay(false)
      setTimeout(() => setDayTmplSaved(false), 2500)
    } finally {
      setDayTmplSaving(false)
    }
  }

  return createPortal(
    <>
    {/* While editing, the sheet steps aside so the editor isn't hidden
        behind it; closing the editor brings the sheet back. */}
    {!editTarget && (
    <div className="aw-picker-overlay" onClick={onClose}>
      <div className="aw-picker tmpl-sheet" onClick={e => e.stopPropagation()} style={swipe.style}>
        <div className="aw-picker-search" {...swipe.handlers}>
          <span className="log-section-title">Templates</span>
          <button className="aw-picker-close" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="aw-picker-list">
          {dayWorkout && dayWorkout.type === 'lifting' && (
            <div className="aw-picker-from-day">
              {dayTmplSaved ? (
                <div className="log-tmpl-saved"><Check size={13} /> Saved as a template!</div>
              ) : savingFromDay ? (
                <div className="log-save-tmpl">
                  <input className="log-tmpl-name-input" placeholder="Template name…"
                    value={dayTmplName} onChange={e => setDayTmplName(e.target.value)} autoFocus
                    onKeyDown={e => e.key === 'Enter' && handleSaveDayAsTemplate()} />
                  <button className="log-tmpl-save-btn" onClick={handleSaveDayAsTemplate} disabled={!dayTmplName.trim() || dayTmplSaving}>
                    {dayTmplSaving ? 'Saving…' : 'Save'}
                  </button>
                </div>
              ) : (
                <button className="aw-picker-item aw-picker-item--custom" onClick={() => setSavingFromDay(true)}>
                  <LayoutTemplate size={14} /> Save {dayLabel}'s Workout as a Template
                </button>
              )}
            </div>
          )}

          <button className="log-workout-btn tmpl-create-btn" onClick={onCreateNew}>
            <LayoutTemplate size={15} /> Create Workout Template
          </button>

          {templates && templates.length > 4 && (
            <input
              className="log-title-input"
              style={{ marginBottom: 10 }}
              placeholder="Search templates…"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          )}

          {filtered === null ? (
            <p className="log-tmpl-empty">Loading…</p>
          ) : filtered.length === 0 ? (
            <p className="log-tmpl-empty">
              {templates && templates.length > 0 ? `No templates match "${search}"` : 'No templates yet — create one above.'}
            </p>
          ) : (
            groupTemplates(filtered).map(([g, list]) => (
              <div key={g ?? '__none'} className="tmpl-group-block">
                {g && <div className="tmpl-group-header">{g}</div>}
                {list.map(t => (
                  <TemplateCard
                    key={t.id}
                    t={t}
                    onUse={() => onPick(t)}
                    onEdit={() => setEditTarget(t)}
                    onDelete={() => handleDelete(t.id)}
                  />
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
    )}

      <AnimatePresence>
        {editTarget && (
          <TemplateModal
            existing={editTarget}
            onClose={() => setEditTarget(null)}
            onSaved={() => { setEditTarget(null); load() }}
          />
        )}
      </AnimatePresence>
    </>,
    document.body
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function WorkoutsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  // Supports deep-linking from Workout History's "Edit this workout" —
  // ?date=YYYY-MM-DD jumps straight to that day instead of always today.
  const dateParam = searchParams.get('date')
  const [selectedDate, setSelectedDate] = useState(
    dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) && dateParam <= addLocalDays(todayStr(), PLAN_AHEAD_DAYS) ? dateParam : todayStr())
  const [dayWorkouts,  setDayWorkouts]  = useState<WorkoutSession[]>([])
  const [prMap,        setPrMap]        = useState<Map<string, number>>(new Map())
  const [exerciseNames, setExerciseNames] = useState<string[]>(FALLBACK_EXERCISE_NAMES)
  const [workoutDateTypes, setWorkoutDateTypes] = useState<Map<string, 'lift' | 'cardio' | 'both'>>(new Map())
  const [loaded,       setLoaded]       = useState(false)
  const [showActiveWorkout, setShowActiveWorkout] = useState(false)
  const [activeWorkoutInitial, setActiveWorkoutInitial] = useState<{ title: string; exercises: WorkoutExerciseEntry[]; cardio?: TemplateCardio[] } | null>(null)
  const [copiedWorkout, setCopiedWorkout]  = useState<WorkoutSession | null>(null)
  const [profile, setProfile] = useState<ProfileData | null>(null)
  const [calendarKey,   setCalendarKey]   = useState(0)
  const [showDatePicker, setShowDatePicker] = useState(false)
  const [showTemplatePicker, setShowTemplatePicker] = useState(false)
  const [showCreateTemplate, setShowCreateTemplate] = useState(false)
  const [showCreateTemplateChooser, setShowCreateTemplateChooser] = useState(false)
  const [showDayExercisePicker, setShowDayExercisePicker] = useState(false)
  // Weight/age/sex for cardio calorie estimates — refreshed when data syncs.
  const [body, setBody] = useState<BodyStats | null>(null)
  useEffect(() => {
    const load = () => { getBodyStats().then(setBody).catch(() => {}) }
    load()
    window.addEventListener('jeevan-data-changed', load)
    return () => window.removeEventListener('jeevan-data-changed', load)
  }, [])
  const [streak, setStreak] = useState(0)
  const seeded = useRef(false)

  useEffect(() => { getCurrentWorkoutStreak().then(setStreak) }, [calendarKey])

  // Consume the ?date= deep-link once so it doesn't linger in the URL and
  // confuse subsequent in-page date navigation (week strip, prev/next).
  useEffect(() => {
    if (dateParam) setSearchParams(prev => { prev.delete('date'); return prev }, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ?live=cardio&activity=treadmill — from the Cardio tab's indoor chips:
  // open a live session with that activity already added.
  useEffect(() => {
    if (searchParams.get('live') !== 'cardio') return
    const a = findCardio(searchParams.get('activity') || 'other-cardio')
    setActiveWorkoutInitial({ title: displayActivityName(a.name), exercises: [], cardio: [{ type: a.id, name: a.name }] })
    setShowActiveWorkout(true)
    setSearchParams(prev => { prev.delete('live'); prev.delete('activity'); return prev }, { replace: true })
  }, [searchParams, setSearchParams])

  const loadDay = useCallback(async (date: string) => {
    const [day, prs, dateTypes] = await Promise.all([
      getWorkoutsForDate(date),
      getAllTimePRs(),
      getWorkoutDateTypes(400),
    ])
    setDayWorkouts(day)
    setPrMap(prs)
    setWorkoutDateTypes(dateTypes)
    setLoaded(true)
  }, [])

  useEffect(() => {
    loadDay(selectedDate)
    if (!seeded.current) { seeded.current = true; seedExerciseLibraryIfEmpty() }
  }, [loadDay, selectedDate])

  useEffect(() => { getProfile().then(setProfile) }, [])
  useEffect(() => { getAllExerciseNames().then(setExerciseNames) }, [])

  function refreshCalendar() { setCalendarKey(k => k + 1) }

  async function handlePasteDay(date: string) {
    if (!copiedWorkout) return
    // A copy is the user's own entry — it isn't the Apple Health workout it
    // may have been copied from.
    // A copy is a new session: no device ids, GPS route/splits or measured heart rate.
    const { externalId: _x, source: _s, sourceName: _n, startTime: _t, liveId: _l, route: _r, splits: _p, elevationGainM: _g, avgHeartRate: _h, ...rest } = copiedWorkout
    void _x; void _s; void _n; void _t; void _l; void _r; void _p; void _g; void _h
    const cardioEntries = copiedWorkout.cardioEntries?.map(({ externalId: _e, sourceName: _sn, startTime: _st, hrMeasured: _hm, ...c }) => {
      void _e; void _sn; void _st; void _hm
      return { ...c, source: 'Manual', caloriesSource: c.calories != null ? 'manual' as const : c.caloriesSource }
    })
    const imported = copiedWorkout.caloriesCalcMethod === 'imported'
    await saveWorkout({
      ...rest, date, id: undefined as unknown as string, cardioEntries,
      ...(imported ? { caloriesCalcMethod: 'manual' as const, overrideCalories: copiedWorkout.estimatedCalories, estimatedCalories: undefined } : {}),
    } as Parameters<typeof saveWorkout>[0])
    refreshCalendar()
    if (date === selectedDate) loadDay(date)
    else setSelectedDate(date)
  }

  async function handleMarkRest(date: string) {
    await saveWorkout({ date, type: 'cardio', title: 'Rest Day', durationMin: 0, exercises: [], cardioEntries: [] })
    refreshCalendar()
    if (date === selectedDate) loadDay(date)
  }

  function handleCopy(w: WorkoutSession) { setCopiedWorkout(w) }

  async function handleDelete(id: string) {
    await deleteWorkout(id)
    refreshCalendar()
    loadDay(selectedDate)
  }

  // Picking a template drops its exercises straight into the selected day's
  // flat log — no timed live session, no new page. A prior version of this
  // app deliberately routed templates through the timed ActiveWorkout
  // screen instead (so the rest-timer/elapsed-clock would track it), but
  // per explicit request this trades that away: using a template should
  // feel like "add these exercises to today," immediately editable
  // (including drag-reordering, which WorkoutCard's exercise list already
  // supports) right there in the day view, not a brand-new session.
  async function applyTemplate(t: WorkoutTemplate) {
    setShowTemplatePicker(false)
    const newExercises = t.exercises.map(ex => ({ ...ex, equipment: (ex as ExEntry).equipment ?? 'barbell' }))
    const newCardio = (t.cardio ?? []).map(c => entryFromTemplate(c, body))
    // Lifts join the day's lifting session; a cardio-only template joins
    // whatever the day already has (rest days aside), so a day stays one card.
    const isRest = (w: WorkoutSession) => w.type === 'cardio' && w.title === 'Rest Day'
    const target = newExercises.length
      ? dayWorkouts.find(w => w.type === 'lifting')
      : dayWorkouts.find(w => !isRest(w) && !w.externalId)
    if (target) {
      const merged = newExercises.length ? await annotateExercises([...target.exercises, ...newExercises]) : target.exercises
      const cardioEntries = [...(target.cardioEntries ?? []), ...newCardio]
      await updateWorkout(target.id, {
        exercises: merged, cardioEntries,
        type: merged.some(e => !e.isBreak) ? 'lifting' : 'cardio',
      })
    } else {
      const annotated = await annotateExercises(newExercises)
      await saveWorkout({
        date: selectedDate,
        type: annotated.length ? 'lifting' : 'cardio',
        title: t.name,
        durationMin: annotated.length ? 0 : Math.round(newCardio.reduce((n, c) => n + (c.durationMin || 0), 0)),
        exercises: annotated,
        cardioEntries: newCardio,
      })
    }
    refreshCalendar()
    loadDay(selectedDate)
  }

  // An empty day (past, or planned ahead) without a template: start the
  // day's session straight from the exercise picker.
  async function startDayWith(exercises: WorkoutExerciseEntry[]) {
    setShowDayExercisePicker(false)
    await saveWorkout({ date: selectedDate, type: 'lifting', title: 'Workout', durationMin: 0, exercises, cardioEntries: [] })
    refreshCalendar()
    loadDay(selectedDate)
  }

  async function startDayWithCardio(a: CardioActivity) {
    setShowDayExercisePicker(false)
    await saveWorkout({ date: selectedDate, type: 'cardio', cardioSubtype: a.id, title: a.name, durationMin: 0, exercises: [], cardioEntries: [withCalories(newCardioEntry(a), body)] })
    refreshCalendar()
    loadDay(selectedDate)
  }

  const selectedDateObj = new Date(selectedDate + 'T12:00:00')
  const shortDateLabel = selectedDateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  // The big header title used to repeat itself when viewing a non-today
  // date: large text showed "Nov 19" while the subtitle right under it
  // said "Thursday, November 19" — the same date stated twice. Now the
  // big text carries the one piece of information the subtitle doesn't
  // (which day of the week it is), and the subtitle just gives the full
  // date without repeating that.
  const weekdayLabel = selectedDateObj.toLocaleDateString('en-US', { weekday: 'long' })
  const monthDayLabel = selectedDateObj.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
  const isToday = selectedDate === todayStr()
  const isFutureDay = isPlannedDate(selectedDate)
  const planHorizon = addLocalDays(todayStr(), PLAN_AHEAD_DAYS)
  const canGoForward = selectedDate < planHorizon
  const markedWorkoutDates = new Set(workoutDateTypes.keys())
  const dotColorFor: Record<'lift' | 'cardio' | 'both', string> = {
    lift: 'var(--green)',
    cardio: 'var(--purple)',
    both: 'linear-gradient(90deg, var(--green) 50%, var(--purple) 50%)',
  }

  return (
    <div className="workouts-page">
      <WorkoutsSubNav />

      {showActiveWorkout ? (
        <ActiveWorkout
          prMap={prMap}
          profile={profile}
          initial={activeWorkoutInitial ?? undefined}
          onFinish={session => {
            void session
            setShowActiveWorkout(false)
            setActiveWorkoutInitial(null)
            loadDay(selectedDate)
            refreshCalendar()
          }}
          onClose={() => { setShowActiveWorkout(false); setActiveWorkoutInitial(null) }}
        />
      ) : (
        <>
          <header className="page-header wk-today-header" style={{ marginTop: '8px' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button className="page-title-datepicker" onClick={() => setShowDatePicker(true)}>
                  <h1 className="page-title">{isToday ? 'Today' : weekdayLabel}</h1>
                </button>
                <button type="button" className="pl-header-btn pl-header-btn--set" aria-label="Pick a date"
                  onClick={() => setShowDatePicker(true)}>
                  <CalendarDays size={18} />
                </button>
              </div>
              <p className="page-subtitle">{monthDayLabel}</p>
              {streak >= 2 && (
                <div className="wk-streak-chip" title="Consecutive days with a logged session">
                  <Flame size={13} /> {streak} Day Streak
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
              {isToday ? (
                <button className="start-workout-btn" onClick={() => setShowActiveWorkout(true)}>
                  <Play size={15} /> Start
                </button>
              ) : (
                // "Start" only ever makes sense for the day you're actually
                // training, right now — showing it on a past/future date
                // (alongside a separate, easy-to-miss little "Today" chip
                // up by the title) was the confusing part. This slot just
                // becomes the one obvious way back to today instead.
                <button className="start-workout-btn" onClick={() => setSelectedDate(todayStr())}>
                  <CalendarDays size={15} /> Today
                </button>
              )}
              <button className="log-workout-btn" onClick={() => setShowTemplatePicker(true)}>
                <LayoutTemplate size={15} /> Template
              </button>
            </div>
          </header>

          {showDatePicker && (
            <DatePickerCalendar
              value={selectedDate}
              markedDates={markedWorkoutDates}
              maxDate={planHorizon}
              onChange={setSelectedDate}
              onClose={() => setShowDatePicker(false)}
              dotBackground={date => {
                const t = workoutDateTypes.get(date)
                if (!t) return undefined
                // Planned days get a ring instead of a filled dot.
                if (isPlannedDate(date)) {
                  const c = t === 'cardio' ? 'var(--purple)' : 'var(--green)'
                  return `radial-gradient(circle closest-side, transparent 50%, ${c} 56%)`
                }
                return dotColorFor[t]
              }}
            />
          )}

          {loaded && markedWorkoutDates.size === 0 ? (
            <div className="workouts-first-empty">
              <div className="workouts-first-empty-icon">
                <Dumbbell size={44} />
              </div>
              <h2 className="workouts-first-empty-title">Start Logging Workouts</h2>
              <p className="workouts-first-empty-desc">
                Log your first session to start tracking strength, cardio, and personal records.
                Every workout is saved and your history builds automatically.
              </p>
              <button
                className="workouts-first-empty-cta"
                onClick={() => setShowTemplatePicker(true)}
              >
                Log Workout
              </button>
              <button
                className="workouts-first-empty-secondary"
                onClick={() => setShowCreateTemplateChooser(true)}
              >
                Create Workout Template
              </button>
            </div>
          ) : (
            <>
              {isToday && <SuggestionCard onLog={() => setShowTemplatePicker(true)} />}

              {copiedWorkout && (
                <div className="copy-banner">
                  <Clipboard size={13} />
                  <span>Workout copied: <strong>{copiedWorkout.title}</strong> — select a day and tap Paste</span>
                  <button onClick={() => setCopiedWorkout(null)}><X size={13} /></button>
                </div>
              )}

              <WeekCalendar
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
                copiedWorkout={copiedWorkout}
                onPasteDay={handlePasteDay}
                onMarkRest={handleMarkRest}
                refreshKey={calendarKey}
                onPrevDay={() => setSelectedDate(d => addLocalDays(d, -1))}
                onNextDay={() => setSelectedDate(d => addLocalDays(d, 1))}
                canGoNext={canGoForward}
              />

              {!isFutureDay && <DayActivityCard date={selectedDate} />}

              {/* Selected day */}
              <div className="day-section">
                {dayWorkouts.length > 0 ? (
                  dayWorkouts.map(w => (
                    <WorkoutCard key={w.id} w={w} prMap={prMap} exerciseNames={exerciseNames} body={body}
                      onDelete={() => handleDelete(w.id)}
                      onCopy={() => handleCopy(w)} />
                  ))
                ) : (
                  isToday ? (
                    <UpNextCard refreshKey={calendarKey} onUse={applyTemplate} onChoose={() => setShowTemplatePicker(true)} />
                  ) : (
                    <div className="workouts-empty-today workouts-empty-today--wrap">
                      <span>{isFutureDay ? 'Nothing planned yet.' : 'No workouts on this day.'}</span>
                      <div className="wet-actions">
                        <button onClick={() => setShowDayExercisePicker(true)}>Add Exercises</button>
                        <button onClick={() => setShowTemplatePicker(true)}>Use Template →</button>
                      </div>
                    </div>
                  )
                )}
              </div>
            </>
          )}

          {showDayExercisePicker && (
            <ExercisePicker
              onPick={name => void startDayWith([{ name, sets: [{ reps: 0, weightLbs: 0 }], equipment: 'barbell' } as WorkoutExerciseEntry])}
              onPickCardio={a => void startDayWithCardio(a)}
              onAiExercises={parsed => void startDayWith(parsed.map(p => ({
                name: p.name, sets: p.sets.map(st => ({ weightLbs: st.weightLbs, reps: st.reps })), equipment: 'barbell',
              }) as WorkoutExerciseEntry))}
              onClose={() => setShowDayExercisePicker(false)}
            />
          )}

          {showTemplatePicker && (
            <TemplatePickerSheet
              onPick={applyTemplate}
              onCreateNew={() => { setShowTemplatePicker(false); setShowCreateTemplateChooser(true) }}
              onClose={() => setShowTemplatePicker(false)}
              dayWorkout={dayWorkouts.find(w => w.type === 'lifting')}
              dayLabel={isToday ? "Today" : shortDateLabel}
            />
          )}

          {showCreateTemplateChooser && (
            <CreateTemplateModal
              onClose={() => setShowCreateTemplateChooser(false)}
              onOpenManual={() => { setShowCreateTemplateChooser(false); setShowCreateTemplate(true) }}
              onSaved={() => { setShowCreateTemplateChooser(false); setShowTemplatePicker(true) }}
            />
          )}

          <AnimatePresence>
            {showCreateTemplate && (
              <TemplateModal
                onClose={() => setShowCreateTemplate(false)}
                onSaved={() => { setShowCreateTemplate(false); setShowTemplatePicker(true) }}
                onUseOnce={data => {
                  setShowCreateTemplate(false)
                  setActiveWorkoutInitial({ title: data.name, exercises: data.exercises, cardio: data.cardio })
                  setShowActiveWorkout(true)
                }}
              />
            )}
          </AnimatePresence>
        </>
      )}
    </div>
  )
}
