import { useState, useEffect, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import {
  Plus, Trash2, X, UtensilsCrossed, Utensils, Check, ChevronLeft, ChevronRight,
  Calculator, MessageSquare, Mic, Loader2, Camera, Zap, Copy,
} from 'lucide-react'
import {
  parseMealDescription, refineMealDescription, analyzeMealPhoto, refineMealPhoto, refineOneItem, isAiMealParsingAvailable,
} from '../lib/aiMealParser'
import type { ParsedMealItem, Clarification, MealParseResult } from '../lib/aiMealParser'
import { decodeBarcodeFromImage, lookupBarcode } from '../lib/barcodeScan'
import { compressImageToDataUrl } from '../lib/imageUtils'
import {
  addNutritionEntry, deleteNutritionEntry, updateNutritionEntry,
  getEntriesForDate, getDailyTotals, getNutritionEntryCount, QUICK_FOODS,
  getCalorieHistory, getCurrentStreak, getLoggedDatesInList, getCustomFoods,
} from '../db/nutritionStore'
import type { NutritionEntry, CustomFood } from '../db/nutritionStore'
import type { ChartPoint } from '../db/timelineStore'
import { useNutritionSettings } from '../hooks/useNutritionSettings'
import { useScrollLock } from '../hooks/useScrollLock'
import { useSwipeToClose } from '../hooks/useSwipeToClose'
import { useVoiceDictation } from '../hooks/useVoiceDictation'
import TrendChart from '../components/TrendChart'
import WheelPicker from '../components/WheelPicker'
import LiveCamera from '../components/LiveCamera'
import VoiceListeningOverlay from '../components/VoiceListeningOverlay'
import { localDateStr, addLocalDays, kgToLbs } from '../data/config'
import { getProfile } from '../db/profileStore'
import { impliedRateLbsPerWeek, rebalanceMacros, type MacroGoals } from '../lib/nutritionMath'
import type { NutritionGoals, ProfileData } from '../db'
import { AnimatePresence } from 'motion/react'
import AnimatedOverlay from '../components/motion/AnimatedOverlay'
import AnimatedSheet from '../components/motion/AnimatedSheet'
import WeightGoalEditor from '../components/WeightGoalEditor'
// logStore removed — water logging retired
import MetabolismCard from '../components/MetabolismCard'
import { convertAmount, servingGramsFor } from '../lib/foodUnits'
import { useRingConfig, SCHEMES } from '../lib/ringConfig'
import { findMemoryMatch, rememberMeal, imageSignature, type FoodMemory } from '../lib/foodMemory'
import { milestoneToCelebrate, milestoneMessage } from '../lib/streaks'
import { getSetting, setSetting } from '../db/index'
import { useCalorieBudget } from '../hooks/useCalorieBudget'
import './NutritionPage.css'

function todayStr() { return localDateStr() }

/** Which standard meal (by label, case-insensitive) the current phone time
    suggests logging next — a gentle "you're probably here now" cue, not a
    hard rule, so a numbered/custom meal style just never matches anything. */
function currentMealPeriod(): string | null {
  const hour = new Date().getHours()
  if (hour >= 5 && hour < 11) return 'breakfast'
  if (hour >= 11 && hour < 15) return 'lunch'
  if (hour >= 17 && hour < 21) return 'dinner'
  return 'snack'
}

function offsetDateStr(dateStr: string, deltaDays: number): string {
  return addLocalDays(dateStr, deltaDays)
}

/** Guesses which meal slot to open into: morning → breakfast, midday → lunch,
    afternoon on → dinner. Only meaningful in the standard Breakfast/Lunch/
    Dinner/Snack setup — numbered meal-slot users (no "breakfast" id to key
    off) just get their first configured slot, same as before this existed. */
function suggestMealIdByTime(mealIds: string[]): string {
  if (!mealIds.includes('breakfast')) return mealIds[0]
  const hour = new Date().getHours()
  if (hour < 11) return 'breakfast'
  if (hour < 16) return 'lunch'
  return 'dinner'
}

function startOfWeek(dateStr: string): string {
  const d = new Date(dateStr + 'T12:00:00')
  d.setDate(d.getDate() - d.getDay())
  return localDateStr(d)
}

function weekDates(startStr: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addLocalDays(startStr, i))
}

// ─── Weekly streak bar ─────────────────────────────────────────────────────────

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

function WeekStreakBar({ dates, logged, today, streak, viewDate, onSelectDate }: {
  dates: string[]
  logged: Set<string>
  today: string
  streak: number
  viewDate: string
  onSelectDate: (d: string) => void
}) {
  return (
    <div className="week-streak-bar">
      <div className="week-streak-days">
        {dates.map((d, i) => {
          const isLogged = logged.has(d)
          const isToday  = d === today
          const isFuture = d > today
          const isViewed = d === viewDate
          return (
            <button
              key={d}
              className="week-streak-day"
              data-no-press-glow
              onClick={() => onSelectDate(d)}
              aria-label={d}
            >
              <span className="week-streak-letter">{DAY_LETTERS[i]}</span>
              <span className={`week-streak-dot-wrap ${isViewed ? 'week-streak-dot-wrap--viewed' : ''}`}>
                <span className={[
                  'week-streak-dot',
                  isLogged ? 'week-streak-dot--logged' : '',
                  isToday ? 'week-streak-dot--today' : '',
                  isFuture ? 'week-streak-dot--future' : '',
                ].filter(Boolean).join(' ')}>
                  {isLogged && <Check size={13} strokeWidth={3} />}
                </span>
              </span>
            </button>
          )
        })}
      </div>
      <div className="week-streak-divider" />
      <div className="week-streak-counter" title="Consecutive days logged">
        <span className="week-streak-icon-wrap">
          <Utensils size={15} className="week-streak-icon" />
        </span>
        <span className="week-streak-count">{streak}</span>
      </div>
    </div>
  )
}

/** Briefly flags "just reached 100%" the instant a ring/bar crosses into
    fully-filled, so the UI can play a one-shot glow pulse and then settle
    back to its normal rainbow look — never swapping to a different color
    (e.g. green) to mean "done," just a momentary highlight of the same
    gradient it already uses. */
function useGlowOnFill(pct: number): boolean {
  const [glowing, setGlowing] = useState(false)
  const prevFilled = useRef(pct >= 100)
  useEffect(() => {
    const filled = pct >= 100
    if (filled && !prevFilled.current) {
      setGlowing(true)
      const t = setTimeout(() => setGlowing(false), 1100)
      prevFilled.current = filled
      return () => clearTimeout(t)
    }
    prevFilled.current = filled
  }, [pct])
  return glowing
}

function MacroBar({ label, value, goal, color }: { label: string; value: number; goal: number; color: string }) {
  const pct = goal > 0 ? Math.min(100, Math.round(value / goal * 100)) : 0
  const glowing = useGlowOnFill(pct)
  if (goal <= 0) return null
  const remaining = Math.max(0, goal - value)
  return (
    <div className={`macro-bar ${glowing ? 'macro-bar--glow' : ''}`}>
      <div className="macro-bar-header">
        <span className="macro-bar-label">{label}</span>
        <span className="macro-bar-value">{Math.round(value)}<span className="macro-bar-goal">/{goal}</span></span>
      </div>
      <div className="macro-bar-track">
        <div className="macro-bar-fill" style={{ width: `${pct}%`, background: color }} />
      </div>
      <div className="macro-bar-remaining">{remaining} remaining</div>
    </div>
  )
}

// ─── Quantity: number + unit, both scrollable and directly typeable ──────────

const WEIGHT_UNITS = ['g', 'oz']
const COUNT_UNITS  = ['scoop', 'cup', 'tbsp', 'piece', 'slice', 'serving', 'bottle', 'can']
const QTY_UNITS    = [...WEIGHT_UNITS, ...COUNT_UNITS]

function numberValuesFor(unit: string): number[] {
  if (unit === 'g')  return Array.from({ length: 101 }, (_, i) => i * 5)    // 0,5,…,500
  if (unit === 'oz') return Array.from({ length: 65 },  (_, i) => +(i * 0.5).toFixed(1)) // 0,0.5,…,32
  return Array.from({ length: 21 }, (_, i) => i)                           // 0..20
}

function parseQuantity(q?: string): { num: number; unit: string } {
  if (!q) return { num: 100, unit: 'g' }
  const m = q.trim().match(/^([\d.]+)\s*([a-zA-Z]+)/)
  if (m) {
    const num = parseFloat(m[1])
    const unitRaw = m[2].toLowerCase()
    const unit = QTY_UNITS.find(u => unitRaw.startsWith(u)) ?? 'g'
    return { num: isNaN(num) ? 100 : num, unit }
  }
  return { num: 1, unit: 'serving' }
}

function QuantityPicker({ num, unit, onNumChange, onUnitChange }: {
  num: number
  unit: string
  onNumChange: (n: number) => void
  onUnitChange: (u: string) => void
}) {
  // Include the current amount (e.g. 158 g after converting 1 cup of rice)
  // so the wheel can sit on it instead of snapping to the nearest step.
  const base = numberValuesFor(unit)
  const numValues = base.includes(num) ? base : [...base, num].sort((a, b) => a - b)
  return (
    <div className="qty-picker">
      <div className="qty-picker-col">
        <input
          className="qty-picker-input"
          type="text" inputMode="decimal"
          value={num}
          onChange={e => { const n = parseFloat(e.target.value); onNumChange(isNaN(n) ? 0 : n) }}
          onFocus={e => e.target.select()}
        />
        <WheelPicker values={numValues} value={num} onChange={v => onNumChange(+v)} />
      </div>
      <div className="qty-picker-col">
        <span className="qty-picker-unit-label">{unit}</span>
        <WheelPicker values={QTY_UNITS} value={unit} onChange={v => onUnitChange(String(v))} />
      </div>
    </div>
  )
}

// ─── AI meal logging — shared pieces (describe / photo / quick log) ───────────

interface AiDraftItem extends ParsedMealItem {
  _key: string
  source?: 'barcode' | 'memory'
  /** Grams in "1 serving" of this item (fixed when first seen). */
  servingG?: number
}

const CONFIDENCE_LABEL: Record<ParsedMealItem['confidence'], string> = {
  high: 'Estimated',
  medium: 'Rough estimate',
  low: 'Low-confidence guess',
}

function draftItemsFrom(items: ParsedMealItem[]): AiDraftItem[] {
  return items.map((p, i) => ({
    ...p,
    servingG: (p as AiDraftItem).servingG ?? servingGramsFor(p.food, p.qtyNum, p.qtyUnit),
    _key: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
  }))
}

/** Applies an edit to one review-card item. A quantity-only change (the
    number, not the unit) scales all four macros proportionally from the
    item's current values — so bumping "1 cup" to "2 cups" doubles calories
    automatically instead of leaving stale numbers the user has to redo by
    hand. Editing a macro directly, or changing the unit, does NOT trigger
    scaling — those become the new reference point for the next quantity
    change, since there's no reliable way to convert between arbitrary units
    (a "slice" and a "g" of the same food aren't a fixed ratio). */
function patchDraftItem(item: AiDraftItem, patch: Partial<AiDraftItem>): AiDraftItem {
  // Unit change: convert the amount so it's the same food, same nutrition
  // (1 cup rice → 158 g). Macros are untouched.
  if (patch.qtyUnit && patch.qtyUnit !== item.qtyUnit && !('qtyNum' in patch)) {
    const servingG = item.servingG ?? servingGramsFor(item.food, item.qtyNum, item.qtyUnit)
    return { ...item, ...patch, servingG, qtyNum: convertAmount(item.food, item.qtyNum, item.qtyUnit, patch.qtyUnit, servingG) }
  }
  if ('qtyNum' in patch && patch.qtyNum != null && item.qtyNum > 0 && !('calories' in patch)) {
    const scale = patch.qtyNum / item.qtyNum
    return {
      ...item,
      ...patch,
      calories: Math.max(0, Math.round(item.calories * scale)),
      proteinG: Math.max(0, Math.round(item.proteinG * scale)),
      carbsG:   Math.max(0, Math.round(item.carbsG   * scale)),
      fatG:     Math.max(0, Math.round(item.fatG     * scale)),
    }
  }
  return { ...item, ...patch }
}

function numField(value: number, onChange: (n: number) => void) {
  return (
    <input type="text" inputMode="numeric" pattern="[0-9]*" value={value}
      onChange={e => onChange(+e.target.value.replace(/[^0-9]/g, '') || 0)}
      onFocus={e => e.target.select()} />
  )
}

/** One review card, with an expandable "add detail" refine field so a vague
    item (e.g. "Coffee with milk") can be pinned down ("oat milk, Starbucks
    grande") and re-estimated without starting over. */
function MealReviewCard({ item, onUpdate, onRemove, onRefine }: {
  item: AiDraftItem
  onUpdate: (patch: Partial<AiDraftItem>) => void
  onRemove: () => void
  onRefine: (detail: string) => Promise<void>
}) {
  const [refining, setRefining] = useState(false)
  const [detail, setDetail] = useState('')
  const [busy, setBusy] = useState(false)
  const { listening, phase: micPhase, stream: micStream, toggle: toggleListening, supported: speechCtor } = useVoiceDictation(
    t => setDetail(d => (d ? `${d} ${t}` : t))
  )

  async function submit() {
    if (!detail.trim() || busy) return
    setBusy(true)
    await onRefine(detail.trim())
    setBusy(false)
    setRefining(false)
    setDetail('')
  }

  return (
    <div className="ai-review-card">
      <div className="ai-review-card-top">
        <input className="ai-review-food-input" value={item.food}
          onChange={e => onUpdate({ food: e.target.value })} />
        <button className="ai-review-remove" onClick={onRemove} aria-label="Remove item">
          <X size={14} />
        </button>
      </div>
      <span className={`ai-confidence ${item.source === 'barcode' || item.source === 'memory' ? 'ai-confidence--barcode' : `ai-confidence--${item.confidence}`}`}>
        {item.source === 'barcode' ? 'Scanned from barcode' : item.source === 'memory' ? 'Your saved version' : CONFIDENCE_LABEL[item.confidence]}
      </span>

      <div className="custom-field custom-field--full">
        <label>Quantity</label>
        <QuantityPicker num={item.qtyNum} unit={item.qtyUnit}
          onNumChange={n => onUpdate({ qtyNum: n })}
          onUnitChange={u => onUpdate({ qtyUnit: u })} />
      </div>

      <div className="custom-fields-row">
        <div className="custom-field">
          <label>Calories</label>
          <div className="field-with-unit">
            {numField(item.calories, n => onUpdate({ calories: n }))}
            <span>cal</span>
          </div>
        </div>
        <div className="custom-field">
          <label>Protein</label>
          <div className="field-with-unit">
            {numField(item.proteinG, n => onUpdate({ proteinG: n }))}
            <span>g</span>
          </div>
        </div>
      </div>
      <div className="custom-fields-row">
        <div className="custom-field">
          <label>Carbs</label>
          <div className="field-with-unit">
            {numField(item.carbsG, n => onUpdate({ carbsG: n }))}
            <span>g</span>
          </div>
        </div>
        <div className="custom-field">
          <label>Fat</label>
          <div className="field-with-unit">
            {numField(item.fatG, n => onUpdate({ fatG: n }))}
            <span>g</span>
          </div>
        </div>
      </div>

      {!refining ? (
        <button className="ai-review-refine-toggle" onClick={() => setRefining(true)}>
          Not quite right? Specify exactly what it was
        </button>
      ) : (
        <div className="ai-clarify-custom">
          <input
            placeholder={`e.g. "oat milk", "no sugar", "from Starbucks"`}
            value={detail}
            onChange={e => setDetail(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') submit() }}
            disabled={busy}
            autoFocus
          />
          {speechCtor && (
            <button type="button" className={`ai-clarify-mic ${listening ? 'ai-mic-btn--active' : ''}`}
              onClick={toggleListening} aria-label={listening ? 'Stop dictating' : 'Dictate'} disabled={busy}>
              <Mic size={14} />
            </button>
          )}
          <button className="ai-clarify-send" onClick={submit} disabled={!detail.trim() || busy} aria-label="Re-estimate">
            {busy ? <Loader2 size={14} className="ai-spin" /> : <Check size={14} />}
          </button>
        </div>
      )}
      {listening && <VoiceListeningOverlay stream={micStream} phase={micPhase} onStop={toggleListening} />}
    </div>
  )
}

/** The editable best-guess item cards — shared by Describe and Photo tabs. */
function MealReviewList({ items, onUpdate, onRemove, onRefine }: {
  items: AiDraftItem[]
  onUpdate: (key: string, patch: Partial<AiDraftItem>) => void
  onRemove: (key: string) => void
  onRefine: (key: string, detail: string) => Promise<void>
}) {
  return (
    <div className="ai-review-list">
      {items.map(it => (
        <MealReviewCard
          key={it._key}
          item={it}
          onUpdate={patch => onUpdate(it._key, patch)}
          onRemove={() => onRemove(it._key)}
          onRefine={detail => onRefine(it._key, detail)}
        />
      ))}
    </div>
  )
}

/** The non-blocking follow-up question — tappable options plus a free-text/
    voice answer, shown alongside whatever best-guess items already exist.
    Never a dead end: the user can always just log the best guess as-is
    instead of answering. */
function ClarificationBlock({ clarification, onAnswer, busy }: {
  clarification: Clarification
  onAnswer: (answer: string) => void
  busy: boolean
}) {
  const [custom, setCustom] = useState('')
  const { listening, phase: micPhase, stream: micStream, toggle: toggleListening, supported: speechCtor } = useVoiceDictation(
    t => setCustom(c => (c ? `${c} ${t}` : t))
  )

  return (
    <div className="ai-clarify">
      <p className="ai-clarify-q">{clarification.question}</p>
      {clarification.options.length > 0 && (
        <div className="ai-clarify-options">
          {clarification.options.map(opt => (
            <button key={opt} className="ai-clarify-chip" onClick={() => onAnswer(opt)} disabled={busy}>{opt}</button>
          ))}
        </div>
      )}
      <div className="ai-clarify-custom">
        <input
          placeholder="Or type your own…"
          value={custom}
          onChange={e => setCustom(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && custom.trim()) onAnswer(custom.trim()) }}
          disabled={busy}
        />
        {speechCtor && (
          <button type="button" className={`ai-clarify-mic ${listening ? 'ai-mic-btn--active' : ''}`}
            onClick={toggleListening} aria-label={listening ? 'Stop dictating' : 'Dictate'} disabled={busy}>
            <Mic size={14} />
          </button>
        )}
        <button className="ai-clarify-send" onClick={() => custom.trim() && onAnswer(custom.trim())}
          disabled={!custom.trim() || busy} aria-label="Send answer">
          <Check size={14} />
        </button>
      </div>
      {listening && <VoiceListeningOverlay stream={micStream} phase={micPhase} onStop={toggleListening} />}
    </div>
  )
}

/** A soft, non-alarming note for the rare total-failure case — paired with
    a direct shortcut into manual entry rather than a dead-end error. */
function SoftNote({ note, onManual }: { note: string; onManual: () => void }) {
  return (
    <div className="ai-note">
      <p>{note}</p>
      <button className="ai-describe-back" onClick={onManual}>Add it manually instead</button>
    </div>
  )
}

// ─── Food memory (recognise a meal you've logged before) ───────────────────────

const FOOD_MEMORY_KEY = 'food-memory'

interface MemoryState { name: string; when: string; aiItems: AiDraftItem[] }

/** Swap an AI result for the user's own remembered version when it's clearly
    the same meal. Returns the items to show and, if matched, what to say. */
async function withMemory(aiItems: AiDraftItem[], sig?: string): Promise<{ items: AiDraftItem[]; matched: MemoryState | null }> {
  if (aiItems.length === 0 || aiItems.some(i => i.source === 'barcode')) return { items: aiItems, matched: null }
  const memories = await getSetting<FoodMemory[]>(FOOD_MEMORY_KEY, [])
  const hit = findMemoryMatch(memories, sig, aiItems.map(i => i.food))
  if (!hit) return { items: aiItems, matched: null }
  const items = draftItemsFrom(hit.memory.items.map(m => ({ ...m, confidence: 'high' as const })))
    .map(i => ({ ...i, source: 'memory' as const }))
  const when = new Date(hit.memory.lastUsed + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  return { items, matched: { name: hit.memory.items.map(i => i.food).join(' + '), when, aiItems } }
}

async function rememberLogged(items: AiDraftItem[], aiNames: string[], sig?: string) {
  if (items.length === 0 || items.some(i => i.source === 'barcode')) return
  const memories = await getSetting<FoodMemory[]>(FOOD_MEMORY_KEY, [])
  await setSetting(FOOD_MEMORY_KEY, rememberMeal(memories, {
    sig, aiNames: aiNames.length ? aiNames : items.map(i => i.food), lastUsed: localDateStr(),
    items: items.map(({ food, qtyNum, qtyUnit, calories, proteinG, carbsG, fatG, servingG }) => ({ food, qtyNum, qtyUnit, calories, proteinG, carbsG, fatG, servingG })),
  }))
}

function MemoryBanner({ m, onUndo }: { m: MemoryState; onUndo: () => void }) {
  return (
    <div className="ai-memory-banner">
      <span><strong>Looks like your {m.name}</strong> — filled in from {m.when}. Just adjust the amount for this time.</span>
      <button type="button" className="ai-describe-back" onClick={onUndo}>Not this — use new estimate</button>
    </div>
  )
}

// ─── Describe tab (free text / voice) ──────────────────────────────────────────

function AiMealTab({ onLogged, onFallbackToManual }: {
  onLogged: (items: { food: string; calories: number; proteinG: number; carbsG: number; fatG: number; quantity: string }[]) => void
  onFallbackToManual: () => void
}) {
  const [description, setDescription] = useState('')
  const [status, setStatus] = useState<'input' | 'loading'>('input')
  const [items, setItems] = useState<AiDraftItem[]>([])
  const [clarification, setClarification] = useState<Clarification | null>(null)
  const [note, setNote] = useState('')
  const [answering, setAnswering] = useState(false)
  const { listening, phase: micPhase, stream: micStream, toggle: toggleListening, supported: speechCtor } = useVoiceDictation(
    t => setDescription(d => (d ? `${d} ${t}` : t))
  )

  const [memory, setMemory] = useState<MemoryState | null>(null)
  const aiNamesRef = useRef<string[]>([])
  function applyResult(result: MealParseResult) {
    setItems(prev => (result.items.length > 0 ? draftItemsFrom(result.items) : prev))
    if (result.items.length > 0) {
      aiNamesRef.current = result.items.map(i => i.food)
      void withMemory(draftItemsFrom(result.items)).then(r => { if (r.matched) { setItems(r.items); setMemory(r.matched) } else setMemory(null) })
    }
    setClarification(result.clarification ?? null)
    // A genuinely-empty result (model found no food, no note set) must still
    // show *something* — otherwise the UI silently reverts to the input
    // screen with zero feedback, which reads as "nothing happened."
    setNote(result.items.length === 0 && !result.clarification
      ? (result.note || "Didn't catch any food in that — try describing it a bit differently.")
      : '')
  }

  async function handleEstimate() {
    if (!description.trim()) return
    setStatus('loading')
    const result = await parseMealDescription(description)
    applyResult(result)
    setStatus('input') // falls through to the items/clarification/note render below once items/clarification/note are set
  }

  async function handleAnswer(answer: string) {
    if (!clarification) return
    setAnswering(true)
    const result = await refineMealDescription(description, clarification.question, answer)
    applyResult(result)
    setAnswering(false)
  }

  function updateItem(key: string, patch: Partial<AiDraftItem>) {
    setItems(prev => prev.map(it => (it._key === key ? patchDraftItem(it, patch) : it)))
  }
  function removeItem(key: string) {
    setItems(prev => prev.filter(it => it._key !== key))
  }
  async function refineItem(key: string, detail: string) {
    const current = items.find(it => it._key === key)
    if (!current) return
    const refined = await refineOneItem(current, detail)
    if (refined) {
      setItems(prev => prev.map(it => (it._key === key ? { ...refined, _key: key } : it)))
    }
  }
  function reset() {
    setStatus('input'); setItems([]); setClarification(null); setNote(''); setDescription('')
  }

  const hasResult = items.length > 0 || clarification !== null || note !== ''

  if (!hasResult) {
    return (
      <div className="ai-describe">
        <p className="ai-describe-hint">
          Describe what you ate, in your own words — it'll split into separate items and estimate nutrition for each.
        </p>
        <div className="ai-describe-input-wrap">
          <textarea
            className="ai-describe-textarea"
            placeholder={`e.g. "4 slices of Costco pizza, a bottle of coke, and I drizzled 10g of olive oil on top"`}
            value={description}
            onChange={e => setDescription(e.target.value)}
            rows={4}
            disabled={status === 'loading'}
          />
          {speechCtor && (
            <button type="button" className={`ai-mic-btn ${listening ? 'ai-mic-btn--active' : ''}`}
              onClick={toggleListening} aria-label={listening ? 'Stop dictating' : 'Dictate'}>
              <Mic size={16} />
            </button>
          )}
        </div>
        <button className="ai-estimate-btn" onClick={handleEstimate} disabled={!description.trim() || status === 'loading'}>
          {status === 'loading'
            ? <><Loader2 size={15} className="ai-spin" /> Estimating…</>
            : <><Calculator size={15} /> Estimate Nutrition</>}
        </button>
        {listening && <VoiceListeningOverlay stream={micStream} phase={micPhase} onStop={toggleListening} />}
      </div>
    )
  }

  if (items.length === 0 && note) {
    return (
      <div className="ai-describe">
        <SoftNote note={note} onManual={onFallbackToManual} />
        <button className="ai-describe-back" onClick={reset}>Try Again</button>
      </div>
    )
  }

  return (
    <div className="ai-describe">
      <p className="ai-describe-hint">Estimated — review and adjust before logging.</p>
      {clarification && <ClarificationBlock clarification={clarification} onAnswer={handleAnswer} busy={answering} />}
      {items.length === 0 ? (
        <p className="ai-review-empty">Everything was removed. <button className="ai-describe-back" onClick={reset}>Start Over</button></p>
      ) : (
        <>
          {memory && <MemoryBanner m={memory} onUndo={() => { setItems(memory.aiItems); setMemory(null) }} />}
          <MealReviewList items={items} onUpdate={updateItem} onRemove={removeItem} onRefine={refineItem} />
          <div className="ai-review-actions">
            <button className="ai-describe-back" onClick={reset}>Start Over</button>
            <button className="add-modal-save" onClick={() => { void rememberLogged(items, aiNamesRef.current, undefined); onLogged(items.map(it => ({
              food: it.food, calories: it.calories, proteinG: it.proteinG, carbsG: it.carbsG, fatG: it.fatG,
              quantity: `${it.qtyNum} ${it.qtyUnit}`,
            }))) }}>
              <Check size={15} /> Log {items.length} {items.length === 1 ? 'Item' : 'Items'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

// ─── Photo tab (food photo / receipt / barcode, all through one button) ───────

function PhotoMealTab({ onLogged, onFallbackToManual, autoOpen }: {
  onLogged: (items: { food: string; calories: number; proteinG: number; carbsG: number; fatG: number; quantity: string }[]) => void
  onFallbackToManual: () => void
  autoOpen?: boolean
}) {
  const [showCamera, setShowCamera] = useState(false)
  const [status, setStatus] = useState<'idle' | 'scanning' | 'analyzing'>('idle')
  const [items, setItems] = useState<AiDraftItem[]>([])
  const [clarification, setClarification] = useState<Clarification | null>(null)
  const [note, setNote] = useState('')
  const [answering, setAnswering] = useState(false)
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const autoOpened = useRef(false)

  useEffect(() => {
    if (autoOpen && !autoOpened.current) {
      autoOpened.current = true
      setShowCamera(true)
    }
  }, [autoOpen])

  const [memory, setMemory] = useState<MemoryState | null>(null)
  const sigRef = useRef<string | undefined>(undefined)
  const aiNamesRef = useRef<string[]>([])
  function applyResult(result: MealParseResult) {
    setItems(prev => (result.items.length > 0 ? draftItemsFrom(result.items) : prev))
    if (result.items.length > 0) {
      aiNamesRef.current = result.items.map(i => i.food)
      void withMemory(draftItemsFrom(result.items), sigRef.current).then(r => { if (r.matched) { setItems(r.items); setMemory(r.matched) } else setMemory(null) })
    }
    setClarification(result.clarification ?? null)
    // Same reasoning as the Describe tab: a genuinely-empty result with no
    // note must still show something, not silently revert to "Take a Photo."
    setNote(result.items.length === 0 && !result.clarification
      ? (result.note || "Didn't spot any food in that photo — try again, or add it yourself below.")
      : '')
  }

  async function processImage(blob: Blob) {
    setShowCamera(false)
    setPreviewUrl(prev => { if (prev) URL.revokeObjectURL(prev); return URL.createObjectURL(blob) })
    setStatus('scanning')

    // 1. Try a local barcode/QR decode first — instant, free, no AI call needed.
    const barcode = await decodeBarcodeFromImage(blob)
    if (barcode) {
      const product = await lookupBarcode(barcode)
      if (product) {
        setItems([{
          _key: `${Date.now()}`,
          source: 'barcode',
          food: product.food,
          qtyNum: product.qtyNum, qtyUnit: product.qtyUnit,
          calories: product.calories, proteinG: product.proteinG, carbsG: product.carbsG, fatG: product.fatG,
          confidence: 'high',
        }])
        setStatus('idle')
        return
      }
      // Decoded a barcode but it's not in Open Food Facts — fall through to
      // vision AI, which might still recognize the product from the photo.
    }

    // 2. Vision AI — compress first to keep the payload small and the round-trip fast.
    setStatus('analyzing')
    sigRef.current = await imageSignature(blob)
    try {
      const dataUrl = await compressImageToDataUrl(blob)
      setImageDataUrl(dataUrl)
      const result = await analyzeMealPhoto(dataUrl)
      applyResult(result)
    } catch {
      setNote("Couldn't read that photo — add it yourself below.")
    }
    setStatus('idle')
  }

  async function handleAnswer(answer: string) {
    if (!clarification || !imageDataUrl) return
    setAnswering(true)
    const result = await refineMealPhoto(imageDataUrl, clarification.question, answer)
    applyResult(result)
    setAnswering(false)
  }

  function updateItem(key: string, patch: Partial<AiDraftItem>) {
    setItems(prev => prev.map(it => (it._key === key ? patchDraftItem(it, patch) : it)))
  }
  function removeItem(key: string) {
    setItems(prev => prev.filter(it => it._key !== key))
  }
  async function refineItem(key: string, detail: string) {
    const current = items.find(it => it._key === key)
    if (!current) return
    const refined = await refineOneItem(current, detail)
    if (refined) {
      setItems(prev => prev.map(it => (it._key === key ? { ...refined, _key: key } : it)))
    }
  }
  function reset() {
    setStatus('idle'); setItems([]); setClarification(null); setNote('')
    setMemory(null); sigRef.current = undefined
    setImageDataUrl(null)
    setPreviewUrl(prev => { if (prev) URL.revokeObjectURL(prev); return null })
  }

  const hasResult = items.length > 0 || clarification !== null || note !== ''
  const busy = status === 'scanning' || status === 'analyzing'

  const camera = showCamera && (
    <LiveCamera onCapture={processImage} onClose={() => setShowCamera(false)} />
  )

  if (!hasResult) {
    return (
      <div className="ai-describe">
        {camera}
        {previewUrl && <img src={previewUrl} alt="" className="ai-photo-preview" />}
        <p className="ai-describe-hint">
          Snap a photo of your food, a receipt, or a barcode — it figures out which and estimates nutrition.
        </p>
        <button className="ai-estimate-btn ai-photo-btn" onClick={() => setShowCamera(true)} disabled={busy}>
          {busy
            ? <><Loader2 size={15} className="ai-spin" /> {status === 'scanning' ? 'Checking for a barcode…' : 'Analyzing photo…'}</>
            : <><Camera size={16} /> Take a Photo</>}
        </button>
      </div>
    )
  }

  if (items.length === 0 && note) {
    return (
      <div className="ai-describe">
        {camera}
        <SoftNote note={note} onManual={onFallbackToManual} />
        <button className="ai-describe-back" onClick={() => { reset(); setShowCamera(true) }}>Try Another Photo</button>
      </div>
    )
  }

  return (
    <div className="ai-describe">
      {camera}
      <p className="ai-describe-hint">Estimated from your photo — review and adjust before logging.</p>
      {clarification && <ClarificationBlock clarification={clarification} onAnswer={handleAnswer} busy={answering} />}
      {items.length === 0 ? (
        <p className="ai-review-empty">Everything was removed. <button className="ai-describe-back" onClick={reset}>Start Over</button></p>
      ) : (
        <>
          {memory && <MemoryBanner m={memory} onUndo={() => { setItems(memory.aiItems); setMemory(null) }} />}
          <MealReviewList items={items} onUpdate={updateItem} onRemove={removeItem} onRefine={refineItem} />
          <div className="ai-review-actions">
            <button className="ai-describe-back" onClick={() => { reset(); setShowCamera(true) }}>Retake</button>
            <button className="add-modal-save" onClick={() => { void rememberLogged(items, aiNamesRef.current, sigRef.current); onLogged(items.map(it => ({
              food: it.food, calories: it.calories, proteinG: it.proteinG, carbsG: it.carbsG, fatG: it.fatG,
              quantity: `${it.qtyNum} ${it.qtyUnit}`,
            }))) }}>
              <Check size={15} /> Log {items.length} {items.length === 1 ? 'Item' : 'Items'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

// ─── Quick Log tab (manual numbers, no name required) ──────────────────────────

function QuickLogTab({ onLogged }: {
  onLogged: (item: { food: string; calories: number; proteinG: number; carbsG: number; fatG: number; quantity: string }) => void
}) {
  const [food,     setFood]     = useState('')
  const [calories, setCalories] = useState('')
  const [protein,  setProtein]  = useState('')
  const [carbs,    setCarbs]    = useState('')
  const [fat,      setFat]      = useState('')
  const [qtyNum,   setQtyNum]   = useState(1)
  const [qtyUnit,  setQtyUnit]  = useState('serving')

  function handleLog() {
    if (!calories) return
    onLogged({
      food: food.trim() || `Quick entry — ${calories} cal`,
      calories: +calories, proteinG: +protein || 0, carbsG: +carbs || 0, fatG: +fat || 0,
      quantity: `${qtyNum} ${qtyUnit}`,
    })
  }

  return (
    <div className="custom-form">
      <p className="ai-describe-hint">Just the numbers — no need to name it unless you want to.</p>
      <div className="custom-field custom-field--full">
        <label>Name (optional)</label>
        <input value={food} onChange={e => setFood(e.target.value)} placeholder="e.g. Leftovers" />
      </div>
      <div className="custom-field custom-field--full">
        <label>Quantity</label>
        <QuantityPicker num={qtyNum} unit={qtyUnit} onNumChange={setQtyNum} onUnitChange={u => { setQtyNum(n => convertAmount(food, n, qtyUnit, u)); setQtyUnit(u) }} />
      </div>
      <div className="custom-fields-row">
        <div className="custom-field">
          <label>Calories*</label>
          <div className="field-with-unit">
            <input autoFocus type="text" inputMode="numeric" pattern="[0-9]*" value={calories} placeholder="0"
              onChange={e => setCalories(e.target.value.replace(/[^0-9]/g, ''))}
              onFocus={e => e.target.select()} />
            <span>cal</span>
          </div>
        </div>
        <div className="custom-field">
          <label>Protein</label>
          <div className="field-with-unit">
            <input type="text" inputMode="numeric" pattern="[0-9]*" value={protein} placeholder="0"
              onChange={e => setProtein(e.target.value.replace(/[^0-9]/g, ''))}
              onFocus={e => e.target.select()} />
            <span>g</span>
          </div>
        </div>
      </div>
      <div className="custom-fields-row">
        <div className="custom-field">
          <label>Carbs</label>
          <div className="field-with-unit">
            <input type="text" inputMode="numeric" pattern="[0-9]*" value={carbs} placeholder="0"
              onChange={e => setCarbs(e.target.value.replace(/[^0-9]/g, ''))}
              onFocus={e => e.target.select()} />
            <span>g</span>
          </div>
        </div>
        <div className="custom-field">
          <label>Fat</label>
          <div className="field-with-unit">
            <input type="text" inputMode="numeric" pattern="[0-9]*" value={fat} placeholder="0"
              onChange={e => setFat(e.target.value.replace(/[^0-9]/g, ''))}
              onFocus={e => e.target.select()} />
            <span>g</span>
          </div>
        </div>
      </div>
      <button className="add-modal-save" onClick={handleLog} disabled={!calories}>
        <Check size={15} /> Log Entry
      </button>
    </div>
  )
}


// ─── Add / Edit Entry Modal ───────────────────────────────────────────────────

interface EntryModalProps {
  date: string
  mealIds: string[]
  mealLabels: string[]
  existing?: NutritionEntry
  defaultMealId?: string
  onClose: () => void
  onSaved: () => void
  /** Opens straight into the camera — used by the dashboard's "Snap Meal" quick action. */
  autoOpenPhoto?: boolean
}

function EntryModal({ date, mealIds, mealLabels, existing, defaultMealId, onClose, onSaved, autoOpenPhoto }: EntryModalProps) {
  const isEdit = !!existing
  const [tab,      setTab]      = useState<'quick' | 'custom' | 'ai' | 'photo' | 'quicklog'>(
    isEdit ? 'custom' : isAiMealParsingAvailable ? 'photo' : 'quick'
  )
  const [loggingAi, setLoggingAi] = useState(false)
  const [mealId,   setMealId]   = useState(existing?.mealType ?? defaultMealId ?? suggestMealIdByTime(mealIds))
  // Once the user explicitly picks a meal tab themselves, the <300-calorie
  // "assume Snack" auto-switch below backs off and respects their choice.
  const mealIdTouched = useRef(!!(existing?.mealType ?? defaultMealId))
  function chooseMealId(id: string) { mealIdTouched.current = true; setMealId(id) }
  const [food,     setFood]     = useState(existing?.food ?? '')
  const [calories, setCalories] = useState(existing ? String(existing.calories) : '')
  const [protein,  setProtein]  = useState(existing ? String(existing.proteinG) : '')
  const [carbs,    setCarbs]    = useState(existing?.carbsG != null ? String(existing.carbsG) : '')
  const [fat,      setFat]      = useState(existing?.fatG != null ? String(existing.fatG) : '')
  const initialQty = parseQuantity(existing?.quantity)
  const [qtyNum,   setQtyNum]   = useState(initialQty.num)
  const [qtyUnit,  setQtyUnit]  = useState(initialQty.unit)
  const servingGRef = useRef<number | null>(null)
  // Unit change converts the amount (same food, same nutrition).
  function handleQtyUnitChange(u: string) {
    if (u === qtyUnit) return
    const name = food || ''
    if (servingGRef.current == null) servingGRef.current = servingGramsFor(name, qtyNum, qtyUnit)
    setQtyNum(convertAmount(name, qtyNum, qtyUnit, u, servingGRef.current))
    setQtyUnit(u)
  }
  const [saving,   setSaving]   = useState(false)
  const [search,   setSearch]   = useState('')
  const [customFoods, setCustomFoods] = useState<CustomFood[]>([])

  useScrollLock()
  const swipe = useSwipeToClose(onClose)

  useEffect(() => { getCustomFoods().then(setCustomFoods) }, [])

  function fillFromQuick(q: { food: string; calories: number; proteinG: number; carbsG?: number; fatG?: number; quantity?: string }) {
    setFood(q.food); setCalories(String(q.calories))
    setProtein(String(q.proteinG)); setCarbs(q.carbsG != null ? String(q.carbsG) : '')
    setFat(q.fatG != null ? String(q.fatG) : '')
    const parsed = parseQuantity(q.quantity)
    setQtyNum(parsed.num); setQtyUnit(parsed.unit)
    servingGRef.current = null
    setTab('custom')
  }

  // If the user never explicitly picked a meal tab, a small (<300 cal) total
  // is assumed to be a snack rather than whatever the time-of-day guess was —
  // a banana at noon isn't "lunch." Respects an explicit tap on any meal tab.
  function resolveMealId(totalCalories: number): string {
    if (!mealIdTouched.current && mealIds.includes('snack') && totalCalories > 0 && totalCalories < 300) {
      return 'snack'
    }
    return mealId
  }

  // Mirrors patchDraftItem's rule: a quantity-NUMBER change scales all four
  // macros proportionally from whatever's currently entered, so edits made
  // from a unit change or a direct macro edit become the new baseline for
  // the next quantity change instead of being overwritten by it.
  function handleQtyNumChange(newNum: number) {
    if (qtyNum > 0 && newNum > 0 && newNum !== qtyNum) {
      const scale = newNum / qtyNum
      setCalories(c => c ? String(Math.max(0, Math.round(Number(c) * scale))) : c)
      setProtein(p => p ? String(Math.max(0, Math.round(Number(p) * scale))) : p)
      setCarbs(c => c ? String(Math.max(0, Math.round(Number(c) * scale))) : c)
      setFat(f => f ? String(Math.max(0, Math.round(Number(f) * scale))) : f)
    }
    setQtyNum(newNum)
  }

  async function handleSave() {
    if (!food || !calories || !protein) return
    setSaving(true)
    const data = {
      date, mealType: isEdit ? mealId : resolveMealId(+calories), food,
      calories: +calories, proteinG: +protein,
      carbsG: carbs ? +carbs : undefined,
      fatG: fat ? +fat : undefined,
      quantity: qtyNum > 0 ? `${qtyNum} ${qtyUnit}` : undefined,
    }
    if (isEdit && existing) {
      await updateNutritionEntry(existing.id, data)
    } else {
      await addNutritionEntry(data)
    }
    setSaving(false)
    onSaved()
    onClose()
  }

  async function handleLogAiItems(aiItems: { food: string; calories: number; proteinG: number; carbsG: number; fatG: number; quantity: string }[]) {
    setLoggingAi(true)
    const mealType = resolveMealId(aiItems.reduce((sum, it) => sum + it.calories, 0))
    for (const it of aiItems) {
      await addNutritionEntry({ date, mealType, ...it })
    }
    setLoggingAi(false)
    onSaved()
    onClose()
  }

  async function handleLogQuickItem(item: { food: string; calories: number; proteinG: number; carbsG: number; fatG: number; quantity: string }) {
    setLoggingAi(true)
    await addNutritionEntry({ date, mealType: resolveMealId(item.calories), ...item })
    setLoggingAi(false)
    onSaved()
    onClose()
  }

  function goToManualEntry() { setTab('quicklog') }

  const searchLower = search.trim().toLowerCase()
  const visibleCustom = customFoods.filter(f => !searchLower || f.food.toLowerCase().includes(searchLower))
  const visiblePresets = QUICK_FOODS.filter(f => !searchLower || f.food.toLowerCase().includes(searchLower))

  return createPortal(
    <div className="add-modal-overlay" onClick={onClose}>
      <div className="add-modal" onClick={e => e.stopPropagation()} style={swipe.style}>
        <div className="add-modal-header" {...swipe.handlers}>
          <div className="add-modal-grabber" />
          <h2>{isEdit ? 'Edit Food' : 'Add Food'}</h2>
          <button className="add-modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>

        <div className="add-modal-meal-tabs">
          {mealIds.map((id, i) => (
            <button key={id} className={`meal-tab ${mealId === id ? 'active' : ''}`} onClick={() => chooseMealId(id)}>
              {mealLabels[i] ?? id}
            </button>
          ))}
        </div>

        {!isEdit && (
          <div className="add-modal-tabs">
            {isAiMealParsingAvailable && (
              <button className={tab === 'photo' ? 'active' : ''} onClick={() => setTab('photo')}>
                <Camera size={13} /> Photo
              </button>
            )}
            {isAiMealParsingAvailable && (
              <button className={tab === 'ai' ? 'active' : ''} onClick={() => setTab('ai')}>
                <MessageSquare size={13} /> Describe
              </button>
            )}
            <button className={tab === 'quick' ? 'active' : ''} onClick={() => setTab('quick')}>History Log</button>
            <button className={tab === 'quicklog' ? 'active' : ''} onClick={() => setTab('quicklog')}>
              <Zap size={13} /> Quick Log
            </button>
          </div>
        )}

        <div className="add-modal-body">
          {loggingAi ? (
            <div className="ai-logging"><Loader2 size={18} className="ai-spin" /> Logging…</div>
          ) : tab === 'photo' ? (
            <PhotoMealTab onLogged={handleLogAiItems} onFallbackToManual={goToManualEntry} autoOpen={autoOpenPhoto} />
          ) : tab === 'ai' ? (
            <AiMealTab onLogged={handleLogAiItems} onFallbackToManual={goToManualEntry} />
          ) : tab === 'quicklog' ? (
            <QuickLogTab onLogged={handleLogQuickItem} />
          ) : tab === 'quick' ? (
            <>
              <input
                className="quick-food-search"
                type="search"
                placeholder="Search foods…"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              <div className="quick-foods">
                {visibleCustom.map((q, i) => (
                  <button key={`custom-${i}`} className="quick-food-btn" onClick={() => fillFromQuick(q)}>
                    <div className="quick-food-name-row">
                      <span className="quick-food-name">{q.food}</span>
                      <span className="quick-food-made-by-you">Made By You</span>
                    </div>
                    <div className="quick-food-macros">
                      <span>{q.calories} cal</span>
                      <span>{q.proteinG}g protein</span>
                      {q.carbsG != null && <span>{q.carbsG}g carbs</span>}
                    </div>
                  </button>
                ))}
                {visiblePresets.map((q, i) => (
                  <button key={`preset-${i}`} className="quick-food-btn" onClick={() => fillFromQuick(q)}>
                    <div className="quick-food-name">{q.food}</div>
                    <div className="quick-food-macros">
                      <span>{q.calories} cal</span>
                      <span>{q.proteinG}g protein</span>
                      {q.carbsG != null && <span>{q.carbsG}g carbs</span>}
                    </div>
                  </button>
                ))}
                {visibleCustom.length === 0 && visiblePresets.length === 0 && (
                  <p className="quick-food-empty">No foods match "{search}". Try Custom to add it yourself.</p>
                )}
              </div>
            </>
          ) : (
            <div className="custom-form">
              <div className="custom-field custom-field--full">
                <label>Food</label>
                <input list="food-suggestions" value={food} placeholder="e.g. Chicken breast"
                  onChange={e => setFood(e.target.value)} />
                <datalist id="food-suggestions">
                  {QUICK_FOODS.map((q, i) => <option key={i} value={q.food} />)}
                  {customFoods.map((q, i) => <option key={i} value={q.food} />)}
                </datalist>
              </div>
              <div className="custom-fields-row">
                <div className="custom-field">
                  <label>Calories*</label>
                  <div className="field-with-unit">
                    <input type="text" inputMode="numeric" pattern="[0-9]*" value={calories} placeholder="0"
                      onChange={e => setCalories(e.target.value.replace(/[^0-9]/g, ''))}
                      onFocus={e => { e.target.select(); setTimeout(() => e.target.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 350) }} />
                    <span>cal</span>
                  </div>
                </div>
                <div className="custom-field">
                  <label>Carbohydrates</label>
                  <div className="field-with-unit">
                    <input type="text" inputMode="numeric" pattern="[0-9]*" value={carbs} placeholder="0"
                      onChange={e => setCarbs(e.target.value.replace(/[^0-9]/g, ''))}
                      onFocus={e => { e.target.select(); setTimeout(() => e.target.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 350) }} />
                    <span>g</span>
                  </div>
                </div>
              </div>
              <div className="custom-fields-row">
                <div className="custom-field">
                  <label>Protein*</label>
                  <div className="field-with-unit">
                    <input type="text" inputMode="numeric" pattern="[0-9]*" value={protein} placeholder="0"
                      onChange={e => setProtein(e.target.value.replace(/[^0-9]/g, ''))}
                      onFocus={e => { e.target.select(); setTimeout(() => e.target.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 350) }} />
                    <span>g</span>
                  </div>
                </div>
                <div className="custom-field">
                  <label>Fat</label>
                  <div className="field-with-unit">
                    <input type="text" inputMode="numeric" pattern="[0-9]*" value={fat} placeholder="0"
                      onChange={e => setFat(e.target.value.replace(/[^0-9]/g, ''))}
                      onFocus={e => { e.target.select(); setTimeout(() => e.target.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 350) }} />
                    <span>g</span>
                  </div>
                </div>
              </div>
              <div className="custom-field custom-field--full">
                <label>Quantity</label>
                <QuantityPicker num={qtyNum} unit={qtyUnit} onNumChange={handleQtyNumChange} onUnitChange={handleQtyUnitChange} />
              </div>
            </div>
          )}
        </div>

        {tab === 'custom' && (
          <div className="add-modal-footer">
            <button className="add-modal-cancel" onClick={onClose}>Cancel</button>
            <button className="add-modal-save" disabled={saving || !food || !calories || !protein} onClick={handleSave}>
              {saving ? 'Saving…' : (isEdit ? 'Save Changes' : 'Add Entry')}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}

// ─── Food entry row — tap anywhere to edit, Copy/Delete stop that from firing ──

function FoodEntryRow({ entry, showMealType, onEdit, onCopy, onDelete }: {
  entry: NutritionEntry
  showMealType?: boolean
  onEdit: () => void
  onCopy: () => void
  onDelete: () => void
}) {
  return (
    <div className="food-entry" onClick={onEdit} role="button" tabIndex={0}
      onKeyDown={e => e.key === 'Enter' && onEdit()}>
      <div className="food-entry-info">
        <span className="food-entry-name">{entry.food}</span>
        {entry.quantity && <span className="food-entry-qty">{entry.quantity}</span>}
        {showMealType && <span className="food-entry-qty" style={{ fontStyle: 'italic' }}>{entry.mealType}</span>}
      </div>
      <div className="food-entry-macros">
        <span>{entry.calories} cal</span>
        <span>{entry.proteinG}g P</span>
        {entry.carbsG != null && <span>{entry.carbsG}g C</span>}
        {entry.fatG != null && <span>{entry.fatG}g F</span>}
      </div>
      <div className="food-entry-actions">
        <button className="food-entry-copy" onClick={e => { e.stopPropagation(); onCopy() }} title="Copy to another meal">
          <Copy size={12} />
        </button>
        <button className="food-entry-delete" onClick={e => { e.stopPropagation(); onDelete() }} title="Delete">
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  )
}

/** Small sheet listing the day's other meal slots — tap one to copy this
    entry's food/macros into it, same date. */
function CopyMealSheet({ entry, mealIds, mealLabels, onCopy, onClose }: {
  entry: NutritionEntry
  mealIds: string[]
  mealLabels: string[]
  onCopy: (targetMealId: string) => void
  onClose: () => void
}) {
  const swipe = useSwipeToClose(onClose)
  useScrollLock()
  const targets = mealIds.map((id, i) => ({ id, label: mealLabels[i] ?? id })).filter(m => m.id !== entry.mealType)

  return createPortal(
    <div className="copy-meal-overlay" onClick={onClose}>
      <div className="copy-meal-sheet" onClick={e => e.stopPropagation()} style={swipe.style}>
        <div className="copy-meal-header" {...swipe.handlers}>
          <div className="modal-grabber" />
          <h2>Copy "{entry.food}" to…</h2>
          <button className="log-modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="copy-meal-list">
          {targets.length === 0 ? (
            <p className="log-tmpl-empty">No other meal slots to copy into.</p>
          ) : (
            targets.map(t => (
              <button key={t.id} className="copy-meal-item" onClick={() => onCopy(t.id)}>{t.label}</button>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}

// ─── Goal edit: tap the calorie ring / macro bars to adjust goals directly ───

function GoalEditModal({ goals, onSave, onClose }: {
  goals: NutritionGoals
  onSave: (updates: Partial<NutritionGoals>) => void
  onClose: () => void
}) {
  const [mode, setMode] = useState<'manual' | 'rate'>('manual')

  // Manual mode: every field is linked — editing one rebalances the others
  // (see rebalanceMacros): protein/carbs/fat trade against a fixed calorie
  // budget, and editing calories rescales carbs + fat around protein.
  const [calories, setCalories] = useState(String(goals.calories))
  const [protein,  setProtein]  = useState(String(goals.proteinG))
  const [carbs,    setCarbs]    = useState(String(goals.carbsG))
  const [fat,      setFat]      = useState(String(goals.fatG))

  // With an active Weight-Loss Rate goal (goal weight + target date), the
  // calorie budget comes from that pace and is locked here.
  const [profile, setProfile] = useState<ProfileData | null | undefined>(undefined)
  useEffect(() => { getProfile().then(p => setProfile(p ?? null)) }, [])
  const hasRateGoal = profile?.goalWeightKg != null && !!profile?.goalDate

  const calNum = Number(calories) || 0
  const p = Number(protein) || 0
  const c = Number(carbs) || 0
  const f = Number(fat) || 0

  const setters: Record<keyof MacroGoals, (v: string) => void> = {
    calories: setCalories, proteinG: setProtein, carbsG: setCarbs, fatG: setFat,
  }
  function onField(field: keyof MacroGoals, raw: string) {
    const clean = raw.replace(/[^0-9]/g, '')
    setters[field](clean)
    if (clean === '') return
    const next = rebalanceMacros({ calories: calNum, proteinG: p, carbsG: c, fatG: f }, field, Number(clean))
    ;(Object.keys(setters) as (keyof MacroGoals)[]).forEach(k => {
      if (k !== field) setters[k](String(next[k]))
    })
  }

  // What weekly pace this calorie number implies for this person, using
  // their full profile — so a custom number is still explained in rate terms.
  const impliedRate = (!hasRateGoal && profile?.goalWeightKg != null)
    ? impliedRateLbsPerWeek(calNum, {
        sex: profile.sex, dob: profile.dob, heightCm: profile.heightCm,
        currentWeightLbs: profile.startWeightKg != null ? kgToLbs(profile.startWeightKg) : undefined,
        goalWeightLbs: kgToLbs(profile.goalWeightKg), activityLevel: profile.activityLevel,
      })
    : null

  function saveManual() {
    onSave({ calories: calNum, proteinG: p, carbsG: c, fatG: f })
  }

  return createPortal(
    <AnimatePresence>
      <AnimatedOverlay className="add-modal-overlay" onClick={onClose}>
        <AnimatedSheet className="add-modal goal-edit-modal" onClick={e => e.stopPropagation()}>
          <div className="add-modal-header">
            <div className="add-modal-grabber" />
            <h2>Edit Nutrition Goals</h2>
            <button className="add-modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
          </div>

          <div className="add-modal-tabs">
            <button className={mode === 'manual' ? 'active' : ''} onClick={() => setMode('manual')}>Set Macros</button>
            <button className={mode === 'rate' ? 'active' : ''} onClick={() => setMode('rate')}>Weight-Loss Rate</button>
          </div>

          <div className="add-modal-body goal-edit-body">
            {mode === 'manual' ? (
              <>
                <div className="goal-edit-points">
                  <span className="goal-edit-points-label">
                    Calorie Budget
                    {hasRateGoal && <span className="goal-edit-locked-hint">Locked by your Weight-Loss Rate goal</span>}
                  </span>
                  <input type="text" inputMode="numeric" pattern="[0-9]*" value={calories}
                    disabled={hasRateGoal}
                    onChange={e => onField('calories', e.target.value)}
                    onFocus={e => e.target.select()} />
                </div>

                {impliedRate != null && (
                  <div className="goal-edit-remaining">
                    {impliedRate >= 0
                      ? <>📉 At this calorie level, you're on pace to lose ~{impliedRate.toFixed(1)} lbs/week</>
                      : <>📈 At this calorie level, you're on pace to gain ~{Math.abs(impliedRate).toFixed(1)} lbs/week</>}
                  </div>
                )}

                <div className="goal-edit-macro-grid">
                  <div className="goal-edit-macro-field">
                    <label>Protein (g)</label>
                    <input type="text" inputMode="numeric" pattern="[0-9]*" value={protein}
                      onChange={e => onField('proteinG', e.target.value)}
                      onFocus={e => e.target.select()} />
                  </div>
                  <div className="goal-edit-macro-field">
                    <label>Carbs (g)</label>
                    <input type="text" inputMode="numeric" pattern="[0-9]*" value={carbs}
                      onChange={e => onField('carbsG', e.target.value)}
                      onFocus={e => e.target.select()} />
                  </div>
                  <div className="goal-edit-macro-field">
                    <label>Fat (g)</label>
                    <input type="text" inputMode="numeric" pattern="[0-9]*" value={fat}
                      onChange={e => onField('fatG', e.target.value)}
                      onFocus={e => e.target.select()} />
                  </div>
                </div>

                <button className="add-modal-save" onClick={saveManual}>Save Goals</button>
              </>
            ) : (
              <WeightGoalEditor onSaved={onSave} />
            )}
          </div>
        </AnimatedSheet>
      </AnimatedOverlay>
    </AnimatePresence>,
    document.body
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function NutritionPage() {
  const ringCfg = useRingConfig()
  const [searchParams, setSearchParams] = useSearchParams()
  const { mealIds, activeMealLabels, goals, loaded, updateGoals } = useNutritionSettings()
  // Settings → Daily Targets → "Adjust Targets" links here with ?goals=1.
  const [showGoalModal, setShowGoalModal] = useState(searchParams.get('goals') === '1')
  const [entries,       setEntries]      = useState<NutritionEntry[]>([])
  const [totals,        setTotals]       = useState({ calories: 0, proteinG: 0, carbsG: 0, fatG: 0, entryCount: 0 })
  // "Snap Meal" dashboard quick action links here with ?quick=photo — jump
  // straight into the camera with no extra taps.
  const [showModal,     setShowModal]    = useState(searchParams.get('quick') === 'photo')
  const [autoOpenPhoto, setAutoOpenPhoto] = useState(searchParams.get('quick') === 'photo')
  const [editEntry,     setEditEntry]    = useState<NutritionEntry | null>(null)
  const [addToMealId,   setAddToMealId]  = useState<string | undefined>()
  const [copyingEntry,  setCopyingEntry] = useState<NutritionEntry | null>(null)
  const [hasEverLogged, setHasEverLogged] = useState<boolean | null>(null)
  const [calorieHistory, setCalorieHistory] = useState<ChartPoint[]>([])
  const [streak,         setStreak]         = useState(0)
  const [weekLogged,     setWeekLogged]     = useState<Set<string>>(new Set())
  const [viewDate,       setViewDate]       = useState(todayStr)
  const calorieBudget = useCalorieBudget(viewDate)
  const realToday = todayStr()
  const date = viewDate
  const isToday = date === realToday
  const currentMealTime = currentMealPeriod()
  const weekStart = startOfWeek(date)
  const thisWeekDates = weekDates(weekStart)

  useEffect(() => {
    if (searchParams.get('quick') === 'photo') {
      setSearchParams(prev => { prev.delete('quick'); return prev }, { replace: true })
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const load = useCallback(async () => {
    const [all, t, prev] = await Promise.all([getEntriesForDate(date), getDailyTotals(date), getEntriesForDate(addLocalDays(date, -1))])
    setEntries(all)
    setTotals(t)
    setYesterday(prev)
  }, [date])

  const [yesterday, setYesterday] = useState<NutritionEntry[]>([])
  async function repeatYesterday(mealId: string) {
    for (const e of yesterday.filter(y => y.mealType === mealId)) {
      await addNutritionEntry({ date, mealType: mealId, food: e.food, calories: e.calories, proteinG: e.proteinG,
        carbsG: e.carbsG, fatG: e.fatG, quantity: e.quantity })
    }
    await load(); void loadStreak()
  }

  useEffect(() => { load() }, [load])

  useEffect(() => {
    getNutritionEntryCount().then(c => setHasEverLogged(c > 0))
  }, [])

  const [milestone, setMilestone] = useState<number | null>(null)
  const loadStreak = useCallback(async () => {
    const [hist, s, week] = await Promise.all([
      getCalorieHistory(7),
      getCurrentStreak(),
      getLoggedDatesInList(thisWeekDates),
    ])
    setCalorieHistory(hist)
    setStreak(s)
    setWeekLogged(week)
    const last = await getSetting<number>('streak.celebrated', 0)
    const m = milestoneToCelebrate(s, last)
    if (m) { setMilestone(m); void setSetting('streak.celebrated', m) }
    else if (s === 0 && last > 0) void setSetting('streak.celebrated', 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date])

  useEffect(() => { loadStreak() }, [loadStreak])

  async function handleDelete(id: string) {
    await deleteNutritionEntry(id)
    load()
    loadStreak()
    getNutritionEntryCount().then(c => setHasEverLogged(c > 0))
  }

  async function handleCopy(entry: NutritionEntry, targetMealId: string) {
    await addNutritionEntry({
      date: entry.date,
      mealType: targetMealId,
      food: entry.food,
      calories: entry.calories,
      proteinG: entry.proteinG,
      carbsG: entry.carbsG,
      fatG: entry.fatG,
      quantity: entry.quantity,
      notes: entry.notes,
    })
    setCopyingEntry(null)
    load()
    loadStreak()
    getNutritionEntryCount().then(c => setHasEverLogged(c > 0))
  }

  function openAdd(mealId?: string) {
    setEditEntry(null)
    setAddToMealId(mealId)
    setShowModal(true)
  }

  function openEdit(e: NutritionEntry) {
    setEditEntry(e)
    setAddToMealId(e.mealType)
    setShowModal(true)
  }

  // Workout calories only raise the target when the user turned that on.
  const calGoal = goals.calories + calorieBudget.bonus
  const calPct = calGoal > 0 ? Math.min(100, Math.round(totals.calories / calGoal * 100)) : 0
  const calRingGlowing = useGlowOnFill(calPct)

  if (!loaded) return null

  // Group entries by mealId (match on mealType)
  const grouped = Object.fromEntries(mealIds.map(id => [id, entries.filter(e => e.mealType === id)]))
  // Catch entries that don't match any current meal slot (legacy mealTypes like 'breakfast', 'lunch')
  const ungrouped = entries.filter(e => !mealIds.includes(e.mealType))

  return (
    <div className="nutrition-page">
      <header className="page-header">
        <div>
          <h1 className="page-title">Meals</h1>
          <p className="page-subtitle">{new Date(date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}</p>
        </div>
        <button className="add-food-btn" onClick={() => openAdd()}>
          <Plus size={16} /> Add Food
        </button>
      </header>

      {/* ── Date nav — log or review any day, past or future ── */}
      <div className="nutr-date-nav">
        <button className="nutr-date-nav-btn" onClick={() => setViewDate(d => offsetDateStr(d, -1))} aria-label="Previous day">
          <ChevronLeft size={16} />
        </button>
        <span className="nutr-date-nav-label">{isToday ? 'Today' : new Date(date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</span>
        <button className="nutr-date-nav-btn" onClick={() => setViewDate(d => offsetDateStr(d, 1))} aria-label="Next day">
          <ChevronRight size={16} />
        </button>
        {!isToday && (
          <button className="nutr-date-nav-today" onClick={() => setViewDate(realToday)}>Jump To Today</button>
        )}
      </div>

      <WeekStreakBar dates={thisWeekDates} logged={weekLogged} today={realToday} viewDate={viewDate} onSelectDate={setViewDate} streak={streak} />

      {milestone && (
        <button type="button" className="streak-milestone" onClick={() => setMilestone(null)} aria-label="Dismiss">
          <span className="streak-milestone-num">{milestone}</span>
          <span className="streak-milestone-text"><strong>{milestone}-Day Streak</strong><span>{milestoneMessage(milestone)}</span></span>
        </button>
      )}

      {isToday && <MetabolismCard onLogFood={d => {
        setViewDate(d); setAddToMealId(undefined); setEditEntry(null); setShowModal(true)
      }} />}

      {/* Summary ring + macro bars — tap to edit goals directly */}
      <div className="nutrition-summary" role="button" tabIndex={0} data-press-plain
        onClick={() => setShowGoalModal(true)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') setShowGoalModal(true) }}>
        <div className={`calorie-ring-wrap ${calRingGlowing ? 'calorie-ring-wrap--glow' : ''}`}>
          <svg className="calorie-ring" viewBox="0 0 100 100">
            <defs>
              {/* Same colours as the Calories ring on Today (Edit Rings). */}
              <linearGradient id="cal-ring-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={SCHEMES[ringCfg.schemes.calories].stops[0]} />
                <stop offset="50%" stopColor={SCHEMES[ringCfg.schemes.calories].stops[1]} />
                <stop offset="100%" stopColor={SCHEMES[ringCfg.schemes.calories].stops[2]} />
              </linearGradient>
            </defs>
            <circle cx="50" cy="50" r="42" fill="none" stroke="var(--bg-tertiary)" strokeWidth="10" />
            <circle
              cx="50" cy="50" r="42" fill="none"
              stroke="url(#cal-ring-gradient)"
              strokeWidth="10"
              strokeDasharray={`${calPct * 2.639} 263.9`}
              strokeLinecap="round"
              transform="rotate(-90 50 50)"
            />
          </svg>
          <div className="calorie-ring-text">
            <div className="calorie-ring-value">{Math.round(totals.calories)}</div>
            <div className="calorie-ring-label">/ {calGoal} cal</div>
            {calorieBudget.bonus > 0 && <div className="calorie-ring-burn">+{calorieBudget.bonus} burned</div>}
          </div>
        </div>

        <div className="macro-bars">
          <MacroBar label="Protein"      value={totals.proteinG} goal={goals.proteinG} color="var(--gradient-brand)" />
          <MacroBar label="Carbohydrates" value={totals.carbsG}   goal={goals.carbsG}   color="var(--gradient-brand)" />
          <MacroBar label="Fat"          value={totals.fatG}     goal={goals.fatG}     color="var(--gradient-brand)" />
        </div>
      </div>

      {/* Calorie trend — only once there's enough history to be worth a chart */}
      {calorieHistory.some(p => p.value > 0) && (
        <div className="nutrition-trend-card glass-surface">
          <h2 className="nutrition-trend-title">Calories</h2>
          <TrendChart
            data={calorieHistory}
            period="7d"
            color="var(--accent)"
            gradient
            unit=" cal"
            formatValue={v => Math.round(v).toLocaleString()}
            goalValue={goals.calories}
            height={110}
          />
        </div>
      )}

      {/* First-time empty state */}
      {loaded && hasEverLogged === false && (
        <div className="nutrition-first-empty">
          <div className="nutrition-first-empty-icon">
            <UtensilsCrossed size={40} />
          </div>
          <h2 className="nutrition-first-empty-title">Track Your Nutrition</h2>
          <p className="nutrition-first-empty-desc">
            Log meals to see your calories, protein, and macros compared to your daily goals.
            Your progress summary above will fill in as you eat.
          </p>
          <button
            className="nutrition-first-empty-cta"
            onClick={() => { setAddToMealId(undefined); setEditEntry(null); setShowModal(true) }}
          >
            Log First Meal
          </button>
          <button
            className="nutrition-first-empty-secondary"
            onClick={() => setShowGoalModal(true)}
          >
            Set Nutrition Goals
          </button>
        </div>
      )}

      {/* Meal groups */}
      {mealIds.map((id, i) => {
        const mealEntries = grouped[id] ?? []
        const mealLabel   = activeMealLabels[i] ?? id
        const mealCal     = mealEntries.reduce((n, e) => n + e.calories, 0)
        const mealProtein = mealEntries.reduce((n, e) => n + e.proteinG, 0)
        const mealCarbs   = mealEntries.reduce((n, e) => n + (e.carbsG ?? 0), 0)
        const mealFat     = mealEntries.reduce((n, e) => n + (e.fatG ?? 0), 0)
        const isCurrentMealTime = isToday && mealLabel.toLowerCase() === currentMealTime
        return (
          <section key={id} className="meal-section">
            <div className="meal-section-header">
              <h2 className="meal-section-title">{mealLabel}</h2>
              {mealCal > 0 && <span className="meal-cal-total">{mealCal} cal</span>}
            </div>
            {mealCal > 0 && (
              <div className="meal-section-macros">
                <span>{Math.round(mealProtein)}g protein</span>
                <span>{Math.round(mealCarbs)}g carbs</span>
                <span>{Math.round(mealFat)}g fat</span>
              </div>
            )}
            {mealEntries.length > 0 ? (
              <div className="meal-entries">
                {mealEntries.map(e => (
                  <FoodEntryRow key={e.id} entry={e}
                    onEdit={() => openEdit(e)}
                    onCopy={() => setCopyingEntry(e)}
                    onDelete={() => handleDelete(e.id)} />
                ))}
                <button
                  className={`meal-add-more-btn glass-row ${isCurrentMealTime ? 'meal-add-more-btn--current' : ''}`}
                  onClick={() => openAdd(id)}
                >
                  <Plus size={13} /> Add Item
                </button>
              </div>
            ) : (
              <>
                <button
                  className={`meal-empty glass-row ${isCurrentMealTime ? 'meal-empty--current' : ''}`}
                  onClick={() => openAdd(id)}
                >
                  <Plus size={15} aria-hidden="true" /> <span className="meal-empty-label">Add {mealLabel}</span>
                </button>
                {(() => {
                  const prev = yesterday.filter(y => y.mealType === id)
                  if (!prev.length) return null
                  const cal = prev.reduce((n, e) => n + e.calories, 0)
                  return (
                    <button className="meal-repeat" onClick={() => void repeatYesterday(id)}>
                      <Copy size={12} /> Same as yesterday · {prev.length === 1 ? prev[0].food : `${prev.length} items`} · {cal} cal
                    </button>
                  )
                })()}
              </>
            )}
          </section>
        )
      })}

      {/* Catch-all for legacy/unmatched meal types (e.g. 'breakfast' under numbered mode) */}
      {ungrouped.length > 0 && (
        <section className="meal-section">
          <div className="meal-section-header">
            <h2 className="meal-section-title">Other</h2>
            <span className="meal-cal-total">{ungrouped.reduce((n, e) => n + e.calories, 0)} cal</span>
          </div>
          <div className="meal-entries">
            {ungrouped.map(e => (
              <FoodEntryRow key={e.id} entry={e} showMealType
                onEdit={() => openEdit(e)}
                onCopy={() => setCopyingEntry(e)}
                onDelete={() => handleDelete(e.id)} />
            ))}
          </div>
        </section>
      )}

      {showModal && (
        <EntryModal
          date={date}
          mealIds={mealIds}
          mealLabels={activeMealLabels}
          existing={editEntry ?? undefined}
          defaultMealId={addToMealId}
          autoOpenPhoto={autoOpenPhoto}
          onClose={() => { setShowModal(false); setEditEntry(null); setAutoOpenPhoto(false) }}
          onSaved={() => { load(); loadStreak(); setHasEverLogged(true) }} />
      )}

      {copyingEntry && (
        <CopyMealSheet
          entry={copyingEntry}
          mealIds={mealIds}
          mealLabels={activeMealLabels}
          onCopy={targetId => handleCopy(copyingEntry, targetId)}
          onClose={() => setCopyingEntry(null)} />
      )}

      {showGoalModal && (
        <GoalEditModal
          goals={goals}
          onSave={updates => { updateGoals(updates); setShowGoalModal(false) }}
          onClose={() => setShowGoalModal(false)} />
      )}
    </div>
  )
}
