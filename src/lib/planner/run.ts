import "server-only";
import { cumulativeKm, haversineKm, pointAtKm, projectOntoPolyline } from "../geo";
import type { Detour, Endpoint, RoutingProvider } from "../google/types";
import type { Settings } from "../settings";
import { EControlDataError, EControlError, mapLimited, stationsNear, type EControlStation, type RecordProblem } from "../stations/econtrol";
import { averagePrices } from "../stations/bulletin";
import { boxAround, linkEControl, type Linked, type MasterStation } from "../stations/link";
import { openingFromHours, type HoursEntry } from "../stations/opening";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FuelType } from "../vehicles";
import { baseline as computeBaseline, buildPlans, litresNow, litresPerKm, needsFuel, noStopNeeded, planValue, round, runsDryInGermany } from "./plan";
import type { BaselineStation, Candidate, Plan, PlanInput } from "./types";

/** Stations further than this from the route line are never worth a 5-minute detour. */
const MAX_OFF_ROUTE_KM = 3;
/** Live routes: a station this close on the driving side is on the route. */
const BESIDE_ROAD_KM = 0.1;
/** A motorway service area's pumps can sit this far from the carriageway. */
const SERVICE_AREA_KM = 0.5;
/** Extra driving minutes for a station on the route (in and out, no detour). */
const ON_ROUTE_STOP_MIN = 0.5;
/** Average speed from which a road counts as fast (motorway, expressway). */
const FAST_ROAD_KMH = 90;
/** Off-route stations measured per stretch of route: the cheapest ones. */
const WINDOW_KM = 10;
const MEASURE_PER_WINDOW = 2;
/** For a full tank on arrival: stations measured near the destination, whatever they cost. */
const MEASURE_AT_END = 4;
/** When the trip needs fuel: stations measured within the range left now, whatever they cost. One may be the only way to a cheaper one. */
const MEASURE_IN_REACH = 2;
/** When no plan keeps to the limits: further stations measured, the ones closest to the route. */
const MEASURE_WHEN_STUCK = 8;
/** Where a driver could stop in Germany, for the baseline: we don't know the real stations. */
const GERMAN_STATION_EVERY_KM = 10;
/** "The prices E-Control shows around it": the nearest priced stations to an unpriced one. */
const NEARBY_PRICED = 5;
const ALL_DAY: HoursEntry[] = ["MO", "DI", "MI", "DO", "FR", "SA", "SO", "FE"].map((day) => ({ day, from: "00:00", to: "24:00" }));

export type TripRequest = {
  fromPlaceId: string;
  toPlaceId: string;
  /** The suggestion text the user picked, for display. */
  fromLabel?: string;
  toLabel?: string;
  departure: Date;
  rangeKm: number;
  /** Fill up once more close to the destination. */
  arriveFull: boolean;
  car: { name: string; fuel: FuelType; tankL: number; consumption: number };
};

export type PlanEvent =
  | { type: "route"; distanceKm: number; from: string; to: string; germanyKm: number }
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

export type TripView = { from: string; to: string; distanceKm: number; departure: string; carName: string; rangeKm: number; germanyKm: number; arriveFull: boolean };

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
  | { kind: "plans"; trip: TripView; plans: PlanView[]; baseline: BaselineView | null; pricesCheckedAt: string; departureNotice: boolean; germanyCheaper: boolean; rules: RulesView }
  | { kind: "no-stop"; trip: TripView; arriveRangeKm: number; noFinalStation?: boolean }
  | { kind: "dry-in-germany"; trip: TripView; atKm: number; reserveKm: number }
  | { kind: "outside-area"; from: string; to: string }
  | { kind: "no-station"; trip: TripView; reason: NoStationReason; rules: RulesView; /** Range left at the destination without a stop, km. Null if the car doesn't get there. */ arriveRangeKm: number | null; nearest: { name: string; km: number; mapsUrl: string } | null }
  | { kind: "source-down"; source: "prices" | "route" }
  /** E-Control answers, but without one usable price. tankLasts: the car gets there without a stop. */
  | { kind: "no-prices"; trip: TripView; tankLasts: boolean }
  /** An error on our side. The reference finds it in the logs. */
  | { kind: "failed"; reference: string }
  /** The browser lost the answer. */
  | { kind: "connection-lost" }
  | { kind: "timeout" };

/** Shown when the source leaves the field out. */
const NO_NAME = "Unnamed station";
const NO_ADDRESS = "Address not available";

type Found = EControlStation & { nearbyPrices: number[] };

export function mapsUrl(origin: Endpoint, destination: Endpoint, stops: { lat: number; lng: number }[]): string {
  const ll = (p: { lat: number; lng: number }) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  const params = new URLSearchParams({ api: "1", origin: ll(origin), destination: ll(destination), travelmode: "driving" });
  if (!origin.placeId.startsWith("mock:")) params.set("origin_place_id", origin.placeId);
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
    route = await routing.computeRoute(
      { placeId: req.fromPlaceId, label: req.fromLabel },
      { placeId: req.toPlaceId, label: req.toLabel },
      req.departure,
    );
  } catch (e) {
    console.error("route failed", e);
    return { kind: "source-down", source: "route" };
  }
  const { germany, elsewhere } = route.countries;
  const germanyKm = round(germany.reduce((a, g) => a + g.toKm - g.fromKm, 0), 0);
  emit({ type: "route", distanceKm: round(route.distanceKm, 0), from: route.origin.label, to: route.destination.label, germanyKm });

  // 2. Country check. Stretches in Germany are crossed on Austrian fuel: we have no German prices,
  // and Austria is nearly always cheaper. Whether the tank lasts is checked with the plans.
  if (elsewhere) return { kind: "outside-area", from: route.origin.label, to: route.destination.label };

  const trip: TripView = {
    from: route.origin.label,
    to: route.destination.label,
    distanceKm: round(route.distanceKm, 0),
    departure: req.departure.toISOString(),
    carName: req.car.name,
    rangeKm: req.rangeKm,
    germanyKm,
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

  // 3. Fuel need.
  const c = litresPerKm(input);
  const now = litresNow(input);
  const needed = Math.max(0, route.distanceKm * c + settings.safetyReserveKm * c - now);
  const stopNeeded = !noStopNeeded(input);
  emit({ type: "need", litresNow: round(now, 0), litresNeeded: round(needed, 0), stopNeeded });
  if (!stopNeeded) {
    return { kind: "no-stop", trip, arriveRangeKm: round(req.rangeKm - route.distanceKm, 0) };
  }

  // 4. Candidate stations along the part of the route the car can reach with up to maxStops fills.
  const reachKm = Math.min(route.distanceKm, req.rangeKm + settings.maxStops * (req.car.tankL / c));
  const queryPoints: { lat: number; lng: number }[] = [];
  const inGermanyAt = (km: number) => germany.some((g) => km > g.fromKm && km < g.toKm);
  const queryKms: number[] = [];
  for (let km = 0; km <= reachKm; km += settings.searchSpacingKm) if (!inGermanyAt(km)) queryKms.push(km);
  // Both ends of each German stretch, for the last stations before it and the first after it.
  for (const km of germany.flatMap((g) => [g.fromKm, g.toKm])) if (km > 0 && km < route.distanceKm && km <= reachKm) queryKms.push(km);
  // Around the destination, for the last stop.
  const endsInGermany = germany.some((g) => g.toKm >= route.distanceKm);
  if (req.arriveFull && !endsInGermany && reachKm >= route.distanceKm) queryKms.push(route.distanceKm);
  for (const km of queryKms) queryPoints.push(pointAtKm(route.points, km / scale, cum));
  const averagesPromise = germany.length ? averagePrices(req.car.fuel) : Promise.resolve(null);
  emit({ type: "prices", done: 0, total: queryPoints.length });

  const noPrices: PlanResult = { kind: "no-prices", trip, tankLasts: req.rangeKm - route.distanceKm >= settings.safetyReserveKm };
  const found = new Map<number, Found>();
  const problems = new Map<string, RecordProblem>();
  try {
    await mapLimited(
      queryPoints,
      settings.parallelEControlRequests,
      async (p) => {
        const { stations: list, problems: bad } = await stationsNear(p.lat, p.lng, req.car.fuel, deadline);
        for (const b of bad) problems.set(b.raw, b);
        const prices = list.map((s) => s.price).filter((x): x is number => x !== null);
        for (const s of list) {
          const prev = found.get(s.id);
          if (prev) prev.nearbyPrices.push(...prices);
          else found.set(s.id, { ...s, nearbyPrices: [...prices] });
        }
      },
      (done) => emit({ type: "prices", done, total: queryPoints.length }),
    );
  } catch (e) {
    if (e instanceof EControlError) {
      console.error("econtrol-down", e);
      return { kind: "source-down", source: "prices" };
    }
    if (e instanceof EControlDataError) {
      console.error("econtrol-unusable", e);
      return noPrices;
    }
    if (deadline.aborted) {
      console.error("plan-timeout: E-Control prices not complete", JSON.stringify({ limitSec: settings.calcTimeLimitSec, queries: queryPoints.length }));
      return { kind: "timeout" };
    }
    throw e;
  }
  // Vercel → Logs, search "econtrol-": every incomplete record, with what E-Control sent.
  if (problems.size) console.warn("econtrol-incomplete", JSON.stringify([...problems.values()]));
  const skipped = [...problems.values()].filter((p) => p.skipped).length;
  // Without this, a trip would end in "no station", although the stations are there.
  if ((found.size || skipped) && ![...found.values()].some((f) => f.price !== null)) {
    console.error("econtrol-no-prices", JSON.stringify({ fuel: req.car.fuel, stations: found.size, skipped, queries: queryPoints.length, routeKm: round(route.distanceKm, 1) }));
    return noPrices;
  }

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

  // "On the route": a live route follows the real road, so a station right beside it on the
  // driving side (right-hand traffic) is a stop of well under a minute; no detour to measure.
  // Measured point-to-point detours put even motorway service stations at 2–5 minutes, which
  // left the baseline without any station on the route. The mock route is a straight line,
  // so it keeps measuring every station.
  const live = routing.kind === "google";
  const motorwayOf = (x: Near) => ("motorway" in x.s ? x.s.motorway : (linked.get(x.s.id)?.motorway ?? false));
  // Average speed around a point of the route. On a fast road (motorway, expressway) only a
  // station in a service area can be reached without leaving it; a town station 70 m from the
  // motorway is not on the route.
  const kmhAt = (km: number) => {
    const a = Math.max(0, km - 1);
    const b = Math.min(route.distanceKm, km + 1);
    const sec = route.secondsAtKm(b) - route.secondsAtKm(a);
    return sec > 0 ? ((b - a) / sec) * 3600 : 0;
  };
  const onRoute = (x: Near) =>
    live &&
    x.side === "right" &&
    (motorwayOf(x) ? x.offKm <= SERVICE_AREA_KM : x.offKm <= BESIDE_ROAD_KM && kmhAt(x.routeKm) < FAST_ROAD_KMH);

  const near = [...found.values()]
    .map(project)
    // Unpriced stations only count for the baseline, which uses stations on the route.
    .filter((x) => x.routeKm < route.distanceKm && (x.s.price !== null ? x.offKm <= MAX_OFF_ROUTE_KM : live ? onRoute(x) : x.offKm <= routing.onRouteSlackKm));
  // OpenStreetMap-only stations matter only if they are on the route, for the baseline.
  const osmNear = osmOnly.map(project).filter((x) => x.routeKm < route.distanceKm && (live ? onRoute(x) : x.offKm <= routing.onRouteSlackKm));

  const openingOf = (s: EControlStation) =>
    openingFromHours(s.hours.length ? s.hours : linked.get(s.id)?.osmOpeningHours === "24/7" ? ALL_DAY : []);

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
  const german: BaselineStation[] = germany.flatMap((g) => {
    const list: BaselineStation[] = [];
    for (let km = g.fromKm; km < g.toKm; km += GERMAN_STATION_EVERY_KM)
      list.push({ id: `de:${Math.round(km)}`, name: "a station in Germany", routeKm: km, price: averages?.germany ?? 0, estimated: true, german: true });
    return list;
  });
  // Without the German average, a baseline that stops in Germany has no price: no comparison then.
  const baselineOf = (detours: Map<string, Detour>) => {
    const b = computeBaseline(input, baselineFrom(detours));
    return !averages && b?.stops.some((s) => s.station.german) ? null : b;
  };
  const baselineFrom = (detours: Map<string, Detour>) => {
    const list: BaselineStation[] = [...german];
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
    if (!("hours" in x.s) || (!x.s.hours.length && linked.get(x.s.id)?.osmOpeningHours !== "24/7")) return null;
    return openingOf(x.s)(new Date(req.departure.getTime() + route.secondsAtKm(x.routeKm) * 1000)).open;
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
        opening: openingOf(x.s),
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
    german: base.stops[0].station.german ?? false,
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
    const atKm = germany.length ? runsDryInGermany(input, germany) : null;
    if (atKm !== null) return { kind: "dry-in-germany", trip, atKm: round(atKm, 0), reserveKm: settings.safetyReserveKm };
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
      nearest: next ? { name: next.name, km: round(next.routeKm, 0), mapsUrl: mapsUrl(route.origin, route.destination, [next]) } : null,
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
    mapsUrl: mapsUrl(route.origin, route.destination, p.stops.map((s) => s.station)),
  });

  return {
    kind: "plans",
    trip,
    plans: sorted.map(view),
    baseline: baselineView,
    pricesCheckedAt: priceLookup.toISOString(),
    departureNotice: req.departure.getTime() - Date.now() > settings.departureNoticeMin * 60_000,
    germanyCheaper: averages !== null && averages.germany <= averages.austria,
    rules,
  };
}
