/**
 * Mock Google providers for development (GOOGLE_MODE=mock). They make no network calls,
 * so dev work never touches the Google bill. Routes are straight lines between known
 * Austrian places with a road factor; detours come from each station's distance off the line.
 * Numbers are plausible, not real: use them for UI and flow work, not to judge plan quality.
 */
import { cumulativeKm, haversineKm, interpolate, projectOntoPolyline, type LatLng } from "../geo";
import type { DetourQuery, PlaceRef, PlacesProvider, Route, RoutingProvider, Suggestion } from "./types";

type MockPlace = Suggestion & LatLng;

export const MOCK_PLACES: MockPlace[] = [
  { placeId: "mock:salzburg-hbf", primary: "Salzburg Hauptbahnhof", secondary: "Südtiroler Platz 1, 5020 Salzburg", lat: 47.8128, lng: 13.0457 },
  { placeId: "mock:wien-westbahnhof", primary: "Wien Westbahnhof", secondary: "Europaplatz, 1150 Wien", lat: 48.1965, lng: 16.3375 },
  { placeId: "mock:wien-hbf", primary: "Wien Hauptbahnhof", secondary: "Am Hauptbahnhof 1, 1100 Wien", lat: 48.1852, lng: 16.3763 },
  { placeId: "mock:linz-hbf", primary: "Linz Hauptbahnhof", secondary: "Bahnhofplatz 3, 4020 Linz", lat: 48.2903, lng: 14.2912 },
  { placeId: "mock:graz-hbf", primary: "Graz Hauptbahnhof", secondary: "Europaplatz 4, 8020 Graz", lat: 47.0727, lng: 15.4167 },
  { placeId: "mock:klagenfurt-hbf", primary: "Klagenfurt Hauptbahnhof", secondary: "Walther-von-der-Vogelweide-Platz 1, 9020 Klagenfurt", lat: 46.6155, lng: 14.3127 },
  { placeId: "mock:villach-hbf", primary: "Villach Hauptbahnhof", secondary: "Bahnhofplatz 1, 9500 Villach", lat: 46.6189, lng: 13.8483 },
  { placeId: "mock:st-poelten-hbf", primary: "St. Pölten Hauptbahnhof", secondary: "Bahnhofplatz 1, 3100 St. Pölten", lat: 48.2081, lng: 15.6247 },
  { placeId: "mock:wels-hbf", primary: "Wels Hauptbahnhof", secondary: "Bahnhofstraße 22, 4600 Wels", lat: 48.1658, lng: 14.0265 },
  { placeId: "mock:innsbruck-hbf", primary: "Innsbruck Hauptbahnhof", secondary: "Südtiroler Platz 7, 6020 Innsbruck", lat: 47.2632, lng: 11.4008 },
  { placeId: "mock:bregenz", primary: "Bregenz Bahnhof", secondary: "Bahnhofstraße 25, 6900 Bregenz", lat: 47.5031, lng: 9.7368 },
];

const ROAD_FACTOR = 1.25;
const AVG_KMH = 95;
const DETOUR_KMH = 45;
const ON_ROUTE_KM = 1;

function place(ref: PlaceRef): MockPlace {
  const p = MOCK_PLACES.find((x) => x.placeId === ref.placeId);
  if (!p) throw new Error(`Unknown mock place: ${ref.placeId}`);
  return p;
}

/**
 * Real fastest routes between western Austria (Tyrol, Vorarlberg) and Salzburg or further east
 * run through Germany. The mock reproduces that so the rejection path can be tested.
 */
function leavesAustria(a: LatLng, b: LatLng): boolean {
  const west = (p: LatLng) => p.lng < 12.3;
  const eastOfDeutschesEck = (p: LatLng) => p.lng > 12.9;
  return (west(a) && eastOfDeutschesEck(b)) || (west(b) && eastOfDeutschesEck(a));
}

export class MockRouting implements RoutingProvider {
  readonly kind = "mock" as const;
  /** The mock route is a straight line, so roadside stations sit up to ~1 km off it. */
  readonly onRouteSlackKm = ON_ROUTE_KM;

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async computeRoute(origin: PlaceRef, destination: PlaceRef, _departure: Date): Promise<Route> {
    const a = place(origin);
    const b = place(destination);
    const straight = haversineKm(a, b);
    const n = Math.max(2, Math.ceil(straight));
    const points = Array.from({ length: n + 1 }, (_, i) => interpolate(a, b, i / n));
    const distanceKm = straight * ROAD_FACTOR;
    const durationSec = (distanceKm / AVG_KMH) * 3600;
    return {
      origin: { placeId: a.placeId, label: a.primary, lat: a.lat, lng: a.lng },
      destination: { placeId: b.placeId, label: b.primary, lat: b.lat, lng: b.lng },
      points,
      distanceKm,
      durationSec,
      secondsAtKm: (km) => (Math.min(Math.max(km, 0), distanceKm) / AVG_KMH) * 3600,
      withinAustria: !leavesAustria(a, b),
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async detours(route: Route, stations: DetourQuery[], _departure: Date): Promise<Map<string, number>> {
    const cum = cumulativeKm(route.points);
    const out = new Map<string, number>();
    for (const s of stations) {
      const { offKm } = projectOntoPolyline(s.position, route.points, cum);
      // The mock route is a straight line, so real roadside stations sit up to ~1 km off it:
      // count those as on the route. Further out: off the line and back on slower roads.
      const min = offKm < ON_ROUTE_KM ? 0.5 : ((2 * (offKm - ON_ROUTE_KM) * ROAD_FACTOR) / DETOUR_KMH) * 60 + 0.5;
      out.set(s.id, Math.round(min * 10) / 10);
    }
    return out;
  }
}

export class MockPlaces implements PlacesProvider {
  readonly kind = "mock" as const;

  async suggest(input: string): Promise<Suggestion[]> {
    const q = input.trim().toLowerCase();
    if (q.length < 2) return [];
    return MOCK_PLACES.filter((p) => `${p.primary} ${p.secondary}`.toLowerCase().includes(q))
      .slice(0, 5)
      .map(({ placeId, primary, secondary }) => ({ placeId, primary, secondary }));
  }
}
