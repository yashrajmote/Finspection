import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { Badge, Button, Card, CardHeader, ErrorNote, Field, Input, PageHeader, Select, Spinner, Tabs, Textarea } from '@/components/ui'
import { useDevices, useInvalidateAll, useLastBatteryChanges } from '@/lib/queries'
import { todayISO } from '@/lib/schedule'
import { supabase, unwrap } from '@/lib/supabase'
import { DEVICE_GROUPS, MAINTENANCE_LABEL, deviceGroup, type DeviceGroup, type MaintenanceKind } from '@/lib/types'
import { fmtDate } from '@/lib/utils'

/** Record battery changes (or other maintenance) for many devices at once. */
export function BatteryChangePage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const invalidate = useInvalidateAll()
  const { data: devices, isLoading } = useDevices()
  const { data: lastBattery } = useLastBatteryChanges()
  const [kind, setKind] = useState<MaintenanceKind>('battery_change')
  const [group, setGroup] = useState<DeviceGroup>((params.get('group') as DeviceGroup) || 'smoke_common')
  const [date, setDate] = useState(todayISO())
  const [note, setNote] = useState('')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set(params.get('device') ? [params.get('device')!] : []))

  const groups = DEVICE_GROUPS.filter((g) => kind !== 'battery_change' || g.key !== 'fire_extinguisher')
  const list = useMemo(
    () => (devices ?? []).filter((d) => deviceGroup(d, d.location) === group)
      .filter((d) => !query || `${d.label} ${d.location.name}`.toLowerCase().includes(query.toLowerCase())),
    [devices, group, query],
  )

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })

  const save = useMutation({
    mutationFn: async () => unwrap(await supabase.rpc('record_maintenance', {
      p_device_ids: [...selected], p_kind: kind, p_performed_on: date, p_note: note, p_source: 'manual',
    })),
    onSuccess: () => { invalidate(); navigate(-1) },
  })

  if (isLoading) return <Spinner />

  return (
    <div className="pb-24">
      <PageHeader title="Record maintenance" subtitle="Battery changes, replacements and repairs. Select every device it applies to." />
      <Card className="mb-4 grid gap-4 p-4 sm:grid-cols-3">
        <Field label="What was done">
          <Select value={kind} onChange={(e) => setKind(e.target.value as MaintenanceKind)}>
            {(Object.keys(MAINTENANCE_LABEL) as MaintenanceKind[]).map((k) => <option key={k} value={k}>{MAINTENANCE_LABEL[k]}</option>)}
          </Select>
        </Field>
        <Field label="Date"><Input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Notes (optional)" className="sm:col-span-3"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. 9V lithium batteries" /></Field>
      </Card>

      <Tabs value={group} onChange={setGroup} items={groups.map((g) => ({ key: g.key, label: g.short }))} />

      <Card>
        <CardHeader
          title={`${list.filter((d) => selected.has(d.id)).length} of ${list.length} selected here · ${selected.size} total`}
          action={<div className="flex gap-1">
            <Button size="sm" variant="ghost" onClick={() => setSelected((s) => new Set([...s, ...list.map((d) => d.id)]))}>All</Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected((s) => { const n = new Set(s); list.forEach((d) => n.delete(d.id)); return n })}>None</Button>
          </div>}
        />
        <div className="relative border-b border-slate-100 px-4 py-2">
          <Search className="absolute left-7 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input className="pl-9" placeholder="Search label or location" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <ul className="divide-y divide-slate-100">
          {list.map((d) => (
            <li key={d.id}>
              <label className="flex cursor-pointer items-center gap-3 px-4 py-3">
                <input type="checkbox" className="h-5 w-5 accent-red-600" checked={selected.has(d.id)} onChange={() => toggle(d.id)} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{d.label}</span>
                  <span className="block text-xs text-slate-500">{d.location.name}</span>
                </span>
                {d.category !== 'fire_extinguisher' && (
                  <Badge tone="slate">Battery: {lastBattery?.get(d.id) ? fmtDate(lastBattery.get(d.id)) : 'no record'}</Badge>
                )}
              </label>
            </li>
          ))}
        </ul>
      </Card>

      <div className="fixed inset-x-0 bottom-16 z-20 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur md:bottom-0 md:left-60">
        <div className="mx-auto flex max-w-6xl items-center justify-end gap-3">
          <ErrorNote error={save.error} />
          <Button size="lg" disabled={selected.size === 0} loading={save.isPending} onClick={() => save.mutate()}>
            Save for {selected.size} device{selected.size === 1 ? '' : 's'}
          </Button>
        </div>
      </div>
    </div>
  )
}
