-- One kind of user. Anyone who is invited, has confirmed their email and is not
-- switched off can do everything, except delete or silently rewrite inspection records.

-- ── Who counts as a user ─────────────────────────────────────────────────────
create or replace function public.is_active_user()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
      join auth.users u on u.id = p.id
     where p.id = auth.uid() and p.active and u.email_confirmed_at is not null);
$$;

-- ── Replace the admin-only rules ─────────────────────────────────────────────
drop policy settings_admin  on public.building_settings;
drop policy profiles_admin  on public.profiles;
drop policy invites_admin   on public.invites;
drop policy locations_write on public.locations;
drop policy devices_write   on public.devices;
drop policy types_write     on public.inspection_types;
drop policy rounds_amend    on public.inspection_rounds;
drop policy results_amend   on public.inspection_results;
drop policy maint_amend     on public.maintenance_events;
drop policy audit_read      on public.audit_log;

create policy settings_update on public.building_settings for update to authenticated using (public.is_active_user()) with check (public.is_active_user());
create policy profiles_update on public.profiles for update to authenticated using (public.is_active_user()) with check (public.is_active_user());
create policy invites_all     on public.invites for all to authenticated using (public.is_active_user()) with check (public.is_active_user());
create policy locations_write on public.locations for all to authenticated using (public.is_active_user()) with check (public.is_active_user());
create policy devices_write   on public.devices for all to authenticated using (public.is_active_user()) with check (public.is_active_user());
create policy types_write     on public.inspection_types for all to authenticated using (public.is_active_user()) with check (public.is_active_user());
create policy rounds_amend    on public.inspection_rounds for update to authenticated using (public.is_active_user()) with check (public.is_active_user());
create policy audit_read      on public.audit_log for select to authenticated using (public.is_active_user());

drop function public.is_admin();

-- With everyone able to amend, limit updates to the columns the app actually changes,
-- so who did a test, which test it was and its results can't be rewritten.
revoke update on public.profiles, public.inspection_rounds, public.inspection_results, public.maintenance_events from authenticated;
grant update (full_name, active) on public.profiles to authenticated;
grant update (performed_on, notes, voided, void_reason, amendment_reason) on public.inspection_rounds to authenticated;

-- Nobody can switch off their own account (so the last person can't lock everyone out),
-- or rename someone else (names appear on past inspections and reports).
create or replace function public.guard_profile_update()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.id = auth.uid() and old.active and not new.active then
    raise exception 'You cannot remove your own access';
  end if;
  if new.id <> auth.uid() and new.full_name is distinct from old.full_name then
    raise exception 'Only that person can change their name';
  end if;
  return new;
end;
$$;
create trigger profiles_guard before update on public.profiles
  for each row execute function public.guard_profile_update();

-- ── Invite + emailed code ────────────────────────────────────────────────────
-- Sign-up is refused unless the email is invited. The profile (which grants access)
-- is only created once the email has been confirmed with the code.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  inv public.invites%rowtype;
begin
  select * into inv from public.invites where email = lower(new.email);
  if not found then
    if tg_op = 'INSERT' then
      raise exception 'FINSPECTION_NOT_INVITED: % is not on the invite list', new.email;
    end if;
    return new; -- invite withdrawn before the code was entered: no profile, no access
  end if;

  if new.email_confirmed_at is null then
    return new;
  end if;

  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    lower(new.email),
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  update public.invites set accepted_at = coalesce(accepted_at, now()) where email = inv.email;
  return new;
end;
$$;

create trigger on_auth_user_confirmed
  after update of email_confirmed_at on auth.users
  for each row when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function public.handle_new_user();

-- ── Remove roles ─────────────────────────────────────────────────────────────
alter table public.profiles drop column role;
alter table public.invites  drop column role;
drop type public.user_role;

-- ── Keep-alive ───────────────────────────────────────────────────────────────
-- A scheduled job calls this so the Free-plan project sees real database activity.
-- It reads one row and returns only the time, so it is safe to call without signing in.
create or replace function public.ping()
returns timestamptz language sql stable security definer set search_path = '' as $$
  select now() from public.building_settings where id = 1;
$$;
revoke execute on function public.ping() from public;
grant execute on function public.ping() to anon, authenticated, service_role;

-- Functions created above inherit the project's defaults; keep them away from visitors.
revoke execute on function public.guard_profile_update() from public, anon;
