-- Signed-in users reach public.cars through the Data API. Newer Supabase projects do not
-- grant table access automatically, so grant it explicitly. Row-level security (0001)
-- still limits every row to its owner. Signed-out visitors (anon) get nothing.
grant select, insert, update, delete on table public.cars to authenticated;
revoke all on table public.cars from anon;
