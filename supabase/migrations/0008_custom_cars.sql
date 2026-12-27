-- Fuel Up: cars that are not on the supported model list, entered by the driver.
-- Run once per Supabase project, after 0007: SQL Editor → New query → paste → Run.
--
-- A car is either a listed model (model_id) or the driver's own entry (custom_name, custom_tank_l
-- and own_consumption, because there is no typical figure to fall back on). Existing cars don't change.

alter table public.cars
  alter column model_id drop not null,
  add column if not exists custom_name text check (char_length(btrim(custom_name)) between 2 and 60),
  -- Litres. The minimum also catches US gallons entered by mistake.
  add column if not exists custom_tank_l numeric(4, 1) check (custom_tank_l between 20 and 150),
  drop constraint if exists cars_listed_or_custom,
  add constraint cars_listed_or_custom check (
    (model_id is not null and custom_name is null and custom_tank_l is null)
    or (model_id is null and custom_name is not null and custom_tank_l is not null and own_consumption is not null)
  );
