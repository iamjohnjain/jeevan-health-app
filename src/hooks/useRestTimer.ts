import { useState, useRef, useEffect } from 'react'
import { getSetting, setSetting } from '../db'

const REST_TIMER_END_AT_KEY = 'restTimer.endAt'
const STOPWATCH_START_AT_KEY = 'restTimer.stopwatchStartAt'

/** Tracked as a wall-clock end timestamp (persisted to the same IndexedDB
    settings store the rest of the app uses), not a plain decrementing
    counter — a `setInterval` countdown in memory loses all state on a
    reload, and iOS can also throttle/suspend a background tab's timers, so
    a pure "tick -1 every second" counter drifts or resets instead of
    reflecting real elapsed time. Recomputing remaining seconds from
    `endAt - Date.now()` on every tick (and once on mount, to resume after a
    reload or a force-close-and-reopen) is correct regardless of how long
    the JS thread was actually paused.

    Shared by `ActiveWorkout.tsx` (the live in-progress session) and
    `WorkoutsPage.tsx` (a manual trigger for someone logging sets directly,
    without going through "Start") — one persisted timer, so starting it
    from either place behaves the same and survives the same way. */
export function useRestTimer(onDone: () => void) {
  const [restSecs, setRestSecs] = useState<number | null>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const endAtRef = useRef<number | null>(null)
  // Count-up stopwatch: wall-clock based and persisted, with pause.
  // { startAt, pausedAt (null while running), pausedMs (time spent paused) }
  const [elapsedSecs, setElapsedSecs] = useState<number | null>(null)
  const [swPaused, setSwPaused] = useState(false)
  const swRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const swState = useRef<{ startAt: number; pausedAt: number | null; pausedMs: number } | null>(null)

  const swElapsedMs = () => {
    const st = swState.current; if (!st) return 0
    return Math.max(0, (st.pausedAt ?? Date.now()) - st.startAt - st.pausedMs)
  }
  function runStopwatch(st: { startAt: number; pausedAt: number | null; pausedMs: number }) {
    if (swRef.current) clearInterval(swRef.current)
    swState.current = st
    setSwPaused(st.pausedAt != null)
    const t = () => setElapsedSecs(Math.floor(swElapsedMs() / 1000))
    t()
    if (st.pausedAt == null) swRef.current = setInterval(t, 1000)
  }
  const saveSw = () => void setSetting(STOPWATCH_START_AT_KEY, swState.current)

  function tick() {
    const endAt = endAtRef.current
    if (endAt == null) return
    const remaining = Math.ceil((endAt - Date.now()) / 1000)
    if (remaining <= 0) {
      if (timerRef.current) clearInterval(timerRef.current)
      timerRef.current = null
      endAtRef.current = null
      setRestSecs(null)
      void setSetting(REST_TIMER_END_AT_KEY, null)
      onDone()
      return
    }
    setRestSecs(remaining)
  }

  function runFrom(endAt: number) {
    if (timerRef.current) clearInterval(timerRef.current)
    endAtRef.current = endAt
    tick()
    timerRef.current = setInterval(tick, 1000)
  }

  // Resume a timer that was running when the app was last closed/reloaded.
  useEffect(() => {
    let cancelled = false
    getSetting<number | null>(REST_TIMER_END_AT_KEY, null).then(endAt => {
      if (cancelled || endAt == null || endAt <= Date.now()) return
      runFrom(endAt)
    })
    getSetting<number | { startAt: number; pausedAt: number | null; pausedMs: number } | null>(STOPWATCH_START_AT_KEY, null).then(v => {
      if (cancelled || v == null) return
      runStopwatch(typeof v === 'number' ? { startAt: v, pausedAt: null, pausedMs: 0 } : v)
    })
    return () => {
      cancelled = true
      if (timerRef.current) clearInterval(timerRef.current)
      if (swRef.current) clearInterval(swRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function clearStopwatch() {
    if (swRef.current) clearInterval(swRef.current)
    swRef.current = null
    swState.current = null
    setElapsedSecs(null)
    setSwPaused(false)
    void setSetting(STOPWATCH_START_AT_KEY, null)
  }

  function startStopwatch() {
    stop()
    runStopwatch({ startAt: Date.now(), pausedAt: null, pausedMs: 0 })
    saveSw()
  }
  function pauseStopwatch() {
    const st = swState.current; if (!st || st.pausedAt != null) return
    runStopwatch({ ...st, pausedAt: Date.now() }); saveSw()
  }
  function resumeStopwatch() {
    const st = swState.current; if (!st || st.pausedAt == null) return
    runStopwatch({ ...st, pausedMs: st.pausedMs + (Date.now() - st.pausedAt), pausedAt: null }); saveSw()
  }
  /** Stops the stopwatch and returns how long it ran (seconds, pauses excluded). */
  function endStopwatch(): number {
    const secs = Math.floor(swElapsedMs() / 1000)
    clearStopwatch()
    return secs
  }
  /** Seconds on the running stopwatch right now, or undefined if it isn't running. */
  function stopwatchNow(): number | undefined {
    return swState.current ? Math.floor(swElapsedMs() / 1000) : undefined
  }

  function start(secs = 90) {
    clearStopwatch()
    const endAt = Date.now() + secs * 1000
    void setSetting(REST_TIMER_END_AT_KEY, endAt)
    runFrom(endAt)
  }

  function stop() {
    if (timerRef.current) clearInterval(timerRef.current)
    timerRef.current = null
    endAtRef.current = null
    setRestSecs(null)
    void setSetting(REST_TIMER_END_AT_KEY, null)
  }

  function stopAll() { stop(); clearStopwatch() }

  return { restSecs, start, stop, elapsedSecs, swPaused, startStopwatch, pauseStopwatch, resumeStopwatch, endStopwatch, stopwatchNow, stopAll }
}

export function formatRestTime(s: number): string {
  const m = Math.floor(s / 60), ss = s % 60
  return `${m}:${String(ss).padStart(2, '0')}`
}
