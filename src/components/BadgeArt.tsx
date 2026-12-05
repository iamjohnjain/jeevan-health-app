import { useId } from 'react'
import { Bike, CalendarDays, Dumbbell, Flame, Heart, Moon, Mountain, Sunrise, Trophy, Zap } from 'lucide-react'
import type { BadgeIcon, BadgeShape } from '../lib/achievements'

// Jeevan's own badge art: medals for milestones, hexagons for streaks,
// octagons for strength, shields for run levels. Gradient fill with an
// inset ring, a small pictogram on top and the big label in the middle.
// Locked badges are the same shape in muted greys.

const SHAPES: Record<BadgeShape, string> = {
  medal: 'M50 5a45 45 0 1 1 0 90a45 45 0 1 1 0-90Z',
  hex: 'M50 4 89.8 27v46L50 96 10.2 73V27Z',
  octagon: 'M31.4 5h37.2L95 31.4v37.2L68.6 95H31.4L5 68.6V31.4Z',
  shield: 'M50 4 88 15v37c0 22-16 36.5-38 44C28 88.5 12 74 12 52V15Z',
}
const INNER: Record<BadgeShape, string> = {
  medal: 'M50 13a37 37 0 1 1 0 74a37 37 0 1 1 0-74Z',
  hex: 'M50 12.5 82.5 31.3v37.4L50 87.5 17.5 68.7V31.3Z',
  octagon: 'M34.7 13h30.6L87 34.7v30.6L65.3 87H34.7L13 65.3V34.7Z',
  shield: 'M50 12.5 80.5 21.5v30.5c0 17.5-12.6 29-30.5 35.6C32.1 81 19.5 69.5 19.5 52V21.5Z',
}

const RunGlyph = () => (
  <g fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="15" cy="4.2" r="1.9" />
    <path d="M14 7 11 12.5M11 12.5l3.5 2.5-1.5 5M11 12.5 8 15.5l-3-1M13.3 8.3l2.7 2.2 2-1.5M13.3 8.3 10 9l-1.5 2.5" />
  </g>
)

const LUCIDE: Partial<Record<BadgeIcon, typeof Flame>> = {
  ride: Bike, flame: Flame, calendar: CalendarDays, barbell: Dumbbell, trophy: Trophy,
  sunrise: Sunrise, moon: Moon, bolt: Zap, heart: Heart, mountain: Mountain,
}

export default function BadgeArt({ shape, label, icon, colors, locked, size = 84, title }: {
  shape: BadgeShape
  label: string
  icon: BadgeIcon
  colors: string[]
  locked?: boolean
  size?: number
  /** Accessible name; decorative when omitted. */
  title?: string
}) {
  const id = useId().replace(/:/g, '')
  const fill = locked ? ['#2A2631', '#1E1B24'] : colors
  const ink = locked ? '#6F6A79' : '#FFFFFF'
  const fontSize = label.length <= 2 ? 30 : label.length === 3 ? 25 : label.length === 4 ? 21 : 17
  const Icon = LUCIDE[icon]
  const big = shape === 'shield'
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}
      style={{ color: ink, display: 'block', filter: locked ? undefined : `drop-shadow(0 6px 14px ${fill[fill.length - 1]}55)` }}>
      <defs>
        <linearGradient id={`bg${id}`} x1="0" y1="0" x2="1" y2="1">
          {fill.map((c, i) => <stop key={i} offset={fill.length === 1 ? 0 : i / (fill.length - 1)} stopColor={c} />)}
        </linearGradient>
        <linearGradient id={`sh${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity={locked ? 0.04 : 0.28} />
          <stop offset="0.55" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={SHAPES[shape]} fill={`url(#bg${id})`} />
      <path d={SHAPES[shape]} fill={`url(#sh${id})`} />
      <path d={INNER[shape]} fill="none" stroke={ink} strokeOpacity={locked ? 0.25 : 0.45} strokeWidth="2" />
      {big ? (
        <>
          <svg x="31" y="24" width="38" height="38" viewBox="0 0 24 24"><RunGlyph /></svg>
          <text x="50" y="76" textAnchor="middle" fill={ink} fontSize="11.5" fontWeight="900" letterSpacing="1.4"
            fontFamily="-apple-system, system-ui, sans-serif">{label.toUpperCase()}</text>
        </>
      ) : (
        <>
          {icon === 'run'
            ? <svg x="41" y="21" width="18" height="18" viewBox="0 0 24 24"><RunGlyph /></svg>
            : Icon && <Icon x={41} y={21} width={18} height={18} strokeWidth={2.4} color={ink} />}
          <text x="50" y={label.length <= 3 ? 67 : 65} textAnchor="middle" fill={ink} fontSize={fontSize} fontWeight="900"
            letterSpacing="-0.5" fontFamily="-apple-system, system-ui, sans-serif">{label}</text>
        </>
      )}
    </svg>
  )
}
