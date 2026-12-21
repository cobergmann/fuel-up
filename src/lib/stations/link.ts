import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EControlStation } from "./econtrol";
import { mutualNearest, type Point } from "./match";

/** What the master list knows about a station E-Control returned. */
export type Linked = { stationId: string | null; motorway: boolean; osmOpeningHours: string | null };

/** A station in the master list that E-Control has never returned (OpenStreetMap only). */
export type MasterStation = { id: string; name: string | null; lat: number; lng: number; motorway: boolean };

type StationRow = {
  id: string;
  name: string | null;
  lat: number;
  lng: number;
  motorway: boolean;
  opening_hours: string | null;
  station_sources: { source: string; source_id: string }[];
};

const PAGE = 1000;
const PAD_DEG = 0.02; // ~2 km

/** All master-list stations in a bounding box, with their source IDs. Paged past Supabase's row limit. */
export async function stationsInBox(
  db: SupabaseClient,
  box: { minLat: number; maxLat: number; minLng: number; maxLng: number },
): Promise<StationRow[]> {
  const rows: StationRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("stations")
      .select("id, name, lat, lng, motorway, opening_hours, station_sources(source, source_id)")
      .eq("active", true)
      .gte("lat", box.minLat).lte("lat", box.maxLat)
      .gte("lng", box.minLng).lte("lng", box.maxLng)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`stations: ${error.message}`);
    rows.push(...(data as StationRow[]));
    if (!data || data.length < PAGE) return rows;
  }
}

export function boxAround(points: { lat: number; lng: number }[]) {
  return {
    minLat: Math.min(...points.map((p) => p.lat)) - PAD_DEG,
    maxLat: Math.max(...points.map((p) => p.lat)) + PAD_DEG,
    minLng: Math.min(...points.map((p) => p.lng)) - PAD_DEG,
    maxLng: Math.max(...points.map((p) => p.lng)) + PAD_DEG,
  };
}

/**
 * Links the E-Control stations found for a trip to the master list (PRD, "Same station across
 * providers"), and returns the master-list stations along the way that E-Control never returned.
 *
 * Reads use the signed-in user's client. Writes (new links, new stations, last_seen) need the
 * secret-key client; without it, matches are computed for this trip only and not saved.
 */
export async function linkEControl(
  reader: SupabaseClient,
  writer: SupabaseClient | null,
  found: EControlStation[],
  routeBox: { minLat: number; maxLat: number; minLng: number; maxLng: number },
): Promise<{ linked: Map<number, Linked>; osmOnly: MasterStation[] }> {
  const linked = new Map<number, Linked>();
  if (!found.length) return { linked, osmOnly: [] };

  const rows = await stationsInBox(reader, routeBox);
  const byEControl = new Map<string, StationRow>();
  for (const r of rows) for (const s of r.station_sources) if (s.source === "econtrol") byEControl.set(s.source_id, r);

  const known = found.filter((s) => byEControl.has(String(s.id)));
  const unknown = found.filter((s) => !byEControl.has(String(s.id)));
  for (const s of known) {
    const r = byEControl.get(String(s.id))!;
    linked.set(s.id, { stationId: r.id, motorway: r.motorway, osmOpeningHours: r.opening_hours });
  }

  // Match unknown E-Control stations against OpenStreetMap stations not yet linked to E-Control.
  // The reverse check runs against every E-Control record in the area, known ones included.
  const osmFree = rows.filter((r) => r.station_sources.some((s) => s.source === "osm") && !r.station_sources.some((s) => s.source === "econtrol"));
  const ecPoints: Point[] = [
    ...unknown.map((s) => ({ id: `new:${s.id}`, lat: s.lat, lng: s.lng })),
    ...[...byEControl.entries()].map(([id, r]) => ({ id: `known:${id}`, lat: r.lat, lng: r.lng })),
  ];
  const matches = mutualNearest(ecPoints, osmFree.map((r) => ({ id: r.id, lat: r.lat, lng: r.lng })));
  const osmById = new Map(osmFree.map((r) => [r.id, r]));

  const newLinks: { source: string; source_id: string; station_id: string; name: string; address: string; lat: number; lng: number }[] = [];
  const unmatched: EControlStation[] = [];
  for (const s of unknown) {
    const osmId = matches.get(`new:${s.id}`);
    const osm = osmId ? osmById.get(osmId) : undefined;
    if (osm) {
      linked.set(s.id, { stationId: osm.id, motorway: osm.motorway, osmOpeningHours: osm.opening_hours });
      newLinks.push({ source: "econtrol", source_id: String(s.id), station_id: osm.id, name: s.name, address: `${s.address}, ${s.postalCode} ${s.city}`, lat: s.lat, lng: s.lng });
    } else {
      unmatched.push(s);
      linked.set(s.id, { stationId: null, motorway: false, osmOpeningHours: null });
    }
  }

  if (writer) {
    // A price-source station without a match becomes a new station, so no price is lost.
    if (unmatched.length) {
      const { data, error } = await writer
        .from("stations")
        .insert(unmatched.map((s) => ({ name: s.name, lat: s.lat, lng: s.lng })))
        .select("id, motorway");
      if (!error && data) {
        data.forEach((row, i) => {
          const s = unmatched[i];
          linked.set(s.id, { stationId: row.id, motorway: row.motorway, osmOpeningHours: null });
          newLinks.push({ source: "econtrol", source_id: String(s.id), station_id: row.id, name: s.name, address: `${s.address}, ${s.postalCode} ${s.city}`, lat: s.lat, lng: s.lng });
        });
      }
    }
    const now = new Date().toISOString();
    const seen = [
      ...newLinks.map((l) => ({ ...l, last_seen: now })),
      ...known.map((s) => ({
        source: "econtrol", source_id: String(s.id), station_id: byEControl.get(String(s.id))!.id,
        name: s.name, address: `${s.address}, ${s.postalCode} ${s.city}`, lat: s.lat, lng: s.lng, last_seen: now,
      })),
    ];
    if (seen.length) await writer.from("station_sources").upsert(seen, { onConflict: "source,source_id" });
  }

  const linkedIds = new Set([...linked.values()].map((l) => l.stationId));
  const osmOnly = rows
    .filter((r) => !r.station_sources.some((s) => s.source === "econtrol") && !linkedIds.has(r.id))
    .map((r) => ({ id: r.id, name: r.name, lat: r.lat, lng: r.lng, motorway: r.motorway }));

  return { linked, osmOnly };
}
