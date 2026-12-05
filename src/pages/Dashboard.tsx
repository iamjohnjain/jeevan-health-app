import { useState, useEffect, memo } from 'react'
import { AnimatePresence } from 'motion/react'
import { TrendingDown, TrendingUp, Minus, Plus, Scale, ChevronLeft, ChevronRight, Target, Camera, PersonStanding } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { getGreeting, formatDate, localDateStr, addLocalDays } from '../data/config'
import { useDashboardData } from '../hooks/useDashboardData'
import { useDashboardCards, REORDERABLE_IDS } from '../hooks/useDashboardCards'
import { useNutritionSettings } from '../hooks/useNutritionSettings'
import { useUnits } from '../hooks/useUnits'
import { useApp } from '../context/AppContext'
import { getProfile } from '../db/profileStore'
import type { ProfileData } from '../db/profileStore'
import { getOwnedDevices, owns } from '../db/deviceStore'
import type { DeviceId } from '../db/deviceStore'
import { getImportedDates, hasImportedData } from '../db/healthStore'
import { getAllLogDates, getLogCount } from '../db/logStore'
import GoalRing from '../components/GoalRing'
import DailyCoachCard from '../components/DailyCoachCard'
import { CardMenu } from '../components/CardMenu'
import QuickWeightModal from '../components/QuickWeightModal'
import FirstDayEditModal from '../components/FirstDayEditModal'
import DatePickerCalendar from '../components/DatePickerCalendar'
import { getDayRings } from '../lib/calendarRings'
import { useRingConfig, type RingId } from '../lib/ringConfig'
import { AvatarDisplay } from '../components/Avatar'
import { SkeletonSection } from '../components/Skeleton'
import PullToRefresh from '../components/PullToRefresh'
import { isInsideNativeApp, openNativeHealthSync } from '../layout/BottomNav'
import './Dashboard.css'
import { getWeightHistory } from '../db/timelineStore'

function todayDateStr() {
  return localDateStr()
}

function offsetDateStr(dateStr: string, deltaDays: number): string {
  return addLocalDays(dateStr, deltaDays)
}

// Short form for the date-nav trigger — the full weekday+month string wraps
// in that tight flex row between the arrow buttons and "Jump to Today".
function formatDateShort(d: Date): string {
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function delta(curr: number, prev: number) {
  return +(curr - prev).toFixed(1)
}

function pct(curr: number, prev: number) {
  return +(((curr - prev) / prev) * 100).toFixed(1)
}

// ─── Metric Card ─────────────────────────────────────────────────────────────

type Trend = 'up' | 'down' | 'neutral'

interface MetricCardProps {
  label: string
  value?: string | number
  unit?: string
  sub?: string
  trend?: Trend
  trendLabel?: string
  trendPositive?: boolean
  accentColor?: string
  wide?: boolean
  empty?: boolean
  emptyPrompt?: string
  onEmptyClick?: () => void
}

const MetricCard = memo(function MetricCard({
  label, value, unit, sub, trend, trendLabel, trendPositive = true,
  accentColor, wide,
  empty, emptyPrompt, onEmptyClick,
}: MetricCardProps) {
  if (empty) {
    return (
      <div className={`metric-card metric-card--empty ${wide ? 'metric-card--wide' : ''}`}>
        <span className="metric-label">{label}</span>
        <span className="metric-empty-dash">—</span>
        {emptyPrompt && (
          <button className="metric-log-btn" onClick={onEmptyClick}>
            <Plus size={11} /> {emptyPrompt}
          </button>
        )}
      </div>
    )
  }

  const isGoodTrend = (trend === 'up' && trendPositive) || (trend === 'down' && !trendPositive)
  const TrendIcon = trend === 'up' ? TrendingUp : trend === 'down' ? TrendingDown : Minus
  const trendColor = isGoodTrend ? 'var(--green)' : trend === 'neutral' ? 'var(--text-tertiary)' : 'var(--red)'

  return (
    <div className={`metric-card ${wide ? 'metric-card--wide' : ''}`}>
      <div className="metric-card-top">
        <span className="metric-label">{label}</span>
        {trend && trendLabel && (
          <span className="metric-trend" style={{ color: trendColor }}>
            <TrendIcon size={11} />
            {trendLabel}
          </span>
        )}
      </div>
      <div className="metric-value-row">
        <span className="metric-value" style={accentColor ? { color: accentColor } : {}}>
          {value}
        </span>
        {unit && <span className="metric-unit">{unit}</span>}
      </div>
      {sub && <p className="metric-sub">{sub}</p>}
    </div>
  )
})

// ─── Section wrapper ─────────────────────────────────────────────────────────

const Section = memo(function Section({
  title, children, menuProps, accent,
}: {
  title: string
  children: React.ReactNode
  menuProps?: React.ComponentProps<typeof CardMenu>
  /** Small color dot next to the title, matching the accent used inside the
      section's own cards — a flat grey uppercase label on every section was
      the single greyest thing on the page. */
  accent?: string
}) {
  return (
    <section className="dash-section">
      <div className="dash-section-header">
        <h2 className="dash-section-title">
          {accent && <span className="dash-section-dot" style={{ background: accent }} aria-hidden="true" />}
          {title}
        </h2>
        <div className="dash-section-header-right">
          {menuProps && <CardMenu {...menuProps} />}
        </div>
      </div>
      <div className="metric-grid">{children}</div>
    </section>
  )
})

// ─── Quick Actions ───────────────────────────────────────────────────────────

function QuickActions() {
  const navigate = useNavigate()
  const [showWeightModal, setShowWeightModal] = useState(false)

  return (
    <div className="quick-actions" role="group" aria-label="Quick actions">
      <button className="quick-action-btn" onClick={() => setShowWeightModal(true)} aria-label="Log Weight">
        <span className="quick-action-icon" aria-hidden="true">
          <Scale size={17} />
        </span>
        <span className="quick-action-label" aria-hidden="true">Log Weight</span>
      </button>
      <button className="quick-action-btn" onClick={() => navigate('/nutrition?quick=photo')} aria-label="Snap Meal">
        <span className="quick-action-icon" aria-hidden="true">
          <Camera size={17} />
        </span>
        <span className="quick-action-label" aria-hidden="true">Snap Meal</span>
      </button>
      <button className="quick-action-btn" onClick={() => navigate('/workouts/progress')} aria-label="Check-In">
        <span className="quick-action-icon" aria-hidden="true">
          <PersonStanding size={17} />
        </span>
        <span className="quick-action-label" aria-hidden="true">Check-In</span>
      </button>
      <AnimatePresence>
        {showWeightModal && (
          <QuickWeightModal onClose={() => setShowWeightModal(false)} onSaved={() => {}} />
        )}
      </AnimatePresence>
    </div>
  )
}

// ─── First-day welcome card ──────────────────────────────────────────────────

function FirstDayCard({ profile, nutritionGoals, updateNutritionGoals, fmtWeight }: {
  profile: ProfileData | null
  nutritionGoals: ReturnType<typeof useNutritionSettings>['goals']
  updateNutritionGoals: ReturnType<typeof useNutritionSettings>['updateGoals']
  fmtWeight: (kg: number) => string
}) {
  const [showEditModal, setShowEditModal] = useState(false)
  if (!profile) return null

  const calories        = nutritionGoals.calories
  const protein         = nutritionGoals.proteinG

  const stats: { label: string; value: string; color: string }[] = []
  if (profile.startWeightKg) stats.push({ label: 'Current weight', value: fmtWeight(profile.startWeightKg), color: 'var(--teal)' })
  if (profile.goalWeightKg)  stats.push({ label: 'Goal weight',    value: fmtWeight(profile.goalWeightKg),  color: 'var(--green)' })
  if (calories)       stats.push({ label: 'Daily calories', value: `${calories} cal`,       color: 'var(--accent)' })
  if (protein)        stats.push({ label: 'Protein goal',   value: `${protein}g`,            color: 'var(--purple)' })

  if (stats.length === 0) return null

  return (
    <div className="dash-firstday-card">
      <div className="dash-firstday-header">
        <Target size={16} className="dash-firstday-icon" />
        <span className="dash-firstday-title">Your starting point</span>
        <button className="dash-firstday-edit" onClick={() => setShowEditModal(true)}>Edit</button>
      </div>
      <div className="dash-firstday-stats">
        {stats.map(s => (
          <div key={s.label} className="dash-firstday-stat">
            <span className="dash-firstday-stat-val" style={{ color: s.color }}>{s.value}</span>
            <span className="dash-firstday-stat-label">{s.label}</span>
          </div>
        ))}
      </div>
      <p className="dash-firstday-note">Log your weight and meals daily to track progress here.</p>
      {showEditModal && (
        <FirstDayEditModal
          goals={nutritionGoals}
          updateGoals={updateNutritionGoals}
          onClose={() => setShowEditModal(false)}
          onSaved={() => {}}
        />
      )}
    </div>
  )
}

// ─── Today's Focus (first-time empty state) ──────────────────────────────────

function TodaysFocus() {
  const navigate = useNavigate()
  const inNative = isInsideNativeApp()
  const items = [
    { emoji: '⚖️', text: 'Record today\'s weight',   path: '/log'                    },
    { emoji: '🥗', text: 'Log your first meal',      path: '/nutrition'               },
    { emoji: '💪', text: 'Log a workout',            path: '/workouts'                },
    inNative
      ? { emoji: '❤️', text: 'Sync Apple Health',    path: '/connected-accounts'     }
      : (typeof navigator !== 'undefined' && /iPad|iPhone|iPod/.test(navigator.userAgent))
        ? { emoji: '❤️', text: 'Import Apple Health', path: '/import/apple-health'   }
        : { emoji: '🔌', text: 'Connect a data source', path: '/connected-accounts'  },
  ]
  return (
    <div className="dash-focus-card">
      <div className="dash-focus-header">
        <span className="dash-focus-title">Start here</span>
        <span className="dash-focus-sub">Your dashboard fills in as you log data.</span>
      </div>
      {items.map((item, i) => (
        <button key={i} className="dash-focus-item" onClick={() => navigate(item.path)}>
          <span className="dash-focus-emoji">{item.emoji}</span>
          <span className="dash-focus-text">{item.text}</span>
          <ChevronRight size={15} className="dash-focus-arrow" />
        </button>
      ))}
    </div>
  )
}

// ─── Section renderers ───────────────────────────────────────────────────────

interface SectionCtx {
  today: ReturnType<typeof useDashboardData>['today']
  yesterday: ReturnType<typeof useDashboardData>['yesterday']
  dataSource: ReturnType<typeof useDashboardData>['dataSource']
  sectionOrder: string[]
  inNative: boolean
  menuFor: (id: string) => React.ComponentProps<typeof CardMenu>
  /** Set only via Settings → Connected Accounts. `null` means the user has
      never confirmed owning any gateable hardware — treated as "owns
      nothing," so equipment-specific empty-state cards stay hidden by
      default instead of assuming everyone has a smart scale or wearable. */
  ownedDevices: DeviceId[] | null
  isMetric: boolean
}


function VitalsSection({ ctx }: { ctx: SectionCtx }) {
  const navigate = useNavigate()
  const { today, yesterday, inNative, menuFor, ownedDevices } = ctx
  const hrvDelta = today.hrv != null && yesterday.hrv != null ? delta(today.hrv, yesterday.hrv) : null
  const hrDelta  = today.restingHeartRate != null && yesterday.restingHeartRate != null
    ? delta(today.restingHeartRate, yesterday.restingHeartRate) : null
  const hasVitals = today.hrv != null || today.restingHeartRate != null
  // HRV/resting-HR only come from a wearable. No data and no wearable
  // means an empty card promising a sync that can't produce anything —
  // hide the whole section rather than clutter the dashboard with it.
  const hasWearable = owns(ownedDevices, 'apple_watch') || owns(ownedDevices, 'ringconn')
  if (!hasVitals && !hasWearable) return null

  return (
    <Section title="Vitals" accent="var(--pink)" menuProps={menuFor('vitals')}>
      <MetricCard
        label="HRV"
        value={today.hrv}
        unit="ms"
        sub="Heart rate variability"
        trend={hrvDelta != null ? (hrvDelta >= 0 ? 'up' : 'down') : undefined}
        trendLabel={hrvDelta != null && today.hrv && yesterday.hrv
          ? `${Math.abs(pct(today.hrv, yesterday.hrv))}%` : undefined}
        trendPositive={true}
        accentColor="var(--purple)"
        empty={today.hrv == null}
        emptyPrompt={inNative ? 'Sync Apple Health' : 'Import Apple Health'}
        onEmptyClick={inNative ? openNativeHealthSync : () => navigate('/import/apple-health')}
      />
      <MetricCard
        label="Resting HR"
        value={today.restingHeartRate}
        unit="bpm"
        sub="Resting heart rate"
        trend={hrDelta != null ? (hrDelta < 0 ? 'down' : 'up') : undefined}
        trendLabel={hrDelta != null ? `${Math.abs(hrDelta)} bpm` : undefined}
        trendPositive={false}
        accentColor="var(--pink)"
        empty={today.restingHeartRate == null}
        emptyPrompt={inNative ? 'Sync Apple Health' : 'Import Apple Health'}
        onEmptyClick={inNative ? openNativeHealthSync : () => navigate('/import/apple-health')}
      />
    </Section>
  )
}

// Map section IDs to their render components
const SECTION_RENDERERS: Record<string, React.ComponentType<{ ctx: SectionCtx }>> = {
  vitals: VitalsSection,
}

// ─── Dashboard ───────────────────────────────────────────────────────────────

export default function Dashboard() {
  const navigate = useNavigate()
  const { mockMode } = useApp()
  const [viewDate, setViewDate] = useState(todayDateStr)
  const { today, yesterday, dataSource, isToday, latestWeight, latestBodyFat, latestSleep, loading: dataLoading } = useDashboardData(viewDate)
  const loading = dataLoading
  const { isVisible, hide, moveUp, moveDown, pinToTop, sectionOrder } = useDashboardCards()
  const { goals: nutritionGoals, updateGoals: updateNutritionGoals } = useNutritionSettings()
  const units = useUnits()
  const isMetric = units.system === 'metric'
  const [userName,    setUserName]    = useState<string | null>(null)
  const [profileData, setProfileData] = useState<ProfileData | null>(null)
  const [ownedDevices, setOwnedDevices] = useState<DeviceId[] | null>(null)
  const [showDatePicker, setShowDatePicker] = useState(false)
  const [markedDates, setMarkedDates] = useState<Set<string>>(new Set())
  const [dayRingData, setDayRingData] = useState<Map<string, Record<RingId, number>>>(new Map())
  // Weigh-ins for the calendar's Weight view (display unit), loaded when it opens.
  const [weightMap, setWeightMap] = useState<Map<string, number>>(new Map())
  useEffect(() => {
    if (!showDatePicker) return
    getWeightHistory(730).then(points => {
      setWeightMap(new Map(points.map(p => [p.date, isMetric ? p.value / 2.20462 : p.value])))
    }).catch(() => {})
  }, [showDatePicker, isMetric])
  const ringCfg = useRingConfig()

  useEffect(() => {
    getProfile().then(p => {
      if (p?.name) setUserName(p.name)
      setProfileData(p)
    })
    getOwnedDevices().then(setOwnedDevices)
    function onProfileUpdated(e: Event) {
      const p = (e as CustomEvent<ProfileData>).detail
      setUserName(p.name || null)
      setProfileData(p)
    }
    window.addEventListener('profile-updated', onProfileUpdated)
    return () => window.removeEventListener('profile-updated', onProfileUpdated)
  }, [])

  // Refreshed each time the date picker opens so a sync/import that just
  // happened shows up as a dot without needing a reload.
  useEffect(() => {
    if (!showDatePicker) return
    Promise.all([getImportedDates(), getAllLogDates()]).then(([imported, logged]) => {
      setMarkedDates(new Set([...imported, ...logged]))
    })
    getDayRings(nutritionGoals.calories ?? 0).then(setDayRingData)
  }, [showDatePicker])

  const isEmpty   = dataSource === 'mock' && !mockMode
  const inNative  = isInsideNativeApp()

  // Whether the account has EVER logged/imported anything, anywhere —
  // distinct from `isEmpty`, which only reflects whether the currently
  // viewed DATE has data. Without this, "Your starting point" and
  // "Today's Focus" (the first-time-user onboarding cards) reappeared
  // every single day a user simply hadn't logged anything *yet that day*,
  // even after they'd fully onboarded and used the app for weeks —
  // defaults to true so the cards don't flash in before this resolves.
  const [hasAnyHistory, setHasAnyHistory] = useState(true)
  useEffect(() => {
    Promise.all([hasImportedData(), getLogCount()]).then(([imported, logCount]) => {
      setHasAnyHistory(imported || logCount > 0)
    })
  }, [])
  const isFirstDayEver = isEmpty && !hasAnyHistory

  function menuFor(id: string): React.ComponentProps<typeof CardMenu> {
    const ordered = REORDERABLE_IDS.filter(s => sectionOrder.includes(s))
    const orderIdx = ordered.indexOf(id)
    return {
      id,
      label: id.charAt(0).toUpperCase() + id.slice(1),
      canMoveUp:   orderIdx > 0,
      canMoveDown: orderIdx < ordered.length - 1,
      onHide:      () => hide(id),
      onMoveUp:    () => moveUp(id),
      onMoveDown:  () => moveDown(id),
      onPin:       () => pinToTop(id),
    }
  }

  const sectionCtx: SectionCtx = {
    today, yesterday, dataSource,
    sectionOrder,
    inNative,
    menuFor,
    ownedDevices,
    isMetric,
  }

  // Build ordered list of visible reorderable sections — the hide/reorder
  // setting is a "declutter today's view" preference, not a data-access
  // control, so it never applies when looking back at a past date: every
  // section you logged for that day should always be there to review.
  const orderedSections = sectionOrder
    .filter(id => REORDERABLE_IDS.includes(id) && (isVisible(id) || !isToday))

  const viewDateObj = new Date(viewDate + 'T12:00:00')
  const canGoForward = viewDate < todayDateStr()

  return (
    <PullToRefresh>
    <div className="dashboard">

      {/* ── Greeting + date nav — grouped so they share tight spacing
             instead of the page's normal between-section gap ── */}
      <div className="dash-header-group">
        <header className="dash-header">
          <div className="dash-header-text">
            <h1 className="dash-greeting">{isToday ? `${getGreeting()}${userName ? `, ${userName}` : ''}.` : 'Looking back.'}</h1>
            <p className="dash-date">{formatDate(viewDateObj)}</p>
          </div>
          <button className="dash-avatar-btn" onClick={() => navigate('/profile')} aria-label="Profile">
            <AvatarDisplay name={userName ?? 'Guest'} avatarId={profileData?.avatarId} photoDataUrl={profileData?.photoDataUrl} size="lg" />
          </button>
        </header>

        {/* ── Date nav — browse a previous day's dashboard ── */}
        <div className="dash-date-nav">
          <button className="dash-date-nav-btn" onClick={() => setViewDate(d => offsetDateStr(d, -1))} aria-label="Previous day">
            <ChevronLeft size={16} />
          </button>
          <button className="dash-date-nav-label" onClick={() => setShowDatePicker(true)}>
            {isToday ? 'Today' : formatDateShort(viewDateObj)}
          </button>
          <button className="dash-date-nav-btn" onClick={() => setViewDate(d => offsetDateStr(d, 1))} disabled={!canGoForward} aria-label="Next day">
            <ChevronRight size={16} />
          </button>
          {!isToday && (
            <button className="dash-date-nav-today jump-today-btn" onClick={() => setViewDate(todayDateStr())}>Jump To Today</button>
          )}
        </div>
      </div>

      {showDatePicker && (
        <DatePickerCalendar
          value={viewDate}
          markedDates={markedDates}
          dayRings={d => {
            const r = dayRingData.get(d)
            if (!r) return undefined
            return ringCfg.order.filter(id => !ringCfg.hidden.includes(id))
              .map(id => ({ id, pct: r[id], scheme: ringCfg.schemes[id] }))
          }}
          maxDate={todayDateStr()}
          onChange={setViewDate}
          onClose={() => setShowDatePicker(false)}
          weights={weightMap}
          weightUnit={isMetric ? 'kg' : 'lbs'}
          goalWeight={profileData?.goalWeightKg != null ? (isMetric ? profileData.goalWeightKg : profileData.goalWeightKg * 2.20462) : undefined}
        />
      )}

      {isToday && (
        <>
          {/* ── Quick Actions (immediately below greeting) ── */}
          {isVisible('quick-actions') && <QuickActions />}

          {/* ── Goal Ring (weight goal circle) — always shown on Today; falls
               back to the last logged weight (or a "log now" prompt) when
               nothing's been entered yet today, instead of disappearing. ── */}
          {isVisible('goal-ring') && (
            <GoalRing snapshot={today} dataSource={dataSource} mockMode={mockMode} latestWeight={latestWeight ?? undefined} latestBodyFat={latestBodyFat ?? undefined} latestSleep={latestSleep ?? undefined} />
          )}

          {/* ── AI coaching for today ── */}
          {!isFirstDayEver && <DailyCoachCard />}

          {/* ── Empty state: no data yet, ever — not just not-yet-today ── */}
          {isFirstDayEver && isVisible('import-status') && (
            <>
              <FirstDayCard profile={profileData} nutritionGoals={nutritionGoals} updateNutritionGoals={updateNutritionGoals} fmtWeight={units.fmtWeight} />
              <TodaysFocus />
            </>
          )}
        </>
      )}

      {/* ── Past day: that day's goal ring (weight + steps as logged then) ── */}
      {!isToday && !isEmpty && !loading && (
        <GoalRing snapshot={today} dataSource={dataSource} mockMode={mockMode} />
      )}

      {/* ── Past-day empty state ── */}
      {!isToday && isEmpty && !loading && (
        <div className="dash-empty-card">
          <span className="dash-empty-icon">📭</span>
          <p className="dash-empty-msg">No data recorded for {formatDate(viewDateObj)}.</p>
        </div>
      )}

      {/* ── Reorderable sections (Body, Activity, Vitals in user order) — any viewed date ── */}
      {loading && !isEmpty ? (
        <>
          <SkeletonSection />
          <SkeletonSection />
        </>
      ) : orderedSections.map(id => {
        const SectionComponent = SECTION_RENDERERS[id]
        if (!SectionComponent) return null
        return <SectionComponent key={id} ctx={sectionCtx} />
      })}

      {/* ── Hidden sections notice — today only; a past date always shows
             everything regardless of this setting, so the notice would be
             misleading there (nothing is actually hidden on that view). ── */}
      {isToday && !isEmpty && REORDERABLE_IDS.some(id => !isVisible(id)) && (
        <button
          className="dash-hidden-notice"
          onClick={() => navigate('/settings')}
          aria-label="Some sections are hidden"
        >
          Some sections are hidden · Manage in Settings
        </button>
      )}

    </div>
    </PullToRefresh>
  )
}
