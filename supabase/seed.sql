-- SAMPLE DATA for the local database only (loaded by `supabase db reset`).
-- `supabase db push` does not run this file, so none of it reaches the real project.
-- Local test account: choose "Create account", use test@example.test with the password
-- local-test-only (a throwaway that only exists on this computer), then read the code at
-- http://localhost:55324
insert into public.invites (email) values ('test@example.test') on conflict do nothing;

insert into public.locations (name, kind, floor, unit_number, sort_order) values
  ('Lobby', 'common_area', '1', null, 1),
  ('1st floor hallway', 'hallway', '1', null, 2),
  ('2nd floor hallway', 'hallway', '2', null, 3),
  ('Unit 101', 'unit', '1', '101', 10),
  ('Unit 102', 'unit', '1', '102', 11),
  ('Unit 201', 'unit', '2', '201', 20),
  ('Unit 202', 'unit', '2', '202', 21),
  ('Electrical room', 'service_room', 'B', null, 30);

insert into public.devices (category, location_id, label, position, manufacture_date)
select 'smoke_alarm', id, 'SA-' || coalesce(unit_number, replace(name, ' ', '-')), 'Ceiling', date '2019-06-01'
  from public.locations where kind in ('unit', 'hallway', 'common_area');

insert into public.devices (category, location_id, label, position, extinguisher_type, extinguisher_size)
select 'fire_extinguisher', id, 'FE-' || floor, 'By stairwell door', 'ABC dry chemical', '5 lb'
  from public.locations where kind = 'hallway';

insert into public.devices (category, location_id, label, position)
select 'exit_sign', id, 'EXIT-' || floor, 'Above stairwell door' from public.locations where kind = 'hallway';

insert into public.devices (category, location_id, label, position)
select 'emergency_light', id, 'EL-' || floor, 'Hallway ceiling' from public.locations where kind = 'hallway';

insert into public.extinguisher_tag_cycles (tag_start, tag_expiry, vendor)
values (date '2026-01-10', date '2027-02-10', 'ABC Fire Protection');
