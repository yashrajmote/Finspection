import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Download, Plus, Trash2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { Badge, Button, Card, CardHeader, Dialog, ErrorNote, Field, Input, PageHeader, Select, Spinner, Tabs, Textarea } from '@/components/ui'
import { useInspectionTypes, useInvalidateAll, useLocations, useProfiles, useSettings } from '@/lib/queries'
import { todayISO } from '@/lib/schedule'
import { supabase, unwrap } from '@/lib/supabase'
import {
  CATEGORY_LABEL, LOCATION_KIND_LABEL,
  type BuildingSettings, type DeviceCategory, type InspectionType, type Invite, type Location, type LocationKind, type UserRole,
} from '@/lib/types'
import { downloadBlob, fmtDate } from '@/lib/utils'

type Tab = 'building' | 'users' | 'locations' | 'types' | 'data'

export function SettingsPage() {
  const [tab, setTab] = useState<Tab>('building')
  return (
    <>
      <PageHeader title="Settings" subtitle="Admin only" />
      <Tabs value={tab} onChange={setTab} items={[
        { key: 'building', label: 'Building & alerts' },
        { key: 'users', label: 'Users' },
        { key: 'locations', label: 'Locations' },
        { key: 'types', label: 'Inspection types' },
        { key: 'data', label: 'Data & backup' },
      ]} />
      {tab === 'building' && <BuildingTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'locations' && <LocationsTab />}
      {tab === 'types' && <TypesTab />}
      {tab === 'data' && <DataTab />}
    </>
  )
}

// ── Building ────────────────────────────────────────────────────────────────
function BuildingTab() {
  const { data } = useSettings()
  const invalidate = useInvalidateAll()
  const [f, setF] = useState<BuildingSettings | null>(null)
  useEffect(() => { if (data) setF(data) }, [data])
  const m = useMutation({
    mutationFn: async () => { const { id: _id, ...rest } = f!; return unwrap(await supabase.from('building_settings').update(rest).eq('id', 1)) },
    onSuccess: invalidate,
  })
  if (!f) return <Spinner />
  const num = (k: keyof BuildingSettings) => (e: { target: { value: string } }) => setF({ ...f, [k]: Number(e.target.value) })
  return (
    <Card>
      <div className="grid gap-4 p-4 sm:grid-cols-2">
        <Field label="Building name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Address"><Input value={f.address ?? ''} onChange={(e) => setF({ ...f, address: e.target.value || null })} /></Field>
        <Field label="Extinguisher tag validity (months)"><Input type="number" min={1} max={36} value={f.tag_validity_months} onChange={num('tag_validity_months')} /></Field>
        <Field label="Warn about tag expiry (days before)"><Input type="number" min={1} max={180} value={f.tag_alert_days} onChange={num('tag_alert_days')} /></Field>
        <Field label="Smoke alarm life (years from manufacture)"><Input type="number" min={1} max={20} value={f.smoke_alarm_life_years} onChange={num('smoke_alarm_life_years')} /></Field>
        <Field label="Warn about smoke alarm end-of-life (months before)"><Input type="number" min={0} max={24} value={f.smoke_alarm_alert_months} onChange={num('smoke_alarm_alert_months')} /></Field>
        <Field label="Flag batteries older than (months)"><Input type="number" min={1} max={60} value={f.battery_alert_months} onChange={num('battery_alert_months')} /></Field>
      </div>
      <div className="flex items-center justify-end gap-3 border-t border-slate-100 px-4 py-3">
        {m.isSuccess && <span className="text-sm text-green-700">Saved</span>}
        <ErrorNote error={m.error} />
        <Button loading={m.isPending} onClick={() => m.mutate()}>Save</Button>
      </div>
    </Card>
  )
}

// ── Users & invites ─────────────────────────────────────────────────────────
function UsersTab() {
  const { profile: me } = useAuth()
  const { data: profiles } = useProfiles()
  const invalidate = useInvalidateAll()
  const { data: invites, refetch } = useQuery({
    queryKey: ['invites'],
    queryFn: async () => unwrap(await supabase.from('invites').select('*').order('created_at', { ascending: false })) as Invite[],
  })
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<UserRole>('inspector')

  const invite = useMutation({
    mutationFn: async () => {
      const e = email.trim().toLowerCase()
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error('Enter a valid email address')
      return unwrap(await supabase.from('invites').insert({ email: e, role, invited_by: me!.id }))
    },
    onSuccess: () => { setEmail(''); refetch() },
  })
  const removeInvite = useMutation({
    mutationFn: async (e: string) => unwrap(await supabase.from('invites').delete().eq('email', e)),
    onSuccess: () => refetch(),
  })
  const updateUser = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: { role?: UserRole; active?: boolean } }) =>
      unwrap(await supabase.from('profiles').update(patch).eq('id', id)),
    onSuccess: invalidate,
  })

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Invite a colleague" subtitle="They sign in with the Google account for this email. Nobody else can get in." />
        <div className="flex flex-wrap items-end gap-3 p-4">
          <Field label="Email" className="min-w-60 flex-1"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@gmail.com" /></Field>
          <Field label="Role">
            <Select value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
              <option value="inspector">Inspector – logs inspections</option>
              <option value="admin">Admin – also manages devices & users</option>
            </Select>
          </Field>
          <Button loading={invite.isPending} onClick={() => invite.mutate()}><Plus className="h-4 w-4" /> Invite</Button>
        </div>
        <div className="px-4 pb-3"><ErrorNote error={invite.error} /></div>
        {invites && invites.filter((i) => !i.accepted_at).length > 0 && (
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {invites.filter((i) => !i.accepted_at).map((i) => (
              <li key={i.email} className="flex items-center gap-3 px-4 py-2 text-sm">
                <span className="min-w-0 flex-1 break-all">{i.email}</span>
                <Badge>{i.role}</Badge>
                <Badge tone="amber">Pending</Badge>
                <Button variant="ghost" size="icon" aria-label="Remove invite" onClick={() => removeInvite.mutate(i.email)}><Trash2 className="h-4 w-4" /></Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="People with access" />
        <ul className="divide-y divide-slate-100">
          {profiles?.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-48 flex-1 break-words">
                <p className="font-medium">{p.full_name ?? p.email} {p.id === me?.id && <span className="text-xs text-slate-400">(you)</span>}</p>
                <p className="text-sm text-slate-500">{p.email}</p>
              </div>
              <Select className="w-36" value={p.role} disabled={p.id === me?.id} onChange={(e) => updateUser.mutate({ id: p.id, patch: { role: e.target.value as UserRole } })}>
                <option value="inspector">Inspector</option>
                <option value="admin">Admin</option>
              </Select>
              <Button size="sm" variant={p.active ? 'danger' : 'outline'} disabled={p.id === me?.id}
                onClick={() => updateUser.mutate({ id: p.id, patch: { active: !p.active } })}>
                {p.active ? 'Remove access' : 'Restore access'}
              </Button>
            </li>
          ))}
        </ul>
        <div className="px-4 pb-3"><ErrorNote error={updateUser.error} /></div>
      </Card>
    </div>
  )
}

// ── Locations ───────────────────────────────────────────────────────────────
function LocationsTab() {
  const { data: locations } = useLocations()
  const [editing, setEditing] = useState<Location | 'new' | null>(null)
  return (
    <Card>
      <CardHeader title="Locations" subtitle="Units, hallways and common areas" action={<Button size="sm" onClick={() => setEditing('new')}><Plus className="h-4 w-4" /> Add</Button>} />
      <ul className="divide-y divide-slate-100">
        {locations?.map((l) => (
          <li key={l.id}>
            <button onClick={() => setEditing(l)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50">
              <span className="flex-1 font-medium">{l.name}</span>
              <Badge>{LOCATION_KIND_LABEL[l.kind]}</Badge>
              {l.floor && <span className="text-sm text-slate-500">Floor {l.floor}</span>}
            </button>
          </li>
        ))}
      </ul>
      {editing && <LocationDialog location={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </Card>
  )
}

function LocationDialog({ location, onClose }: { location?: Location; onClose: () => void }) {
  const invalidate = useInvalidateAll()
  const [f, setF] = useState({
    name: location?.name ?? '', kind: location?.kind ?? ('unit' as LocationKind), floor: location?.floor ?? '',
    unit_number: location?.unit_number ?? '', sort_order: location?.sort_order ?? 0, notes: location?.notes ?? '',
  })
  const m = useMutation({
    mutationFn: async () => {
      if (!f.name.trim()) throw new Error('Name is required')
      const row = { ...f, name: f.name.trim(), floor: f.floor || null, unit_number: f.unit_number || null, notes: f.notes || null }
      return location
        ? unwrap(await supabase.from('locations').update(row).eq('id', location.id))
        : unwrap(await supabase.from('locations').insert(row))
    },
    onSuccess: () => { invalidate(); onClose() },
  })
  return (
    <Dialog open onClose={onClose} title={location ? 'Edit location' : 'Add location'} footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button loading={m.isPending} onClick={() => m.mutate()}>Save</Button>
    </>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Unit 101" /></Field>
        <Field label="Type">
          <Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as LocationKind })}>
            {(Object.keys(LOCATION_KIND_LABEL) as LocationKind[]).map((k) => <option key={k} value={k}>{LOCATION_KIND_LABEL[k]}</option>)}
          </Select>
        </Field>
        <Field label="Floor"><Input value={f.floor} onChange={(e) => setF({ ...f, floor: e.target.value })} /></Field>
        <Field label="Unit number"><Input value={f.unit_number} onChange={(e) => setF({ ...f, unit_number: e.target.value })} /></Field>
        <Field label="Sort order" hint="Lower numbers show first"><Input type="number" value={f.sort_order} onChange={(e) => setF({ ...f, sort_order: Number(e.target.value) })} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
      <div className="mt-3"><ErrorNote error={m.error} /></div>
    </Dialog>
  )
}

// ── Inspection types ────────────────────────────────────────────────────────
function TypesTab() {
  const { data: types } = useInspectionTypes(true)
  const [editing, setEditing] = useState<InspectionType | 'new' | null>(null)
  return (
    <Card>
      <CardHeader title="Inspection types" subtitle="What gets tested, how often, and on which devices" action={<Button size="sm" onClick={() => setEditing('new')}><Plus className="h-4 w-4" /> Add</Button>} />
      <ul className="divide-y divide-slate-100">
        {types?.map((t) => (
          <li key={t.id}>
            <button onClick={() => setEditing(t)} className="w-full px-4 py-3 text-left hover:bg-slate-50">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{t.name}</span>
                {!t.active && <Badge>Inactive</Badge>}
              </div>
              <p className="text-sm text-slate-500">
                {t.frequency_months === 1 ? 'Monthly' : `Every ${t.frequency_months} months`}
                {t.duration_minutes ? ` · ${t.duration_minutes} min` : ''} · {t.applies_to.map((c) => CATEGORY_LABEL[c]).join(', ')}
                {t.location_kinds ? ` · in ${t.location_kinds.map((k) => LOCATION_KIND_LABEL[k].toLowerCase()).join(', ')}` : ''}
              </p>
            </button>
          </li>
        ))}
      </ul>
      {editing && <TypeDialog type={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </Card>
  )
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function TypeDialog({ type, onClose }: { type?: InspectionType; onClose: () => void }) {
  const invalidate = useInvalidateAll()
  const [f, setF] = useState({
    code: type?.code ?? '', name: type?.name ?? '', description: type?.description ?? '',
    applies_to: type?.applies_to ?? ([] as DeviceCategory[]), location_kinds: type?.location_kinds ?? null as LocationKind[] | null,
    frequency_months: type?.frequency_months ?? 1, anchor_month: type?.anchor_month ?? 1,
    duration_minutes: type?.duration_minutes ?? null as number | null, lead_days: type?.lead_days ?? 7, active: type?.active ?? true,
    sort_order: type?.sort_order ?? 100,
  })
  const toggleIn = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v])
  const m = useMutation({
    mutationFn: async () => {
      if (!f.name.trim()) throw new Error('Name is required')
      if (f.applies_to.length === 0) throw new Error('Choose at least one device type')
      const row = {
        ...f,
        code: f.code.trim() || f.name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 40),
        description: f.description || null,
        location_kinds: f.location_kinds && f.location_kinds.length ? f.location_kinds : null,
      }
      return type
        ? unwrap(await supabase.from('inspection_types').update(row).eq('id', type.id))
        : unwrap(await supabase.from('inspection_types').insert(row))
    },
    onSuccess: () => { invalidate(); onClose() },
  })
  return (
    <Dialog open wide onClose={onClose} title={type ? 'Edit inspection type' : 'Add inspection type'} footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button loading={m.isPending} onClick={() => m.mutate()}>Save</Button>
    </>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Checklist / how to do it" className="sm:col-span-2"><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium text-slate-700">Applies to</legend>
          {(Object.keys(CATEGORY_LABEL) as DeviceCategory[]).map((c) => (
            <label key={c} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={f.applies_to.includes(c)} onChange={() => setF({ ...f, applies_to: toggleIn(f.applies_to, c) })} /> {CATEGORY_LABEL[c]}
            </label>
          ))}
        </fieldset>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium text-slate-700">Only in these locations (none ticked = everywhere)</legend>
          {(Object.keys(LOCATION_KIND_LABEL) as LocationKind[]).map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={!!f.location_kinds?.includes(k)} onChange={() => setF({ ...f, location_kinds: toggleIn(f.location_kinds ?? [], k) })} /> {LOCATION_KIND_LABEL[k]}
            </label>
          ))}
        </fieldset>
        <Field label="How often">
          <Select value={f.frequency_months} onChange={(e) => setF({ ...f, frequency_months: Number(e.target.value) })}>
            <option value={1}>Every month</option><option value={2}>Every 2 months</option><option value={3}>Every 3 months</option>
            <option value={4}>Every 4 months</option><option value={6}>Every 6 months</option><option value={12}>Every year</option>
          </Select>
        </Field>
        {f.frequency_months > 1 && (
          <Field label="Periods start in" hint="e.g. January → Jan–Jun and Jul–Dec for 6-monthly">
            <Select value={f.anchor_month} onChange={(e) => setF({ ...f, anchor_month: Number(e.target.value) })}>
              {MONTHS.map((mo, i) => <option key={mo} value={i + 1}>{mo}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Test duration (minutes, optional)"><Input type="number" min={1} value={f.duration_minutes ?? ''} onChange={(e) => setF({ ...f, duration_minutes: e.target.value ? Number(e.target.value) : null })} /></Field>
        <Field label="Show as 'due soon' (days before period end)"><Input type="number" min={0} max={90} value={f.lead_days} onChange={(e) => setF({ ...f, lead_days: Number(e.target.value) })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active</label>
      </div>
      <div className="mt-3"><ErrorNote error={m.error} /></div>
    </Dialog>
  )
}

// ── Data export (second backup copy) ────────────────────────────────────────
const EXPORT_TABLES = [
  'building_settings', 'profiles', 'invites', 'locations', 'devices', 'inspection_types', 'inspection_rounds',
  'inspection_results', 'maintenance_events', 'extinguisher_tag_cycles', 'tasks', 'audit_log',
] as const

function DataTab() {
  const m = useMutation({
    mutationFn: async () => {
      const out: Record<string, unknown[]> = {}
      for (const t of EXPORT_TABLES) {
        // page through in chunks of 1000 (API row limit)
        const rows: unknown[] = []
        for (let from = 0; ; from += 1000) {
          const page = unwrap(await supabase.from(t).select('*').range(from, from + 999)) as unknown[]
          rows.push(...page)
          if (page.length < 1000) break
        }
        out[t] = rows
      }
      const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), tables: out }, null, 2)], { type: 'application/json' })
      downloadBlob(blob, `finspection-full-export_${todayISO()}.json`)
    },
  })
  return (
    <Card>
      <CardHeader title="Full data export" subtitle="Downloads every table as one JSON file. Keep a copy somewhere safe, e.g. once a year." />
      <div className="space-y-3 p-4 text-sm text-slate-600">
        <p>Automatic nightly backups also run from GitHub Actions to the private <code>finspection-backups</code> repo (see README). Last export from this browser: {fmtDate(localStorage.getItem('lastExport'))}.</p>
        <Button loading={m.isPending} onClick={() => m.mutate(undefined, { onSuccess: () => localStorage.setItem('lastExport', todayISO()) })}>
          <Download className="h-4 w-4" /> Download full export
        </Button>
        <ErrorNote error={m.error} />
      </div>
    </Card>
  )
}
