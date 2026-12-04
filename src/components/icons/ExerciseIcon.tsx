import type { ReactNode } from 'react'
import { BicepsFlexed, Dumbbell } from 'lucide-react'
import CardioIcon from './CardioIcon'

// Movement pictograms for the exercise list — one per lift, drawn on the
// 24px grid with 2px round strokes so they sit beside the Lucide icons.
// Specific lifts (front squat, chin-up, hammer curl…) are matched before the
// general movement patterns, so lifts in the library don't share a picture.

type Kind =
  | 'deadlift' | 'rdl' | 'hipthrust' | 'squat' | 'frontsquat' | 'legpress' | 'bulgarian'
  | 'bench' | 'incline' | 'dips' | 'press' | 'seatedpress' | 'pulldown' | 'pullup' | 'chinup'
  | 'row' | 'dbrow' | 'cablerow' | 'facepull' | 'fly' | 'reardelt' | 'raise'
  | 'legext' | 'legcurl' | 'lunge' | 'boxjump' | 'jumpsquat' | 'calf'
  | 'core' | 'plank' | 'abwheel' | 'hanging' | 'curl' | 'hammer' | 'triceps'
  | 'run' | 'bike' | 'swim' | 'other'

const RULES: [RegExp, Kind][] = [
  [/romanian|\brdl\b|stiff[- ]?leg|good ?morning/i, 'rdl'],
  [/hip thrust|glute bridge|\bbridge\b/i, 'hipthrust'],
  [/dead ?lift/i, 'deadlift'],
  [/leg ?ext/i, 'legext'],
  [/leg ?curl|hamstring curl/i, 'legcurl'],
  [/box jump|depth jump|step[- ]?up jump/i, 'boxjump'],
  [/jump squat|squat jump|tuck jump|broad jump|plyo|bound|skater jump/i, 'jumpsquat'],
  [/bulgarian|rear[- ]foot/i, 'bulgarian'],
  [/lunge|split squat|step ?up/i, 'lunge'],
  [/calf/i, 'calf'],
  [/front squat|goblet/i, 'frontsquat'],
  [/leg press|hack squat|sled/i, 'legpress'],
  [/squat/i, 'squat'],
  [/incline/i, 'incline'],
  [/\bdips?\b/i, 'dips'],
  [/bench|chest press|push[- ]?ups?/i, 'bench'],
  [/rear delt|reverse fly/i, 'reardelt'],
  [/fly|flye|pec deck|crossover/i, 'fly'],
  [/seated|shoulder press|arnold|db press|dumbbell press/i, 'seatedpress'],
  [/overhead|ohp|military|push press/i, 'press'],
  [/lateral|front raise|upright row/i, 'raise'],
  [/chin[- ]?ups?/i, 'chinup'],
  [/pull[- ]?ups?|muscle[- ]?up/i, 'pullup'],
  [/pull[- ]?down|\blat\b/i, 'pulldown'],
  [/face ?pull/i, 'facepull'],
  [/dumbbell row|db row|one[- ]arm row|single[- ]arm row|kroc/i, 'dbrow'],
  [/cable row|seated row|low row|machine row/i, 'cablerow'],
  [/row|pullover|shrug/i, 'row'],
  [/tricep|skull|push ?down|kickback/i, 'triceps'],
  [/hammer/i, 'hammer'],
  [/curl/i, 'curl'],
  [/plank/i, 'plank'],
  [/ab wheel|roll[- ]?out/i, 'abwheel'],
  [/hanging|toes to bar|knee raise|leg raise/i, 'hanging'],
  [/crunch|\bab\b|\babs\b|sit ?up|core|russian/i, 'core'],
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
  // Hinge from the floor, big plates.
  deadlift: <><Head x={16} y={5} /><path d="M15 8 9.5 12.5M9.5 12.5l.5 8.5M13 10v6.5M4 17h16" /><path d="M4 15v4M20 15v4" /></>,
  // Soft-knee hinge, bar at the thighs.
  rdl: <><Head x={14.5} y={4.2} /><path d="M14 6.6 11 12M11 12l.8 4.5-.4 4.5M13 8.2l.2 5.2M8.5 13.8h9M9.5 12v3.6M16.5 12v3.6" /></>,
  // Shoulders on the bench, hips driving the bar up.
  hipthrust: <><Head x={4.6} y={12} /><path d="M2.5 15h5M5 15v5.5M6.8 13.2 13.5 11.5M13.5 11.5l4.5 1 .5 8M3 20.5h18" /><circle cx="13.5" cy="8.8" r="2.1" /></>,
  // Front view, bar across the back.
  squat: <><Head x={12} y={4.5} /><path d="M4 8.5h16M4 6.5v4M20 6.5v4M12 8.5l-1 5 4.5 2-1 5" /></>,
  // Side view, bar racked on the front of the shoulders.
  frontsquat: <><Head x={10.5} y={4.2} /><path d="M10.5 6.6V12.5M10.5 12.5l4.5 2-1.2 6M10.5 12.5 8 16.5l.8 4M10.6 8.4l3.4.4-.8-1.6" /><circle cx="15.6" cy="8.4" r="2.1" /></>,
  // Reclined on the sled, legs pressing the plate.
  legpress: <><Head x={6.4} y={9} /><path d="M3.5 20.5 6 12.6M3.5 20.5h7M7.4 11.6 9.8 17.4M9.8 17.4l4.6-4.6 3.2 1.2M15.8 8.8l4 6.4" /></>,
  // Rear foot up on the bench.
  bulgarian: <><Head x={9} y={4.2} /><path d="M9 6.6v6M9 12.6l-2.5 3.6v4.3M9 12.6l3.6 3.6 3-1.4M3.5 20.5h9M14.5 14.8h6M16 14.8v5.7M19.5 14.8v5.7" /></>,
  // Flat bench press.
  bench: <><Head x={18.5} y={14} /><path d="M6 15.5h10M11 15.5V8M5 7.5h12M5 5.5v4M17 5.5v4M3 18.5h15M5 18.5v2.5M15 18.5v2.5" /></>,
  // Pressing from an inclined bench.
  incline: <><Head x={14.4} y={8.2} /><path d="M6 20.5 11 9M6 20.5h7.5M12.6 11.4 9.6 17.6M12.4 11.8 13.8 4.4M9.5 4h9M10.5 2.5v3M17.5 2.5v3" /></>,
  // Between parallel bars, elbows back.
  dips: <><Head x={12} y={4.4} /><path d="M12 6.8v6.4M12 8.4 9.2 9l-.6 2.6M12 8.4l2.8.6.6 2.6M12 13.2l.6 3.6-2.2 2.2M3.5 11.6h6M14.5 11.6h6M5 11.6v9M19 11.6v9" /></>,
  // Standing barbell overhead press.
  press: <><Head x={12} y={8} /><path d="M12 10.5v5M12 15.5 10 21M12 15.5l2 5.5M12 11 7.5 4.5M12 11l4.5-6.5M4.5 4h15M4.5 2.5v3M19.5 2.5v3" /></>,
  // Seated, dumbbells overhead.
  seatedpress: <><Head x={12} y={7.4} /><path d="M12 9.8v5.4M12 15.2h4.5l.5 5M12 11.2 8.4 9.8V5.6M12 11.2l3.6-1.4V5.6M7 5.4h2.8M14.2 5.4H17M6.5 18h8M8 18v3" /></>,
  // Seated, pulling the cable bar down.
  pulldown: <><Head x={10.5} y={9.4} /><path d="M3.5 3.5h14M10.5 11.8v4.6M10.5 16.4h5v4.6M10.5 12.3 6.4 3.5M10.5 12.3l4.1-8.8M6.5 18h5M10.5 1v2.5" /></>,
  // Hanging from the bar, wide grip.
  pullup: <><Head x={12} y={7.4} /><path d="M3.5 3h17M7.5 3l2.6 6.4M16.5 3l-2.6 6.4M12 9.8v5.4M12 15.2l-1 5.6M12 15.2l1 5.6" /></>,
  // Chin over the bar, close grip.
  chinup: <><Head x={12} y={3.4} /><path d="M4 6.2h16M10 6.2 8.6 9.8 11 10.4M14 6.2l1.4 3.6-2.4.6M12 6v9M12 15l2 3-2.2 2.6" /></>,
  // Bent over, barbell to the waist.
  row: <><Head x={18.5} y={6} /><path d="M17 8.5 9 11.5M9 11.5v9M14.5 9.5 15 15M10 15.5h9M10 14v3M19 14v3" /></>,
  // One hand and knee on the bench, dumbbell up.
  dbrow: <><Head x={4.6} y={8.6} /><path d="M6.4 9.8h8M7 9.8v5.2M14.4 9.8 12 15M14.4 9.8l3 5.6v5.1M11 9.8l1.2 3.2M10.4 13.2h3.6M3 15h11M4.5 15v5.5M12.5 15v5.5" /></>,
  // Seated, pulling the handle to the waist.
  cablerow: <><Head x={6.4} y={6.4} /><path d="M7 8.8 8.4 14.6M8.4 14.6h8.6M7.6 10.4l4 1.4M11.6 11.8 20 11.4M18 13v4.6M3 19h12" /><circle cx="20.6" cy="11.4" r="1" /></>,
  // Rope from the high pulley to the face.
  facepull: <><Head x={8} y={5} /><path d="M8 7.4v6.6M8 14l-1.4 7M8 14l2.4 7M8.2 8.8l3.4-1.2-1.4-2.4M11 5.2l8.4-1M3.5 21h10" /><circle cx="20.4" cy="4.1" r="1.1" /></>,
  // Standing chest fly.
  fly: <><Head x={12} y={4.5} /><path d="M12 7v7M12 14l-2 7M12 14l2 7M12 9c-2.5 0-5 1.5-7 4M12 9c2.5 0 5 1.5 7 4" /></>,
  // Bent forward, dumbbells sweeping out.
  reardelt: <><Head x={12} y={8.6} /><path d="M12 10.8v3.4M12 14.2l-2.4 6.8M12 14.2l2.4 6.8M12 11.6 6.4 14.4M12 11.6l5.6 2.8M4.6 13.2l2.6 2.6M19.4 13.2l-2.6 2.6" /></>,
  // Arms straight out to the sides.
  raise: <><Head x={12} y={4.5} /><path d="M12 7v7M12 14l-2 7M12 14l2 7M12 8.5H4.5M12 8.5h7.5M4 6.5v4M20 6.5v4" /></>,
  legext: <><Head x={7} y={4.5} /><path d="M7 7v7M7 14h7M14 14l5-4M4 16.5h11M5 16.5V21M13 16.5V21" /><circle cx="19.5" cy="9.5" r="1.3" /></>,
  legcurl: <><Head x={4} y={11} /><path d="M6 13h9M15 13l3-6M3 16h15M5 16v4M16 16v4" /><circle cx="18.5" cy="6" r="1.3" /></>,
  lunge: <><Head x={11} y={4} /><path d="M11 6.5v6M11 12.5l5 2v6M11 12.5l-4 4.5-3 3.5M11 8.5 8 11M11 8.5l3 2.5" /></>,
  // Arc onto the box.
  boxjump: <><Head x={16.6} y={3.6} /><path d="M16.6 6v4.6M16.6 10.6l-1.8 1.4.4 1.5M16.6 10.6l1.8 1.4-.4 1.5M16.6 7.4l3 1.2M16.6 7.4l-3 1.2M12.5 21v-7.5H21V21M3 21c.8-5 3.4-8.4 7-9.6" /></>,
  // Exploding up out of the squat.
  jumpsquat: <><Head x={12} y={3.6} /><path d="M12 6v5.5M12 7.6 8.6 10.6M12 7.6l3.4 3M12 11.5 9.6 14l1 3M12 11.5l2.4 2.5-1 3M7.5 21h3M13.5 21h3" /></>,
  // Lower leg rising onto the toes.
  calf: <><path d="M10 3v9.5c0 1.6-.6 3-1.6 4.2L7 18.5h6.5M17.5 15V6M15 8.5 17.5 6 20 8.5M4 21h16" /></>,
  // Sit-up on the floor.
  core: <><Head x={6} y={9} /><path d="M7.5 11 12 15M12 15h7M12 15l-1.5 4.5M19 15l1 4M3 20h18" /></>,
  // Straight line on the forearms.
  plank: <><Head x={18.6} y={10.8} /><path d="M16.8 12.4 5 16.4M5 16.4 4 19M16.2 12.6v6.2h3.4M3 19h18" /></>,
  // Kneeling rollout to the wheel.
  abwheel: <><Head x={14.6} y={11.2} /><path d="M5.4 19.6 8.6 15.4M8.6 15.4h4.6M13 13.2l3.2 4M3 20.5h18" /><circle cx="17.4" cy="18.4" r="1.9" /></>,
  // Hanging from the bar, legs raised level.
  hanging: <><Head x={12} y={6.8} /><path d="M4 3h16M9.6 3l1.4 5.4M14.4 3 13 8.4M12 9.2V14M12 14h7.6" /></>,
  // Dumbbell held upright through the curl.
  hammer: <><path d="M6 21v-7.5l5.5-5M13.6 4.5v8M11.8 4.5h3.6M11.8 12.5h3.6" /></>,
  triceps: <><path d="M8 3v8.5a3.5 3.5 0 0 0 7 0V9" /><path d="M15 9V3M12 20v-5M9.5 20h5" /></>,
}

export default function ExerciseIcon({ name, size = 18 }: { name: string; size?: number }) {
  const kind = exerciseKind(name)
  if (kind === 'curl') return <BicepsFlexed size={size} />
  // Cardio names share the cardio pictograms, so a run looks the same
  // everywhere it appears.
  if (kind === 'run' || kind === 'bike' || kind === 'swim') return <CardioIcon type={name} size={size} />
  const body = PATHS[kind]
  if (!body) return <Dumbbell size={size} />
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {body}
    </svg>
  )
}
