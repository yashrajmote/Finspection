-- Finspection core schema
-- One building. Devices live in locations. Inspections are logged as "rounds"
-- (one sign-off session) with one result row per device.

-- ── Enums ────────────────────────────────────────────────────────────────────
create type public.user_role as enum ('admin', 'inspector');
create type public.location_kind as enum ('unit', 'hallway', 'common_area', 'stairwell', 'service_room', 'other');
create type public.device_category as enum ('smoke_alarm', 'fire_extinguisher', 'emergency_light', 'exit_sign');
create type public.device_status as enum ('active', 'retired');
create type public.inspection_outcome as enum ('pass', 'fail', 'not_accessible');
create type public.entry_source as enum ('manual', 'assistant');
create type public.maintenance_kind as enum ('battery_change', 'replacement', 'repair', 'service');
create type public.tag_cycle_status as enum ('active', 'renewal_called', 'completed');
create type public.task_kind as enum ('deficiency', 'tag_renewal', 'smoke_alarm_expiry', 'custom');
create type public.task_status as enum ('open', 'done');

-- ── Building settings (single row) ───────────────────────────────────────────
create table public.building_settings (
  id                        int primary key default 1 check (id = 1),
  name                      text not null default 'My Building',
  address                   text,
  tag_validity_months       int  not null default 13 check (tag_validity_months between 1 and 36),
  tag_alert_days            int  not null default 30 check (tag_alert_days between 1 and 180),
  smoke_alarm_life_years    int  not null default 10 check (smoke_alarm_life_years between 1 and 20),
  smoke_alarm_alert_months  int  not null default 6  check (smoke_alarm_alert_months between 0 and 24),
  battery_alert_months      int  not null default 12 check (battery_alert_months between 1 and 60),
  updated_at                timestamptz not null default now()
);
insert into public.building_settings (id) values (1);

-- ── People ───────────────────────────────────────────────────────────────────
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text not null unique,
  full_name   text,
  role        public.user_role not null default 'inspector',
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

-- Only emails listed here can create an account (checked by a trigger on auth.users).
create table public.invites (
  email        text primary key check (email = lower(email)),
  role         public.user_role not null default 'inspector',
  invited_by   uuid references public.profiles (id),
  created_at   timestamptz not null default now(),
  accepted_at  timestamptz
);

-- ── Places and devices ───────────────────────────────────────────────────────
create table public.locations (
  id           uuid primary key default gen_random_uuid(),
  name         text not null unique,
  kind         public.location_kind not null,
  floor        text,
  unit_number  text,
  sort_order   int not null default 0,
  notes        text,
  created_at   timestamptz not null default now()
);

create table public.devices (
  id                 uuid primary key default gen_random_uuid(),
  category           public.device_category not null,
  location_id        uuid not null references public.locations (id) on delete restrict,
  label              text not null unique,
  position           text,                 -- e.g. "ceiling by elevator"
  manufacture_date   date,                 -- smoke alarms: drives 10-year expiry alert
  install_date       date,
  extinguisher_type  text,                 -- e.g. "ABC dry chemical"
  extinguisher_size  text,                 -- e.g. "5 lb"
  status             public.device_status not null default 'active',
  notes              text,
  photo_path         text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index devices_category_idx on public.devices (category) where status = 'active';
create index devices_location_idx on public.devices (location_id);

-- ── Inspection rules (data, not code) ────────────────────────────────────────
create table public.inspection_types (
  id                uuid primary key default gen_random_uuid(),
  code              text not null unique,
  name              text not null,
  description       text,                                -- checklist / how-to
  applies_to        public.device_category[] not null check (cardinality(applies_to) > 0),
  location_kinds    public.location_kind[],              -- null = any location
  frequency_months  int not null check (frequency_months in (1, 2, 3, 4, 6, 12)),
  anchor_month      int not null default 1 check (anchor_month between 1 and 12),
  duration_minutes  int check (duration_minutes > 0),
  lead_days         int not null default 7 check (lead_days between 0 and 90),
  active            boolean not null default true,
  sort_order        int not null default 0,
  created_at        timestamptz not null default now()
);

-- ── Logs ─────────────────────────────────────────────────────────────────────
create table public.inspection_rounds (
  id                  uuid primary key default gen_random_uuid(),
  inspection_type_id  uuid not null references public.inspection_types (id) on delete restrict,
  performed_on        date not null check (performed_on <= (now() at time zone 'utc')::date + 1),
  performed_by        uuid not null default auth.uid() references public.profiles (id),
  notes               text,
  source              public.entry_source not null default 'manual',
  voided              boolean not null default false,
  void_reason         text,
  amended_at          timestamptz,
  amendment_reason    text,
  created_at          timestamptz not null default now(),
  check (not voided or void_reason is not null)
);
create index inspection_rounds_type_date_idx on public.inspection_rounds (inspection_type_id, performed_on);

create table public.inspection_results (
  id         uuid primary key default gen_random_uuid(),
  round_id   uuid not null references public.inspection_rounds (id) on delete restrict,
  device_id  uuid not null references public.devices (id) on delete restrict,
  outcome    public.inspection_outcome not null default 'pass',
  note       text,
  unique (round_id, device_id)
);
create index inspection_results_device_idx on public.inspection_results (device_id);

create table public.maintenance_events (
  id               uuid primary key default gen_random_uuid(),
  device_id        uuid not null references public.devices (id) on delete restrict,
  kind             public.maintenance_kind not null,
  performed_on     date not null check (performed_on <= (now() at time zone 'utc')::date + 1),
  performed_by     uuid not null default auth.uid() references public.profiles (id),
  note             text,
  attachment_path  text,               -- e.g. contractor certificate PDF
  source           public.entry_source not null default 'manual',
  voided           boolean not null default false,
  void_reason      text,
  created_at       timestamptz not null default now(),
  check (not voided or void_reason is not null)
);
create index maintenance_events_device_idx on public.maintenance_events (device_id, kind, performed_on desc);

-- Extinguisher tags last ~13 months; one open cycle at a time.
create table public.extinguisher_tag_cycles (
  id            uuid primary key default gen_random_uuid(),
  tag_start     date not null,
  tag_expiry    date not null,
  vendor        text,
  status        public.tag_cycle_status not null default 'active',
  called_on     date,
  notes         text,
  completed_on  date,
  completed_by  uuid references public.profiles (id),
  created_by    uuid default auth.uid() references public.profiles (id),
  created_at    timestamptz not null default now(),
  check (tag_expiry > tag_start)
);
create unique index one_open_tag_cycle on public.extinguisher_tag_cycles ((status <> 'completed')) where status <> 'completed';

-- Follow-up actions (deficiencies etc.)
create table public.tasks (
  id                uuid primary key default gen_random_uuid(),
  kind              public.task_kind not null,
  title             text not null,
  device_id         uuid references public.devices (id) on delete restrict,
  source_result_id  uuid unique references public.inspection_results (id) on delete restrict,
  due_date          date,
  status            public.task_status not null default 'open',
  notes             text,
  created_by        uuid default auth.uid() references public.profiles (id),
  created_at        timestamptz not null default now(),
  closed_by         uuid references public.profiles (id),
  closed_at         timestamptz,
  resolution        text
);
create index tasks_open_idx on public.tasks (status, due_date);

-- ── Audit log ────────────────────────────────────────────────────────────────
create table public.audit_log (
  id          bigint generated always as identity primary key,
  table_name  text not null,
  record_id   text,
  action      text not null,
  actor       uuid,
  at          timestamptz not null default now(),
  old_data    jsonb,
  new_data    jsonb
);
create index audit_log_at_idx on public.audit_log (at desc);
