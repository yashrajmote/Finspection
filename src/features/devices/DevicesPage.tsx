import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ChevronRight, ListPlus, Plus, Search, Upload } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { Badge, Button, Card, EmptyState, Input, PageHeader, Select, Spinner, Tabs } from '@/components/ui'
import { useDevices, useLastBatteryChanges, useSettings } from '@/lib/queries'
import { smokeAlarmExpiry, smokeAlarmExpiryState, todayISO } from '@/lib/schedule'
import { DEVICE_GROUPS, deviceGroup, type DeviceCategory, type DeviceGroup } from '@/lib/types'
import { fmtDate, naturalCompare } from '@/lib/utils'
import { TagCycleCard } from '../dashboard/TagCycleCard'
import { BulkAddDialog, CsvImportDialog, DeviceFormDialog } from './DeviceDialogs'

const GROUP_CATEGORY: Record<DeviceGroup, DeviceCategory> = {
  smoke_common: 'smoke_alarm', smoke_units: 'smoke_alarm', fire_extinguisher: 'fire_extinguisher', emergency_light: 'emergency_light', exit_sign: 'exit_sign',
}

export function DevicesPage() {
  const { isAdmin } = useAuth()
  const [params, setParams] = useSearchParams()
  const group = (params.get('group') as DeviceGroup) || 'smoke_common'
  const [showRetired, setShowRetired] = useState(false)
  const { data: devices, isLoading } = useDevices(showRetired)
  const { data: settings } = useSettings()
  const { data: batteries } = useLastBatteryChanges()
  const [floor, setFloor] = useState('')
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<null | 'add' | 'bulk' | 'csv'>(null)
  const today = todayISO()

  const inGroup = useMemo(() => (devices ?? []).filter((d) => deviceGroup(d, d.location) === group), [devices, group])
  const floors = [...new Set(inGroup.map((d) => d.location.floor).filter(Boolean) as string[])].sort(naturalCompare)
  const list = inGroup
    .filter((d) => !floor || d.location.floor === floor)
    .filter((d) => !query || `${d.label} ${d.location.name} ${d.position ?? ''}`.toLowerCase().includes(query.toLowerCase()))

  const counts = Object.fromEntries(DEVICE_GROUPS.map((g) => [g.key, (devices ?? []).filter((d) => deviceGroup(d, d.location) === g.key).length]))

  return (
    <>
      <PageHeader
        title="Devices"
        subtitle="Every smoke alarm, extinguisher, emergency light and exit sign in the building"
        actions={isAdmin && <>
          <Button onClick={() => setDialog('add')}><Plus className="h-4 w-4" /> Add</Button>
          <Button variant="outline" onClick={() => setDialog('bulk')}><ListPlus className="h-4 w-4" /> Bulk add</Button>
          <Button variant="outline" onClick={() => setDialog('csv')}><Upload className="h-4 w-4" /> Import CSV</Button>
        </>}
      />

      <Tabs
        value={group}
        onChange={(g) => { setParams({ group: g }); setFloor('') }}
        items={DEVICE_GROUPS.map((g) => ({ key: g.key, label: <>{g.short} <span className="text-slate-400">{counts[g.key] ?? 0}</span></> }))}
      />

      {group === 'fire_extinguisher' && <div className="mb-4"><TagCycleCard /></div>}

      <div className="mb-3 flex flex-wrap gap-2">
        <div className="relative min-w-48 flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input className="pl-9" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {floors.length > 1 && (
          <Select className="w-40" value={floor} onChange={(e) => setFloor(e.target.value)}>
            <option value="">All floors</option>
            {floors.map((f) => <option key={f} value={f}>Floor {f}</option>)}
          </Select>
        )}
        <label className="flex items-center gap-2 px-2 text-sm text-slate-600">
          <input type="checkbox" checked={showRetired} onChange={(e) => setShowRetired(e.target.checked)} /> Show retired
        </label>
      </div>

      {isLoading ? <Spinner /> : list.length === 0 ? (
        <EmptyState title="No devices here yet">{isAdmin ? 'Use Add, Bulk add or Import CSV to set them up once.' : 'Ask an admin to add devices.'}</EmptyState>
      ) : (
        <Card>
          <ul className="divide-y divide-slate-100">
            {list.map((d) => {
              const exp = d.category === 'smoke_alarm'
                ? smokeAlarmExpiryState(d.manufacture_date, today, settings?.smoke_alarm_life_years ?? 10, settings?.smoke_alarm_alert_months ?? 6)
                : null
              return (
                <li key={d.id}>
                  <Link to={`/devices/${d.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{d.label}</span>
                        {d.status === 'retired' && <Badge>Retired</Badge>}
                        {exp === 'expired' && <Badge tone="red">Past 10 years</Badge>}
                        {exp === 'expiring' && <Badge tone="amber">Replace by {fmtDate(smokeAlarmExpiry(d.manufacture_date!, settings?.smoke_alarm_life_years ?? 10), 'MMM yyyy')}</Badge>}
                        {exp === 'unknown' && <Badge>No manufacture date</Badge>}
                      </div>
                      <p className="truncate text-sm text-slate-500">
                        {d.location.name}{d.position ? ` · ${d.position}` : ''}
                        {d.category === 'fire_extinguisher' && d.extinguisher_type ? ` · ${d.extinguisher_type} ${d.extinguisher_size ?? ''}` : ''}
                      </p>
                    </div>
                    {d.category !== 'fire_extinguisher' && (
                      <span className="hidden text-right text-xs text-slate-500 sm:block">
                        Battery<br /><span className="text-slate-700">{batteries?.get(d.id) ? fmtDate(batteries.get(d.id)) : 'no record'}</span>
                      </span>
                    )}
                    <ChevronRight className="h-5 w-5 text-slate-300" />
                  </Link>
                </li>
              )
            })}
          </ul>
        </Card>
      )}

      {dialog === 'add' && <DeviceFormDialog defaultCategory={GROUP_CATEGORY[group]} onClose={() => setDialog(null)} />}
      {dialog === 'bulk' && <BulkAddDialog defaultCategory={GROUP_CATEGORY[group]} onClose={() => setDialog(null)} />}
      {dialog === 'csv' && <CsvImportDialog onClose={() => setDialog(null)} />}
    </>
  )
}
