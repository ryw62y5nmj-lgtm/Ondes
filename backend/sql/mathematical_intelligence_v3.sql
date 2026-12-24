create view public.musical_signatures_v3 with (security_invoker=true) as
select user_id,fingerprint,version as source_version,updated_at,jsonb_build_object('version',3,'durationSec',payload#>'{analysis,durationSec}','bpm',payload#>'{analysis,grid,beatBPM}','key',payload#>'{analysis,key,camelot}','beats',payload#>'{analysis,grid,beats}','downbeats',payload#>'{analysis,grid,downbeats}','activity',payload#>'{analysis,perBar,activity}','lowActivity',payload#>'{analysis,perBar,lowActivity}','lufs',payload#>'{analysis,perBar,barLUFS}','phrase',payload#>'{analysis,perBar,phraseStrength}') as signature from public.track_analyses;
revoke all on public.musical_signatures_v3 from public,anon,authenticated;
grant select on public.musical_signatures_v3 to authenticated;
create view public.learning_statistics_v3 with (security_invoker=true) as
select user_id,ctx,tech,count(*) as observations,count(*) filter(where kind='mesure' and passed is true) as successes,count(*) filter(where kind='mesure' and passed is not null) as measured,avg(v) filter(where kind='avis') as rating,avg(v) filter(where kind='auto') as automatic_rating from public.learning_events group by user_id,ctx,tech;
revoke all on public.learning_statistics_v3 from public,anon,authenticated;
grant select on public.learning_statistics_v3 to authenticated;