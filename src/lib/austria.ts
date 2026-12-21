import border from "./data/austria-border.json";
import { cumulativeKm, projectOntoPolyline, type LatLng } from "./geo";

/**
 * Austria's border from Natural Earth 1:10m (public domain), as [lng, lat] pairs.
 * It is accurate to a few hundred metres, so a point counts as abroad only when it is
 * outside the polygon and more than `toleranceKm` from the border line.
 */
const RING = border as [number, number][];
const RING_POINTS: LatLng[] = RING.map(([lng, lat]) => ({ lat, lng }));
const RING_CUM = cumulativeKm(RING_POINTS);

function insidePolygon(p: LatLng): boolean {
  let inside = false;
  for (let i = 0, j = RING.length - 1; i < RING.length; j = i++) {
    const [xi, yi] = RING[i];
    const [xj, yj] = RING[j];
    if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function inAustria(p: LatLng, toleranceKm = 1.5): boolean {
  if (insidePolygon(p)) return true;
  return projectOntoPolyline(p, RING_POINTS, RING_CUM).offKm <= toleranceKm;
}

/** True if every point of the route is in Austria. */
export function routeWithinAustria(points: LatLng[], toleranceKm = 1.5): boolean {
  return points.every((p) => inAustria(p, toleranceKm));
}
