-- Fuel Up: stops fill the tank or top up just enough, so there is no smallest stop any more.
-- Run once per Supabase project, after 0006: SQL Editor → New query → paste → Run.
--
-- user_settings only held each user's smallest stop, so the table goes too.

alter table public.planner_settings
  -- To arrive with a full tank, the last stop is at most this far before the destination, km.
  -- Rental companies that set a limit for the last fill-up seem to ask for about 10 to 16 km (see README).
  add column if not exists full_tank_within_km numeric not null default 10 check (full_tank_within_km between 1 and 100),
  drop column if exists min_stop_l;

drop table if exists public.user_settings;
