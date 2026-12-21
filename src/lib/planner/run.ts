import "server-only";
import { cumulativeKm, pointAtKm, projectOntoPolyline } from "../geo";
import type { Endpoint, RoutingProvider } from "../google/types";
import type { Settings } from "../settings";
import { EControlError, mapLimited, stationsNear, type EControlStation } from "../stations/econtrol";
import { openingFromHours } from "../stations/opening";
import type { FuelType } from "../vehicles";
import { baseline as computeBaseline, buildPlans, litresNow, litresPerKm, noStopNeeded, round } from "./plan";
import type { ArrivalLevel, BaselineStation, Candidate, Plan, PlanInput } from "./types";

/** Stations further than this from the route line are never worth a 5-minute detour. */
const MAX_OFF_ROUTE_KM = 3;

export type TripRequest = {
  fromPlaceId: string;
  toPlaceId: string;
  departure: Date;
  rangeKm: number;
  arrival: ArrivalLevel;
  car: { name: string; fuel: FuelType; tankL: number; consumption: number };
};

export type PlanEvent =
  | { type: "route"; distanceKm: number; from: string; to: string; withinAustria: boolean }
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
};

export type PlanView = {
  tag: "CHEAPEST" | "SMALL DETOUR" | "ON THE ROUTE";
  saved: number | null;
  minutesAdded: number;
  cost: number;
  litres: number;
  stops: StopView[];
  mapsUrl: string;
};

export type TripView = { from: string; to: string; distanceKm: number; departure: string; carName: string; rangeKm: number };

export type PlanResult =
  | { kind: "plans"; trip: TripView; plans: PlanView[]; baseline: { name: string; price: number; estimated: boolean } | null; pricesCheckedAt: string; departureNotice: boolean }
  | { kind: "no-stop"; trip: TripView; arriveRangeKm: number }
  | { kind: "outside-austria"; from: string; to: string }
  | { kind: "no-station"; trip: TripView; nearest: { name: string; km: number; mapsUrl: string } | null }
  | { kind: "source-down"; source: "prices" | "route" }
  | { kind: "timeout" };

type Found = EControlStation & { nearbyPrices: number[] };

export function mapsUrl(origin: Endpoint, destination: Endpoint, stops: { lat: number; lng: number }[]): string {
  const ll = (p: { lat: number; lng: number }) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  const params = new URLSearchParams({ api: "1", origin: ll(origin), destination: ll(destination), travelmode: "driving" });
  if (!origin.placeId.startsWith("mock:")) params.set("origin_place_id", origin.placeId);
  if (!destination.placeId.startsWith("mock:")) params.set("destination_place_id", destination.placeId);
  if (stops.length) params.set("waypoints", stops.map(ll).join("|"));
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export async function runPlan(
  req: TripRequest,
  routing: RoutingProvider,
  settings: Settings,
  emit: (e: PlanEvent) => void,
): Promise<PlanResult> {
  const deadline = AbortSignal.timeout(settings.calcTimeLimitSec * 1000);
  const priceLookup = new Date();

  // 1. Route.
  let route;
  try {
    route = await routing.computeRoute({ placeId: req.fromPlaceId }, { placeId: req.toPlaceId }, req.departure);
  } catch {
    return { kind: "source-down", source: "route" };
  }
  emit({ type: "route", distanceKm: round(route.distanceKm, 0), from: route.origin.label, to: route.destination.label, withinAustria: route.withinAustria });

  // 2. Country check.
  if (!route.withinAustria) return { kind: "outside-austria", from: route.origin.label, to: route.destination.label };

  const trip: TripView = {
    from: route.origin.label,
    to: route.destination.label,
    distanceKm: round(route.distanceKm, 0),
    departure: req.departure.toISOString(),
    carName: req.car.name,
    rangeKm: req.rangeKm,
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
    arrival: req.arrival,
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
  for (let km = 0; km <= reachKm; km += settings.searchSpacingKm) queryPoints.push(pointAtKm(route.points, km / scale, cum));
  emit({ type: "prices", done: 0, total: queryPoints.length });

  const found = new Map<number, Found>();
  try {
    await mapLimited(
      queryPoints,
      settings.parallelEControlRequests,
      async (p) => {
        const list = await stationsNear(p.lat, p.lng, req.car.fuel, deadline);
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
    if (e instanceof EControlError) return { kind: "source-down", source: "prices" };
    if (deadline.aborted) return { kind: "timeout" };
    throw e;
  }

  const near = [...found.values()]
    .map((s) => ({ s, ...projectOntoPolyline(s, route.points, cum) }))
    .filter((x) => x.offKm <= MAX_OFF_ROUTE_KM)
    .map((x) => ({ ...x, routeKm: x.alongKm * scale }))
    .filter((x) => x.routeKm < route.distanceKm);

  // 5. Detours.
  emit({ type: "detours", stations: near.length });
  let detours: Map<string, number>;
  try {
    detours = await routing.detours(
      route,
      near.map((x) => ({ id: String(x.s.id), position: { lat: x.s.lat, lng: x.s.lng }, routeKm: x.routeKm })),
      req.departure,
    );
  } catch {
    return { kind: "source-down", source: "route" };
  }
  if (deadline.aborted) return { kind: "timeout" };

  emit({ type: "comparing" });
  const address = (s: EControlStation) => `${s.address}, ${s.postalCode} ${s.city}`;
  const candidates: Candidate[] = near
    .filter((x) => detours.has(String(x.s.id)))
    .map((x) => ({
      id: String(x.s.id),
      name: x.s.name,
      address: address(x.s),
      lat: x.s.lat,
      lng: x.s.lng,
      routeKm: x.routeKm,
      detourMin: detours.get(String(x.s.id))!,
      price: x.s.price,
      // Motorway detection needs the OpenStreetMap service-area import (next step).
      motorway: false,
      opening: openingFromHours(x.s.hours),
    }));
  input.candidates = candidates;

  // 6. Baseline: stations on the route, with shown price or the estimate.
  const onRoute = candidates.filter((s) => s.detourMin < settings.onRouteDetourMin);
  const baselineStations: BaselineStation[] = onRoute
    .map((s) => {
      const f = found.get(Number(s.id))!;
      if (s.price !== null) return { id: s.id, name: s.name, routeKm: s.routeKm, price: s.price, estimated: false };
      if (!f.nearbyPrices.length) return null;
      const est = s.motorway
        ? (f.nearbyPrices.reduce((a, b) => a + b, 0) / f.nearbyPrices.length) * (1 + settings.motorwaySurcharge)
        : Math.max(...f.nearbyPrices);
      return { id: s.id, name: s.name, routeKm: s.routeKm, price: round(est, 3), estimated: true };
    })
    .filter((x): x is BaselineStation => x !== null);
  const base = computeBaseline(input, baselineStations);

  // 7. Plans.
  const { plans, failure } = buildPlans(input, base);
  if (!plans.length) {
    const atKm = failure?.atKm ?? 0;
    const next = [...candidates].filter((s) => s.detourMin < settings.onRouteDetourMin && s.routeKm >= atKm).sort((a, b) => a.routeKm - b.routeKm)[0];
    return {
      kind: "no-station",
      trip,
      nearest: next ? { name: next.name, km: round(next.routeKm - atKm, 0), mapsUrl: mapsUrl(route.origin, route.destination, [next]) } : null,
    };
  }

  // Best saving first. The first plan is the cheapest when there is a choice; the others
  // are named by their detour.
  const sorted = [...plans].sort((a, b) => (b.saved ?? 0) - (a.saved ?? 0));
  const view = (p: Plan, i: number): PlanView => ({
    tag: i === 0 && sorted.length > 1 ? "CHEAPEST" : p.minutesAdded < settings.onRouteDetourMin ? "ON THE ROUTE" : i === 0 ? "CHEAPEST" : "SMALL DETOUR",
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
    })),
    mapsUrl: mapsUrl(route.origin, route.destination, p.stops.map((s) => s.station)),
  });

  return {
    kind: "plans",
    trip,
    plans: sorted.map(view),
    baseline: base ? { name: base.stops[0].station.name, price: base.price, estimated: base.estimated } : null,
    pricesCheckedAt: priceLookup.toISOString(),
    departureNotice: req.departure.getTime() - Date.now() > settings.departureNoticeMin * 60_000,
  };
}
