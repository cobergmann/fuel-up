# Fuel Up

Plans the cheapest fuel stops in Austria for a car trip, before departure, and shows the saving against stopping at the next station after the low-fuel warning.

Stack: Next.js (TypeScript) on Vercel, Supabase (Postgres + PostGIS + Auth), Google Routes API and Places Autocomplete, E-Control fuel prices, OpenStreetMap stations.

## Develop

```bash
cp .env.example .env.local   # fill in the keys
npm install
npm run dev
npm test
```

## Layout

- `src/lib/settings.ts`: loads the planning values from the database (`planner_settings`); technical limits have `FUEL_*` env vars
- `src/lib/vehicles.ts`: supported car models (tank, typical consumption)
- `src/lib/planner/`: plan calculation (best stop combination, baseline, plan selection, 12:00 price rule), pure and unit-tested
- `src/lib/stations/`: E-Control prices, opening hours, station matching and the master list
- `supabase/migrations/`: run in order in the Supabase SQL Editor
- `scripts/import-osm.ts`: OpenStreetMap import into the station master list

## Stops

The planner compares complete plans of up to three stops. Every stop fills the tank, with one exception below. Each extra stop must save at least €3 over a plan with fewer stops, compared on the same litres; €3 is a product choice, not measured Austrian behaviour.

When a cheaper station comes after a dearer one, the planner may add one more plan with a top-up: buy just enough to reach the cheaper station with the safety reserve intact, then fill up there. Top-ups under 5 L are rounded up to 5 L (`MIN_TOP_UP_L`), because some stations tell customers that is their minimum. It has to pass the same rules as any other plan (€3 per extra stop, €1 over a plan that is as quick), is never listed first, and always stands next to a plan that fills up at every stop. It is labelled "Cheapest" when it is.

Plans keep the safety reserve (`safety_reserve_km`) when reaching a station and stay within the detour limits. If a trip needs fuel and no plan manages that, the planner first measures more stations, then uses the reserve to reach one, a fifth at a time, and then accepts a longer detour (`rungs` in `src/lib/planner/plan.ts`). The plan says which limit it broke. The reserve always holds at the destination. Whether the tank lasts is checked against the route plus the detour’s own distance; savings leave out the fuel a detour uses.

Drivers can tick "Arrive with a full tank". The last stop is then the cheapest one within 10 km of the destination that fits the plan, and is suggested even if it saves nothing. If no station that close works, the planner looks further out and says so. The 10 km (`full_tank_within_km`) is meant for rental cars: search summaries put Hertz Germany at 15 km and Dollar and Thrifty at 10 miles, and one comparison site says some Avis stations ask for 10 km. These were not checked against the contracts themselves, and many companies only say "near the return station".

The results page explains these limits. Change the values in the `planner_settings` table; the next plan uses them.

## Quick finder

Visitors without an account get a one-screen search on the start page (`src/app/quick/`, `src/lib/planner/quick.ts`): location or start address, destination, range left, and petrol or diesel. It names one station. Signed-in users get the trip planner instead.

It picks the lowest price after a mark-up for each minute of detour (`quick_detour_ct_per_min`, 0.5 cents per litre: our own judgement), and follows the planner's reserve and detour limits. It doesn't know the tank size or consumption, so it shows no savings in euros and plans one stop only.

Trips may start, end or pass through any country. Everything outside Austria is a stretch without stations, because we only have Austrian prices. The search gives up only if the route never enters Austria, the range left doesn't last until it does, or no station there works. The address search covers 15 countries (`EUROPE_REGIONS` in `src/lib/google/live.ts`).

The search is open to anyone and costs Google calls, so its use is limited per day, in total and per IP address (`quick_*` in `planner_settings`). Uses are counted under a keyed hash of the IP address, removed on the first use of the next day. Locations and trips are not stored. In live mode it needs `SUPABASE_SECRET_KEY` and migration 0008; without either, it refuses to search and asks visitors to sign in.

## Germany

Trips may start, end or pass through Germany, but stops are only ever in Austria: we have no German prices, and Austria's average was lower in about 99% of weeks since 2005 (EU Weekly Oil Bulletin). The planner treats Germany as a stretch without stations. A trip is refused only if it can’t reach the next Austrian station there, or would arrive with less than the safety reserve. If waiting for the fuel warning would mean stopping in Germany, the saving is measured against Germany's average price (`src/lib/stations/bulletin.ts`). The trip planner refuses routes through any other country; the quick finder takes them.

## Station data

Stops are only ever recommended from E-Control's live answer at planning time, so a recommended station is one E-Control lists right then. The master list (OpenStreetMap plus every E-Control station seen) adds the motorway flag, opening hours where E-Control has none, and the on-route stations E-Control does not return, for the baseline only.

The import runs from the **Import OpenStreetMap stations** GitHub Action. It downloads Geofabrik's Austria extract and filters it with osmium. `SUPABASE_URL` and `SUPABASE_SECRET_KEY` are secrets of the GitHub environments `dev` and `prod`. Run it by hand from the Actions tab and pick the environment. The monthly schedule always imports into `prod`, and runs only when the repository variable `OSM_IMPORT_SCHEDULE` is `on`.

Without `SUPABASE_SECRET_KEY` in Vercel, trips still read the master list but don't save new E-Control stations to it, and the quick finder is off.

Map data © OpenStreetMap contributors (ODbL).
