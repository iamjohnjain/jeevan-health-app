import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import {
  X, Plus, Check, ChevronDown,
  Dumbbell, RotateCcw, Flame, Camera, Mic, Loader2, Play, Pause, Lightbulb, HeartPulse,
} from 'lucide-react'
import { CARDIO_ACTIVITIES, findCardio, isCardioName, type CardioActivity } from '../lib/cardio'
import CardioIcon from '../components/icons/CardioIcon'
import ExerciseIcon from '../components/icons/ExerciseIcon'
import { saveWorkout, getLastExercisePerformance, getLastSessionSets, EXERCISE_LIBRARY, WORKOUT_TYPES } from '../db/workoutStore'
import { coachNextSet } from '../lib/setCoach'
import SetRpeButton from '../components/SetRpeButton'
import { getAllExerciseNames, capitalizeExerciseName, rememberCustomExercise } from '../db/trainingStore'
import type { WorkoutSession, WorkoutExerciseEntry, ExerciseSet, CardioEntry, TemplateCardio } from '../db'
import CardioEntryRow from '../components/CardioEntryRow'
import { getBodyStats } from '../lib/workoutCalories'
import { newCardioEntry, withCalories, entryFromTemplate, type BodyStats } from '../lib/cardio'
import { useRestTimer } from '../hooks/useRestTimer'
import type { ProfileData } from '../db/profileStore'
import { parseWorkoutDescription, analyzeWorkoutPhoto } from '../lib/aiWorkoutParser'
import type { ParsedExercise } from '../lib/aiWorkoutParser'
import { compressImageToDataUrl } from '../lib/imageUtils'
import LiveCamera from '../components/LiveCamera'
import WorkoutCelebration from '../components/WorkoutCelebration'
import VoiceListeningOverlay from '../components/VoiceListeningOverlay'
import { useVoiceDictation } from '../hooks/useVoiceDictation'
import { localDateStr, formatFullDate } from '../data/config'
import './ActiveWorkout.css'

// ─── Types ────────────────────────────────────────────────────────────────────

interface ActiveSet extends ExerciseSet {
  done: boolean
}

interface ActiveExercise {
  name: string
  notes: string
  equipment?: string
  sets: ActiveSet[]
  lastPerf?: { weight: number; reps: number; date: string } | null
}

interface Props {
  prMap: Map<string, number>
  profile: ProfileData | null
  onFinish: (session: WorkoutSession) => void
  onClose: () => void
  /** Pre-fills the live session from a template or a one-off plan, so
      picking one gets the same rest-timer/elapsed-clock experience as
      "Start" instead of silently falling back to the untimed flat-edit
      view. Sets start un-done regardless of what's in the template — the
      user still has to actually perform and check off each one. */
  initial?: { title: string; exercises: WorkoutExerciseEntry[]; cardio?: TemplateCardio[] }
}

function toActiveExercises(entries: WorkoutExerciseEntry[]): ActiveExercise[] {
  return entries
    .filter(e => !e.isBreak)
    .map(e => ({
      name: e.name,
      notes: e.notes ?? '',
      equipment: e.equipment,
      sets: e.sets.map(s => ({ ...s, done: false })),
      lastPerf: null,
    }))
}

// ─── Timer hooks ──────────────────────────────────────────────────────────────

/** `paused` stops the tick without resetting the displayed value — used so
    the clock actually freezes on the Finish summary instead of continuing
    to count up behind it (the summary screen doesn't unmount the timer,
    it's rendered by the same still-mounted component). */
function useElapsedTimer(paused = false): number {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (paused) return
    const t = setInterval(() => setElapsed(s => s + 1), 1000)
    return () => clearInterval(t)
  }, [paused])
  return elapsed
}

function formatTime(s: number): string {
  const m = Math.floor(s / 60), ss = s % 60
  return `${m}:${String(ss).padStart(2, '0')}`
}

// ─── Exercise search ──────────────────────────────────────────────────────────

const FALLBACK_NAMES: string[] = EXERCISE_LIBRARY.map(e => e.name)

/** Case-insensitive dedupe that keeps the first spelling seen. */
function uniqueNames(names: string[]): string[] {
  const seen = new Set<string>()
  return names.filter(n => {
    const k = n.trim().toLowerCase().replace(/\s+/g, ' ')
    if (!k || seen.has(k)) return false
    seen.add(k)
    return true
  })
}

export function ExercisePicker({ onPick, onPickCardio, onAiExercises, onClose, mode = 'lifting' }: {
  onPick: (name: string) => void
  /** When given, a Strength / Cardio switch appears and cardio & sports
      picks come here instead of becoming weight × reps exercises. */
  onPickCardio?: (activity: CardioActivity) => void
  onAiExercises: (exercises: ParsedExercise[]) => void
  onClose: () => void
  /** Which side of the switch opens first. */
  mode?: 'lifting' | 'cardio'
}) {
  const [q, setQ] = useState('')
  const [tab, setTab] = useState<'lifting' | 'cardio'>(onPickCardio ? mode : 'lifting')
  const cardioTab = tab === 'cardio' && !!onPickCardio
  // Starts from the static fallback so the list isn't empty for the one
  // frame before the full (seeded + any custom-remembered) library loads.
  const [allNames, setAllNames] = useState<string[]>(FALLBACK_NAMES)
  useEffect(() => { getAllExerciseNames().then(setAllNames) }, [])
  // Lifts only: cardio names typed into an old cardio session were saved to
  // the lift library — they belong on the Cardio side now.
  const strengthNames = useMemo(() => uniqueNames(allNames).filter(n => !isCardioName(n)), [allNames])
  const ql = q.trim().toLowerCase()
  const filtered = strengthNames.filter(n => n.toLowerCase().includes(ql)).slice(0, 80)
  const cardioHits = CARDIO_ACTIVITIES.filter(a => !ql || a.name.toLowerCase().includes(ql) || a.aliases?.some(al => al.includes(ql)))
  const exact = cardioTab
    ? cardioHits.some(a => a.name.toLowerCase() === ql)
    : strengthNames.some(n => n.toLowerCase() === ql)
  // No auto-focus on open — the keyboard should only appear once the user
  // actually taps the search field, not the instant this sheet opens.
  const ref = useRef<HTMLInputElement>(null)

  const [showCamera, setShowCamera] = useState(false)
  const [dictating, setDictating] = useState(false)
  const [transcript, setTranscript] = useState('')
  const [busy, setBusy] = useState(false)
  const [aiNote, setAiNote] = useState('')
  const { listening, phase: micPhase, stream: micStream, toggle: toggleListening, supported: speechSupported } = useVoiceDictation(
    t => setTranscript(d => (d ? `${d} ${t}` : t))
  )

  async function handlePhoto(blob: Blob) {
    setShowCamera(false)
    setBusy(true)
    setAiNote('')
    try {
      const dataUrl = await compressImageToDataUrl(blob)
      const result = await analyzeWorkoutPhoto(dataUrl)
      if (result.exercises.length > 0) {
        onAiExercises(result.exercises)
        onClose()
      } else {
        setAiNote(result.note || "Couldn't identify an exercise from that photo — try again or search below.")
      }
    } catch {
      setAiNote("Couldn't read that photo — try again or search below.")
    }
    setBusy(false)
  }

  async function handleParseTranscript() {
    if (!transcript.trim() || busy) return
    setBusy(true)
    setAiNote('')
    const result = await parseWorkoutDescription(transcript)
    if (result.exercises.length > 0) {
      onAiExercises(result.exercises)
      onClose()
    } else {
      setAiNote(result.note || "Couldn't make that out — try again or search below.")
    }
    setBusy(false)
  }

  return createPortal(
    <div className="aw-picker-overlay" onClick={onClose}>
      <div className="aw-picker" onClick={e => e.stopPropagation()}>
        {onPickCardio && (
          <div className="aw-picker-tabs" role="tablist" aria-label="Exercise type">
            <button type="button" role="tab" aria-selected={!cardioTab}
              className={`aw-picker-tab ${!cardioTab ? 'aw-picker-tab--on' : ''}`} onClick={() => setTab('lifting')}>
              <Dumbbell size={15} aria-hidden="true" /> Strength
            </button>
            <button type="button" role="tab" aria-selected={cardioTab}
              className={`aw-picker-tab ${cardioTab ? 'aw-picker-tab--on' : ''}`} onClick={() => setTab('cardio')}>
              <HeartPulse size={15} aria-hidden="true" /> Cardio &amp; Sports
            </button>
          </div>
        )}
        <div className="aw-picker-search">
          <input
            ref={ref}
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder={cardioTab ? 'Search cardio & sports…' : 'Search exercises…'}
            className="aw-picker-input"
          />
          {!cardioTab && (
          <button
            className="aw-picker-ai-btn"
            onClick={() => setShowCamera(true)}
            aria-label="Add exercise from photo"
            disabled={busy}
          >
            <Camera size={15} />
          </button>
          )}
          {speechSupported && !cardioTab && (
            <button
              className={`aw-picker-ai-btn ${listening ? 'aw-picker-ai-btn--active' : ''}`}
              onClick={() => { setDictating(true); toggleListening() }}
              aria-label={listening ? 'Stop dictating' : 'Add exercise by voice'}
              disabled={busy}
            >
              <Mic size={15} />
            </button>
          )}
          <button className="aw-picker-close" onClick={onClose}><X size={16} /></button>
        </div>

        {(dictating || transcript) && (
          <div className="aw-picker-dictate">
            <input
              value={transcript}
              onChange={e => setTranscript(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') handleParseTranscript() }}
              placeholder="e.g. &ldquo;3 sets of bench press at 135 for 8&rdquo;"
              disabled={busy}
              autoFocus
            />
            <button
              className="aw-picker-dictate-send"
              onClick={handleParseTranscript}
              disabled={!transcript.trim() || busy}
              aria-label="Parse"
            >
              {busy ? <Loader2 size={14} className="aw-spin" /> : <Check size={14} />}
            </button>
          </div>
        )}

        {aiNote && <p className="aw-picker-ai-note">{aiNote}</p>}

        <div className="aw-picker-list">
          {cardioTab ? cardioHits.map(a => (
            <button key={a.id} className="aw-picker-item" onClick={() => { onPickCardio!(a); onClose() }}>
              <span className="aw-picker-icon"><CardioIcon type={a.id} size={18} /></span>
              {a.name}
            </button>
          )) : filtered.map(name => (
            <button key={name} className="aw-picker-item" onClick={() => { onPick(name); onClose() }}>
              <span className="aw-picker-icon"><ExerciseIcon name={name} size={18} /></span>
              {name}
            </button>
          ))}
          {q.trim() && !exact && (
            <button className="aw-picker-item aw-picker-item--custom" onClick={() => {
              if (cardioTab) onPickCardio!(findCardio(capitalizeExerciseName(q)))
              else onPick(capitalizeExerciseName(q))
              onClose()
            }}>
              <Plus size={12} /> Add "{q.trim()}"
            </button>
          )}
        </div>
      </div>

      {showCamera && (
        <LiveCamera onCapture={handlePhoto} onClose={() => setShowCamera(false)} />
      )}
      {listening && <VoiceListeningOverlay stream={micStream} phase={micPhase} onStop={toggleListening} />}
    </div>,
    document.body
  )
}

// ─── Set row ──────────────────────────────────────────────────────────────────

function SetRow({
  setNum, set, onChange, onDone, prLbs,
}: {
  setNum: number
  set: ActiveSet
  onChange: (patch: Partial<ActiveSet>) => void
  onDone: () => void
  prLbs?: number
}) {
  const isNewPR = !set.isWarmup && prLbs != null && set.weightLbs > 0 && set.reps > 0
    && set.weightLbs * (1 + set.reps / 30) > prLbs

  return (
    <div className={`aw-set-row ${set.done ? 'aw-set-row--done' : ''} ${isNewPR && set.done ? 'aw-set-row--pr' : ''} ${set.isWarmup ? 'aw-set-row--warmup' : ''}`}>
      <span className="aw-set-num">{setNum}</span>
      <button
        className={`aw-warmup-btn ${set.isWarmup ? 'aw-warmup-btn--on' : ''}`}
        onClick={() => onChange({ isWarmup: !set.isWarmup })}
        aria-label={set.isWarmup ? 'Unmark warm-up' : 'Mark as warm-up'}
        title="Warm-up set"
      >
        <Flame size={12} />
      </button>
      <input
        className="aw-set-field"
        type="number"
        inputMode="decimal"
        min={0}
        step={2.5}
        value={set.weightLbs || ''}
        placeholder="lbs"
        onChange={e => onChange({ weightLbs: +e.target.value || 0 })}
      />
      <span className="aw-set-x">×</span>
      <input
        className="aw-set-field"
        type="number"
        inputMode="numeric"
        min={0}
        value={set.reps || ''}
        placeholder="reps"
        onChange={e => onChange({ reps: +e.target.value || 0 })}
      />
      <span className="aw-set-extras">
        {isNewPR && set.done && <span className="aw-pr-badge">PR</span>}
        {!set.isWarmup && (
          <SetRpeButton rpe={set.rpe} note={set.note} setLabel={`set ${setNum}`}
            onChange={p => onChange({ rpe: p.rpe, note: p.note })} />
        )}
      </span>
      <button
        className={`aw-set-done-btn ${set.done ? 'aw-set-done-btn--checked' : ''}`}
        onClick={onDone}
        aria-label={set.done ? 'Undo set' : 'Mark set complete'}
      >
        <Check size={14} />
      </button>
    </div>
  )
}

// ─── Exercise block ───────────────────────────────────────────────────────────

function ExerciseBlock({
  ex, index, prMap, onUpdate, onRemove, onSetDone,
}: {
  ex: ActiveExercise
  index: number
  prMap: Map<string, number>
  onUpdate: (patch: Partial<ActiveExercise>) => void
  onRemove: () => void
  onSetDone: (setIndex: number) => void
}) {
  const prLbs = prMap.get(ex.name)
  const last  = ex.lastPerf
  const [lastSets, setLastSets] = useState<ExerciseSet[]>([])
  useEffect(() => {
    getLastSessionSets(ex.name).then(r => setLastSets(r?.sets ?? []))
  }, [ex.name])
  // Live coaching: only sets actually completed count, so the hint moves
  // forward set by set — and rating a set (RPE / note) re-plans the next one.
  const hint = useMemo(
    () => coachNextSet(lastSets, ex.sets.filter(s => s.done), ex.equipment ?? ex.sets[0]?.equipment),
    [lastSets, ex.sets, ex.equipment],
  )
  const nextOpen = ex.sets.findIndex(s => !s.done)

  function applyHint() {
    if (!hint) return
    if (nextOpen >= 0) {
      onUpdate({ sets: ex.sets.map((s, i) => i === nextOpen ? { ...s, weightLbs: hint.weightLbs, reps: hint.reps } : s) })
    } else {
      onUpdate({ sets: [...ex.sets, { weightLbs: hint.weightLbs, reps: hint.reps, done: false }] })
    }
  }

  function addSet() {
    const lastSet  = ex.sets[ex.sets.length - 1]
    const newSet: ActiveSet = {
      weightLbs: lastSet?.weightLbs ?? 0,
      reps:      lastSet?.reps ?? 0,
      done: false,
    }
    onUpdate({ sets: [...ex.sets, newSet] })
  }

  function updateSet(i: number, patch: Partial<ActiveSet>) {
    const sets = ex.sets.map((s, si) => {
      if (si !== i) return s
      const merged = { ...s, ...patch }
      // Entering a real weight and rep count is a strong enough signal the
      // set was actually performed — completion shouldn't depend on a
      // separate tap the user might not realize is required, since an
      // unmarked set silently drops out of both the Finish summary stats
      // and the saved workout (handleConfirmFinish only keeps done sets).
      if (!merged.done && merged.reps > 0 && merged.weightLbs > 0) merged.done = true
      return merged
    })
    onUpdate({ sets })
  }

  return (
    <div className="aw-exercise">
      <div className="aw-exercise-header">
        <span className="aw-exercise-num">{index + 1}</span>
        <div className="aw-exercise-name-col">
          <span className="aw-exercise-name">{ex.name}</span>
          {last && (
            <span className="aw-exercise-last">
              Last: {last.weight} lbs × {last.reps} — {formatFullDate(last.date)}
            </span>
          )}
        </div>
        <button className="aw-exercise-remove" onClick={onRemove} aria-label="Remove exercise">
          <X size={14} />
        </button>
      </div>

      {hint && (
        <div className={`aw-coach aw-coach--${hint.tone}`} aria-live="polite">
          <Lightbulb size={13} className="aw-coach-icon" />
          <span className="aw-coach-text">{hint.message}</span>
          <button type="button" className="aw-coach-use" onClick={applyHint}>
            {nextOpen >= 0 ? `Set ${nextOpen + 1}: ` : 'Add '}{hint.weightLbs} × {hint.reps}
          </button>
        </div>
      )}

      <div className="aw-sets-header">
        <span>Set</span><span /><span>Weight</span><span /><span>Reps</span><span /><span />
      </div>

      {ex.sets.map((set, i) => (
        <SetRow
          key={i}
          setNum={i + 1}
          set={set}
          prLbs={prLbs}
          onChange={patch => updateSet(i, patch)}
          onDone={() => onSetDone(i)}
        />
      ))}

      <button className="aw-add-set-btn" onClick={addSet}>
        <Plus size={12} /> Add Set
      </button>
    </div>
  )
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function ActiveWorkout({ prMap, profile, onFinish, onClose, initial }: Props) {
  const DEFAULT_KG = profile?.startWeightKg ?? 80

  const [workoutType,  setWorkoutType]  = useState<'lifting' | 'cardio'>('lifting')
  const [title,        setTitle]        = useState(initial?.title ?? '')
  const [exercises,    setExercises]    = useState<ActiveExercise[]>(() => initial ? toActiveExercises(initial.exercises) : [])
  const [showPicker,   setShowPicker]   = useState(false)
  const [celebrationSession, setCelebrationSession] = useState<WorkoutSession | null>(null)
  const [timerPaused, setTimerPaused] = useState(false)
  const elapsed = useElapsedTimer(timerPaused)
  const [showTypeMenu, setShowTypeMenu] = useState(false)
  const [saving,       setSaving]       = useState(false)
  // Cardio & sports in this session — time, distance, calories, HR.
  const [body, setBody] = useState<BodyStats | null>(null)
  const [cardio, setCardio] = useState<CardioEntry[]>(() => (initial?.cardio ?? []).map(c => entryFromTemplate(c, null)))
  useEffect(() => {
    getBodyStats().then(b => { setBody(b); setCardio(prev => prev.map(e => withCalories(e, b))) }).catch(() => {})
  }, [])
  const hasAnything = exercises.length > 0 || cardio.length > 0

  const { restSecs, start: startRest, stop: stopRest } = useRestTimer(
    () => { /* timer done — could vibrate or beep */ }
  )

  // A template's own sets often carry weight 0 (never filled in, or just
  // stale) — unlike manually adding an exercise (which already calls
  // getLastExercisePerformance to suggest a weight), applying a template
  // left every set's weight blank with no suggestion at all. This backfills
  // the same lookup per exercise, once, right after the session is seeded
  // from the template — only replacing weights that are actually 0, so a
  // template that *does* specify a real weight keeps it.
  useEffect(() => {
    if (!initial) return
    let cancelled = false
    Promise.all(initial.exercises.filter(e => !e.isBreak).map(e => getLastExercisePerformance(e.name)))
      .then(perfs => {
        if (cancelled) return
        setExercises(prev => prev.map((ex, i) => {
          const perf = perfs[i]
          if (!perf) return ex
          return {
            ...ex,
            sets: ex.sets.map(s => s.weightLbs > 0 ? s : { ...s, weightLbs: perf.weight }),
            lastPerf: { weight: perf.weight, reps: perf.reps, date: perf.date.slice(0, 10) },
          }
        }))
      })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function handleSetDone(exIdx: number, setIdx: number) {
    const ex  = exercises[exIdx]
    const set = ex.sets[setIdx]
    const wasDone = set.done

    setExercises(prev => prev.map((e, ei) =>
      ei !== exIdx ? e : {
        ...e,
        sets: e.sets.map((s, si) =>
          si !== setIdx ? s : { ...s, done: !s.done }
        ),
      }
    ))

    if (!wasDone) {
      startRest(90)
    } else {
      stopRest()
    }
  }

  const addExercise = useCallback(async (name: string) => {
    const lastPerf = await getLastExercisePerformance(name)
    const suggest  = lastPerf ? lastPerf.weight : Math.round(DEFAULT_KG * 2.205 * 0.6 / 5) * 5
    setExercises(prev => [...prev, {
      name,
      notes: '',
      sets: [{ weightLbs: suggest, reps: 5, done: false }],
      lastPerf: lastPerf ? { weight: lastPerf.weight, reps: lastPerf.reps, date: lastPerf.date.slice(0, 10) } : null,
    }])
  }, [DEFAULT_KG])

  /** Adds one or more exercises with AI-proposed sets already filled in —
      skips the `getLastExercisePerformance` auto-suggest `addExercise` does,
      since the caller (photo/voice parse) already proposed real sets. The
      user still reviews/edits every value with the normal set-row controls
      before marking anything done. */
  const addExercisesWithSets = useCallback((parsed: ParsedExercise[]) => {
    setExercises(prev => [
      ...prev,
      ...parsed.map(p => ({
        name: p.name,
        notes: '',
        sets: p.sets.map(s => ({ weightLbs: s.weightLbs, reps: s.reps, done: false })),
      })),
    ])
  }, [])

  function updateExercise(idx: number, patch: Partial<ActiveExercise>) {
    setExercises(prev => prev.map((e, i) => i === idx ? { ...e, ...patch } : e))
  }

  function removeExercise(idx: number) {
    setExercises(prev => prev.filter((_, i) => i !== idx))
  }

  async function handleConfirmFinish() {
    setSaving(true)
    const todayStr = localDateStr()

    // Build WorkoutExerciseEntry[] — only include done sets
    const saved: WorkoutExerciseEntry[] = exercises
      .filter(e => e.sets.some(s => s.done))
      .map(e => ({
        name: e.name,
        notes: e.notes || undefined,
        equipment: e.equipment,
        sets: e.sets.filter(s => s.done).map(s => {
          const e1rm = !s.isWarmup && s.reps > 0 ? +(s.weightLbs * (1 + s.reps / 30)).toFixed(1) : undefined
          const currentPR = prMap.get(e.name) ?? 0
          return {
            weightLbs: s.weightLbs,
            reps: s.reps,
            e1rm,
            isPR: e1rm != null && e1rm > currentPR,
            isWarmup: s.isWarmup,
            rpe: s.isWarmup ? undefined : s.rpe,
            note: s.note || undefined,
          }
        }),
      }))

    // A lone cardio activity with no time typed in lasted as long as the
    // session clock; entries left completely blank aren't saved.
    const elapsedMin = Math.round(elapsed / 60)
    let finalCardio = cardio
    if (saved.length === 0 && cardio.length === 1 && !cardio[0].durationMin && elapsedMin > 0) {
      finalCardio = [withCalories({ ...cardio[0], durationMin: elapsedMin }, body)]
    }
    finalCardio = finalCardio.filter(c => c.durationMin > 0 || (c.distanceKm ?? 0) > 0 || (c.calories ?? 0) > 0)

    const session: Omit<WorkoutSession, 'id' | 'createdAt' | 'updatedAt'> = {
      date: todayStr,
      type: saved.length || !finalCardio.length ? 'lifting' : 'cardio',
      ...(saved.length === 0 && finalCardio[0] ? { cardioSubtype: finalCardio[0].type } : {}),
      title: title.trim() || (saved.length ? 'Lifting Session' : finalCardio.length === 1 ? (finalCardio[0].name ?? 'Cardio Session') : 'Cardio Session'),
      // Logged after the fact, the clock can be shorter than the cardio itself.
      durationMin: Math.max(elapsedMin, Math.round(finalCardio.reduce((n, c) => n + (c.durationMin || 0), 0))),
      exercises: saved,
      cardioEntries: finalCardio,
    }

    const result = await saveWorkout(session as WorkoutSession)
    // Fire-and-forget — remembers any exercise name typed here that isn't
    // already in the library, so it's available in autocomplete next time
    // instead of needing to be typed out in full again.
    void Promise.all(saved.map(e => rememberCustomExercise(e.name)))
    setSaving(false)
    setCelebrationSession(result)
  }

  if (celebrationSession) {
    return (
      <WorkoutCelebration
        session={celebrationSession}
        onDone={() => onFinish(celebrationSession)}
      />
    )
  }

  return createPortal(
    <div className="aw-overlay">
      <div className="aw-modal">

        {/* ── Header ── */}
        <div className="aw-header">
          <div className="aw-header-left">
            <button className="aw-type-btn" onClick={() => setShowTypeMenu(t => !t)}>
              {workoutType === 'lifting' ? <Dumbbell size={15} /> : <Flame size={15} />}
              {workoutType === 'lifting' ? 'Lifting' : 'Cardio'}
              <ChevronDown size={12} />
            </button>
            {showTypeMenu && (
              <div className="aw-type-menu">
                {WORKOUT_TYPES.map(t => (
                  <button key={t.id} className="aw-type-menu-item"
                    onClick={() => { setWorkoutType(t.id as 'lifting' | 'cardio'); setShowTypeMenu(false) }}>
                    {t.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            className={`aw-timer ${timerPaused ? 'aw-timer--paused' : ''}`}
            onClick={() => setTimerPaused(p => !p)}
            aria-label={timerPaused ? 'Resume timer' : 'Pause timer'}
            title={timerPaused ? 'Resume timer' : 'Pause timer'}
          >
            {timerPaused ? <Play size={13} /> : <Pause size={13} />}
            {formatTime(elapsed)}
          </button>

          <button
            className="aw-close-btn"
            onClick={() => {
              if (hasAnything && !window.confirm('Discard this workout? Everything logged will be lost.')) return
              onClose()
            }}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* ── Title ── */}
        <input
          className="aw-title-input"
          value={title}
          onChange={e => setTitle(e.target.value)}
          placeholder={exercises.length === 0 && cardio.length === 1 ? (cardio[0].name ?? 'Cardio Session') : workoutType === 'lifting' ? 'Lifting Session' : 'Cardio Session'}
        />

        {/* ── Rest timer banner ── */}
        {restSecs != null && (
          <div className="aw-rest-banner">
            <RotateCcw size={13} />
            <span>Rest: {formatTime(restSecs)}</span>
            <button className="aw-rest-skip" onClick={stopRest}>Skip</button>
          </div>
        )}

        {/* ── Exercise list ── */}
        <div className="aw-exercises">
          {!hasAnything ? (
            <div className="aw-empty">
              <p>{workoutType === 'cardio'
                ? 'Tap "Add Exercise" and pick a cardio activity or sport — log time, distance and calories as you go.'
                : 'Tap "Add Exercise" to start tracking sets in real time. Cardio and sports are on the Cardio side.'}</p>
            </div>
          ) : (
            exercises.map((ex, i) => (
              <ExerciseBlock
                key={`${ex.name}-${i}`}
                ex={ex}
                index={i}
                prMap={prMap}
                onUpdate={patch => updateExercise(i, patch)}
                onRemove={() => removeExercise(i)}
                onSetDone={si => handleSetDone(i, si)}
              />
            ))
          )}
          {cardio.map((c, i) => (
            <CardioEntryRow key={`cardio-${i}`} entry={c} body={body}
              onChange={upd => setCardio(prev => prev.map((x, j) => (j === i ? upd : x)))}
              onRemove={() => setCardio(prev => prev.filter((_, j) => j !== i))} />
          ))}
        </div>

        {/* ── Footer actions ── */}
        <div className="aw-footer">
          <button className="aw-add-ex-btn" onClick={() => setShowPicker(true)}>
            <Plus size={15} /> Add Exercise
          </button>
          <button
            className="aw-finish-btn"
            onClick={() => void handleConfirmFinish()}
            disabled={!hasAnything || saving}
          >
            {saving ? 'Saving…' : 'Finish'}
          </button>
        </div>

      </div>

      {showPicker && (
        <ExercisePicker
          mode={workoutType}
          onPick={name => { if (cardio.length === 0) setWorkoutType('lifting'); void addExercise(name) }}
          onPickCardio={a => {
            // The header follows what's actually in the session.
            if (exercises.length === 0) setWorkoutType('cardio')
            setCardio(prev => [...prev, withCalories(newCardioEntry(a), body)])
          }}
          onAiExercises={addExercisesWithSets}
          onClose={() => setShowPicker(false)}
        />
      )}
    </div>,
    document.body
  )
}
