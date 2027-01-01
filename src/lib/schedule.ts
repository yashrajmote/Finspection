// Pure date/status logic shared by the dashboard, logging screens and reports.
// All dates are local calendar dates as 'yyyy-MM-dd' strings.
import { addMonths, addYears, differenceInCalendarDays, format, parseISO, subMonths } from 'date-fns'
import type { InspectionStatusRow, TagCycle } from './types'

export const toISODate = (d: Date) => format(d, 'yyyy-MM-dd')
export const todayISO = () => toISODate(new Date())

export interface Period {
  start: string
  end: string
}

/**
 * Period containing `asOf` for a schedule repeating every `freq` months, aligned to
 * `anchorMonth` (1–12). step = -1 gives the previous period, +1 the next.
 * Must match public.period_bounds() in SQL.
 */
export function periodBounds(asOf: string, freq: number, anchorMonth = 1, step = 0): Period {
  const d = parseISO(asOf)
  const monthsSince = d.getFullYear() * 12 + d.getMonth() - (anchorMonth - 1)
  const idx = Math.floor(monthsSince / freq) + step
  const abs = anchorMonth - 1 + idx * freq
  const start = new Date(Math.floor(abs / 12), abs % 12, 1)
  const end = new Date(start.getFullYear(), start.getMonth() + freq, 0)
  return { start: toISODate(start), end: toISODate(end) }
}

export function periodLabel(p: Period, freq: number): string {
  const s = parseISO(p.start)
  if (freq === 1) return format(s, 'MMMM yyyy')
  return `${format(s, 'MMM yyyy')} – ${format(parseISO(p.end), 'MMM yyyy')}`
}

export type DueState = 'done' | 'overdue' | 'due_soon' | 'due' | 'nothing_to_do'

export interface TypeStatus {
  state: DueState
  daysLeft: number
  remaining: number
  /** previous period was not fully completed */
  missedPrevious: boolean
  progress: number // 0..1
}

/**
 * Classifies one inspection type for the current period.
 * - done: every applicable device tested this period
 * - overdue: the previous period was missed and this one isn't finished yet
 * - due_soon: within lead_days of the period end
 * - due: otherwise open
 */
export function classifyStatus(row: InspectionStatusRow, today: string): TypeStatus {
  const daysLeft = differenceInCalendarDays(parseISO(row.period_end), parseISO(today))
  const remaining = Math.max(0, row.applicable_count - row.done_count)
  const progress = row.applicable_count === 0 ? 1 : row.done_count / row.applicable_count
  const missedPrevious = hadHistoryBefore(row) && row.prev_done_count < row.applicable_count

  let state: DueState
  if (row.applicable_count === 0) state = 'nothing_to_do'
  else if (remaining === 0) state = 'done'
  else if (missedPrevious) state = 'overdue'
  else if (daysLeft <= row.lead_days) state = 'due_soon'
  else state = 'due'

  return { state, daysLeft, remaining, missedPrevious, progress }
}

/**
 * Only call something "missed" once the app has been in use before this period,
 * so a brand-new install doesn't start with everything overdue.
 */
function hadHistoryBefore(row: InspectionStatusRow): boolean {
  return row.last_performed_on !== null && row.last_performed_on < row.period_start
}

// ── Extinguisher tags ────────────────────────────────────────────────────────
export type TagAlert = 'none' | 'upcoming' | 'called' | 'expired' | 'no_cycle'

export function tagCycleAlert(cycle: TagCycle | null, today: string, alertDays: number) {
  if (!cycle) return { alert: 'no_cycle' as TagAlert, daysLeft: null as number | null }
  const daysLeft = differenceInCalendarDays(parseISO(cycle.tag_expiry), parseISO(today))
  let alert: TagAlert = 'none'
  if (daysLeft < 0) alert = 'expired'
  else if (cycle.status === 'renewal_called') alert = 'called'
  else if (daysLeft <= alertDays) alert = 'upcoming'
  return { alert, daysLeft }
}

export function tagExpiryFor(start: string, validityMonths: number): string {
  return toISODate(addMonths(parseISO(start), validityMonths))
}

// ── Smoke alarm end-of-life ─────────────────────────────────────────────────
export function smokeAlarmExpiry(manufactureDate: string, lifeYears: number): string {
  return toISODate(addYears(parseISO(manufactureDate), lifeYears))
}

export function smokeAlarmExpiryState(
  manufactureDate: string | null,
  today: string,
  lifeYears: number,
  alertMonths: number,
): 'unknown' | 'ok' | 'expiring' | 'expired' {
  if (!manufactureDate) return 'unknown'
  const expiry = smokeAlarmExpiry(manufactureDate, lifeYears)
  if (expiry <= today) return 'expired'
  if (toISODate(subMonths(parseISO(expiry), alertMonths)) <= today) return 'expiring'
  return 'ok'
}

// ── Batteries ────────────────────────────────────────────────────────────────
export function batteryDue(lastChanged: string | null, today: string, alertMonths: number): boolean {
  if (!lastChanged) return false // unknown → not flagged; shown as "no record" instead
  return toISODate(addMonths(parseISO(lastChanged), alertMonths)) <= today
}

/** Months (1–12) of a year, for the year grid. */
export function monthsOfYear(year: number): Period[] {
  return Array.from({ length: 12 }, (_, m) => {
    const start = new Date(year, m, 1)
    return { start: toISODate(start), end: toISODate(new Date(year, m + 1, 0)) }
  })
}
