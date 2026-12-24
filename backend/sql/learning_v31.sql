alter table public.learning_events add column if not exists dominance_profile smallint check (dominance_profile between 0 and 2);
create index if not exists payments_user_id_idx on public.payments(user_id);
create or replace view public.curve_statistics_v31 with (security_invoker=true) as select user_id,ctx,tech,dominance_profile,count(*) as n,count(*) filter(where passed is true) as ok from public.learning_events where kind='mesure' and dominance_profile is not null group by user_id,ctx,tech,dominance_profile;
revoke all on public.curve_statistics_v31 from public,anon,authenticated;
grant select on public.curve_statistics_v31 to authenticated;
create or replace function public.shared_model() returns table(ctx text,tech text,users integer,score real) language sql stable security definer set search_path to '' as $$
with per_user as (select e.user_id,e.ctx,e.tech,avg(case when e.v>0 then 1.0 else -1.5 end) filter(where e.kind='avis') a,avg(case when e.v>0 then 1.0 else -1.5 end) filter(where e.kind='auto') au,case when count(*) filter(where e.kind='mesure')>=3 then 2*(avg(case when e.passed then 1.0 else 0.0 end) filter(where e.kind='mesure')-.5) end m from public.learning_events e where e.created_at>now()-interval '180 days' and e.user_id<>(select auth.uid()) group by e.user_id,e.ctx,e.tech)
select p.ctx,p.tech,count(*)::int,avg(coalesce(p.a,0)+.5*coalesce(p.au,0)+.5*coalesce(p.m,0))::real from per_user p where private.has_access((select auth.uid())) group by p.ctx,p.tech having count(*)>=3
$$;
revoke execute on function public.shared_model() from public,anon;
grant execute on function public.shared_model() to authenticated;