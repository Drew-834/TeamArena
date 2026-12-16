create table teamarena.access_list (
  user_id uuid primary key references auth.users(id) on delete cascade,
  access_level text not null check (access_level in ('advisor','admin','owner','blocked')),
  created_at timestamptz not null default now()
);
alter table teamarena.access_list enable row level security;
revoke all on teamarena.access_list from public,anon,authenticated;
grant usage on schema teamarena to authenticated;
grant select (user_id,access_level) on teamarena.access_list to authenticated;
create policy own_membership on teamarena.access_list for select to authenticated
using (user_id = (select auth.uid()));
create function teamarena.my_access() returns text language sql stable security invoker set search_path='' as $$
 select access_level from teamarena.access_list where user_id=(select auth.uid())
$$;
revoke all on function teamarena.my_access() from public,anon;
grant execute on function teamarena.my_access() to authenticated;
