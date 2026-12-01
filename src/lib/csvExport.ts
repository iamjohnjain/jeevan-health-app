/**
 * CSV export of everything the user has logged — one file per table so each
 * opens cleanly in Excel / Numbers / Google Sheets.
 */
import { getDB } from '../db'
import { getMetabolismState } from '../db/metabolismStore'

const LB_PER_KG = 2.20462

/** RFC 4180 field: quote when needed, double inner quotes, and neutralise
    spreadsheet formula injection (cells starting with = + - @). */
export function csvField(v: unknown): string {
  if (v == null) return ''
  let s = typeof v === 'number' ? (Number.isFinite(v) ? String(+v.toFixed(2)) : '') : String(v)
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map(r => r.map(csvField).join(',')).join('\r\n') + '\r\n'
}

export interface CsvFile { filename: string; content: string; rows: number }

export async function buildCsvExport(today: string): Promise<CsvFile[]> {
  const db = await getDB()
  const [meals, logs, workouts, metrics] = await Promise.all([
    db.getAll('nutrition_entries'),
    db.getAll('daily_logs'),
    db.getAll('workouts'),
    db.getAll('health_metrics'),
  ])
  const real = metrics.filter(m => m.dataMode !== 'mock')
  const byDate = <T extends { date: string }>(a: T[]) => [...a].sort((x, y) => x.date.localeCompare(y.date))

  // Meals
  const mealRows = byDate(meals).map(m => [m.date, m.mealType, m.food, m.calories, m.proteinG, m.carbsG, m.fatG, m.quantity, m.notes])

  // Workouts — one row per set
  const setRows: unknown[][] = []
  for (const w of byDate(workouts)) {
    for (const e of w.exercises ?? []) {
      if (e.isBreak) continue
      e.sets.forEach((s, i) => setRows.push([
        w.date, w.title, w.type, w.durationMin, e.name, e.equipment ?? s.equipment, i + 1,
        s.weightLbs, s.reps, s.rpe, s.isWarmup ? 'yes' : '', s.e1rm, s.isPR ? 'yes' : '', s.note, e.notes,
      ]))
    }
    for (const c of w.cardioEntries ?? []) {
      setRows.push([w.date, w.title, 'cardio', c.durationMin, c.type, '', '', '', '', '', '', '', '', c.distanceKm != null ? `${c.distanceKm} km` : '', c.calories != null ? `${c.calories} kcal` : ''])
    }
  }

  // Weight — manual log first, then Apple Health / scale readings
  const weightRows: unknown[][] = []
  for (const l of logs) if (l.weightKg) weightRows.push([l.date, l.weightKg * LB_PER_KG, l.weightKg, 'Manual log'])
  const manualDates = new Set(logs.filter(l => l.weightKg).map(l => l.date))
  for (const m of real) {
    if (m.type === 'weight' && !manualDates.has(m.date)) {
      const kg = Number(m.value)
      weightRows.push([m.date, kg * LB_PER_KG, kg, m.sourceName ?? 'Apple Health'])
    }
  }
  weightRows.sort((a, b) => String(a[0]).localeCompare(String(b[0])))

  // Daily summary — the sheet for spotting trends at a glance
  const days = new Map<string, { kcal: number; p: number; c: number; f: number }>()
  for (const m of meals) {
    const d = days.get(m.date) ?? { kcal: 0, p: 0, c: 0, f: 0 }
    d.kcal += m.calories || 0; d.p += m.proteinG || 0; d.c += m.carbsG || 0; d.f += m.fatG || 0
    days.set(m.date, d)
  }
  const metricOn = (type: string) => new Map(real.filter(m => m.type === type).map(m => [m.date, Number(m.value)]))
  const steps = metricOn('steps'), sleep = metricOn('sleepHours'), rhr = metricOn('restingHeartRate'), bf = metricOn('bodyFatPct')
  const weightByDate = new Map(weightRows.map(r => [String(r[0]), Number(r[1])]))
  const workoutDays = new Map<string, string[]>()
  for (const w of workouts) workoutDays.set(w.date, [...(workoutDays.get(w.date) ?? []), w.title])
  const logByDate = new Map(logs.map(l => [l.date, l]))
  const allDates = [...new Set([...days.keys(), ...weightByDate.keys(), ...steps.keys(), ...workoutDays.keys(), ...logByDate.keys()])].sort()
  const summaryRows = allDates.map(d => {
    const n = days.get(d)
    const l = logByDate.get(d)
    return [d, n?.kcal ?? l?.caloriesIn, n?.p ?? l?.proteinG, n?.c ?? l?.carbsG, n?.f ?? l?.fatG,
      weightByDate.get(d), bf.get(d), steps.get(d), sleep.get(d) ?? l?.sleepHours, rhr.get(d), (workoutDays.get(d) ?? []).join(' + '), l?.waterMl]
  })

  // Apple Health raw
  const healthRows = byDate(real).map(m => [m.date, m.type, m.value, m.unit, m.sourceName ?? m.sourceId])

  const stamp = today
  const files: CsvFile[] = [
    { filename: `Jeevan Daily Summary ${stamp}.csv`, rows: summaryRows.length, content: toCsv(
      ['Date', 'Calories', 'Protein (g)', 'Carbs (g)', 'Fat (g)', 'Weight (lb)', 'Body fat (%)', 'Steps', 'Sleep (h)', 'Resting HR', 'Workouts', 'Water (ml)'], summaryRows) },
    { filename: `Jeevan Meals ${stamp}.csv`, rows: mealRows.length, content: toCsv(
      ['Date', 'Meal', 'Food', 'Calories', 'Protein (g)', 'Carbs (g)', 'Fat (g)', 'Quantity', 'Notes'], mealRows) },
    { filename: `Jeevan Workouts ${stamp}.csv`, rows: setRows.length, content: toCsv(
      ['Date', 'Workout', 'Type', 'Duration (min)', 'Exercise', 'Equipment', 'Set', 'Weight (lb)', 'Reps', 'RPE', 'Warm-up', 'Est. 1RM (lb)', 'PR', 'Set note', 'Exercise notes'], setRows) },
    { filename: `Jeevan Weight ${stamp}.csv`, rows: weightRows.length, content: toCsv(
      ['Date', 'Weight (lb)', 'Weight (kg)', 'Source'], weightRows) },
    { filename: `Jeevan Apple Health ${stamp}.csv`, rows: healthRows.length, content: toCsv(
      ['Date', 'Metric', 'Value', 'Unit', 'Source'], healthRows) },
  ]

  const ms = await getMetabolismState()
  if (ms.calibration) {
    const c = ms.calibration
    files.push({ filename: `Jeevan Metabolism ${stamp}.csv`, rows: 1, content: toCsv(
      ['Measured on', 'Measured burn (kcal/day)', 'Equation estimate (kcal/day)', 'Avg intake (kcal/day)', 'Weight trend (lb/week)', 'Days logged', 'Weigh-ins', 'Confidence'],
      [[c.measuredAt, c.tdee, c.equationTdee, c.avgIntake, c.trendLbsPerWeek, c.loggedDays, c.weighIns, c.confidence]]) })
  }
  return files.filter(f => f.rows > 0)
}

const toBase64 = (s: string) => btoa(unescape(encodeURIComponent(s)))

/** iOS app: native share sheet (Files, AirDrop, Mail…). Browser: downloads. */
export function deliverFiles(files: CsvFile[]): 'native' | 'download' {
  const w = window as unknown as { __jeevanNativeApp?: boolean; webkit?: { messageHandlers?: { jeevanNative?: { postMessage: (m: unknown) => void } } } }
  const bridge = w.webkit?.messageHandlers?.jeevanNative
  if (bridge && w.__jeevanNativeApp) {
    bridge.postMessage({ type: 'shareFiles', files: files.map(f => ({ filename: f.filename, mimeType: 'text/csv', base64: toBase64('﻿' + f.content) })) })
    return 'native'
  }
  for (const f of files) {
    // BOM so Excel reads UTF-8 (food names with accents) correctly
    const url = URL.createObjectURL(new Blob(['﻿' + f.content], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url; a.download = f.filename
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
  return 'download'
}
