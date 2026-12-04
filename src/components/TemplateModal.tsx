import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Plus, X, HeartPulse } from 'lucide-react'
import { saveTemplate, updateTemplate, getTemplates } from '../db/templateStore'
import type { WorkoutTemplate } from '../db/templateStore'
import type { WorkoutExerciseEntry, TemplateCardio } from '../db'
import { ExercisePicker } from '../pages/ActiveWorkout'
import CardioIcon from './icons/CardioIcon'
import { findCardio, displayActivityName } from '../lib/cardio'
import { useUnits } from '../hooks/useUnits'
import { EXERCISE_LIBRARY } from '../db/workoutStore'
import { getAllExerciseNames, capitalizeExerciseName, rememberCustomExercise } from '../db/trainingStore'
import { useScrollLock } from '../hooks/useScrollLock'
import { useSwipeToClose } from '../hooks/useSwipeToClose'
import AnimatedOverlay from './motion/AnimatedOverlay'
import AnimatedSheet from './motion/AnimatedSheet'
import '../pages/WorkoutsPage.css'
import '../pages/ComparePage.css'

const ALL_EXERCISE_NAMES = EXERCISE_LIBRARY.map(e => e.name)

interface TemplateModalProps {
  existing?: WorkoutTemplate
  onClose: () => void
  onSaved: () => void
  /** When provided (and `existing` is unset), a second "Use Once" button
      appears alongside "Save as Template" — applies the built exercises
      directly without persisting them to the template library. */
  onUseOnce?: (data: {
    name: string
    notes?: string
    estimatedDurationMin: number
    exercises: WorkoutExerciseEntry[]
    cardio?: TemplateCardio[]
  }) => void
}

export default function TemplateModal({ existing, onClose, onSaved, onUseOnce }: TemplateModalProps) {
  const [name,      setName]      = useState(existing?.name ?? '')
  const [notes,     setNotes]     = useState(existing?.notes ?? '')
  const [group,     setGroup]     = useState(existing?.group ?? '')
  const [groupOrder, setGroupOrder] = useState<number | ''>(existing?.groupOrder ?? '')
  const [knownGroups, setKnownGroups] = useState<{ name: string; count: number }[]>([])
  useEffect(() => {
    getTemplates().then(all => {
      const m = new Map<string, number>()
      for (const t of all) if (t.group && t.id !== existing?.id) m.set(t.group, (m.get(t.group) ?? 0) + 1)
      setKnownGroups([...m].map(([name, count]) => ({ name, count })))
    })
  }, [existing?.id])
  const groupFields = () => {
    const g = group.trim()
    if (!g) return { group: undefined, groupOrder: undefined }
    const auto = (knownGroups.find(k => k.name.toLowerCase() === g.toLowerCase())?.count ?? 0) + 1
    return { group: g, groupOrder: groupOrder === '' ? auto : groupOrder }
  }
  const [exercises, setExercises] = useState<Array<{ name: string; sets: number; reps: string; equipment?: string }>>(
    existing?.exercises.map(ex => ({
      name: ex.name,
      sets: ex.sets.length,
      reps: ex.sets[0] ? String(ex.sets[0].reps) : '8',
      equipment: (ex as typeof ex & { equipment?: string }).equipment,
    })) ?? [{ name: '', sets: 3, reps: '8' }]
  )
  const [duration, setDuration] = useState(existing?.estimatedDurationMin ?? 60)
  // Cardio rows: activity + target minutes and (where it makes sense) distance.
  const { distance: distUnit } = useUnits()
  const mi = distUnit !== 'km'
  const KM_PER_MI = 1.609344
  const [cardio, setCardio] = useState<Array<{ type: string; name: string; durationMin: number | ''; distance: number | '' }>>(
    (existing?.cardio ?? []).map(c => ({
      type: c.type, name: c.name, durationMin: c.durationMin ?? '',
      distance: c.distanceKm != null ? +(mi ? c.distanceKm / KM_PER_MI : c.distanceKm).toFixed(2) : '',
    }))
  )
  const [showCardioPicker, setShowCardioPicker] = useState(false)
  function buildCardio(): TemplateCardio[] {
    return cardio.map(c => ({
      type: c.type, name: c.name,
      durationMin: c.durationMin === '' ? undefined : +c.durationMin,
      distanceKm: c.distance === '' ? undefined : +(mi ? +c.distance * KM_PER_MI : +c.distance).toFixed(3),
    }))
  }
  const [saving, setSaving] = useState(false)

  useScrollLock()
  const swipe = useSwipeToClose(onClose)

  const [exerciseNames, setExerciseNames] = useState<string[]>(ALL_EXERCISE_NAMES)
  useEffect(() => { getAllExerciseNames().then(setExerciseNames) }, [])

  function addExercise() {
    setExercises(p => [...p, { name: '', sets: 3, reps: '8' }])
  }

  function removeExercise(i: number) {
    setExercises(p => p.filter((_, j) => j !== i))
  }

  function updateExercise(i: number, updates: Partial<typeof exercises[number]>) {
    setExercises(p => { const n = [...p]; n[i] = { ...n[i], ...updates }; return n })
  }

  function buildCleanedExercises() {
    return exercises
      .filter(ex => ex.name.trim())
      .map(ex => ({
        name: capitalizeExerciseName(ex.name),
        equipment: ex.equipment,
        sets: Array.from({ length: ex.sets }, () => ({
          reps: parseInt(ex.reps) || 8,
          weightLbs: 0,
        })),
      }))
  }

  async function handleSave() {
    if (!name.trim()) return
    setSaving(true)
    try {
      const cleanedExercises = buildCleanedExercises()

      if (existing) {
        await updateTemplate(existing.id, {
          name: name.trim(),
          notes: notes || undefined,
          exercises: cleanedExercises,
          cardio: buildCardio(),
          estimatedDurationMin: duration,
          ...groupFields(),
        })
      } else {
        await saveTemplate({
          name: name.trim(),
          notes: notes || undefined,
          exercises: cleanedExercises,
          cardio: buildCardio(),
          estimatedDurationMin: duration,
          targetMuscles: [],
          ...groupFields(),
        })
      }
      void Promise.all(cleanedExercises.map(ex => rememberCustomExercise(ex.name)))
      onSaved()
      onClose()
    } finally {
      setSaving(false)
    }
  }

  function handleUseOnce() {
    const cleanedExercises = buildCleanedExercises()
    if ((!cleanedExercises.length && !cardio.length) || !onUseOnce) return
    onUseOnce({
      name: name.trim() || 'Workout',
      notes: notes || undefined,
      estimatedDurationMin: duration,
      exercises: cleanedExercises,
      cardio: buildCardio(),
    })
    void Promise.all(cleanedExercises.map(ex => rememberCustomExercise(ex.name)))
    onClose()
  }

  const showDualActions = !!onUseOnce && !existing
  const hasNamedExercise = exercises.some(ex => ex.name.trim()) || cardio.length > 0

  return createPortal(
    <AnimatedOverlay className="tmpl-modal-overlay" onClick={onClose}>
      <AnimatedSheet className="tmpl-modal" onClick={e => e.stopPropagation()} style={swipe.style}>
        <div className="tmpl-modal-header" {...swipe.handlers}>
          <div className="modal-grabber" />
          <h2>{existing ? 'Edit Template' : 'New Template'}</h2>
          <button className="log-modal-close" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="tmpl-modal-body">
          <div>
            <label className="log-label">Template Name</label>
            <input className="tmpl-name-input" placeholder="e.g. Push Day A, Upper Body…"
              value={name} onChange={e => setName(e.target.value)} />
          </div>

          <div className="log-field">
            <label className="log-label">Estimated Duration (min)</label>
            <input type="number" inputMode="numeric" className="log-num-input" min={10} max={240} step={5}
              value={duration} onChange={e => setDuration(+e.target.value)} />
          </div>

          <div>
            <div className="log-exercises-header" style={{ marginBottom: 8 }}>
              <span className="log-section-title">Exercises</span>
              <button className="add-exercise-btn" onClick={addExercise}>+ Add</button>
            </div>
            <div className="tmpl-exercises-list">
              {exercises.map((ex, i) => (
                <div key={i} className="tmpl-exercise-edit">
                  <input
                    className="tmpl-ex-name-input"
                    list="tmpl-exercise-datalist"
                    placeholder="Exercise name"
                    value={ex.name}
                    onChange={e => updateExercise(i, { name: e.target.value })}
                    onBlur={e => { if (e.target.value.trim()) updateExercise(i, { name: capitalizeExerciseName(e.target.value) }) }} />
                  <datalist id="tmpl-exercise-datalist">
                    {exerciseNames.map(n => <option key={n} value={n} />)}
                  </datalist>
                  <div className="tmpl-ex-sets-row">
                    <input className="tmpl-ex-num-input" type="number" inputMode="numeric"
                      title="Sets" min={1} max={20} value={ex.sets}
                      onChange={e => updateExercise(i, { sets: +e.target.value })} />
                    <span className="tmpl-ex-sets-label">sets ×</span>
                    <input className="tmpl-ex-num-input" type="text"
                      title="Reps" placeholder="reps" value={ex.reps}
                      onChange={e => updateExercise(i, { reps: e.target.value })} />
                  </div>
                  <button className="tmpl-ex-remove" onClick={() => removeExercise(i)} aria-label="Remove exercise"><X size={13} /></button>
                </div>
              ))}
            </div>
            {exercises.length === 0 && (
              <button className="tmpl-add-ex-btn" onClick={addExercise}>
                <Plus size={14} /> Add first exercise
              </button>
            )}
          </div>

          <div>
            <div className="log-exercises-header" style={{ marginBottom: 8 }}>
              <span className="log-section-title">Cardio &amp; Sports</span>
              <button className="add-exercise-btn" onClick={() => setShowCardioPicker(true)}>+ Add</button>
            </div>
            {cardio.length === 0 ? (
              <button className="tmpl-add-ex-btn" onClick={() => setShowCardioPicker(true)}>
                <HeartPulse size={14} /> Add cardio, like 15 min StairMaster
              </button>
            ) : (
              <div className="tmpl-exercises-list">
                {cardio.map((c, i) => {
                  const act = findCardio(c.type)
                  const set = (patch: Partial<typeof c>) => setCardio(p => p.map((x, j) => (j === i ? { ...x, ...patch } : x)))
                  return (
                    <div key={i} className="tmpl-cardio-edit">
                      <span className="tmpl-cardio-icon"><CardioIcon type={c.type} size={16} /></span>
                      <span className="tmpl-cardio-name">{displayActivityName(c.name)}</span>
                      <label className="tmpl-cardio-num">
                        <input type="number" inputMode="decimal" min={0} value={c.durationMin} aria-label={`${c.name} minutes`}
                          onChange={e => set({ durationMin: e.target.value === '' ? '' : Math.max(0, +e.target.value) })} />
                        <span>min</span>
                      </label>
                      {act.distance && (
                        <label className="tmpl-cardio-num">
                          <input type="number" inputMode="decimal" min={0} step={0.1} value={c.distance} aria-label={`${c.name} distance`}
                            onChange={e => set({ distance: e.target.value === '' ? '' : Math.max(0, +e.target.value) })} />
                          <span>{mi ? 'mi' : 'km'}</span>
                        </label>
                      )}
                      <button className="tmpl-ex-remove" onClick={() => setCardio(p => p.filter((_, j) => j !== i))} aria-label={`Remove ${c.name}`}><X size={13} /></button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div>
            <label className="log-label">Group <span className="tmpl-label-hint">— optional, for a rotation like Push / Pull / Legs</span></label>
            <div className="tmpl-group-row">
              <input className="log-tmpl-name-input tmpl-group-input" list="tmpl-groups" placeholder="e.g. Push Pull Legs"
                value={group} onChange={e => setGroup(e.target.value)} />
              <datalist id="tmpl-groups">{knownGroups.map(g => <option key={g.name} value={g.name} />)}</datalist>
              <input className="log-tmpl-name-input tmpl-order-input" type="number" inputMode="numeric" min={1} aria-label="Order in group"
                placeholder="#" disabled={!group.trim()}
                value={groupOrder} onChange={e => setGroupOrder(e.target.value === '' ? '' : Math.max(1, Number(e.target.value)))} />
            </div>
            {knownGroups.length > 0 && (
              <div className="tmpl-group-chips">
                {knownGroups.map(g => (
                  <button key={g.name} type="button" className={`cmp-preset ${group.trim().toLowerCase() === g.name.toLowerCase() ? 'cmp-preset--active' : ''}`}
                    onClick={() => setGroup(g.name)}>{g.name}</button>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="log-label">Notes</label>
            <textarea className="tmpl-notes-input" rows={2} placeholder="Optional notes…"
              value={notes} onChange={e => setNotes(e.target.value)} />
          </div>
        </div>

        <div className={`tmpl-modal-footer ${showDualActions ? 'tmpl-modal-footer--dual' : ''}`}>
          {showDualActions ? (
            <>
              <button className="tmpl-modal-save tmpl-modal-save--secondary" onClick={handleUseOnce} disabled={!hasNamedExercise}>
                Use Once
              </button>
              <button className="tmpl-modal-save" onClick={handleSave} disabled={saving || !name.trim()}>
                {saving ? 'Saving…' : 'Save as Template'}
              </button>
            </>
          ) : (
            <button className="tmpl-modal-save" onClick={handleSave} disabled={saving || !name.trim()}>
              {saving ? 'Saving…' : (existing ? 'Save Changes' : 'Create Workout Template')}
            </button>
          )}
        </div>
      </AnimatedSheet>
      {showCardioPicker && (
        <ExercisePicker
          mode="cardio"
          onPick={n => setExercises(p => [...p.filter(ex => ex.name.trim()), { name: n, sets: 3, reps: '8' }])}
          onPickCardio={a => setCardio(p => [...p, { type: a.id, name: a.name, durationMin: '', distance: '' }])}
          onAiExercises={() => {}}
          onClose={() => setShowCardioPicker(false)}
        />
      )}
    </AnimatedOverlay>,
    document.body
  )
}
