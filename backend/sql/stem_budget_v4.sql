-- Optional deployment prerequisite: service-role-only reservation before GPU.
-- No raw audio, no title identifiers, no browser privileges.
begin;
create schema if not exists private;
create table if not exists private.stem_budget_v4 (
  month date not null,
  member uuid not null,
  audio_ms bigint not null check (audio_ms >= 0),
  primary key(month,member)
);
alter table private.stem_budget_v4 enable row level security;
revoke all on private.stem_budget_v4 from public, anon, authenticated;
create or replace function public.reserve_stem_budget_v4(
  p_member uuid,p_audio_ms integer,p_member_limit_ms bigint,p_workspace_limit_ms bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  m date := date_trunc('month',now() at time zone 'UTC')::date;
  personal bigint;
  total bigint;
begin
  if p_member is null or p_audio_ms is null or p_audio_ms not between 1 and 30000
    or p_member_limit_ms is null or p_member_limit_ms <= 0
    or p_workspace_limit_ms is null or p_workspace_limit_ms <= 0 then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(41283, 4);
  select coalesce(sum(audio_ms),0) into total from private.stem_budget_v4 where month=m;
  select coalesce(sum(audio_ms),0) into personal from private.stem_budget_v4 where month=m and member=p_member;
  if personal+p_audio_ms>p_member_limit_ms or total+p_audio_ms>p_workspace_limit_ms then return false; end if;
  insert into private.stem_budget_v4(month,member,audio_ms) values(m,p_member,p_audio_ms)
    on conflict(month,member) do update set audio_ms=stem_budget_v4.audio_ms+excluded.audio_ms;
  return true;
end $$;
revoke all on function public.reserve_stem_budget_v4(uuid,integer,bigint,bigint) from public, anon, authenticated;
grant execute on function public.reserve_stem_budget_v4(uuid,integer,bigint,bigint) to service_role;
commit;
