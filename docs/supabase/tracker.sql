-- Apply after approved-actions.sql. Existing rows remain unchanged.
-- No API access to the recovery journal or XP ledger.
create table teamarena.tracker_commits (
  request_id uuid primary key,
  actor uuid not null,
  saved_at timestamptz not null default now(),
  period text not null,
  request_hash text not null,
  before_state jsonb not null,
  receipt jsonb not null
);
create table teamarena.tracker_xp (
  member_id integer not null references teamarena.team_members(id),
  period text not null, amount numeric not null,
  primary key (member_id,period)
);
alter table teamarena.tracker_commits enable row level security;
alter table teamarena.tracker_xp enable row level security;
revoke all on teamarena.tracker_commits,teamarena.tracker_xp from public,anon,authenticated;

create function teamarena.period_end(p text) returns date
language plpgsql stable strict set search_path='' as $$
declare d date;
begin
  if p ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    return p::date;
  elsif p ~ '^(Mid|EOM)-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [0-9]{4}$' then
    d := to_date('01-'||substr(p,5),'DD-Mon YYYY');
    return case when left(p,3)='Mid' then d+14 else (d+interval '1 month -1 day')::date end;
  end if;
  return null;
exception when data_exception then return null;
end $$;
revoke all on function teamarena.period_end(text) from public,anon;
grant execute on function teamarena.period_end(text) to authenticated;
alter table teamarena.metric_records add constraint valid_metric_period
  check (teamarena.period_end(period) is not null) not valid;

-- Snapshot scores use the same department weights and soft cap as Pod Tracker.
create function teamarena.pod_score(dept text, vals jsonb) returns text
language sql immutable set search_path='' as $$
  with targets(k,w,goal,ht) as (values
    ('RPH',7,920,null::boolean),('AppEff',7,6500,null),('PMEff',5,4000,null),
    ('Surveys',3,4.6,null),('WarrantyAttach',5,10,null),
    ('HTBasket',5,300,true),('ServAttach',5,25,true),
    ('PCBasket',5,140,false),('Office',5,25,false)),
  inputs as (select k,w,goal,case when vals->>k ~ '^[+-]?[0-9]+([.][0-9]+)?$'
                       then (vals->>k)::numeric end v from targets
    where ht is null or ht=(dept ~* 'HT|Home Theater' or
       (dept ~* 'Retail Programs' and dept !~* 'Center Store'))),
  scores as (select w,case when k in ('AppEff','PMEff') then
      case when v>0 then 100*goal/v else 0 end else 100*v/goal end n
      from inputs where v is not null and not (k in ('AppEff','PMEff') and v>=20000))
  select coalesce(round(sum(w*case when n>100 then 100+least(25,15*ln(1+(n-100)/20))
       else greatest(0,n) end)/nullif(sum(w),0),1)::text,'—') from scores
$$;
revoke all on function teamarena.pod_score(text,jsonb) from public,anon,authenticated;

-- Only this private-schema routine can write the journal. Recheck the caller
-- even on a direct call. No dynamic SQL or caller-selected table names.
create function teamarena.tracker(a jsonb, writing boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid := auth.uid();
  p text := a->>'period';
  rid uuid := (a->>'requestId')::uuid;
  fingerprint text := encode(sha256(convert_to(a::text,'UTF8')),'hex');
  previous teamarena.tracker_commits%rowtype;
  state jsonb; rev text; item jsonb; entries jsonb; result jsonb;
  mid integer; dept text; prior text; person text; metric record;
  points numeric; first_save boolean; award numeric; changed integer:=0;
  teams text[]:='{}'; seen integer[]:='{}'; snapshots integer:=0;
begin
  if actor_id is null or not exists (select 1 from teamarena.access_list
      where user_id=actor_id and access_level in ('admin','owner') for share)
    then raise insufficient_privilege; end if;
  if teamarena.period_end(p) is null then raise exception 'Invalid period'; end if;
  if writing then
    if rid is null or jsonb_typeof(a->'changes') is distinct from 'array'
      or jsonb_array_length(a->'changes')=0 then raise exception 'Empty change set'; end if;
    -- Serialize the short write, including duplicate delivery and concurrent imports.
    lock table teamarena.team_members,teamarena.metric_records in share row exclusive mode;
    select * into previous from teamarena.tracker_commits where request_id=rid;
    if found then
      if previous.actor<>actor_id or previous.request_hash<>fingerprint then
        raise exception 'Request ID reused';
      end if;
      return previous.receipt;
    end if;
  end if;
  select jsonb_build_object('roster',(select coalesce(jsonb_agg(to_jsonb(m) order by id),'[]')
    from teamarena.team_members m),'metrics',(select coalesce(jsonb_agg(to_jsonb(r)
    order by team_member_id,metric_key),'[]') from teamarena.metric_records r where period=p),
    'period',p) into state;
  rev:=encode(sha256(convert_to(state::text,'UTF8')),'hex');
  if not writing then
    return jsonb_build_object('revision',rev,'members',public.arena('members'),
      'records',public.arena('metrics',jsonb_build_object('period',p)));
  end if;
  if rev is distinct from a->>'revision' then
    raise exception 'Tracker changed. Reload before saving.' using errcode='PT409';
  end if;
  for item in select value from jsonb_array_elements(a->'changes') loop
    mid:=(item->>'id')::integer;
    dept:=btrim(item->>'department'); person:=btrim(item->>'name');
    if mid is null or mid=0 or mid=any(seen) or coalesce(person,'')='' or coalesce(dept,'')=''
      then raise exception 'Invalid or repeated member'; end if;
    seen:=array_append(seen,mid);
    if mid<0 then
      if exists(select 1 from teamarena.team_members where lower(btrim(name))=lower(person))
        then raise exception 'Review duplicate name'; end if;
      insert into teamarena.team_members(name,department,total_experience,avatar_url)
        values(person,dept,0,'images/avatars/avatar4.png') returning id into mid;
      prior:=dept;
    else
      select department into prior from teamarena.team_members where id=mid and btrim(name)=person;
      if not found then raise exception 'Member changed'; end if;
    end if;
    if prior<>dept then teams:=array_append(teams,prior); end if;
    teams:=array_append(teams,dept);
    entries:=item->'values';
    if jsonb_typeof(entries) is distinct from 'object' then raise exception 'Invalid patch'; end if;
    first_save:=not exists(select 1 from teamarena.metric_records
          where team_member_id=mid and period=p and nullif(btrim(value),'') is not null);
    for metric in select * from jsonb_each_text(entries) loop
      if metric.key !~ '^[A-Za-z0-9_]{1,64}$' or nullif(btrim(metric.value),'') is null
        or length(metric.value)>100 then raise exception 'Invalid metric'; end if;
      insert into teamarena.metric_records(team_member_id,period,metric_key,value)
        values(mid,p,metric.key,metric.value)
        on conflict(team_member_id,period,metric_key) do update set value=excluded.value;
    end loop;
    points:=coalesce((item->>'score')::numeric,0);
    if points<0 or points>150 then raise exception 'Invalid score'; end if;
    award:=0;
    if first_save and entries<>'{}'::jsonb then
      insert into teamarena.tracker_xp(member_id,period,amount)
        values(mid,p,case when points>=50 then points*0.25 else 0 end)
        on conflict do nothing returning amount into award;
    end if;
    update teamarena.team_members set department=dept,
      company_rank=coalesce((item->>'rank')::integer,company_rank),
      rph_goal=coalesce((item->>'rphGoal')::float8,rph_goal),
      app_eff_goal=coalesce((item->>'appEffGoal')::float8,app_eff_goal),
      pm_eff_goal=coalesce((item->>'pmEffGoal')::float8,pm_eff_goal),
      warranty_attach_goal=coalesce((item->>'warrantyAttachGoal')::float8,warranty_attach_goal),
      acc_attach_goal=coalesce((item->>'accAttachGoal')::float8,acc_attach_goal),
      total_experience=total_experience+coalesce(award,0) where id=mid;
    changed:=changed+1;
  end loop;
  for dept in select distinct unnest(teams) loop
    insert into teamarena.pod_snapshots(pod_name,snapshot_date,label,json_data)
    select dept,now(),p,coalesce(jsonb_agg(jsonb_build_object('Id',m.id,'Name',m.name,
      'WeightedScore',teamarena.pod_score(dept,x.vals),'Metrics',x.vals) order by m.id),'[]')::text
    from teamarena.team_members m cross join lateral (
      select coalesce(jsonb_object_agg(r.metric_key,coalesce(r.value,'—')),'{}') vals
      from teamarena.metric_records r where r.team_member_id=m.id and r.period=p
    ) x where m.department=dept;
    snapshots:=snapshots+1;
  end loop;
  result:=jsonb_build_object('members',changed,'snapshots',snapshots);
  insert into teamarena.tracker_commits(request_id,actor,period,request_hash,before_state,receipt)
    values(rid,actor_id,p,fingerprint,state,result);
  return result;
end $$;
revoke all on function teamarena.tracker(jsonb,boolean) from public,anon;
grant execute on function teamarena.tracker(jsonb,boolean) to authenticated;

-- Retain the caller's invoker permissions for all reads.
create or replace function public.arena(action text, args jsonb default '{}') returns jsonb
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
    if action in ('tracker_draft','tracker_commit') then
        return teamarena.tracker(args,action='tracker_commit');
    elsif action='review_picker' then
        with latest as (
          select distinct on (team_member_id) team_member_id,period
          from teamarena.metric_records
          order by team_member_id,teamarena.period_end(period) desc nulls last,period desc
        )
        select jsonb_agg(jsonb_build_object('member',m-'metricRecords','period',l.period))
          into result from jsonb_array_elements(public.arena('members')) m
          join latest l on l.team_member_id=(m->>'id')::int;
    elsif action='review_detail' then
        select jsonb_agg(jsonb_build_object('teamMemberId',r.team_member_id,
          'period',r.period,'metricKey',r.metric_key,'value',r.value))
          into result from teamarena.metric_records r
          join teamarena.team_members m on m.id=r.team_member_id
          where m.department=(select department from teamarena.team_members where id=member)
            and (r.team_member_id=member or r.period=bucket);
    elsif action='snapshot_page' then
        select jsonb_agg(jsonb_build_object('id',s.id,'podName',s.pod_name,'label',s.label,
          'snapshotDate',s.snapshot_date,'memberCount',jsonb_array_length(s.json_data::jsonb))
          order by s.snapshot_date desc,s.id desc) into result
          from (select * from teamarena.pod_snapshots
            where pod_name=args->>'podName'
            order by snapshot_date desc,id desc limit 11 offset greatest(0,(args->>'offset')::int)) s;
    elsif action='members' then
        with latest as (
          select r.period from teamarena.metric_records r
          join teamarena.team_members m on m.id=r.team_member_id
          where args->>'department' is null or m.department=args->>'department'
            order by teamarena.period_end(r.period) desc nulls last,r.period desc limit 1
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
        if args->>'client' is distinct from 'v2' then raise exception 'Reload TeamArena'; end if;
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
        raise exception 'This version can erase data. Reload TeamArena before saving.' using errcode='PT409';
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
