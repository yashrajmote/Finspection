import { fetchMaintenance, fetchRounds, type RoundWithResults } from '@/lib/queries'
import { supabase, unwrap } from '@/lib/supabase'
import {
  deviceGroup, typeAppliesTo,
  type BuildingSettings, type DeviceGroup, type DeviceWithLocation, type InspectionType, type MaintenanceEvent, type Profile, type TagCycle, type Task,
} from '@/lib/types'
import { naturalCompare } from '@/lib/utils'

export interface ReportData {
  from: string
  to: string
  generatedAt: string
  generatedBy: string
  settings: BuildingSettings
  types: InspectionType[]
  devices: DeviceWithLocation[]
  rounds: RoundWithResults[]
  maintenance: MaintenanceEvent[]
  tasks: Task[]
  tagCycles: TagCycle[]
  profiles: Profile[]
  sections: DeviceGroup[]
}

export async function loadReportData(from: string, to: string, sections: DeviceGroup[], generatedBy: string): Promise<ReportData> {
  const [settings, types, devices, rounds, maintenance, tasks, tagCycles, profiles] = await Promise.all([
    supabase.from('building_settings').select('*').eq('id', 1).single().then(unwrap),
    supabase.from('inspection_types').select('*').order('sort_order').then(unwrap),
    supabase.from('devices').select('*, location:locations(*)').then(unwrap),
    fetchRounds({ from, to }),
    fetchMaintenance({ from, to }),
    supabase.from('tasks').select('*').lte('created_at', `${to}T23:59:59`).or(`status.eq.open,closed_at.gte.${from}`).order('created_at').then(unwrap),
    supabase.from('extinguisher_tag_cycles').select('*').lte('tag_start', to).order('tag_start').then(unwrap),
    supabase.from('profiles').select('*').then(unwrap),
  ])
  const devs = (devices as DeviceWithLocation[]).sort(
    (a, b) => a.location.sort_order - b.location.sort_order || naturalCompare(a.location.name, b.location.name) || naturalCompare(a.label, b.label),
  )
  return {
    from, to, generatedAt: new Date().toISOString(), generatedBy,
    settings: settings as BuildingSettings,
    types: types as InspectionType[],
    devices: devs,
    rounds: [...rounds].sort((a, b) => a.performed_on.localeCompare(b.performed_on)),
    maintenance: [...maintenance].sort((a, b) => a.performed_on.localeCompare(b.performed_on)),
    tasks: tasks as Task[],
    tagCycles: tagCycles as TagCycle[],
    profiles: profiles as Profile[],
    sections,
  }
}

/** Devices in a section that either still exist or have records in the range. */
export function sectionDevices(data: ReportData, group: DeviceGroup) {
  const withRecords = new Set([
    ...data.rounds.flatMap((r) => r.results.map((x) => x.device_id)),
    ...data.maintenance.map((m) => m.device_id),
  ])
  return data.devices.filter((d) => deviceGroup(d, d.location) === group && (d.status === 'active' || withRecords.has(d.id)))
}

export function sectionTypes(data: ReportData, group: DeviceGroup) {
  const devs = sectionDevices(data, group)
  return data.types.filter((t) => devs.some((d) => typeAppliesTo(t, { ...d, status: 'active' }, d.location)))
}

export function personName(data: ReportData, id: string | null | undefined) {
  const p = data.profiles.find((x) => x.id === id)
  return p?.full_name || p?.email || '—'
}

// ── CSV export ───────────────────────────────────────────────────────────────
export function toCsv(data: ReportData): string {
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [['record', 'date', 'inspection_or_action', 'device', 'category', 'location', 'outcome', 'device_note', 'round_note', 'performed_by', 'source', 'logged_at'].join(',')]
  const dev = (id: string) => data.devices.find((d) => d.id === id)
  for (const r of data.rounds) {
    const t = data.types.find((x) => x.id === r.inspection_type_id)
    for (const x of r.results) {
      const d = dev(x.device_id)
      lines.push([
        'inspection', r.performed_on, t?.name, d?.label, d?.category, d?.location.name, x.outcome, x.note, r.notes,
        personName(data, r.performed_by), r.source, r.created_at,
      ].map(esc).join(','))
    }
  }
  for (const m of data.maintenance) {
    const d = dev(m.device_id)
    lines.push([
      'maintenance', m.performed_on, m.kind, d?.label, d?.category, d?.location.name, '', m.note, '',
      personName(data, m.performed_by), m.source, m.created_at,
    ].map(esc).join(','))
  }
  return lines.join('\n')
}
