import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { format, parseISO } from 'date-fns'
import { Card, EmptyState, Field, PageHeader, Select, Spinner } from '@/components/ui'
import { useDevices, useInspectionTypes, useRounds } from '@/lib/queries'
import { monthsOfYear } from '@/lib/schedule'
import { typeAppliesTo, type InspectionOutcome } from '@/lib/types'
import { cn } from '@/lib/utils'

/** Devices × months grid, like the paper tag / log book. */
export function YearGridPage() {
  const { data: types, isLoading } = useInspectionTypes()
  const [typeId, setTypeId] = useState<string>('')
  const [year, setYear] = useState(new Date().getFullYear())
  const type = types?.find((t) => t.id === (typeId || types?.[0]?.id))

  return (
    <>
      <PageHeader title="Year view" subtitle="Every device and every month at a glance" />
      <Card className="mb-4 grid gap-4 p-4 sm:grid-cols-[1fr_160px]">
        <Field label="Inspection">
          <Select value={type?.id ?? ''} onChange={(e) => setTypeId(e.target.value)}>
            {types?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </Field>
        <Field label="Year">
          <Select value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - i).map((y) => <option key={y}>{y}</option>)}
          </Select>
        </Field>
      </Card>
      {isLoading || !type ? <Spinner /> : <Grid typeId={type.id} year={year} />}
    </>
  )
}

function Grid({ typeId, year }: { typeId: string; year: number }) {
  const { data: types } = useInspectionTypes()
  const type = types!.find((t) => t.id === typeId)!
  const { data: devices } = useDevices(true)
  const { data: rounds, isLoading } = useRounds({ from: `${year}-01-01`, to: `${year}-12-31`, typeId })
  const months = monthsOfYear(year)

  // device → month index → worst outcome that month
  const cells = useMemo(() => {
    const rank: Record<InspectionOutcome, number> = { pass: 0, not_accessible: 1, fail: 2 }
    const m = new Map<string, Map<number, InspectionOutcome>>()
    for (const r of rounds ?? []) {
      const mi = parseISO(r.performed_on).getMonth()
      for (const res of r.results) {
        const row = m.get(res.device_id) ?? new Map<number, InspectionOutcome>()
        const prev = row.get(mi)
        if (!prev || rank[res.outcome] > rank[prev]) row.set(mi, res.outcome)
        m.set(res.device_id, row)
      }
    }
    return m
  }, [rounds])

  const list = (devices ?? []).filter((d) => (d.status === 'active' && typeAppliesTo(type, d, d.location)) || cells.has(d.id))

  if (isLoading) return <Spinner />
  if (list.length === 0) return <EmptyState title="No devices for this inspection" />

  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[720px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <th className="sticky left-0 bg-slate-50 px-3 py-2 text-left">Device</th>
            {months.map((m) => <th key={m.start} className="px-1 py-2 text-center">{format(parseISO(m.start), 'MMM')}</th>)}
          </tr>
        </thead>
        <tbody>
          {list.map((d) => (
            <tr key={d.id} className="border-b border-slate-100">
              <td className="sticky left-0 bg-white px-3 py-2">
                <Link to={`/devices/${d.id}`} className="font-medium hover:underline">{d.label}</Link>
                <div className="text-xs text-slate-500">{d.location.name}{d.status === 'retired' && ' · retired'}</div>
              </td>
              {months.map((_, i) => <Cell key={i} outcome={cells.get(d.id)?.get(i)} />)}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap gap-4 px-3 py-2 text-xs text-slate-500">
        <span><Cell inline outcome="pass" /> Pass</span>
        <span><Cell inline outcome="fail" /> Fail</span>
        <span><Cell inline outcome="not_accessible" /> Not accessible</span>
        <span><Cell inline /> Not logged</span>
      </div>
    </Card>
  )
}

function Cell({ outcome, inline }: { outcome?: InspectionOutcome; inline?: boolean }) {
  const content = outcome === 'pass' ? '✓' : outcome === 'fail' ? '✗' : outcome === 'not_accessible' ? 'N/A' : '–'
  const cls = cn(
    'inline-grid h-7 min-w-7 place-items-center rounded px-1 text-xs font-semibold',
    outcome === 'pass' && 'bg-green-100 text-green-800',
    outcome === 'fail' && 'bg-red-100 text-red-800',
    outcome === 'not_accessible' && 'bg-amber-100 text-amber-800',
    !outcome && 'text-slate-300',
  )
  if (inline) return <span className={cls}>{content}</span>
  return <td className="px-1 py-1 text-center"><span className={cls}>{content}</span></td>
}
