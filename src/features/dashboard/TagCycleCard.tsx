import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { PhoneCall, Tag } from 'lucide-react'
import { Badge, Button, Card, Dialog, ErrorNote, Field, Input, Textarea } from '@/components/ui'
import { useInvalidateAll, useOpenTagCycle, useSettings } from '@/lib/queries'
import { tagCycleAlert, tagExpiryFor, todayISO } from '@/lib/schedule'
import { supabase, unwrap } from '@/lib/supabase'
import { fmtDate } from '@/lib/utils'

/** Extinguisher tag cycle: shows expiry, "company called" and "new tags installed" actions. */
export function TagCycleCard({ compact }: { compact?: boolean }) {
  const { data: cycle, isLoading } = useOpenTagCycle()
  const { data: settings } = useSettings()
  const invalidate = useInvalidateAll()
  const [dialog, setDialog] = useState<null | 'called' | 'renew'>(null)
  const today = todayISO()
  const { alert, daysLeft } = tagCycleAlert(cycle ?? null, today, settings?.tag_alert_days ?? 30)

  if (isLoading || !settings) return null
  if (compact && alert === 'none') return null

  const tone = alert === 'expired' ? 'red' : alert === 'upcoming' ? 'amber' : alert === 'called' ? 'blue' : 'slate'
  const message = {
    no_cycle: 'No extinguisher tag cycle recorded yet. Record when the current tags were put on.',
    none: `Tags valid until ${fmtDate(cycle?.tag_expiry)} (${daysLeft} days).`,
    upcoming: `Tags expire ${fmtDate(cycle?.tag_expiry)}, in ${daysLeft} days. Call the company to book new tags.`,
    called: `Company called on ${fmtDate(cycle?.called_on)}. Tags expire ${fmtDate(cycle?.tag_expiry)} (${daysLeft} days).`,
    expired: `Tags EXPIRED on ${fmtDate(cycle?.tag_expiry)}. New tags are needed.`,
  }[alert]

  return (
    <Card className={alert === 'expired' ? 'border-red-300' : alert === 'upcoming' ? 'border-amber-300' : ''}>
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
        <div className="flex flex-1 items-start gap-3">
          <Tag className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">Extinguisher tags</span>
              {alert !== 'none' && alert !== 'no_cycle' && <Badge tone={tone}>{alert === 'called' ? 'Renewal booked' : alert === 'expired' ? 'Expired' : 'Expiring soon'}</Badge>}
            </div>
            <p className="text-sm text-slate-600">{message}</p>
            {cycle?.notes && <p className="mt-1 text-xs text-slate-500">Note: {cycle.notes}</p>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {(alert === 'upcoming' || alert === 'expired') && (
            <Button variant="outline" size="sm" onClick={() => setDialog('called')}><PhoneCall className="h-4 w-4" /> Mark company called</Button>
          )}
          {alert !== 'none' && (
            <Button size="sm" onClick={() => setDialog('renew')}>{alert === 'no_cycle' ? 'Record current tags' : 'New tags installed'}</Button>
          )}
        </div>
      </div>
      {dialog === 'called' && cycle && (
        <CalledDialog cycleId={cycle.id} onClose={() => setDialog(null)} onDone={invalidate} />
      )}
      {dialog === 'renew' && (
        <RenewDialog validity={settings.tag_validity_months} defaultVendor={cycle?.vendor ?? ''} onClose={() => setDialog(null)} onDone={invalidate} />
      )}
    </Card>
  )
}

function CalledDialog({ cycleId, onClose, onDone }: { cycleId: string; onClose: () => void; onDone: () => void }) {
  const [date, setDate] = useState(todayISO())
  const [notes, setNotes] = useState('')
  const m = useMutation({
    mutationFn: async () =>
      unwrap(await supabase.from('extinguisher_tag_cycles').update({ status: 'renewal_called', called_on: date, notes: notes || null }).eq('id', cycleId)),
    onSuccess: () => { onDone(); onClose() },
  })
  return (
    <Dialog open onClose={onClose} title="Company called" footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button loading={m.isPending} onClick={() => m.mutate()}>Save</Button>
    </>}>
      <div className="space-y-4">
        <Field label="Date called"><Input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Notes" hint="e.g. who you spoke to, booked visit date"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <ErrorNote error={m.error} />
      </div>
    </Dialog>
  )
}

function RenewDialog({ validity, defaultVendor, onClose, onDone }: { validity: number; defaultVendor: string; onClose: () => void; onDone: () => void }) {
  const [start, setStart] = useState(todayISO())
  const [vendor, setVendor] = useState(defaultVendor)
  const [notes, setNotes] = useState('')
  const m = useMutation({
    mutationFn: async () => unwrap(await supabase.rpc('renew_extinguisher_tags', { p_new_start: start, p_vendor: vendor, p_notes: notes })),
    onSuccess: () => { onDone(); onClose() },
  })
  return (
    <Dialog open onClose={onClose} title="New extinguisher tags" footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button loading={m.isPending} onClick={() => m.mutate()}>Save tags</Button>
    </>}>
      <div className="space-y-4">
        <Field label="Date the tags were put on" hint={`Tags will be valid until ${fmtDate(tagExpiryFor(start, validity))} (${validity} months).`}>
          <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label="Company"><Input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Fire protection company" /></Field>
        <Field label="Notes"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <ErrorNote error={m.error} />
      </div>
    </Dialog>
  )
}
