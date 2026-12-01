import { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'motion/react'
import { Camera, Video, Upload, X, Check, SwitchCamera, Calendar } from 'lucide-react'
import LiveCamera from '../components/LiveCamera'
import PhotoLightbox, { type LightboxEntry } from '../components/PhotoLightbox'
import DatePickerCalendar from '../components/DatePickerCalendar'
import { compressImageUnderBytes } from '../lib/imageUtils'
import { savePhoto, getPhotos, getPoseLabels, updatePhoto, deletePhoto } from '../db/progressPhotoStore'
import type { ProgressPhoto, ProgressPhotoPose } from '../db'
import { getLatestSnapshots } from '../db/healthStore'
import { localDateStr, kgToLbs, lbsToKg, formatFullDate } from '../data/config'
import './ProgressCheckIns.css'

type Pane = 'primary' | 'secondary'

/** A navigable lightbox viewing session — `primary` is always the same-date
    photo set being swiped through (vertically, within that one date — not
    across dates, which wouldn't make sense for a two-date comparison).
    `secondary`, when present, is Compare mode's other date, shown side by
    side and paged independently of `primary`. */
interface LightboxSession {
  primary: (LightboxEntry | null)[]
  secondary?: (LightboxEntry | null)[]
  primaryIndex: number
  secondaryIndex: number
}

/** Finds the logged weight closest in time to `targetDate` (within a year
    either side), for showing alongside a check-in photo as context — reuses
    the same snapshot source Coach's get_health_context already relies on,
    not a new data path. */
async function findClosestWeightLbs(targetDate: string): Promise<{ weightLbs: number; date: string } | null> {
  const snapshots = await getLatestSnapshots(365)
  const withWeight = snapshots.filter(s => s.weight != null)
  if (withWeight.length === 0) return null
  const targetMs = new Date(targetDate).getTime()
  let closest = withWeight[0]
  let closestDiffMs = Math.abs(new Date(closest.date).getTime() - targetMs)
  for (const s of withWeight) {
    const diffMs = Math.abs(new Date(s.date).getTime() - targetMs)
    if (diffMs < closestDiffMs) { closest = s; closestDiffMs = diffMs }
  }
  return { weightLbs: Math.round(kgToLbs(closest.weight!) * 10) / 10, date: closest.date }
}

function poseLabel(photo: Pick<ProgressPhoto, 'pose' | 'customLabel'>): string {
  if (photo.pose === 'custom') return photo.customLabel || 'Custom'
  if (photo.pose === 'side-left') return 'Side (L)'
  if (photo.pose === 'side-right') return 'Side (R)'
  return photo.pose.charAt(0).toUpperCase() + photo.pose.slice(1)
}

async function buildLightboxEntry(photo: ProgressPhoto): Promise<LightboxEntry> {
  // Caption is just the pose — the date/weight context lives in `meta`
  // instead of being dash-joined into one string, both for a cleaner look
  // and so the date always goes through formatFullDate (Month Day, Year)
  // rather than a raw YYYY-MM-DD string.
  const dateLabel = formatFullDate(photo.date)

  // A manually-corrected weight on the photo itself always wins over the
  // derived nearest-date lookup — it exists specifically to override a
  // wrong guess, so it would be strange for the guess to still show.
  if (photo.weightKg != null) {
    const weightLbs = kgToLbs(photo.weightKg)
    return {
      photoId: photo.id,
      photoDataUrl: photo.photoDataUrl,
      caption: poseLabel(photo),
      meta: `${dateLabel} · ${weightLbs} lbs`,
      date: photo.date,
      weightLbs,
    }
  }
  const weight = await findClosestWeightLbs(photo.date)
  const sameDayWeight = weight && weight.date === photo.date
  return {
    photoId: photo.id,
    photoDataUrl: photo.photoDataUrl,
    caption: poseLabel(photo),
    meta: weight
      ? sameDayWeight
        ? `${dateLabel} · ${weight.weightLbs} lbs that day`
        : `${dateLabel} · ${weight.weightLbs} lbs (closest reading, ${formatFullDate(weight.date)})`
      : dateLabel,
    date: photo.date,
    weightLbs: null,
  }
}

const PRESET_POSES: { pose: ProgressPhotoPose; label: string }[] = [
  { pose: 'front', label: 'Front' },
  { pose: 'back', label: 'Back' },
  { pose: 'side-left', label: 'Side (L)' },
  { pose: 'side-right', label: 'Side (R)' },
  { pose: 'flexed', label: 'Flexed' },
]

const MAX_FRAMES = 60
const CAPTURE_INTERVAL_MS = 120

interface CapturedFrame { url: string; blob: Blob }

/** Record-and-pick-a-frame, without ever recording an actual video file.
    An earlier version used MediaRecorder to capture a real clip, then
    played that blob back in a <video> to scrub through it — but a blob
    one browser engine can RECORD isn't always one its own <video> element
    can PLAY BACK (a real, confirmed codec/container mismatch: Safari/
    WebKit, this app's actual native iOS wrapper, couldn't decode what it
    had just recorded, producing a permanently black review screen no
    matter which container/codec was requested). This sidesteps that
    entire class of bug by never producing a video file at all: while
    "recording," it just snapshots the live camera feed to a canvas every
    ~120ms (the exact same canvas-capture technique the single-photo flow
    already uses successfully), building up a short filmstrip of real
    JPEG frames in memory. Reviewing/scrubbing is then just paging through
    that array of plain images — nothing to decode, nothing that can come
    back black. */
function VideoFrameCapture({ onFrame, onClose }: { onFrame: (blob: Blob) => void; onClose: () => void }) {
  const liveVideoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const captureIntervalRef = useRef<ReturnType<typeof setInterval>>()
  const framesRef = useRef<CapturedFrame[]>([])
  const [phase, setPhase] = useState<'recording' | 'reviewing'>('recording')
  const [recording, setRecording] = useState(false)
  const [frames, setFrames] = useState<CapturedFrame[]>([])
  const [frameIndex, setFrameIndex] = useState(0)
  const [failed, setFailed] = useState(false)
  const [tooShort, setTooShort] = useState(false)
  const [savedCount, setSavedCount] = useState(0)
  // getUserMedia resolves asynchronously — without this, "Start Recording"
  // renders immediately but a tap before the stream actually arrives would
  // silently no-op, with zero feedback to the user. LiveCamera.tsx already
  // guards its shutter button the same way.
  const [cameraReady, setCameraReady] = useState(false)
  // Defaults to front-facing — this is built for a continuous rep-check/
  // pose recording where the user is usually recording themselves, unlike
  // LiveCamera's single-shot photo (which defaults to the back camera).
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user')

  function acquireCamera() {
    setCameraReady(false)
    return navigator.mediaDevices.getUserMedia({ video: { facingMode }, audio: false })
      .then(stream => {
        streamRef.current = stream
        if (liveVideoRef.current) liveVideoRef.current.srcObject = stream
        setCameraReady(true)
        return stream
      })
  }

  useEffect(() => {
    let cancelled = false
    if (!navigator.mediaDevices?.getUserMedia) {
      setFailed(true)
      return
    }
    acquireCamera().catch(() => { if (!cancelled) setFailed(true) })
    return () => {
      cancelled = true
      if (captureIntervalRef.current) clearInterval(captureIntervalRef.current)
      streamRef.current?.getTracks().forEach(t => t.stop())
      framesRef.current.forEach(f => URL.revokeObjectURL(f.url))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facingMode])

  function snapshotFrame(): Promise<CapturedFrame | null> {
    const video = liveVideoRef.current
    if (!video || !video.videoWidth) return Promise.resolve(null)
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return Promise.resolve(null)
    ctx.drawImage(video, 0, 0)
    return new Promise(resolve => {
      canvas.toBlob(blob => resolve(blob ? { url: URL.createObjectURL(blob), blob } : null), 'image/jpeg', 0.9)
    })
  }

  function startRecording() {
    setTooShort(false)
    framesRef.current = []
    setRecording(true)
    captureIntervalRef.current = setInterval(async () => {
      if (framesRef.current.length >= MAX_FRAMES) { stopRecording(); return }
      const frame = await snapshotFrame()
      if (frame) framesRef.current = [...framesRef.current, frame]
    }, CAPTURE_INTERVAL_MS)
  }

  function stopRecording() {
    if (captureIntervalRef.current) clearInterval(captureIntervalRef.current)
    setRecording(false)
    streamRef.current?.getTracks().forEach(t => t.stop())
    if (framesRef.current.length === 0) {
      setTooShort(true)
      return
    }
    setFrames(framesRef.current)
    setFrameIndex(framesRef.current.length - 1)
    setPhase('reviewing')
  }

  function retryAfterTooShort() {
    setTooShort(false)
    setFailed(false)
    acquireCamera().catch(() => setFailed(true))
  }

  function captureCurrentFrame() {
    const frame = frames[frameIndex]
    if (!frame) return
    onFrame(frame.blob)
    setSavedCount(c => c + 1)
  }

  function stepFrame(delta: number) {
    setFrameIndex(i => Math.min(frames.length - 1, Math.max(0, i + delta)))
  }

  if (failed) {
    return createPortal(
      <div className="vfc-overlay vfc-overlay--fallback">
        <p>Couldn't access the camera for video — you can still take single photos instead.</p>
        <button className="vfc-done-btn" onClick={onClose}>Close</button>
      </div>,
      document.body
    )
  }

  return createPortal(
    <div className="vfc-overlay">
      <button className="vfc-close" onClick={onClose} aria-label="Close"><X size={20} /></button>

      {phase === 'recording' ? (
        <>
          <video ref={liveVideoRef} autoPlay playsInline muted className="vfc-video" />
          {recording && <div className="vfc-recording-badge"><span className="vfc-recording-dot" /> Recording…</div>}
          {!recording && (
            <button
              className="vfc-flip-btn"
              onClick={() => setFacingMode(m => m === 'user' ? 'environment' : 'user')}
              aria-label="Switch camera"
            >
              <SwitchCamera size={16} />
            </button>
          )}
          {tooShort && (
            <div className="vfc-too-short">
              <p>That was too quick to capture — hold Start Recording a little longer.</p>
              <button className="vfc-done-btn" onClick={retryAfterTooShort}>Try Again</button>
            </div>
          )}
          <div className="vfc-controls">
            {!recording ? (
              <button className="vfc-record-btn" onClick={startRecording} disabled={!cameraReady}>
                {cameraReady ? 'Start Recording' : 'Starting camera…'}
              </button>
            ) : (
              <button className="vfc-stop-btn" onClick={stopRecording}>Stop</button>
            )}
          </div>
        </>
      ) : (
        <>
          <img src={frames[frameIndex]?.url} className="vfc-video" alt="Captured frame" />
          <div className="vfc-scrub-controls">
            {savedCount > 0 && <div className="vfc-saved-count">{savedCount} frame{savedCount === 1 ? '' : 's'} saved</div>}
            <input
              className="vfc-scrub-range"
              type="range" min={0} max={Math.max(0, frames.length - 1)} step={1} value={frameIndex}
              onChange={e => setFrameIndex(Number(e.target.value))}
            />
            <div className="vfc-scrub-row">
              <button onClick={() => stepFrame(-1)}>Prev</button>
              <button className="vfc-capture-btn" onClick={captureCurrentFrame}>
                <Camera size={16} /> Save This Frame
              </button>
              <button onClick={() => stepFrame(1)}>Next</button>
            </div>
            <button className="vfc-done-btn" onClick={onClose}>Done</button>
          </div>
        </>
      )}
    </div>,
    document.body
  )
}

function PoseChips({ selected, onSelect, extraLabels }: {
  selected: ProgressPhotoPose | 'all' | null
  onSelect: (pose: ProgressPhotoPose, customLabel?: string) => void
  extraLabels: string[]
}) {
  return (
    <div className="pci-pose-chips">
      {PRESET_POSES.map(p => (
        <button
          key={p.pose}
          className={`pci-chip ${selected === p.pose ? 'pci-chip--active' : ''}`}
          onClick={() => onSelect(p.pose)}
        >
          {p.label}
        </button>
      ))}
      {extraLabels.map(label => (
        <button
          key={label}
          className={`pci-chip ${selected === 'custom' ? 'pci-chip--active' : ''}`}
          onClick={() => onSelect('custom', label)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

interface StagedPhoto {
  localId: string
  dataUrl: string
  pose: ProgressPhotoPose | null
  customLabel: string
  customInputOpen: boolean
  saving: boolean
}

function genLocalId() { return `staged_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }

/** The Capture/Compare photo check-in UI — mounted as the default view of
    the Progress tab (see WorkoutProgressPage.tsx) rather than its own
    route, per explicit request to make check-ins "the first thing they see
    when they click progress." No page chrome of its own (sub-nav, header)
    — the parent page owns that. */
export default function CheckInsSection() {
  const [mode, setMode] = useState<'capture' | 'compare'>('capture')

  // ── Capture state ── a list, not a single slot: scrubbing a recording can
  // produce several captured frames before the user tags/saves any of them,
  // so each one needs its own card rather than overwriting the last.
  const [staged, setStaged] = useState<StagedPhoto[]>([])
  const [showCamera, setShowCamera] = useState(false)
  const [showRecorder, setShowRecorder] = useState(false)
  const [sessionSavedCount, setSessionSavedCount] = useState(0)
  const [knownCustomLabels, setKnownCustomLabels] = useState<string[]>([])

  // ── Compare state ──
  const [filterPose, setFilterPose] = useState<ProgressPhotoPose | 'all'>('all')
  const [filterCustomLabel, setFilterCustomLabel] = useState<string | undefined>(undefined)
  const [dateA, setDateA] = useState('')
  const [dateB, setDateB] = useState('')
  const [comparePhotos, setComparePhotos] = useState<ProgressPhoto[]>([])
  const [compareCustomLabels, setCompareCustomLabels] = useState<string[]>([])
  const [lightboxSession, setLightboxSession] = useState<LightboxSession | null>(null)
  const [stagedLightbox, setStagedLightbox] = useState<{ photoDataUrl: string } | null>(null)
  const [progression, setProgression] = useState<{ daysBetween: number; weightDeltaLbs: number | null } | null>(null)
  const [pickingDate, setPickingDate] = useState<'A' | 'B' | null>(null)
  const uploadInputRef = useRef<HTMLInputElement>(null)

  const loadCustomLabels = useCallback(async () => {
    const labels = await getPoseLabels()
    const custom = labels.filter(l => l.pose === 'custom').map(l => l.label)
    setKnownCustomLabels(custom)
    setCompareCustomLabels(custom)
  }, [])

  useEffect(() => { void loadCustomLabels() }, [loadCustomLabels])

  const refreshComparePhotos = useCallback(async () => {
    const filter = filterPose === 'all'
      ? undefined
      : { pose: filterPose, customLabel: filterPose === 'custom' ? filterCustomLabel : undefined }
    const all = await getPhotos(filter)
    setComparePhotos(all)
  }, [filterPose, filterCustomLabel])

  // Loaded regardless of which tab is active — Capture now shows a full
  // history list too, not just Compare's grid, so both need this.
  useEffect(() => { void refreshComparePhotos() }, [refreshComparePhotos])

  // Days-between + weight delta between the two selected dates, when both
  // are set — factual framing only ("+2.3 lbs" / "no change"), nothing
  // invented about what the photos themselves show.
  useEffect(() => {
    if (!dateA || !dateB) { setProgression(null); return }
    let cancelled = false
    Promise.all([findClosestWeightLbs(dateA), findClosestWeightLbs(dateB)]).then(([wA, wB]) => {
      if (cancelled) return
      const daysBetween = Math.round(Math.abs(new Date(dateB).getTime() - new Date(dateA).getTime()) / 86_400_000)
      const weightDeltaLbs = wA && wB ? Math.round((wB.weightLbs - wA.weightLbs) * 10) / 10 : null
      setProgression({ daysBetween, weightDeltaLbs })
    })
    return () => { cancelled = true }
  }, [dateA, dateB])

  /** Opens a swipe-paged session for one date's photos — the main "All"
      grid groups by date too (every photo sharing `clicked.date`, already
      narrowed by the active pose filter since `list` is `comparePhotos`),
      so swiping browses other shots from that same day, never a different
      date. */
  async function openGridLightbox(clicked: ProgressPhoto, list: ProgressPhoto[]) {
    const sameDate = list.filter(p => p.date === clicked.date)
    const entries = await Promise.all(sameDate.map(buildLightboxEntry))
    const index = sameDate.findIndex(p => p.id === clicked.id)
    setLightboxSession({ primary: entries, primaryIndex: Math.max(0, index), secondaryIndex: 0 })
  }

  /** Horizontal swipe in the single-photo viewer — moves to the adjacent
      check-in DATE (a whole new `primary` list), not just the next index
      within the current one. `comparePhotos` is already newest-first
      (getPhotos()'s own sort), so "next" steps deeper into history
      (older) and "prev" steps back toward the most recent — only wired up
      for the grid/history viewer, never Compare's side-by-side session. */
  async function handleSwipeDate(direction: 'prev' | 'next') {
    const currentDate = lightboxSession?.primary[0]?.date
    if (!currentDate) return
    const uniqueDates = Array.from(new Set(comparePhotos.map(p => p.date)))
    const idx = uniqueDates.indexOf(currentDate)
    if (idx === -1) return
    const targetIdx = direction === 'next' ? idx + 1 : idx - 1
    if (targetIdx < 0 || targetIdx >= uniqueDates.length) return
    const sameDate = comparePhotos.filter(p => p.date === uniqueDates[targetIdx])
    const entries = await Promise.all(sameDate.map(buildLightboxEntry))
    setLightboxSession({ primary: entries, primaryIndex: 0, secondaryIndex: 0 })
  }

  /** Opens the Compare-mode side-by-side session — `aList`/`bList` are each
      one date's full photo set (already pose-filtered); each pane pages
      through its own list independently, they don't move together. */
  async function openComparePair(aList: ProgressPhoto[], bList: ProgressPhoto[], pane: Pane, clickedIndex: number) {
    const [primary, secondary] = await Promise.all([
      Promise.all(aList.map(buildLightboxEntry)),
      Promise.all(bList.map(buildLightboxEntry)),
    ])
    setLightboxSession({
      primary, secondary,
      primaryIndex: pane === 'primary' ? clickedIndex : 0,
      secondaryIndex: pane === 'secondary' ? clickedIndex : 0,
    })
  }

  async function handleLightboxSave(pane: Pane, photoId: string, changes: { date: string; weightLbs: number | null }) {
    const updated = await updatePhoto(photoId, {
      date: changes.date,
      weightKg: changes.weightLbs != null ? lbsToKg(changes.weightLbs) : null,
    })
    if (!updated) return
    await refreshComparePhotos()
    const newEntry = await buildLightboxEntry(updated)
    patchLightboxEntry(pane, photoId, newEntry)
  }

  async function handleLightboxSavePhoto(pane: Pane, photoId: string, newDataUrl: string) {
    const updated = await updatePhoto(photoId, { photoDataUrl: newDataUrl })
    if (!updated) return
    await refreshComparePhotos()
    const newEntry = await buildLightboxEntry(updated)
    patchLightboxEntry(pane, photoId, newEntry)
  }

  /** Replaces one photo's entry in whichever pane's array holds it, by
      photoId rather than by array position — each pane's current position
      lives inside PhotoLightbox's own LightboxPane state now (it pages
      independently), so this component only ever knows the photo's id,
      not which index it's currently sitting at. */
  function patchLightboxEntry(pane: Pane, photoId: string, newEntry: LightboxEntry) {
    setLightboxSession(session => {
      if (!session) return session
      const key = pane === 'secondary' ? 'secondary' : 'primary'
      const arr = session[key]
      if (!arr) return session
      const next = arr.map(e => (e?.photoId === photoId ? newEntry : e))
      return { ...session, [key]: next }
    })
  }

  async function handleLightboxDelete(_pane: Pane, photoId: string) {
    await deletePhoto(photoId)
    setLightboxSession(null)
    await refreshComparePhotos()
  }

  async function handleStagedBlob(blob: Blob) {
    const dataUrl = await compressImageUnderBytes(blob, 1_500_000, 1600)
    setStaged(cur => [...cur, { localId: genLocalId(), dataUrl, pose: null, customLabel: '', customInputOpen: false, saving: false }])
  }

  function updateStaged(localId: string, patch: Partial<StagedPhoto>) {
    setStaged(cur => cur.map(s => (s.localId === localId ? { ...s, ...patch } : s)))
  }

  function discardStaged(localId: string) {
    setStaged(cur => cur.filter(s => s.localId !== localId))
  }

  async function saveStaged(localId: string) {
    const item = staged.find(s => s.localId === localId)
    if (!item || !item.pose || item.saving) return
    if (item.pose === 'custom' && !item.customLabel.trim()) return
    updateStaged(localId, { saving: true })
    try {
      await savePhoto({
        date: localDateStr(),
        pose: item.pose,
        customLabel: item.pose === 'custom' ? item.customLabel.trim() : undefined,
        photoDataUrl: item.dataUrl,
      })
      setStaged(cur => cur.filter(s => s.localId !== localId))
      setSessionSavedCount(c => c + 1)
      await loadCustomLabels()
    } catch {
      updateStaged(localId, { saving: false })
    }
  }

  const photosA = dateA ? comparePhotos.filter(p => p.date === dateA) : []
  const photosB = dateB ? comparePhotos.filter(p => p.date === dateB) : []
  const showingCompare = !!dateA || !!dateB

  return (
    <div className="progress-checkins-section">
      <div className="pci-mode-toggle">
        <button className={mode === 'capture' ? 'pci-mode-active' : ''} onClick={() => setMode('capture')}>Capture</button>
        <button className={mode === 'compare' ? 'pci-mode-active' : ''} onClick={() => setMode('compare')}>Compare</button>
      </div>

      {mode === 'capture' && (
        <div className="pci-capture">
          <div className="pci-capture-actions">
            <button className="pci-capture-btn" onClick={() => setShowCamera(true)}>
              <Camera size={22} />
              <span>Take Photo</span>
            </button>
            <button className="pci-capture-btn" onClick={() => setShowRecorder(true)}>
              <Video size={22} />
              <span>Record &amp; Pick Frames</span>
            </button>
            <button className="pci-capture-btn" onClick={() => uploadInputRef.current?.click()}>
              <Upload size={22} />
              <span>Upload</span>
            </button>
            <input
              ref={uploadInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={e => { const f = e.target.files?.[0]; if (f) void handleStagedBlob(f) }}
            />
          </div>

          {sessionSavedCount > 0 && staged.length === 0 && (
            <div className="pci-saved-note"><Check size={14} /> {sessionSavedCount} saved to your check-ins this session.</div>
          )}

          {staged.map(item => (
            <div key={item.localId} className="pci-stage">
              <img
                src={item.dataUrl}
                alt=""
                className="pci-stage-img"
                onClick={() => setStagedLightbox({ photoDataUrl: item.dataUrl })}
              />

              <div className="pci-stage-pose">
                <PoseChips
                  selected={item.pose}
                  extraLabels={knownCustomLabels}
                  onSelect={(pose, label) => {
                    if (pose === 'custom') {
                      updateStaged(item.localId, { pose: 'custom', customLabel: label ?? '', customInputOpen: !label })
                    } else {
                      updateStaged(item.localId, { pose, customInputOpen: false })
                    }
                  }}
                />
                <button
                  className={`pci-chip ${item.pose === 'custom' && item.customInputOpen ? 'pci-chip--active' : ''}`}
                  onClick={() => updateStaged(item.localId, { pose: 'custom', customInputOpen: true, customLabel: '' })}
                >
                  Custom…
                </button>
              </div>

              {item.pose === 'custom' && item.customInputOpen && (
                <input
                  className="pci-custom-input"
                  placeholder="e.g. vacuum pose"
                  value={item.customLabel}
                  onChange={e => updateStaged(item.localId, { customLabel: e.target.value })}
                  autoFocus
                />
              )}

              <div className="pci-stage-actions">
                <button className="pci-discard-btn" onClick={() => discardStaged(item.localId)}>Discard</button>
                <button
                  className="pci-save-btn"
                  onClick={() => void saveStaged(item.localId)}
                  disabled={!item.pose || item.saving || (item.pose === 'custom' && !item.customLabel.trim())}
                >
                  {item.saving ? 'Saving…' : 'Save'}
                </button>
              </div>
            </div>
          ))}

          {comparePhotos.length > 0 && (
            <div className="pci-history">
              <div className="pci-history-title">Your Check-Ins</div>
              <div className="pci-grid">
                {comparePhotos.map(p => (
                  <div key={p.id} className="pci-grid-item" onClick={() => void openGridLightbox(p, comparePhotos)}>
                    <motion.img src={p.photoDataUrl} alt="" layoutId={`ckin-photo-${p.id}`} />
                    <span>{formatFullDate(p.date)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {mode === 'compare' && (
        <div className="pci-compare">
          <div className="pci-chip-row">
            {/* "All" first — rendered after the pose chips (its logical
                "reset" position) it was consistently the one left-over chip
                wrapping onto its own row; first position always lands on
                row one regardless of how the rest wrap. */}
            <button
              className={`pci-chip pci-chip--all ${filterPose === 'all' ? 'pci-chip--active' : ''}`}
              onClick={() => { setFilterPose('all'); setFilterCustomLabel(undefined) }}
            >
              All
            </button>
            <PoseChips
              selected={filterPose}
              extraLabels={compareCustomLabels}
              onSelect={(pose, label) => {
                setFilterPose(pose)
                setFilterCustomLabel(pose === 'custom' ? label : undefined)
              }}
            />
          </div>

          <div className="pci-date-row">
            <button className="pci-date-btn" onClick={() => setPickingDate('A')}>
              <Calendar size={14} /> {dateA ? formatFullDate(dateA) : 'Date'}
            </button>
            <span className="pci-date-vs">vs</span>
            <button className="pci-date-btn" onClick={() => setPickingDate('B')}>
              <Calendar size={14} /> {dateB ? formatFullDate(dateB) : 'Date'}
            </button>
          </div>
          {(dateA || dateB) && (
            <button className="pci-clear-dates" onClick={() => { setDateA(''); setDateB('') }}>Clear</button>
          )}

          {showingCompare ? (
            <>
              {progression && (
                <div className="pci-progression">
                  {progression.daysBetween} day{progression.daysBetween === 1 ? '' : 's'} apart
                  {progression.weightDeltaLbs != null && (
                    progression.weightDeltaLbs === 0
                      ? ' — no change in weight'
                      : ` — ${progression.weightDeltaLbs > 0 ? '+' : ''}${progression.weightDeltaLbs} lbs`
                  )}
                </div>
              )}
              <div className="pci-compare-grid">
                <div className="pci-compare-col">
                  <div className="pci-compare-col-label">{dateA ? formatFullDate(dateA) : 'Pick A Date'}</div>
                  {photosA.length > 0 ? photosA.map((p, i) => (
                    <img key={p.id} src={p.photoDataUrl} alt="" className="pci-compare-img" onClick={() => void openComparePair(photosA, photosB, 'primary', i)} />
                  )) : <div className="pci-compare-empty">No photo for this date/pose.</div>}
                </div>
                <div className="pci-compare-col">
                  <div className="pci-compare-col-label">{dateB ? formatFullDate(dateB) : 'Pick A Date'}</div>
                  {photosB.length > 0 ? photosB.map((p, i) => (
                    <img key={p.id} src={p.photoDataUrl} alt="" className="pci-compare-img" onClick={() => void openComparePair(photosA, photosB, 'secondary', i)} />
                  )) : <div className="pci-compare-empty">No photo for this date/pose.</div>}
                </div>
              </div>
            </>
          ) : (
            <div className="pci-grid">
              {comparePhotos.length === 0 ? (
                <div className="pci-empty">No check-ins yet{filterPose !== 'all' ? ' for this pose' : ''}.</div>
              ) : comparePhotos.map(p => (
                <div key={p.id} className="pci-grid-item" onClick={() => void openGridLightbox(p, comparePhotos)}>
                  <motion.img src={p.photoDataUrl} alt="" layoutId={`ckin-photo-${p.id}`} />
                  <span>{formatFullDate(p.date)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {showCamera && (
        <LiveCamera
          onCapture={async blob => { setShowCamera(false); await handleStagedBlob(blob) }}
          onClose={() => setShowCamera(false)}
        />
      )}
      {showRecorder && (
        <VideoFrameCapture
          onFrame={blob => void handleStagedBlob(blob)}
          onClose={() => setShowRecorder(false)}
        />
      )}
      {lightboxSession && (
        <PhotoLightbox
          primary={lightboxSession.primary}
          secondary={lightboxSession.secondary}
          primaryInitialIndex={lightboxSession.primaryIndex}
          secondaryInitialIndex={lightboxSession.secondaryIndex}
          onClose={() => setLightboxSession(null)}
          onSave={handleLightboxSave}
          onDelete={handleLightboxDelete}
          onSavePhoto={handleLightboxSavePhoto}
          onSwipeDate={lightboxSession.secondary ? undefined : d => void handleSwipeDate(d)}
        />
      )}
      {stagedLightbox && (
        <PhotoLightbox
          primary={[{ photoDataUrl: stagedLightbox.photoDataUrl, caption: 'Not saved yet' }]}
          onClose={() => setStagedLightbox(null)}
        />
      )}
      {pickingDate && (
        <DatePickerCalendar
          value={(pickingDate === 'A' ? dateA : dateB) || localDateStr()}
          markedDates={new Set(comparePhotos.map(p => p.date))}
          maxDate={localDateStr()}
          onChange={date => { if (pickingDate === 'A') setDateA(date); else setDateB(date); setPickingDate(null) }}
          onClose={() => setPickingDate(null)}
        />
      )}
    </div>
  )
}
