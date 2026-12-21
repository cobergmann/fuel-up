import type { LatLng } from "../geo";

/**
 * A place picked from address suggestions. Google's terms allow storing only the place ID;
 * the label is the suggestion text the user picked, used for display during this trip only.
 */
export type PlaceRef = { placeId: string; label?: string };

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
  /** False if any part of the route leaves Austria. */
  withinAustria: boolean;
};

export type DetourQuery = { id: string; position: LatLng; routeKm: number };

export interface RoutingProvider {
  readonly kind: "google" | "mock";
  /** How far off the route line a station on the route can lie, given the line's accuracy. */
  readonly onRouteSlackKm: number;
  computeRoute(origin: PlaceRef, destination: PlaceRef, departure: Date): Promise<Route>;
  /** Extra driving minutes per station compared with the original route. */
  detours(route: Route, stations: DetourQuery[], departure: Date): Promise<Map<string, number>>;
}

export interface PlacesProvider {
  readonly kind: "google" | "mock";
  suggest(input: string, sessionToken: string): Promise<Suggestion[]>;
}
