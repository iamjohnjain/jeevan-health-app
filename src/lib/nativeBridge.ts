/** Request/response calls to the iOS app (WKWebView bridge). */
type Reply = Record<string, unknown>
const pending = new Map<string, (r: Reply) => void>()

interface BridgeWindow {
  webkit?: { messageHandlers?: { jeevanNative?: { postMessage: (m: unknown) => void } } }
  __jeevanNativeReply?: (id: string, r: Reply) => void
}
const w = () => window as unknown as BridgeWindow

export const hasNativeBridge = () => !!w().webkit?.messageHandlers?.jeevanNative

/** True when the installed iOS build supports a feature (older builds
    don't list it, and would silently ignore its messages). */
export const hasNativeFeature = (feature: string): boolean => {
  const list = (window as unknown as { __jeevanNativeFeatures?: unknown }).__jeevanNativeFeatures
  return hasNativeBridge() && Array.isArray(list) && list.includes(feature)
}

export function callNative(type: string, payload: Record<string, unknown> = {}, timeoutMs = 60_000): Promise<Reply | null> {
  const bridge = w().webkit?.messageHandlers?.jeevanNative
  if (!bridge) return Promise.resolve(null)
  if (!w().__jeevanNativeReply) {
    w().__jeevanNativeReply = (id, r) => { pending.get(id)?.(r); pending.delete(id) }
  }
  const requestId = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  return new Promise(resolve => {
    const t = setTimeout(() => { pending.delete(requestId); resolve(null) }, timeoutMs)
    pending.set(requestId, r => { clearTimeout(t); resolve(r) })
    bridge.postMessage({ type, requestId, ...payload })
  })
}

/** Face ID / Touch ID availability on this device. */
export async function biometryInfo(): Promise<{ available: boolean; type: 'faceID' | 'touchID' | 'none' }> {
  const r = await callNative('biometryInfo', {}, 5000)
  return { available: !!r?.available, type: (r?.type as 'faceID' | 'touchID' | 'none') ?? 'none' }
}

/** biometricOnly=false lets iOS fall back to the iPhone passcode. */
export async function authenticate(reason: string, biometricOnly: boolean): Promise<boolean> {
  const r = await callNative('authenticate', { reason, biometricOnly })
  return !!r?.ok
}

/** Fire-and-forget message to the iOS app (no reply expected). */
export function postNative(type: string, payload: Record<string, unknown> = {}): boolean {
  const bridge = w().webkit?.messageHandlers?.jeevanNative
  if (!bridge) return false
  bridge.postMessage({ type, ...payload })
  return true
}
