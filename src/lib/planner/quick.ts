import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cumulativeKm, pointAtKm, projectOntoPolyline } from "../geo";
import { NoRouteError, type Detour, type PlaceRef, type RoutingProvider } from "../google/types";
import type { Settings } from "../settings";
import { boxAround, linkEControl, type Linked } from "../stations/link";
import type { FuelType } from "../vehicles";
import { collectStations, MAX_OFF_ROUTE_KM, NO_ADDRESS, NO_NAME, ON_ROUTE_STOP_MIN, onRouteTest, openingOf } from "./nearby";
import { round, rungs } from "./plan";
import { mapsUrl } from "./run";
import { noonBetween } from "./time";

/** Stations measured at a time, and at most two rounds: each one costs two Route Matrix elements. */
const MEASURE = 6;
const ROUNDS = 2;

export type QuickRequest = { from: PlaceRef; to: PlaceRef; rangeKm: number; fuel: FuelType };

export type QuickStation = {
  name: string;
  address: string;
  price: number;
  detourMin: number;
  /** Km from the start. */
  atKm: number;
  eta: string;
  closesAt: string | null;
  mightBeClosed: boolean;
  mayRise: boolean;
  /** Range left on arrival, km, when that is less than the safety reserve. */
  belowReserveKm: number | null;
  /** The detour is longer than we normally accept. */
  longDetour: boolean;
  mapsUrl: string;
};

export type QuickResult =
  | {
      kind: "station";
      station: QuickStation;
      /** A lower price we passed over, because the extra driving is not worth it. */
      cheaper: { name: string; price: number; detourMin: number } | null;
      /** Range left at the destination without a stop, km, if the tank lasts with the reserve intact. */
      arriveRangeKm: number | null;
      /** Km of the trip outside Austria, where we know no prices. */
      abroadKm: number;
      reserveKm: number;
      maxDetourMin: number;
      pricesCheckedAt: string;
    }
  | { kind: "no-station"; reason: "none" | "closed" | "detour"; abroadKm: number; arriveRangeKm: number | null }
  /** The car can't get to Austria. atKm: where the route enters it, null if it never does. */
  | { kind: "austria-out-of-reach"; atKm: number | null; arriveRangeKm: number | null }
  | { kind: "no-route" }
  | { kind: "source-down"; source: "prices" | "route" }
  | { kind: "no-prices" }
  | { kind: "timeout" }
  | { kind: "failed"; reference: string };

/**
 * The best station to fill up at on the way, for a driver we know nothing about but the range left:
 * the lowest price, with a mark-up for every minute of detour. Leaves now.
 */
export async function findStation(req: QuickRequest, routing: RoutingProvider, settings: Settings, stationsDb: SupabaseClient | null): Promise<QuickResult> {
  const deadline = AbortSignal.timeout(settings.calcTimeLimitSec * 1000);
  const departure = new Date();

  let route;
  try {
    route = await routing.computeRoute(req.from, req.to, departure);
  } catch (e) {
    if (e instanceof NoRouteError) return { kind: "no-route" };
    console.error("route failed", e);
    return { kind: "source-down", source: "route" };
  }
  const { abroad } = route.countries;
  const abroadKm = round(abroad.reduce((a, g) => a + g.toKm - g.fromKm, 0), 0);
  const leftAtEnd = req.rangeKm - route.distanceKm;
  const arriveRangeKm = leftAtEnd >= settings.safetyReserveKm ? round(leftAtEnd, 0) : null;

  // We only know stations in Austria, so the range has to last until the route gets there.
  const entryKm = abroad[0]?.fromKm === 0 ? abroad[0].toKm : 0;
  const neverThere = abroad.length === 1 && entryKm >= route.distanceKm - 0.01;
  if (neverThere || entryKm > req.rangeKm) return { kind: "austria-out-of-reach", atKm: neverThere ? null : round(entryKm, 0), arriveRangeKm };

  // Route km → position on the geometry (a mock route's line is shorter than its road distance).
  const cum = cumulativeKm(route.points);
  const scale = route.distanceKm / (cum[cum.length - 1] || 1);

  // Prices along the part of the route in range. We have none outside Austria.
  const reachKm = Math.min(route.distanceKm, req.rangeKm);
  const kms: number[] = [];
  for (let km = 0; km <= reachKm; km += settings.searchSpacingKm) if (!abroad.some((a) => km >= a.fromKm && km <= a.toKm)) kms.push(km);
  // Both ends of each stretch abroad, for the last stations before it and the first after it.
  for (const km of abroad.flatMap((a) => [a.fromKm, a.toKm])) if (km > 0 && km < route.distanceKm && km <= reachKm) kms.push(km);
  const found = await collectStations(kms.map((km) => pointAtKm(route.points, km / scale, cum)), req.fuel, settings, deadline, route.distanceKm);
  if (found === "source-down") return { kind: "source-down", source: "prices" };
  if (typeof found === "string") return { kind: found };

  let linked = new Map<number, Linked>();
  if (stationsDb) {
    try {
      ({ linked } = await linkEControl(stationsDb, stationsDb, [...found.values()], boxAround(route.points)));
    } catch (e) {
      // Still works without the master list; service areas are then measured like any other station.
      console.error("station linking failed", e);
    }
  }

  const etaAt = (km: number, detourMin = 0) => new Date(departure.getTime() + (route.secondsAtKm(km) + detourMin * 30) * 1000);
  const inRange = [...found.values()].flatMap((s) => {
    const { alongKm, offKm, side } = projectOntoPolyline(s, route.points, cum);
    const routeKm = alongKm * scale;
    if (s.price === null || offKm > MAX_OFF_ROUTE_KM || routeKm >= route.distanceKm || routeKm > req.rangeKm) return [];
    return [{ s, id: String(s.id), price: s.price, offKm, side, routeKm, opening: openingOf(s, linked.get(s.id)?.osmOpeningHours) }];
  });
  type Near = (typeof inRange)[number];
  const open = inRange.filter((x) => x.opening?.(etaAt(x.routeKm)).open);

  // Detours: fixed for stations on the route, measured for the ones that could win.
  const isOnRoute = onRouteTest(route, routing.kind === "google");
  const detours = new Map<string, Detour>();
  const tried = new Set<string>();
  for (const x of open) if (isOnRoute(x, linked.get(x.s.id)?.motorway ?? false)) detours.set(x.id, { min: ON_ROUTE_STOP_MIN, km: 0 });

  const score = (x: Near) => x.price + (detours.get(x.id)!.min * settings.quickDetourCtPerMin) / 100;
  const leftAt = (x: Near) => req.rangeKm - x.routeKm - (detours.get(x.id)?.km ?? 0);

  let rounds = 0;
  // Same order of concessions as the trip planner: first part of the reserve, then a longer detour.
  for (const { limits, stationReserveKm } of rungs(settings)) {
    const limit = Math.max(...limits);
    const allowed = () => open.filter((x) => detours.has(x.id) && detours.get(x.id)!.min <= limit && leftAt(x) >= stationReserveKm);
    const pick = () => allowed().sort((a, b) => score(a) - score(b) || a.routeKm - b.routeKm)[0];

    let best = pick();
    while (rounds < ROUNDS) {
      const max = best ? score(best) : Infinity;
      const first = rounds === 0 || best;
      const next = open
        .filter((x) => !detours.has(x.id) && !tried.has(x.id) && leftAt(x) >= stationReserveKm && x.price < max)
        // The cheapest first. If none of those will do, the ones closest to the route.
        .sort((a, b) => (first ? a.price - b.price : 0) || a.offKm - b.offKm)
        .slice(0, MEASURE);
      if (!next.length) break;
      rounds++;
      for (const x of next) tried.add(x.id);
      try {
        const got = await routing.detours(route, next.map((x) => ({ id: x.id, position: { lat: x.s.lat, lng: x.s.lng }, routeKm: x.routeKm })), departure);
        for (const [id, d] of got) detours.set(id, d);
      } catch (e) {
        console.error("detours failed", e);
      }
      best = pick();
    }
    if (deadline.aborted) return { kind: "timeout" };
    if (!best) continue;

    // Only how the search went: nothing about where the visitor is or goes.
    console.log("quick-debug", JSON.stringify({ inRange: inRange.length, open: open.length, measured: tried.size, price: best.price, detourMin: detours.get(best.id)!.min }));
    const { min } = detours.get(best.id)!;
    const eta = etaAt(best.routeKm, min);
    const closesAt = best.opening!(eta).closesAt;
    const cheaper = allowed().filter((x) => x.price < best.price).sort((a, b) => a.price - b.price)[0];
    const maxDetourMin = Math.max(...settings.detourLimitsMin);
    return {
      kind: "station",
      station: {
        name: best.s.name ?? NO_NAME,
        address: best.s.address ?? NO_ADDRESS,
        price: best.price,
        detourMin: min,
        atKm: round(best.routeKm, 0),
        eta: eta.toISOString(),
        closesAt: closesAt?.toISOString() ?? null,
        mightBeClosed: closesAt !== null && closesAt.getTime() - eta.getTime() <= settings.closingWarningMin * 60_000,
        mayRise: noonBetween(departure, eta),
        belowReserveKm: leftAt(best) < settings.safetyReserveKm - 0.05 ? Math.floor(leftAt(best)) : null,
        longDetour: min > maxDetourMin,
        // Without a start, Google Maps begins where the phone is and offers navigation.
        mapsUrl: mapsUrl(req.from.position ? null : route.origin, route.destination, [best.s]),
      },
      cheaper: cheaper ? { name: cheaper.s.name ?? NO_NAME, price: cheaper.price, detourMin: detours.get(cheaper.id)!.min } : null,
      arriveRangeKm,
      abroadKm,
      reserveKm: settings.safetyReserveKm,
      maxDetourMin,
      pricesCheckedAt: departure.toISOString(),
    };
  }
  // Stations were there to measure, but Google answered for none of them.
  if (tried.size && !detours.size) return { kind: "source-down", source: "route" };
  return { kind: "no-station", reason: open.length ? "detour" : inRange.length ? "closed" : "none", abroadKm, arriveRangeKm };
}
