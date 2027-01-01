import { useEffect, useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Check, ChevronDown, ChevronUp, Send, Sparkles, X } from 'lucide-react'
import { Badge, Button, ErrorNote } from '@/components/ui'
import { useInvalidateAll } from '@/lib/queries'
import { todayISO } from '@/lib/schedule'
import { supabase, unwrap } from '@/lib/supabase'
import { MAINTENANCE_LABEL, OUTCOME_LABEL, type MaintenanceKind } from '@/lib/types'
import { cn, fmtDate } from '@/lib/utils'

// Mirrors the Proposal type in supabase/functions/assistant/index.ts
type Proposal =
  | { kind: 'inspection_round'; inspection_type_id: string; type_name: string; performed_on: string; notes: string | null; results: { device_id: string; label: string; location: string; outcome: 'pass' | 'fail' | 'not_accessible'; note: string | null }[] }
  | { kind: 'maintenance'; maintenance_kind: MaintenanceKind; performed_on: string; note: string | null; devices: { device_id: string; label: string; location: string }[] }
  | { kind: 'close_task'; task_id: string; title: string; resolution: string }
  | { kind: 'tag_called'; cycle_id: string; called_on: string; notes: string | null }
  | { kind: 'tag_renewed'; tag_start: string; vendor: string | null; notes: string | null }

interface ChatItem {
  id: number
  role: 'user' | 'assistant'
  content: string
  proposals?: { p: Proposal; state: 'pending' | 'saved' | 'cancelled'; excluded: Set<string> }[]
}

const EXAMPLES = [
  'I checked all the fire extinguishers today',
  'Did the hallway smoke alarm beep test, 2nd floor one failed',
  'Changed the batteries in units 101 and 102 yesterday',
  'Called the extinguisher company about new tags',
]

/** Floating assistant available on every screen; keeps its conversation while you navigate. */
export function AssistantDrawer({ currentPath }: { currentPath: string }) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<ChatItem[]>([])
  const [input, setInput] = useState('')
  const nextId = useRef(1)
  const scroller = useRef<HTMLDivElement>(null)
  const invalidate = useInvalidateAll()
  const hasSaveBar = /^\/(log\/|maintenance)/.test(currentPath)

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' }) }, [items, open])

  const ask = useMutation({
    mutationFn: async (text: string) => {
      const history = [...items, { role: 'user' as const, content: text }].map((m) => ({ role: m.role, content: m.content }))
      const { data, error } = await supabase.functions.invoke('assistant', { body: { messages: history, today: todayISO(), path: currentPath } })
      if (error) {
        const ctx = (error as { context?: Response }).context
        const body = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) : null
        throw new Error(body?.error ?? error.message)
      }
      return data as { reply: string; proposals: Proposal[] }
    },
    onSuccess: (data) =>
      setItems((xs) => [...xs, {
        id: nextId.current++, role: 'assistant', content: data.reply,
        proposals: data.proposals.map((p) => ({ p, state: 'pending' as const, excluded: new Set<string>() })),
      }]),
  })

  const send = (text: string) => {
    const t = text.trim()
    if (!t || ask.isPending) return
    setItems((xs) => [...xs, { id: nextId.current++, role: 'user', content: t }])
    setInput('')
    ask.mutate(t)
  }

  const setProposal = (itemId: number, idx: number, patch: Partial<NonNullable<ChatItem['proposals']>[number]>) =>
    setItems((xs) => xs.map((it) => it.id !== itemId ? it : { ...it, proposals: it.proposals!.map((pp, i) => (i === idx ? { ...pp, ...patch } : pp)) }))

  return (
    <>
      {!open && (
        <button
          onClick={() => setOpen(true)}
          aria-label="Open assistant"
          className={cn(
            'fixed right-4 z-30 flex h-14 w-14 items-center justify-center gap-2 rounded-full bg-slate-900 text-white shadow-lg hover:bg-slate-800 md:right-6 md:w-auto md:px-5',
            // sit above the sticky "save" bar on logging screens
            hasSaveBar ? 'bottom-40 md:bottom-24' : 'bottom-20 md:bottom-6',
          )}
        >
          <Sparkles className="h-5 w-5" /> <span className="hidden text-sm font-medium md:inline">Assistant</span>
        </button>
      )}

      {open && (
        <>
          <div className="fixed inset-0 z-40 bg-slate-900/20 md:hidden" onClick={() => setOpen(false)} />
          <aside
            role="dialog"
            aria-label="Assistant"
            className="fixed inset-x-0 bottom-0 z-50 flex h-[85dvh] flex-col rounded-t-2xl border border-slate-200 bg-white shadow-2xl md:inset-y-0 md:left-auto md:right-0 md:h-dvh md:w-[420px] md:rounded-none md:border-y-0 md:border-r-0"
          >
            <header className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-red-600" />
                <span className="font-semibold">Assistant</span>
              </div>
              <div className="flex items-center gap-1">
                {items.length > 0 && <Button variant="ghost" size="sm" onClick={() => setItems([])}>Clear</Button>}
                <Button variant="ghost" size="icon" aria-label="Close assistant" onClick={() => setOpen(false)}><X className="h-5 w-5" /></Button>
              </div>
            </header>

            <div ref={scroller} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
              {items.length === 0 && (
                <div className="space-y-3 text-sm text-slate-600">
                  <p>Tell me what you did and I'll prepare the log entries. Nothing is saved until you tap <strong>Confirm</strong>.</p>
                  <div className="flex flex-col gap-2">
                    {EXAMPLES.map((e) => (
                      <button key={e} onClick={() => send(e)} className="rounded-lg border border-slate-200 px-3 py-2 text-left hover:bg-slate-50">{e}</button>
                    ))}
                  </div>
                </div>
              )}
              {items.map((it) => (
                <div key={it.id} className={cn('flex flex-col gap-2', it.role === 'user' ? 'items-end' : 'items-start')}>
                  {it.content && (
                    <div className={cn('max-w-[90%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm', it.role === 'user' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-900')}>
                      {it.content}
                    </div>
                  )}
                  {it.proposals?.map((pp, i) => (
                    <ProposalCard
                      key={i}
                      proposal={pp.p}
                      state={pp.state}
                      excluded={pp.excluded}
                      onToggle={(deviceId) => {
                        const ex = new Set(pp.excluded)
                        if (ex.has(deviceId)) ex.delete(deviceId); else ex.add(deviceId)
                        setProposal(it.id, i, { excluded: ex })
                      }}
                      onCancel={() => setProposal(it.id, i, { state: 'cancelled' })}
                      onSaved={() => { setProposal(it.id, i, { state: 'saved' }); invalidate() }}
                    />
                  ))}
                </div>
              ))}
              {ask.isPending && <div className="w-16 animate-pulse rounded-2xl bg-slate-100 px-3 py-2 text-sm text-slate-500">…</div>}
              <ErrorNote error={ask.error} />
            </div>

            <form
              className="flex items-end gap-2 border-t border-slate-100 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
              onSubmit={(e) => { e.preventDefault(); send(input) }}
            >
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input) } }}
                rows={1}
                maxLength={2000}
                placeholder="e.g. I did all the exit signs today"
                className="max-h-32 min-h-11 flex-1 resize-none rounded-xl border border-slate-300 px-3 py-2.5 text-base focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-500/20 sm:text-sm"
              />
              <Button type="submit" size="icon" aria-label="Send" disabled={!input.trim() || ask.isPending}><Send className="h-5 w-5" /></Button>
            </form>
          </aside>
        </>
      )}
    </>
  )
}

function ProposalCard({ proposal: p, state, excluded, onToggle, onCancel, onSaved }: {
  proposal: Proposal
  state: 'pending' | 'saved' | 'cancelled'
  excluded: Set<string>
  onToggle: (deviceId: string) => void
  onCancel: () => void
  onSaved: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const save = useMutation({
    mutationFn: async () => {
      switch (p.kind) {
        case 'inspection_round': {
          const results = p.results.filter((r) => !excluded.has(r.device_id)).map((r) => ({ device_id: r.device_id, outcome: r.outcome, note: r.note }))
          return unwrap(await supabase.rpc('log_inspection_round', { p_inspection_type_id: p.inspection_type_id, p_performed_on: p.performed_on, p_notes: p.notes, p_results: results, p_source: 'assistant' }))
        }
        case 'maintenance':
          return unwrap(await supabase.rpc('record_maintenance', { p_device_ids: p.devices.map((d) => d.device_id).filter((id) => !excluded.has(id)), p_kind: p.maintenance_kind, p_performed_on: p.performed_on, p_note: p.note, p_source: 'assistant' }))
        case 'close_task': {
          const { data: auth } = await supabase.auth.getUser()
          return unwrap(await supabase.from('tasks').update({ status: 'done', resolution: p.resolution, closed_at: new Date().toISOString(), closed_by: auth.user?.id }).eq('id', p.task_id))
        }
        case 'tag_called':
          return unwrap(await supabase.from('extinguisher_tag_cycles').update({ status: 'renewal_called', called_on: p.called_on, notes: p.notes }).eq('id', p.cycle_id))
        case 'tag_renewed':
          return unwrap(await supabase.rpc('renew_extinguisher_tags', { p_new_start: p.tag_start, p_vendor: p.vendor ?? '', p_notes: p.notes ?? '' }))
      }
    },
    onSuccess: onSaved,
  })

  const rows = p.kind === 'inspection_round' ? p.results.map((r) => ({ id: r.device_id, label: r.label, location: r.location, extra: r.outcome !== 'pass' ? OUTCOME_LABEL[r.outcome] + (r.note ? ` – ${r.note}` : '') : null }))
    : p.kind === 'maintenance' ? p.devices.map((d) => ({ id: d.device_id, label: d.label, location: d.location, extra: null })) : []
  const count = rows.filter((r) => !excluded.has(r.id)).length

  const title = {
    inspection_round: p.kind === 'inspection_round' && `${p.type_name}`,
    maintenance: p.kind === 'maintenance' && `${MAINTENANCE_LABEL[p.maintenance_kind]}`,
    close_task: p.kind === 'close_task' && `Mark fixed: ${p.title}`,
    tag_called: 'Extinguisher company called',
    tag_renewed: 'New extinguisher tags installed',
  }[p.kind]
  const date = p.kind === 'inspection_round' || p.kind === 'maintenance' ? p.performed_on : p.kind === 'tag_called' ? p.called_on : p.kind === 'tag_renewed' ? p.tag_start : null
  const exceptions = p.kind === 'inspection_round' ? p.results.filter((r) => r.outcome !== 'pass' && !excluded.has(r.device_id)) : []

  return (
    <div className={cn('w-full rounded-xl border bg-white text-sm shadow-sm', state === 'saved' ? 'border-green-300' : state === 'cancelled' ? 'border-slate-200 opacity-60' : 'border-red-200')}>
      <div className="space-y-1 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{title}</span>
          {state === 'saved' && <Badge tone="green">Saved</Badge>}
          {state === 'cancelled' && <Badge>Cancelled</Badge>}
        </div>
        {date && <p className="text-slate-600">{fmtDate(date)}</p>}
        {rows.length > 0 && (
          <p className="text-slate-600">
            {count} device{count === 1 ? '' : 's'}{p.kind === 'inspection_round' && ` · ${count - exceptions.length} pass`}
            {exceptions.length > 0 && <span className="text-red-700"> · {exceptions.map((e) => `${e.label}: ${OUTCOME_LABEL[e.outcome]}`).join(', ')}</span>}
          </p>
        )}
        {p.kind === 'close_task' && <p className="text-slate-600">{p.resolution}</p>}
        {'notes' in p && p.notes && <p className="text-slate-500">Notes: {p.notes}</p>}
        {'note' in p && p.note && <p className="text-slate-500">Notes: {p.note}</p>}
      </div>
      {rows.length > 0 && (
        <>
          <button onClick={() => setExpanded(!expanded)} className="flex w-full items-center gap-1 border-t border-slate-100 px-3 py-1.5 text-xs text-slate-500">
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />} {expanded ? 'Hide' : 'Show / edit'} devices
          </button>
          {expanded && (
            <ul className="max-h-56 overflow-y-auto border-t border-slate-100 px-3 py-1">
              {rows.map((r) => (
                <li key={r.id}>
                  <label className="flex items-center gap-2 py-1">
                    <input type="checkbox" disabled={state !== 'pending'} checked={!excluded.has(r.id)} onChange={() => onToggle(r.id)} />
                    <span className="font-medium">{r.label}</span>
                    <span className="truncate text-slate-500">{r.location}</span>
                    {r.extra && <span className="text-red-700">{r.extra}</span>}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {state === 'pending' && (
        <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-3 py-2">
          <ErrorNote error={save.error} />
          <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
          <Button size="sm" loading={save.isPending} disabled={rows.length > 0 && count === 0} onClick={() => save.mutate()}>
            <Check className="h-4 w-4" /> Confirm
          </Button>
        </div>
      )}
    </div>
  )
}
