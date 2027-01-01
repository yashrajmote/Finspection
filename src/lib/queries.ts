import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase, unwrap } from './supabase'
import { useAuth } from '@/auth/AuthProvider'
import type {
  BuildingSettings,
  DeviceWithLocation,
  InspectionResult,
  InspectionRound,
  InspectionStatusRow,
  InspectionType,
  Location,
  MaintenanceEvent,
  Profile,
  TagCycle,
  Task,
} from './types'
import { naturalCompare } from './utils'

export interface RoundWithResults extends InspectionRound {
  results: InspectionResult[]
}

export function useSettings() {
  const { profile } = useAuth()
  return useQuery({
    queryKey: ['settings'],
    enabled: !!profile,
    queryFn: async () =>
      unwrap(await supabase.from('building_settings').select('*').eq('id', 1).single()) as BuildingSettings,
  })
}

export function useProfiles() {
  const { profile } = useAuth()
  return useQuery({
    queryKey: ['profiles'],
    enabled: !!profile,
    queryFn: async () => unwrap(await supabase.from('profiles').select('*').order('full_name')) as Profile[],
  })
}

/** id → display name */
export function useNames() {
  const { data } = useProfiles()
  return (id: string | null | undefined) => {
    const p = data?.find((x) => x.id === id)
    return p?.full_name || p?.email || '—'
  }
}

export function useLocations() {
  const { profile } = useAuth()
  return useQuery({
    queryKey: ['locations'],
    enabled: !!profile,
    queryFn: async () => {
      const rows = unwrap(await supabase.from('locations').select('*')) as Location[]
      return rows.sort((a, b) => a.sort_order - b.sort_order || naturalCompare(a.name, b.name))
    },
  })
}

export function useDevices(includeRetired = false) {
  const { profile } = useAuth()
  return useQuery({
    queryKey: ['devices', includeRetired],
    enabled: !!profile,
    queryFn: async () => {
      let q = supabase.from('devices').select('*, location:locations(*)')
      if (!includeRetired) q = q.eq('status', 'active')
      const rows = unwrap(await q) as DeviceWithLocation[]
      return rows.sort(
        (a, b) =>
          a.location.sort_order - b.location.sort_order ||
          naturalCompare(a.location.name, b.location.name) ||
          naturalCompare(a.label, b.label),
      )
    },
  })
}

export function useInspectionTypes(includeInactive = false) {
  const { profile } = useAuth()
  return useQuery({
    queryKey: ['inspection_types', includeInactive],
    enabled: !!profile,
    queryFn: async () => {
      let q = supabase.from('inspection_types').select('*').order('sort_order')
      if (!includeInactive) q = q.eq('active', true)
      return unwrap(await q) as InspectionType[]
    },
  })
}

export function useInspectionStatus(asOf: string) {
  const { profile } = useAuth()
  return useQuery({
    queryKey: ['status', asOf],
    enabled: !!profile,
    queryFn: async () =>
      unwrap(await supabase.rpc('inspection_status', { as_of: asOf })) as InspectionStatusRow[],
  })
}

export function useOpenTagCycle() {
  const { profile } = useAuth()
  return useQuery({
    queryKey: ['tag_cycle', 'open'],
    enabled: !!profile,
    queryFn: async () =>
      unwrap(
        await supabase.from('extinguisher_tag_cycles').select('*').neq('status', 'completed').maybeSingle(),
      ) as TagCycle | null,
  })
}

export function useTagCycles() {
  const { profile } = useAuth()
  return useQuery({
    queryKey: ['tag_cycle', 'all'],
    enabled: !!profile,
    queryFn: async () =>
      unwrap(await supabase.from('extinguisher_tag_cycles').select('*').order('tag_start', { ascending: false })) as TagCycle[],
  })
}

export function useTasks(status: 'open' | 'all' = 'open') {
  const { profile } = useAuth()
  return useQuery({
    queryKey: ['tasks', status],
    enabled: !!profile,
    queryFn: async () => {
      let q = supabase.from('tasks').select('*').order('due_date', { ascending: true, nullsFirst: false })
      if (status === 'open') q = q.eq('status', 'open')
      return unwrap(await q) as Task[]
    },
  })
}

/** Rounds (with their results) between two dates, optionally for one inspection type. */
export function useRounds(opts: { from: string; to: string; typeId?: string; includeVoided?: boolean }) {
  const { profile } = useAuth()
  return useQuery({
    queryKey: ['rounds', opts],
    enabled: !!profile,
    queryFn: async () => fetchRounds(opts),
  })
}

export async function fetchRounds(opts: { from: string; to: string; typeId?: string; includeVoided?: boolean }) {
  let q = supabase
    .from('inspection_rounds')
    .select('*, results:inspection_results(*)')
    .gte('performed_on', opts.from)
    .lte('performed_on', opts.to)
    .order('performed_on', { ascending: false })
    .order('created_at', { ascending: false })
  if (opts.typeId) q = q.eq('inspection_type_id', opts.typeId)
  if (!opts.includeVoided) q = q.eq('voided', false)
  return unwrap(await q) as RoundWithResults[]
}

export function useMaintenance(opts: { from?: string; to?: string; deviceId?: string }) {
  const { profile } = useAuth()
  return useQuery({
    queryKey: ['maintenance', opts],
    enabled: !!profile,
    queryFn: async () => fetchMaintenance(opts),
  })
}

export async function fetchMaintenance(opts: { from?: string; to?: string; deviceId?: string }) {
  let q = supabase
    .from('maintenance_events')
    .select('*')
    .eq('voided', false)
    .order('performed_on', { ascending: false })
  if (opts.from) q = q.gte('performed_on', opts.from)
  if (opts.to) q = q.lte('performed_on', opts.to)
  if (opts.deviceId) q = q.eq('device_id', opts.deviceId)
  return unwrap(await q) as MaintenanceEvent[]
}

/** Latest battery change per device (for alerts and device lists). */
export function useLastBatteryChanges() {
  const { profile } = useAuth()
  return useQuery({
    queryKey: ['maintenance', 'last_battery'],
    enabled: !!profile,
    queryFn: async () => {
      const rows = unwrap(
        await supabase
          .from('maintenance_events')
          .select('device_id, performed_on')
          .eq('kind', 'battery_change')
          .eq('voided', false)
          .order('performed_on', { ascending: false }),
      ) as Pick<MaintenanceEvent, 'device_id' | 'performed_on'>[]
      const map = new Map<string, string>()
      for (const r of rows) if (!map.has(r.device_id)) map.set(r.device_id, r.performed_on)
      return map
    },
  })
}

export function useInvalidateAll() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries()
}
