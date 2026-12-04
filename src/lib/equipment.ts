export type EquipmentId = 'barbell' | 'dumbbell' | 'machine' | 'cable' | 'smith' | 'bodyweight'

export const EQUIPMENT_LABEL: Record<EquipmentId, string> = {
  barbell: 'Barbell', dumbbell: 'Dumbbell', machine: 'Machine', cable: 'Cable', smith: 'Smith', bodyweight: 'Bodyweight',
}

// Most specific first: "Smith Machine Squat" is smith, "Cable Fly" is cable.
const RULES: [EquipmentId, RegExp][] = [
  ['smith',      /\bsmith\b/i],
  ['cable',      /\b(cable|pulldown|pull-down|face pull|pushdown|push-down|crossover|tricep rope|rope)\b/i],
  ['dumbbell',   /\b(dumbbell|db|goblet|kettlebell|kb|hammer curl|lateral raise|arnold|concentration|fly|flye)\b/i],
  ['machine',    /\b(machine|leg press|leg extension|leg curl|hack squat|pec deck|chest press|shoulder press machine|seated row machine|hip thrust machine|calf raise machine|selectorized|assisted)\b/i],
  ['bodyweight', /\b(push-?ups?|pull-?ups?|chin-?ups?|dips?|plank|sit-?ups?|crunch(es)?|burpees?|lunges? \(bw\)|bodyweight|bw|air squat|pistol|muscle-?ups?|hanging|l-sit|mountain climbers?)\b/i],
  ['barbell',    /\b(barbell|bb|deadlift|bench press|back squat|front squat|squat|overhead press|ohp|military press|bent[- ]over row|pendlay|clean|snatch|jerk|good morning|hip thrust|rdl|romanian)\b/i],
]

/** Guess the equipment from an exercise's name; undefined when nothing fits. */
export function inferEquipment(name: string): EquipmentId | undefined {
  const n = name.trim()
  if (!n) return undefined
  for (const [id, re] of RULES) if (re.test(n)) return id
  return undefined
}

// Words in an exercise name that only say WHICH equipment, not WHAT lift.
const EXPLICIT: [EquipmentId, RegExp][] = [
  ['smith',      /\bsmith(\s+machine)?\b/i],
  ['cable',      /\bcable\b/i],
  ['dumbbell',   /\b(dumbbells?|db)\b/i],
  ['machine',    /\bmachine\b/i],
  ['barbell',    /\b(barbell|bb)\b/i],
  ['bodyweight', /\b(bodyweight|bw)\b/i],
]

/** Equipment named outright in the title ("… DB", "(Smith)", "Barbell …"). */
export function explicitEquipment(name: string): EquipmentId | undefined {
  for (const [id, re] of EXPLICIT) if (re.test(name)) return id
  return undefined
}

/** The lift itself, with equipment words and brackets removed, so
    "Barbell Back Squat" and "Back Squat (Smith)" both become "Back Squat". */
export function baseExerciseName(name: string): string {
  let n = name.replace(/[()[\]]/g, ' ')
  for (const [, re] of EXPLICIT) n = n.replace(new RegExp(re.source, 'gi'), ' ')
  n = n.replace(/\s*[-–—,]\s*$/, '').replace(/\s+/g, ' ').trim()
  return n ? n.replace(/\b\w/g, c => c.toUpperCase()) : name.trim()
}

/** Which equipment a logged set used: a chip the user tapped wins, then the
    title, then the exercise's saved default, then a guess from the lift. */
export function setEquipment(exName: string, exEq?: string, setEq?: string): string {
  return setEq || explicitEquipment(exName) || exEq || inferEquipment(exName) || 'other'
}
