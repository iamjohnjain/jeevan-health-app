import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import BadgeArt from '../components/BadgeArt'
import RunLevelCard from '../components/RunLevelCard'
import { computeAchievements, type BadgeGroup, type BadgeState } from '../lib/achievements'
import { getRecentWorkouts } from '../db/workoutStore'
import { useUnits } from '../hooks/useUnits'
import type { WorkoutSession } from '../db'
import './BadgesPage.css'

const GROUPS: { id: BadgeGroup; title: string }[] = [
  { id: 'running', title: 'Running' }, { id: 'riding', title: 'Riding' }, { id: 'streaks', title: 'Streaks' },
  { id: 'strength', title: 'Strength' }, { id: 'cardio', title: 'Cardio' },
]
const fmtDate = (d?: string) => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : ''

/** Every badge, earned ones in color with when and how often, locked ones
    in grey with how close you are. */
export default function BadgesPage() {
  const navigate = useNavigate()
  const { distance } = useUnits()
  const unit: 'mi' | 'km' = distance === 'km' ? 'km' : 'mi'
  const [workouts, setWorkouts] = useState<WorkoutSession[] | null>(null)
  useEffect(() => { getRecentWorkouts(100000).then(setWorkouts).catch(() => setWorkouts([])) }, [])
  const data = useMemo(() => workouts ? computeAchievements(workouts, unit) : null, [workouts, unit])
  const earned = data?.badges.filter(b => b.earned).length ?? 0

  return (
    <div className="badges-page">
      <header className="bp-head">
        <button type="button" className="bp-back" onClick={() => navigate(-1)} aria-label="Back"><ChevronLeft size={20} /></button>
        <h1>Badges</h1>
        <span className="bp-count">{earned} / {data?.badges.length ?? 0}</span>
      </header>

      {data && <RunLevelCard level={data.level} unit={unit} earned={earned} total={data.badges.length} />}

      {data && GROUPS.map(g => {
        const list = data.badges.filter(b => b.group === g.id)
        // Earned first (newest first), then locked by how close they are.
        list.sort((a, b) => Number(b.earned) - Number(a.earned) || (b.lastDate ?? '').localeCompare(a.lastDate ?? '')
          || ((b.progress ? b.progress.value / b.progress.target : 0) - (a.progress ? a.progress.value / a.progress.target : 0)))
        return (
          <section key={g.id} className="bp-section">
            <h2>{g.title}</h2>
            <div className="bp-grid">
              {list.map(b => <BadgeTile key={b.id} b={b} />)}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function BadgeTile({ b }: { b: BadgeState }) {
  const pct = b.progress ? Math.min(1, b.progress.value / b.progress.target) : 0
  return (
    <div className={`bp-tile ${b.earned ? '' : 'bp-tile--locked'}`}>
      <BadgeArt shape={b.shape} label={b.label} icon={b.icon} colors={b.colors} locked={!b.earned} size={78}
        title={`${b.title}${b.earned ? '' : ' (locked)'}`} />
      <strong className="bp-tile-title">{b.title}</strong>
      {b.earned ? (
        <span className="bp-tile-meta">{fmtDate(b.lastDate)}{b.count > 1 ? <em> · {b.count}×</em> : null}</span>
      ) : b.progress ? (
        <>
          <span className="bp-tile-bar" aria-hidden="true"><span style={{ width: `${Math.round(pct * 100)}%` }} /></span>
          <span className="bp-tile-meta">{b.progress.text}</span>
        </>
      ) : (
        <span className="bp-tile-meta">{b.desc}</span>
      )}
    </div>
  )
}
