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
