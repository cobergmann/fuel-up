import "server-only";
import type { Span } from "../countries";
import { type LatLng } from "../geo";
import type { Route } from "../google/types";
import type { Settings } from "../settings";
import { EControlDataError, EControlError, mapLimited, stationsNear, type EControlStation, type RecordProblem } from "../stations/econtrol";
import { openingFromHours, type HoursEntry } from "../stations/opening";
import type { FuelType } from "../vehicles";
import { round } from "./plan";

/** What the trip planner and the quick finder both need to know about stations along a route. */

/** Stations further than this from the route line are never worth a 5-minute detour. */
export const MAX_OFF_ROUTE_KM = 3;
/** Live routes: a station this close on the driving side is on the route. */
const BESIDE_ROAD_KM = 0.1;
/** A motorway service area's pumps can sit this far from the carriageway. */
const SERVICE_AREA_KM = 0.5;
/** Extra driving minutes for a station on the route (in and out, no detour). */
export const ON_ROUTE_STOP_MIN = 0.5;
/** Average speed from which a road counts as fast (motorway, expressway). */
const FAST_ROAD_KMH = 90;
const ALL_DAY: HoursEntry[] = ["MO", "DI", "MI", "DO", "FR", "SA", "SO", "FE"].map((day) => ({ day, from: "00:00", to: "24:00" }));

/** Shown when the source leaves the field out. */
export const NO_NAME = "Unnamed station";
export const NO_ADDRESS = "Address not available";

export type Found = EControlStation & { nearbyPrices: number[] };

/** E-Control's hours, else round the clock if OpenStreetMap says so. Null when no source has any. */
export function openingOf(s: EControlStation, osmOpeningHours: string | null | undefined) {
  if (s.hours.length) return openingFromHours(s.hours);
  return osmOpeningHours === "24/7" ? openingFromHours(ALL_DAY) : null;
}

/** Average speed around a point of the route. */
export function speedAlong(route: Route) {
  return (km: number) => {
    const a = Math.max(0, km - 1);
    const b = Math.min(route.distanceKm, km + 1);
    const sec = route.secondsAtKm(b) - route.secondsAtKm(a);
    return sec > 0 ? ((b - a) / sec) * 3600 : 0;
  };
}

/**
 * "On the route": a live route follows the real road, so a station right beside it on the
 * driving side (right-hand traffic) is a stop of well under a minute; no detour to measure.
 * On a fast road (motorway, expressway) only a station in a service area can be reached without
 * leaving it; a town station 70 m from the motorway is not on the route.
 * The mock route is a straight line, so every station there has to be measured.
 */
export function onRouteTest(route: Route, live: boolean) {
  const kmhAt = speedAlong(route);
  return (x: { offKm: number; side: "left" | "right"; routeKm: number }, motorway: boolean) =>
    live && x.side === "right" && (motorway ? x.offKm <= SERVICE_AREA_KM : x.offKm <= BESIDE_ROAD_KM && kmhAt(x.routeKm) < FAST_ROAD_KMH);
}

/** Km along the route at which to ask for stations, up to `reachKm`. We only know stations in Austria. */
export function searchKms(abroad: Span[], distanceKm: number, reachKm: number, spacingKm: number): number[] {
  const kms: number[] = [];
  for (let km = 0; km <= reachKm; km += spacingKm) if (!abroad.some((a) => km >= a.fromKm && km <= a.toKm)) kms.push(km);
  // Both ends of each stretch abroad, for the last stations before it and the first after it.
  for (const km of abroad.flatMap((a) => [a.fromKm, a.toKm])) if (km > 0 && km < distanceKm - 0.01 && km <= reachKm) kms.push(km);
  return kms;
}

/** Every station E-Control lists around the points, or why there is none to work with. */
export async function collectStations(
  points: LatLng[],
  fuel: FuelType,
  settings: Settings,
  deadline: AbortSignal,
  routeKm: number,
  onProgress?: (done: number) => void,
): Promise<Map<number, Found> | "source-down" | "no-prices" | "timeout"> {
  const found = new Map<number, Found>();
  const problems = new Map<string, RecordProblem>();
  try {
    await mapLimited(
      points,
      settings.parallelEControlRequests,
      async (p) => {
        const { stations: list, problems: bad } = await stationsNear(p.lat, p.lng, fuel, deadline);
        for (const b of bad) problems.set(b.raw, b);
        const prices = list.map((s) => s.price).filter((x): x is number => x !== null);
        for (const s of list) {
          const prev = found.get(s.id);
          if (prev) prev.nearbyPrices.push(...prices);
          else found.set(s.id, { ...s, nearbyPrices: [...prices] });
        }
      },
      onProgress,
    );
  } catch (e) {
    if (e instanceof EControlError) {
      console.error("econtrol-down", e);
      return "source-down";
    }
    if (e instanceof EControlDataError) {
      console.error("econtrol-unusable", e);
      return "no-prices";
    }
    if (deadline.aborted) {
      console.error("plan-timeout: E-Control prices not complete", JSON.stringify({ limitSec: settings.calcTimeLimitSec, queries: points.length }));
      return "timeout";
    }
    throw e;
  }
  // Vercel → Logs, search "econtrol-": every incomplete record, with what E-Control sent.
  if (problems.size) console.warn("econtrol-incomplete", JSON.stringify([...problems.values()]));
  const skipped = [...problems.values()].filter((p) => p.skipped).length;
  // Without this, a trip would end in "no station", although the stations are there.
  if ((found.size || skipped) && ![...found.values()].some((f) => f.price !== null)) {
    console.error("econtrol-no-prices", JSON.stringify({ fuel, stations: found.size, skipped, queries: points.length, routeKm: round(routeKm, 1) }));
    return "no-prices";
  }
  return found;
}
