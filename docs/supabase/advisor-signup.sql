-- Sign-up creates no membership. Only a current owner can resolve a request.
create table teamarena.signup_gate (
  singleton boolean primary key default true check(singleton),
  secret uuid not null default gen_random_uuid(),
  generation uuid not null default gen_random_uuid(),
  window_start timestamptz not null default now(),
  registrations integer not null default 0
);
insert into teamarena.signup_gate default values;
create table teamarena.signup_requests (
  account uuid primary key references auth.users(id) on delete cascade,
  request_id uuid not null unique default gen_random_uuid(),
  state text not null check(state in ('search','pending','declined','approved','conflict')),
  report_date date,
  position_no integer,
  card_name text,
  requested_at timestamptz,
  resolved_at timestamptz,
  reviewer uuid,
  generation uuid not null,
  search_start timestamptz not null default now(),
  searches integer not null default 0,
  last_request timestamptz
);
alter table teamarena.signup_gate enable row level security;
alter table teamarena.signup_requests enable row level security;
revoke all on teamarena.signup_gate,teamarena.signup_requests from public,anon,authenticated;

-- Read just the card identity fields from the current version, never a score or employee ID.
create function teamarena.signup_cards()
returns table(period date, pos integer, title text, squad text, department text)
language sql stable security invoker set search_path='' as $$
  with source as (
    select report_date,report from teamarena.leadership_reports order by report_date desc limit 1
  ), latest as (
    select report_date,report,(select document from teamarena.leadership_versions v
       where v.report_date=s.report_date order by revision desc limit 1) doc from source s
  ), assignments as (
    select entry::int as line_no, leader-1 as team
    from latest cross join lateral jsonb_array_elements(report->'board') with ordinality as groups(parts,leader)
    cross join lateral jsonb_array_elements(parts) as parts(ids)
    cross join lateral jsonb_array_elements_text(ids) as ids(entry)
    where doc is null
  ), original as (
    select report_date, n, string_to_array(line,E'\t') as f
    from latest cross join lateral unnest(string_to_array(report->>'table',E'\n')) with ordinality as r(line,n)
    where doc is null and n>1 and btrim(line)<>''
  ), roster as (
    select report_date,(n-1)::int as idx,btrim(f[2]) as label,coalesce(team,4)::int as team_index,
      case when f[3] ~* 'product flow|warehouse' then 'W'
        when f[3] ~* 'front[ -]?end|cashier' then 'F'
        when f[3] ~* '\m(home[ -]*theat(er|re)|ht)\M' then 'H'
        when f[3] ~* '\m(comput(ing|ers?)|pc)\M' then 'C'
        when f[3] ~* '\m(mobile|phones)\M' then 'M'
        when f[3] ~* '\mappl(iances?)?\M' then 'A' else 'G' end dept
    from original left join assignments on line_no=n
    union all
    select report_date,n::int,p->>'name',(p->>'team')::int,p->>'dept'
    from latest cross join lateral jsonb_array_elements(doc->'people') with ordinality as people(p,n)
  )
  select report_date,idx,label,(array['Drew','Matt','Mike','Prasanna','Unassigned'])[team_index+1],
    case dept when 'C' then 'Computers' when 'H' then 'Home Theater' when 'A' then 'Appliances'
      when 'M' then 'Mobile' when 'F' then 'Front End' when 'W' then 'Warehouse' else 'General' end
  from roster;
$$;
revoke all on function teamarena.signup_cards() from public,anon,authenticated;

-- Conflicts share the existing rewards lock. We never replace someone else's
-- card or turn a blocked or previously approved account into a new advisor.
create function teamarena.signup_review(action text, args jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); req teamarena.signup_requests%rowtype; queue jsonb;
  selected record; outcome text;
begin
  if actor is null or teamarena.my_access() is distinct from 'owner' then raise insufficient_privilege; end if;
  if action='rotate' then
    update teamarena.signup_gate set secret=gen_random_uuid(),generation=gen_random_uuid(),registrations=0,window_start=now();
  elsif action in ('approve','decline') then
    perform pg_advisory_xact_lock(1411,12014);
    perform pg_advisory_xact_lock(1411,12013);
    select * into strict req from teamarena.signup_requests
      where request_id=(args->>'request')::uuid and state='pending' for update;
    outcome:='declined';
    if action='approve' then
      select * into selected from teamarena.signup_cards()
        where period=req.report_date and pos=req.position_no and title=req.card_name;
      if not found then
        outcome:='conflict';
      else
        if exists(select 1 from teamarena.access_list where user_id=req.account)
          then raise exception 'Account already managed'; end if;
        -- Expired manual invitations are not a permanent reservation.
        delete from teamarena.champion_links l where l.position_no=req.position_no and l.report_date=req.report_date
          and l.invite_marker is not null
          and not exists(select 1 from teamarena.setup_codes c where encode(c.code_hash,'hex')=l.invite_marker and c.expires_at>now())
          and not exists(select 1 from auth.users u where u.raw_app_meta_data->>'teamarena_activation'=l.invite_marker);
        if exists(select 1 from teamarena.champion_links where report_date=req.report_date and position_no=req.position_no) then
          outcome:='conflict';
        else
          insert into teamarena.access_list(user_id,access_level) values(req.account,'advisor');
          insert into teamarena.champion_links(report_date,position_no,card_name,account)
            values(req.report_date,req.position_no,req.card_name,req.account);
          outcome:='approved';
          update teamarena.signup_requests set state='conflict',resolved_at=now(),reviewer=actor
            where report_date=req.report_date and position_no=req.position_no and state='pending' and account<>req.account;
        end if;
      end if;
    end if;
    update teamarena.signup_requests set state=outcome,resolved_at=now(),reviewer=actor where account=req.account;
  elsif action is distinct from 'list' then raise exception 'Invalid review'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('request',q.request_id,'username',split_part(u.email,'@',1),
    'name',q.card_name,'team',c.squad,'department',c.department,'requested',q.requested_at)
    order by q.requested_at),'[]') into queue
  from teamarena.signup_requests q join auth.users u on u.id=q.account
  left join teamarena.signup_cards() c on c.period=q.report_date and c.pos=q.position_no and c.title=q.card_name
  where q.state='pending';
  return jsonb_build_object('requests',queue,'outcome',outcome,'key',(select secret from teamarena.signup_gate));
end;
$$;
revoke all on function teamarena.signup_review(text,jsonb) from public,anon,authenticated;
grant execute on function teamarena.signup_review(text,jsonb) to authenticated;
create function public.signup_review(action text,args jsonb default '{}') returns jsonb
language sql security invoker set search_path='' as $$ select teamarena.signup_review(action,args) $$;
revoke all on function public.signup_review(text,jsonb) from public,anon,authenticated;
grant execute on function public.signup_review(text,jsonb) to authenticated;

create function teamarena.signup_card(action text,args jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); lvl text:=teamarena.my_access(); ticket uuid; current_generation uuid;
  req teamarena.signup_requests%rowtype; term text:=lower(btrim(args->>'query'));
  hits jsonb; selected record;
begin
  if actor is null then raise insufficient_privilege; end if;
  if lvl in ('owner','admin','advisor') then return jsonb_build_object('state','approved'); end if;
  if lvl is not null then raise insufficient_privilege; end if;
  select (raw_app_meta_data->>'teamarena_join')::uuid into ticket from auth.users
    where id=actor and email_confirmed_at is not null and split_part(email,'@',2)='staff.teamarena.invalid';
  if ticket is null then raise insufficient_privilege; end if;
  if action='request' then
    perform pg_advisory_xact_lock(1411,12014);
    perform pg_advisory_xact_lock(1411,12013);
  end if;
  select generation into current_generation from teamarena.signup_gate for share;
  insert into teamarena.signup_requests(account,state,generation) values(actor,'search',ticket)
    on conflict(account) do nothing;
  select * into strict req from teamarena.signup_requests where account=actor for update;
  if req.state='approved' then raise insufficient_privilege; end if;
  if req.state<>'pending' and req.generation<>current_generation then
    if not exists(select 1 from teamarena.signup_gate where secret::text=args->>'key') then
      return jsonb_build_object('state','expired');
    end if;
    update teamarena.signup_requests set generation=current_generation where account=actor;
  end if;
  if action='status' then
    return jsonb_build_object('state',req.state,'name',req.card_name);
  end if;
  if req.state='pending' then
    if action='withdraw' then
      update teamarena.signup_requests set state='search' where account=actor;
      return jsonb_build_object('state','search');
    end if;
    return jsonb_build_object('state','pending','name',req.card_name);
  end if;
  if req.state='declined' then return jsonb_build_object('state','declined'); end if;
  if action='search' then
    if term is null or length(term) not between 2 and 60 then return '{"state":"search","matches":[]}'::jsonb; end if;
    if req.search_start<now()-interval '10 minutes' then
      update teamarena.signup_requests set searches=1,search_start=now() where account=actor;
    elsif req.searches>=50 then return '{"state":"limited"}'::jsonb;
    else update teamarena.signup_requests set searches=searches+1 where account=actor; end if;
    select coalesce(jsonb_agg(jsonb_build_object('date',period,'id',pos,'name',title,'team',squad,'department',department)
        order by lower(title),pos),'[]') into hits
    from (select * from teamarena.signup_cards() c where strpos(lower(c.title),term)>0
        and not exists(select 1 from teamarena.champion_links l where l.report_date=c.period and l.position_no=c.pos
          and (l.account is not null or exists(select 1 from teamarena.setup_codes sc where encode(sc.code_hash,'hex')=l.invite_marker and sc.expires_at>now())
            or exists(select 1 from auth.users u where u.raw_app_meta_data->>'teamarena_activation'=l.invite_marker)))
        order by lower(c.title),c.pos limit 8) m;
    return jsonb_build_object('state','search','matches',hits);
  elsif action='request' then
    if req.last_request>now()-interval '15 seconds' then return '{"state":"slow"}'::jsonb; end if;
    select * into selected from teamarena.signup_cards() c where c.period::text=args->>'date'
      and c.pos=(args->>'id')::integer and c.title=args->>'name'
      and not exists(select 1 from teamarena.champion_links l where l.report_date=c.period and l.position_no=c.pos
        and (l.account is not null or exists(select 1 from teamarena.setup_codes sc where encode(sc.code_hash,'hex')=l.invite_marker and sc.expires_at>now())
          or exists(select 1 from auth.users u where u.raw_app_meta_data->>'teamarena_activation'=l.invite_marker)));
    if not found then return '{"state":"conflict"}'::jsonb; end if;
    update teamarena.signup_requests set request_id=gen_random_uuid(),report_date=selected.period,position_no=selected.pos,
      card_name=selected.title,state='pending',requested_at=now(),last_request=now(),resolved_at=null,reviewer=null
      where account=actor;
    return jsonb_build_object('state','pending','name',selected.title);
  end if;
  raise exception 'Invalid request';
end;
$$;
revoke all on function teamarena.signup_card(text,jsonb) from public,anon,authenticated;
grant execute on function teamarena.signup_card(text,jsonb) to authenticated;
create function public.signup_card(action text,args jsonb default '{}') returns jsonb
language sql security invoker set search_path='' as $$ select teamarena.signup_card(action,args) $$;
revoke all on function public.signup_card(text,jsonb) from public,anon,authenticated;
grant execute on function public.signup_card(text,jsonb) to authenticated;
