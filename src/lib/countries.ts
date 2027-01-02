import austria from "./data/austria-border.json";
import germany from "./data/germany-border.json";
import { cumulativeKm, projectOntoPolyline, type LatLng } from "./geo";

/**
 * Borders from Natural Earth 1:10m (public domain), as rings of [lng, lat] pairs.
 * They are accurate to a few hundred metres, so a point counts as Austrian up to
 * `toleranceKm` outside the line, and as abroad only beyond that.
 */
type Ring = [number, number][];
type Country = { ring: Ring; points: LatLng[]; cum: number[]; minLat: number; maxLat: number; minLng: number; maxLng: number }[];

const country = (rings: Ring[]): Country =>
  rings.map((ring) => {
    const points = ring.map(([lng, lat]) => ({ lat, lng }));
    const lats = points.map((p) => p.lat);
    const lngs = points.map((p) => p.lng);
    return { ring, points, cum: cumulativeKm(points), minLat: Math.min(...lats), maxLat: Math.max(...lats), minLng: Math.min(...lngs), maxLng: Math.max(...lngs) };
  });

const AUSTRIA = country([austria as Ring]);
const GERMANY = country(germany as Ring[]);
const TOLERANCE_KM = 1.5;

function insideRing(p: LatLng, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inCountry(p: LatLng, c: Country, toleranceKm: number): boolean {
  const pad = toleranceKm / 70; // degrees; 1° of longitude is over 70 km in both countries
  return c.some(
    (r) =>
      p.lat >= r.minLat - pad && p.lat <= r.maxLat + pad && p.lng >= r.minLng - pad && p.lng <= r.maxLng + pad &&
      (insideRing(p, r.ring) || (toleranceKm > 0 && projectOntoPolyline(p, r.points, r.cum).offKm <= toleranceKm)),
  );
}

export const inAustria = (p: LatLng, toleranceKm = TOLERANCE_KM) => inCountry(p, AUSTRIA, toleranceKm);
export const inGermany = (p: LatLng, toleranceKm = TOLERANCE_KM) => inCountry(p, GERMANY, toleranceKm);

export type Span = { fromKm: number; toKm: number };

export type RouteCountries = {
  /** Stretches of the route outside Austria, in km along the route. */
  abroad: Span[];
  /** Stretches of the route in Germany, in km along the route. */
  germany: Span[];
};

/** Which countries a route runs through. `distanceKm` is the road distance the geometry stands for. */
export function routeCountries(points: LatLng[], distanceKm: number): RouteCountries {
  const cum = cumulativeKm(points);
  const scale = distanceKm / (cum[cum.length - 1] || 1);
  /** Collects the stretches of consecutive points for which it is told `inside`. */
  const collector = () => {
    const spans: Span[] = [];
    let open = false;
    return {
      spans,
      add(inside: boolean, km: number) {
        if (inside && open) spans[spans.length - 1].toKm = km;
        else if (inside) spans.push({ fromKm: km, toKm: km });
        open = inside;
      },
    };
  };
  const abroad = collector();
  const germany = collector();
  points.forEach((p, i) => {
    const km = cum[i] * scale;
    const outside = !inAustria(p);
    abroad.add(outside, km);
    germany.add(outside && inGermany(p), km);
  });
  return { abroad: abroad.spans, germany: germany.spans };
}

export const spansKm = (spans: Span[]) => spans.reduce((a, s) => a + s.toKm - s.fromKm, 0);

/** Where the route first gets to Austria, in km from the start. Null if it never does. */
export function austriaAtKm({ abroad }: RouteCountries, distanceKm: number): number | null {
  const first = abroad[0];
  if (!first || first.fromKm > 0) return 0;
  return abroad.length === 1 && first.toKm >= distanceKm - 0.01 ? null : first.toKm;
}
