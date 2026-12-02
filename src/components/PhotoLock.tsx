import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Lock, LockOpen, ScanFace, Delete, X, ShieldCheck, KeyRound, Trash2 } from 'lucide-react'
import {
  getLockConfig, setPasscode, setFaceId, removePasscode, checkPasscode,
  isUnlocked, setUnlocked, subscribe, scheduleRelock, cancelRelock, type PhotoLockConfig,
} from '../lib/photoLock'
import { biometryInfo, authenticate, hasNativeBridge } from '../lib/nativeBridge'
import './PhotoLock.css'

function usePhotoLock() {
  const [config, setConfig] = useState<PhotoLockConfig | null | undefined>(undefined)
  const [unlocked, setUnl] = useState(isUnlocked())
  const refresh = useCallback(() => { getLockConfig().then(setConfig); setUnl(isUnlocked()) }, [])
  useEffect(() => { refresh(); return subscribe(refresh) }, [refresh])
  return { config, locked: !!config && !unlocked, refresh }
}

function useBiometry() {
  const [bio, setBio] = useState<{ available: boolean; type: string }>({ available: false, type: 'none' })
  useEffect(() => { if (hasNativeBridge()) biometryInfo().then(setBio) }, [])
  return { ...bio, label: bio.type === 'touchID' ? 'Touch ID' : 'Face ID' }
}

/** 4 dots + number pad. `extra` sits bottom-left (e.g. Face ID). */
function Keypad({ value, onChange, error, extra }: {
  value: string; onChange: (v: string) => void; error?: boolean; extra?: React.ReactNode
}) {
  const press = (d: string) => { if (value.length < 4) onChange(value + d) }
  return (
    <div className="pl-keypad-wrap">
      <div className={`pl-dots ${error ? 'pl-dots--error' : ''}`} aria-label={`${value.length} of 4 digits`}>
        {[0, 1, 2, 3].map(i => <span key={i} className={`pl-dot ${i < value.length ? 'pl-dot--on' : ''}`} />)}
      </div>
      <div className="pl-keypad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
          <button key={d} type="button" className="pl-key" onClick={() => press(d)}>{d}</button>
        ))}
        <span className="pl-key-slot">{extra}</span>
        <button type="button" className="pl-key" onClick={() => press('0')}>0</button>
        <button type="button" className="pl-key pl-key--ghost" onClick={() => onChange(value.slice(0, -1))} aria-label="Delete digit"><Delete size={22} /></button>
      </div>
    </div>
  )
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return createPortal(
    <div className="pl-overlay" onClick={onClose}>
      <div className="pl-sheet" onClick={e => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="pl-sheet-head">
          <span className="pl-sheet-title">{title}</span>
          <button type="button" className="pl-close" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  )
}

/** Create (or change) the passcode: enter → confirm → optional Face ID. */
function SetupSheet({ onClose }: { onClose: () => void }) {
  const bio = useBiometry()
  const [step, setStep] = useState<'enter' | 'confirm' | 'faceid'>('enter')
  const [first, setFirst] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState(false)

  useEffect(() => {
    if (code.length < 4) return
    if (step === 'enter') { setFirst(code); setCode(''); setStep('confirm'); return }
    if (step === 'confirm') {
      if (code === first) {
        if (bio.available) setStep('faceid')
        else void setPasscode(code, false).then(onClose)
      } else { setError(true); setTimeout(() => { setError(false); setCode(''); setFirst(''); setStep('enter') }, 500) }
    }
  }, [code, step, first, bio.available, onClose])

  return (
    <Sheet title="Lock Progress Photos" onClose={onClose}>
      {step === 'faceid' ? (
        <div className="pl-faceid">
          <ScanFace size={44} className="pl-faceid-icon" />
          <p>Unlock with {bio.label} too?</p>
          <button type="button" className="pl-primary" onClick={async () => {
            const ok = await authenticate(`Turn on ${bio.label} for progress photos`, true)
            await setPasscode(first, ok); onClose()
          }}>Use {bio.label}</button>
          <button type="button" className="pl-secondary" onClick={() => void setPasscode(first, false).then(onClose)}>Passcode Only</button>
        </div>
      ) : (
        <>
          <p className="pl-prompt">{step === 'enter' ? 'Create a 4-digit passcode' : error ? "Didn't match — start again" : 'Enter it again to confirm'}</p>
          <Keypad value={code} onChange={setCode} error={error} />
        </>
      )}
    </Sheet>
  )
}

/** Lock Now · Face ID toggle · Change · Remove (needs Face ID / iPhone passcode or the code). */
function ManageSheet({ config, onClose, onChange }: { config: PhotoLockConfig; onClose: () => void; onChange: () => void }) {
  const bio = useBiometry()
  const [verifyFor, setVerifyFor] = useState<null | 'remove' | 'change'>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState(false)

  async function proceed(action: 'remove' | 'change') {
    if (action === 'remove') { await removePasscode(); onClose() }
    else { setVerifyFor(null); onChange() }
  }
  async function startVerify(action: 'remove' | 'change') {
    if (hasNativeBridge() && await authenticate('Confirm it’s you', false)) return proceed(action)
    setCode(''); setVerifyFor(action)
  }
  useEffect(() => {
    if (!verifyFor || code.length < 4) return
    checkPasscode(code).then(ok => {
      if (ok) void proceed(verifyFor)
      else { setError(true); setTimeout(() => { setError(false); setCode('') }, 450) }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, verifyFor])

  if (verifyFor) {
    return (
      <Sheet title={verifyFor === 'remove' ? 'Remove Passcode' : 'Change Passcode'} onClose={onClose}>
        <p className="pl-prompt">{error ? 'Wrong passcode — try again' : 'Enter your current passcode'}</p>
        <Keypad value={code} onChange={setCode} error={error} />
      </Sheet>
    )
  }
  return (
    <Sheet title="Photo Lock" onClose={onClose}>
      <div className="pl-rows">
        <button type="button" className="pl-row" onClick={() => { setUnlocked(false); onClose() }}>
          <Lock size={18} /><span>Lock Now</span>
        </button>
        {bio.available && (
          <button type="button" className="pl-row" onClick={async () => {
            if (!config.faceId && !(await authenticate(`Turn on ${bio.label}`, true))) return
            await setFaceId(!config.faceId)
          }}>
            <ScanFace size={18} /><span>Unlock with {bio.label}</span>
            <span className={`pl-switch ${config.faceId ? 'pl-switch--on' : ''}`}><span /></span>
          </button>
        )}
        <button type="button" className="pl-row" onClick={() => void startVerify('change')}>
          <KeyRound size={18} /><span>Change Passcode</span>
        </button>
        <button type="button" className="pl-row pl-row--danger" onClick={() => void startVerify('remove')}>
          <Trash2 size={18} /><span>Remove Passcode</span>
        </button>
      </div>
      <p className="pl-note"><ShieldCheck size={13} /> Keep Your Progress Photos Locked</p>
    </Sheet>
  )
}

/** Lock icon next to the Progress title. */
export function PhotoLockButton() {
  const { config, locked } = usePhotoLock()
  const [open, setOpen] = useState<null | 'setup' | 'manage'>(null)
  if (config === undefined) return null
  const Icon = config && !locked ? LockOpen : Lock
  return (
    <>
      <button type="button" className={`pl-header-btn ${config ? 'pl-header-btn--set' : ''}`}
        aria-label={config ? 'Photo lock settings' : 'Lock progress photos'}
        onClick={() => setOpen(config ? (locked ? null : 'manage') : 'setup')}>
        <Icon size={18} />
      </button>
      {open === 'setup' && <SetupSheet onClose={() => setOpen(null)} />}
      {open === 'manage' && config && (
        <ManageSheet config={config} onClose={() => setOpen(null)} onChange={() => setOpen('setup')} />
      )}
    </>
  )
}

/** Shows the lock screen in place of the photos while locked. */
export function PhotoLockGate({ children }: { children: React.ReactNode }) {
  const { config, locked } = usePhotoLock()
  const bio = useBiometry()
  const [code, setCode] = useState('')
  const [error, setError] = useState(false)
  const [tried, setTried] = useState(false)

  // Away from the photos for 30 s → locked when you come back.
  useEffect(() => { cancelRelock(); return () => scheduleRelock() }, [])

  const tryBiometric = useCallback(async () => {
    if (await authenticate('Unlock your progress photos', true)) setUnlocked(true)
  }, [])

  // Offer Face ID straight away once per lock.
  useEffect(() => {
    if (locked && config?.faceId && bio.available && !tried) { setTried(true); void tryBiometric() }
    if (!locked) setTried(false)
  }, [locked, config?.faceId, bio.available, tried, tryBiometric])

  useEffect(() => {
    if (code.length < 4) return
    checkPasscode(code).then(ok => {
      if (ok) { setUnlocked(true); setCode('') }
      else { setError(true); setTimeout(() => { setError(false); setCode('') }, 450) }
    })
  }, [code])

  if (config === undefined) return null
  if (!locked) return <>{children}</>
  return (
    <div className="pl-lockscreen">
      <div className="pl-lock-badge"><Lock size={22} /></div>
      <p className="pl-prompt">{error ? 'Wrong passcode — try again' : 'Enter passcode to see your photos'}</p>
      <Keypad value={code} onChange={setCode} error={error}
        extra={config?.faceId && bio.available
          ? <button type="button" className="pl-key pl-key--ghost" onClick={() => void tryBiometric()} aria-label={`Unlock with ${bio.label}`}><ScanFace size={24} /></button>
          : null} />
      {hasNativeBridge() && (
        <button type="button" className="pl-forgot" onClick={async () => {
          if (await authenticate('Reset your photo passcode', false)) await removePasscode()
        }}>Forgot passcode? Reset with {bio.available ? `${bio.label} or ` : ''}iPhone passcode</button>
      )}
    </div>
  )
}
