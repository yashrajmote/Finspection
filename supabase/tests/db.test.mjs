import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
// Runs every migration + seed in an in-memory Postgres (PGlite) with minimal Supabase stubs,
// then checks access rules and core logic. Usage: npm run test:db
const root = new URL('../..', import.meta.url).pathname
const db = new PGlite()
const stub = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema storage;
grant usage on schema public, auth, storage to anon, authenticated, service_role;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
-- mimic Supabase default grants
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`
await db.exec(stub)
for (const f of readdirSync(`${root}/supabase/migrations`).sort()) {
  try { await db.exec(readFileSync(`${root}/supabase/migrations/${f}`, 'utf8')); console.log('migrated', f) }
  catch (e) { console.error('FAILED', f, e.message); process.exit(1) }
}
await db.exec(readFileSync(`${root}/supabase/seed.sql`, 'utf8')); console.log('seeded')

let pass = 0, fail = 0
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓', msg) } else { fail++; console.log('  ✗', msg) } }
const expectErr = async (fn, re, msg) => { try { await fn(); ok(false, msg + ' (no error)') } catch (e) { ok(re.test(e.message), `${msg} → ${e.message.slice(0, 90)}`) } }

// sign-up
await expectErr(() => db.query(`insert into auth.users (email) values ('stranger@evil.test')`), /NOT_INVITED/, 'uninvited sign-up rejected')
const admin = (await db.query(`insert into auth.users (email, raw_user_meta_data) values ('Admin@example.test', '{"full_name":"Alex Admin"}') returning id`)).rows[0].id
const insp = (await db.query(`insert into auth.users (email) values ('inspector@example.test') returning id`)).rows[0].id
const p = (await db.query(`select role, full_name from public.profiles where id = $1`, [admin])).rows[0]
ok(p.role === 'admin' && p.full_name === 'Alex Admin', 'invited admin gets admin profile')

const as = async (uid, fn) => {
  await db.exec(`set role authenticated`)
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid ?? ''])
  try { return await fn() } finally { await db.exec(`reset role`); await db.query(`select set_config('request.jwt.claim.sub', '', false)`) }
}

// anon
await db.exec('set role anon')
await expectErr(() => db.query('select * from public.devices'), /permission denied/, 'anon cannot read devices')
await expectErr(() => db.query(`select * from public.inspection_status('2026-12-12')`), /permission denied/, 'anon cannot call functions')
await db.exec('reset role')

// authenticated but no profile (e.g. deleted user)
const ghostCount = await as('00000000-0000-0000-0000-000000000001', () => db.query('select count(*)::int c from public.devices'))
ok(ghostCount.rows[0].c === 0, 'signed-in user without active profile sees no devices')

const devCount = await as(insp, () => db.query('select count(*)::int c from public.devices'))
ok(devCount.rows[0].c > 0, `inspector can read devices (${devCount.rows[0].c})`)
await expectErr(() => as(insp, () => db.query(`insert into public.devices (category, location_id, label) select 'exit_sign', id, 'X-NEW' from public.locations limit 1`)), /row-level security/, 'inspector cannot add devices')
const adminIns = await as(admin, () => db.query(`insert into public.devices (category, location_id, label) select 'exit_sign', id, 'X-NEW' from public.locations limit 1 returning id`))
ok(adminIns.rows.length === 1, 'admin can add devices')

// status before
const st0 = await as(insp, () => db.query(`select code, applicable_count, done_count, period_start::text, period_end::text from public.inspection_status('2026-12-12') order by code`))

ok(st0.rows.find((r) => r.code === 'SA_UNIT_SEMI').period_start === '2026-07-01', 'in-suite period is Jul–Dec')

// log round as inspector
const ext = (await db.query(`select id from public.inspection_types where code='EXT_MONTHLY'`)).rows[0].id
const exts = (await db.query(`select id, label from public.devices where category='fire_extinguisher'`)).rows
const results = JSON.stringify(exts.map((d, i) => ({ device_id: d.id, outcome: i === 0 ? 'fail' : 'pass', note: i === 0 ? 'gauge in red' : null })))
const rid = (await as(insp, () => db.query(`select public.log_inspection_round($1, '2026-12-12', 'all done', $2::jsonb, 'manual') as id`, [ext, results]))).rows[0].id
ok(!!rid, 'inspector logs extinguisher round in one call')
const st1 = await as(insp, () => db.query(`select done_count, applicable_count from public.inspection_status('2026-12-12') where code='EXT_MONTHLY'`))
ok(st1.rows[0].done_count === st1.rows[0].applicable_count, `status shows extinguishers done ${st1.rows[0].done_count}/${st1.rows[0].applicable_count}`)
const task = await as(insp, () => db.query(`select title, notes, status from public.tasks`))
ok(task.rows.length === 1 && task.rows[0].notes === 'gauge in red', `failed result opened a deficiency task: "${task.rows[0]?.title}"`)

// wrong device for type
const smoke = (await db.query(`select id from public.devices where category='smoke_alarm' limit 1`)).rows[0].id
await expectErr(() => as(insp, () => db.query(`select public.log_inspection_round($1, '2026-12-12', null, $2::jsonb)`, [ext, JSON.stringify([{ device_id: smoke }])])), /not part of this inspection type/, 'smoke alarm rejected for extinguisher round')
await expectErr(() => as(insp, () => db.query(`select public.log_inspection_round($1, '2030-01-01', null, $2::jsonb)`, [ext, JSON.stringify([{ device_id: exts[0].id }])])), /check constraint/, 'future date rejected')

// inspector cannot amend / delete
const upd = await as(insp, () => db.query(`update public.inspection_rounds set notes='changed', amendment_reason='x' where id=$1 returning id`, [rid]))
ok(upd.rows.length === 0, 'inspector cannot amend a logged round')
await expectErr(() => as(insp, () => db.query(`delete from public.inspection_rounds where id=$1`, [rid])), /permission denied/, 'inspector cannot delete a logged round')
await expectErr(() => as(admin, () => db.query(`delete from public.inspection_rounds where id=$1`, [rid])), /permission denied/, 'even admin cannot delete a logged round')
await expectErr(() => as(admin, () => db.query(`update public.inspection_rounds set notes='changed' where id=$1`, [rid])), /amendment reason/, 'admin amendment without reason rejected')
const am = await as(admin, () => db.query(`update public.inspection_rounds set notes='changed', amendment_reason='typo' where id=$1 returning amended_at`, [rid]))
ok(am.rows[0]?.amended_at, 'admin amends with reason')
const vd = await as(admin, () => db.query(`update public.inspection_rounds set voided=true, void_reason='duplicate' where id=$1 returning id`, [rid]))
ok(vd.rows.length === 1, 'admin voids with reason')
const st2 = await as(insp, () => db.query(`select done_count from public.inspection_status('2026-12-12') where code='EXT_MONTHLY'`))
ok(st2.rows[0].done_count === 0, 'voided round no longer counts')

// maintenance
const n = await as(insp, () => db.query(`select public.record_maintenance(array(select id from public.devices where category='smoke_alarm'), 'battery_change', '2026-12-10', '9V', 'assistant') n`))
ok(n.rows[0].n > 0, `battery change recorded for ${n.rows[0].n} smoke alarms`)

// tag cycle
await as(insp, () => db.query(`select public.renew_extinguisher_tags('2026-12-12', 'ABC Fire', 'new tags')`))
const cyc = (await db.query(`select status, tag_expiry::text from public.extinguisher_tag_cycles order by tag_start`)).rows
ok(cyc.length === 2 && cyc[0].status === 'completed' && cyc[1].tag_expiry === '2028-01-12', `tag renewal: ${JSON.stringify(cyc)}`)
await expectErr(() => db.query(`insert into public.extinguisher_tag_cycles (tag_start, tag_expiry) values ('2026-12-01','2027-12-01')`), /one_open_tag_cycle|duplicate/, 'only one open tag cycle allowed')

// audit
const audit = await as(admin, () => db.query(`select count(*)::int c from public.audit_log`))
ok(audit.rows[0].c > 10, `audit log has ${audit.rows[0].c} rows (admin can read)`)
const auditI = await as(insp, () => db.query(`select count(*)::int c from public.audit_log`))
ok(auditI.rows[0].c === 0, 'inspector cannot read audit log')

// deactivate inspector
await as(admin, () => db.query(`update public.profiles set active=false where id=$1`, [insp]))
const after = await as(insp, () => db.query('select count(*)::int c from public.devices'))
ok(after.rows[0].c === 0, 'deactivated user loses access immediately')

// period_bounds parity with TS
const pb = (await db.query(`select period_start::text s, period_end::text e from public.period_bounds('2026-12-12', 6, 3)`)).rows[0]
ok(pb.s === '2026-09-01' && pb.e === '2027-02-28', 'period_bounds(2026-12-12, 6, anchor Mar) = Sep–Feb')
const pb2 = (await db.query(`select period_start::text s, period_end::text e from public.period_bounds('2026-01-05', 1, 1, -1)`)).rows[0]
ok(pb2.s === '2025-12-01' && pb2.e === '2025-12-31', 'previous monthly period crosses the year')

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
