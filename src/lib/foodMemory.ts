/**
 * Food memory — remembers what the user actually logged from a photo (after
 * their edits), so the next photo of the same meal-prep dish comes back with
 * their numbers instead of a fresh AI guess.
 *
 * A match needs real evidence: either the photo itself is near-identical
 * (perceptual hash), or the AI names the same food AND the photo is still
 * fairly similar. A loose resemblance never overrides the AI.
 */
export interface MemoryItem {
  food: string
  qtyNum: number
  qtyUnit: string
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  servingG?: number
}

export interface FoodMemory {
  id: string
  /** Perceptual signature of the photo (hex). */
  sig?: string
  /** What the AI first called the items — used to recognise them again. */
  aiNames: string[]
  /** What the user logged. */
  items: MemoryItem[]
  lastUsed: string   // YYYY-MM-DD
  uses: number
}

export interface MemoryMatch { memory: FoodMemory; how: 'photo' | 'name+photo' | 'name' }

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim()

// ── Signature: 64-bit difference hash (shape) + 4×4 average colour ──────────
const HASH_BITS = 64

export function sigDistance(a: string, b: string): { shape: number; color: number } {
  const ha = a.slice(0, 16), hb = b.slice(0, 16)
  let shape = 0
  for (let i = 0; i < 16; i++) {
    let x = parseInt(ha[i], 16) ^ parseInt(hb[i], 16)
    while (x) { shape += x & 1; x >>= 1 }
  }
  const ca = a.slice(16), cb = b.slice(16)
  let color = 0, n = 0
  for (let i = 0; i + 1 < Math.min(ca.length, cb.length); i += 2) {
    color += Math.abs(parseInt(ca.slice(i, i + 2), 16) - parseInt(cb.slice(i, i + 2), 16)); n++
  }
  return { shape, color: n ? color / n : 255 }
}

/** 0 (different) … 1 (identical). */
export function photoSimilarity(a: string, b: string): number {
  const { shape, color } = sigDistance(a, b)
  return Math.max(0, 1 - shape / HASH_BITS * 1.6) * Math.max(0, 1 - color / 90)
}

function namesOverlap(a: string[], b: string[]): boolean {
  const A = a.map(norm).filter(Boolean)
  const B = new Set(b.map(norm).filter(Boolean))
  return A.length > 0 && A.some(x => B.has(x))
}

export const STRONG_PHOTO = 0.78
export const SUPPORTING_PHOTO = 0.5

export function findMemoryMatch(memories: FoodMemory[], sig: string | undefined, aiNames: string[]): MemoryMatch | null {
  let best: { m: FoodMemory; score: number; how: MemoryMatch['how'] } | null = null
  for (const m of memories) {
    const sim = sig && m.sig ? photoSimilarity(sig, m.sig) : 0
    const named = namesOverlap(aiNames, m.aiNames) || namesOverlap(aiNames, m.items.map(i => i.food))
    let score = 0, how: MemoryMatch['how'] = 'photo'
    if (sim >= STRONG_PHOTO) { score = sim + (named ? 0.2 : 0); how = named ? 'name+photo' : 'photo' }
    else if (named && sim >= SUPPORTING_PHOTO) { score = sim + 0.2; how = 'name+photo' }
    else if (named && !sig) { score = 0.6; how = 'name' }   // describe flow, no photo
    if (score > 0 && (!best || score > best.score || (score === best.score && m.lastUsed > best.m.lastUsed))) best = { m, score, how }
  }
  return best ? { memory: best.m, how: best.how } : null
}

/** Add or refresh a memory; near-duplicates are merged, list capped. */
export function rememberMeal(memories: FoodMemory[], entry: Omit<FoodMemory, 'id' | 'uses'>, cap = 80): FoodMemory[] {
  const existing = memories.find(m =>
    (entry.sig && m.sig && photoSimilarity(entry.sig, m.sig) >= STRONG_PHOTO) ||
    (namesOverlap(entry.aiNames, m.aiNames) && namesOverlap(entry.items.map(i => i.food), m.items.map(i => i.food))))
  const rest = memories.filter(m => m !== existing)
  const merged: FoodMemory = existing
    ? { ...existing, ...entry, aiNames: [...new Set([...existing.aiNames, ...entry.aiNames])], uses: existing.uses + 1 }
    : { ...entry, id: `fm_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, uses: 1 }
  return [merged, ...rest].slice(0, cap)
}

/** Browser-only: compute the signature of a photo. */
export async function imageSignature(blob: Blob): Promise<string | undefined> {
  try {
    const bmp = await createImageBitmap(blob)
    // Centre crop to a square — the plate, not the edges, matters.
    const s = Math.min(bmp.width, bmp.height)
    const sx = (bmp.width - s) / 2, sy = (bmp.height - s) / 2
    const c = document.createElement('canvas'); c.width = 9; c.height = 8
    const g = c.getContext('2d', { willReadFrequently: true })!
    g.drawImage(bmp, sx + s * 0.1, sy + s * 0.1, s * 0.8, s * 0.8, 0, 0, 9, 8)
    const px = g.getImageData(0, 0, 9, 8).data
    const lum = (x: number, y: number) => { const i = (y * 9 + x) * 4; return px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114 }
    let bits = ''
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += lum(x, y) > lum(x + 1, y) ? '1' : '0'
    let hash = ''
    for (let i = 0; i < 64; i += 4) hash += parseInt(bits.slice(i, i + 4), 2).toString(16)
    const c2 = document.createElement('canvas'); c2.width = 4; c2.height = 4
    const g2 = c2.getContext('2d', { willReadFrequently: true })!
    g2.drawImage(bmp, sx + s * 0.1, sy + s * 0.1, s * 0.8, s * 0.8, 0, 0, 4, 4)
    const cp = g2.getImageData(0, 0, 4, 4).data
    let color = ''
    for (let i = 0; i < cp.length; i += 4) for (let k = 0; k < 3; k++) color += cp[i + k].toString(16).padStart(2, '0')
    bmp.close?.()
    return hash + color
  } catch { return undefined }
}
