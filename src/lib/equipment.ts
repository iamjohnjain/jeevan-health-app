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
