import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toPng } from 'html-to-image'
import { Download, Share2, Check } from 'lucide-react'
import { isInsideNativeApp } from '../layout/BottomNav'
import type { WeeklyReview } from '../db'
import './WeeklyWrapCard.css'
import AiInsight from './AiInsight'
import { getWeeklyTake, isAiInsightsAvailable } from '../lib/aiInsights'
import { generateWeeklyReview } from '../engine/reviewEngine'
import { saveWeeklyReview } from '../db/reviewStore'

function formatRange(start: string, end: string): string {
  const s = new Date(start + 'T12:00:00')
  const e = new Date(end + 'T12:00:00')
  const sStr = s.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const eStr = e.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  return `${sStr} – ${eStr}`
}

interface Stat { val: string; label: string }

function buildStats(review: WeeklyReview): Stat[] {
  const stats: Stat[] = []
  stats.push({ val: `${review.stats.workoutCount}`, label: 'Workouts' })
  if (review.stats.avgSleepHours !== null) {
    stats.push({ val: `${review.stats.avgSleepHours}h`, label: 'Avg Sleep' })
  } else if (review.stats.avgProteinG !== null) {
    stats.push({ val: `${review.stats.avgProteinG}g`, label: 'Avg Protein' })
  }
  if (review.stats.weightChangeLbs !== null) {
    const v = review.stats.weightChangeLbs
    stats.push({ val: `${v > 0 ? '+' : ''}${v} lbs`, label: 'Weight Δ' })
  } else if (review.stats.avgProteinG !== null && stats.length < 3 && !stats.some(x => x.label === 'Avg Protein')) {
    stats.push({ val: `${review.stats.avgProteinG}g`, label: 'Avg Protein' })
  }
  if (review.stats.avgCaloriesIn !== null && stats.length < 4) {
    stats.push({ val: `${Math.round(review.stats.avgCaloriesIn)}`, label: 'Avg Cal' })
  }
  return stats.slice(0, 4)
}

interface ConsistencyBar { label: string; pct: number }

function buildConsistency(review: WeeklyReview): ConsistencyBar[] {
  return [
    { label: 'Workouts', pct: review.workoutConsistencyPct },
    { label: 'Nutrition', pct: review.nutritionConsistencyPct },
    { label: 'Recovery', pct: review.recoveryConsistencyPct },
  ].filter(b => b.pct > 0)
}

interface Props {
  review: WeeklyReview
  onDone: () => void
}

/** Split the AI's paragraph into short, scannable points. */
function takePoints(take: string): string[] {
  return take
    .replace(/\s*—\s*/g, '. ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map(t => t.trim().replace(/[.]+$/, ''))
    .filter(Boolean)
    .slice(0, 4)
}

export default function WeeklyWrapCard({ review: initialReview, onDone }: Props) {
  // A saved wrap can predate a sync or late logging (e.g. "0 workouts") —
  // always rebuild from the data on this device when it opens.
  const [review, setReview] = useState(initialReview)
  useEffect(() => {
    let alive = true
    generateWeeklyReview(initialReview.weekStart).then(fresh => {
      if (!alive) return
      const merged = { ...fresh, seen: initialReview.seen }
      setReview(merged)
      void saveWeeklyReview(merged)
    }).catch(() => {})
    return () => { alive = false }
  }, [initialReview])

  const [take, setTake] = useState<string | null>(null)
  const [takeLoading, setTakeLoading] = useState(isAiInsightsAvailable)
  useEffect(() => {
    if (!isAiInsightsAvailable) return
    let alive = true
    getWeeklyTake(review).then(t => { if (alive) { setTake(t); setTakeLoading(false) } })
    return () => { alive = false }
  }, [review.weekStart, review.stats.workoutCount])

  const [sharing, setSharing] = useState(false)
  const [saved, setSaved] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)

  const stats = buildStats(review)
  const consistency = buildConsistency(review)
  const focus = review.recommendations[0] ?? null

  async function captureDataUrl(): Promise<string | null> {
    if (!cardRef.current) return null
    return toPng(cardRef.current, { pixelRatio: 2 })
  }

  async function captureCard(): Promise<Blob | null> {
    const dataUrl = await captureDataUrl()
    if (!dataUrl) return null
    const res = await fetch(dataUrl)
    return res.blob()
  }

  /** Inside the iOS app the web view can't share or save files, so hand the
      image to the native share sheet (Save Image, Messages, Instagram…). */
  function nativeBridge() {
    const w = window as unknown as { webkit?: { messageHandlers?: { jeevanNative?: { postMessage: (m: unknown) => void } } } }
    return isInsideNativeApp() ? w.webkit?.messageHandlers?.jeevanNative : undefined
  }

  async function shareNatively(): Promise<boolean> {
    const bridge = nativeBridge()
    if (!bridge) return false
    const dataUrl = await captureDataUrl()
    if (!dataUrl) return true
    bridge.postMessage({ type: 'shareImage', dataUrl, filename: `Weekly Wrap ${review.weekStart}.png` })
    return true
  }

  async function handleShare() {
    setSharing(true)
    try {
      if (await shareNatively()) return
      const blob = await captureCard()
      if (!blob) return
      const file = new File([blob], 'Weekly Wrap.png', { type: 'image/png' })
      const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean }
      if (nav.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Weekly Wrap' })
      } else {
        await handleDownload(blob)
      }
    } catch (e) {
      // Closing the share sheet isn't an error — don't follow it with a download.
      if ((e as Error)?.name !== 'AbortError') await handleDownload()
    } finally {
      setSharing(false)
    }
  }

  async function handleDownload(preBlob?: Blob) {
    if (!preBlob && nativeBridge()) {
      setSharing(true)
      try { await shareNatively() } finally { setSharing(false) }
      return
    }
    const blob = preBlob ?? await captureCard()
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `Weekly Wrap ${review.weekStart}.png`
    a.click()
    URL.revokeObjectURL(url)
    setSaved(true)
    setTimeout(() => setSaved(false), 1800)
  }

  return createPortal(
    <div className="ww-overlay">
      <div className="ww-sheet">
        <div className="ww-card" ref={cardRef}>
          <div className="ww-card-header">
            <span className="ww-card-title ww-card-title--gradient">Weekly Wrap</span>
            <span className="ww-card-date">{formatRange(review.weekStart, review.weekEnd)}</span>
          </div>

          {stats.length > 0 && (
            <div className="ww-card-stats">
              {stats.map(s => (
                <div className="ww-card-stat" key={s.label}>
                  <span className="ww-card-stat-val">{s.val}</span>
                  <span className="ww-card-stat-label">{s.label}</span>
                </div>
              ))}
            </div>
          )}

          {consistency.length > 0 && (
            <div className="ww-card-consistency">
              {consistency.map(c => (
                <div className="ww-card-consistency-row" key={c.label}>
                  <span className="ww-card-consistency-label">{c.label}</span>
                  <div className="ww-card-consistency-track">
                    <div className="ww-card-consistency-fill" style={{ width: `${Math.min(100, Math.max(0, c.pct))}%` }} />
                  </div>
                  <span className="ww-card-consistency-pct">{Math.round(c.pct)}%</span>
                </div>
              ))}
            </div>
          )}

          {review.biggestWin && (
            <div className="ww-card-win">
              <span className="ww-card-win-label">🎉 Win</span>
              <span className="ww-card-win-text">{review.biggestWin}</span>
            </div>
          )}

          {focus && (
            <div className="ww-card-focus">
              <span className="ww-card-focus-label">Focus For Next Week</span>
              <span className="ww-card-focus-text">{focus}</span>
            </div>
          )}

          <div className="ww-card-brand">Jeevan</div>
        </div>

        <h2 className="ww-headline">{review.summary}</h2>

        {(takeLoading || take) && (
          <AiInsight label="Coach's Take" loading={takeLoading} className="ww-ai-take">
            {take && (
              <ul className="ww-take-points">
                {takePoints(take).map((t, i) => <li key={i}>{t}</li>)}
              </ul>
            )}
          </AiInsight>
        )}

        <div className="ww-actions">
          <button className="ww-action-btn" onClick={() => handleDownload()} disabled={sharing}>
            {saved ? <><Check size={16} /> Saved</> : <><Download size={16} /> Download</>}
          </button>
          <button className="ww-action-btn ww-action-btn--primary" onClick={handleShare} disabled={sharing}>
            <Share2 size={16} /> Share
          </button>
        </div>
        <button className="ww-done-btn" onClick={onDone}>Done</button>
      </div>
    </div>,
    document.body
  )
}
