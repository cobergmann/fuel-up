-- Fuel Up: planning values and each user's own choices.
-- Run once per Supabase project, after 0004: SQL Editor → New query → paste → Run.
--
-- planner_settings  the values every plan uses, in one row. Change them here in the SQL Editor or
--                   the Table Editor; the next plan uses them. Users can read but not change them.
-- user_settings     what a user has set for themselves. Null = use the value in planner_settings.

create table if not exists public.planner_settings (
  -- Always true, so there can only ever be one row.
  id boolean primary key default true check (id),
  -- Range always left in the tank, km.
  safety_reserve_km numeric not null default 50 check (safety_reserve_km >= 0),
  -- Range left when a car's fuel warning comes on, km. For the "without a plan" comparison.
  low_fuel_warning_km numeric not null default 70 check (low_fuel_warning_km >= 0),
  -- A stop that adds less than this counts as on the route, minutes. Also the first detour limit.
  on_route_detour_min numeric not null default 1 check (on_route_detour_min > 0),
  detour_limit_2_min numeric not null default 2 check (detour_limit_2_min > 0),
  detour_limit_3_min numeric not null default 5 check (detour_limit_3_min > 0),
  max_stops integer not null default 3 check (max_stops between 1 and 3),
  -- Smallest stop worth making, €. The default for users who have not set their own.
  min_stop_eur numeric not null default 20 check (min_stop_eur between 5 and 100),
  -- What each extra stop has to save over a plan with fewer stops, €.
  extra_stop_eur numeric not null default 3 check (extra_stop_eur >= 0),
  -- What a plan has to save over a quicker one, or over no plan, €.
  min_plan_gap_eur numeric not null default 1 check (min_plan_gap_eur >= 0),
  -- Estimated markup at motorway stations that show no price: 0.15 = 15%.
  motorway_surcharge numeric not null default 0.15 check (motorway_surcharge >= 0),
  -- Warn when a station closes within this many minutes of arriving.
  closing_warning_min numeric not null default 30 check (closing_warning_min >= 0),
  -- Say that prices may change when leaving later than this many minutes from now.
  departure_notice_min numeric not null default 30 check (departure_notice_min >= 0),
  latest_departure_hours numeric not null default 24 check (latest_departure_hours > 0)
);

insert into public.planner_settings (id) values (true) on conflict (id) do nothing;

create table if not exists public.user_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  min_stop_eur numeric check (min_stop_eur is null or min_stop_eur between 5 and 100)
);

alter table public.planner_settings enable row level security;
alter table public.user_settings enable row level security;

drop policy if exists "planner_settings: signed-in users read" on public.planner_settings;
create policy "planner_settings: signed-in users read" on public.planner_settings for select to authenticated using (true);

drop policy if exists "user_settings: owner reads" on public.user_settings;
create policy "user_settings: owner reads" on public.user_settings for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "user_settings: owner inserts" on public.user_settings;
create policy "user_settings: owner inserts" on public.user_settings for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists "user_settings: owner updates" on public.user_settings;
create policy "user_settings: owner updates" on public.user_settings for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on table public.planner_settings, public.user_settings from anon, authenticated;
grant select on table public.planner_settings to authenticated;
grant select, insert, update on table public.user_settings to authenticated;
