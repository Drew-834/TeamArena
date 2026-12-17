-- Account-owned champion items, independent of historical wallets and score revisions.
create table teamarena.champion_links (
  report_date date not null references teamarena.leadership_reports(report_date),
  position_no integer not null check(position_no>0),
  card_name text not null,
  account uuid unique references auth.users(id),
  invite_marker text unique,
  check ((account is null) <> (invite_marker is null)),
  primary key(report_date,position_no)
);
create table teamarena.login_awards (
  account uuid not null references auth.users(id),
  store_day date not null,
  score numeric(4,1) check(score between 0 and 125),
  amount integer not null check(amount between 20 and 145),
  claimed_at timestamptz not null default clock_timestamp(),
  primary key(account,store_day)
);
create table teamarena.champion_items (
  account uuid not null references auth.users(id),
  item text not null,
  category text not null check(category in ('frame','sound')),
  cost integer not null check(cost>0),
  purchased_at timestamptz not null default clock_timestamp(),
  equipped boolean not null default false,
  primary key(account,item)
);
create unique index one_equipped_per_slot on teamarena.champion_items(account,category) where equipped;
alter table teamarena.champion_links enable row level security;
alter table teamarena.login_awards enable row level security;
alter table teamarena.champion_items enable row level security;
revoke all on teamarena.champion_links,teamarena.login_awards,teamarena.champion_items from public,anon,authenticated;

-- Mirror the single-advisor calculation in arena-scoring.js. Input comes exclusively
-- from current_standings, including custom weights and goal changes.
create function teamarena.card_score(p jsonb, settings jsonb) returns numeric
language plpgsql immutable security invoker set search_path='' as $$
declare
  goals jsonb:=coalesce(nullif(settings,'null'::jsonb),'[[15,4],[1000,7],[6000,7],[3000,4],[4.7,3],[140,5],[25,4],[300,5],[25,5]]'::jsonb);
  keys text[]:=array['w','rph','bpEff','pmEff','rating','pc','office','ht','services'];
  direct boolean:=coalesce((p->>'direct')::boolean,false);
  rev numeric:=(p->>'rev')::numeric; hours numeric:=(p->>'h')::numeric;
  n numeric:=(p->>'n')::numeric; sales numeric:=(p->>'sales')::numeric;
  x numeric; units numeric; goal numeric; weight numeric; pace numeric; points numeric:=0; weights numeric:=0;
begin
  if coalesce(rev,0)<=0 then return null; end if;
  for i in 1..9 loop
    if (i in (6,7) and p->>'dept'<>'C') or (i in (8,9) and p->>'dept'<>'H') then continue; end if;
    goal:=(goals->(i-1)->>0)::numeric; weight:=(goals->(i-1)->>1)::numeric;
    x:=(p->>keys[i])::numeric;
    if i=2 then
      if coalesce(hours,0)<=0 then continue; end if;
      if not direct then x:=rev/hours; end if;
      if x<=0 then continue; end if;
    elsif i in (3,4) then
      units:=(p->>(case when i=3 then 'bp' else 'pm' end))::numeric;
      if units=0 then x:=0;
      elsif units<0 then continue;
      elsif not direct then x:=rev/units;
      elsif x<=0 then continue; end if;
    elsif i=5 then
      if coalesce(n,0)<=0 then continue; end if;
      if not direct then x:=(p->>'stars')::numeric/n; end if;
      if x=0 then continue; end if;
    elsif i>=6 and not direct then
      if coalesce(sales,0)<=0 then continue; end if;
      x:=case when i in (6,8) then (p->>'basket')::numeric else 100*(p->>'units')::numeric/sales end;
    elsif i=1 and x>100 then continue;
    end if;
    if x is null then continue; end if;
    pace:=case when i in (3,4) then case when x=0 then 0 else goal*100/x end else x*100/goal end;
    points:=points+weight*case when pace>100 then 100+least(25,15*ln(1+(pace-100)/20)) else pace end;
    weights:=weights+weight;
  end loop;
  return round(points/nullif(weights,0),1);
end;
$$;
revoke all on function teamarena.card_score(jsonb,jsonb) from public,anon,authenticated;

-- Only equipped item codes cross into the shared standings. Account identifiers,
-- markers, balances and purchase histories are private.
create function teamarena.dressed_standings(known text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  outfits jsonb; packet jsonb; suffix text; period date; dressed jsonb;
begin
  if auth.uid() is null or coalesce(teamarena.my_access(),'') not in ('owner','admin','advisor') then raise insufficient_privilege; end if;
  select max(report_date) into period from teamarena.leadership_reports;
  select coalesce(jsonb_object_agg(position_no,look),'{}') into outfits from (
    select l.position_no,jsonb_build_object('name',l.card_name,'items',jsonb_object_agg(i.category,i.item)) look
    from teamarena.champion_links l join teamarena.champion_items i on i.account=l.account and i.equipped
    join teamarena.access_list a on a.user_id=l.account and a.access_level<>'blocked'
    where l.report_date=period group by l.position_no,l.card_name
  ) s;
  suffix:='.'||md5(outfits::text);
  packet:=teamarena.current_standings(case when right(known,length(suffix))=suffix then split_part(known,'.',1) end);
  packet:=packet||jsonb_build_object('tag',(packet->>'tag')||suffix);
  if packet ? 'people' and outfits<>'{}' then
    select jsonb_agg(case when outfits->(pos::text)->>'name'=person->>'name'
      then person||(outfits->(pos::text)->'items') else person end order by pos) into dressed
      from jsonb_array_elements(packet->'people') with ordinality r(person,pos);
    packet:=jsonb_set(packet,'{people}',dressed);
  end if;
  return packet;
end;
$$;
revoke all on function teamarena.dressed_standings(text) from public,anon,authenticated;
grant execute on function teamarena.dressed_standings(text) to authenticated;
create or replace function public.arena_standings(known text default null) returns jsonb
language sql stable security invoker set search_path='' as $$
  select teamarena.dressed_standings(known)
$$;

create function teamarena.champion_rewards(action text, args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); level_name text:=teamarena.my_access();
  today date:=(statement_timestamp() at time zone 'America/New_York')::date;
  catalog constant jsonb:='{"ember":20,"frost":70,"aurora":180,"bell":35,"harp":90,"anthem":160}';
  choice text:=args->>'item'; slot text; price integer; balance integer;
  target uuid; marker text; link teamarena.champion_links%rowtype;
  packet jsonb; person jsonb; pos integer; period date; score numeric; awarded boolean:=false;
  result jsonb; award teamarena.login_awards%rowtype;
begin
  if actor is null or coalesce(level_name,'') not in ('owner','admin','advisor') then raise insufficient_privilege; end if;
  if action is null or action not in ('links','assign','open','buy','equip','clear') then raise exception 'Invalid action'; end if;
  if action in ('links','assign') and level_name<>'owner' then raise insufficient_privilege; end if;
  -- Serialize account linking and purchases. No balances or score inputs accepted.
  perform pg_advisory_xact_lock(1411, 12014);
  select max(report_date) into period from teamarena.leadership_reports;
  if action in ('links','assign') then
    if action='assign' then
      target:=(args->>'account')::uuid;
      if target is null then
        select encode(code_hash,'hex') into strict marker from teamarena.setup_codes
          where username=args->>'username' and issued_by=actor and expires_at>clock_timestamp() for update;
      elsif not exists(select 1 from teamarena.access_list where user_id=target) then
        raise exception 'Invalid account';
      end if;
      pos:=(args->>'card')::integer;
      if pos is null or pos<0 then raise exception 'Invalid selection'; end if;
      -- Clear obsolete reservations only after setup expiry, replacement or revocation.
      delete from teamarena.champion_links l where l.invite_marker is not null
        and not exists(select 1 from teamarena.setup_codes c where encode(c.code_hash,'hex')=l.invite_marker and c.expires_at>now())
        and not exists(select 1 from auth.users u where u.raw_app_meta_data->>'teamarena_activation'=l.invite_marker);
      delete from teamarena.champion_links where account=target or invite_marker=marker
        or invite_marker=(select raw_app_meta_data->>'teamarena_activation' from auth.users where id=target);
      if pos>0 then
        packet:=teamarena.current_standings(null);
        person:=packet->'people'->(pos-1);
        if person is null or packet->>'date' is distinct from args->>'date' or
           person->>'name' is distinct from args->>'name' then raise exception 'Card changed'; end if;
        insert into teamarena.champion_links values(period,pos,person->>'name',target,marker);
      end if;
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('account',coalesce(l.account,u.id),
      'username',c.username,'card',l.position_no,'name',l.card_name)),'[]') into result
      from teamarena.champion_links l
      left join teamarena.setup_codes c on encode(c.code_hash,'hex')=l.invite_marker and c.expires_at>now()
      left join auth.users u on l.invite_marker=u.raw_app_meta_data->>'teamarena_activation'
      where l.report_date=period and coalesce(l.account::text,u.id::text,c.username) is not null;
    return jsonb_build_object('links',result);
  end if;

  -- Only the marker issued and verified during account activation can claim a reservation.
  if action='open' then
    update teamarena.champion_links set account=actor,invite_marker=null
      where invite_marker=(select raw_app_meta_data->>'teamarena_activation' from auth.users where id=actor);
  end if;
  select * into link from teamarena.champion_links where account=actor and report_date=period;
  if found then
    packet:=teamarena.current_standings(null);
    person:=packet->'people'->(link.position_no-1);
    if person->>'name' is distinct from link.card_name then person:=null; end if;
  end if;
  if person is null then return jsonb_build_object('prices',catalog,'card',0); end if;

  select * into award from teamarena.login_awards where account=actor and store_day=today;
  if not found and action='open' then
    score:=teamarena.card_score(person,packet->'goals');
    insert into teamarena.login_awards(account,store_day,score,amount)
      values(actor,today,score,20+round(coalesce(score,0))::integer) returning * into award;
    awarded:=true;
  end if;
  select coalesce((select sum(amount) from teamarena.login_awards where account=actor),0)
    -coalesce((select sum(cost) from teamarena.champion_items where account=actor),0) into balance;
  if action<>'open' then
    price:=(catalog->>choice)::int;
    if price is null then raise exception 'Unknown item'; end if;
    slot:=case when choice in ('ember','frost','aurora') then 'frame' else 'sound' end;
    if not exists(select 1 from teamarena.champion_items where account=actor and item=choice) then
      if action<>'buy' or balance<price then raise exception 'Unavailable'; end if;
      insert into teamarena.champion_items(account,item,category,cost) values(actor,choice,slot,price);
      balance:=balance-price;
    end if;
    if action='clear' then
      update teamarena.champion_items set equipped=false where account=actor and item=choice;
    else
      update teamarena.champion_items set equipped=false where account=actor and category=slot and equipped;
      update teamarena.champion_items set equipped=true where account=actor and item=choice;
    end if;
  end if;
  return jsonb_build_object('prices',catalog,'card',link.position_no,'name',link.card_name,'date',period,
    'balance',balance,'amount',coalesce(award.amount,0),'score',award.score,'awarded',awarded,
    'owned',coalesce((select jsonb_agg(item) from teamarena.champion_items where account=actor),'[]'),
    'equipped',coalesce((select jsonb_agg(item) from teamarena.champion_items where account=actor and equipped),'[]'));
end;
$$;
revoke all on function teamarena.champion_rewards(text,jsonb) from public,anon,authenticated;
grant execute on function teamarena.champion_rewards(text,jsonb) to authenticated;
create function public.champion_rewards(action text,args jsonb default '{}') returns jsonb
language sql security invoker set search_path='' as $$
  select teamarena.champion_rewards(action,args)
$$;
revoke all on function public.champion_rewards(text,jsonb) from public,anon,authenticated;
grant execute on function public.champion_rewards(text,jsonb) to authenticated;
