import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { AlertTriangle, BatteryWarning, CheckCircle2, CircleAlert, ClipboardCheck, Clock, FileText, Wrench } from 'lucide-react'
import { addDays, format, parseISO } from 'date-fns'
import {
  Badge, Button, Card, CardHeader, Dialog, EmptyState, ErrorNote, Field, PageHeader, ProgressBar, Spinner, Textarea,
} from '@/components/ui'
import {
  useDevices, useInspectionStatus, useInspectionTypes, useInvalidateAll, useLastBatteryChanges, useMaintenance, useNames, useRounds, useSettings, useTasks,
} from '@/lib/queries'
import { batteryDue, classifyStatus, periodBounds, periodLabel, smokeAlarmExpiry, smokeAlarmExpiryState, todayISO, type DueState } from '@/lib/schedule'
import { supabase, unwrap } from '@/lib/supabase'
import { CATEGORY_LABEL, MAINTENANCE_LABEL, type InspectionStatusRow, type Task } from '@/lib/types'
import { fmtDate } from '@/lib/utils'
import { TagCycleCard } from './TagCycleCard'

const STATE_META: Record<DueState, { label: string; tone: 'green' | 'red' | 'amber' | 'blue' | 'slate' }> = {
  overdue: { label: 'Overdue', tone: 'red' },
  due_soon: { label: 'Due soon', tone: 'amber' },
  due: { label: 'Due', tone: 'blue' },
  done: { label: 'Done', tone: 'green' },
  nothing_to_do: { label: 'No devices', tone: 'slate' },
}
const ORDER: DueState[] = ['overdue', 'due_soon', 'due', 'done', 'nothing_to_do']

export function DashboardPage() {
  const today = todayISO()
  const { data: settings } = useSettings()
  const { data: status, isLoading, error } = useInspectionStatus(today)
  const { data: types } = useInspectionTypes()

  const rows = useMemo(
    () =>
      (status ?? [])
        .map((r) => ({ row: r, s: classifyStatus(r, today) }))
        .sort((a, b) => ORDER.indexOf(a.s.state) - ORDER.indexOf(b.s.state)),
    [status, today],
  )
  const counts = useMemo(() => {
    const c = { overdue: 0, open: 0, done: 0 }
    for (const { s } of rows) {
      if (s.state === 'overdue') c.overdue++
      else if (s.state === 'due' || s.state === 'due_soon') c.open++
      else if (s.state === 'done') c.done++
    }
    return c
  }, [rows])

  return (
    <div className="space-y-6">
      <PageHeader
        title={settings?.name ?? 'Dashboard'}
        subtitle={format(parseISO(today), 'EEEE, d MMMM yyyy')}
        actions={<>
          <Link to="/log"><Button><ClipboardCheck className="h-4 w-4" /> Log inspection</Button></Link>
          <Link to="/maintenance"><Button variant="outline"><Wrench className="h-4 w-4" /> Battery change</Button></Link>
          <Link to="/reports"><Button variant="outline"><FileText className="h-4 w-4" /> Export report</Button></Link>
        </>}
      />

      {/* At-a-glance summary */}
      <div className="grid grid-cols-3 gap-3">
        <Summary icon={<CircleAlert className="h-5 w-5 text-red-600" />} value={counts.overdue} label="Overdue" />
        <Summary icon={<Clock className="h-5 w-5 text-amber-600" />} value={counts.open} label="To do this period" />
        <Summary icon={<CheckCircle2 className="h-5 w-5 text-green-600" />} value={counts.done} label="Done" />
      </div>

      <Alerts />

      {/* Checklist */}
      <Card>
        <CardHeader title="Inspection checklist" subtitle="Everything due in the current period, most urgent first" />
        {isLoading ? <Spinner /> : error ? <div className="p-4"><ErrorNote error={error} /></div> : rows.length === 0 ? (
          <div className="p-4"><EmptyState title="No inspection types set up" /></div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {rows.map(({ row, s }) => (
              <ChecklistRow key={row.inspection_type_id} row={row} state={s} description={types?.find((t) => t.id === row.inspection_type_id)?.description ?? null} />
            ))}
          </ul>
        )}
      </Card>

      <Upcoming rows={status ?? []} today={today} />
      <RecentActivity />
    </div>
  )
}

function Summary({ icon, value, label }: { icon: React.ReactNode; value: number; label: string }) {
  return (
    <Card className="p-3 sm:p-4">
      <div className="flex items-center gap-2">{icon}<span className="text-2xl font-bold">{value}</span></div>
      <p className="mt-1 text-xs text-slate-500 sm:text-sm">{label}</p>
    </Card>
  )
}

function ChecklistRow({ row, state: s, description }: { row: InspectionStatusRow; state: ReturnType<typeof classifyStatus>; description: string | null }) {
  const meta = STATE_META[s.state]
  const period = periodLabel({ start: row.period_start, end: row.period_end }, row.frequency_months)
  return (
    <li className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{row.name}</span>
          <Badge tone={meta.tone}>{meta.label}</Badge>
        </div>
        <p className="mt-0.5 text-sm text-slate-500">
          {period} · {row.done_count}/{row.applicable_count} done
          {s.state !== 'done' && s.state !== 'nothing_to_do' && ` · ${s.daysLeft} day${s.daysLeft === 1 ? '' : 's'} left`}
          {s.missedPrevious && ' · last period was not completed'}
        </p>
        {description && <p className="mt-0.5 hidden text-xs text-slate-400 lg:block">{description}</p>}
        <div className="mt-2 max-w-md">
          <ProgressBar value={s.progress} tone={s.state === 'overdue' ? 'red' : s.state === 'due_soon' ? 'amber' : s.state === 'done' ? 'green' : 'blue'} />
        </div>
      </div>
      {s.state !== 'nothing_to_do' && (
        <Link to={`/log/${row.inspection_type_id}`} className="shrink-0">
          <Button variant={s.state === 'done' ? 'outline' : 'primary'} size="sm" className="w-full sm:w-auto">
            {s.state === 'done' ? 'View / add' : row.done_count > 0 ? 'Continue' : 'Start'}
          </Button>
        </Link>
      )}
    </li>
  )
}

/** Alerts: extinguisher tags, smoke alarm end-of-life, deficiencies, old batteries. */
function Alerts() {
  const today = todayISO()
  const { data: settings } = useSettings()
  const { data: devices } = useDevices()
  const { data: tasks } = useTasks('open')
  const { data: batteries } = useLastBatteryChanges()
  const [closing, setClosing] = useState<Task | null>(null)

  const expiring = (devices ?? []).filter((d) => d.category === 'smoke_alarm').map((d) => ({
    d, state: smokeAlarmExpiryState(d.manufacture_date, today, settings?.smoke_alarm_life_years ?? 10, settings?.smoke_alarm_alert_months ?? 6),
  })).filter((x) => x.state === 'expiring' || x.state === 'expired')

  const oldBatteries = (devices ?? []).filter((d) => d.category !== 'fire_extinguisher' && batteryDue(batteries?.get(d.id) ?? null, today, settings?.battery_alert_months ?? 12))

  return (
    <div className="space-y-3">
      <TagCycleCard compact />

      {(tasks ?? []).length > 0 && (
        <Card className="border-red-200">
          <CardHeader title={<span className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-red-600" /> Open deficiencies ({tasks!.length})</span>} subtitle="Failed checks waiting to be fixed" />
          <ul className="divide-y divide-slate-100">
            {tasks!.map((t) => (
              <li key={t.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{t.title}</p>
                  <p className="text-xs text-slate-500">
                    Due {fmtDate(t.due_date)}{t.due_date && t.due_date < today && <span className="font-medium text-red-600"> · overdue</span>}
                    {t.notes && ` · ${t.notes}`}
                  </p>
                </div>
                {t.device_id && <Link to={`/devices/${t.device_id}`} className="text-sm text-slate-600 underline">Device</Link>}
                <Button size="sm" variant="outline" onClick={() => setClosing(t)}>Mark fixed</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {expiring.length > 0 && (
        <Card className="border-amber-200">
          <CardHeader title={<span className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-amber-600" /> Smoke alarms near end of life ({expiring.length})</span>} subtitle={`Smoke alarms must be replaced ${settings?.smoke_alarm_life_years ?? 10} years after manufacture`} />
          <ul className="divide-y divide-slate-100">
            {expiring.slice(0, 8).map(({ d, state }) => (
              <li key={d.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                <Link to={`/devices/${d.id}`} className="font-medium underline-offset-2 hover:underline">{d.label} · {d.location.name}</Link>
                <Badge tone={state === 'expired' ? 'red' : 'amber'}>
                  {state === 'expired' ? 'Expired' : 'Expires'} {fmtDate(smokeAlarmExpiry(d.manufacture_date!, settings?.smoke_alarm_life_years ?? 10))}
                </Badge>
              </li>
            ))}
            {expiring.length > 8 && <li className="px-4 py-2 text-sm text-slate-500">…and {expiring.length - 8} more (see Devices)</li>}
          </ul>
        </Card>
      )}

      {oldBatteries.length > 0 && (
        <Card>
          <div className="flex items-center gap-3 p-4">
            <BatteryWarning className="h-5 w-5 text-amber-600" />
            <p className="flex-1 text-sm">
              <span className="font-medium">{oldBatteries.length} device{oldBatteries.length > 1 ? 's' : ''}</span> had their battery changed more than {settings?.battery_alert_months} months ago.
            </p>
            <Link to="/maintenance"><Button size="sm" variant="outline">Record change</Button></Link>
          </div>
        </Card>
      )}

      {closing && <CloseTaskDialog task={closing} onClose={() => setClosing(null)} />}
    </div>
  )
}

function CloseTaskDialog({ task, onClose }: { task: Task; onClose: () => void }) {
  const invalidate = useInvalidateAll()
  const [resolution, setResolution] = useState('')
  const m = useMutation({
    mutationFn: async () => {
      const { data: auth } = await supabase.auth.getUser()
      return unwrap(await supabase.from('tasks').update({
        status: 'done', resolution, closed_at: new Date().toISOString(), closed_by: auth.user?.id,
      }).eq('id', task.id))
    },
    onSuccess: () => { invalidate(); onClose() },
  })
  return (
    <Dialog open onClose={onClose} title="Mark deficiency fixed" footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button loading={m.isPending} disabled={!resolution.trim()} onClick={() => m.mutate()}>Mark fixed</Button>
    </>}>
      <p className="mb-3 text-sm font-medium">{task.title}</p>
      <Field label="What was done?" hint="Required, e.g. 'Replaced battery and re-tested, passes'">
        <Textarea value={resolution} onChange={(e) => setResolution(e.target.value)} />
      </Field>
      <div className="mt-3"><ErrorNote error={m.error} /></div>
    </Dialog>
  )
}

/** Next periods starting within 60 days, so nothing is a surprise. */
function Upcoming({ rows, today }: { rows: InspectionStatusRow[]; today: string }) {
  const { data: types } = useInspectionTypes()
  const horizon = format(addDays(parseISO(today), 60), 'yyyy-MM-dd')
  const items = (types ?? [])
    .map((t) => {
      const cur = rows.find((r) => r.inspection_type_id === t.id)
      if (!cur || cur.applicable_count === 0) return null
      const next = periodBounds(today, t.frequency_months, t.anchor_month, 1)
      return next.start <= horizon ? { t, next } : null
    })
    .filter(Boolean) as { t: { id: string; name: string; frequency_months: number }; next: { start: string; end: string } }[]
  if (items.length === 0) return null
  return (
    <Card>
      <CardHeader title="Coming up (next 60 days)" />
      <ul className="divide-y divide-slate-100">
        {items.sort((a, b) => a.next.start.localeCompare(b.next.start)).map(({ t, next }) => (
          <li key={t.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
            <span>{t.name}</span>
            <span className="text-slate-500">{periodLabel(next, t.frequency_months)}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function RecentActivity() {
  const today = todayISO()
  const from = format(addDays(parseISO(today), -45), 'yyyy-MM-dd')
  const { data: rounds } = useRounds({ from, to: today })
  const { data: maint } = useMaintenance({ from, to: today })
  const { data: types } = useInspectionTypes(true)
  const { data: devices } = useDevices(true)
  const name = useNames()

  const items = [
    ...(rounds ?? []).map((r) => ({
      key: 'r' + r.id, date: r.performed_on, created: r.created_at, who: r.performed_by,
      text: `${types?.find((t) => t.id === r.inspection_type_id)?.name ?? 'Inspection'}: ${r.results.length} device${r.results.length === 1 ? '' : 's'}${r.results.some((x) => x.outcome === 'fail') ? ` (${r.results.filter((x) => x.outcome === 'fail').length} failed)` : ''}`,
      source: r.source, notes: r.notes,
    })),
    ...(maint ?? []).map((m) => {
      const d = devices?.find((x) => x.id === m.device_id)
      return {
        key: 'm' + m.id, date: m.performed_on, created: m.created_at, who: m.performed_by,
        text: `${MAINTENANCE_LABEL[m.kind]}: ${d ? `${d.label} (${CATEGORY_LABEL[d.category]})` : 'device'}`, source: m.source, notes: m.note,
      }
    }),
  ].sort((a, b) => b.created.localeCompare(a.created)).slice(0, 10)

  return (
    <Card>
      <CardHeader title="Recent activity" action={<Link to="/history" className="text-sm text-red-700 hover:underline">All history</Link>} />
      {items.length === 0 ? <p className="px-4 py-6 text-sm text-slate-500">Nothing logged in the last 45 days.</p> : (
        <ul className="divide-y divide-slate-100">
          {items.map((i) => (
            <li key={i.key} className="px-4 py-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-x-2">
                <span className="font-medium">{i.text}</span>
                {i.source === 'assistant' && <Badge tone="blue">via assistant</Badge>}
              </div>
              <p className="text-xs text-slate-500">{fmtDate(i.date)} · {name(i.who)}{i.notes ? ` · ${i.notes}` : ''}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
