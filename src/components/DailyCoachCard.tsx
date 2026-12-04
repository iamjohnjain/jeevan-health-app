import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import AiInsight from './AiInsight'
import { getDailyNotes, isAiInsightsAvailable, type DailyAiNote } from '../lib/aiInsights'
import { localDateStr } from '../data/config'

/** Today's AI coach notes on the Today tab. Hidden entirely when the AI
    isn't reachable — the rest of the page never depends on it. */
export default function DailyCoachCard() {
  const [notes, setNotes] = useState<DailyAiNote[] | null>(null)
  const [loading, setLoading] = useState(true)

  const load = (force = false) => {
    setLoading(true)
    getDailyNotes(localDateStr(), force).then(n => { setNotes(n); setLoading(false) })
  }
  useEffect(() => { if (isAiInsightsAvailable) load() }, [])

  if (!isAiInsightsAvailable || (!loading && !notes)) return null
  return (
    <AiInsight label="Today's Coaching" loading={loading} className="dash-ai-coach"
      action={<button type="button" className="ai-refresh" onClick={() => load(true)} disabled={loading} aria-label="Refresh coaching" data-no-press-glow><RefreshCw size={14} /></button>}>
      <div className="ai-notes">
        {notes?.map((n, i) => (
          <div key={i}>
            <div className="ai-note-title"><span className={`ai-note-dot ai-note-dot--${n.tone}`} aria-hidden="true" />{n.title}</div>
            <div className="ai-note-body">{n.body}</div>
          </div>
        ))}
      </div>
    </AiInsight>
  )
}
