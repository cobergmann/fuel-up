import { haversineKm } from "../geo";

export type Point = { id: string; lat: number; lng: number };

function nearest(p: Point, among: Point[]): { q: Point; km: number } | null {
  let best: { q: Point; km: number } | null = null;
  for (const q of among) {
    const km = haversineKm(p, q);
    if (!best || km < best.km) best = { q, km };
  }
  return best;
}

/**
 * PRD, "Same station across providers": two records from different providers are the same
 * station if each is the other's nearest station and they are less than `maxMetres` apart.
 * Brand names are not compared. Returns a map from an `a` id to its matched `b` id.
 */
export function mutualNearest(a: Point[], b: Point[], maxMetres = 150): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of a) {
    const n = nearest(p, b);
    if (!n || n.km * 1000 >= maxMetres) continue;
    const back = nearest(n.q, a);
    if (back && back.q.id === p.id) out.set(p.id, n.q.id);
  }
  return out;
}
