import { useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  BarChart3, CalendarDays, ClipboardCheck, FileText, Flame, History, LayoutDashboard, LogOut, Menu, Settings, X,
} from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { cn } from '@/lib/utils'
import { isLocalSupabase } from '@/lib/supabase'
import { Badge } from '@/components/ui'
import { AssistantDrawer } from '@/features/assistant/AssistantDrawer'

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, mobile: true },
  { to: '/log', label: 'Log inspection', short: 'Log', icon: ClipboardCheck, mobile: true },
  { to: '/devices', label: 'Devices', icon: Flame, mobile: true },
  { to: '/history', label: 'History', icon: History, mobile: true },
  { to: '/year', label: 'Year view', icon: CalendarDays },
  { to: '/reports', label: 'Reports', icon: FileText },
  { to: '/settings', label: 'Settings', icon: Settings },
] as const

export function AppShell() {
  const { profile, signOut } = useAuth()
  const [moreOpen, setMoreOpen] = useState(false)
  const location = useLocation()

  return (
    <div className="min-h-dvh bg-slate-50 md:flex">
      {/* Sidebar: iPad / laptop */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
        <Brand />
        <nav className="flex-1 space-y-1 px-3">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium',
                  isActive ? 'bg-red-50 text-red-700' : 'text-slate-700 hover:bg-slate-100',
                )
              }
            >
              <n.icon className="h-5 w-5" /> {n.label}
            </NavLink>
          ))}
        </nav>
        <UserBox name={profile?.full_name || profile?.email} email={profile?.email} onSignOut={signOut} />
      </aside>

      {/* Header: phone */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white/95 px-4 py-2 backdrop-blur md:hidden">
        <Brand compact />
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-32 pt-5 md:px-8 md:pb-12 md:pt-8">
        <Outlet />
      </main>

      {/* Bottom tab bar: phone */}
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        {NAV.filter((n) => 'mobile' in n && n.mobile).map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.to === '/'}
            className={({ isActive }) =>
              cn('flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium', isActive ? 'text-red-600' : 'text-slate-500')
            }
          >
            <n.icon className="h-6 w-6" />
            {'short' in n ? n.short : n.label}
          </NavLink>
        ))}
        <button onClick={() => setMoreOpen(true)} className="flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium text-slate-500">
          <Menu className="h-6 w-6" /> More
        </button>
      </nav>

      {moreOpen && (
        <div className="fixed inset-0 z-40 bg-slate-900/40 md:hidden" onClick={() => setMoreOpen(false)}>
          <div className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold">More</span>
              <button aria-label="Close" onClick={() => setMoreOpen(false)}><X className="h-5 w-5" /></button>
            </div>
            {NAV.filter((n) => !('mobile' in n && n.mobile)).map((n) => (
              <NavLink key={n.to} to={n.to} onClick={() => setMoreOpen(false)} className="flex items-center gap-3 rounded-lg px-2 py-3 text-base hover:bg-slate-50">
                <n.icon className="h-5 w-5 text-slate-500" /> {n.label}
              </NavLink>
            ))}
            <UserBox name={profile?.full_name || profile?.email} email={profile?.email} onSignOut={signOut} />
          </div>
        </div>
      )}

      <AssistantDrawer currentPath={location.pathname + location.search} />
    </div>
  )
}

function Brand({ compact }: { compact?: boolean }) {
  return (
    <div className={cn('flex items-center gap-2', compact ? '' : 'px-6 py-5')}>
      <span className="grid h-8 w-8 place-items-center rounded-lg bg-red-600 text-white"><BarChart3 className="h-5 w-5" /></span>
      <span className="text-lg font-bold tracking-tight">Finspection</span>
      {isLocalSupabase && <Badge tone="amber">Test data</Badge>}
    </div>
  )
}

function UserBox({ name, email, onSignOut }: { name?: string | null; email?: string; onSignOut: () => void }) {
  return (
    <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{name}</p>
        <p className="truncate text-xs text-slate-500">{email}</p>
      </div>
      <button onClick={onSignOut} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Sign out" title="Sign out">
        <LogOut className="h-5 w-5" />
      </button>
    </div>
  )
}
