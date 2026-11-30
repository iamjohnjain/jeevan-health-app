import { getDB, getSetting, setSetting } from './index'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import {
  enqueue, getPending, markSuccess, markFailure, clearQueueForUser,
  getFailedEntries, resetFailedEntries, discardEntry, WARN_THRESHOLD,
} from './syncQueue'
import type { SyncQueueEntry } from './syncQueue'

// ─── Types ────────────────────────────────────────────────────────────────────

export type SyncStatus =
  | { type: 'idle' }
  | { type: 'syncing'; detail?: string }
  | { type: 'synced'; at: number }
  | { type: 'offline' }
  | { type: 'error'; message: string }
  | { type: 'unauthenticated' }
  | { type: 'local_only' }                   // Supabase not configured
  | { type: 'needs_attention'; failed: number } // queue has permanently failed entries

// Maps every IndexedDB store to its Supabase table name
const STORE_TABLE_MAP: Record<string, string> = {
  workouts:           'workouts',
  nutrition_entries:  'nutrition_entries',
  daily_logs:         'daily_logs',
  health_metrics:     'health_metrics',
  profile:            'profiles',
  settings:           'user_settings',
  training_profile:   'training_profiles',
  workout_plans:      'workout_plans',
  exercise_library:   'exercise_library',
  workout_templates:  'workout_templates',
  sync_history:       'sync_history_cloud',
  // Added by migration 002 — skipped quietly until those tables exist.
  weekly_reviews:     'weekly_reviews',
  monthly_reviews:    'monthly_reviews',
  progress_photos:    'progress_photos',
  achievements:       'achievements',
  coach_chat:         'coach_chat',
  coach_memory:       'coach_memory',
}

/** Settings that describe THIS device's sync/auth state, not the user's
    data. Never sent to or taken from the cloud — another device's
    `lastSyncAt` would make a new device skip everything older. */
const DEVICE_LOCAL_SETTINGS = new Set([
  'lastSyncAt', 'syncedUserId', 'sync.fullPullVersion', 'auth.mode', 'auth.choiceMade',
  'apple-health.lastSyncedAt', 'mockMode', 'import.conflict_log',
])
function isSyncable(store: string, r: Record<string, unknown> | undefined | null): boolean {
  return !(store === 'settings' && r && DEVICE_LOCAL_SETTINGS.has(String(r.key)))
}

/** How filled-in a profile is (name, photo/avatar, body stats, goals).
    Used so a blank profile saved later on another device — e.g. one that
    skipped setup — never replaces a real one just because it's newer. */
function profileRichness(r: unknown): number {
  if (!r || typeof r !== 'object') return 0
  const p = r as Record<string, unknown>
  const has = (k: string) => p[k] != null && p[k] !== ''
  return (has('name') && p.name !== 'User' ? 3 : 0) + (has('photoDataUrl') ? 3 : 0) + (has('avatarId') ? 1 : 0)
    + ['heightCm', 'dob', 'sex', 'startWeightKg', 'goalWeightKg', 'startBodyFatPct', 'goalBodyFatPct', 'goalNotes', 'activityLevel']
      .filter(has).length
}

/** True when the cloud table hasn't been created yet (migration not run). */
function isMissingTable(e: unknown): boolean {
  const o = (e ?? {}) as { code?: string; message?: string }
  return o.code === 'PGRST205' || o.code === '42P01'
    || /could not find the table|does not exist/i.test(o.message ?? '')
}

// Stores that use (user_id) as the only PK (single row per user)
const SINGLETON_STORES = new Set(['profile', 'training_profile'])
const colsFor = (store: string) => SINGLETON_STORES.has(store) ? 'updated_at, data' : 'id, updated_at, data'

// Supabase/PostgREST caps a plain select at 1,000 rows, so anything larger
// (health metrics especially) must be read in pages or a new device only
// ever receives the first 1,000 records.
const PAGE = 1000
const UPSERT_CHUNK = 500
// How often the background loop re-checks local data against the cloud.
const RECONCILE_EVERY_MS = 5 * 60_000

type CloudRow = { id?: string; updated_at: string; data?: unknown }

async function fetchAllRows(table: string, userId: string, columns: string, newerThan?: string | null): Promise<CloudRow[]> {
  if (!supabase) return []
  const out: CloudRow[] = []
  for (let from = 0; ; from += PAGE) {
    let q = supabase.from(table).select(columns).eq('user_id', userId)
    if (newerThan) q = q.gt('updated_at', newerThan)
    const { data, error } = await q.order('updated_at', { ascending: true }).range(from, from + PAGE - 1)
    if (error) throw error
    const rows = (data ?? []) as unknown as CloudRow[]
    out.push(...rows)
    if (rows.length < PAGE) break
  }
  return out
}

async function upsertChunked(table: string, rows: Record<string, unknown>[]): Promise<void> {
  if (!supabase) return
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const { error } = await supabase.from(table).upsert(rows.slice(i, i + UPSERT_CHUNK))
    if (error) throw error
  }
}

/** Best timestamp a local record carries for "when did this last change". */
function localTimestamp(r: Record<string, unknown>): string | null {
  return (r.updatedAt as string | undefined) ?? (r.importedAt as string | undefined)
    ?? (r.syncedAt as string | undefined) ?? (r.createdAt as string | undefined) ?? null
}

// ─── Sync Engine ──────────────────────────────────────────────────────────────

type StatusListener = (s: SyncStatus) => void

class SyncEngine {
  private _status: SyncStatus = { type: 'unauthenticated' }
  private _listeners: Set<StatusListener> = new Set()
  private _userId: string | null = null
  private _timer: ReturnType<typeof setInterval> | null = null
  private _lastReconcile = 0
  private _reconcileRequested = true // run once per sign-in / app launch
  private _debounce: ReturnType<typeof setTimeout> | null = null
  private _draining = false

  // ── Public API ──────────────────────────────────────────────────────────────

  setUser(userId: string | null): void {
    this._userId = userId
    if (!userId) {
      this._setStatus({ type: 'unauthenticated' })
      this._stop()
      return
    }
    this._start()
  }

  getStatus(): SyncStatus {
    return this._status
  }

  subscribe(cb: StatusListener): () => void {
    this._listeners.add(cb)
    return () => this._listeners.delete(cb)
  }

  /** Manual sync trigger (e.g. "Tap to retry"). Unlike the background sync
      loop, this also resets permanently-failed entries so they get one more
      real attempt instead of staying stuck at `needs_attention` forever. */
  async syncNow(): Promise<void> {
    if (!this._userId || !isSupabaseConfigured) return
    if (this._status.type === 'needs_attention') {
      await resetFailedEntries(this._userId)
    }
    await this._runSync()
  }

  /** Failed entries with their last error, for a details view. */
  async getFailedEntryDetails(): Promise<SyncQueueEntry[]> {
    if (!this._userId) return []
    return getFailedEntries(this._userId)
  }

  /** Give up on one stuck entry (e.g. a record the user no longer cares about). */
  async discardFailedEntry(id: string): Promise<void> {
    await discardEntry(id)
    if (this._userId) {
      const failedCount = await this._countFailedEntries(this._userId)
      this._setStatus(failedCount > 0 ? { type: 'needs_attention', failed: failedCount } : { type: 'synced', at: Date.now() })
    }
  }

  /** Called by stores after any local write. No-op in guest mode. */
  async queueWrite(
    store: string,
    operation: 'upsert' | 'delete',
    recordId: string,
    data: unknown,
  ): Promise<void> {
    if (!this._userId) return
    await enqueue({ store, operation, recordId, data, userId: this._userId })
    this._scheduleSoon()
  }

  /** Called by AuthContext when Supabase is not configured. */
  markLocalOnly(): void {
    this._setStatus({ type: 'local_only' })
  }

  // ── Bulk operations (merge dialog) ──────────────────────────────────────────

  /** Upload every local record to Supabase (initial sync or "replace cloud with local") */
  async uploadAll(userId: string): Promise<{ uploaded: number; errors: string[] }> {
    if (!supabase) return { uploaded: 0, errors: ['Supabase not configured'] }
    let uploaded = 0
    const errors: string[] = []

    this._setStatus({ type: 'syncing', detail: 'Uploading…' })

    for (const [store, table] of Object.entries(STORE_TABLE_MAP)) {
      try {
        const db = await getDB()
        const records = (await db.getAll(store as Parameters<typeof db.getAll>[0]))
          .filter(r => isSyncable(store, r as Record<string, unknown>))
        if (records.length === 0) continue

        this._setStatus({ type: 'syncing', detail: `Uploading ${store}…` })

        const rows = records.map(r => this._toCloudRow(store, r, userId))
        try {
          await upsertChunked(table, rows)
          uploaded += records.length
        } catch (e) {
          if (!isMissingTable(e)) errors.push(`${store}: ${this._describeError(e)}`)
        }
      } catch (e) {
        errors.push(`${store}: ${e}`)
      }
    }

    await setSetting('lastSyncAt', new Date().toISOString())
    this._setStatus(errors.length > 0
      ? { type: 'error', message: `${errors.length} store(s) failed` }
      : { type: 'synced', at: Date.now() })

    return { uploaded, errors }
  }

  /** Download all cloud records for user → write to local IndexedDB */
  async downloadAll(userId: string): Promise<{ downloaded: number; errors: string[] }> {
    if (!supabase) return { downloaded: 0, errors: ['Supabase not configured'] }
    let downloaded = 0
    const errors: string[] = []

    this._setStatus({ type: 'syncing', detail: 'Downloading…' })

    for (const [store, table] of Object.entries(STORE_TABLE_MAP)) {
      try {
        this._setStatus({ type: 'syncing', detail: `Downloading ${store}…` })

        let data: CloudRow[]
        try {
          data = await fetchAllRows(table, userId, colsFor(store))
        } catch (e) {
          if (!isMissingTable(e)) errors.push(`${store}: ${this._describeError(e)}`)
          continue
        }
        if (data.length === 0) continue

        const db = await getDB()
        // Settings also hold this device's own sync/auth state — keep it.
        if (store !== 'settings') await db.clear(store as Parameters<typeof db.getAll>[0])
        for (const row of data) {
          const local = row.data as Record<string, unknown>
          if (!isSyncable(store, local)) continue
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await db.put(store as Parameters<typeof db.getAll>[0], local as any)
          downloaded++
        }
      } catch (e) {
        errors.push(`${store}: ${e}`)
      }
    }

    await setSetting('lastSyncAt', new Date().toISOString())
    this._setStatus(errors.length > 0
      ? { type: 'error', message: `${errors.length} store(s) failed` }
      : { type: 'synced', at: Date.now() })

    if (downloaded > 0) window.dispatchEvent(new CustomEvent('jeevan-data-reloaded'))
    return { downloaded, errors }
  }

  /** Merge: add cloud records that don't exist locally, keep local records */
  async mergeFromCloud(userId: string): Promise<{ merged: number; errors: string[] }> {
    if (!supabase) return { merged: 0, errors: ['Supabase not configured'] }
    let merged = 0
    const errors: string[] = []

    this._setStatus({ type: 'syncing', detail: 'Merging…' })

    for (const [store, table] of Object.entries(STORE_TABLE_MAP)) {
      try {
        const data = await fetchAllRows(table, userId, colsFor(store))
        if (data.length === 0) continue

        const db = await getDB()
        const localKeys = new Set(
          (await db.getAllKeys(store as Parameters<typeof db.getAll>[0])).map(String)
        )

        for (const row of data) {
          const local = row.data as Record<string, unknown>
          if (!isSyncable(store, local)) continue
          const key = String(local.id ?? local.date ?? local.key ?? '')
          if (!localKeys.has(key)) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await db.put(store as Parameters<typeof db.getAll>[0], local as any)
            merged++
          }
        }
      } catch (e) {
        if (!isMissingTable(e)) errors.push(`${store}: ${this._describeError(e)}`)
      }
    }

    // After merge, upload all local data so cloud is complete
    await this.uploadAll(userId)

    this._setStatus({ type: 'synced', at: Date.now() })
    return { merged, errors }
  }

  /** Upload every local record the cloud is missing, or has an older copy
      of. Catches everything the incremental queue never sees: data written
      before sign-in or before a store was wired into the queue, and Apple
      Health records the native layer writes straight into IndexedDB. This
      is what lets a fresh device (or the simulator) receive ALL of an
      account's data on sign-in, not just what happened to be queued. */
  async reconcileUpload(userId: string): Promise<{ uploaded: number; errors: string[] }> {
    if (!supabase) return { uploaded: 0, errors: ['Supabase not configured'] }
    let uploaded = 0
    const errors: string[] = []
    const db = await getDB()

    for (const [store, table] of Object.entries(STORE_TABLE_MAP)) {
      try {
        const local = (await db.getAll(store as Parameters<typeof db.getAll>[0]) as Record<string, unknown>[])
          .filter(r => isSyncable(store, r))
        if (local.length === 0) continue
        const cloud = await fetchAllRows(table, userId, SINGLETON_STORES.has(store) ? 'updated_at, data' : 'id, updated_at')

        let toUpload: Record<string, unknown>[]
        if (SINGLETON_STORES.has(store)) {
          const cloudTs = cloud[0]?.updated_at
          toUpload = local.filter(r => {
            if (!cloudTs) return true
            if (store === 'profile' && profileRichness(r) > profileRichness(cloud[0]?.data)) return true
            const ts = localTimestamp(r)
            return ts != null && new Date(ts) > new Date(cloudTs)
          })
        } else {
          const cloudTs = new Map(cloud.map(c => [String(c.id), c.updated_at]))
          toUpload = local.filter(r => {
            const id = String(r.id ?? r.date ?? r.key ?? '')
            const remote = cloudTs.get(id)
            if (!remote) return true // the cloud has never seen it
            const ts = localTimestamp(r)
            return ts != null && new Date(ts) > new Date(remote) // edited since last upload
          })
        }
        if (toUpload.length === 0) continue

        this._setStatus({ type: 'syncing', detail: `Backing up ${store}…` })
        await upsertChunked(table, toUpload.map(r => this._toCloudRow(store, r, userId)))
        uploaded += toUpload.length
      } catch (e) {
        if (!isMissingTable(e)) errors.push(`${store}: ${this._describeError(e)}`)
      }
    }
    this._lastReconcile = Date.now()
    return { uploaded, errors }
  }

  // ── Internal ─────────────────────────────────────────────────────────────────

  private _scheduleSoon(): void {
    if (this._draining) return
    if (this._debounce) clearTimeout(this._debounce)
    this._debounce = setTimeout(() => {
      if (navigator.onLine && this._userId) void this._runSync()
    }, 2_000)
  }

  private _start(): void {
    this._reconcileRequested = true
    window.addEventListener('native-health-sync-complete', this._nativeSyncHandler)
    this._onlineHandler()
    window.addEventListener('online', this._onlineHandler)
    window.addEventListener('offline', this._offlineHandler)

    this._timer = setInterval(() => {
      if (navigator.onLine) void this._runSync()
    }, 30_000)
  }

  private _stop(): void {
    if (this._timer) clearInterval(this._timer)
    window.removeEventListener('online', this._onlineHandler)
    window.removeEventListener('offline', this._offlineHandler)
    window.removeEventListener('native-health-sync-complete', this._nativeSyncHandler)
  }

  private _nativeSyncHandler = (): void => {
    this._reconcileRequested = true
    this._scheduleSoon()
  }

  private _onlineHandler = (): void => {
    if (this._userId) void this._runSync()
  }

  private _offlineHandler = (): void => {
    this._setStatus({ type: 'offline' })
  }

  private async _runSync(): Promise<void> {
    if (this._draining || !this._userId || !supabase || !navigator.onLine) return
    this._draining = true
    this._setStatus({ type: 'syncing' })

    try {
      // 1. Drain queue (incremental writes since last sync)
      await this._drainQueue(this._userId)

      // 2. Pull cloud changes newer than last sync
      await this._pullChanges(this._userId)

      // 3. Back up anything the cloud is missing — on launch/sign-in, after
      //    a native Apple Health sync, and every few minutes after that.
      if (this._reconcileRequested || Date.now() - this._lastReconcile > RECONCILE_EVERY_MS) {
        this._reconcileRequested = false
        await this.reconcileUpload(this._userId)
      }

      await setSetting('lastSyncAt', new Date().toISOString())

      // 3. Check for permanently failed entries (>= 5 attempts)
      const failedCount = await this._countFailedEntries(this._userId)
      if (failedCount > 0) {
        this._setStatus({ type: 'needs_attention', failed: failedCount })
      } else {
        this._setStatus({ type: 'synced', at: Date.now() })
      }
    } catch (e) {
      this._setStatus({ type: 'error', message: String(e) })
    } finally {
      this._draining = false
    }
  }

  private async _countFailedEntries(userId: string): Promise<number> {
    const db = await getDB()
    const all = await db.getAllFromIndex('sync_queue', 'by-user', userId)
    return all.filter(e => e.attempts >= WARN_THRESHOLD).length
  }

  private async _drainQueue(userId: string): Promise<void> {
    if (!supabase) return
    const pending = await getPending(userId)
    for (const entry of pending) {
      const table = STORE_TABLE_MAP[entry.store]
      if (!table) { await markSuccess(entry.id); continue }

      try {
        if (entry.operation === 'delete') {
          const { error } = await supabase
            .from(table)
            .delete()
            .eq('user_id', userId)
            .eq('id', entry.recordId)
          if (error) throw error
        } else {
          const row = this._toCloudRow(entry.store, entry.data as Record<string, unknown>, userId)
          const { error } = await supabase.from(table).upsert(row)
          if (error) throw error
        }
        await markSuccess(entry.id)
      } catch (e) {
        await markFailure(entry.id, this._describeError(e))
      }
    }
  }

  /** Supabase errors are plain objects with a `.message` (no useful
      `toString()`), so `String(e)` collapses to "[object Object]". */
  private _describeError(e: unknown): string {
    if (e instanceof Error) return e.message
    if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message)
    return String(e)
  }

  private async _pullChanges(userId: string): Promise<void> {
    if (!supabase) return
    // Bumped when pulls were missing data (pre-paging, a store's first
    // cloud table): forces one full re-pull per device so anything an
    // older version skipped still arrives. Merge rules below still apply.
    const FULL_PULL_VERSION = 2
    const pulledVersion = await getSetting<number>('sync.fullPullVersion', 0)
    const lastSyncAt = pulledVersion >= FULL_PULL_VERSION
      ? await getSetting<string | null>('lastSyncAt', null)
      : null
    let pulled = 0

    for (const [store, table] of Object.entries(STORE_TABLE_MAP)) {
      try {
        const data = await fetchAllRows(table, userId, colsFor(store), lastSyncAt)
        if (data.length === 0) continue

        const db = await getDB()
        for (const row of data) {
          const localRecord = row.data as Record<string, unknown>
          if (!isSyncable(store, localRecord)) continue
          const localKey = localRecord.id ?? localRecord.date ?? localRecord.key

          // Conflict resolution: cloud wins only if cloud updated_at is newer
          const existingLocal = localKey
            ? await db.get(store as Parameters<typeof db.get>[0], String(localKey)).catch(() => null)
            : null

          if (existingLocal && store === 'profile'
            && profileRichness(existingLocal) > profileRichness(localRecord)) continue
          if (existingLocal) {
            const localTs = (existingLocal as Record<string, unknown>).updatedAt as string | undefined
            const cloudTs = row.updated_at as string
            if (localTs && new Date(cloudTs) <= new Date(localTs)) continue
          }

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await db.put(store as Parameters<typeof db.get>[0], localRecord as any)
          pulled++
        }
      } catch {
        // Non-fatal — continue with other stores
      }
    }
    if (pulledVersion < FULL_PULL_VERSION) await setSetting('sync.fullPullVersion', FULL_PULL_VERSION)
    // Let open screens re-read what just arrived from another device. A
    // full re-pull reloads the page; a small incremental pull refreshes
    // in place so a form being filled in isn't reset.
    if (pulled > 0) {
      window.dispatchEvent(new CustomEvent(pulledVersion < FULL_PULL_VERSION ? 'jeevan-data-reloaded' : 'jeevan-data-changed'))
    }
  }

  private _toCloudRow(store: string, record: unknown, userId: string): Record<string, unknown> {
    const r = record as Record<string, unknown>
    const updatedAt =
      (r.updatedAt as string | undefined) ??
      (r.importedAt as string | undefined) ??
      (r.createdAt as string | undefined) ??
      new Date().toISOString()

    if (SINGLETON_STORES.has(store)) {
      return { user_id: userId, updated_at: updatedAt, data: record }
    }

    const id = r.id ?? r.date ?? r.key ?? crypto.randomUUID()
    return { id, user_id: userId, updated_at: updatedAt, data: record }
  }

  private _setStatus(s: SyncStatus): void {
    this._status = s
    this._listeners.forEach(cb => cb(s))
  }
}

export const syncEngine = new SyncEngine()

// ── Clear queue helper (exposed for auth sign-out) ────────────────────────────

export { clearQueueForUser }
