-- Fuel Up: the quick finder, for visitors without an account.
-- Run once per Supabase project, after 0007: SQL Editor → New query → paste → Run.
--
-- Anyone can use it, and every search costs Google calls, so its use is limited per day. The limits
-- are in planner_settings; the next search uses them. Only the server (service_role) can count a use.

alter table public.planner_settings
  -- How much cheaper a station has to be for each extra minute of driving, cents per litre.
  -- 0.5 means a 5-minute detour has to save 2.5 cents per litre: €1 on 40 litres.
  add column if not exists quick_detour_ct_per_min numeric not null default 0.5 check (quick_detour_ct_per_min >= 0),
  -- Searches a day: all visitors together, and one visitor (IP address).
  add column if not exists quick_searches_per_day integer not null default 20 check (quick_searches_per_day >= 0),
  add column if not exists quick_searches_per_visitor integer not null default 5 check (quick_searches_per_visitor >= 0),
  -- Address lookups a day. Typing one address takes several.
  add column if not exists quick_lookups_per_day integer not null default 300 check (quick_lookups_per_day >= 0),
  add column if not exists quick_lookups_per_visitor integer not null default 60 check (quick_lookups_per_visitor >= 0);

create table if not exists public.quick_usage (
  day date not null,
  kind text not null check (kind in ('search', 'lookup')),
  -- A keyed hash of the IP address, never the address itself. Empty = all visitors together.
  visitor text not null,
  used integer not null default 0,
  primary key (day, kind, visitor)
);

alter table public.quick_usage enable row level security;
revoke all on table public.quick_usage from anon, authenticated;
grant select, insert, update, delete on table public.quick_usage to service_role;
grant select on table public.planner_settings to service_role;

-- Counts one use if both limits allow it. Returns 'ok', or the limit that was reached: 'visitor' or 'total'.
create or replace function public.take_quick_use(p_kind text, p_visitor text) returns text
language plpgsql set search_path = public as $$
declare
  today date := (now() at time zone 'Europe/Vienna')::date;
  total integer;
  own integer;
  max_total integer;
  max_own integer;
begin
  select case p_kind when 'search' then quick_searches_per_day else quick_lookups_per_day end,
         case p_kind when 'search' then quick_searches_per_visitor else quick_lookups_per_visitor end
    into max_total, max_own from planner_settings;
  -- Updating the shared row first makes simultaneous calls wait for each other.
  insert into quick_usage (day, kind, visitor) values (today, p_kind, '')
    on conflict (day, kind, visitor) do update set used = quick_usage.used
    returning used into total;
  -- Nothing about a visitor is kept longer than needed.
  delete from quick_usage where day < today and kind = p_kind;
  select used into own from quick_usage where day = today and kind = p_kind and visitor = p_visitor;
  if coalesce(own, 0) >= max_own then return 'visitor'; end if;
  if total >= max_total then return 'total'; end if;
  update quick_usage set used = used + 1 where day = today and kind = p_kind and visitor = '';
  insert into quick_usage (day, kind, visitor, used) values (today, p_kind, p_visitor, 1)
    on conflict (day, kind, visitor) do update set used = quick_usage.used + 1;
  return 'ok';
end $$;

revoke execute on function public.take_quick_use(text, text) from public, anon, authenticated;
grant execute on function public.take_quick_use(text, text) to service_role;
