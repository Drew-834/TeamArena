-- Current leadership report only. The original report remains immutable.
-- Revision zero is the original. Restores append another version, never truncate history.
create table teamarena.leadership_versions (
  report_date date not null references teamarena.leadership_reports(report_date),
  revision integer not null check(revision > 0),
  saved_at timestamptz not null default clock_timestamp(),
  author uuid not null,
  request_id uuid not null unique,
  restored_from integer check(restored_from >= 0 and restored_from < revision),
  document jsonb,
  primary key(report_date,revision),
  check(document is not null or restored_from is not null)
);
alter table teamarena.leadership_versions enable row level security;
revoke all on teamarena.leadership_versions from public,anon,authenticated;
-- Keep private backup rows off limits even if a future grant or permissive policy is added.
create policy leadership_versions_no_direct_access on teamarena.leadership_versions
  as restrictive for all to public using (false) with check (false);

-- Validate the same typed fields accepted by the dashboard. Keep every source row
-- at its original index. Removing someone from a team always means unassigning.
create function teamarena.check_leadership(doc jsonb, source jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  p jsonb; row_no integer; k text; v jsonb; x numeric;
  n integer := (source->>'count')::integer;
  goal_max numeric[] := array[100,99999,99999,99999,4.99,99999,100,99999,100];
  goal_step numeric[] := array[0.1,1,1,1,0.01,1,0.1,1,0.1];
  limits constant jsonb := '{"number":[0,99999999,1],"company":[1,999999,1],"rev":[-9999999,9999999],"h":[0,744],
    "bp":[0,99999,1],"pm":[-99999,99999,1],"w":[0,99999],"n":[0,9999,1],"stars":[0,49995,1],
    "sales":[0,99999,1],"basket":[0,999999],"units":[0,99999,1],"audio":[0,99999,1],
    "marketplace":[-9999999,9999999],"rph":[-9999999,9999999],"bpEff":[0,9999999],"pmEff":[0,9999999],
    "rating":[0,5],"pc":[0,999999],"ht":[0,999999],"office":[0,100],"services":[0,100],"audioRate":[0,100]}';
begin
  if doc is null or octet_length(doc::text)>500000
    or not doc @> '{"version":1,"people":[],"goals":[]}'
    or doc - array['version','goals','people','focus'] <> '{}'
    or jsonb_array_length(doc->'people') not between n and 300
    or jsonb_array_length(doc->'goals')<>9
    or (doc ? 'focus' and (jsonb_typeof(doc->'focus')<>'array' or jsonb_array_length(doc->'focus')<>4
       or not (doc->'focus' <@ '[null,"w","r","b","p","s","c","o","t","v","a"]'::jsonb)))
  then raise exception 'Invalid report'; end if;
  for v,row_no in select * from jsonb_array_elements(doc->'goals') with ordinality loop
    x := (v->>0)::numeric;
    if jsonb_array_length(v)<>2 or jsonb_typeof(v->0)<>'number' or jsonb_typeof(v->1)<>'number'
      or x not between (case when goal_max[row_no]=100 then 0.1 else 1 end) and goal_max[row_no]
      or mod(x,goal_step[row_no])<>0 or (v->>1)::numeric not between 1 and 10 or mod((v->>1)::numeric,1)<>0
    then raise exception 'Invalid goals'; end if;
  end loop;
  for p,row_no in select * from jsonb_array_elements(doc->'people') with ordinality loop
    if not (p ?& array['name','dept','team','demo']) or jsonb_typeof(p->'name')<>'string'
      or length(btrim(p->>'name'))<1 or length(p->>'name')>60 or (p->>'name') ~ '[[:cntrl:]]'
      or not (p->'team' <@ '[0,1,2,3,4]'::jsonb) or jsonb_typeof(p->'team')<>'number'
      or jsonb_typeof(p->'dept')<>'string' or p->>'dept' not in ('C','H','M','A','G')
      or p->'demo'<>'false' or (p ? 'program' and jsonb_typeof(p->'program')<>'boolean')
      or not (p ?& array(select jsonb_object_keys(limits)))
    then raise exception 'Invalid advisor'; end if;
    if row_no<=n then
      if not p @> jsonb_build_object('sourceId',row_no+1,'direct',true,'report',source->'date','store',source->'store')
        or jsonb_typeof(p->'former') is distinct from 'string' or length(p->>'former')>80 or p->>'former' ~ '[[:cntrl:]]'
        or ((p->>'n')::numeric=0 and (p->>'rating')::numeric>0)
        or ((p->>'rph')::numeric>0 and coalesce((p->>'h')::numeric,0)<=0)
        or ((p->>'bpEff')::numeric>0 and (p->>'bp')::numeric<=0)
        or ((p->>'pmEff')::numeric>0 and (p->>'pm')::numeric<=0)
      then raise exception 'Invalid source row'; end if;
    elsif p ?| array['sourceId','direct','report','store','former']
      or ((p->>'stars')::numeric is not null and (p->>'n' is null or (p->>'stars')::numeric not between (p->>'n')::numeric and 5*(p->>'n')::numeric))
      or (p->>'sales' is null and coalesce(p->>'basket',p->>'audio',p->>'units') is not null)
      or greatest((p->>'audio')::numeric,(p->>'units')::numeric)>(p->>'sales')::numeric
    then raise exception 'Invalid added row'; end if;
    for k,v in select * from jsonb_each(p - array['name','dept','team','demo','program','direct','sourceId','former','store','report']) loop
      if not limits ? k or jsonb_typeof(v) not in ('number','null') then raise exception 'Invalid field'; end if;
      if v='null' then continue; end if;
      x:=v::numeric;
      if x not between (limits->k->>0)::numeric and (limits->k->>1)::numeric
        or mod(x,coalesce((limits->k->>2)::numeric,case when row_no<=n then 0.000001 else 0.01 end))<>0
        or (row_no>n and ((k in ('rev','pm') and x<0) or (k='w' and x>100)))
      then raise exception 'Invalid metric'; end if;
    end loop;
  end loop;
end;
$$;
revoke all on function teamarena.check_leadership(jsonb,jsonb) from public,anon,authenticated;

-- This private function alone can read archives or append a validated revision.
create function teamarena.sync_leadership(action text, args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid(); membership text := teamarena.my_access();
  src teamarena.leadership_reports%rowtype; head teamarena.leadership_versions%rowtype;
  ver integer; restore_id integer; token uuid; doc jsonb; result jsonb;
begin
  if actor is null or coalesce(membership,'') not in ('owner','admin') then raise insufficient_privilege; end if;
  if action in ('restore','versions') and membership<>'owner' then raise insufficient_privilege; end if;
  if action in ('save','restore') then
    perform pg_advisory_xact_lock(1411, 12013);
  end if;
  select * into strict src from teamarena.leadership_reports order by report_date desc limit 1;
  if action<>'open' and args->>'date' is distinct from src.report_date::text then raise exception 'Report changed'; end if;
  select * into head from teamarena.leadership_versions where report_date=src.report_date order by revision desc limit 1;
  ver:=coalesce(head.revision,0);
  if action='versions' then
    select jsonb_agg(to_jsonb(t) order by revision desc) into result from (
      select revision,saved_at,restored_from from teamarena.leadership_versions where report_date=src.report_date
        and (args->>'before' is null or revision<(args->>'before')::int)
      order by revision desc limit 30
    ) t;
    return jsonb_build_object('revision',ver,'items',coalesce(result,'[]'));
  end if;
  if action='save' or action='restore' then
    token:=(args->>'request')::uuid;
    if head.request_id=token and head.author=actor then return jsonb_build_object('revision',ver,'accepted',true,'document',head.document); end if;
    if (args->>'revision')::int is distinct from ver then
      return jsonb_build_object('revision',ver,'conflict',true,'document',head.document);
    end if;
    if action='restore' then
      restore_id:=(args->>'target')::int;
      if restore_id is null or restore_id<0 or restore_id>=ver then raise exception 'Invalid version'; end if;
      if restore_id>0 then
        select document into strict doc from teamarena.leadership_versions where report_date=src.report_date and revision=restore_id;
      end if;
    else
      doc:=args->'document';
      perform teamarena.check_leadership(doc,src.report);
    end if;
    insert into teamarena.leadership_versions(report_date,revision,author,request_id,restored_from,document)
      values(src.report_date,ver+1,actor,token,restore_id,doc);
    return jsonb_build_object('revision',ver+1,'accepted',true,'document',case when action='restore' then doc end);
  end if;
  if action='poll' and (args->>'revision')::int=ver then return jsonb_build_object('revision',ver); end if;
  if action not in ('open','poll') or action is null then raise exception 'Unknown operation'; end if;
  return jsonb_build_object('revision',ver,'document',head.document);
end;
$$;
revoke all on function teamarena.sync_leadership(text,jsonb) from public,anon;
grant execute on function teamarena.sync_leadership(text,jsonb) to authenticated;

create function public.leadership_sync(action text, args jsonb default '{}')
returns jsonb language sql security invoker set search_path='' as $$
  select teamarena.sync_leadership(action,args) ||
    case when action='open' then public.leadership_report() else '{}'::jsonb end
$$;
revoke all on function public.leadership_sync(text,jsonb) from public,anon;
grant execute on function public.leadership_sync(text,jsonb) to authenticated;
