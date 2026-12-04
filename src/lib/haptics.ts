/** Taptic feedback through the iOS wrapper (no-op in a plain browser).
    Use sparingly: value changes on wheels ("selection"), confirming an
    action ("light"/"medium"), finishing something ("success"). */
export type HapticStyle = 'selection' | 'light' | 'medium' | 'success' | 'warning'

let last = 0
export function haptic(style: HapticStyle = 'light'): void {
  const now = performance.now()
  if (style === 'selection' && now - last < 40) return // don't buzz on every wheel tick of a fast flick
  last = now
  try {
    const h = (window as unknown as { webkit?: { messageHandlers?: { jeevanNative?: { postMessage: (m: unknown) => void } } } })
      .webkit?.messageHandlers?.jeevanNative
    if (h) h.postMessage({ type: 'haptic', style })
  } catch { /* not in the app */ }
}
