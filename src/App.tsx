import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'

import { AuthProvider } from './context/AuthContext'
import AuthGate from './components/AuthGate'
import Layout from './layout/Layout'
import Dashboard from './pages/Dashboard'
import Profile from './pages/Profile'
import Progress from './pages/Progress'
import AICoach from './pages/AICoach'
import ImportPage from './components/ImportPage'
import ConnectedAccounts from './pages/ConnectedAccounts'
import SyncHistory from './pages/SyncHistory'
import Settings from './pages/Settings'
import ReminderSettings from './pages/ReminderSettings'
import DataSyncSettings from './pages/DataSyncSettings'
import DevDiagnostics from './pages/DevDiagnostics'
import ImportAppleHealth from './pages/ImportAppleHealth'
import ComparePage from './pages/ComparePage'
import DailyLog from './pages/DailyLog'
import WorkoutsPage from './pages/WorkoutsPage'
import WorkoutHistoryPage from './pages/WorkoutHistoryPage'
import NutritionPage from './pages/NutritionPage'
import AthleticGoals from './pages/AthleticGoals'
import DashboardSettings from './pages/DashboardSettings'
import WorkoutProgressPage from './pages/WorkoutProgressPage'
import CardioHubPage from './pages/CardioHubPage'
import BadgesPage from './pages/BadgesPage'
import RecoveryPage from './pages/RecoveryPage'
import Timeline from './pages/Timeline'
import BackupRestorePage from './pages/BackupRestorePage'
import AuthPage from './pages/AuthPage'
import MergeDialog from './pages/MergeDialog'
import OnboardingPage from './pages/OnboardingPage'
import SyncTestPage from './pages/SyncTestPage'
import NotFound from './pages/NotFound'
import ErrorBoundary from './components/ErrorBoundary'

import './styles/globals.css'

export default function App() {
  return (
    <ErrorBoundary>
    <BrowserRouter>
      <AuthProvider>
        <MergeDialog />
      <Routes>
        {/* Auth routes — outside Layout shell */}
        <Route path="/auth" element={<AuthGate><AuthPage /></AuthGate>} />
        <Route path="/auth/callback" element={<AuthGate><AuthPage /></AuthGate>} />

        {/* Onboarding — outside Layout shell so the redirect loop can't fire */}
        <Route path="/onboarding" element={<OnboardingPage />} />

        <Route element={<Layout />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/progress" element={<Progress />} />
          <Route path="/ai-coach" element={<AICoach />} />
          <Route path="/import" element={<ImportPage />} />
          <Route path="/import/apple-health" element={<ImportAppleHealth />} />
          <Route path="/compare" element={<ComparePage />} />
          <Route path="/log" element={<DailyLog />} />

          {/* Settings & data management — accessible from Settings page */}
          <Route path="/connected-accounts" element={<ConnectedAccounts />} />
          <Route path="/connected-apps" element={<Navigate to="/connected-accounts" replace />} />
          <Route path="/sync-history" element={<SyncHistory />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/settings/data" element={<DataSyncSettings />} />
          <Route path="/settings/reminders" element={<ReminderSettings />} />
          <Route path="/settings/backup" element={<BackupRestorePage />} />
          <Route path="/dashboard-settings" element={<DashboardSettings />} />
          {/* Dev-only diagnostics — unconditionally reachable in production
              was a confirmed App Store readiness gap (anyone who guesses
              the path gets DB internals/sync-test tooling). import.meta.env.DEV
              is statically false in a production Vite build, so Rollup
              dead-code-eliminates both the route AND the lazy-loaded
              DevDiagnostics/SyncTestPage modules entirely — not just hidden
              behind a runtime check that still ships the code. */}
          {import.meta.env.DEV && <Route path="/dev" element={<DevDiagnostics />} />}
          {import.meta.env.DEV && <Route path="/dev/sync-test" element={<SyncTestPage />} />}

          {/* Core health pages */}
          <Route path="/recovery" element={<RecoveryPage />} />
          <Route path="/sleep" element={<Navigate to="/recovery" replace />} />
          <Route path="/nutrition" element={<NutritionPage />} />

          {/* Workouts — tabs handled within pages */}
          <Route path="/workouts" element={<WorkoutsPage />} />
          <Route path="/workouts/history" element={<WorkoutHistoryPage />} />
          <Route path="/workouts/progress" element={<WorkoutProgressPage />} />
          <Route path="/workouts/cardio" element={<CardioHubPage />} />
          <Route path="/workouts/badges" element={<BadgesPage />} />
          {/* Templates moved behind the Today page's "Template" button; Check-Ins is now the default Progress view */}
          <Route path="/workouts/templates" element={<Navigate to="/workouts" replace />} />
          <Route path="/workouts/checkins" element={<Navigate to="/workouts/progress" replace />} />

          {/* Goals */}
          <Route path="/goals" element={<AthleticGoals />} />
          <Route path="/athletic-goals" element={<Navigate to="/goals" replace />} />

          <Route path="/timeline" element={<Timeline />} />

          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
      </AuthProvider>
    </BrowserRouter>
    </ErrorBoundary>
  )
}
