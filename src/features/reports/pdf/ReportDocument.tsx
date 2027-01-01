import { Document, Page, StyleSheet, Text, View } from '@react-pdf/renderer'
import { eachMonthOfInterval, format, parseISO } from 'date-fns'
import { smokeAlarmExpiry } from '@/lib/schedule'
import { DEVICE_GROUPS, MAINTENANCE_LABEL, OUTCOME_LABEL, typeAppliesTo, type DeviceGroup, type InspectionOutcome } from '@/lib/types'
import { personName, sectionDevices, sectionTypes, type ReportData } from '../reportData'

const s = StyleSheet.create({
  page: { padding: 32, paddingBottom: 48, fontSize: 9, fontFamily: 'Helvetica', color: '#0f172a' },
  h1: { fontSize: 22, fontFamily: 'Helvetica-Bold', marginBottom: 4 },
  h2: { fontSize: 14, fontFamily: 'Helvetica-Bold', marginTop: 4, marginBottom: 8, color: '#b91c1c' },
  h3: { fontSize: 11, fontFamily: 'Helvetica-Bold', marginTop: 10, marginBottom: 4 },
  muted: { color: '#64748b' },
  table: { borderWidth: 0.5, borderColor: '#cbd5e1', marginBottom: 6 },
  tr: { flexDirection: 'row', borderBottomWidth: 0.5, borderColor: '#e2e8f0' },
  th: { backgroundColor: '#f1f5f9', fontFamily: 'Helvetica-Bold' },
  td: { padding: 3, flexGrow: 1, flexBasis: 0 },
  cell: { width: 26, padding: 2, textAlign: 'center' },
  footer: { position: 'absolute', bottom: 20, left: 32, right: 32, flexDirection: 'row', justifyContent: 'space-between', fontSize: 8, color: '#94a3b8' },
  sign: { flexDirection: 'row', gap: 24, marginTop: 40 },
  signLine: { flex: 1, borderTopWidth: 0.5, borderColor: '#0f172a', paddingTop: 4 },
})

const d = (iso: string | null | undefined, p = 'd MMM yyyy') => (iso ? format(parseISO(iso), p) : '—')
// Built-in PDF fonts lack a check-mark glyph, so use text.
const mark: Record<InspectionOutcome, string> = { pass: 'OK', fail: 'FAIL', not_accessible: 'N/A' }

function Table({ head, rows, widths }: { head: string[]; rows: (string | number | null | undefined)[][]; widths?: number[] }) {
  const style = (i: number) => (widths?.[i] ? { ...s.td, flexGrow: widths[i] } : s.td)
  return (
    <View style={s.table}>
      <View style={[s.tr, s.th]} fixed>{head.map((h, i) => <Text key={i} style={style(i)}>{h}</Text>)}</View>
      {rows.length === 0 ? <View style={s.tr}><Text style={[s.td, s.muted]}>No records in this period</Text></View> :
        rows.map((r, ri) => (
          <View key={ri} style={s.tr} wrap={false}>{r.map((c, i) => <Text key={i} style={style(i)}>{c ?? ''}</Text>)}</View>
        ))}
    </View>
  )
}

function Footer({ data }: { data: ReportData }) {
  return (
    <View style={s.footer} fixed>
      <Text>{data.settings.name} · Fire inspection report {d(data.from)} – {d(data.to)}</Text>
      <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
    </View>
  )
}

export function ReportDocument({ data }: { data: ReportData }) {
  const groups = DEVICE_GROUPS.filter((g) => data.sections.includes(g.key))
  return (
    <Document title={`Fire inspection report ${data.from} to ${data.to}`} author={data.generatedBy} creator="Finspection">
      {/* Cover + summary */}
      <Page size="A4" style={s.page}>
        <Text style={s.h1}>Fire Inspection Report</Text>
        <Text style={{ fontSize: 13, marginBottom: 2 }}>{data.settings.name}</Text>
        {data.settings.address && <Text style={s.muted}>{data.settings.address}</Text>}
        <Text style={{ marginTop: 12 }}>Period: {d(data.from)} – {d(data.to)}</Text>
        <Text style={s.muted}>Generated {format(new Date(data.generatedAt), 'd MMM yyyy HH:mm')} by {data.generatedBy}</Text>

        <Text style={[s.h2, { marginTop: 24 }]}>Summary</Text>
        <Table
          head={['Inspection', 'Frequency', 'Rounds', 'Device checks', 'Pass', 'Fail', 'Not accessible', 'Last done']}
          widths={[3, 1.2, 1, 1.2, 1, 1, 1.3, 1.5]}
          rows={data.types.map((t) => {
            const rs = data.rounds.filter((r) => r.inspection_type_id === t.id)
            const res = rs.flatMap((r) => r.results)
            return [
              t.name, t.frequency_months === 1 ? 'Monthly' : `${t.frequency_months}-monthly`, rs.length, res.length,
              res.filter((x) => x.outcome === 'pass').length, res.filter((x) => x.outcome === 'fail').length,
              res.filter((x) => x.outcome === 'not_accessible').length, d(rs.at(-1)?.performed_on),
            ]
          })}
        />
        <Text style={s.h3}>Sections in this report</Text>
        {groups.map((g) => <Text key={g.key}>• {g.label} ({sectionDevices(data, g.key).length} devices)</Text>)}
        <Text>• Deficiencies and corrective actions</Text>
        <Footer data={data} />
      </Page>

      {groups.map((g) => <Section key={g.key} data={data} group={g.key} label={g.label} />)}

      {/* Deficiencies + sign-off */}
      <Page size="A4" style={s.page}>
        <Text style={s.h2}>Deficiencies and corrective actions</Text>
        <Table
          head={['Opened', 'Issue', 'Notes', 'Status', 'Closed', 'Resolution']}
          widths={[1.2, 3, 2.5, 1, 1.2, 3]}
          rows={data.tasks.map((t) => [
            d(t.created_at.slice(0, 10)), t.title, t.notes, t.status === 'open' ? 'OPEN' : 'Fixed', d(t.closed_at?.slice(0, 10)), t.resolution,
          ])}
        />
        <Text style={s.h3}>Sign-off</Text>
        <View style={s.sign}>
          <View style={s.signLine}><Text>Name</Text></View>
          <View style={s.signLine}><Text>Signature</Text></View>
          <View style={s.signLine}><Text>Date</Text></View>
        </View>
        <Footer data={data} />
      </Page>
    </Document>
  )
}

function Section({ data, group, label }: { data: ReportData; group: DeviceGroup; label: string }) {
  const devices = sectionDevices(data, group)
  const types = sectionTypes(data, group)
  const ids = new Set(devices.map((x) => x.id))
  const months = eachMonthOfInterval({ start: parseISO(data.from), end: parseISO(data.to) })
  const years = [...new Set(months.map((m) => m.getFullYear()))]
  const maint = data.maintenance.filter((m) => ids.has(m.device_id))
  const dev = (id: string) => devices.find((x) => x.id === id)

  return (
    <Page size="A4" orientation="landscape" style={s.page}>
      <Text style={s.h2}>{label}</Text>

      <Text style={s.h3}>Device register ({devices.length})</Text>
      <Table
        head={group === 'fire_extinguisher'
          ? ['Label', 'Location', 'Position', 'Type', 'Size', 'Status']
          : group.startsWith('smoke')
            ? ['Label', 'Location', 'Position', 'Manufactured', 'Replace by', 'Last battery', 'Status']
            : ['Label', 'Location', 'Position', 'Installed', 'Last battery', 'Status']}
        rows={devices.map((x) => {
          const lastBat = [...data.maintenance].reverse().find((m) => m.device_id === x.id && m.kind === 'battery_change')?.performed_on
          if (group === 'fire_extinguisher') return [x.label, x.location.name, x.position, x.extinguisher_type, x.extinguisher_size, x.status]
          if (group.startsWith('smoke')) return [
            x.label, x.location.name, x.position, d(x.manufacture_date),
            x.manufacture_date ? d(smokeAlarmExpiry(x.manufacture_date, data.settings.smoke_alarm_life_years)) : '—', d(lastBat), x.status,
          ]
          return [x.label, x.location.name, x.position, d(x.install_date), d(lastBat), x.status]
        })}
      />

      {group === 'fire_extinguisher' && (
        <>
          <Text style={s.h3}>Tag cycles</Text>
          <Table
            head={['Tags on', 'Expires', 'Company', 'Status', 'Company called', 'Renewed', 'Notes']}
            rows={data.tagCycles.map((c) => [d(c.tag_start), d(c.tag_expiry), c.vendor, c.status.replace('_', ' '), d(c.called_on), d(c.completed_on), c.notes])}
          />
        </>
      )}

      {types.map((t) => {
        const rounds = data.rounds.filter((r) => r.inspection_type_id === t.id)
        const tDevices = devices.filter((x) => typeAppliesTo(t, { ...x, status: 'active' }, x.location))
        return (
          <View key={t.id}>
            {years.map((y) => {
              const ms = months.filter((m) => m.getFullYear() === y)
              return (
                <View key={y} wrap={false}>
                  <Text style={s.h3}>{t.name} – {y}</Text>
                  <View style={s.table}>
                    <View style={[s.tr, s.th]}>
                      <Text style={[s.td, { flexGrow: 3 }]}>Device</Text>
                      {ms.map((m) => <Text key={m.toISOString()} style={s.cell}>{format(m, 'MMM')}</Text>)}
                    </View>
                    {tDevices.map((x) => (
                      <View key={x.id} style={s.tr}>
                        <Text style={[s.td, { flexGrow: 3 }]}>{x.label} · {x.location.name}</Text>
                        {ms.map((m) => {
                          const key = format(m, 'yyyy-MM')
                          const res = rounds.filter((r) => r.performed_on.startsWith(key)).flatMap((r) => r.results.filter((z) => z.device_id === x.id))
                          const worst = res.find((z) => z.outcome === 'fail') ?? res.find((z) => z.outcome === 'not_accessible') ?? res[0]
                          return <Text key={key} style={[s.cell, worst?.outcome === 'fail' ? { color: '#b91c1c' } : {}]}>{worst ? mark[worst.outcome] : '–'}</Text>
                        })}
                      </View>
                    ))}
                  </View>
                </View>
              )
            })}
            <Text style={s.h3}>{t.name} – log entries</Text>
            <Table
              head={['Date', 'Inspector', 'Devices', 'Result', 'Round notes', 'Exceptions / device notes']}
              widths={[1.2, 1.6, 0.8, 1.6, 3, 5]}
              rows={rounds.map((r) => {
                const fails = r.results.filter((z) => z.outcome === 'fail').length
                const na = r.results.filter((z) => z.outcome === 'not_accessible').length
                const notes = r.results.filter((z) => z.outcome !== 'pass' || z.note)
                  .map((z) => `${dev(z.device_id)?.label ?? '?'}: ${OUTCOME_LABEL[z.outcome]}${z.note ? ` – ${z.note}` : ''}`).join('; ')
                return [
                  d(r.performed_on), personName(data, r.performed_by) + (r.source === 'assistant' ? ' (assistant)' : ''), r.results.length,
                  fails || na ? `${fails} fail, ${na} N/A` : 'All pass', r.notes, notes,
                ]
              })}
            />
          </View>
        )
      })}

      {group !== 'fire_extinguisher' || maint.length > 0 ? (
        <>
          <Text style={s.h3}>Battery changes and maintenance</Text>
          <Table
            head={['Date', 'Device', 'Location', 'Action', 'By', 'Notes']}
            widths={[1.2, 1.5, 2, 1.5, 1.6, 4]}
            rows={maint.map((m) => [d(m.performed_on), dev(m.device_id)?.label, dev(m.device_id)?.location.name, MAINTENANCE_LABEL[m.kind], personName(data, m.performed_by), m.note])}
          />
        </>
      ) : null}
      <Footer data={data} />
    </Page>
  )
}
