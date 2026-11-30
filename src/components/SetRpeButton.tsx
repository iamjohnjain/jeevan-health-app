import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Gauge } from 'lucide-react'
import { RPE_OPTIONS, rpeMeaning } from '../lib/setCoach'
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
        data-no-press-glow
        onClick={() => setOpen(true)}
        aria-label={rpe != null ? `RPE ${rpe}${note ? ', has note' : ''}. Edit` : 'Add RPE and note'}
      >
        {rpe != null ? <>@{rpe}</> : <><Gauge size={12} />RPE</>}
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

function RpeSheet({ rpe, note, setLabel, onSave, onClose }: {
  rpe?: number; note?: string; setLabel: string
  onSave: (p: { rpe?: number; note?: string }) => void
  onClose: () => void
}) {
  useScrollLock()
  const [value, setValue] = useState<number | undefined>(rpe)
  const [text, setText] = useState(note ?? '')

  return createPortal(
    <div className="rpe-overlay" onClick={onClose}>
      <div className="rpe-sheet" role="dialog" aria-label={`How hard was ${setLabel}?`} onClick={e => e.stopPropagation()}>
        <div className="rpe-grabber" />
        <div className="rpe-head">
          <span className="rpe-title">How hard was {setLabel}?</span>
          <span className="rpe-sub">Optional — helps tailor your next set</span>
        </div>

        <div className="rpe-grid" role="radiogroup" aria-label="RPE">
          {RPE_OPTIONS.map(o => (
            <button key={o} type="button" role="radio" aria-checked={value === o}
              data-no-press-glow
              className={`rpe-opt ${value === o ? 'rpe-opt--on' : ''}`}
              onClick={() => setValue(v => (v === o ? undefined : o))}>
              {o}
            </button>
          ))}
        </div>
        <p className="rpe-meaning">{value != null ? `RPE ${value} · ${rpeMeaning(value)}` : 'RPE 10 = nothing left · RPE 8 = about 2 reps left'}</p>

        <label className="rpe-note-label" htmlFor="rpe-note">Note</label>
        <textarea id="rpe-note" className="rpe-note" rows={2} maxLength={200}
          placeholder="e.g. grip slipping, left knee felt off, form broke on last rep"
          value={text} onChange={e => setText(e.target.value)} />

        <div className="rpe-actions">
          <button type="button" className="rpe-clear"
            onClick={() => onSave({ rpe: undefined, note: undefined })}>Clear</button>
          <button type="button" className="rpe-save" data-no-press-glow
            onClick={() => onSave({ rpe: value, note: text.trim() || undefined })}>Save</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
