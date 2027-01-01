import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { format, startOfMonth, startOfYear, subMonths } from 'date-fns'
import { FileDown, FileSpreadsheet } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { Button, Card, CardHeader, ErrorNote, Field, Input, PageHeader, Select } from '@/components/ui'
import { todayISO } from '@/lib/schedule'
import { DEVICE_GROUPS, type DeviceGroup } from '@/lib/types'
import { downloadBlob } from '@/lib/utils'
import { loadReportData, toCsv } from './reportData'

type Preset = 'this_month' | 'last_month' | 'this_year' | 'last_12' | 'custom'

function rangeFor(p: Preset): [string, string] {
  const now = new Date()
  const f = (x: Date) => format(x, 'yyyy-MM-dd')
  switch (p) {
    case 'this_month': return [f(startOfMonth(now)), todayISO()]
    case 'last_month': { const s = startOfMonth(subMonths(now, 1)); return [f(s), f(new Date(s.getFullYear(), s.getMonth() + 1, 0))] }
    case 'this_year': return [f(startOfYear(now)), todayISO()]
    default: return [f(startOfMonth(subMonths(now, 11))), todayISO()]
  }
}

export function ReportsPage() {
  const { profile } = useAuth()
  const [preset, setPreset] = useState<Preset>('this_year')
  const [[from, to], setRange] = useState(rangeFor('this_year'))
  const [sections, setSections] = useState<Set<DeviceGroup>>(new Set(DEVICE_GROUPS.map((g) => g.key)))
  const who = profile?.full_name || profile?.email || 'unknown'

  const pdf = useMutation({
    mutationFn: async () => {
      const data = await loadReportData(from, to, [...sections], who)
      // Loaded on demand: the PDF engine is large and only needed here.
      const [{ pdf: render }, { ReportDocument }] = await Promise.all([import('@react-pdf/renderer'), import('./pdf/ReportDocument')])
      const blob = await render(<ReportDocument data={data} />).toBlob()
      downloadBlob(blob, `fire-inspection-report_${from}_to_${to}.pdf`)
    },
  })

  const csv = useMutation({
    mutationFn: async () => {
      const data = await loadReportData(from, to, [...sections], who)
      downloadBlob(new Blob([toCsv(data)], { type: 'text/csv' }), `fire-inspection-log_${from}_to_${to}.csv`)
    },
  })

  const toggle = (k: DeviceGroup) => setSections((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })

  return (
    <>
      <PageHeader title="Reports" subtitle="Export inspection history as a PDF report or a spreadsheet" />
      <Card className="mb-4">
        <CardHeader title="Date range" />
        <div className="grid gap-4 p-4 sm:grid-cols-3">
          <Field label="Period">
            <Select value={preset} onChange={(e) => { const p = e.target.value as Preset; setPreset(p); if (p !== 'custom') setRange(rangeFor(p)) }}>
              <option value="this_month">This month</option>
              <option value="last_month">Last month</option>
              <option value="this_year">This year</option>
              <option value="last_12">Last 12 months</option>
              <option value="custom">Custom</option>
            </Select>
          </Field>
          <Field label="From"><Input type="date" value={from} onChange={(e) => { setPreset('custom'); setRange([e.target.value, to]) }} /></Field>
          <Field label="To"><Input type="date" value={to} onChange={(e) => { setPreset('custom'); setRange([from, e.target.value]) }} /></Field>
        </div>
      </Card>

      <Card className="mb-4">
        <CardHeader title="Sections" subtitle="Each section has the device register, month-by-month results, every log entry with notes, and battery changes" />
        <div className="grid gap-2 p-4 sm:grid-cols-2">
          {DEVICE_GROUPS.map((g) => (
            <label key={g.key} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-3">
              <input type="checkbox" className="h-5 w-5 accent-red-600" checked={sections.has(g.key)} onChange={() => toggle(g.key)} />
              {g.label}
            </label>
          ))}
        </div>
      </Card>

      <div className="flex flex-wrap gap-3">
        <Button size="lg" loading={pdf.isPending} disabled={sections.size === 0 || from > to} onClick={() => pdf.mutate()}>
          <FileDown className="h-5 w-5" /> Download PDF report
        </Button>
        <Button size="lg" variant="outline" loading={csv.isPending} disabled={from > to} onClick={() => csv.mutate()}>
          <FileSpreadsheet className="h-5 w-5" /> Download CSV
        </Button>
      </div>
      <div className="mt-3 space-y-2"><ErrorNote error={pdf.error} /><ErrorNote error={csv.error} /></div>
    </>
  )
}
