import { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'motion/react'
import { Camera, Video, Upload, X, Check, SwitchCamera, Calendar, ChevronLeft, ChevronRight, Plus, User } from 'lucide-react'
import LiveCamera from '../components/LiveCamera'
import PhotoLightbox, { type LightboxEntry } from '../components/PhotoLightbox'
import DatePickerCalendar from '../components/DatePickerCalendar'
import { compressImageUnderBytes } from '../lib/imageUtils'
import { savePhoto, getPhotos, updatePhoto, deletePhoto } from '../db/progressPhotoStore'
import type { ProgressPhoto } from '../db'
import { getLatestSnapshots } from '../db/healthStore'
import { getSetting, setSetting } from '../db/index'
import { allTags, customTag, matchesTag, tagFor, type PhotoTag } from '../lib/photoTags'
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
  return tagFor(photo).label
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

/** No time limit — recording runs until the user taps Stop. To keep memory
    bounded on a long take, frames are downscaled, and once the strip gets
    long every other frame is dropped and the capture rate halves. */
const THIN_AT_FRAMES = 360
const CAPTURE_INTERVAL_MS = 120
const MAX_FRAME_WIDTH = 1280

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
/** Drag-to-scrub that moves RELATIVE to where the finger lands — tapping
    the start of the bar doesn't jump there; sliding left/right steps
    through frames smoothly, like swiping. Works on the bar and the image. */
function useRelativeScrub(count: number, index: number, onChange: (i: number) => void) {
  const trackRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; start: number; perPx: number } | null>(null)
  const idxRef = useRef(index)
  idxRef.current = index
  function down(e: React.PointerEvent, perPx: number) {
    if (count < 2) return
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    drag.current = { x: e.clientX, start: idxRef.current, perPx }
  }
  function move(e: React.PointerEvent) {
    const d = drag.current
    if (!d) return
    const next = Math.max(0, Math.min(count - 1, Math.round(d.start + (e.clientX - d.x) * d.perPx)))
    if (next !== idxRef.current) onChange(next)
  }
  function up() { drag.current = null }
  const widthPerFrame = () => (trackRef.current?.clientWidth || 300) / Math.max(1, count - 1)
  return {
    trackRef,
    // Bar: one full bar-width of drag = the whole recording.
    track: {
      onPointerDown: (e: React.PointerEvent) => down(e, 1 / widthPerFrame()),
      onPointerMove: move, onPointerUp: up, onPointerCancel: up,
    },
    // Image: finer — a full screen-width swipe covers about a third of it.
    surface: {
      onPointerDown: (e: React.PointerEvent) => down(e, 1 / (widthPerFrame() * 3) ),
      onPointerMove: move, onPointerUp: up, onPointerCancel: up,
      style: { touchAction: 'none' as const },
    },
  }
}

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
    const scale = Math.min(1, MAX_FRAME_WIDTH / video.videoWidth)
    canvas.width = Math.round(video.videoWidth * scale)
    canvas.height = Math.round(video.videoHeight * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return Promise.resolve(null)
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    return new Promise(resolve => {
      canvas.toBlob(blob => resolve(blob ? { url: URL.createObjectURL(blob), blob } : null), 'image/jpeg', 0.9)
    })
  }

  const strideRef = useRef(1)
  const tickRef = useRef(0)
  const [elapsed, setElapsed] = useState(0)
  const startedAtRef = useRef(0)
  function startRecording() {
    setTooShort(false)
    framesRef.current = []
    strideRef.current = 1
    tickRef.current = 0
    startedAtRef.current = Date.now()
    setElapsed(0)
    setRecording(true)
    captureIntervalRef.current = setInterval(async () => {
      setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000))
      if (tickRef.current++ % strideRef.current !== 0) return
      const frame = await snapshotFrame()
      if (!frame) return
      let next = [...framesRef.current, frame]
      if (next.length >= THIN_AT_FRAMES) {
        next.filter((_, i) => i % 2 === 1).forEach(f => URL.revokeObjectURL(f.url))
        next = next.filter((_, i) => i % 2 === 0)
        strideRef.current *= 2
      }
      framesRef.current = next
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
  const scrub = useRelativeScrub(frames.length, frameIndex, setFrameIndex)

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
          {recording && <div className="vfc-recording-badge"><span className="vfc-recording-dot" /> Recording · {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</div>}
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
          <img src={frames[frameIndex]?.url} className="vfc-video" alt="Captured frame" {...scrub.surface} />
          <div className="vfc-scrub-controls">
            {savedCount > 0 && <div className="vfc-saved-count">{savedCount} frame{savedCount === 1 ? '' : 's'} saved</div>}
            <div className="vfc-scrub-track" ref={scrub.trackRef} {...scrub.track}
              role="slider" aria-label="Frame" aria-valuemin={1} aria-valuemax={frames.length} aria-valuenow={frameIndex + 1}>
              <div className="vfc-scrub-thumb" style={{ left: `${frames.length > 1 ? frameIndex / (frames.length - 1) * 100 : 0}%` }} />
            </div>
            <div className="vfc-scrub-meta">Frame {frameIndex + 1} of {frames.length} · swipe anywhere to scrub</div>
            <div className="vfc-scrub-row">
              <button className="vfc-arrow-btn" onClick={() => stepFrame(-1)} disabled={frameIndex === 0} aria-label="Previous frame"><ChevronLeft size={22} /></button>
              <button className="vfc-capture-btn" onClick={captureCurrentFrame}>
                <Camera size={16} /> Save This Frame
              </button>
              <button className="vfc-arrow-btn" onClick={() => stepFrame(1)} disabled={frameIndex >= frames.length - 1} aria-label="Next frame"><ChevronRight size={22} /></button>
            </div>
            <button className="vfc-done-btn" onClick={onClose}>Done</button>
          </div>
        </>
      )}
    </div>,
    document.body
  )
}

/** Tag chips with colour dots, plus a "+" chip to create a custom tag. */
function TagChips({ tags, selectedKey, selectedKeys, onSelect, onAdd, includeAll }: {
  tags: PhotoTag[]
  selectedKey?: string | null
  /** Multi-select: every key listed is lit. */
  selectedKeys?: string[]
  onSelect: (tag: PhotoTag | 'all') => void
  onAdd: (label: string) => void
  includeAll?: boolean
}) {
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState('')
  function commit() {
    const l = draft.trim()
    if (l) onAdd(l)
    setDraft(''); setAdding(false)
  }
  return (
    <div className="pci-tags">
      {includeAll && (
        <button type="button" className={`pci-tag ${selectedKey === 'all' ? 'pci-tag--active' : ''}`} onClick={() => onSelect('all')}>All</button>
      )}
      {tags.map(t => (
        <button key={t.key} type="button" className={`pci-tag ${selectedKey === t.key || selectedKeys?.includes(t.key) ? 'pci-tag--active' : ''}`}
          style={{ ['--tag' as string]: t.color }} onClick={() => onSelect(t)}>
          <span className="pci-tag-dot" /><span className="pci-tag-label">{t.label}</span>
        </button>
      ))}
      {adding ? (
        <span className="pci-tag-new">
          <input autoFocus value={draft} placeholder="Custom Tag" maxLength={24}
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { setAdding(false); setDraft('') } }}
            onBlur={commit} />
        </span>
      ) : (
        <button type="button" className="pci-tag pci-tag--add" onClick={() => setAdding(true)} aria-label="Add a tag"><Plus size={14} /></button>
      )}
    </div>
  )
}

/** Two people with a divider — the Compare action's icon. */
function CompareIcon({ size = 22 }: { size?: number }) {
  return (
    <span className="pci-compare-icon" style={{ height: size }}>
      <User size={size * 0.82} /><span className="pci-compare-icon-line" /><User size={size * 0.82} />
    </span>
  )
}

function PhotoTagBadge({ photo }: { photo: ProgressPhoto }) {
  const t = tagFor(photo)
  return <span className="pci-badge" style={{ ['--tag' as string]: t.color }}><span className="pci-tag-dot" /><span className="pci-tag-label">{t.label}</span></span>
}

interface StagedPhoto {
  localId: string
  dataUrl: string
  tagKey: string | null
  saving: boolean
}

function genLocalId() { return `staged_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }

const TAGS_KEY = 'photo-tags'

/** Progress photos — capture, browse by tag, and compare, all on one page
    (the Progress tab's default view; the parent page owns the chrome). */
export default function CheckInsSection() {
  const [staged, setStaged] = useState<StagedPhoto[]>([])
  const [showCamera, setShowCamera] = useState(false)
  const [showRecorder, setShowRecorder] = useState(false)
  const [sessionSavedCount, setSessionSavedCount] = useState(0)
  const [customLabels, setCustomLabels] = useState<string[]>([])
  const [photos, setPhotos] = useState<ProgressPhoto[]>([])
  const [filterKeys, setFilterKeys] = useState<string[]>([])
  const toggleKey = (list: string[], k: string) => (list.includes(k) ? list.filter(x => x !== k) : [...list, k])
  const matchesAny = (p: ProgressPhoto, keys: string[]) => keys.length === 0 || keys.some(k => matchesTag(p, k))

  // Compare (date vs date) — opened by the Compare action
  const [comparing, setComparing] = useState(false)
  const [dateA, setDateA] = useState('')
  const [dateB, setDateB] = useState('')
  const [pickingDate, setPickingDate] = useState<'A' | 'B' | null>(null)
  const [progression, setProgression] = useState<{ daysBetween: number; weightDeltaLbs: number | null } | null>(null)

  // Photo-to-photo compare picker (from the viewer's Compare button)
  const [pairBase, setPairBase] = useState<ProgressPhoto | null>(null)
  const [pairFilter, setPairFilter] = useState<string[]>([])
  const [pairShown, setPairShown] = useState<[ProgressPhoto, ProgressPhoto] | null>(null)

  const [lightboxSession, setLightboxSession] = useState<LightboxSession | null>(null)
  const [stagedLightbox, setStagedLightbox] = useState<{ photoDataUrl: string } | null>(null)
  const uploadInputRef = useRef<HTMLInputElement>(null)

  const tags = allTags([
    ...customLabels,
    ...photos.filter(p => p.pose === 'custom' && p.customLabel).map(p => p.customLabel!),
  ])
  const tagByKey = (k: string | null) => tags.find(t => t.key === k)

  const refresh = useCallback(async () => { setPhotos(await getPhotos()) }, [])
  useEffect(() => {
    void refresh()
    getSetting<string[]>(TAGS_KEY, []).then(setCustomLabels)
  }, [refresh])

  async function addCustomTag(label: string): Promise<PhotoTag> {
    const t = customTag(label)
    if (!tags.some(x => x.key === t.key)) {
      const next = [...customLabels, t.label]
      setCustomLabels(next)
      await setSetting(TAGS_KEY, next)
    }
    return t
  }

  const dateFilterOn = comparing && (!!dateA || !!dateB)
  const visible = photos.filter(p => matchesAny(p, filterKeys) && (!dateFilterOn || p.date === dateA || p.date === dateB))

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

  async function openGridLightbox(clicked: ProgressPhoto, list: ProgressPhoto[]) {
    const sameDate = list.filter(p => p.date === clicked.date)
    const entries = await Promise.all(sameDate.map(buildLightboxEntry))
    const index = sameDate.findIndex(p => p.id === clicked.id)
    setLightboxSession({ primary: entries, primaryIndex: Math.max(0, index), secondaryIndex: 0 })
  }

  async function handleSwipeDate(direction: 'prev' | 'next') {
    const currentDate = lightboxSession?.primary[0]?.date
    if (!currentDate) return
    const uniqueDates = Array.from(new Set(visible.map(p => p.date)))
    const idx = uniqueDates.indexOf(currentDate)
    if (idx === -1) return
    const targetIdx = direction === 'next' ? idx + 1 : idx - 1
    if (targetIdx < 0 || targetIdx >= uniqueDates.length) return
    const sameDate = visible.filter(p => p.date === uniqueDates[targetIdx])
    const entries = await Promise.all(sameDate.map(buildLightboxEntry))
    setLightboxSession({ primary: entries, primaryIndex: 0, secondaryIndex: 0 })
  }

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

  async function handleLightboxSave(pane: Pane, photoId: string, changes: { date: string; weightLbs: number | null; tagKey?: string }) {
    const tag = changes.tagKey ? tagByKey(changes.tagKey) : undefined
    const updated = await updatePhoto(photoId, {
      date: changes.date,
      weightKg: changes.weightLbs != null ? lbsToKg(changes.weightLbs) : null,
      ...(tag ? { pose: tag.pose, customLabel: tag.customLabel } : {}),
    })
    if (!updated) return
    await refresh()
    patchLightboxEntry(pane, photoId, await buildLightboxEntry(updated))
  }

  async function handleLightboxSavePhoto(pane: Pane, photoId: string, newDataUrl: string) {
    const updated = await updatePhoto(photoId, { photoDataUrl: newDataUrl })
    if (!updated) return
    await refresh()
    patchLightboxEntry(pane, photoId, await buildLightboxEntry(updated))
  }

  function patchLightboxEntry(pane: Pane, photoId: string, newEntry: LightboxEntry) {
    setLightboxSession(session => {
      if (!session) return session
      const key = pane === 'secondary' ? 'secondary' : 'primary'
      const arr = session[key]
      if (!arr) return session
      return { ...session, [key]: arr.map(e => (e?.photoId === photoId ? newEntry : e)) }
    })
  }

  async function handleLightboxDelete(_pane: Pane, photoId: string) {
    await deletePhoto(photoId)
    setLightboxSession(null)
    await refresh()
  }

  function handleLightboxCompare(photoId: string) {
    const base = photos.find(p => p.id === photoId)
    if (!base) return
    setLightboxSession(null)
    setPairFilter([])
    setPairBase(base)
  }

  async function pickPairPhoto(other: ProgressPhoto) {
    if (!pairBase) return
    // Older photo on the left, newer on the right.
    const [a, b] = pairBase.date <= other.date ? [pairBase, other] : [other, pairBase]
    setPairBase(null)
    setPairShown([a, b])
    await openComparePair([a], [b], 'primary', 0)
  }

  async function handleStagedBlob(blob: Blob) {
    const dataUrl = await compressImageUnderBytes(blob, 1_500_000, 1600)
    setStaged(cur => [...cur, { localId: genLocalId(), dataUrl, tagKey: null, saving: false }])
  }

  function updateStaged(localId: string, patch: Partial<StagedPhoto>) {
    setStaged(cur => cur.map(s => (s.localId === localId ? { ...s, ...patch } : s)))
  }

  async function saveStaged(localId: string) {
    const item = staged.find(s => s.localId === localId)
    const tag = tagByKey(item?.tagKey ?? null)
    if (!item || !tag || item.saving) return
    updateStaged(localId, { saving: true })
    try {
      await savePhoto({ date: localDateStr(), pose: tag.pose, customLabel: tag.customLabel, photoDataUrl: item.dataUrl })
      setStaged(cur => cur.filter(s => s.localId !== localId))
      setSessionSavedCount(c => c + 1)
      await refresh()
    } catch {
      updateStaged(localId, { saving: false })
    }
  }


  return (
    <div className="progress-checkins-section">
      <div className="pci-capture-actions">
        <button className="pci-capture-btn" onClick={() => setShowCamera(true)}>
          <Camera size={22} /><span>Take Photo</span>
        </button>
        <button className="pci-capture-btn" onClick={() => setShowRecorder(true)}>
          <Video size={22} /><span>Record &amp; Pick Frames</span>
        </button>
        <button className="pci-capture-btn" onClick={() => uploadInputRef.current?.click()}>
          <Upload size={22} /><span>Upload</span>
        </button>
        <button className={`pci-capture-btn ${comparing ? 'pci-capture-btn--on' : ''}`} onClick={() => setComparing(c => !c)} aria-pressed={comparing}>
          <CompareIcon /><span>Compare</span>
        </button>
        <input ref={uploadInputRef} type="file" accept="image/*" multiple style={{ display: 'none' }}
          onChange={e => { for (const f of Array.from(e.target.files ?? [])) void handleStagedBlob(f); e.target.value = '' }} />
      </div>

      {sessionSavedCount > 0 && staged.length === 0 && (
        <div className="pci-saved-note"><Check size={14} /> {sessionSavedCount} saved to your check-ins this session.</div>
      )}

      {staged.map(item => {
        const tag = tagByKey(item.tagKey)
        return (
          <div key={item.localId} className="pci-stage">
            <div className="pci-stage-img-wrap">
              <img src={item.dataUrl} alt="" className="pci-stage-img" onClick={() => setStagedLightbox({ photoDataUrl: item.dataUrl })} />
              {tag && <span className="pci-badge pci-badge--over" style={{ ['--tag' as string]: tag.color }}><span className="pci-tag-dot" />{tag.label}</span>}
            </div>
            <div className="pci-stage-label">Tag this photo</div>
            <TagChips tags={tags} selectedKey={item.tagKey}
              onSelect={t => t !== 'all' && updateStaged(item.localId, { tagKey: t.key })}
              onAdd={async l => { const t = await addCustomTag(l); updateStaged(item.localId, { tagKey: t.key }) }} />
            <div className="pci-stage-actions">
              <button className="pci-discard-btn" onClick={() => setStaged(cur => cur.filter(s => s.localId !== item.localId))}>Discard</button>
              <button className="pci-save-btn" onClick={() => void saveStaged(item.localId)} disabled={!tag || item.saving}>
                {item.saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        )
      })}

      {comparing && (
        <div className="pci-compare-panel">
          <div className="pci-compare-panel-title">Compare two dates</div>
          <div className="pci-date-row">
            <button className="pci-date-btn" onClick={() => setPickingDate('A')}>
              <Calendar size={14} /> {dateA ? formatFullDate(dateA) : 'Date'}
            </button>
            <span className="pci-date-vs">vs</span>
            <button className="pci-date-btn" onClick={() => setPickingDate('B')}>
              <Calendar size={14} /> {dateB ? formatFullDate(dateB) : 'Date'}
            </button>
          </div>
          {(dateA || dateB) && <button className="pci-clear-dates" onClick={() => { setDateA(''); setDateB('') }}>Clear</button>}
          {progression && (
            <div className="pci-progression">
              {progression.daysBetween} day{progression.daysBetween === 1 ? '' : 's'} apart
              {progression.weightDeltaLbs != null && (progression.weightDeltaLbs === 0
                ? ' — no change in weight'
                : ` — ${progression.weightDeltaLbs > 0 ? '+' : ''}${progression.weightDeltaLbs} lbs`)}
            </div>
          )}
          {(dateA || dateB) && <p className="pci-compare-hint">Showing only these dates below{filterKeys.length ? ` · ${filterKeys.map(k => tagByKey(k)?.label).filter(Boolean).join(', ')}` : ''}.</p>}
        </div>
      )}

      <div className="pci-history">
        <div className="pci-history-head">
          <div className="pci-history-title">Your Check-Ins</div>
        </div>
        <TagChips tags={tags} selectedKeys={filterKeys}
          onSelect={t => t !== 'all' && setFilterKeys(ks => toggleKey(ks, t.key))}
          onAdd={l => void addCustomTag(l)} />
        <div className="pci-grid">
          {visible.length === 0 ? (
            <div className="pci-empty">No check-ins yet{filterKeys.length ? ' with these tags' : ''}.</div>
          ) : visible.map(p => (
            <div key={p.id} className="pci-grid-item" onClick={() => void openGridLightbox(p, visible)}>
              <div className="pci-grid-img">
                <motion.img src={p.photoDataUrl} alt="" layoutId={`ckin-photo-${p.id}`} />
                <PhotoTagBadge photo={p} />
              </div>
              <span>{formatFullDate(p.date)}</span>
            </div>
          ))}
        </div>
      </div>

      {pairBase && createPortal(
        <div className="pci-pair-overlay" onClick={() => setPairBase(null)}>
          <div className="pci-pair-sheet" onClick={e => e.stopPropagation()}>
            <div className="pci-pair-head">
              <span className="pci-pair-title">Compare with…</span>
              <button className="pci-pair-close" onClick={() => setPairBase(null)} aria-label="Close"><X size={16} /></button>
            </div>
            <div className="pci-pair-base">
              <div className="pci-pair-base-img"><img src={pairBase.photoDataUrl} alt="" /><PhotoTagBadge photo={pairBase} /></div>
              <div className="pci-pair-base-text">
                <strong>Selected</strong>
                <span>{formatFullDate(pairBase.date)}</span>
                <span className="pci-pair-hint">Tap another photo to see them side by side.</span>
              </div>
            </div>
            <TagChips tags={tags} selectedKeys={pairFilter}
              onSelect={t => t !== 'all' && setPairFilter(ks => toggleKey(ks, t.key))} onAdd={l => void addCustomTag(l)} />
            <div className="pci-grid pci-pair-grid">
              {photos.filter(p => p.id !== pairBase.id && matchesAny(p, pairFilter)).map(p => (
                <div key={p.id} className="pci-grid-item" onClick={() => void pickPairPhoto(p)}>
                  <div className="pci-grid-img"><img src={p.photoDataUrl} alt="" /><PhotoTagBadge photo={p} /></div>
                  <span>{formatFullDate(p.date)}</span>
                </div>
              ))}
              {photos.filter(p => p.id !== pairBase.id && matchesAny(p, pairFilter)).length === 0 && (
                <div className="pci-empty">No other photos{pairFilter.length ? ' with these tags' : ''}.</div>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {showCamera && (
        <LiveCamera
          onCapture={async blob => { setShowCamera(false); await handleStagedBlob(blob) }}
          onClose={() => setShowCamera(false)}
        />
      )}
      {showRecorder && (
        <VideoFrameCapture onFrame={blob => void handleStagedBlob(blob)} onClose={() => setShowRecorder(false)} />
      )}
      {lightboxSession && (
        <PhotoLightbox
          primary={lightboxSession.primary}
          secondary={lightboxSession.secondary}
          primaryInitialIndex={lightboxSession.primaryIndex}
          secondaryInitialIndex={lightboxSession.secondaryIndex}
          onClose={() => { setLightboxSession(null); setPairShown(null) }}
          onDeselect={pairShown ? pane => {
            // Keep the other photo and go back to choosing its partner.
            const keep = pane === 'primary' ? pairShown[1] : pairShown[0]
            setLightboxSession(null); setPairShown(null); setPairBase(keep)
          } : undefined}
          onSave={handleLightboxSave}
          onDelete={handleLightboxDelete}
          onSavePhoto={handleLightboxSavePhoto}
          onCompare={lightboxSession.secondary ? undefined : handleLightboxCompare}
          tags={tags}
          tagKeyFor={id => { const p = photos.find(x => x.id === id); return p ? tagFor(p).key : undefined }}
          onCreateTag={async l => (await addCustomTag(l)).key}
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
          markedDates={new Set(visible.map(p => p.date))}
          maxDate={localDateStr()}
          onChange={date => { if (pickingDate === 'A') setDateA(date); else setDateB(date); setPickingDate(null) }}
          onClose={() => setPickingDate(null)}
        />
      )}
    </div>
  )
}
