-- Fuel Up: the smallest stop worth making is in litres, not euros.
-- In euros, a cheaper station needed a bigger fill to qualify, and a very cheap one never did.
-- Run once per Supabase project, after 0005: SQL Editor → New query → paste → Run.
--
-- Minimums users already set in euros are dropped, not converted: they get the default again.

alter table public.planner_settings
  -- Smallest stop worth making, litres. The default for users who have not set their own.
  add column if not exists min_stop_l numeric not null default 12 check (min_stop_l between 5 and 30),
  drop column if exists min_stop_eur;

alter table public.user_settings
  add column if not exists min_stop_l numeric check (min_stop_l is null or min_stop_l between 5 and 30),
  drop column if exists min_stop_eur;
