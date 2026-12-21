-- Fuel Up: station master list (PRD, "Definitions").
-- Run once per Supabase project, after 0001 and 0002: SQL Editor → New query → paste → Run.
--
-- stations         our own station records, one per physical station
-- station_sources  each station's ID at each source (OpenStreetMap, E-Control, later others)
-- service_areas    OpenStreetMap motorway service areas (highway=services), for the motorway flag
--
-- Signed-in users can read all three. Only the server (secret key) writes: the monthly
-- OpenStreetMap import and the matching of E-Control stations seen during planning.

create extension if not exists postgis with schema extensions;

create table if not exists public.stations (
  id uuid primary key default gen_random_uuid(),
  country text not null default 'AT',
  name text,
  brand text,
  lat double precision not null,
  lng double precision not null,
  -- Kept in step with lat/lng by the stations_motorway trigger.
  location extensions.geography(point, 4326),
  -- OpenStreetMap opening_hours, used only where the price source has none.
  opening_hours text,
  -- Inside, or within 30 m of, a motorway service area. Set by trigger and by refresh_motorway_flags().
  motorway boolean not null default false,
  -- False once a station has disappeared from every source. Kept, not deleted.
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists stations_location_idx on public.stations using gist (location);
create index if not exists stations_lat_lng_idx on public.stations (lat, lng);

create table if not exists public.station_sources (
  source text not null check (source in ('osm', 'econtrol')),
  source_id text not null,
  station_id uuid not null references public.stations (id) on delete cascade,
  name text,
  address text,
  lat double precision not null,
  lng double precision not null,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (source, source_id)
);

create index if not exists station_sources_station_idx on public.station_sources (station_id);

create table if not exists public.service_areas (
  osm_id text primary key,
  name text,
  area extensions.geography(multipolygon, 4326) not null,
  updated_at timestamptz not null default now()
);

create index if not exists service_areas_area_idx on public.service_areas using gist (area);

-- Location and motorway flag for new or moved stations.
create or replace function public.set_station_motorway() returns trigger
language plpgsql set search_path = public, extensions as $$
begin
  new.location := st_setsrid(st_makepoint(new.lng, new.lat), 4326)::geography;
  new.motorway := exists (select 1 from public.service_areas a where st_dwithin(a.area, new.location, 30));
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists stations_motorway on public.stations;
create trigger stations_motorway before insert or update of lat, lng on public.stations
  for each row execute function public.set_station_motorway();

-- Recomputes every station's motorway flag, after the service areas change.
create or replace function public.refresh_motorway_flags() returns integer
language sql set search_path = public, extensions as $$
  with upd as (
    update public.stations s
    set motorway = exists (select 1 from public.service_areas a where st_dwithin(a.area, s.location, 30))
    returning 1
  )
  select count(*)::integer from upd;
$$;

-- Replaces one service area from GeoJSON (MultiPolygon), for the import.
create or replace function public.upsert_service_area(p_osm_id text, p_name text, p_geojson jsonb) returns void
language sql set search_path = public, extensions as $$
  insert into public.service_areas (osm_id, name, area, updated_at)
  values (p_osm_id, p_name, st_multi(st_setsrid(st_geomfromgeojson(p_geojson::text), 4326))::geography, now())
  on conflict (osm_id) do update set name = excluded.name, area = excluded.area, updated_at = now();
$$;

revoke execute on function public.refresh_motorway_flags() from public, anon, authenticated;
revoke execute on function public.upsert_service_area(text, text, jsonb) from public, anon, authenticated;

-- Read access for signed-in users; no writes (the secret key bypasses RLS for the server).
alter table public.stations enable row level security;
alter table public.station_sources enable row level security;
alter table public.service_areas enable row level security;

drop policy if exists "stations: signed-in read" on public.stations;
create policy "stations: signed-in read" on public.stations for select to authenticated using (true);
drop policy if exists "station_sources: signed-in read" on public.station_sources;
create policy "station_sources: signed-in read" on public.station_sources for select to authenticated using (true);
drop policy if exists "service_areas: signed-in read" on public.service_areas;
create policy "service_areas: signed-in read" on public.service_areas for select to authenticated using (true);

grant select on public.stations, public.station_sources, public.service_areas to authenticated;
revoke all on public.stations, public.station_sources, public.service_areas from anon;
grant all on public.stations, public.station_sources, public.service_areas to service_role;
grant execute on function public.refresh_motorway_flags() to service_role;
grant execute on function public.upsert_service_area(text, text, jsonb) to service_role;
