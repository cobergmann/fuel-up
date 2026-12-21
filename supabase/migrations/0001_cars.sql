-- Fuel Up: cars per account. Run once per Supabase project (dev, then prod):
-- Supabase dashboard → SQL Editor → New query → paste this file → Run.

create table if not exists public.cars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Model id from src/lib/vehicles.ts (the supported model list lives in code).
  model_id text not null,
  fuel text not null check (fuel in ('petrol', 'diesel')),
  -- The driver's own figure in l/100 km; null = use the model's typical consumption.
  own_consumption numeric(4, 1) check (own_consumption is null or own_consumption between 2 and 30),
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists cars_user_id_idx on public.cars (user_id);

-- Row-level security: each user sees and changes only their own cars.
alter table public.cars enable row level security;

drop policy if exists "cars: owner reads" on public.cars;
create policy "cars: owner reads" on public.cars for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "cars: owner inserts" on public.cars;
create policy "cars: owner inserts" on public.cars for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists "cars: owner updates" on public.cars;
create policy "cars: owner updates" on public.cars for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "cars: owner deletes" on public.cars;
create policy "cars: owner deletes" on public.cars for delete to authenticated using (user_id = (select auth.uid()));
