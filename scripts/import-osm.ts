/**
 * Monthly import of Austria's fuel stations and motorway service areas from OpenStreetMap
 * into the station master list (supabase/migrations/0003_stations.sql).
 *
 * Input: the Geofabrik Austria extract, filtered and exported by osmium (see
 * .github/workflows/import-osm.yml, which runs it monthly):
 *   osmium tags-filter austria-latest.osm.pbf nwr/amenity=fuel nwr/highway=services -o filtered.osm.pbf
 *   osmium export filtered.osm.pbf -f geojsonseq --add-unique-id=type_id -o features.geojsonseq
 * plus Austria's boundary (the ISO3166-1=AT relation) exported the same way as boundary.geojsonseq.
 * Run: SUPABASE_URL=... SUPABASE_SECRET_KEY=... npx tsx scripts/import-osm.ts features.geojsonseq boundary.geojsonseq
 *
 * What it does:
 * 1. Replaces the service areas (highway=services) from their OpenStreetMap outlines.
 * 2. Updates stations already linked to an OpenStreetMap ID; adds new ones. A new OpenStreetMap
 *    station first tries to match a station known only from E-Control (mutual nearest, 150 m).
 * 3. Sets active = false on stations OpenStreetMap no longer has, unless E-Control returned them
 *    in the last 90 days. Nothing is deleted.
 * 4. Recomputes the motorway flags.
 *
 * Map data © OpenStreetMap contributors, ODbL.
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { mutualNearest } from "../src/lib/stations/match";
import { parseBoundary, parseOsmFeatures } from "../src/lib/stations/osm";

const KEEP_IF_ECONTROL_DAYS = 90;
const BATCH = 500;

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error("SUPABASE_URL and SUPABASE_SECRET_KEY must be set.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

/** Every row of a table, paged past Supabase's 1000-row limit. */
async function all<T>(table: string, columns: string, orderBy: string[]): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from(table).select(columns);
    for (const c of orderBy) q = q.order(c);
    const { data, error } = await q.range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...(data as T[]));
    if (data.length < 1000) return out;
  }
}

async function inBatches<T>(rows: T[], fn: (batch: T[]) => Promise<void>) {
  for (let i = 0; i < rows.length; i += BATCH) await fn(rows.slice(i, i + BATCH));
}

function check(error: { message: string } | null, what: string) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

async function main() {
  const [file, boundaryFile] = process.argv.slice(2);
  if (!file || !boundaryFile) throw new Error("Usage: npx tsx scripts/import-osm.ts <features.geojsonseq> <boundary.geojsonseq>");
  const boundary = parseBoundary(readFileSync(boundaryFile, "utf8"));
  const { stations: osm, serviceAreas } = parseOsmFeatures(readFileSync(file, "utf8"), boundary);
  console.log(`OpenStreetMap fuel stations: ${osm.length}, service areas: ${serviceAreas.length}`);
  if (osm.length < 1000) throw new Error("Fewer than 1000 stations for Austria: the extract looks incomplete. Nothing changed.");

  // 1. Service areas.
  for (const a of serviceAreas) {
    const { error } = await db.rpc("upsert_service_area", { p_osm_id: a.sourceId, p_name: a.name, p_geojson: a.geojson });
    check(error, `service area ${a.sourceId}`);
  }

  // 2. Stations.
  const sources = await all<{ source: string; source_id: string; station_id: string; last_seen: string }>(
    "station_sources",
    "source, source_id, station_id, last_seen",
    ["source", "source_id"],
  );
  const osmLinks = new Map(sources.filter((s) => s.source === "osm").map((s) => [s.source_id, s.station_id]));
  const withOsm = new Set(sources.filter((s) => s.source === "osm").map((s) => s.station_id));

  // E-Control-only stations: a new OpenStreetMap station may be one of them.
  const ecOnlyIds = new Set(sources.filter((s) => s.source === "econtrol" && !withOsm.has(s.station_id)).map((s) => s.station_id));
  const ecOnly = (await all<{ id: string; lat: number; lng: number }>("stations", "id, lat, lng", ["id"])).filter((s) => ecOnlyIds.has(s.id));

  const existing = osm.filter((s) => osmLinks.has(s.sourceId));
  const fresh = osm.filter((s) => !osmLinks.has(s.sourceId));
  const matches = mutualNearest(
    fresh.map((s) => ({ id: s.sourceId, lat: s.lat, lng: s.lng })),
    ecOnly,
  );

  const stationRow = (id: string | undefined, s: (typeof osm)[number]) => ({
    ...(id ? { id } : {}),
    name: s.name,
    brand: s.brand,
    opening_hours: s.openingHours,
    lat: s.lat,
    lng: s.lng,
    active: true,
  });

  // Known stations, and E-Control-only stations that OpenStreetMap now also has: update in place.
  const updates = [
    ...existing.map((s) => stationRow(osmLinks.get(s.sourceId), s)),
    ...fresh.filter((s) => matches.has(s.sourceId)).map((s) => stationRow(matches.get(s.sourceId), s)),
  ];
  await inBatches(updates, async (b) => check((await db.from("stations").upsert(b, { onConflict: "id" })).error, "update stations"));
  for (const s of fresh) if (matches.has(s.sourceId)) osmLinks.set(s.sourceId, matches.get(s.sourceId)!);

  // New stations.
  const brandNew = fresh.filter((s) => !matches.has(s.sourceId));
  await inBatches(brandNew, async (b) => {
    const { data, error } = await db.from("stations").insert(b.map((s) => stationRow(undefined, s))).select("id");
    check(error, "insert stations");
    data!.forEach((row, i) => osmLinks.set(b[i].sourceId, row.id));
  });

  const now = new Date().toISOString();
  await inBatches(osm, async (b) =>
    check(
      (
        await db.from("station_sources").upsert(
          b.map((s) => ({ source: "osm", source_id: s.sourceId, station_id: osmLinks.get(s.sourceId)!, name: s.name, lat: s.lat, lng: s.lng, last_seen: now })),
          { onConflict: "source,source_id" },
        )
      ).error,
      "station sources",
    ),
  );
  console.log(`stations: ${existing.length} updated, ${matches.size} linked to E-Control-only stations, ${brandNew.length} new`);

  // 3. Stations gone from OpenStreetMap and not seen by E-Control recently.
  const recentEc = Date.now() - KEEP_IF_ECONTROL_DAYS * 86_400_000;
  const keptByEc = new Set(sources.filter((s) => s.source === "econtrol" && Date.parse(s.last_seen) >= recentEc).map((s) => s.station_id));
  const inOsm = new Set(osm.map((o) => o.sourceId));
  const gone = [...new Set(sources.filter((s) => s.source === "osm" && !inOsm.has(s.source_id)).map((s) => s.station_id))].filter((id) => !keptByEc.has(id));
  await inBatches(gone, async (b) => check((await db.from("stations").update({ active: false }).in("id", b)).error, "deactivate"));
  console.log(`deactivated: ${gone.length}`);

  // 4. Motorway flags.
  const { data: flagged, error } = await db.rpc("refresh_motorway_flags");
  check(error, "refresh motorway flags");
  console.log(`motorway flags changed: ${flagged} stations`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
