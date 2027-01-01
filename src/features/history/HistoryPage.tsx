import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { addDays, format } from 'date-fns'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { Badge, Button, Card, Dialog, EmptyState, ErrorNote, Field, Input, PageHeader, Select, Spinner, Textarea } from '@/components/ui'
import { useDevices, useInspectionTypes, useInvalidateAll, useMaintenance, useNames, useRounds, type RoundWithResults } from '@/lib/queries'
import { todayISO } from '@/lib/schedule'
import { supabase, unwrap } from '@/lib/supabase'
import { CATEGORY_LABEL, MAINTENANCE_LABEL, OUTCOME_LABEL } from '@/lib/types'
import { fmtDate, fmtDateTime } from '@/lib/utils'

export function HistoryPage() {
  const { isAdmin } = useAuth()
  const [from, setFrom] = useState(format(addDays(new Date(), -90), 'yyyy-MM-dd'))
  const [to, setTo] = useState(todayISO())
  const [typeId, setTypeId] = useState('')
  const [showVoided, setShowVoided] = useState(false)
  const { data: types } = useInspectionTypes(true)
  const { data: devices } = useDevices(true)
  const { data: rounds, isLoading } = useRounds({ from, to, typeId: typeId === 'maintenance' ? undefined : typeId || undefined, includeVoided: showVoided })
  const { data: maint } = useMaintenance({ from, to })
  const name = useNames()
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<{ round: RoundWithResults; mode: 'void' | 'amend' } | null>(null)

  const device = (id: string) => devices?.find((d) => d.id === id)
  const items = [
    ...(typeId === 'maintenance' ? [] : rounds ?? []).map((r) => ({ kind: 'round' as const, date: r.performed_on, created: r.created_at, r })),
    ...(typeId && typeId !== 'maintenance' ? [] : maint ?? []).map((m) => ({ kind: 'maint' as const, date: m.performed_on, created: m.created_at, m })),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.created.localeCompare(a.created))

  return (
    <>
      <PageHeader title="History" subtitle="Every logged inspection and maintenance record" />
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-4">
        <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="Show" className="sm:col-span-2">
          <Select value={typeId} onChange={(e) => setTypeId(e.target.value)}>
            <option value="">Everything</option>
            {types?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            <option value="maintenance">Maintenance only (batteries, repairs)</option>
          </Select>
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-600 sm:col-span-4">
          <input type="checkbox" checked={showVoided} onChange={(e) => setShowVoided(e.target.checked)} /> Include voided entries
        </label>
      </Card>

      {isLoading ? <Spinner /> : items.length === 0 ? <EmptyState title="Nothing logged in this range" /> : (
        <Card>
          <ul className="divide-y divide-slate-100">
            {items.map((it) => {
              if (it.kind === 'maint') {
                const d = device(it.m.device_id)
                return (
                  <li key={it.m.id} className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium">{fmtDate(it.date)}</span>
                      <span>{MAINTENANCE_LABEL[it.m.kind]}: {d?.label} ({d ? CATEGORY_LABEL[d.category] : ''}, {d?.location.name})</span>
                      {it.m.source === 'assistant' && <Badge tone="blue">via assistant</Badge>}
                    </div>
                    <p className="text-xs text-slate-500">{name(it.m.performed_by)}{it.m.note ? ` · ${it.m.note}` : ''}</p>
                  </li>
                )
              }
              const r = it.r
              const isOpen = open.has(r.id)
              const fails = r.results.filter((x) => x.outcome === 'fail').length
              const na = r.results.filter((x) => x.outcome === 'not_accessible').length
              return (
                <li key={r.id} className={r.voided ? 'opacity-60' : ''}>
                  <button className="flex w-full items-start gap-2 px-4 py-3 text-left hover:bg-slate-50" onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n })}>
                    {isOpen ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" />}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-medium">{fmtDate(r.performed_on)}</span>
                        <span>{types?.find((t) => t.id === r.inspection_type_id)?.name}</span>
                        <Badge tone="green">{r.results.length - fails - na} pass</Badge>
                        {fails > 0 && <Badge tone="red">{fails} fail</Badge>}
                        {na > 0 && <Badge tone="amber">{na} not accessible</Badge>}
                        {r.source === 'assistant' && <Badge tone="blue">via assistant</Badge>}
                        {r.voided && <Badge>Voided</Badge>}
                        {r.amended_at && <Badge>Amended</Badge>}
                      </div>
                      <p className="text-xs text-slate-500">{name(r.performed_by)}{r.notes ? ` · ${r.notes}` : ''}</p>
                    </div>
                  </button>
                  {isOpen && (
                    <div className="bg-slate-50 px-4 pb-3 pl-10 text-sm">
                      {r.voided && <p className="mb-2 text-xs text-slate-600">Voided: {r.void_reason}</p>}
                      {r.amended_at && <p className="mb-2 text-xs text-slate-600">Amended {fmtDateTime(r.amended_at)}: {r.amendment_reason}</p>}
                      <ul className="grid gap-1 sm:grid-cols-2">
                        {r.results.map((x) => {
                          const d = device(x.device_id)
                          return (
                            <li key={x.id} className="flex items-center gap-2">
                              <span className={x.outcome === 'pass' ? 'text-green-700' : x.outcome === 'fail' ? 'text-red-700' : 'text-amber-700'}>{OUTCOME_LABEL[x.outcome]}</span>
                              <span>{d?.label} <span className="text-slate-500">({d?.location.name})</span></span>
                              {x.note && <span className="text-slate-500">– {x.note}</span>}
                            </li>
                          )
                        })}
                      </ul>
                      <p className="mt-2 text-xs text-slate-400">Logged {fmtDateTime(r.created_at)}</p>
                      {isAdmin && !r.voided && (
                        <div className="mt-2 flex gap-2">
                          <Button size="sm" variant="outline" onClick={() => setEditing({ round: r, mode: 'amend' })}>Amend notes/date</Button>
                          <Button size="sm" variant="danger" onClick={() => setEditing({ round: r, mode: 'void' })}>Void entry</Button>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </Card>
      )}
      {editing && <AmendDialog round={editing.round} mode={editing.mode} onClose={() => setEditing(null)} />}
    </>
  )
}

/** Admins correct entries by amending (with reason) or voiding. Nothing is ever deleted. */
function AmendDialog({ round, mode, onClose }: { round: RoundWithResults; mode: 'void' | 'amend'; onClose: () => void }) {
  const invalidate = useInvalidateAll()
  const [reason, setReason] = useState('')
  const [notes, setNotes] = useState(round.notes ?? '')
  const [date, setDate] = useState(round.performed_on)
  const m = useMutation({
    mutationFn: async () => {
      const patch = mode === 'void'
        ? { voided: true, void_reason: reason }
        : { notes: notes || null, performed_on: date, amendment_reason: reason }
      return unwrap(await supabase.from('inspection_rounds').update(patch).eq('id', round.id))
    },
    onSuccess: () => { invalidate(); onClose() },
  })
  return (
    <Dialog open onClose={onClose} title={mode === 'void' ? 'Void this entry' : 'Amend this entry'} footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button variant={mode === 'void' ? 'danger' : 'primary'} loading={m.isPending} disabled={!reason.trim()} onClick={() => m.mutate()}>
        {mode === 'void' ? 'Void entry' : 'Save amendment'}
      </Button>
    </>}>
      <div className="space-y-4">
        {mode === 'void' ? (
          <p className="text-sm text-slate-600">The entry stays in the record (marked voided) but no longer counts toward inspections or reports.</p>
        ) : <>
          <Field label="Date performed"><Input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Notes"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </>}
        <Field label="Reason (required)" hint="Kept in the audit trail"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <ErrorNote error={m.error} />
      </div>
    </Dialog>
  )
}
