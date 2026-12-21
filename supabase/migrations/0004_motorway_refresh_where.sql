-- Fuel Up: fix refresh_motorway_flags() for Supabase's safe-update rule
-- ("UPDATE requires a WHERE clause"). Updates only stations whose flag changes,
-- and returns how many changed. Run after 0003.

create or replace function public.refresh_motorway_flags() returns integer
language sql set search_path = public, extensions as $$
  with flags as (
    select s.id, exists (select 1 from public.service_areas a where st_dwithin(a.area, s.location, 30)) as motorway
    from public.stations s
  ),
  upd as (
    update public.stations s
    set motorway = f.motorway
    from flags f
    where f.id = s.id and s.motorway is distinct from f.motorway
    returning 1
  )
  select count(*)::integer from upd;
$$;

revoke execute on function public.refresh_motorway_flags() from public, anon, authenticated;
grant execute on function public.refresh_motorway_flags() to service_role;
