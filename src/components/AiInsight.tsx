import type { ReactNode } from 'react'
import { Sparkles } from 'lucide-react'
import './AiInsight.css'

/** The one look every AI-written piece shares: a sparkle, a small label
    and the text — with a shimmer while it's being written. */
export default function AiInsight({ label = 'Coach', loading, children, action, className = '' }: {
  label?: string
  loading?: boolean
  children?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={`ai-insight ${className}`} aria-busy={loading || undefined}>
      <div className="ai-insight-head">
        <Sparkles size={13} className="ai-insight-icon" aria-hidden="true" />
        <span className="ai-insight-label">{label}</span>
        {action}
      </div>
      {loading ? (
        <div className="ai-insight-shimmer" aria-label="Writing…">
          <span /><span /><span />
        </div>
      ) : children}
    </div>
  )
}
