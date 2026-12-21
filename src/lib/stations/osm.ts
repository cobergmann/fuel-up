/**
 * Reads the fuel stations and motorway service areas from an `osmium export` of the
 * Geofabrik Austria extract (GeoJSON sequence, one feature per line). Used by
 * scripts/import-osm.ts. Map data © OpenStreetMap contributors, ODbL.
 */

export type OsmStation = {
  /** "node/123", "way/123" or "relation/123", as OpenStreetMap names the object. */
  sourceId: string;
  name: string | null;
  brand: string | null;
  openingHours: string | null;
  lat: number;
  lng: number;
};

export type OsmServiceArea = {
  sourceId: string;
  name: string | null;
  geojson: { type: "MultiPolygon"; coordinates: number[][][][] };
};

type Feature = {
  id?: string | number;
  properties?: Record<string, unknown>;
  geometry?: { type: string; coordinates: unknown } | null;
};

const KINDS: Record<string, string> = { n: "node", w: "way", r: "relation" };

/**
 * OpenStreetMap object from osmium's unique id: "n123", "w123", "r123", or for an area
 * "a<id>", where an even id is way id × 2 and an odd one relation id × 2 + 1.
 */
export function osmIdFromOsmium(id: string): string | null {
  const m = /^([nwra])(\d+)$/.exec(id);
  if (!m) return null;
  if (m[1] !== "a") return `${KINDS[m[1]]}/${m[2]}`;
  const n = BigInt(m[2]);
  return n % BigInt(2) === BigInt(0) ? `way/${n / BigInt(2)}` : `relation/${(n - BigInt(1)) / BigInt(2)}`;
}

type Pos = [number, number]; // [lng, lat]

function centre(ring: Pos[]): { lat: number; lng: number } {
  // Closed rings repeat the first point; leave it out of the average.
  const pts = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
  return { lng: pts.reduce((a, p) => a + p[0], 0) / pts.length, lat: pts.reduce((a, p) => a + p[1], 0) / pts.length };
}

function position(g: NonNullable<Feature["geometry"]>): { lat: number; lng: number } | null {
  switch (g.type) {
    case "Point": {
      const [lng, lat] = g.coordinates as Pos;
      return { lat, lng };
    }
    case "LineString":
      return centre(g.coordinates as Pos[]);
    case "Polygon":
      return centre((g.coordinates as Pos[][])[0]);
    case "MultiPolygon":
      return centre((g.coordinates as Pos[][][])[0][0]);
    default:
      return null;
  }
}

function outline(g: NonNullable<Feature["geometry"]>): OsmServiceArea["geojson"] | null {
  if (g.type === "MultiPolygon") return { type: "MultiPolygon", coordinates: g.coordinates as number[][][][] };
  if (g.type === "Polygon") return { type: "MultiPolygon", coordinates: [g.coordinates as number[][][]] };
  if (g.type === "LineString") {
    const line = g.coordinates as Pos[];
    const closed = line.length >= 4 && line[0][0] === line[line.length - 1][0] && line[0][1] === line[line.length - 1][1];
    return closed ? { type: "MultiPolygon", coordinates: [[line]] } : null;
  }
  return null;
}

/** Austria's outline: every ring of the boundary relation's multipolygon. */
export type Boundary = Pos[][];

/** Reads Austria's boundary (osmium export of the ISO3166-1=AT relation, polygons only). */
export function parseBoundary(input: string): Boundary {
  const rings: Boundary = [];
  for (const raw of input.split("\n")) {
    const line = raw.replace(/^\x1e/, "").trim();
    if (!line) continue;
    const f = JSON.parse(line) as Feature;
    if (f.properties?.["ISO3166-1"] !== "AT" || !f.geometry) continue;
    if (f.geometry.type === "Polygon") rings.push(...(f.geometry.coordinates as Pos[][]));
    if (f.geometry.type === "MultiPolygon") for (const poly of f.geometry.coordinates as Pos[][][]) rings.push(...poly);
  }
  if (!rings.length) throw new Error("Austria's boundary is not in the boundary file");
  return rings;
}

/** Even-odd test over all rings, so holes (enclaves) count as outside. */
export function insideBoundary(p: { lat: number; lng: number }, rings: Boundary): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const isArea = (g: Feature["geometry"]) => g?.type === "Polygon" || g?.type === "MultiPolygon";

/**
 * Parses the GeoJSON sequence. Keeps objects inside Austria's OpenStreetMap boundary: the
 * Geofabrik extract reaches slightly over the border. An object exported twice (as a line
 * and as an area) counts once, preferring the area.
 */
export function parseOsmFeatures(input: string, boundary: Boundary): { stations: OsmStation[]; serviceAreas: OsmServiceArea[] } {
  const stations = new Map<string, { s: OsmStation; area: boolean }>();
  const areas = new Map<string, { a: OsmServiceArea; area: boolean }>();

  for (const raw of input.split("\n")) {
    const line = raw.replace(/^\x1e/, "").trim();
    if (!line) continue;
    const f = JSON.parse(line) as Feature;
    const sourceId = f.id !== undefined ? osmIdFromOsmium(String(f.id)) : null;
    const tags = f.properties ?? {};
    if (!sourceId || !f.geometry) continue;

    if (tags.amenity === "fuel") {
      const p = position(f.geometry);
      if (!p || !insideBoundary(p, boundary)) continue;
      const area = isArea(f.geometry);
      if (stations.get(sourceId)?.area && !area) continue;
      stations.set(sourceId, {
        area,
        s: { sourceId, name: text(tags.name) ?? text(tags.brand), brand: text(tags.brand), openingHours: text(tags.opening_hours), ...p },
      });
    }
    if (tags.highway === "services") {
      const geojson = outline(f.geometry);
      const p = position(f.geometry);
      if (!geojson || !p || !insideBoundary(p, boundary)) continue;
      const area = isArea(f.geometry);
      if (areas.get(sourceId)?.area && !area) continue;
      areas.set(sourceId, { area, a: { sourceId, name: text(tags.name), geojson } });
    }
  }
  return { stations: [...stations.values()].map((x) => x.s), serviceAreas: [...areas.values()].map((x) => x.a) };
}
