import { Flame, Timer, Activity } from 'lucide-react'
import { useCalorieBudget } from '../hooks/useCalorieBudget'
import './DayActivityCard.css'

/** The day's training at a glance — calories burned, active minutes and
    sessions — plus the one choice that matters for nutrition: whether
    those calories get added to the day's calorie budget (off by default). */
export default function DayActivityCard({ date }: { date: string }) {
  const { activity, countBurned, setCountBurned } = useCalorieBudget(date)
  if (activity.kcal <= 0) return null
  return (
    <section className="day-activity" aria-label="Activity for this day">
      <div className="day-activity-stats">
        <div className="day-activity-stat day-activity-stat--cal">
          <span className="day-activity-icon"><Flame size={15} aria-hidden="true" /></span>
          <span className="day-activity-num">{activity.kcal.toLocaleString()}</span>
          <span className="day-activity-lbl">Cal Burned{activity.measured ? '' : ' · Est.'}</span>
        </div>
        <div className="day-activity-stat">
          <span className="day-activity-icon"><Timer size={15} aria-hidden="true" /></span>
          <span className="day-activity-num">{activity.minutes}</span>
          <span className="day-activity-lbl">Active Min</span>
        </div>
        <div className="day-activity-stat">
          <span className="day-activity-icon"><Activity size={15} aria-hidden="true" /></span>
          <span className="day-activity-num">{activity.sessions}</span>
          <span className="day-activity-lbl">{activity.sessions === 1 ? 'Session' : 'Sessions'}</span>
        </div>
      </div>
      <button type="button" role="switch" aria-checked={countBurned} className="day-activity-budget"
        onClick={() => setCountBurned(!countBurned)}>
        <span className="day-activity-budget-text">
          <strong>Add To Calorie Budget</strong>
          <span>{countBurned ? `+${activity.kcal.toLocaleString()} cal added to your target` : "Burned calories don't change your target"}</span>
        </span>
        <span className={`day-switch ${countBurned ? 'day-switch--on' : ''}`} aria-hidden="true"><span /></span>
      </button>
    </section>
  )
}
