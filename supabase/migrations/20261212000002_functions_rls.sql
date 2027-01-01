-- Access control, triggers, and server-side logic.

-- ── Helper predicates (security definer so they can read profiles under RLS) ─
create or replace function public.is_active_user()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.active);
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.active and p.role = 'admin');
$$;

-- ── Invite-only sign-up ──────────────────────────────────────────────────────
-- Runs when Supabase Auth creates a user (e.g. first Google sign-in).
-- Raising an exception aborts the sign-up, so uninvited Google accounts never get in.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  inv public.invites%rowtype;
begin
  select * into inv from public.invites where email = lower(new.email);
  if not found then
    raise exception 'FINSPECTION_NOT_INVITED: % is not on the invite list', new.email;
  end if;

  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)),
    inv.role
  );
  update public.invites set accepted_at = now() where email = inv.email;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ── updated_at ───────────────────────────────────────────────────────────────
create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger devices_touch before update on public.devices
  for each row execute function public.touch_updated_at();
create trigger settings_touch before update on public.building_settings
  for each row execute function public.touch_updated_at();

-- ── Amendments must carry a reason ───────────────────────────────────────────
create or replace function public.require_amendment_reason()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.voided and not old.voided then
    return new; -- voiding is its own action (void_reason is enforced by a check constraint)
  end if;
  if new.amendment_reason is null or new.amendment_reason is not distinct from old.amendment_reason then
    raise exception 'An amendment reason is required to change a logged inspection';
  end if;
  new.amended_at := now();
  return new;
end;
$$;
create trigger inspection_rounds_amend before update on public.inspection_rounds
  for each row execute function public.require_amendment_reason();

-- ── Failed result → open deficiency task ─────────────────────────────────────
create or replace function public.create_deficiency_task()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  dev_label text;
  type_name text;
begin
  if new.outcome <> 'fail' then
    return new;
  end if;
  select d.label into dev_label from public.devices d where d.id = new.device_id;
  select t.name into type_name
    from public.inspection_rounds r join public.inspection_types t on t.id = r.inspection_type_id
   where r.id = new.round_id;
  insert into public.tasks (kind, title, device_id, source_result_id, due_date, notes, created_by)
  values ('deficiency', format('%s failed: %s', dev_label, type_name), new.device_id, new.id,
          (now() at time zone 'utc')::date + 7, new.note, auth.uid());
  return new;
end;
$$;
create trigger inspection_results_deficiency after insert on public.inspection_results
  for each row execute function public.create_deficiency_task();

-- ── Audit trail on every table that holds records ────────────────────────────
create or replace function public.audit_row()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_log (table_name, record_id, action, actor, old_data, new_data)
  values (
    tg_table_name,
    coalesce((case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'id', ''),
    tg_op,
    auth.uid(),
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end
  );
  return coalesce(new, old);
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'building_settings', 'profiles', 'invites', 'locations', 'devices', 'inspection_types',
    'inspection_rounds', 'inspection_results', 'maintenance_events',
    'extinguisher_tag_cycles', 'tasks'
  ] loop
    execute format(
      'create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row()',
      t || '_audit', t);
  end loop;
end $$;

-- ── Period maths ─────────────────────────────────────────────────────────────
-- Periods are aligned to anchor_month: monthly = calendar months; 6-monthly with
-- anchor 1 = Jan–Jun and Jul–Dec. Mirrors src/lib/schedule.ts (periodBounds).
create or replace function public.period_bounds(as_of date, freq int, anchor int, step int default 0)
returns table (period_start date, period_end date)
language sql immutable set search_path = '' as $$
  with m as (
    select (extract(year from as_of)::int * 12 + extract(month from as_of)::int - 1) - (anchor - 1) as months_since
  ), idx as (
    select floor(months_since::numeric / freq)::int + step as i from m
  ), s as (
    select (make_date(1, 1, 1) + make_interval(months => (anchor - 1) + i * freq - 12)) ::date as start_date from idx
  )
  select start_date, (start_date + make_interval(months => freq) - interval '1 day')::date from s;
$$;

-- Status of every active inspection type for the current and previous period.
create or replace function public.inspection_status(as_of date default (now() at time zone 'utc')::date)
returns table (
  inspection_type_id uuid,
  code text,
  name text,
  frequency_months int,
  lead_days int,
  period_start date,
  period_end date,
  applicable_count int,
  done_count int,
  prev_period_start date,
  prev_period_end date,
  prev_done_count int,
  last_performed_on date
)
language sql stable security invoker set search_path = '' as $$
  with t as (
    select it.*, cur.period_start as cs, cur.period_end as ce, prev.period_start as ps, prev.period_end as pe
      from public.inspection_types it
      cross join lateral public.period_bounds(as_of, it.frequency_months, it.anchor_month, 0) cur
      cross join lateral public.period_bounds(as_of, it.frequency_months, it.anchor_month, -1) prev
     where it.active
  ), applicable as (
    select t.id as type_id, d.id as device_id
      from t
      join public.devices d on d.status = 'active' and d.category = any (t.applies_to)
      join public.locations l on l.id = d.location_id
     where t.location_kinds is null or l.kind = any (t.location_kinds)
  ), tested as (
    -- a device counts as tested if it has a pass or fail (not "not accessible") in a non-voided round
    select r.inspection_type_id as type_id, res.device_id, r.performed_on
      from public.inspection_rounds r
      join public.inspection_results res on res.round_id = r.id
     where not r.voided and res.outcome <> 'not_accessible'
  )
  select
    t.id, t.code, t.name, t.frequency_months, t.lead_days,
    t.cs, t.ce,
    (select count(*) from applicable a where a.type_id = t.id)::int,
    (select count(distinct a.device_id) from applicable a
       join tested x on x.type_id = t.id and x.device_id = a.device_id and x.performed_on between t.cs and t.ce
      where a.type_id = t.id)::int,
    t.ps, t.pe,
    (select count(distinct a.device_id) from applicable a
       join tested x on x.type_id = t.id and x.device_id = a.device_id and x.performed_on between t.ps and t.pe
      where a.type_id = t.id)::int,
    (select max(r.performed_on) from public.inspection_rounds r where r.inspection_type_id = t.id and not r.voided)
  from t
  order by t.sort_order, t.name;
$$;

-- ── Atomic write helpers (security invoker → RLS still applies) ──────────────
-- Logs one round with one result per device. results: [{device_id, outcome, note}]
create or replace function public.log_inspection_round(
  p_inspection_type_id uuid,
  p_performed_on date,
  p_notes text,
  p_results jsonb,
  p_source public.entry_source default 'manual'
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  rid uuid;
  bad int;
begin
  if jsonb_typeof(p_results) <> 'array' or jsonb_array_length(p_results) = 0 then
    raise exception 'At least one device result is required';
  end if;

  -- every device must be active and covered by this inspection type
  select count(*) into bad
    from jsonb_to_recordset(p_results) as x(device_id uuid, outcome public.inspection_outcome, note text)
    left join public.devices d on d.id = x.device_id and d.status = 'active'
    left join public.locations l on l.id = d.location_id
    join public.inspection_types it on it.id = p_inspection_type_id
   where d.id is null
      or not (d.category = any (it.applies_to))
      or (it.location_kinds is not null and not (l.kind = any (it.location_kinds)));
  if bad > 0 then
    raise exception '% device(s) are not part of this inspection type', bad;
  end if;

  insert into public.inspection_rounds (inspection_type_id, performed_on, notes, source)
  values (p_inspection_type_id, p_performed_on, nullif(trim(p_notes), ''), p_source)
  returning id into rid;

  insert into public.inspection_results (round_id, device_id, outcome, note)
  select rid, x.device_id, coalesce(x.outcome, 'pass'), nullif(trim(x.note), '')
    from jsonb_to_recordset(p_results) as x(device_id uuid, outcome public.inspection_outcome, note text);

  return rid;
end;
$$;

-- Records the same maintenance event (e.g. battery change) for many devices.
create or replace function public.record_maintenance(
  p_device_ids uuid[],
  p_kind public.maintenance_kind,
  p_performed_on date,
  p_note text,
  p_source public.entry_source default 'manual'
) returns int
language plpgsql security invoker set search_path = '' as $$
declare n int;
begin
  if p_device_ids is null or cardinality(p_device_ids) = 0 then
    raise exception 'Select at least one device';
  end if;
  insert into public.maintenance_events (device_id, kind, performed_on, note, source)
  select d.id, p_kind, p_performed_on, nullif(trim(p_note), ''), p_source
    from public.devices d where d.id = any (p_device_ids);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Marks the open extinguisher tag cycle complete and starts the next one.
create or replace function public.renew_extinguisher_tags(
  p_new_start date,
  p_vendor text,
  p_notes text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  months int;
  nid uuid;
begin
  select tag_validity_months into months from public.building_settings where id = 1;
  update public.extinguisher_tag_cycles
     set status = 'completed', completed_on = p_new_start, completed_by = auth.uid()
   where status <> 'completed';
  insert into public.extinguisher_tag_cycles (tag_start, tag_expiry, vendor, notes)
  values (p_new_start, (p_new_start + make_interval(months => months))::date, nullif(trim(p_vendor), ''), nullif(trim(p_notes), ''))
  returning id into nid;
  return nid;
end;
$$;

-- ── Row Level Security ───────────────────────────────────────────────────────
alter table public.building_settings      enable row level security;
alter table public.profiles               enable row level security;
alter table public.invites                enable row level security;
alter table public.locations              enable row level security;
alter table public.devices                enable row level security;
alter table public.inspection_types       enable row level security;
alter table public.inspection_rounds      enable row level security;
alter table public.inspection_results     enable row level security;
alter table public.maintenance_events     enable row level security;
alter table public.extinguisher_tag_cycles enable row level security;
alter table public.tasks                  enable row level security;
alter table public.audit_log              enable row level security;

-- Nothing is readable by anonymous visitors: every policy targets "authenticated"
-- and additionally requires an active profile.

-- settings
create policy settings_read  on public.building_settings for select to authenticated using (public.is_active_user());
create policy settings_admin on public.building_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- profiles: everyone sees colleagues' names; only admins change roles / deactivate
create policy profiles_read  on public.profiles for select to authenticated using (public.is_active_user() or id = auth.uid());
create policy profiles_admin on public.profiles for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- invites: admins only
create policy invites_admin on public.invites for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- reference data: read for all active users, write for admins
create policy locations_read  on public.locations for select to authenticated using (public.is_active_user());
create policy locations_write on public.locations for all    to authenticated using (public.is_admin()) with check (public.is_admin());
create policy devices_read    on public.devices   for select to authenticated using (public.is_active_user());
create policy devices_write   on public.devices   for all    to authenticated using (public.is_admin()) with check (public.is_admin());
create policy types_read      on public.inspection_types for select to authenticated using (public.is_active_user());
create policy types_write     on public.inspection_types for all    to authenticated using (public.is_admin()) with check (public.is_admin());

-- logs: anyone active can add their own; only admins amend/void; nobody deletes
create policy rounds_read   on public.inspection_rounds for select to authenticated using (public.is_active_user());
create policy rounds_insert on public.inspection_rounds for insert to authenticated
  with check (public.is_active_user() and performed_by = auth.uid());
create policy rounds_amend  on public.inspection_rounds for update to authenticated using (public.is_admin()) with check (public.is_admin());

create policy results_read   on public.inspection_results for select to authenticated using (public.is_active_user());
create policy results_insert on public.inspection_results for insert to authenticated
  with check (public.is_active_user() and exists (
    select 1 from public.inspection_rounds r where r.id = round_id and r.performed_by = auth.uid()));
create policy results_amend  on public.inspection_results for update to authenticated using (public.is_admin()) with check (public.is_admin());

create policy maint_read   on public.maintenance_events for select to authenticated using (public.is_active_user());
create policy maint_insert on public.maintenance_events for insert to authenticated
  with check (public.is_active_user() and performed_by = auth.uid());
create policy maint_amend  on public.maintenance_events for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- tag cycles and tasks: any active user can act on them (call the company, close a deficiency)
create policy tags_read   on public.extinguisher_tag_cycles for select to authenticated using (public.is_active_user());
create policy tags_insert on public.extinguisher_tag_cycles for insert to authenticated with check (public.is_active_user());
create policy tags_update on public.extinguisher_tag_cycles for update to authenticated using (public.is_active_user()) with check (public.is_active_user());

create policy tasks_read   on public.tasks for select to authenticated using (public.is_active_user());
create policy tasks_insert on public.tasks for insert to authenticated with check (public.is_active_user());
create policy tasks_update on public.tasks for update to authenticated using (public.is_active_user()) with check (public.is_active_user());

-- audit log: admins read; rows are only written by the security-definer trigger
create policy audit_read on public.audit_log for select to authenticated using (public.is_admin());

-- Belt and braces: anon gets no table privileges at all.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated, service_role;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke execute on functions from public, anon;

-- ── Private storage bucket for photos and certificates ───────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attachments', 'attachments', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create policy attachments_read on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and public.is_active_user());
create policy attachments_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and public.is_active_user());
