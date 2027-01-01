import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './auth/AuthProvider'
import { LoginPage } from './auth/LoginPage'
import { AppShell } from './components/AppShell'
import { Spinner } from './components/ui'
import { DashboardPage } from './features/dashboard/DashboardPage'
import { DevicesPage } from './features/devices/DevicesPage'
import { DeviceDetailPage } from './features/devices/DeviceDetailPage'
import { LogInspectionPage } from './features/inspections/LogInspectionPage'
import { BatteryChangePage } from './features/inspections/BatteryChangePage'
import { YearGridPage } from './features/inspections/YearGridPage'
import { HistoryPage } from './features/history/HistoryPage'
import { ReportsPage } from './features/reports/ReportsPage'
import { SettingsPage } from './features/settings/SettingsPage'

export function App() {
  const { session, profile, loading, finishing } = useAuth()

  // Keep the sign-in screen up until the code is checked and the password saved.
  if (finishing) return <LoginPage />
  if (loading) return <Spinner label="Signing in…" />
  if (!session || !profile) return <LoginPage />

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<DashboardPage />} />
        <Route path="log" element={<LogInspectionPage />} />
        <Route path="log/:typeId" element={<LogInspectionPage />} />
        <Route path="maintenance" element={<BatteryChangePage />} />
        <Route path="devices" element={<DevicesPage />} />
        <Route path="devices/:id" element={<DeviceDetailPage />} />
        <Route path="year" element={<YearGridPage />} />
        <Route path="history" element={<HistoryPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
