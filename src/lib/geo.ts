export type LatLng = { lat: number; lng: number };

const R_KM = 6371.0088;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.sqrt(h));
}

export function interpolate(a: LatLng, b: LatLng, t: number): LatLng {
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
}

/** Cumulative distance in km at each point of a polyline. */
export function cumulativeKm(points: LatLng[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) out.push(out[i - 1] + haversineKm(points[i - 1], points[i]));
  return out;
}

/**
 * Nearest position on a polyline to `p`: how far along the line (km) and how far off it (km).
 * Uses a local equirectangular projection per segment, accurate at the scale of a country.
 */
export function projectOntoPolyline(
  p: LatLng,
  points: LatLng[],
  cum = cumulativeKm(points),
): { alongKm: number; offKm: number; side: "left" | "right" } {
  let best: { alongKm: number; offKm: number; side: "left" | "right" } = { alongKm: 0, offKm: Infinity, side: "right" };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const kx = 111.32 * Math.cos(rad((a.lat + b.lat) / 2));
    const ky = 110.574;
    const bx = (b.lng - a.lng) * kx;
    const by = (b.lat - a.lat) * ky;
    const px = (p.lng - a.lng) * kx;
    const py = (p.lat - a.lat) * ky;
    const len2 = bx * bx + by * by;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / len2));
    const off = Math.hypot(px - t * bx, py - t * by);
    // Side in the direction of travel: the sign of the cross product of segment and point.
    if (off < best.offKm) best = { alongKm: cum[i - 1] + t * (cum[i] - cum[i - 1]), offKm: off, side: bx * py - by * px > 0 ? "left" : "right" };
  }
  return best;
}

/** The point `km` along a polyline. */
export function pointAtKm(points: LatLng[], km: number, cum = cumulativeKm(points)): LatLng {
  if (km <= 0) return points[0];
  for (let i = 1; i < points.length; i++) {
    if (cum[i] >= km) {
      const seg = cum[i] - cum[i - 1];
      return interpolate(points[i - 1], points[i], seg === 0 ? 0 : (km - cum[i - 1]) / seg);
    }
  }
  return points[points.length - 1];
}
