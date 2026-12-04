import type { ReactNode } from 'react'
import { Bike, FlagTriangleRight, HandFist, HeartPulse, Trophy, Volleyball, Zap } from 'lucide-react'
import { findCardio } from '../../lib/cardio'

// One icon per cardio & sport — no two activities share a picture. Figures
// are drawn on the same 24px grid with 2px round strokes (and the same head
// dot) as the lift pictograms in ExerciseIcon; Lucide covers the few that
// are objects rather than movements.

const Head = ({ x, y, r = 1.9 }: { x: number; y: number; r?: number }) => <circle cx={x} cy={y} r={r} />

const DRAWN: Record<string, ReactNode> = {
  // Runner leaning into a stride.
  running: <><Head x={15} y={4.2} /><path d="M14 7 11 12.5M11 12.5l3.5 2.5-1.5 5M11 12.5 8 15.5l-3-1M13.3 8.3l2.7 2.2 2-1.5M13.3 8.3 10 9l-1.5 2.5" /></>,
  // Runner on a belt with the console post in front.
  treadmill: <><Head x={10} y={4.4} /><path d="M9.5 7 8 11.5M8 11.5l2.5 2.5-1 4M8 11.5l-2.5 3-1.5-1.5M9 8.3l2.5 1.7 1.5-1M9 8.3l-2.5.5-1 2M2.5 20.5h14.5M17 20.5l2.5-10h2" /></>,
  // Upright walker, long easy stride.
  walking: <><Head x={12} y={4} /><path d="M12 6.5 11.5 13M11.5 13l1.5 4 1.5 4M11.5 13 10 17l-1.5 4M11.8 8.5l2.2 4M11.8 8.5 9.5 12" /></>,
  // Walker with a leaf — the easy, recovery pace.
  'recovery-walk': <><Head x={8.5} y={4.5} /><path d="M8.5 7 8 13M8 13l1.5 4 1 4M8 13l-1.5 4-1 4M8.3 9l1.7 3.5M8.3 9 6.5 12" /><path d="M17.5 14.5s-4-2.3-4-5.2a2 2 0 0 1 4-.8 2 2 0 0 1 4 .8c0 2.9-4 5.2-4 5.2Z" /></>,
  // Hiker with a pack, leaning on a trekking pole.
  hiking: <><Head x={11.5} y={4.3} /><path d="M11.2 6.8 10 12.5M10 12.5l2.6 3 .4 3.8M10 12.5l-1.4 4-1.6 3.4M9.8 7.6 7.4 8.4l.4 3.6 2.3-.6M10.9 8.6l2.6 2.4 1.2-.8M15.3 8.3l1.9 12" /></>,
  // Steps climbing to the right.
  stairmaster: <path d="M3 20h5v-4h4v-4h4V8h5" />,
  // Stationary bike: flywheel, seat post, bars, on a base.
  'indoor-cycling': <><path d="M4 21h16M8 21V9M5.8 9h4.4M8 15.5h4.6M15 21l1.6-12.5M15.2 8.5h3.6" /><circle cx="15.7" cy="15.9" r="3.1" /></>,
  // Elliptical: gliding on the oval track, hands on the moving poles.
  elliptical: <><Head x={12} y={3.6} r={1.7} /><path d="M12 6v6M12 12l-2 4.3M12 12l2.2 4M12 7.8 8.4 9.6M12 7.8l3.6 1.8M8 5.5v9M16 5.5v9" /><ellipse cx="12" cy="18.6" rx="6.5" ry="2.1" /></>,
  // Rower on the rail pulling to the flywheel.
  rowing: <><Head x={6.6} y={6.6} r={1.8} /><path d="M3 19.5h13.5M10 15.5 7.6 9.2M10 15.5l3.4-3.6 3.6 3M8.1 10.6l4.6 1.4 3.6 1.6M10 15.5v4" /><circle cx="19" cy="16.4" r="2.6" /></>,
  // Swimmer mid-stroke above a wave line.
  swimming: <><Head x={6} y={12} r={1.8} /><path d="M8 13.2h7.5l3.5-1.7M9 11.6c.6-3.3 3.6-4.8 6.6-3.8M2 19c1.7 0 1.7-1.3 3.3-1.3S7 19 8.7 19s1.7-1.3 3.3-1.3 1.7 1.3 3.3 1.3 1.7-1.3 3.3-1.3 1.7 1.3 3.4 1.3" /></>,
  // Figure inside the rope's arc.
  'jump-rope': <><Head x={12} y={9.2} r={1.7} /><path d="M7.5 14.5C7.5 3.5 16.5 3.5 16.5 14.5M12 11v5M12 12.2l-4.5 2.3M12 12.2l4.5 2.3M12 16l-2 4.5M12 16l2 4.5" /></>,
  // Dancer, arms up, one leg out.
  dance: <><Head x={13} y={3.8} /><path d="M12.6 6.4 11.2 12.5M12.4 8.2l3.3-3.6M12.4 8.2 9 5.2M11.2 12.5l-.6 8.5M11.2 12.5l6 2" /></>,
  // Basketball seams.
  basketball: <><circle cx="12" cy="12" r="9" /><path d="M12 3v18M3 12h18M5.6 5.6c2.6 2.6 2.6 10.2 0 12.8M18.4 5.6c-2.6 2.6-2.6 10.2 0 12.8" /></>,
  // Soccer ball: center pentagon and seams.
  soccer: <><circle cx="12" cy="12" r="9" /><path d="M12 8.8 15 11l-1.1 3.6h-3.8L9 11Z M12 8.8V3M15 11l5.5-1.8M13.9 14.6l3.4 4.7M10.1 14.6l-3.4 4.7M9 11 3.5 9.2" /></>,
  // Tennis racquet (strung oval) and ball.
  tennis: <><ellipse cx="14.5" cy="9.5" rx="5" ry="5.8" transform="rotate(45 14.5 9.5)" /><path d="M10.6 13.4 4 20M12 7l5 5M14.5 5.8l3.7 3.7" /><circle cx="19" cy="19" r="1.6" /></>,
  // Pickleball: solid paddle and a holed ball.
  pickleball: <><rect x="6.5" y="2.5" width="10" height="12" rx="4.2" /><path d="M11.5 14.5V21" /><circle cx="19" cy="18.5" r="2.4" /><path d="M18.4 17.9h.01M19.7 19.1h.01" /></>,
  // Shuttlecock: cork and feather skirt.
  badminton: <><circle cx="6.2" cy="17.8" r="2.4" /><path d="M7.8 16.2 13.5 5.8M7.8 16.2 18.2 10.5M13.5 5.8c2 .3 4.4 2.7 4.7 4.7M7.8 16.2l8.1-8.4" /></>,
  // Climber reaching between holds.
  climbing: <><Head x={11} y={5.2} r={1.8} /><path d="M11.6 7.5 12.6 13M11.9 9 9.4 5.6 9.6 3.3M11.9 9l3.9-2.4M12.6 13l-2.4 2.6.4 3.6M12.6 13l2.6 3.2-.8 3.6" /><circle cx="17.6" cy="5.6" r=".9" /><circle cx="8" cy="19.6" r=".9" /></>,
  // Skier tucked, pole planted, skis down the slope.
  skiing: <><Head x={13} y={4.4} /><path d="M12.6 7 10 11.5M10 11.5l3 3-1.6 3.8M10 11.5l-1.3 4 1.2 2.6M12.2 8.6l2.4 1.6 4 8.3M4.5 18.3l15.5 3" /></>,
  // Snowboarder sideways on the board, arms out.
  snowboarding: <><Head x={12} y={4} /><path d="M12 6.5 11.5 11.5M11.5 11.5 9 14.5l-1 2.8M11.5 11.5l3 2.5.5 2.8M11.8 8 7.5 9.6M11.8 8l4.7-1.2M4.5 19 19.5 16.2" /></>,
  // Ice skate: boot over blade.
  skating: <><path d="M6.5 3.5h5v6l5.6 2.4c1.5.6 2.4 2 2.4 3.6H6.5ZM4.5 20.5h16M9 15.5v5M17 15.5v5" /></>,
  // Tree pose: balanced on one leg, arms wide.
  yoga: <><Head x={12} y={3.8} /><path d="M12 6.3V13M12 8.4H5.5M12 8.4h6.5M12 13v8M12 13l3.5 2-3.2 2" /></>,
  // Pilates teaser: a V balanced on the mat.
  pilates: <><Head x={4.8} y={9.8} r={1.8} /><path d="M6.4 11.6 11 16.5M11 16.5l7.6-6.8M7.5 12.6l5 .4M3 20.5h18" /></>,
  // Side stretch, arm over the head.
  mobility: <><Head x={10.5} y={4.4} /><path d="M10.8 6.9c.6 2 1 4 .9 6.3M10.9 8.2c1.4-1.6 3-3 5.8-3.4M11.2 9.8 8.5 11.6l1.6 1.8M11.7 13.2 8.3 21M11.7 13.2 15.4 21" /></>,
}

const LUCIDE: Record<string, typeof Bike> = {
  cycling: Bike, hiit: Zap, boxing: HandFist, volleyball: Volleyball,
  golf: FlagTriangleRight, sports: Trophy, 'other-cardio': HeartPulse,
}

/** Icon for a cardio activity id or name ("running", "Stair Master"…). */
export default function CardioIcon({ type, size = 18 }: { type: string; size?: number }) {
  const id = findCardio(type).id
  const drawn = DRAWN[id]
  if (drawn) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {drawn}
      </svg>
    )
  }
  const Icon = LUCIDE[id] ?? HeartPulse
  return <Icon size={size} aria-hidden="true" />
}
