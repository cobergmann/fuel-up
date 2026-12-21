# Fuel Up

Plans the cheapest fuel stops for a car trip within Austria, before departure, and shows the saving against stopping at the next station after the low-fuel warning.

Stack: Next.js (TypeScript) on Vercel, Supabase (Postgres + PostGIS + Auth), Google Routes API and Places Autocomplete, E-Control fuel prices, OpenStreetMap stations.

## Develop

```bash
cp .env.example .env.local   # fill in the keys
npm install
npm run dev
npm test
```

## Layout

- `src/lib/settings.ts`: PRD backend settings, overridable via `FUEL_*` env vars
- `src/lib/vehicles.ts`: supported car models (tank, typical consumption)
- `src/lib/planner/`: plan calculation (greedy stop picker, baseline, plan selection, 12:00 price rule), pure and unit-tested
- `src/lib/stations/`: E-Control prices, opening hours, station matching and the master list
- `supabase/migrations/`: run in order in the Supabase SQL Editor
- `scripts/import-osm.ts`: OpenStreetMap import into the station master list

## Station data

Stops are only ever recommended from E-Control's live answer at planning time, so a recommended station is one E-Control lists right then. The master list (OpenStreetMap plus every E-Control station seen) adds the motorway flag, opening hours where E-Control has none, and the on-route stations E-Control does not return, for the baseline only.

The import runs from the **Import OpenStreetMap stations** GitHub Action, with repository secrets `SUPABASE_URL` and `SUPABASE_SECRET_KEY`. Run it by hand from the Actions tab. The monthly schedule runs only when the repository variable `OSM_IMPORT_SCHEDULE` is `on`.

`SUPABASE_SECRET_KEY` in Vercel is optional. Without it, trips still read the master list but don't save new E-Control stations to it.

Map data © OpenStreetMap contributors (ODbL).
