import { describe, expect, it } from 'vitest'
import {
  batteryDue,
  classifyStatus,
  periodBounds,
  smokeAlarmExpiryState,
  tagCycleAlert,
  tagExpiryFor,
} from './schedule'
import type { InspectionStatusRow, TagCycle } from './types'

describe('periodBounds', () => {
  it('monthly periods are calendar months', () => {
    expect(periodBounds('2026-12-12', 1)).toEqual({ start: '2026-12-01', end: '2026-12-31' })
    expect(periodBounds('2026-02-15', 1)).toEqual({ start: '2026-02-01', end: '2026-02-28' })
    expect(periodBounds('2028-02-15', 1)).toEqual({ start: '2028-02-01', end: '2028-02-29' })
  })

  it('previous and next monthly periods cross year boundaries', () => {
    expect(periodBounds('2026-01-05', 1, 1, -1)).toEqual({ start: '2025-12-01', end: '2025-12-31' })
    expect(periodBounds('2026-12-05', 1, 1, 1)).toEqual({ start: '2027-01-01', end: '2027-01-31' })
  })

  it('6-month periods anchored to January are Jan–Jun and Jul–Dec', () => {
    expect(periodBounds('2026-03-10', 6)).toEqual({ start: '2026-01-01', end: '2026-06-30' })
    expect(periodBounds('2026-12-12', 6)).toEqual({ start: '2026-07-01', end: '2026-12-31' })
    expect(periodBounds('2026-12-12', 6, 1, -1)).toEqual({ start: '2026-01-01', end: '2026-06-30' })
  })

  it('6-month periods with a March anchor wrap the year', () => {
    expect(periodBounds('2026-12-12', 6, 3)).toEqual({ start: '2026-09-01', end: '2027-02-28' })
    expect(periodBounds('2026-01-20', 6, 3)).toEqual({ start: '2025-09-01', end: '2026-02-28' })
    expect(periodBounds('2026-03-01', 6, 3)).toEqual({ start: '2026-03-01', end: '2026-08-31' })
  })
})

const row = (over: Partial<InspectionStatusRow>): InspectionStatusRow => ({
  inspection_type_id: 't',
  code: 'X',
  name: 'X',
  frequency_months: 1,
  lead_days: 7,
  period_start: '2026-12-01',
  period_end: '2026-12-31',
  applicable_count: 10,
  done_count: 0,
  prev_period_start: '2026-11-01',
  prev_period_end: '2026-11-30',
  prev_done_count: 10,
  last_performed_on: '2026-11-15',
  ...over,
})

describe('classifyStatus', () => {
  it('done when every device is tested', () => {
    expect(classifyStatus(row({ done_count: 10 }), '2026-12-12').state).toBe('done')
  })
  it('due with days left mid-month', () => {
    const s = classifyStatus(row({ done_count: 3 }), '2026-12-12')
    expect(s.state).toBe('due')
    expect(s.daysLeft).toBe(19)
    expect(s.remaining).toBe(7)
  })
  it('due soon inside the lead time', () => {
    expect(classifyStatus(row({}), '2026-12-26').state).toBe('due_soon')
  })
  it('overdue when last period was missed', () => {
    expect(classifyStatus(row({ prev_done_count: 4 }), '2026-12-02').state).toBe('overdue')
  })
  it('a brand-new install is not overdue', () => {
    expect(classifyStatus(row({ prev_done_count: 0, last_performed_on: null }), '2026-12-02').state).toBe('due')
  })
  it('partial in-suite progress', () => {
    const s = classifyStatus(row({ frequency_months: 6, applicable_count: 60, done_count: 34, lead_days: 30, period_start: '2026-07-01' }), '2026-10-01')
    expect(s.progress).toBeCloseTo(34 / 60)
    expect(s.state).toBe('due')
  })
  it('nothing to do with no devices', () => {
    expect(classifyStatus(row({ applicable_count: 0 }), '2026-12-12').state).toBe('nothing_to_do')
  })
})

const cycle = (over: Partial<TagCycle>): TagCycle => ({
  id: 'c', tag_start: '2026-01-10', tag_expiry: '2027-02-10', vendor: null, status: 'active',
  called_on: null, notes: null, completed_on: null, ...over,
})

describe('extinguisher tags', () => {
  it('13-month expiry', () => {
    expect(tagExpiryFor('2026-01-10', 13)).toBe('2027-02-10')
  })
  it('no alert far from expiry', () => {
    expect(tagCycleAlert(cycle({}), '2026-12-12', 30).alert).toBe('none')
  })
  it('upcoming inside the alert window', () => {
    expect(tagCycleAlert(cycle({}), '2027-01-20', 30)).toEqual({ alert: 'upcoming', daysLeft: 21 })
  })
  it('called once the company has been contacted', () => {
    expect(tagCycleAlert(cycle({ status: 'renewal_called' }), '2027-01-20', 30).alert).toBe('called')
  })
  it('expired after the expiry date', () => {
    expect(tagCycleAlert(cycle({ status: 'renewal_called' }), '2027-02-11', 30).alert).toBe('expired')
  })
  it('no cycle yet', () => {
    expect(tagCycleAlert(null, '2026-12-12', 30).alert).toBe('no_cycle')
  })
})

describe('smoke alarm 10-year expiry', () => {
  it('ok, expiring, expired, unknown', () => {
    expect(smokeAlarmExpiryState('2019-06-01', '2026-12-12', 10, 6)).toBe('ok')
    expect(smokeAlarmExpiryState('2017-03-01', '2026-12-12', 10, 6)).toBe('expiring')
    expect(smokeAlarmExpiryState('2016-12-01', '2026-12-12', 10, 6)).toBe('expired')
    expect(smokeAlarmExpiryState(null, '2026-12-12', 10, 6)).toBe('unknown')
  })
})

describe('batteryDue', () => {
  it('flags batteries older than the alert age', () => {
    expect(batteryDue('2025-12-01', '2026-12-12', 12)).toBe(true)
    expect(batteryDue('2026-06-01', '2026-12-12', 12)).toBe(false)
    expect(batteryDue(null, '2026-12-12', 12)).toBe(false)
  })
})
