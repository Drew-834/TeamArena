grant select on teamarena.team_members, teamarena.metric_records, teamarena.pod_snapshots to authenticated;
create policy roster_approved on teamarena.team_members for select to authenticated using ((select teamarena.my_access()) in ('advisor','admin','owner'));
create policy metrics_approved on teamarena.metric_records for select to authenticated using ((select teamarena.my_access()) in ('advisor','admin','owner'));
create policy snapshots_approved on teamarena.pod_snapshots for select to authenticated using ((select teamarena.my_access()) in ('advisor','admin','owner'));
grant insert(name,department,role,avatar_url,total_experience,company_rank,rph_goal,app_eff_goal,pm_eff_goal,warranty_attach_goal,acc_attach_goal),
      update(name,department,role,avatar_url,total_experience,company_rank,rph_goal,app_eff_goal,pm_eff_goal,warranty_attach_goal,acc_attach_goal)
      on teamarena.team_members to authenticated;
grant insert,delete on teamarena.metric_records to authenticated;
grant insert(pod_name,snapshot_date,label,json_data) on teamarena.pod_snapshots to authenticated;
create policy roster_add_admin on teamarena.team_members for insert to authenticated with check ((select teamarena.my_access()) in ('admin','owner'));
create policy roster_edit_admin on teamarena.team_members for update to authenticated using ((select teamarena.my_access()) in ('admin','owner')) with check ((select teamarena.my_access()) in ('admin','owner'));
create policy metric_add_admin on teamarena.metric_records for insert to authenticated with check ((select teamarena.my_access()) in ('admin','owner'));
create policy metric_replace_admin on teamarena.metric_records for delete to authenticated using ((select teamarena.my_access()) in ('admin','owner'));
create policy snapshot_add_admin on teamarena.pod_snapshots for insert to authenticated with check ((select teamarena.my_access()) in ('admin','owner'));
-- The caller's approved membership and row policies apply on every query.
create function public.arena(action text, args jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
    level_name text := teamarena.my_access();
    member integer := (args->>'id')::integer;
    bucket text := args->>'period';
    result jsonb;
begin
    if action = 'session' then
        return jsonb_build_object('role',coalesce(level_name,'pending'));
    end if;
    if level_name is null or level_name not in ('advisor','admin','owner') then
        raise insufficient_privilege;
    end if;
    if action = 'members' then
        with latest as (
          select r.period from teamarena.metric_records r
          join teamarena.team_members m on m.id=r.team_member_id
          where args->>'department' is null or m.department=args->>'department'
          order by case
            when r.period ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then r.period::date
            when r.period ~* '^(Mid|EOM)-[A-Za-z]{3} [0-9]{4}$' then
              to_date('01-'||substr(r.period,5),'DD-Mon YYYY') +
              (case when lower(left(r.period,3))='mid' then interval '14 days' else interval '1 month -1 day' end)
          end desc nulls last limit 1
        )
        select jsonb_agg(jsonb_build_object(
           'id',m.id,'name',m.name,'department',m.department,'role',m.role,'avatarUrl',m.avatar_url,
           'totalExperience',m.total_experience,'companyRank',m.company_rank,'rphGoal',m.rph_goal,
           'appEffGoal',m.app_eff_goal,'pmEffGoal',m.pm_eff_goal,'warrantyAttachGoal',m.warranty_attach_goal,
           'accAttachGoal',m.acc_attach_goal,'metricRecords',coalesce((
             select jsonb_agg(jsonb_build_object('teamMemberId',r.team_member_id,'period',r.period,'metricKey',r.metric_key,'value',r.value))
             from teamarena.metric_records r where r.team_member_id=m.id and r.period=(select period from latest)
           ),'[]'::jsonb)
        ) order by m.id) into result from teamarena.team_members m
        where (member is null or m.id=member) and (args->>'department' is null or m.department=args->>'department');
    elsif action = 'metrics' then
        select jsonb_agg(jsonb_build_object('teamMemberId',r.team_member_id,'period',r.period,'metricKey',r.metric_key,'value',r.value)
                         order by r.team_member_id,r.period,r.metric_key)
        into result from teamarena.metric_records r
        where (member is null or r.team_member_id=member) and (bucket is null or r.period=bucket);
    elsif action = 'snapshots' then
        select jsonb_agg(jsonb_build_object('id',s.id,'podName',s.pod_name,'label',s.label,'snapshotDate',s.snapshot_date,'jsonData',s.json_data)
                         order by s.snapshot_date desc)
        into result from teamarena.pod_snapshots s
        where (args->>'podName' is null or s.pod_name=args->>'podName') and (member is null or s.id=member);
    elsif level_name not in ('admin','owner') then
        raise insufficient_privilege;
    elsif action in ('create','update') then
        if coalesce(trim(args->>'name'),'')='' or coalesce(trim(args->>'department'),'')='' then
            raise exception 'Member name and department are required';
        end if;
        if action='create' then
            insert into teamarena.team_members (name,department,total_experience)
            values (args->>'name',args->>'department',0) returning id into member;
        end if;
        update teamarena.team_members set name=args->>'name', department=args->>'department',
           role=args->>'role', avatar_url=args->>'avatarUrl', total_experience=(args->>'totalExperience')::numeric,
           company_rank=(args->>'companyRank')::int, rph_goal=(args->>'rphGoal')::float8,
           app_eff_goal=(args->>'appEffGoal')::float8, pm_eff_goal=(args->>'pmEffGoal')::float8,
           warranty_attach_goal=(args->>'warrantyAttachGoal')::float8, acc_attach_goal=(args->>'accAttachGoal')::float8
        where id=member;
        if not found then raise exception 'Member not found'; end if;
        return to_jsonb(member);
    elsif action='save_metrics' then
        if nullif(trim(bucket),'') is null or jsonb_typeof(args->'records') is distinct from 'array' then
            raise exception 'Missing period or records';
        end if;
        perform 1 from teamarena.team_members where id=member for update;
        if not found then raise exception 'Member not found'; end if;
        delete from teamarena.metric_records where team_member_id=member and period=bucket;
        insert into teamarena.metric_records(team_member_id,period,metric_key,value)
        select member,bucket,entry->>'metricKey',entry->>'value' from jsonb_array_elements(args->'records') entry;
        return 'true'::jsonb;
    elsif action='save_snapshot' then
        if jsonb_typeof((args->>'jsonData')::jsonb) is distinct from 'array' then raise exception 'Invalid snapshot'; end if;
        insert into teamarena.pod_snapshots(pod_name,snapshot_date,label,json_data)
        values (args->>'podName',now(),args->>'label',args->>'jsonData');
        return 'true'::jsonb;
    else
        raise exception 'Unknown action';
    end if;
    return coalesce(result,'[]'::jsonb);
end $$;
revoke all on function public.arena(text,jsonb) from public,anon;
grant execute on function public.arena(text,jsonb) to authenticated;
create table teamarena.setup_codes (
  username text primary key check (username ~ '^[a-z0-9][a-z0-9_-]{2,31}$'),
  code_hash bytea not null unique,
  access_level text not null check(access_level in ('advisor','admin')),
  issued_by uuid not null references teamarena.access_list(user_id) on delete cascade,
  expires_at timestamptz not null
);
create index setup_codes_issuer on teamarena.setup_codes(issued_by);
alter table teamarena.setup_codes enable row level security;
revoke all on teamarena.setup_codes from public, anon, authenticated;
