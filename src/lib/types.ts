// Row types mirroring supabase/migrations. Keep in sync when the schema changes.

export type UserRole = 'admin' | 'inspector'
export type LocationKind = 'unit' | 'hallway' | 'common_area' | 'stairwell' | 'service_room' | 'other'
export type DeviceCategory = 'smoke_alarm' | 'fire_extinguisher' | 'emergency_light' | 'exit_sign'
export type DeviceStatus = 'active' | 'retired'
export type InspectionOutcome = 'pass' | 'fail' | 'not_accessible'
export type EntrySource = 'manual' | 'assistant'
export type MaintenanceKind = 'battery_change' | 'replacement' | 'repair' | 'service'
export type TagCycleStatus = 'active' | 'renewal_called' | 'completed'
export type TaskKind = 'deficiency' | 'tag_renewal' | 'smoke_alarm_expiry' | 'custom'
export type TaskStatus = 'open' | 'done'

export interface BuildingSettings {
  id: 1
  name: string
  address: string | null
  tag_validity_months: number
  tag_alert_days: number
  smoke_alarm_life_years: number
  smoke_alarm_alert_months: number
  battery_alert_months: number
}

export interface Profile {
  id: string
  email: string
  full_name: string | null
  role: UserRole
  active: boolean
  created_at: string
}

export interface Invite {
  email: string
  role: UserRole
  created_at: string
  accepted_at: string | null
}

export interface Location {
  id: string
  name: string
  kind: LocationKind
  floor: string | null
  unit_number: string | null
  sort_order: number
  notes: string | null
}

export interface Device {
  id: string
  category: DeviceCategory
  location_id: string
  label: string
  position: string | null
  manufacture_date: string | null
  install_date: string | null
  extinguisher_type: string | null
  extinguisher_size: string | null
  status: DeviceStatus
  notes: string | null
  photo_path: string | null
}

export interface DeviceWithLocation extends Device {
  location: Location
}

export interface InspectionType {
  id: string
  code: string
  name: string
  description: string | null
  applies_to: DeviceCategory[]
  location_kinds: LocationKind[] | null
  frequency_months: number
  anchor_month: number
  duration_minutes: number | null
  lead_days: number
  active: boolean
  sort_order: number
}

export interface InspectionRound {
  id: string
  inspection_type_id: string
  performed_on: string
  performed_by: string
  notes: string | null
  source: EntrySource
  voided: boolean
  void_reason: string | null
  amended_at: string | null
  amendment_reason: string | null
  created_at: string
}

export interface InspectionResult {
  id: string
  round_id: string
  device_id: string
  outcome: InspectionOutcome
  note: string | null
}

export interface MaintenanceEvent {
  id: string
  device_id: string
  kind: MaintenanceKind
  performed_on: string
  performed_by: string
  note: string | null
  attachment_path: string | null
  source: EntrySource
  voided: boolean
  void_reason: string | null
  created_at: string
}

export interface TagCycle {
  id: string
  tag_start: string
  tag_expiry: string
  vendor: string | null
  status: TagCycleStatus
  called_on: string | null
  notes: string | null
  completed_on: string | null
}

export interface Task {
  id: string
  kind: TaskKind
  title: string
  device_id: string | null
  due_date: string | null
  status: TaskStatus
  notes: string | null
  created_at: string
  closed_at: string | null
  resolution: string | null
}

/** Row returned by the inspection_status() SQL function. */
export interface InspectionStatusRow {
  inspection_type_id: string
  code: string
  name: string
  frequency_months: number
  lead_days: number
  period_start: string
  period_end: string
  applicable_count: number
  done_count: number
  prev_period_start: string
  prev_period_end: string
  prev_done_count: number
  last_performed_on: string | null
}

export const CATEGORY_LABEL: Record<DeviceCategory, string> = {
  smoke_alarm: 'Smoke alarm',
  fire_extinguisher: 'Fire extinguisher',
  emergency_light: 'Emergency light',
  exit_sign: 'Exit sign',
}

export const LOCATION_KIND_LABEL: Record<LocationKind, string> = {
  unit: 'Unit',
  hallway: 'Hallway',
  common_area: 'Common area',
  stairwell: 'Stairwell',
  service_room: 'Service room',
  other: 'Other',
}

export const OUTCOME_LABEL: Record<InspectionOutcome, string> = {
  pass: 'Pass',
  fail: 'Fail',
  not_accessible: 'Not accessible',
}

export const MAINTENANCE_LABEL: Record<MaintenanceKind, string> = {
  battery_change: 'Battery changed',
  replacement: 'Replaced',
  repair: 'Repaired',
  service: 'Contractor service',
}

/** Device groupings used for tabs and report sections. */
export type DeviceGroup = 'smoke_common' | 'smoke_units' | 'fire_extinguisher' | 'emergency_light' | 'exit_sign'

export const DEVICE_GROUPS: { key: DeviceGroup; label: string; short: string }[] = [
  { key: 'smoke_common', label: 'Smoke alarms – hallways & common areas', short: 'Smoke (common)' },
  { key: 'smoke_units', label: 'Smoke alarms – units', short: 'Smoke (units)' },
  { key: 'fire_extinguisher', label: 'Fire extinguishers', short: 'Extinguishers' },
  { key: 'emergency_light', label: 'Emergency lights', short: 'Emergency lights' },
  { key: 'exit_sign', label: 'Exit signs', short: 'Exit signs' },
]

export function deviceGroup(d: { category: DeviceCategory }, loc: { kind: LocationKind }): DeviceGroup {
  if (d.category === 'smoke_alarm') return loc.kind === 'unit' ? 'smoke_units' : 'smoke_common'
  return d.category
}

export function typeAppliesTo(t: InspectionType, d: Device, loc: Location): boolean {
  return (
    d.status === 'active' &&
    t.applies_to.includes(d.category) &&
    (t.location_kinds == null || t.location_kinds.includes(loc.kind))
  )
}
