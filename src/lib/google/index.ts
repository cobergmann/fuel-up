import { MockPlaces, MockRouting } from "./mock";
import type { PlacesProvider, RoutingProvider } from "./types";

/**
 * GOOGLE_MODE=mock (default outside production) uses the mock providers: no Google calls.
 * GOOGLE_MODE=live uses Google Routes and Places. Only the Vercel Production environment sets it.
 */
export function googleMode(): "mock" | "live" {
  const mode = process.env.GOOGLE_MODE ?? (process.env.NEXT_PUBLIC_APP_ENV === "production" ? "live" : "mock");
  return mode === "live" ? "live" : "mock";
}

export function routingProvider(): RoutingProvider {
  if (googleMode() === "live") throw new Error("Live Google routing is not implemented yet");
  return new MockRouting();
}

export function placesProvider(): PlacesProvider {
  if (googleMode() === "live") throw new Error("Live Google places is not implemented yet");
  return new MockPlaces();
}

export type * from "./types";
