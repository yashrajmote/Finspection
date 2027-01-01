-- Simple per-user rate limit for the AI assistant Edge Function.
create table public.assistant_requests (
  id       bigint generated always as identity primary key,
  user_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  at       timestamptz not null default now()
);
create index assistant_requests_user_at on public.assistant_requests (user_id, at desc);

alter table public.assistant_requests enable row level security;
create policy assistant_requests_own_insert on public.assistant_requests for insert to authenticated
  with check (public.is_active_user() and user_id = auth.uid());
create policy assistant_requests_own_read on public.assistant_requests for select to authenticated
  using (user_id = auth.uid());
revoke all on public.assistant_requests from anon;
