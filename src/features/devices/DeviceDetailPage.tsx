import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Battery, Camera, ChevronLeft, Pencil } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, PageHeader, Spinner } from '@/components/ui'
import { compressImage } from '@/lib/image'
import { useDevices, useInspectionTypes, useInvalidateAll, useMaintenance, useNames, useSettings } from '@/lib/queries'
import { smokeAlarmExpiry } from '@/lib/schedule'
import { supabase, unwrap } from '@/lib/supabase'
import { CATEGORY_LABEL, MAINTENANCE_LABEL, OUTCOME_LABEL, deviceGroup, type InspectionResult, type InspectionRound } from '@/lib/types'
import { fmtDate } from '@/lib/utils'
import { DeviceFormDialog } from './DeviceDialogs'

type ResultWithRound = InspectionResult & { round: InspectionRound }

export function DeviceDetailPage() {
  const { id } = useParams()
  const { isAdmin } = useAuth()
  const { data: devices, isLoading } = useDevices(true)
  const { data: settings } = useSettings()
  const { data: types } = useInspectionTypes(true)
  const { data: maint } = useMaintenance({ deviceId: id })
  const name = useNames()
  const invalidate = useInvalidateAll()
  const [editing, setEditing] = useState(false)

  const { data: results } = useQuery({
    queryKey: ['device_results', id],
    queryFn: async () =>
      unwrap(
        await supabase
          .from('inspection_results')
          .select('*, round:inspection_rounds!inner(*)')
          .eq('device_id', id!)
          .eq('round.voided', false),
      ) as ResultWithRound[],
    enabled: !!id,
  })

  const { data: photoUrl } = useQuery({
    queryKey: ['photo', devices?.find((d) => d.id === id)?.photo_path],
    queryFn: async () => {
      const path = devices!.find((d) => d.id === id)!.photo_path!
      const { data } = await supabase.storage.from('attachments').createSignedUrl(path, 3600)
      return data?.signedUrl ?? null
    },
    enabled: !!devices?.find((d) => d.id === id)?.photo_path,
  })

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const blob = await compressImage(file)
      const path = `devices/${id}/${Date.now()}.jpg`
      const { error } = await supabase.storage.from('attachments').upload(path, blob, { contentType: 'image/jpeg' })
      if (error) throw error
      unwrap(await supabase.from('devices').update({ photo_path: path }).eq('id', id!))
    },
    onSuccess: invalidate,
  })

  if (isLoading) return <Spinner />
  const d = devices?.find((x) => x.id === id)
  if (!d) return <EmptyState title="Device not found" />

  const timeline = [
    ...(results ?? []).map((r) => ({
      key: r.id, date: r.round.performed_on, created: r.round.created_at,
      title: types?.find((t) => t.id === r.round.inspection_type_id)?.name ?? 'Inspection',
      badge: <Badge tone={r.outcome === 'pass' ? 'green' : r.outcome === 'fail' ? 'red' : 'amber'}>{OUTCOME_LABEL[r.outcome]}</Badge>,
      who: r.round.performed_by, notes: [r.note, r.round.notes].filter(Boolean).join(' · '),
    })),
    ...(maint ?? []).map((m) => ({
      key: m.id, date: m.performed_on, created: m.created_at, title: MAINTENANCE_LABEL[m.kind],
      badge: <Badge tone="blue">Maintenance</Badge>, who: m.performed_by, notes: m.note ?? '',
    })),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.created.localeCompare(a.created))

  const lastBattery = maint?.find((m) => m.kind === 'battery_change')

  return (
    <>
      <Link to={`/devices?group=${deviceGroup(d, d.location)}`} className="mb-2 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ChevronLeft className="h-4 w-4" /> Devices</Link>
      <PageHeader
        title={d.label}
        subtitle={`${CATEGORY_LABEL[d.category]} · ${d.location.name}${d.position ? ` · ${d.position}` : ''}`}
        actions={<>
          {d.category !== 'fire_extinguisher' && (
            <Link to={`/maintenance?device=${d.id}&group=${deviceGroup(d, d.location)}`}><Button variant="outline"><Battery className="h-4 w-4" /> Battery change</Button></Link>
          )}
          {isAdmin && <Button variant="outline" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Edit</Button>}
        </>}
      />

      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <Card className="h-fit">
          <CardHeader title="Details" />
          <dl className="grid grid-cols-2 gap-x-3 gap-y-3 p-4 text-sm">
            <Info label="Status" value={d.status === 'active' ? 'Active' : 'Retired'} />
            <Info label="Floor" value={d.location.floor ?? '—'} />
            {d.category === 'smoke_alarm' && <>
              <Info label="Manufactured" value={fmtDate(d.manufacture_date)} />
              <Info label="Replace by" value={d.manufacture_date ? fmtDate(smokeAlarmExpiry(d.manufacture_date, settings?.smoke_alarm_life_years ?? 10)) : '—'} />
            </>}
            {d.category === 'fire_extinguisher' && <>
              <Info label="Type" value={d.extinguisher_type ?? '—'} />
              <Info label="Size" value={d.extinguisher_size ?? '—'} />
            </>}
            <Info label="Installed" value={fmtDate(d.install_date)} />
            {d.category !== 'fire_extinguisher' && <Info label="Last battery change" value={fmtDate(lastBattery?.performed_on)} />}
            {d.notes && <div className="col-span-2"><Info label="Notes" value={d.notes} /></div>}
          </dl>
          <div className="border-t border-slate-100 p-4">
            {photoUrl && <img src={photoUrl} alt={`Photo of ${d.label}`} className="mb-3 w-full rounded-lg object-cover" />}
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-red-700">
              <Camera className="h-4 w-4" /> {upload.isPending ? 'Uploading…' : d.photo_path ? 'Replace photo' : 'Add photo'}
              <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
            </label>
            <ErrorNote error={upload.error} />
          </div>
        </Card>

        <Card>
          <CardHeader title="History" subtitle="Inspections and maintenance, newest first" />
          {timeline.length === 0 ? <p className="p-4 text-sm text-slate-500">Nothing logged yet.</p> : (
            <ul className="divide-y divide-slate-100">
              {timeline.map((t) => (
                <li key={t.key} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{fmtDate(t.date)}</span>
                    <span className="text-sm">{t.title}</span>
                    {t.badge}
                  </div>
                  <p className="text-xs text-slate-500">{name(t.who)}{t.notes ? ` · ${t.notes}` : ''}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {editing && <DeviceFormDialog device={d} onClose={() => setEditing(false)} />}
    </>
  )
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="font-medium text-slate-800">{value}</dd>
    </div>
  )
}
