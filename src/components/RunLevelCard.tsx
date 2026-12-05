import { ChevronRight } from 'lucide-react'
import BadgeArt from './BadgeArt'
import type { LevelInfo } from '../lib/achievements'

const KM_PER_MI = 1.609344

/** Lifetime run distance as a level, with the bar to the next one. */
export default function RunLevelCard({ level, unit, earned, total, onOpen }: {
  level: LevelInfo
  unit: 'mi' | 'km'
  earned: number
  total: number
  onOpen?: () => void
}) {
  const fmt = (mi: number) => (unit === 'mi' ? mi : mi * KM_PER_MI).toLocaleString(undefined, { maximumFractionDigits: 1 })
  const Tag = onOpen ? 'button' : 'div'
  return (
    <Tag type={onOpen ? 'button' : undefined} className="rlc" onClick={onOpen}>
      <BadgeArt shape="shield" label={level.level.name} icon="run" colors={level.level.colors} size={74} />
      <div className="rlc-body">
        <span className="rlc-kicker">Run Level</span>
        <strong className="rlc-name">{level.level.name}</strong>
        <span className="rlc-total">{fmt(level.totalMi)} {unit} run</span>
        <span className="rlc-bar" aria-hidden="true"><span style={{ width: `${Math.round(level.pct * 100)}%` }} /></span>
        <span className="rlc-next">{level.next ? `${fmt(level.toNextMi ?? 0)} ${unit} to ${level.next.name}` : 'Top level reached'}</span>
      </div>
      {onOpen && (
        <span className="rlc-badges">
          <strong>{earned}</strong><span>of {total}</span><span>badges</span>
          <ChevronRight size={16} aria-hidden="true" />
        </span>
      )}
    </Tag>
  )
}
