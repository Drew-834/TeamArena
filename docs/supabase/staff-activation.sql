-- Auth inserts and access-list inserts must succeed or fail together.
-- This only consumes a code for an internal alias with a server-issued marker.
create function teamarena.finish_staff_activation() returns trigger
language plpgsql security definer set search_path='' as $$
declare
    marker text := new.raw_app_meta_data->>'teamarena_activation';
    approved text;
begin
    if marker is null then return new; end if;
    delete from teamarena.setup_codes c
    where new.email = c.username || '@staff.teamarena.invalid'
      and encode(c.code_hash,'hex') = marker
      and c.expires_at > clock_timestamp()
      and exists(select 1 from teamarena.access_list a
        where a.user_id=c.issued_by and a.access_level='owner')
    returning c.access_level into approved;
    if approved is null or approved not in ('admin','advisor') then
        raise exception 'Inactive staff invitation';
    end if;
    insert into teamarena.access_list(user_id,access_level) values(new.id,approved);
    return new;
end $$;
revoke all on function teamarena.finish_staff_activation() from public,anon,authenticated;
create trigger teamarena_finish_staff_activation after insert on auth.users
for each row when (new.raw_app_meta_data ? 'teamarena_activation')
execute function teamarena.finish_staff_activation();
