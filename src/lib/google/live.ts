import "server-only";
import { decode } from "@googlemaps/polyline-codec";
import { routeCountries } from "../countries";
import { cumulativeKm, pointAtKm, type LatLng } from "../geo";
import { mapLimited } from "../stations/econtrol";
import { NoRouteError, type Detour, type DetourQuery, type PlaceRef, type PlacesProvider, type Route, type RoutingProvider, type Suggestion } from "./types";

/**
 * Live Google providers (GOOGLE_MODE=live). Server-side only, with one key restricted to
 * the Routes API and Places API (New). Nothing Google returns is stored.
 *
 * Billing per trip (Google SKUs):
 * - 1 Compute Routes call, traffic-aware (Routes: Compute Routes Pro).
 * - 2 Route Matrix elements per station we measure, without traffic (Route Matrix Essentials).
 * - Address search: 1 Autocomplete request per typed query (Autocomplete Requests).
 */

const ROUTES_URL = "https://routes.googleapis.com/directions/v2:computeRoutes";
const MATRIX_URL = "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix";
const AUTOCOMPLETE_URL = "https://places.googleapis.com/v1/places:autocomplete";
const REGIONS = ["at", "de"];
/** Where trips through Austria start or end. Google allows 15 at most. */
const EUROPE_REGIONS = [...REGIONS, "ch", "li", "it", "si", "hu", "sk", "cz", "hr", "pl", "fr", "lu", "be", "nl"];
const TIMEOUT_MS = 15_000;
/** The detour is measured between route points this far before and after the station. */
const DETOUR_WINDOW_KM = 2;
const PARALLEL_MATRIX_REQUESTS = 8;

function apiKey(): string {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) throw new Error("GOOGLE_MAPS_API_KEY is not set");
  return key;
}

async function post<T>(url: string, body: unknown, fieldMask?: string): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": apiKey(),
      ...(fieldMask ? { "x-goog-fieldmask": fieldMask } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Google ${new URL(url).pathname} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

const seconds = (d: string | undefined) => (d ? parseFloat(d) : 0); // "123s"
const latLng = (p: LatLng) => ({ latLng: { latitude: p.lat, longitude: p.lng } });

const waypoint = (p: PlaceRef) => (p.position ? { location: latLng(p.position) } : { placeId: p.placeId });

function headingAt(points: LatLng[], cum: number[], km: number): number {
  const a = pointAtKm(points, Math.max(0, km - 0.1), cum);
  const b = pointAtKm(points, Math.min(cum[cum.length - 1], km + 0.1), cum);
  const y = Math.sin(((b.lng - a.lng) * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180);
  const x =
    Math.cos((a.lat * Math.PI) / 180) * Math.sin((b.lat * Math.PI) / 180) -
    Math.sin((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.cos(((b.lng - a.lng) * Math.PI) / 180);
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

/** Piecewise-linear time profile along the route, from the steps. */
function profile(kms: number[], secs: number[]) {
  return (km: number) => {
    if (km <= 0) return 0;
    for (let i = 1; i < kms.length; i++) {
      if (kms[i] >= km) {
        const t = kms[i] === kms[i - 1] ? 1 : (km - kms[i - 1]) / (kms[i] - kms[i - 1]);
        return secs[i - 1] + t * (secs[i] - secs[i - 1]);
      }
    }
    return secs[secs.length - 1];
  };
}

type RoutesResponse = {
  routes?: {
    distanceMeters: number;
    duration: string;
    staticDuration: string;
    polyline: { encodedPolyline: string };
    legs: {
      startLocation: { latLng: { latitude: number; longitude: number } };
      endLocation: { latLng: { latitude: number; longitude: number } };
      steps: { distanceMeters?: number; staticDuration?: string }[];
    }[];
  }[];
};

type MatrixElement = { originIndex: number; destinationIndex: number; duration?: string; distanceMeters?: number; condition?: string };

/** Data the detour step needs that the Route type does not carry. */
const routeExtras = new WeakMap<Route, { staticSecondsAtKm: (km: number) => number; cum: number[]; geomPerRouteKm: number }>();

export class GoogleRouting implements RoutingProvider {
  readonly kind = "google" as const;
  /** Real road geometry: a station on the route lies within a few hundred metres of the line. */
  readonly onRouteSlackKm = 0.3;

  async computeRoute(origin: PlaceRef, destination: PlaceRef, departure: Date): Promise<Route> {
    // Google rejects departure times in the past; "now" is sent as no time.
    const future = departure.getTime() > Date.now() + 60_000;
    const data = await post<RoutesResponse>(
      ROUTES_URL,
      {
        origin: waypoint(origin),
        destination: waypoint(destination),
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_AWARE",
        ...(future ? { departureTime: departure.toISOString() } : {}),
        languageCode: "en",
        units: "METRIC",
      },
      "routes.distanceMeters,routes.duration,routes.staticDuration,routes.polyline.encodedPolyline,routes.legs.startLocation,routes.legs.endLocation,routes.legs.steps.distanceMeters,routes.legs.steps.staticDuration",
    );
    const r = data.routes?.[0];
    if (!r) throw new NoRouteError("Google returned no route");

    const points = decode(r.polyline.encodedPolyline, 5).map(([lat, lng]) => ({ lat, lng }));
    const distanceKm = r.distanceMeters / 1000;
    const durationSec = seconds(r.duration);
    const staticSec = seconds(r.staticDuration) || durationSec;

    const kms = [0];
    const secs = [0];
    for (const leg of r.legs) {
      for (const s of leg.steps) {
        kms.push(kms[kms.length - 1] + (s.distanceMeters ?? 0) / 1000);
        secs.push(secs[secs.length - 1] + seconds(s.staticDuration));
      }
    }
    const stepStatic = secs[secs.length - 1] || 1;
    const staticAt = profile(kms, secs.map((s) => (s * staticSec) / stepStatic));
    // Traffic spread evenly over the route: the planner needs arrival times, not per-step traffic.
    const trafficAt = profile(kms, secs.map((s) => (s * durationSec) / stepStatic));

    const start = r.legs[0].startLocation.latLng;
    const end = r.legs[r.legs.length - 1].endLocation.latLng;
    const cum = cumulativeKm(points);
    const route: Route = {
      origin: { placeId: origin.placeId, label: origin.label ?? "Start", lat: start.latitude, lng: start.longitude },
      destination: { placeId: destination.placeId, label: destination.label ?? "Destination", lat: end.latitude, lng: end.longitude },
      points,
      distanceKm,
      durationSec,
      secondsAtKm: (km) => trafficAt(Math.min(Math.max(km, 0), distanceKm)),
      countries: routeCountries(points, distanceKm),
    };
    routeExtras.set(route, { staticSecondsAtKm: staticAt, cum, geomPerRouteKm: (cum[cum.length - 1] || distanceKm) / distanceKm });
    return route;
  }

  /**
   * Detour = time(A → station) + time(station → B) − time(A → B), with A and B on the route
   * 2 km before and after the station. A→B comes from the route itself (static, no traffic),
   * the two legs from Route Matrix without traffic, so both sides are measured the same way.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async detours(route: Route, stations: DetourQuery[], _departure: Date): Promise<Map<string, Detour>> {
    const extras = routeExtras.get(route);
    if (!extras) throw new Error("Route was not computed by GoogleRouting");
    const out = new Map<string, Detour>();

    type Waypoint = LatLng & { heading?: number };
    const location = (p: Waypoint) => ({ location: { ...latLng(p), ...(p.heading !== undefined ? { heading: p.heading } : {}) } });
    const one = async (o: Waypoint, d: Waypoint): Promise<{ sec: number; km: number } | null> => {
      const els = await post<MatrixElement[]>(
        MATRIX_URL,
        {
          origins: [{ waypoint: location(o) }],
          destinations: [{ waypoint: location(d) }],
          travelMode: "DRIVE",
          routingPreference: "TRAFFIC_UNAWARE",
        },
        "originIndex,destinationIndex,duration,distanceMeters,condition",
      );
      const e = els[0];
      return e && e.condition === "ROUTE_EXISTS" ? { sec: seconds(e.duration), km: (e.distanceMeters ?? 0) / 1000 } : null;
    };

    await mapLimited(stations, Math.ceil(PARALLEL_MATRIX_REQUESTS / 2), async (s) => {
      const aKm = Math.max(0, s.routeKm - DETOUR_WINDOW_KM);
      const bKm = Math.min(route.distanceKm, s.routeKm + DETOUR_WINDOW_KM);
      const geo = (km: number) => km * extras.geomPerRouteKm;
      const a = { ...pointAtKm(route.points, geo(aKm), extras.cum), heading: headingAt(route.points, extras.cum, geo(aKm)) };
      const b = { ...pointAtKm(route.points, geo(bKm), extras.cum), heading: headingAt(route.points, extras.cum, geo(bKm)) };
      try {
        const [toStation, fromStation] = await Promise.all([one(a, s.position), one(s.position, b)]);
        if (toStation === null || fromStation === null) return;
        const direct = extras.staticSecondsAtKm(bKm) - extras.staticSecondsAtKm(aKm);
        const tenths = (n: number) => Math.round(Math.max(0, n) * 10) / 10;
        out.set(s.id, {
          min: tenths((toStation.sec + fromStation.sec - direct) / 60),
          km: tenths(toStation.km + fromStation.km - (bKm - aKm)),
        });
      } catch (e) {
        // One failed station is left out; the rest of the plan still works.
        console.error("detour failed", s.id, e);
      }
    });
    if (stations.length && !out.size) throw new Error("No detour could be measured");
    return out;
  }
}

type AutocompleteResponse = {
  suggestions?: {
    placePrediction?: {
      placeId: string;
      text?: { text: string };
      structuredFormat?: { mainText?: { text: string }; secondaryText?: { text: string } };
    };
  }[];
};

export class GooglePlaces implements PlacesProvider {
  readonly kind = "google" as const;

  async suggest(input: string, sessionToken: string, europe = false): Promise<Suggestion[]> {
    const q = input.trim().slice(0, 200);
    if (q.length < 3) return [];
    const data = await post<AutocompleteResponse>(AUTOCOMPLETE_URL, {
      input: q,
      includedRegionCodes: europe ? EUROPE_REGIONS : REGIONS,
      languageCode: "en",
      ...(/^[A-Za-z0-9_-]{1,36}$/.test(sessionToken) ? { sessionToken } : {}),
    });
    return (data.suggestions ?? [])
      .map((s) => s.placePrediction)
      .filter((p): p is NonNullable<typeof p> => !!p?.placeId)
      .slice(0, 5)
      .map((p) => ({
        placeId: p.placeId,
        primary: p.structuredFormat?.mainText?.text ?? p.text?.text ?? "",
        secondary: p.structuredFormat?.secondaryText?.text ?? "",
      }));
  }
}
