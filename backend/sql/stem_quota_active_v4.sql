-- Scoped quota for the Modal separator. No service-role key leaves Supabase.
-- After applying this migration, provision the singleton with the SHA256
-- fingerprint of the random Modal-only token and the agreed audio limits.
begin;
create schema if not exists private;
create table if not exists private.stem_budget_v4 (
  month date not null, member uuid not null,
  audio_ms bigint not null check (audio_ms >= 0),
  primary key(month,member)
);
create table if not exists private.stem_quota_config_v4 (
  singleton boolean primary key default true check(singleton),
  key_hash bytea not null check(octet_length(key_hash)=32),
  member_limit_ms bigint not null check(member_limit_ms>0),
  workspace_limit_ms bigint not null check(workspace_limit_ms>=member_limit_ms)
);
alter table private.stem_budget_v4 enable row level security;
alter table private.stem_quota_config_v4 enable row level security;
revoke all on private.stem_budget_v4, private.stem_quota_config_v4 from public, anon, authenticated;

create or replace function private.stem_quota_key_valid_v4()
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from private.stem_quota_config_v4 c
    where c.singleton and c.key_hash=pg_catalog.sha256(pg_catalog.convert_to(
      coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'x-ondes-quota-key',''),'UTF8'))
  );
$$;
revoke all on function private.stem_quota_key_valid_v4() from public, anon, authenticated, service_role;

-- Read-only credential connectivity test, no data about members or spending.
create or replace function public.stem_quota_ready_v4()
returns boolean language sql stable security definer set search_path='' as $$
  select private.stem_quota_key_valid_v4();
$$;
revoke all on function public.stem_quota_ready_v4() from public, anon, authenticated, service_role;
grant execute on function public.stem_quota_ready_v4() to anon, authenticated;

create or replace function public.reserve_stem_quota_v4(p_audio_ms integer)
returns text language plpgsql security definer set search_path='' as $$
declare
  m date := date_trunc('month',now() at time zone 'UTC')::date;
  u uuid := auth.uid();
  personal bigint; total bigint;
  member_cap bigint; workspace_cap bigint;
begin
  if u is null or p_audio_ms is null or p_audio_ms not between 1 and 30000
     or not private.stem_quota_key_valid_v4()
     or coalesce(public.my_access()->>'active','false')<>'true'
     then return 'denied'; end if;
  -- Single transaction across both caps, even if Modal is redeployed concurrently.
  perform pg_catalog.pg_advisory_xact_lock(41283,4);
  select member_limit_ms,workspace_limit_ms into member_cap,workspace_cap from private.stem_quota_config_v4 where singleton;
  if member_cap is null or workspace_cap is null then return 'denied'; end if;
  select coalesce(sum(audio_ms),0) into total from private.stem_budget_v4 where month=m;
  select coalesce(sum(audio_ms),0) into personal from private.stem_budget_v4 where month=m and member=u;
  if personal+p_audio_ms>member_cap or total+p_audio_ms>workspace_cap then return 'quota'; end if;
  insert into private.stem_budget_v4(month,member,audio_ms) values(m,u,p_audio_ms)
    on conflict(month,member) do update set audio_ms=stem_budget_v4.audio_ms+excluded.audio_ms;
  return 'ok';
end $$;
revoke all on function public.reserve_stem_quota_v4(integer) from public, anon, authenticated, service_role;
grant execute on function public.reserve_stem_quota_v4(integer) to authenticated;
notify pgrst,'reload schema';
commit;
