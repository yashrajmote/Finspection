-- State table access explicitly instead of relying on the project's default grants
-- (hosted projects may not grant Data API access to new tables automatically).
-- Row Level Security still decides which rows each person can see or change.
revoke all on all tables in schema public from anon, authenticated;

grant select, insert, update on all tables in schema public to authenticated;
-- Only setup data can be deleted (admins, per RLS). Inspection records never can.
grant delete on public.invites, public.locations, public.devices, public.inspection_types to authenticated;
-- The audit log is written by triggers only.
revoke insert, update on public.audit_log from authenticated;

grant all on all tables in schema public to service_role;
