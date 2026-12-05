import { useEffect, useState, type ReactNode } from 'react'
import { Flame, HeartPulse, Watch, X, Navigation } from 'lucide-react'
import type { CardioEntry } from '../db'
import CardioIcon from './icons/CardioIcon'
import { findCardio, withCalories, displayActivityName, type BodyStats } from '../lib/cardio'
import { useUnits } from '../hooks/useUnits'
import './CardioEntryRow.css'

const KM_PER_MI = 1.609344

/** Minutes + seconds, typed separately so the number keypad works ("25" :
    "30"). Reports the total in minutes, or undefined when cleared. */
function MinSecBox({ minutes, onChange, label, sub, disabled }: {
  minutes: number | undefined
  onChange: (min: number | undefined) => void
  label: string
  sub: string
  disabled?: boolean
}) {
  const total = minutes && minutes > 0 && isFinite(minutes) ? Math.round(minutes * 60) : 0
  const shownM = total ? String(Math.floor(total / 60)) : ''
  const shownS = total ? String(total % 60).padStart(2, '0') : ''
  const [m, setM] = useState(shownM)
  const [s, setS] = useState(shownS)
  const [focused, setFocused] = useState(false)
  useEffect(() => { if (!focused) { setM(shownM); setS(shownS) } }, [shownM, shownS, focused])
  const commit = (mm: string, ss: string) => {
    const t = (mm ? parseInt(mm, 10) : 0) * 60 + (ss ? Math.min(59, parseInt(ss, 10)) : 0)
    onChange(t > 0 ? t / 60 : undefined)
  }
  return (
    <div className={`ce-box ${disabled ? 'ce-box--off' : ''}`}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
      <div className="ce-minsec">
        <input type="text" inputMode="numeric" value={disabled ? '' : m} placeholder={disabled ? '–' : '0'} disabled={disabled}
          aria-label={`${label} minutes`} onFocus={e => e.currentTarget.select()}
          onChange={e => { const v = e.target.value.replace(/\D/g, '').slice(0, 3); setM(v); commit(v, s) }} />
        <span className="ce-colon" aria-hidden="true">:</span>
        <input type="text" inputMode="numeric" value={disabled ? '' : s} placeholder={disabled ? '––' : '00'} disabled={disabled}
          aria-label={`${label} seconds`} onFocus={e => e.currentTarget.select()}
          onChange={e => { const v = e.target.value.replace(/\D/g, '').slice(0, 2); setS(v); commit(m, v) }} />
      </div>
      <span className="ce-box-lbl">{sub}</span>
    </div>
  )
}

/** One decimal number with its unit underneath. Keeps what's being typed
    ("3." or empty) until the field loses focus. */
function NumBox({ value, onChange, label, sub, decimals = 0, compact, icon }: {
  value: number | undefined
  onChange: (v: number | undefined) => void
  label: string
  sub: string
  decimals?: number
  compact?: boolean
  icon?: ReactNode
}) {
  const shown = value == null || !isFinite(value) || value <= 0 ? '' : String(+value.toFixed(decimals))
  const [text, setText] = useState(shown)
  const [focused, setFocused] = useState(false)
  useEffect(() => { if (!focused) setText(shown) }, [shown, focused])
  return (
    <label className={compact ? 'ce-inline' : 'ce-box'}>
      {icon}
      <input
        type="text" inputMode="decimal" value={text} placeholder="0" aria-label={label}
        onFocus={e => { setFocused(true); e.currentTarget.select() }}
        onBlur={() => setFocused(false)}
        onChange={e => {
          const t = e.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1')
          setText(t)
          if (t === '' || t === '.') onChange(undefined)
          else { const n = parseFloat(t); if (isFinite(n)) onChange(n) }
        }}
      />
      <span className={compact ? 'ce-inline-unit' : 'ce-box-lbl'}>{sub}</span>
    </label>
  )
}

/** One cardio or sport inside a workout card. Time, distance and pace lead
    (editing pace re-times the distance); calories sit underneath, marked
    measured, entered or estimated. Heart rate is never typed in — it only
    shows when a watch actually recorded it. */
export default function CardioEntryRow({ entry, body, onChange, onRemove, planned, dragHandle }: {
  entry: CardioEntry
  body: BodyStats | null
  onChange: (e: CardioEntry) => void
  onRemove: () => void
  /** A future day: the numbers are targets. */
  planned?: boolean
  dragHandle?: ReactNode
}) {
  const { distance } = useUnits()
  const mi = distance !== 'km'
  const unit = mi ? 'mi' : 'km'
  const act = findCardio(entry.type)
  const name = displayActivityName(entry.name || act.name)
  const usesDistance = act.distance || entry.distanceKm != null
  const dist = entry.distanceKm == null ? undefined : mi ? entry.distanceKm / KM_PER_MI : entry.distanceKm
  const pace = dist && entry.durationMin ? entry.durationMin / dist : undefined
  const update = (patch: Partial<CardioEntry>) => onChange(withCalories({ ...entry, ...patch }, body))
  const setCalories = (v: number | undefined) => onChange(v == null
    ? withCalories({ ...entry, calories: undefined, caloriesSource: undefined }, body)
    : { ...entry, calories: Math.round(v), caloriesSource: 'manual' })
  const device = entry.caloriesSource === 'imported' || !!entry.externalId || !!entry.hrMeasured
  const tag = entry.calories == null ? null
    : entry.caloriesSource === 'imported' ? 'Measured'
    : entry.caloriesSource === 'manual' ? 'Entered'
    : planned ? 'Est. Target' : 'Estimated'

  return (
    <div className="cardio-entry">
      <div className="cardio-entry-head">
        <span className="cardio-entry-icon"><CardioIcon type={entry.type} size={18} /></span>
        <span className="cardio-entry-name">{name}</span>
        {entry.sourceName && (
          <span className="cardio-src" title={`Recorded by ${entry.sourceName}`}>
            {entry.sourceName === 'Live GPS' ? <Navigation size={11} aria-hidden="true" /> : <Watch size={11} aria-hidden="true" />}{entry.sourceName}
          </span>
        )}
        {dragHandle}
        <button type="button" className="cardio-entry-remove" onClick={onRemove} aria-label={`Remove ${name}`}>
          <X size={15} />
        </button>
      </div>

      <div className={`cardio-entry-fields ${usesDistance ? '' : 'cardio-entry-fields--two'}`}>
        <MinSecBox minutes={entry.durationMin || undefined} label={`${name} time`} sub="Time"
          onChange={v => update({ durationMin: v ?? 0 })} />
        {usesDistance ? (
          <>
            <NumBox value={dist} decimals={2} label={`${name} distance`} sub={mi ? 'Miles' : 'Km'}
              onChange={v => update({ distanceKm: v == null ? undefined : mi ? v * KM_PER_MI : v })} />
            <MinSecBox minutes={pace} label={`${name} pace`} sub={`Pace /${unit}`} disabled={!dist}
              onChange={p => { if (dist && p) update({ durationMin: p * dist }) }} />
          </>
        ) : (
          <NumBox value={entry.calories} onChange={setCalories} label={`${name} calories`} sub="Calories" />
        )}
      </div>

      {(usesDistance || tag || (device && entry.avgHeartRate)) && (
        <div className="cardio-entry-foot">
          {usesDistance && (
            <NumBox compact value={entry.calories} onChange={setCalories} label={`${name} calories`} sub="cal"
              icon={<Flame size={13} aria-hidden="true" />} />
          )}
          {tag && <span className={`cardio-cal-tag ${tag === 'Measured' ? 'is-measured' : ''}`}>{tag}</span>}
          {device && entry.avgHeartRate ? (
            <span className="cardio-hr" title={`Recorded by ${entry.sourceName ?? 'your watch'}`}
              aria-label={`Heart rate ${entry.avgHeartRate} average${entry.maxHeartRate ? `, ${entry.maxHeartRate} max` : ''}, from ${entry.sourceName ?? 'your watch'}`}>
              <HeartPulse size={13} aria-hidden="true" />
              {entry.avgHeartRate}<span className="cardio-hr-unit">avg</span>
              {entry.maxHeartRate ? <>{entry.maxHeartRate}<span className="cardio-hr-unit">max</span></> : null}
            </span>
          ) : null}
        </div>
      )}
    </div>
  )
}
