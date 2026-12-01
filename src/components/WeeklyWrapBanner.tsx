import { Calendar, X } from 'lucide-react'
import './WeeklyWrapBanner.css'

export default function WeeklyWrapBanner({ onOpen, onDismiss }: {
  onOpen: () => void
  onDismiss: () => void
}) {
  return (
    <div
      className="wwb-banner"
      role="button"
      tabIndex={0}
      data-no-press-glow
      onClick={onOpen}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') onOpen() }}
    >
      <span className="wwb-icon" aria-hidden="true"><Calendar size={16} /></span>
      <span className="wwb-text">Review Weekly Wrap</span>
      <button className="wwb-close" aria-label="Dismiss" onClick={e => { e.stopPropagation(); onDismiss() }}>
        <X size={14} />
      </button>
    </div>
  )
}
