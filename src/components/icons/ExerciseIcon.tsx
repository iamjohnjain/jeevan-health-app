import type { ReactNode } from 'react'
import { BicepsFlexed, Bike, Dumbbell, Footprints, Waves } from 'lucide-react'

// Movement pictograms for the exercise list — one per lift pattern, drawn on
// the 24px grid with 2px round strokes so they sit beside the Lucide icons.

type Kind =
  | 'deadlift' | 'squat' | 'bench' | 'press' | 'pulldown' | 'row' | 'fly' | 'raise'
  | 'legext' | 'legcurl' | 'lunge' | 'core' | 'curl' | 'triceps' | 'run' | 'bike' | 'swim' | 'other'

const RULES: [RegExp, Kind][] = [
  [/dead ?lift|rdl|romanian|good ?morning|hip thrust|glute bridge/i, 'deadlift'],
  [/leg ?ext/i, 'legext'],
  [/leg ?curl|hamstring curl/i, 'legcurl'],
  [/squat|leg press|hack/i, 'squat'],
  [/lunge|split squat|step ?up/i, 'lunge'],
  [/bench|chest press|push ?up|dip/i, 'bench'],
  [/fly|flye|pec deck|crossover/i, 'fly'],
  [/overhead|ohp|shoulder press|military|arnold/i, 'press'],
  [/lateral|front raise|rear delt|upright row/i, 'raise'],
  [/pull ?down|pull ?up|chin ?up|lat /i, 'pulldown'],
  [/row|pullover|shrug/i, 'row'],
  [/tricep|skull|push ?down|kickback/i, 'triceps'],
  [/curl/i, 'curl'],
  [/crunch|plank|ab |abs|sit ?up|core|leg raise|russian/i, 'core'],
  [/run|treadmill|walk|jog|sprint|stair/i, 'run'],
  [/bike|cycl|spin/i, 'bike'],
  [/swim|row(ing)? machine|erg/i, 'swim'],
]

export function exerciseKind(name: string): Kind {
  for (const [re, k] of RULES) if (re.test(name)) return k
  return 'other'
}

const Head = ({ x, y }: { x: number; y: number }) => <circle cx={x} cy={y} r="1.8" />

const PATHS: Partial<Record<Kind, ReactNode>> = {
  deadlift: <><Head x={16} y={5} /><path d="M15 8 9.5 12.5M9.5 12.5l.5 8.5M13 10v6.5M4 17h16" /><path d="M4 15v4M20 15v4" /></>,
  squat: <><Head x={12} y={4.5} /><path d="M4 8.5h16M4 6.5v4M20 6.5v4M12 8.5l-1 5 4.5 2-1 5" /></>,
  bench: <><Head x={18.5} y={14} /><path d="M6 15.5h10M11 15.5V8M5 7.5h12M5 5.5v4M17 5.5v4M3 18.5h15M5 18.5v2.5M15 18.5v2.5" /></>,
  press: <><Head x={12} y={8} /><path d="M12 10.5v5M12 15.5 10 21M12 15.5l2 5.5M12 11 7.5 4.5M12 11l4.5-6.5M4.5 4h15M4.5 2.5v3M19.5 2.5v3" /></>,
  pulldown: <><Head x={12} y={9.5} /><path d="M3.5 3.5h17M12 12v5M12 17l-2 4M12 17l2 4M12 12.5 7.5 3.5M12 12.5l4.5-9" /></>,
  row: <><Head x={18.5} y={6} /><path d="M17 8.5 9 11.5M9 11.5v9M14.5 9.5 15 15M10 15.5h9M10 14v3M19 14v3" /></>,
  fly: <><Head x={12} y={4.5} /><path d="M12 7v7M12 14l-2 7M12 14l2 7M12 9c-2.5 0-5 1.5-7 4M12 9c2.5 0 5 1.5 7 4" /></>,
  raise: <><Head x={12} y={4.5} /><path d="M12 7v7M12 14l-2 7M12 14l2 7M12 8.5H4.5M12 8.5h7.5M4 6.5v4M20 6.5v4" /></>,
  legext: <><Head x={7} y={4.5} /><path d="M7 7v7M7 14h7M14 14l5-4M4 16.5h11M5 16.5V21M13 16.5V21" /><circle cx="19.5" cy="9.5" r="1.3" /></>,
  legcurl: <><Head x={4} y={11} /><path d="M6 13h9M15 13l3-6M3 16h15M5 16v4M16 16v4" /><circle cx="18.5" cy="6" r="1.3" /></>,
  lunge: <><Head x={11} y={4} /><path d="M11 6.5v6M11 12.5l5 2v6M11 12.5l-4 4.5-3 3.5M11 8.5 8 11M11 8.5l3 2.5" /></>,
  core: <><Head x={6} y={9} /><path d="M7.5 11 12 15M12 15h7M12 15l-1.5 4.5M19 15l1 4M3 20h18" /></>,
  triceps: <><path d="M8 3v8.5a3.5 3.5 0 0 0 7 0V9" /><path d="M15 9V3M12 20v-5M9.5 20h5" /></>,
}

export default function ExerciseIcon({ name, size = 18 }: { name: string; size?: number }) {
  const kind = exerciseKind(name)
  if (kind === 'curl') return <BicepsFlexed size={size} />
  if (kind === 'run') return <Footprints size={size} />
  if (kind === 'bike') return <Bike size={size} />
  if (kind === 'swim') return <Waves size={size} />
  const body = PATHS[kind]
  if (!body) return <Dumbbell size={size} />
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {body}
    </svg>
  )
}
