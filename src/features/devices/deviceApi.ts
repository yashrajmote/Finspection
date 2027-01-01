import { supabase, unwrap } from '@/lib/supabase'
import type { DeviceCategory, Location, LocationKind } from '@/lib/types'
export { expandRange } from '@/lib/ranges'

export interface NewLocation {
  name: string
  kind: LocationKind
  floor?: string | null
  unit_number?: string | null
}

export interface NewDevice {
  category: DeviceCategory
  location: NewLocation
  label: string
  position?: string | null
  manufacture_date?: string | null
  install_date?: string | null
  extinguisher_type?: string | null
  extinguisher_size?: string | null
  notes?: string | null
}

/** Creates any missing locations (matched by name) and returns name → id. */
export async function ensureLocations(locs: NewLocation[]): Promise<Map<string, string>> {
  const existing = unwrap(await supabase.from('locations').select('*')) as Location[]
  const byName = new Map(existing.map((l) => [l.name.toLowerCase(), l.id]))
  const missing = dedupe(locs.filter((l) => !byName.has(l.name.trim().toLowerCase())), (l) => l.name.trim().toLowerCase())
  if (missing.length) {
    const maxOrder = existing.reduce((m, l) => Math.max(m, l.sort_order), 0)
    const created = unwrap(
      await supabase
        .from('locations')
        .insert(missing.map((l, i) => ({
          name: l.name.trim(), kind: l.kind, floor: l.floor || null, unit_number: l.unit_number || null, sort_order: maxOrder + i + 1,
        })))
        .select('*'),
    ) as Location[]
    for (const l of created) byName.set(l.name.toLowerCase(), l.id)
  }
  return byName
}

export async function createDevices(devices: NewDevice[]): Promise<number> {
  if (devices.length === 0) return 0
  const locIds = await ensureLocations(devices.map((d) => d.location))
  const rows = devices.map((d) => ({
    category: d.category,
    location_id: locIds.get(d.location.name.trim().toLowerCase())!,
    label: d.label.trim(),
    position: d.position || null,
    manufacture_date: d.manufacture_date || null,
    install_date: d.install_date || null,
    extinguisher_type: d.extinguisher_type || null,
    extinguisher_size: d.extinguisher_size || null,
    notes: d.notes || null,
  }))
  unwrap(await supabase.from('devices').insert(rows))
  return rows.length
}

function dedupe<T>(arr: T[], key: (t: T) => string): T[] {
  const seen = new Set<string>()
  return arr.filter((x) => (seen.has(key(x)) ? false : (seen.add(key(x)), true)))
}
