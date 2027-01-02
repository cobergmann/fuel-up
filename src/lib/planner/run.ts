import "server-only";
import { austriaAtKm, spansKm } from "../countries";
import { cumulativeKm, haversineKm, pointAtKm, projectOntoPolyline } from "../geo";
import { NoRouteError, type Detour, type Endpoint, type PlaceRef, type RoutingProvider } from "../google/types";
import type { Settings } from "../settings";
import type { EControlStation } from "../stations/econtrol";
import { averagePrices } from "../stations/bulletin";
import { boxAround, linkEControl, type Linked, type MasterStation } from "../stations/link";
import { openingFromHours } from "../stations/opening";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FuelType } from "../vehicles";
import { collectStations, MAX_OFF_ROUTE_KM, NO_ADDRESS, NO_NAME, ON_ROUTE_STOP_MIN, onRouteTest, openingOf, searchKms, speedAlong } from "./nearby";
import { baseline as computeBaseline, buildPlans, litresNow, litresPerKm, needsFuel, noStopNeeded, planValue, round, runsDryAbroad } from "./plan";
import type { BaselineStation, Candidate, Plan, PlanInput } from "./types";

/** Off-route stations measured per stretch of route: the cheapest ones. */
const WINDOW_KM = 10;
const MEASURE_PER_WINDOW = 2;
/** For a full tank on arrival: stations measured near the destination, whatever they cost. */
const MEASURE_AT_END = 4;
/** When the trip needs fuel: stations measured within the range left now, whatever they cost. One may be the only way to a cheaper one. */
const MEASURE_IN_REACH = 2;
/** When no plan keeps to the limits: further stations measured, the ones closest to the route. */
const MEASURE_WHEN_STUCK = 8;
/** Where a driver could stop outside Austria, for the baseline: we don't know the real stations. */
const FOREIGN_STATION_EVERY_KM = 10;
/** "The prices E-Control shows around it": the nearest priced stations to an unpriced one. */
const NEARBY_PRICED = 5;

export type TripRequest = {
  from: PlaceRef;
  to: PlaceRef;
  departure: Date;
  rangeKm: number;
  /** Fill up once more close to the destination. */
  arriveFull: boolean;
  car: { name: string; fuel: FuelType; tankL: number; consumption: number };
};

export type PlanEvent =
  | { type: "route"; distanceKm: number; from: string; to: string; abroadKm: number }
  | { type: "need"; litresNow: number; litresNeeded: number; stopNeeded: boolean }
  | { type: "prices"; done: number; total: number }
  | { type: "detours"; stations: number }
  | { type: "comparing" }
  | { type: "result"; result: PlanResult };

export type StopView = {
  name: string;
  address: string;
  price: number;
  litres: number;
  cost: number;
  eta: string;
  closesAt: string | null;
  mayRise: boolean;
  mightBeClosed: boolean;
  /** Buys just enough to reach the next stop, instead of filling up. */
  topUp: boolean;
  /** Range left on arrival, km, when that is less than the safety reserve. */
  belowReserveKm: number | null;
  /** The detour is longer than we normally accept. */
  longDetour: boolean;
};

export type PlanView = {
  tag: "CHEAPEST" | "SMALL DETOUR" | "ON THE ROUTE" | "TOP UP FIRST";
  saved: number | null;
  minutesAdded: number;
  cost: number;
  litres: number;
  stops: StopView[];
  /** Km from the last stop to the destination. */
  lastStopKm: number;
  mapsUrl: string;
};

export type BaselineView = { name: string; price: number; estimated: boolean; german: boolean };

export type TripView = { from: string; to: string; distanceKm: number; departure: string; carName: string; rangeKm: number; /** Outside Austria, Germany included. */ abroadKm: number; germanyKm: number; arriveFull: boolean };

/** The values behind a result, to explain it. */
export type RulesView = { fullTankWithinKm: number; extraStopEur: number; minPlanGapEur: number; safetyReserveKm: number; maxStops: number; maxDetourMin: number };

/**
 * Why no stop works, looking at the stations with a price that the car can still get to:
 * there are none; all are closed on arrival; the open ones are too far off the route; or
 * stations are not the problem, but the destination is too far from the last one.
 */
export type NoStationReason = "none" | "closed" | "detour" | "too-far";

export type PlanResult =
  | { kind: "no-saving"; trip: TripView; baseline: BaselineView; rules: RulesView }
  | { kind: "plans"; trip: TripView; plans: PlanView[]; baseline: BaselineView | null; /** No saving, because stopping as usual would mean a country whose prices we don't know. */ usualStopUnpriced: boolean; pricesCheckedAt: string; departureNotice: boolean; germanyCheaper: boolean; rules: RulesView }
  | { kind: "no-stop"; trip: TripView; arriveRangeKm: number; noFinalStation?: boolean }
  | { kind: "dry-abroad"; trip: TripView; atKm: number; reserveKm: number }
  /** The trip needs fuel and the car can't get to Austria. atKm: where the route enters it, null if it never does. */
  | { kind: "austria-out-of-reach"; trip: TripView; atKm: number | null; arriveRangeKm: number | null }
  | { kind: "no-route" }
  | { kind: "no-station"; trip: TripView; reason: NoStationReason; rules: RulesView; /** Range left at the destination without a stop, km. Null if the car doesn't get there. */ arriveRangeKm: number | null; nearest: { name: string; km: number; mapsUrl: string } | null }
  | { kind: "source-down"; source: "prices" | "route" }
  /** E-Control answers, but without one usable price. tankLasts: the car gets there without a stop. */
  | { kind: "no-prices"; trip: TripView; tankLasts: boolean }
  /** An error on our side. The reference finds it in the logs. */
  | { kind: "failed"; reference: string }
  /** The browser lost the answer. */
  | { kind: "connection-lost" }
  | { kind: "timeout" };

/** Without an origin, Google Maps starts from where the phone is. */
export function mapsUrl(origin: Endpoint | null, destination: Endpoint, stops: { lat: number; lng: number }[]): string {
  const ll = (p: { lat: number; lng: number }) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  const params = new URLSearchParams({ api: "1", ...(origin ? { origin: ll(origin) } : {}), destination: ll(destination), travelmode: "driving" });
  if (origin && !origin.placeId.startsWith("mock:")) params.set("origin_place_id", origin.placeId);
  if (!destination.placeId.startsWith("mock:")) params.set("destination_place_id", destination.placeId);
  if (stops.length) params.set("waypoints", stops.map(ll).join("|"));
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/** Where the tank is empty: with the range left now, or after filling up at `atKm`. */
function emptyAtKm(input: PlanInput, atKm: number): number {
  return atKm > 0 ? atKm + input.car.tankL / litresPerKm(input) : input.rangeNowKm;
}

export async function runPlan(
  req: TripRequest,
  routing: RoutingProvider,
  settings: Settings,
  emit: (e: PlanEvent) => void,
  stationsDb?: { reader: SupabaseClient; writer: SupabaseClient | null },
): Promise<PlanResult> {
  const deadline = AbortSignal.timeout(settings.calcTimeLimitSec * 1000);
  const priceLookup = new Date();

  // 1. Route.
  let route;
  try {
    route = await routing.computeRoute(req.from, req.to, req.departure);
  } catch (e) {
    if (e instanceof NoRouteError) return { kind: "no-route" };
    console.error("route failed", e);
    return { kind: "source-down", source: "route" };
  }
  const { abroad, germany } = route.countries;
  const abroadKm = round(spansKm(abroad), 0);
  // Without a start, Google Maps begins where the phone is and offers navigation.
  const mapsOrigin = req.from.position ? null : route.origin;
  emit({ type: "route", distanceKm: round(route.distanceKm, 0), from: route.origin.label, to: route.destination.label, abroadKm });

  const trip: TripView = {
    from: route.origin.label,
    to: route.destination.label,
    distanceKm: round(route.distanceKm, 0),
    departure: req.departure.toISOString(),
    carName: req.car.name,
    rangeKm: req.rangeKm,
    abroadKm,
    germanyKm: round(spansKm(germany), 0),
    arriveFull: req.arriveFull,
  };

  // Planner works in route km. A mock route's geometry is shorter than its road distance,
  // so positions on the geometry are scaled to road km.
  const cum = cumulativeKm(route.points);
  const geomKm = cum[cum.length - 1] || 1;
  const scale = route.distanceKm / geomKm;

  const input: PlanInput = {
    routeKm: route.distanceKm,
    secondsAtKm: route.secondsAtKm,
    departure: req.departure,
    priceLookup,
    car: { tankL: req.car.tankL, consumption: req.car.consumption },
    rangeNowKm: req.rangeKm,
    arriveFull: req.arriveFull,
    candidates: [],
    settings,
  };

  // 2. Fuel need.
  const c = litresPerKm(input);
  const now = litresNow(input);
  const needed = Math.max(0, route.distanceKm * c + settings.safetyReserveKm * c - now);
  const stopNeeded = !noStopNeeded(input);
  emit({ type: "need", litresNow: round(now, 0), litresNeeded: round(needed, 0), stopNeeded });
  if (!stopNeeded) {
    return { kind: "no-stop", trip, arriveRangeKm: round(req.rangeKm - route.distanceKm, 0) };
  }

  // 3. Stretches outside Austria are crossed on Austrian fuel: those are the only prices we have.
  // So the range has to last until the route gets there. Later stretches are checked with the plans.
  const entryKm = austriaAtKm(route.countries, route.distanceKm);
  if (needsFuel(input) && (entryKm === null || entryKm > req.rangeKm)) {
    return { kind: "austria-out-of-reach", trip, atKm: entryKm && round(entryKm, 0), arriveRangeKm: req.rangeKm >= route.distanceKm ? round(req.rangeKm - route.distanceKm, 0) : null };
  }

  // 4. Candidate stations along the part of the route the car can reach with up to maxStops fills.
  const reachKm = Math.min(route.distanceKm, req.rangeKm + settings.maxStops * (req.car.tankL / c));
  const queryPoints: { lat: number; lng: number }[] = [];
  const queryKms = searchKms(abroad, route.distanceKm, reachKm, settings.searchSpacingKm);
  // Around the destination, for the last stop.
  const endsAbroad = abroad.some((a) => a.toKm >= route.distanceKm - 0.01);
  if (req.arriveFull && !endsAbroad && reachKm >= route.distanceKm) queryKms.push(route.distanceKm);
  for (const km of queryKms) queryPoints.push(pointAtKm(route.points, km / scale, cum));
  const averagesPromise = germany.length ? averagePrices(req.car.fuel) : Promise.resolve(null);
  emit({ type: "prices", done: 0, total: queryPoints.length });

  const noPrices: PlanResult = { kind: "no-prices", trip, tankLasts: req.rangeKm - route.distanceKm >= settings.safetyReserveKm };
  const found = await collectStations(queryPoints, req.car.fuel, settings, deadline, route.distanceKm, (done) => emit({ type: "prices", done, total: queryPoints.length }));
  if (found === "source-down") return { kind: "source-down", source: "prices" };
  if (found === "no-prices") return noPrices;
  if (found === "timeout") return { kind: "timeout" };

  // Link the E-Control stations to the master list: motorway flag, OpenStreetMap opening hours,
  // and the stations along the route that E-Control never returns (used for the baseline only).
  let linked = new Map<number, Linked>();
  let osmOnly: MasterStation[] = [];
  if (stationsDb) {
    try {
      ({ linked, osmOnly } = await linkEControl(stationsDb.reader, stationsDb.writer, [...found.values()], boxAround(route.points)));
    } catch (e) {
      // Planning still works without the master list; only the motorway estimate is lost.
      console.error("station linking failed", e);
    }
  }

  const project = <T extends { lat: number; lng: number }>(s: T) => {
    const { alongKm, offKm, side } = projectOntoPolyline(s, route.points, cum);
    // A station past the destination projects onto its very end. It still works as the last stop.
    const routeKm = req.arriveFull ? Math.min(alongKm * scale, route.distanceKm - 0.01) : alongKm * scale;
    return { s, offKm, side, routeKm };
  };
  type Near = { s: EControlStation | MasterStation; offKm: number; side: "left" | "right"; routeKm: number };

  // Measured point-to-point detours put even motorway service stations at 2–5 minutes, which
  // left the baseline without any station on the route (see onRouteTest).
  const live = routing.kind === "google";
  const motorwayOf = (x: Near) => ("motorway" in x.s ? x.s.motorway : (linked.get(x.s.id)?.motorway ?? false));
  const kmhAt = speedAlong(route);
  const isOnRoute = onRouteTest(route, live);
  const onRoute = (x: Near) => isOnRoute(x, motorwayOf(x));

  const near = [...found.values()]
    .map(project)
    // Unpriced stations only count for the baseline, which uses stations on the route.
    .filter((x) => x.routeKm < route.distanceKm && (x.s.price !== null ? x.offKm <= MAX_OFF_ROUTE_KM : live ? onRoute(x) : x.offKm <= routing.onRouteSlackKm));
  // OpenStreetMap-only stations matter only if they are on the route, for the baseline.
  const osmNear = osmOnly.map(project).filter((x) => x.routeKm < route.distanceKm && (live ? onRoute(x) : x.offKm <= routing.onRouteSlackKm));

  const hoursOf = (s: EControlStation) => openingOf(s, linked.get(s.id)?.osmOpeningHours);

  // Baseline (PRD, "Baseline") from the stations on the route, with shown price or the estimate.
  const estimate = (motorway: boolean, prices: number[]) =>
    motorway ? (prices.reduce((a, b) => a + b, 0) / prices.length) * (1 + settings.motorwaySurcharge) : Math.max(...prices);
  const priced = [...found.values()].filter((f) => f.price !== null);
  const pricesAround = (p: { lat: number; lng: number }) =>
    priced
      .map((f) => ({ price: f.price!, km: haversineKm(p, f) }))
      .sort((a, b) => a.km - b.km)
      .slice(0, NEARBY_PRICED)
      .map((x) => x.price);
  const averages = await averagesPromise;
  const foreign: BaselineStation[] = abroad.flatMap((a) => {
    const list: BaselineStation[] = [];
    for (let km = a.fromKm; km < a.toKm; km += FOREIGN_STATION_EVERY_KM) {
      const price = germany.some((g) => km >= g.fromKm && km <= g.toKm) ? averages?.germany : undefined;
      list.push({ id: `abroad:${Math.round(km)}`, name: "a station in Germany", routeKm: km, price: price ?? 0, estimated: true, abroad: true, unpriced: price === undefined });
    }
    return list;
  });
  // A baseline that stops where we have no average price can't be compared with.
  let usualStopUnpriced = false;
  const baselineOf = (detours: Map<string, Detour>) => {
    const b = computeBaseline(input, baselineFrom(detours));
    usualStopUnpriced = b?.stops.some((s) => s.station.unpriced) ?? false;
    return usualStopUnpriced ? null : b;
  };
  const baselineFrom = (detours: Map<string, Detour>) => {
    const list: BaselineStation[] = [...foreign];
    for (const x of near) {
      const d = detours.get(String(x.s.id))?.min;
      if (d === undefined || d >= settings.onRouteDetourMin) continue;
      const f = found.get(x.s.id)!;
      if (x.s.price !== null) list.push({ id: String(x.s.id), name: x.s.name ?? NO_NAME, routeKm: x.routeKm, price: x.s.price, estimated: false });
      else if (f.nearbyPrices.length)
        list.push({ id: String(x.s.id), name: x.s.name ?? NO_NAME, routeKm: x.routeKm, price: round(estimate(motorwayOf(x), f.nearbyPrices), 3), estimated: true });
    }
    for (const x of osmNear) {
      const d = detours.get(`osm:${x.s.id}`)?.min;
      const prices = pricesAround(x.s);
      if (d === undefined || d >= settings.onRouteDetourMin || !prices.length) continue;
      list.push({ id: `osm:${x.s.id}`, name: x.s.name ?? NO_NAME, routeKm: x.routeKm, price: round(estimate(x.s.motorway, prices), 3), estimated: true });
    }
    return list;
  };

  // 5. Detours. On-route stations get a fixed short stop. Each measured detour costs two Route
  // Matrix elements, so on a live route only stations that could win are measured: priced, open, cheaper
  // than the baseline price, and among the MEASURE_PER_WINDOW cheapest per WINDOW_KM of route.
  // Within the range left now, a dearer one may be needed to get anywhere, or to reach a cheaper one.
  // The last stop for a full tank is made whatever it saves, so the cheapest open stations near
  // the destination are always measured.
  emit({ type: "detours", stations: near.length + osmNear.length });
  const detours = new Map<string, Detour>();
  for (const x of near) if (onRoute(x)) detours.set(String(x.s.id), { min: ON_ROUTE_STOP_MIN, km: 0 });
  for (const x of osmNear) if (onRoute(x)) detours.set(`osm:${x.s.id}`, { min: ON_ROUTE_STOP_MIN, km: 0 });
  let offRoute = near.filter((x) => !onRoute(x));
  const cheapestFirst = (a: (typeof near)[number], b: (typeof near)[number]) => a.s.price! - b.s.price! || a.offKm - b.offKm;
  /** Null when no source has opening hours. */
  const openOnArrival = (x: Near) => {
    const opening = "hours" in x.s ? hoursOf(x.s) : null;
    return opening && opening(new Date(req.departure.getTime() + route.secondsAtKm(x.routeKm) * 1000)).open;
  };
  const pricedAndOpen = (x: (typeof near)[number]) => x.s.price !== null && openOnArrival(x) === true;
  const lastStopStations = (list: (typeof near)[number][]) => {
    const open = list.filter(pricedAndOpen);
    const close = open.filter((x) => route.distanceKm - x.routeKm <= settings.fullTankWithinKm);
    // None close enough: the nearest ones further out.
    return close.length ? close.sort(cheapestFirst).slice(0, MEASURE_AT_END) : open.sort((a, b) => b.routeKm - a.routeKm).slice(0, MEASURE_AT_END);
  };
  if (live) {
    const cap = baselineOf(detours)?.price ?? Infinity;
    const measure = new Set<(typeof near)[number]>(req.arriveFull ? lastStopStations(offRoute) : []);
    const usableKm = req.rangeKm - settings.safetyReserveKm;
    const inReach = near.filter((x) => x.routeKm <= usableKm && pricedAndOpen(x));
    // Only those cheaper than what is on the route there anyway.
    const onRoutePrice = Math.min(...inReach.filter(onRoute).map((x) => x.s.price!));
    if (usableKm < route.distanceKm)
      for (const x of inReach.filter((x) => !onRoute(x) && x.s.price! < onRoutePrice).sort(cheapestFirst).slice(0, MEASURE_IN_REACH)) measure.add(x);
    const windows = new Map<number, typeof offRoute>();
    for (const x of offRoute.filter((x) => pricedAndOpen(x) && x.s.price! < cap)) {
      const w = Math.floor(x.routeKm / WINDOW_KM);
      windows.set(w, [...(windows.get(w) ?? []), x]);
    }
    for (const list of windows.values()) for (const x of list.sort(cheapestFirst).slice(0, MEASURE_PER_WINDOW)) measure.add(x);
    offRoute = [...measure];
  }
  const query = (x: (typeof near)[number]) => ({ id: String(x.s.id), position: { lat: x.s.lat, lng: x.s.lng }, routeKm: x.routeKm });
  const toMeasure = [
    ...offRoute.map(query),
    ...osmNear.filter((x) => !onRoute(x)).map((x) => ({ id: `osm:${x.s.id}`, position: { lat: x.s.lat, lng: x.s.lng }, routeKm: x.routeKm })),
  ];
  try {
    if (toMeasure.length) for (const [id, d] of await routing.detours(route, toMeasure, req.departure)) detours.set(id, d);
  } catch (e) {
    console.error("detours failed", e);
    return { kind: "source-down", source: "route" };
  }
  if (deadline.aborted) {
    console.error("plan-timeout: detours finished too late", JSON.stringify({ limitSec: settings.calcTimeLimitSec, measured: toMeasure.length }));
    return { kind: "timeout" };
  }

  emit({ type: "comparing" });
  // Every candidate is a station E-Control lists right now, so a recommended stop always exists.
  const candidatesNow = (): Candidate[] => near
    .filter((x) => detours.has(String(x.s.id)))
    .map((x) => {
      const link = linked.get(x.s.id);
      return {
        id: String(x.s.id),
        name: x.s.name ?? NO_NAME,
        address: x.s.address ?? NO_ADDRESS,
        lat: x.s.lat,
        lng: x.s.lng,
        routeKm: x.routeKm,
        detourMin: detours.get(String(x.s.id))!.min,
        detourKm: detours.get(String(x.s.id))!.km,
        price: x.s.price,
        motorway: link?.motorway ?? false,
        opening: hoursOf(x.s) ?? openingFromHours([]),
      };
    });
  input.candidates = candidatesNow();

  // 6. Baseline, now with every measured detour known.
  let base = baselineOf(detours);

  // 7. Plans.
  let built = buildPlans(input, base);
  if (built.failure && needsFuel(input)) {
    // Only the cheapest stations were measured. Before giving up a limit, or the trip, also try the
    // ones closest to the route between where the car gets stuck and where its tank is empty.
    const { atKm } = built.failure;
    const extra = near
      .filter((x) => !detours.has(String(x.s.id)) && x.routeKm > atKm && x.routeKm <= emptyAtKm(input, atKm) && pricedAndOpen(x))
      .sort((a, b) => a.offKm - b.offKm)
      .slice(0, MEASURE_WHEN_STUCK);
    try {
      if (extra.length) for (const [id, d] of await routing.detours(route, extra.map(query), req.departure)) detours.set(id, d);
    } catch (e) {
      // The stations measured before may still give a plan.
      console.error("extra detours failed", e);
    }
    input.candidates = candidatesNow();
    base = baselineOf(detours);
    built = buildPlans(input, base, true);
  }
  const { plans, failure, noSaving } = built;
  const candidates = input.candidates;

  // Diagnostics for checking a plan against reality (Vercel → Logs, search "plan-debug").
  // Every station near the route that could be on it or was measured: where it is, its detour, price and
  // whether it is open on arrival (null: no hours known).
  const warnKm = Math.max(0, req.rangeKm - settings.lowFuelWarningKm);
  console.log(
    "plan-debug",
    JSON.stringify({
      routeKm: round(route.distanceKm, 1),
      rangeKm: req.rangeKm,
      warnKm,
      reserveKm: settings.safetyReserveKm,
      arriveFull: req.arriveFull,
      departure: req.departure.toISOString(),
      outcome: plans.length ? plans.map((p) => p.stops.map((s) => ({ n: s.station.name, km: round(s.station.routeKm, 1), left: s.arriveKm }))) : noSaving ? "no-saving" : (failure ?? "none"),
      measured: detours.size,
      stations: [
        ...near.map((x) => ({ x, id: String(x.s.id), price: x.s.price, mw: linked.get(x.s.id)?.motorway ?? false })),
        ...osmNear.map((x) => ({ x, id: `osm:${x.s.id}`, price: null, mw: x.s.motorway })),
      ]
        .filter((e) => e.x.offKm <= 1 || detours.has(e.id))
        .sort((a, b) => a.x.routeKm - b.x.routeKm)
        .map((e) => ({
          n: (e.x.s.name ?? "").slice(0, 28),
          km: round(e.x.routeKm, 1),
          off: round(e.x.offKm, 2),
          side: e.x.side[0],
          v: Math.round(kmhAt(e.x.routeKm)),
          on: onRoute(e.x),
          d: detours.get(e.id)?.min ?? null,
          dkm: detours.get(e.id)?.km ?? null,
          p: e.price,
          open: openOnArrival(e.x),
          mw: e.mw,
          osm: e.id.startsWith("osm:"),
        })),
      baseline: base?.stops.map((s) => ({ n: s.station.name, km: round(s.station.routeKm, 1), p: s.station.price, est: s.station.estimated, l: s.litres })) ?? null,
    }),
  );

  const baselineView: BaselineView | null = base && {
    name: base.stops[0].station.name,
    price: base.price,
    estimated: base.estimated,
    // Abroad, only Germany has a price.
    german: base.stops[0].station.abroad ?? false,
  };
  const rules: RulesView = {
    fullTankWithinKm: settings.fullTankWithinKm,
    extraStopEur: settings.extraStopEur,
    minPlanGapEur: settings.minPlanGapEur,
    safetyReserveKm: settings.safetyReserveKm,
    maxStops: settings.maxStops,
    maxDetourMin: Math.max(...settings.detourLimitsMin),
  };
  if (noSaving && baselineView) return { kind: "no-saving", trip, baseline: baselineView, rules };
  if (!plans.length) {
    // The tank lasts; only the wish to arrive with a full tank can't be met, as no station works for the last stop.
    const arriveKm = req.rangeKm - route.distanceKm;
    if (arriveKm >= settings.safetyReserveKm) return { kind: "no-stop", trip, arriveRangeKm: round(arriveKm, 0), noFinalStation: true };
    const atKm = abroad.length ? runsDryAbroad(input, abroad) : null;
    if (atKm !== null) return { kind: "dry-abroad", trip, atKm: round(atKm, 0), reserveKm: settings.safetyReserveKm };
  }
  if (!plans.length) {
    const atKm = failure?.atKm ?? 0;
    const emptyKm = emptyAtKm(input, atKm);
    const priced = near.filter((x) => x.s.price !== null && x.routeKm > atKm && x.routeKm <= emptyKm);
    const reason: NoStationReason = priced.some(pricedAndOpen)
      ? "detour"
      : atKm > 0 && emptyKm >= route.distanceKm
        ? "too-far"
        : priced.length
          ? "closed"
          : "none";
    const next = candidates
      .filter((s) => s.detourMin < settings.onRouteDetourMin && s.routeKm >= atKm && s.routeKm <= emptyKm && s.opening(new Date(req.departure.getTime() + route.secondsAtKm(s.routeKm) * 1000)).open)
      .sort((a, b) => a.routeKm - b.routeKm)[0];
    return {
      kind: "no-station",
      trip,
      reason,
      rules,
      arriveRangeKm: req.rangeKm >= route.distanceKm ? round(req.rangeKm - route.distanceKm, 0) : null,
      nearest: next ? { name: next.name, km: round(next.routeKm, 0), mapsUrl: mapsUrl(mapsOrigin, route.destination, [next]) } : null,
    };
  }

  // Best saving first, except that a plan with a top-up never comes first: filling up is the default.
  // The cheapest is named so wherever it stands; the others are named by what sets them apart.
  const hasTopUp = (p: Plan) => p.stops.some((s) => s.topUp);
  const sorted = [...plans].sort((a, b) => planValue(b) - planValue(a));
  const cheapest = sorted[0];
  const first = sorted.findIndex((p) => !hasTopUp(p));
  sorted.unshift(...sorted.splice(first, 1));
  const tag = (p: Plan): PlanView["tag"] => {
    const onRoute = p.minutesAdded < settings.onRouteDetourMin;
    if (p === cheapest && (sorted.length > 1 || !onRoute)) return "CHEAPEST";
    return hasTopUp(p) ? "TOP UP FIRST" : onRoute ? "ON THE ROUTE" : "SMALL DETOUR";
  };
  const view = (p: Plan): PlanView => ({
    tag: tag(p),
    saved: p.saved,
    minutesAdded: p.minutesAdded,
    cost: p.cost,
    litres: p.litres,
    stops: p.stops.map((s) => ({
      name: s.station.name,
      address: s.station.address,
      price: s.price,
      litres: s.litres,
      cost: s.cost,
      eta: s.eta.toISOString(),
      closesAt: s.station.opening(s.eta).closesAt?.toISOString() ?? null,
      mayRise: s.mayRise,
      mightBeClosed: s.mightBeClosed,
      topUp: s.topUp,
      belowReserveKm: s.arriveKm < settings.safetyReserveKm - 0.05 ? Math.floor(s.arriveKm) : null,
      longDetour: s.station.detourMin > rules.maxDetourMin,
    })),
    lastStopKm: round(route.distanceKm - p.stops[p.stops.length - 1].station.routeKm, 0),
    mapsUrl: mapsUrl(mapsOrigin, route.destination, p.stops.map((s) => s.station)),
  });

  return {
    kind: "plans",
    trip,
    plans: sorted.map(view),
    baseline: baselineView,
    usualStopUnpriced,
    pricesCheckedAt: priceLookup.toISOString(),
    departureNotice: req.departure.getTime() - Date.now() > settings.departureNoticeMin * 60_000,
    germanyCheaper: averages !== null && averages.germany <= averages.austria,
    rules,
  };
}
