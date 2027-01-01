import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { CheckCheck, ChevronLeft, MessageSquarePlus } from 'lucide-react'
import {
  Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Field, Input, PageHeader, ProgressBar, Spinner, Textarea,
} from '@/components/ui'
import { useDevices, useInspectionStatus, useInspectionTypes, useInvalidateAll, useRounds } from '@/lib/queries'
import { classifyStatus, periodBounds, periodLabel, todayISO } from '@/lib/schedule'
import { supabase, unwrap } from '@/lib/supabase'
import { OUTCOME_LABEL, typeAppliesTo, type DeviceWithLocation, type InspectionOutcome, type InspectionType } from '@/lib/types'
import { cn, fmtDate } from '@/lib/utils'

export function LogInspectionPage() {
  const { typeId } = useParams()
  const { data: types, isLoading } = useInspectionTypes()
  if (isLoading) return <Spinner />
  const type = types?.find((t) => t.id === typeId)
  if (!typeId || !type) return <TypePicker types={types ?? []} />
  return <BulkLog key={type.id} type={type} />
}

function TypePicker({ types }: { types: InspectionType[] }) {
  const today = todayISO()
  const { data: status } = useInspectionStatus(today)
  return (
    <>
      <PageHeader title="Log inspection" subtitle="Pick what you inspected. You can log every device in one go." />
      <div className="grid gap-3 sm:grid-cols-2">
        {types.map((t) => {
          const row = status?.find((s) => s.inspection_type_id === t.id)
          const s = row ? classifyStatus(row, today) : null
          return (
            <Link key={t.id} to={`/log/${t.id}`}>
              <Card className="h-full p-4 transition-shadow hover:shadow-md">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold">{t.name}</span>
                  {s && s.state !== 'nothing_to_do' && (
                    <Badge tone={s.state === 'done' ? 'green' : s.state === 'overdue' ? 'red' : s.state === 'due_soon' ? 'amber' : 'blue'}>
                      {row!.done_count}/{row!.applicable_count}
                    </Badge>
                  )}
                </div>
                <p className="mt-1 text-sm text-slate-500">
                  {t.frequency_months === 1 ? 'Monthly' : `Every ${t.frequency_months} months`}
                  {t.duration_minutes ? ` · ${t.duration_minutes} min` : ''}
                </p>
                {s && <div className="mt-3"><ProgressBar value={s.progress} /></div>}
              </Card>
            </Link>
          )
        })}
      </div>
    </>
  )
}

interface RowState {
  include: boolean
  outcome: InspectionOutcome
  note: string
  noteOpen: boolean
}

function BulkLog({ type }: { type: InspectionType }) {
  const today = todayISO()
  const navigate = useNavigate()
  const invalidate = useInvalidateAll()
  const { data: devices, isLoading } = useDevices()
  const [date, setDate] = useState(today)
  const [notes, setNotes] = useState('')
  const period = periodBounds(date, type.frequency_months, type.anchor_month)
  const { data: rounds } = useRounds({ from: period.start, to: period.end, typeId: type.id })

  const applicable = useMemo(() => (devices ?? []).filter((d) => typeAppliesTo(type, d, d.location)), [devices, type])

  // device_id → date already tested this period
  const doneThisPeriod = useMemo(() => {
    const m = new Map<string, string>()
    for (const r of rounds ?? []) for (const res of r.results) {
      if (res.outcome !== 'not_accessible' && !m.has(res.device_id)) m.set(res.device_id, r.performed_on)
    }
    return m
  }, [rounds])

  const [rows, setRows] = useState<Record<string, RowState>>({})
  const [hideDone, setHideDone] = useState(true)
  useEffect(() => {
    // Default: everything not yet done this period is ticked and marked Pass.
    if (!rounds) return // wait until we know what's already done
    setRows((prev) => {
      const next: Record<string, RowState> = {}
      for (const d of applicable) next[d.id] = prev[d.id] ?? { include: !doneThisPeriod.has(d.id), outcome: 'pass', note: '', noteOpen: false }
      return next
    })
  }, [applicable, doneThisPeriod, rounds])

  const visible = applicable.filter((d) => !hideDone || !doneThisPeriod.has(d.id) || rows[d.id]?.include)
  const groups = groupByLocation(visible)
  const selected = applicable.filter((d) => rows[d.id]?.include)
  const failCount = selected.filter((d) => rows[d.id].outcome === 'fail').length
  const naCount = selected.filter((d) => rows[d.id].outcome === 'not_accessible').length

  const update = (id: string, patch: Partial<RowState>) => setRows((r) => ({ ...r, [id]: { ...r[id], ...patch } }))
  const setAll = (include: boolean) =>
    setRows((r) => Object.fromEntries(Object.entries(r).map(([id, v]) => [id, { ...v, include: include && (!hideDone || !doneThisPeriod.has(id) || v.include) }])))

  const save = useMutation({
    mutationFn: async () => {
      const results = selected.map((d) => ({ device_id: d.id, outcome: rows[d.id].outcome, note: rows[d.id].note }))
      return unwrap(await supabase.rpc('log_inspection_round', {
        p_inspection_type_id: type.id, p_performed_on: date, p_notes: notes, p_results: results, p_source: 'manual',
      }))
    },
    onSuccess: () => {
      invalidate()
      navigate('/', { replace: true })
    },
  })

  if (isLoading) return <Spinner />

  return (
    <div className="pb-24">
      <Link to="/log" className="mb-2 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ChevronLeft className="h-4 w-4" /> All inspections</Link>
      <PageHeader
        title={type.name}
        subtitle={<>{periodLabel(period, type.frequency_months)} · {doneThisPeriod.size}/{applicable.length} already done this period</>}
      />

      {type.description && (
        <Card className="mb-4 border-blue-200 bg-blue-50/50 p-4 text-sm text-slate-700">
          <span className="font-medium">Checklist: </span>{type.description}
        </Card>
      )}

      <Card className="mb-4 p-4">
        <div className="grid gap-4 sm:grid-cols-[200px_1fr]">
          <Field label="Date performed"><Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Notes for this round (optional)"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. breaker 14 in electrical room; tested with Sam" /></Field>
        </div>
      </Card>

      {applicable.length === 0 ? (
        <EmptyState title="No devices for this inspection yet">Add devices under Devices first.</EmptyState>
      ) : (
        <Card>
          <CardHeader
            title={`${selected.length} of ${applicable.length} selected`}
            subtitle="Everything ticked is marked Pass. Tap Fail or N/A for any exceptions."
            action={
              <div className="flex flex-wrap justify-end gap-1">
                <Button size="sm" variant="ghost" onClick={() => setAll(true)}>All</Button>
                <Button size="sm" variant="ghost" onClick={() => setAll(false)}>None</Button>
              </div>
            }
          />
          {doneThisPeriod.size > 0 && (
            <label className="flex items-center gap-2 border-b border-slate-100 px-4 py-2 text-sm text-slate-600">
              <input type="checkbox" className="h-4 w-4" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} />
              Hide devices already done this period ({doneThisPeriod.size})
            </label>
          )}
          {groups.map(([groupName, list]) => (
            <div key={groupName}>
              <div className="bg-slate-50 px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">{groupName}</div>
              <ul className="divide-y divide-slate-100">
                {list.map((d) => {
                  const r = rows[d.id]
                  if (!r) return null
                  const doneOn = doneThisPeriod.get(d.id)
                  return (
                    <li key={d.id} className={cn('px-4 py-3', !r.include && 'bg-slate-50/60')}>
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex min-w-0 flex-1 items-center gap-3">
                          <input type="checkbox" className="h-5 w-5 shrink-0 accent-red-600" checked={r.include} onChange={(e) => update(d.id, { include: e.target.checked })} />
                          <span className="min-w-0">
                            <span className="block font-medium">{d.label}</span>
                            <span className="block truncate text-xs text-slate-500">{d.location.name}{d.position ? ` · ${d.position}` : ''}</span>
                          </span>
                          {doneOn && <Badge tone="green">Done {fmtDate(doneOn, 'd MMM')}</Badge>}
                        </label>
                        {r.include && (
                          <div className="flex items-center gap-1">
                            <OutcomeToggle value={r.outcome} onChange={(o) => update(d.id, { outcome: o, noteOpen: o !== 'pass' || r.noteOpen })} />
                            <Button variant="ghost" size="icon" aria-label="Add note" onClick={() => update(d.id, { noteOpen: !r.noteOpen })}>
                              <MessageSquarePlus className={cn('h-5 w-5', r.note ? 'text-red-600' : 'text-slate-400')} />
                            </Button>
                          </div>
                        )}
                      </div>
                      {r.include && r.noteOpen && (
                        <Input className="mt-2" placeholder={r.outcome === 'fail' ? 'What is wrong? (creates a follow-up task)' : 'Note for this device'} value={r.note} onChange={(e) => update(d.id, { note: e.target.value })} />
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </Card>
      )}

      {/* Sticky save bar (sits above the phone tab bar) */}
      <div className="fixed inset-x-0 bottom-16 z-20 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur md:bottom-0 md:left-60">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-slate-600">
            {selected.length} device{selected.length === 1 ? '' : 's'} · {fmtDate(date)}
            {failCount > 0 && <span className="text-red-700"> · {failCount} fail</span>}
            {naCount > 0 && <span className="text-amber-700"> · {naCount} not accessible</span>}
          </div>
          <div className="flex items-center gap-2">
            <ErrorNote error={save.error} />
            <Button size="lg" loading={save.isPending} disabled={selected.length === 0} onClick={() => save.mutate()}>
              <CheckCheck className="h-5 w-5" /> Mark {selected.length} as logged
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

function OutcomeToggle({ value, onChange }: { value: InspectionOutcome; onChange: (v: InspectionOutcome) => void }) {
  const opts: { v: InspectionOutcome; label: string; on: string }[] = [
    { v: 'pass', label: 'Pass', on: 'bg-green-600 text-white' },
    { v: 'fail', label: 'Fail', on: 'bg-red-600 text-white' },
    { v: 'not_accessible', label: 'N/A', on: 'bg-amber-500 text-white' },
  ]
  return (
    <div className="inline-flex overflow-hidden rounded-lg border border-slate-300" role="radiogroup">
      {opts.map((o) => (
        <button
          key={o.v}
          role="radio"
          aria-checked={value === o.v}
          title={OUTCOME_LABEL[o.v]}
          onClick={() => onChange(o.v)}
          className={cn('h-10 px-3 text-sm font-medium', value === o.v ? o.on : 'bg-white text-slate-600 hover:bg-slate-50')}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function groupByLocation(list: DeviceWithLocation[]): [string, DeviceWithLocation[]][] {
  const map = new Map<string, DeviceWithLocation[]>()
  for (const d of list) {
    const key = d.location.floor ? `Floor ${d.location.floor}` : d.location.name
    map.set(key, [...(map.get(key) ?? []), d])
  }
  return [...map.entries()]
}
