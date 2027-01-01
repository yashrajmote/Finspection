// Finspection AI assistant (Supabase Edge Function, Deno).
//
// Turns plain language ("did all the hallway smoke alarms today, 3rd floor one failed")
// into a PROPOSED change. It never writes inspection data itself: the browser shows the
// proposal and only writes it, with the user's own session, after they tap Confirm.
//
// Secrets (set with `supabase secrets set`): OPENAI_API_KEY, optional OPENAI_MODEL.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions'
const MODEL = Deno.env.get('OPENAI_MODEL') ?? 'gpt-6-luna'
const MAX_REQUESTS_PER_HOUR = 60
const MAX_TOOL_STEPS = 5

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? 'http://localhost:5173').split(',').map((s) => s.trim())

function cors(origin: string | null) {
  const allow = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

type Outcome = 'pass' | 'fail' | 'not_accessible'
interface Device { id: string; label: string; category: string; status: string; location: { name: string; kind: string; floor: string | null } }
interface InspectionType { id: string; code: string; name: string; applies_to: string[]; location_kinds: string[] | null; frequency_months: number; anchor_month: number }
interface DeviceFilter { device_labels?: string[]; floors?: string[]; location_names?: string[]; location_kinds?: string[]; categories?: string[]; only_not_done_this_period?: boolean }

export type Proposal =
  | { kind: 'inspection_round'; inspection_type_id: string; type_name: string; performed_on: string; notes: string | null; results: { device_id: string; label: string; location: string; outcome: Outcome; note: string | null }[] }
  | { kind: 'maintenance'; maintenance_kind: string; performed_on: string; note: string | null; devices: { device_id: string; label: string; location: string }[] }
  | { kind: 'close_task'; task_id: string; title: string; resolution: string }
  | { kind: 'tag_called'; cycle_id: string; called_on: string; notes: string | null }
  | { kind: 'tag_renewed'; tag_start: string; vendor: string | null; notes: string | null }

const tools = [
  {
    type: 'function',
    function: {
      name: 'get_status',
      description: 'Current inspection status for every inspection type: period, how many devices are done, how many apply.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_devices',
      description: 'List active devices, optionally filtered. Use to check labels/locations before proposing.',
      parameters: {
        type: 'object',
        properties: { filter: deviceFilterSchema() },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_inspection_round',
      description: 'Prepare (not save) an inspection round for the user to confirm. Devices not mentioned as exceptions are Pass.',
      parameters: {
        type: 'object',
        properties: {
          inspection_type_code: { type: 'string', description: 'code of the inspection type, e.g. EXT_MONTHLY' },
          performed_on: { type: 'string', description: 'YYYY-MM-DD' },
          filter: deviceFilterSchema(),
          exceptions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                device_label: { type: 'string' },
                outcome: { type: 'string', enum: ['pass', 'fail', 'not_accessible'] },
                note: { type: 'string' },
              },
              required: ['device_label', 'outcome'],
              additionalProperties: false,
            },
          },
          notes: { type: 'string', description: 'notes for the whole round' },
        },
        required: ['inspection_type_code', 'performed_on'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_maintenance',
      description: 'Prepare (not save) a maintenance record such as a battery change for one or more devices.',
      parameters: {
        type: 'object',
        properties: {
          maintenance_kind: { type: 'string', enum: ['battery_change', 'replacement', 'repair', 'service'] },
          performed_on: { type: 'string', description: 'YYYY-MM-DD' },
          filter: deviceFilterSchema(),
          note: { type: 'string' },
        },
        required: ['maintenance_kind', 'performed_on', 'filter'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_close_deficiency',
      description: 'Prepare (not save) closing an open deficiency task as fixed.',
      parameters: {
        type: 'object',
        properties: { task_id: { type: 'string' }, resolution: { type: 'string' } },
        required: ['task_id', 'resolution'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_extinguisher_tag_action',
      description: 'Prepare (not save) an extinguisher tag action: the company was called, or new tags were installed.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['called', 'renewed'] },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          vendor: { type: 'string' },
          notes: { type: 'string' },
        },
        required: ['action', 'date'],
        additionalProperties: false,
      },
    },
  },
]

function deviceFilterSchema() {
  return {
    type: 'object',
    description: 'All fields optional; combined with AND. Omit everything to mean "all applicable devices".',
    properties: {
      device_labels: { type: 'array', items: { type: 'string' } },
      floors: { type: 'array', items: { type: 'string' } },
      location_names: { type: 'array', items: { type: 'string' }, description: 'e.g. "Unit 101", "Lobby" (partial match)' },
      location_kinds: { type: 'array', items: { type: 'string', enum: ['unit', 'hallway', 'common_area', 'stairwell', 'service_room', 'other'] } },
      categories: { type: 'array', items: { type: 'string', enum: ['smoke_alarm', 'fire_extinguisher', 'emergency_light', 'exit_sign'] } },
      only_not_done_this_period: { type: 'boolean' },
    },
    additionalProperties: false,
  }
}

Deno.serve(async (req) => {
  const headers = { ...cors(req.headers.get('Origin')), 'Content-Type': 'application/json' }
  if (req.method === 'OPTIONS') return new Response('ok', { headers })
  if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers })

  try {
    const auth = req.headers.get('Authorization')
    if (!auth) return json({ error: 'Not signed in' }, 401, headers)
    // Client bound to the caller's JWT → every query is subject to RLS as that user.
    // Use the public key the browser sent (works with publishable and legacy anon keys).
    const apiKey = req.headers.get('apikey') ?? Deno.env.get('SUPABASE_ANON_KEY')!
    const db = createClient(Deno.env.get('SUPABASE_URL')!, apiKey, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false },
    })

    const { data: userData } = await db.auth.getUser()
    const user = userData.user
    if (!user) return json({ error: 'Not signed in' }, 401, headers)
    const { data: allowed } = await db.rpc('is_active_user')
    if (!allowed) return json({ error: 'No access' }, 403, headers)

    // Rate limit
    const since = new Date(Date.now() - 3600_000).toISOString()
    const { count } = await db.from('assistant_requests').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('at', since)
    if ((count ?? 0) >= MAX_REQUESTS_PER_HOUR) return json({ error: 'Too many requests. Try again in a little while.' }, 429, headers)
    await db.from('assistant_requests').insert({ user_id: user.id })

    const body = await req.json()
    const today: string = /^\d{4}-\d{2}-\d{2}$/.test(body?.today) ? body.today : new Date().toISOString().slice(0, 10)
    const path: string = typeof body?.path === 'string' ? body.path.slice(0, 200) : '/'
    const history = sanitizeMessages(body?.messages)
    if (history.length === 0) return json({ error: 'Empty message' }, 400, headers)

    const [{ data: types }, { data: devices }, { data: tasks }, { data: cycle }] = await Promise.all([
      db.from('inspection_types').select('id, code, name, applies_to, location_kinds, frequency_months, anchor_month, description').eq('active', true).order('sort_order'),
      db.from('devices').select('id, label, category, status, location:locations(name, kind, floor)').eq('status', 'active'),
      db.from('tasks').select('id, title, due_date').eq('status', 'open'),
      db.from('extinguisher_tag_cycles').select('id, tag_start, tag_expiry, status, vendor').neq('status', 'completed').maybeSingle(),
    ])

    const ctx: Ctx = { db, today, types: (types ?? []) as InspectionType[], devices: (devices ?? []) as unknown as Device[], tasks: tasks ?? [], cycle, proposals: [] }

    const system = `You are the assistant inside Finspection, a fire-inspection log for one apartment building.
Today is ${today}. The user is on the app screen "${path}".
You help the user record inspections and maintenance by preparing proposals. Proposals are NOT saved until the user taps Confirm, so say "I've prepared…" not "I've logged…".
Rules:
- Use propose_* tools to prepare changes. Use get_status / list_devices when you need facts. Never invent device labels.
- If the user says they did "all" of something, propose every applicable device (use only_not_done_this_period=true when they mean the remaining ones).
- Anything the user says failed or was not accessible goes in exceptions with a short note.
- Resolve relative dates ("today", "yesterday", "last Tuesday") to YYYY-MM-DD. Never use a future date.
- If the request is ambiguous (e.g. which inspection), ask one short question instead of guessing.
- Keep replies short and plain. You cannot delete or edit past records; tell the user they can amend or void them in History.
Inspection types (code – name – frequency – applies to):
${ctx.types.map((t) => `${t.code} – ${t.name} – every ${t.frequency_months} month(s) – ${t.applies_to.join('/')}${t.location_kinds ? ' in ' + t.location_kinds.join('/') : ''}`).join('\n')}
Device counts: ${summarizeDevices(ctx.devices)}
Open deficiencies: ${ctx.tasks.length ? ctx.tasks.map((t) => `[${t.id}] ${t.title}`).join('; ') : 'none'}
Extinguisher tags: ${cycle ? `on ${cycle.tag_start}, expire ${cycle.tag_expiry}, status ${cycle.status}` : 'no cycle recorded'}`

    const messages: Record<string, unknown>[] = [{ role: 'system', content: system }, ...history]

    for (let step = 0; step < MAX_TOOL_STEPS; step++) {
      const res = await fetch(OPENAI_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${Deno.env.get('OPENAI_API_KEY')}`, 'Content-Type': 'application/json' },
        // Reasoning models only accept tools on this endpoint with reasoning switched off.
        body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: 'auto', reasoning_effort: 'none' }),
      })
      if (!res.ok) {
        console.error('OpenAI error', res.status, await res.text())
        return json({ error: 'The assistant is unavailable right now.' }, 502, headers)
      }
      const data = await res.json()
      const msg = data.choices?.[0]?.message
      if (!msg) return json({ error: 'No response from the assistant.' }, 502, headers)
      messages.push(msg)

      if (!msg.tool_calls?.length) {
        return json({ reply: msg.content ?? '', proposals: ctx.proposals }, 200, headers)
      }
      for (const call of msg.tool_calls) {
        let result: unknown
        try {
          result = await runTool(ctx, call.function.name, JSON.parse(call.function.arguments || '{}'))
        } catch (e) {
          result = { error: e instanceof Error ? e.message : String(e) }
        }
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 12000) })
      }
    }
    return json({ reply: 'Sorry, that took too many steps. Could you rephrase?', proposals: ctx.proposals }, 200, headers)
  } catch (e) {
    console.error(e)
    return json({ error: 'Something went wrong.' }, 500, headers)
  }
})

interface Ctx {
  db: SupabaseClient
  today: string
  types: InspectionType[]
  devices: Device[]
  tasks: { id: string; title: string; due_date: string | null }[]
  cycle: { id: string; status: string } | null
  proposals: Proposal[]
}

async function runTool(ctx: Ctx, name: string, args: Record<string, any>): Promise<unknown> {
  switch (name) {
    case 'get_status': {
      const { data, error } = await ctx.db.rpc('inspection_status', { as_of: ctx.today })
      if (error) throw new Error(error.message)
      return data
    }
    case 'list_devices': {
      const list = await filterDevices(ctx, ctx.devices, args.filter ?? {}, null)
      return list.slice(0, 200).map((d) => ({ label: d.label, category: d.category, location: d.location.name, floor: d.location.floor }))
    }
    case 'propose_inspection_round': {
      const type = ctx.types.find((t) => t.code.toLowerCase() === String(args.inspection_type_code).toLowerCase())
      if (!type) throw new Error(`Unknown inspection type ${args.inspection_type_code}`)
      const date = checkDate(args.performed_on, ctx.today)
      const applicable = ctx.devices.filter((d) => type.applies_to.includes(d.category) && (!type.location_kinds || type.location_kinds.includes(d.location.kind)))
      const chosen = await filterDevices(ctx, applicable, args.filter ?? {}, type)
      const exceptions = new Map<string, { outcome: Outcome; note?: string }>()
      const unknown: string[] = []
      for (const ex of (args.exceptions ?? []) as { device_label: string; outcome: Outcome; note?: string }[]) {
        const d = applicable.find((x) => x.label.toLowerCase() === ex.device_label.toLowerCase())
        if (!d) unknown.push(ex.device_label)
        else {
          exceptions.set(d.id, { outcome: ex.outcome, note: ex.note })
          if (!chosen.includes(d)) chosen.push(d)
        }
      }
      if (unknown.length) return { error: `Unknown device label(s): ${unknown.join(', ')}. Use list_devices to check.` }
      if (chosen.length === 0) return { error: 'No devices match. Nothing to propose.' }
      const p: Proposal = {
        kind: 'inspection_round', inspection_type_id: type.id, type_name: type.name, performed_on: date, notes: args.notes || null,
        results: chosen.map((d) => ({
          device_id: d.id, label: d.label, location: d.location.name,
          outcome: exceptions.get(d.id)?.outcome ?? 'pass', note: exceptions.get(d.id)?.note ?? null,
        })),
      }
      ctx.proposals.push(p)
      const fails = p.results.filter((r) => r.outcome !== 'pass')
      return { prepared: true, devices: p.results.length, exceptions: fails.map((f) => `${f.label}: ${f.outcome}`), date }
    }
    case 'propose_maintenance': {
      const date = checkDate(args.performed_on, ctx.today)
      const chosen = await filterDevices(ctx, ctx.devices, args.filter ?? {}, null)
      if (chosen.length === 0) return { error: 'No devices match. Nothing to propose.' }
      ctx.proposals.push({
        kind: 'maintenance', maintenance_kind: args.maintenance_kind, performed_on: date, note: args.note || null,
        devices: chosen.map((d) => ({ device_id: d.id, label: d.label, location: d.location.name })),
      })
      return { prepared: true, devices: chosen.length, date }
    }
    case 'propose_close_deficiency': {
      const t = ctx.tasks.find((x) => x.id === args.task_id)
      if (!t) return { error: 'No open deficiency with that id' }
      ctx.proposals.push({ kind: 'close_task', task_id: t.id, title: t.title, resolution: String(args.resolution) })
      return { prepared: true }
    }
    case 'propose_extinguisher_tag_action': {
      const date = checkDate(args.date, ctx.today)
      if (args.action === 'called') {
        if (!ctx.cycle) return { error: 'No current tag cycle. Record the tags that are on now first.' }
        ctx.proposals.push({ kind: 'tag_called', cycle_id: ctx.cycle.id, called_on: date, notes: args.notes || null })
      } else {
        ctx.proposals.push({ kind: 'tag_renewed', tag_start: date, vendor: args.vendor || null, notes: args.notes || null })
      }
      return { prepared: true }
    }
    default:
      return { error: `Unknown tool ${name}` }
  }
}

async function filterDevices(ctx: Ctx, base: Device[], f: DeviceFilter, type: InspectionType | null): Promise<Device[]> {
  const lower = (a?: string[]) => a?.map((s) => s.toLowerCase().trim())
  const labels = lower(f.device_labels), floors = lower(f.floors), locs = lower(f.location_names)
  let list = base.filter((d) =>
    (!labels?.length || labels.includes(d.label.toLowerCase())) &&
    (!floors?.length || floors.includes((d.location.floor ?? '').toLowerCase())) &&
    (!locs?.length || locs.some((l) => d.location.name.toLowerCase().includes(l))) &&
    (!f.location_kinds?.length || f.location_kinds.includes(d.location.kind)) &&
    (!f.categories?.length || f.categories.includes(d.category)))
  if (f.only_not_done_this_period && type) {
    const { data } = await ctx.db.rpc('period_bounds', { as_of: ctx.today, freq: type.frequency_months, anchor: type.anchor_month })
    const p = data?.[0]
    if (p) {
      const { data: done } = await ctx.db
        .from('inspection_results')
        .select('device_id, outcome, round:inspection_rounds!inner(inspection_type_id, performed_on, voided)')
        .eq('round.inspection_type_id', type.id).eq('round.voided', false)
        .gte('round.performed_on', p.period_start).lte('round.performed_on', p.period_end)
        .neq('outcome', 'not_accessible')
      const doneIds = new Set((done ?? []).map((r: { device_id: string }) => r.device_id))
      list = list.filter((d) => !doneIds.has(d.id))
    }
  }
  return list
}

function checkDate(v: unknown, today: string): string {
  const s = String(v ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error('Date must be YYYY-MM-DD')
  if (s > today) throw new Error('Date cannot be in the future')
  return s
}

function summarizeDevices(devices: Device[]) {
  const c: Record<string, number> = {}
  for (const d of devices) {
    const k = d.category === 'smoke_alarm' ? `smoke_alarm(${d.location.kind === 'unit' ? 'units' : 'common'})` : d.category
    c[k] = (c[k] ?? 0) + 1
  }
  return Object.entries(c).map(([k, v]) => `${k}: ${v}`).join(', ') || 'none'
}

/** Only plain user/assistant text turns from the browser; capped in size. */
function sanitizeMessages(raw: unknown): { role: 'user' | 'assistant'; content: string }[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }))
}

function json(body: unknown, status: number, headers: Record<string, string>) {
  return new Response(JSON.stringify(body), { status, headers })
}
