-- Read-only projection for Team Arena. No access to raw reports or prior revisions.
-- Only the original store export needs parsing. Shared edits are structured JSON.
create function teamarena.arena_number(cell text)
returns numeric language sql immutable strict security invoker set search_path='' as $$
  select case when cell like '(%' then -1 else 1 end *
    nullif(translate(btrim(cell),'$,()% ',''),'')::numeric
$$;
revoke all on function teamarena.arena_number(text) from public, anon, authenticated;

create function teamarena.current_standings(known text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  src teamarena.leadership_reports%rowtype;
  head teamarena.leadership_versions%rowtype;
  tag text; players jsonb; targets jsonb;
begin
  if auth.uid() is null or coalesce(teamarena.my_access(),'') not in ('owner','admin','advisor') then
    raise insufficient_privilege;
  end if;
  select * into strict src from teamarena.leadership_reports order by report_date desc limit 1;
  select * into head from teamarena.leadership_versions where report_date=src.report_date order by revision desc limit 1;
  tag:=src.report_date::text||'/'||coalesce(head.revision,0);
  if known=tag then return jsonb_build_object('tag',tag); end if;

  if head.document is null then
    with positions as (
      select entry::int as line_no, leader-1 as team, section=2 as program
      from jsonb_array_elements(src.report->'board') with ordinality as groups(parts,leader)
      cross join lateral jsonb_array_elements(parts) with ordinality as parts(ids,section)
      cross join lateral jsonb_array_elements_text(ids) as ids(entry)
    ), rows as (
      select string_to_array(line,E'\t') as f, n
      from unnest(string_to_array(src.report->>'table',E'\n')) with ordinality as a(line,n)
      where n>1 and btrim(line)<>''
    )
    select jsonb_agg(jsonb_build_object(
      'name',btrim(f[2]),'team',coalesce(team,4),'program',coalesce(program,false),
      'dept',case when f[3] ~* 'product flow|warehouse' then 'W'
        when f[3] ~* 'front[ -]?end|cashier' then 'F'
        when f[3] ~* '\m(home[ -]*theat(er|re)|ht)\M' then 'H'
        when f[3] ~* '\m(comput(ing|ers?)|pc)\M' then 'C'
        when f[3] ~* '\m(mobile|phones)\M' then 'M'
        when f[3] ~* '\mappl(iances?)?\M' then 'A' else 'G' end,
      'store',true,'direct',true,
      'h',teamarena.arena_number(f[4]),'rev',teamarena.arena_number(f[5]),
      'rph',teamarena.arena_number(f[7]),'rating',teamarena.arena_number(f[8]),
      'n',teamarena.arena_number(f[9]),'pm',teamarena.arena_number(f[10]),
      'pmEff',teamarena.arena_number(f[11]),'bp',teamarena.arena_number(f[12]),
      'bpEff',coalesce(teamarena.arena_number(f[13]),case when teamarena.arena_number(f[12])>0
        and teamarena.arena_number(f[5])>0 then round(teamarena.arena_number(f[5])/teamarena.arena_number(f[12]),2) end),
      'w',teamarena.arena_number(f[14]),'company',nullif(nullif(teamarena.arena_number(f[15]),999999),0)
    ) order by n) into players from rows left join positions on line_no=n;
    if jsonb_array_length(players) is distinct from (src.report->>'count')::integer then
      raise exception 'Check roster size';
    end if;
  else
    targets:=head.document->'goals';
    select jsonb_agg((
      select jsonb_object_agg(key,value) from jsonb_each(p)
      where key in ('name','dept','team','program','company','direct','rev','h','rph','rating','n',
        'pm','pmEff','bp','bpEff','w','pc','ht','office','services','audioRate','stars','basket','sales','units','audio')
    ) || jsonb_build_object('store',p ? 'store') order by n) into players
    from jsonb_array_elements(head.document->'people') with ordinality as a(p,n);
  end if;
  return jsonb_build_object('tag',tag,'date',src.report_date,'people',players,'goals',targets);
end;
$$;
revoke all on function teamarena.current_standings(text) from public,anon;
grant execute on function teamarena.current_standings(text) to authenticated;
create function public.arena_standings(known text default null) returns jsonb
language sql stable security invoker set search_path='' as $$
  select teamarena.current_standings(known)
$$;
revoke all on function public.arena_standings(text) from public,anon;
grant execute on function public.arena_standings(text) to authenticated;

-- Stop joining the retired May period. Retain the existing admin-only function,
-- grants, invoker rights and report row policy used by leadership_sync.
create or replace function public.leadership_report() returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  latest jsonb;
begin
  if auth.uid() is null or coalesce(teamarena.my_access(),'') not in ('owner','admin') then
    raise insufficient_privilege;
  end if;
  select report into latest from teamarena.leadership_reports order by report_date desc limit 1;
  if latest is null then return null; end if;
  return jsonb_build_object('current',latest,'history','[]'::jsonb);
end;
$$;

create or replace function teamarena.check_leadership(doc jsonb, source jsonb)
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
      or jsonb_typeof(p->'dept')<>'string' or p->>'dept' not in ('C','H','M','A','G','W','F')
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
