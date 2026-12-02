/**
 * Optional 4-digit lock for progress photos. Stored on this device only (a
 * salted SHA-256 hash, never the digits). No attempt limit — a wrong code
 * just shakes. Unlocks last until the app goes to the background.
 */
import { getSetting, setSetting } from '../db/index'

export interface PhotoLockConfig { hash: string; salt: string; faceId: boolean }
const KEY = 'photo-lock'

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
}

export const getLockConfig = () => getSetting<PhotoLockConfig | null>(KEY, null)

export async function setPasscode(code: string, faceId: boolean): Promise<void> {
  const salt = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('')
  await setSetting(KEY, { hash: await sha256(salt + code), salt, faceId })
  unlocked = true; emit()
}
export async function setFaceId(on: boolean): Promise<void> {
  const c = await getLockConfig()
  if (c) await setSetting(KEY, { ...c, faceId: on })
  emit()
}
export async function removePasscode(): Promise<void> {
  await setSetting(KEY, null)
  unlocked = true; emit()
}
export async function checkPasscode(code: string): Promise<boolean> {
  const c = await getLockConfig()
  return !!c && (await sha256(c.salt + code)) === c.hash
}

// ── Session lock state ──
let unlocked = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())
export const isUnlocked = () => unlocked
export function setUnlocked(v: boolean) { unlocked = v; emit() }
export function subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } }
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.hidden && unlocked) { unlocked = false; emit() } })
}

// Leaving the photos (another tab/page) starts a 30 s grace period; coming
// back in time cancels it. Backgrounding the app or locking the phone
// locks immediately (visibilitychange above).
export const RELOCK_AFTER_MS = 30_000
let relockTimer: ReturnType<typeof setTimeout> | undefined
export function scheduleRelock(ms = RELOCK_AFTER_MS) {
  clearTimeout(relockTimer)
  relockTimer = setTimeout(() => { if (unlocked) { unlocked = false; emit() } }, ms)
}
export function cancelRelock() { clearTimeout(relockTimer) }
