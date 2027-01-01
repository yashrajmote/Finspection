import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import Papa from 'papaparse'
import { Button, Dialog, ErrorNote, Field, Input, Select, Textarea } from '@/components/ui'
import { useInvalidateAll, useLocations } from '@/lib/queries'
import { expandRange } from '@/lib/ranges'
import { supabase, unwrap } from '@/lib/supabase'
import {
  CATEGORY_LABEL, LOCATION_KIND_LABEL, type Device, type DeviceCategory, type DeviceStatus, type LocationKind,
} from '@/lib/types'
import { downloadBlob } from '@/lib/utils'
import { createDevices, type NewDevice } from './deviceApi'

const CATEGORIES = Object.keys(CATEGORY_LABEL) as DeviceCategory[]
const KINDS = Object.keys(LOCATION_KIND_LABEL) as LocationKind[]

// ── Add / edit one device ───────────────────────────────────────────────────
export function DeviceFormDialog({ device, defaultCategory, onClose }: {
  device?: Device
  defaultCategory?: DeviceCategory
  onClose: () => void
}) {
  const invalidate = useInvalidateAll()
  const { data: locations } = useLocations()
  const [f, setF] = useState({
    category: device?.category ?? defaultCategory ?? 'smoke_alarm',
    location_id: device?.location_id ?? '',
    label: device?.label ?? '',
    position: device?.position ?? '',
    manufacture_date: device?.manufacture_date ?? '',
    install_date: device?.install_date ?? '',
    extinguisher_type: device?.extinguisher_type ?? '',
    extinguisher_size: device?.extinguisher_size ?? '',
    notes: device?.notes ?? '',
    status: device?.status ?? ('active' as DeviceStatus),
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }))

  const m = useMutation({
    mutationFn: async () => {
      if (!f.label.trim()) throw new Error('Label is required')
      if (!f.location_id) throw new Error('Choose a location')
      const row = {
        ...f,
        label: f.label.trim(),
        position: f.position || null,
        manufacture_date: f.manufacture_date || null,
        install_date: f.install_date || null,
        extinguisher_type: f.category === 'fire_extinguisher' ? f.extinguisher_type || null : null,
        extinguisher_size: f.category === 'fire_extinguisher' ? f.extinguisher_size || null : null,
        notes: f.notes || null,
      }
      return device
        ? unwrap(await supabase.from('devices').update(row).eq('id', device.id))
        : unwrap(await supabase.from('devices').insert(row))
    },
    onSuccess: () => { invalidate(); onClose() },
  })

  return (
    <Dialog open onClose={onClose} title={device ? `Edit ${device.label}` : 'Add device'} footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button loading={m.isPending} onClick={() => m.mutate()}>Save</Button>
    </>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Type">
          <Select value={f.category} onChange={set('category')}>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</Select>
        </Field>
        <Field label="Label" hint="As written on the device, e.g. SA-101">
          <Input value={f.label} onChange={set('label')} />
        </Field>
        <Field label="Location" hint="Add new locations in Settings or use Bulk add">
          <Select value={f.location_id} onChange={set('location_id')}>
            <option value="">Choose…</option>
            {locations?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
        </Field>
        <Field label="Position"><Input value={f.position} onChange={set('position')} placeholder="e.g. ceiling by elevator" /></Field>
        {f.category === 'smoke_alarm' && (
          <Field label="Manufacture date" hint="Printed on the back. Used for the 10-year replacement alert.">
            <Input type="date" value={f.manufacture_date} onChange={set('manufacture_date')} />
          </Field>
        )}
        <Field label="Install date"><Input type="date" value={f.install_date} onChange={set('install_date')} /></Field>
        {f.category === 'fire_extinguisher' && <>
          <Field label="Extinguisher type"><Input value={f.extinguisher_type} onChange={set('extinguisher_type')} placeholder="ABC dry chemical" /></Field>
          <Field label="Size"><Input value={f.extinguisher_size} onChange={set('extinguisher_size')} placeholder="5 lb" /></Field>
        </>}
        {device && (
          <Field label="Status" hint="Retired devices keep their history but drop off inspections">
            <Select value={f.status} onChange={set('status')}><option value="active">Active</option><option value="retired">Retired</option></Select>
          </Field>
        )}
        <Field label="Notes" className="sm:col-span-2"><Textarea value={f.notes} onChange={set('notes')} /></Field>
      </div>
      <div className="mt-3"><ErrorNote error={m.error} /></div>
    </Dialog>
  )
}

// ── Bulk add: e.g. a smoke alarm in each of units 101–120 ───────────────────
export function BulkAddDialog({ defaultCategory, onClose }: { defaultCategory?: DeviceCategory; onClose: () => void }) {
  const invalidate = useInvalidateAll()
  const [category, setCategory] = useState<DeviceCategory>(defaultCategory ?? 'smoke_alarm')
  const [kind, setKind] = useState<LocationKind>('unit')
  const [names, setNames] = useState('')
  const [locPrefix, setLocPrefix] = useState('Unit ')
  const [labelPrefix, setLabelPrefix] = useState('SA-')
  const [manufacture, setManufacture] = useState('')
  const [position, setPosition] = useState('')

  const items = expandRange(names)
  const preview: NewDevice[] = items.map((n) => ({
    category,
    location: {
      name: `${locPrefix}${n}`.trim(),
      kind,
      unit_number: kind === 'unit' ? n : null,
      floor: kind === 'unit' && /^\d{3,4}$/.test(n) ? n.slice(0, n.length - 2) : null,
    },
    label: `${labelPrefix}${n}`.trim(),
    position: position || null,
    manufacture_date: category === 'smoke_alarm' ? manufacture || null : null,
  }))

  const m = useMutation({
    mutationFn: () => createDevices(preview),
    onSuccess: () => { invalidate(); onClose() },
  })

  return (
    <Dialog open onClose={onClose} title="Bulk add devices" wide footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button loading={m.isPending} disabled={preview.length === 0} onClick={() => m.mutate()}>Add {preview.length} devices</Button>
    </>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Device type">
          <Select value={category} onChange={(e) => setCategory(e.target.value as DeviceCategory)}>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</Select>
        </Field>
        <Field label="Location type">
          <Select value={kind} onChange={(e) => setKind(e.target.value as LocationKind)}>{KINDS.map((k) => <option key={k} value={k}>{LOCATION_KIND_LABEL[k]}</option>)}</Select>
        </Field>
        <Field label="Units / locations" className="sm:col-span-2" hint="Ranges and lists: 101-120, 201-220 · or one name per line">
          <Textarea value={names} onChange={(e) => setNames(e.target.value)} placeholder="101-112, 201-212" />
        </Field>
        <Field label="Location name prefix" hint='"Unit " + 101 → "Unit 101". Existing locations are reused.'>
          <Input value={locPrefix} onChange={(e) => setLocPrefix(e.target.value)} />
        </Field>
        <Field label="Device label prefix" hint='"SA-" + 101 → "SA-101"'>
          <Input value={labelPrefix} onChange={(e) => setLabelPrefix(e.target.value)} />
        </Field>
        <Field label="Position (optional)"><Input value={position} onChange={(e) => setPosition(e.target.value)} placeholder="Ceiling outside bedroom" /></Field>
        {category === 'smoke_alarm' && (
          <Field label="Manufacture date (optional)" hint="If they were all from the same batch">
            <Input type="date" value={manufacture} onChange={(e) => setManufacture(e.target.value)} />
          </Field>
        )}
      </div>
      {preview.length > 0 && (
        <p className="mt-4 text-sm text-slate-600">
          Preview: <span className="font-medium">{preview.slice(0, 4).map((p) => `${p.label} in ${p.location.name}`).join(', ')}</span>
          {preview.length > 4 && ` …and ${preview.length - 4} more`}
        </p>
      )}
      <div className="mt-3"><ErrorNote error={m.error} /></div>
    </Dialog>
  )
}

// ── CSV import for first-time setup ─────────────────────────────────────────
const CSV_COLUMNS = ['label', 'category', 'location', 'location_kind', 'floor', 'unit_number', 'position', 'manufacture_date', 'install_date', 'extinguisher_type', 'extinguisher_size', 'notes'] as const

export function CsvImportDialog({ onClose }: { onClose: () => void }) {
  const invalidate = useInvalidateAll()
  const [rows, setRows] = useState<NewDevice[]>([])
  const [problems, setProblems] = useState<string[]>([])

  const onFile = (file: File) => {
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, '_'),
      complete: (res) => {
        const errs: string[] = []
        const parsed: NewDevice[] = []
        res.data.forEach((r, i) => {
          const line = i + 2
          const category = r.category?.trim().toLowerCase().replace(/\s+/g, '_') as DeviceCategory
          const kind = (r.location_kind?.trim().toLowerCase().replace(/\s+/g, '_') || 'other') as LocationKind
          if (!r.label?.trim()) return errs.push(`Line ${line}: missing label`)
          if (!CATEGORIES.includes(category)) return errs.push(`Line ${line}: category must be one of ${CATEGORIES.join(', ')}`)
          if (!r.location?.trim()) return errs.push(`Line ${line}: missing location`)
          if (!KINDS.includes(kind)) return errs.push(`Line ${line}: location_kind must be one of ${KINDS.join(', ')}`)
          for (const k of ['manufacture_date', 'install_date'] as const) {
            if (r[k] && !/^\d{4}-\d{2}-\d{2}$/.test(r[k].trim())) return errs.push(`Line ${line}: ${k} must be YYYY-MM-DD`)
          }
          parsed.push({
            category, label: r.label,
            location: { name: r.location, kind, floor: r.floor || null, unit_number: r.unit_number || null },
            position: r.position, manufacture_date: r.manufacture_date?.trim(), install_date: r.install_date?.trim(),
            extinguisher_type: r.extinguisher_type, extinguisher_size: r.extinguisher_size, notes: r.notes,
          })
        })
        setRows(parsed)
        setProblems(errs)
      },
    })
  }

  const template = () =>
    downloadBlob(new Blob([
      CSV_COLUMNS.join(',') + '\n' +
      'SA-101,smoke_alarm,Unit 101,unit,1,101,Ceiling hallway,2019-06-01,,,,\n' +
      'FE-1,fire_extinguisher,1st floor hallway,hallway,1,,By stairwell door,,,ABC dry chemical,5 lb,\n',
    ], { type: 'text/csv' }), 'finspection-devices-template.csv')

  const m = useMutation({ mutationFn: () => createDevices(rows), onSuccess: () => { invalidate(); onClose() } })

  return (
    <Dialog open onClose={onClose} title="Import devices from CSV" footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button loading={m.isPending} disabled={rows.length === 0 || problems.length > 0} onClick={() => m.mutate()}>Import {rows.length}</Button>
    </>}>
      <div className="space-y-4 text-sm">
        <p>Columns: <code className="text-xs">{CSV_COLUMNS.join(', ')}</code>. Dates as YYYY-MM-DD. Locations are created if they don't exist.</p>
        <Button variant="outline" size="sm" onClick={template}>Download template</Button>
        <Input type="file" accept=".csv,text/csv" className="pt-2" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
        {rows.length > 0 && <p className="text-green-700">{rows.length} devices ready to import.</p>}
        {problems.length > 0 && (
          <ul className="max-h-40 list-disc overflow-y-auto rounded-lg bg-red-50 py-2 pl-6 pr-3 text-red-800">
            {problems.map((p) => <li key={p}>{p}</li>)}
          </ul>
        )}
        <ErrorNote error={m.error} />
      </div>
    </Dialog>
  )
}
