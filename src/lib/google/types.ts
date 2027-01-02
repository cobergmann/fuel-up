import type { RouteCountries } from "../countries";
import type { LatLng } from "../geo";

/**
 * A place picked from address suggestions. Google's terms allow storing only the place ID;
 * the label is the suggestion text the user picked, used for display during this trip only.
 */
export type PlaceRef = { placeId: string; label?: string; /** The phone's location. Used instead of the place ID. */ position?: LatLng };

export type Suggestion = { placeId: string; primary: string; secondary: string };

export type Endpoint = { placeId: string; label: string; lat: number; lng: number };

export type Route = {
  origin: Endpoint;
  destination: Endpoint;
  /** Route geometry, for calculation only; never shown. */
  points: LatLng[];
  distanceKm: number;
  durationSec: number;
  /** Seconds from departure to reach `km` along the route. */
  secondsAtKm: (km: number) => number;
  countries: RouteCountries;
};

export type DetourQuery = { id: string; position: LatLng; routeKm: number };

/** What a stop adds to the original route: driving minutes and km. */
export type Detour = { min: number; km: number };

/** There is no road between start and destination, e.g. across an ocean. */
export class NoRouteError extends Error {}

export interface RoutingProvider {
  readonly kind: "google" | "mock";
  /** How far off the route line a station on the route can lie, given the line's accuracy. */
  readonly onRouteSlackKm: number;
  computeRoute(origin: PlaceRef, destination: PlaceRef, departure: Date): Promise<Route>;
  /** The detour to each station and back, compared with the original route. */
  detours(route: Route, stations: DetourQuery[], departure: Date): Promise<Map<string, Detour>>;
}

export interface PlacesProvider {
  readonly kind: "google" | "mock";
  /** Places in Austria and Germany, or with `europe` also in the countries around them. */
  suggest(input: string, sessionToken: string, europe?: boolean): Promise<Suggestion[]>;
}
