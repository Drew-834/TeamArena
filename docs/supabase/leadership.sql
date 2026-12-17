-- Apply once after access.sql and approved-actions.sql. Load reports privately,
-- never in this repository. The browser cannot update the source reports.
create table teamarena.leadership_reports (
  report_date date primary key,
  report jsonb not null,
  created_at timestamptz not null default now(),
  constraint report_structure check (
    report ?& array['date','store','count','table','board']
    and (report->>'date')::date = report_date
    and jsonb_typeof(report->'date') = 'string'
    and jsonb_typeof(report->'store') = 'string'
    and jsonb_typeof(report->'table') = 'string'
    and jsonb_typeof(report->'count') = 'number'
    and (report->>'count')::integer between 1 and 300
    and jsonb_typeof(report->'board') = 'array'
    and jsonb_array_length(report->'board') = 4
  )
);
alter table teamarena.leadership_reports enable row level security;
revoke all on teamarena.leadership_reports from public, anon, authenticated;
grant select on teamarena.leadership_reports to authenticated;
create policy leadership_read on teamarena.leadership_reports for select to authenticated
  using ((select teamarena.my_access()) in ('admin','owner'));

create function public.leadership_report() returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  latest jsonb;
  history jsonb;
begin
  if coalesce(teamarena.my_access(),'') not in ('owner','admin') then
    raise insufficient_privilege;
  end if;
  select report into latest from teamarena.leadership_reports order by report_date desc limit 1;
  if latest is null then return null; end if;
  -- Reconstruct the historical comparison from the original metric period.
  select jsonb_agg(jsonb_build_object(
    'sourceId',m.id,'name',btrim(m.name),'former',btrim(m.department),
    'company',m.company_rank,'values',scores.kpis
  ) order by m.id) into history
  from teamarena.team_members m left join (
    select team_member_id,jsonb_object_agg(metric_key,value) kpis
    from teamarena.metric_records where period='2026-05-03'
      and metric_key in ('RPH','AppEff','PMEff','WarrantyAttach','Surveys','PCBasket','HTBasket','Office','ServAttach')
    group by team_member_id
  ) scores on scores.team_member_id=m.id;
  return jsonb_build_object('current',latest,'history',coalesce(history,'[]'::jsonb));
end;
$$;
revoke all on function public.leadership_report() from public, anon, authenticated;
grant execute on function public.leadership_report() to authenticated;
