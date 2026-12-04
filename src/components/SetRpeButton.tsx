import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Gauge } from 'lucide-react'
import { RPE_LEVELS, rpeLabel } from '../lib/setCoach'
import { useScrollLock } from '../hooks/useScrollLock'
import './SetRpeButton.css'

interface Props {
  rpe?: number
  note?: string
  setLabel: string
  onChange: (patch: { rpe?: number; note?: string }) => void
}

/** Optional per-set RPE + note. A quiet chip until used — skipping it never
    blocks anything; the set coach just falls back to reps-based hints. */
export default function SetRpeButton({ rpe, note, setLabel, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const has = rpe != null || !!note?.trim()
  return (
    <>
      <button
        type="button"
        className={`rpe-chip ${has ? 'rpe-chip--set' : ''}`}
        onClick={() => setOpen(true)}
        aria-label={rpe != null ? `Effort: ${rpeLabel(rpe)}${note ? ', has note' : ''}. Edit` : 'Rate effort and add a note'}
      >
        {rpe != null
          ? <><span className="rpe-chip-k">RPE</span>{rpe >= 11 ? '✕' : rpe}</>
          : <><Gauge size={12} />RPE</>}
        {note?.trim() && <span className="rpe-chip-dot" aria-hidden="true" />}
      </button>
      {open && (
        <RpeSheet rpe={rpe} note={note} setLabel={setLabel}
          onSave={p => { onChange(p); setOpen(false) }}
          onClose={() => setOpen(false)} />
      )}
    </>
  )
}

function RpeSheet({ rpe, note, onSave, onClose }: {
  rpe?: number; note?: string; setLabel: string
  onSave: (p: { rpe?: number; note?: string }) => void
  onClose: () => void
}) {
  useScrollLock()
  const [value, setValue] = useState<number | undefined>(rpe)
  const [text, setText] = useState(note ?? '')

  return createPortal(
    <div className="rpe-overlay" onClick={onClose}>
      <div className="rpe-sheet" role="dialog" aria-label="How Hard Was This Set?" onClick={e => e.stopPropagation()}>
        <div className="rpe-grabber" />
        <div className="rpe-head">
          <span className="rpe-title">How Hard Was This Set?</span>
          <span className="rpe-sub">This information will help tailor your next set.</span>
        </div>

        <div className="rpe-scale" role="radiogroup" aria-label="Effort">
          {RPE_LEVELS.map(o => (
            <button key={o.value} type="button" role="radio" aria-checked={value === o.value}
              className={`rpe-level rpe-level--${o.tone} ${value === o.value ? 'is-on' : ''}`}
              onClick={() => setValue(v => (v === o.value ? undefined : o.value))}>
              <span className="rpe-level-bar" aria-hidden="true" />
              <span className="rpe-level-text">
                <span className="rpe-level-label">{o.label}</span>
                <span className="rpe-level-detail">{o.detail}</span>
              </span>
              <span className="rpe-level-num" aria-hidden="true">{o.value === 11 ? '✕' : o.value}</span>
            </button>
          ))}
        </div>

        <label className="rpe-note-label" htmlFor="rpe-note">Note · Used For Your Next Set</label>
        <textarea id="rpe-note" className="rpe-note" rows={2} maxLength={200}
          placeholder="e.g. form broke on the last rep, grip slipping, felt fast"
          value={text} onChange={e => setText(e.target.value)} />

        <div className="rpe-actions">
          <button type="button" className="rpe-clear"
            onClick={() => onSave({ rpe: undefined, note: undefined })}>Clear</button>
          <button type="button" className="rpe-save"
            onClick={() => onSave({ rpe: value, note: text.trim() || undefined })}>Save</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
