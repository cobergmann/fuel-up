import { GooglePlaces, GoogleRouting } from "./live";
import { MockPlaces, MockRouting } from "./mock";
import type { PlacesProvider, RoutingProvider } from "./types";

/**
 * GOOGLE_MODE=mock (default outside production) uses the mock providers: no Google calls.
 * GOOGLE_MODE=live uses Google Routes and Places with GOOGLE_MAPS_API_KEY. Production is live
 * unless GOOGLE_MODE says otherwise; a preview is live only if its GOOGLE_MODE is set to live.
 */
export function googleMode(): "mock" | "live" {
  const mode = process.env.GOOGLE_MODE ?? (process.env.VERCEL_ENV === "production" ? "live" : "mock");
  return mode === "live" ? "live" : "mock";
}

export function routingProvider(): RoutingProvider {
  return googleMode() === "live" ? new GoogleRouting() : new MockRouting();
}

export function placesProvider(): PlacesProvider {
  return googleMode() === "live" ? new GooglePlaces() : new MockPlaces();
}

export type * from "./types";
