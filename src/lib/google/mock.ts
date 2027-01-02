/**
 * Mock Google providers for development (GOOGLE_MODE=mock). They make no network calls,
 * so dev work never touches the Google bill. Routes are straight lines between known
 * places with a road factor; detours come from each station's distance off the line.
 * Numbers are plausible, not real: use them for UI and flow work, not to judge plan quality.
 */
import { inAustria, inGermany, routeCountries } from "../countries";
import { cumulativeKm, haversineKm, interpolate, projectOntoPolyline, type LatLng } from "../geo";
import type { Detour, DetourQuery, PlaceRef, PlacesProvider, Route, RoutingProvider, Suggestion } from "./types";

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
  { placeId: "mock:muenchen-hbf", primary: "München Hauptbahnhof", secondary: "Bayerstraße 10A, 80335 München, Germany", lat: 48.1402, lng: 11.5583 },
  { placeId: "mock:hamburg-hbf", primary: "Hamburg Hauptbahnhof", secondary: "Hachmannplatz 16, 20099 Hamburg, Germany", lat: 53.5528, lng: 10.0067 },
  { placeId: "mock:zuerich-hb", primary: "Zürich Hauptbahnhof", secondary: "Bahnhofplatz, 8001 Zürich, Switzerland", lat: 47.3779, lng: 8.5403 },
];

const ROAD_FACTOR = 1.25;
const AVG_KMH = 95;
const DETOUR_KMH = 45;
const ON_ROUTE_KM = 1;

function place(ref: PlaceRef): MockPlace {
  if (ref.position) return { placeId: "mock:position", primary: ref.label ?? "Start", secondary: "", ...ref.position };
  const p = MOCK_PLACES.find((x) => x.placeId === ref.placeId);
  if (!p) throw new Error(`Unknown mock place: ${ref.placeId}`);
  return p;
}

/**
 * Real fastest routes between western Austria (Tyrol, Vorarlberg) and Salzburg or further east
 * run through Germany. The mock reproduces that by going via Rosenheim.
 */
const ROSENHEIM: LatLng = { lat: 47.8564, lng: 12.1225 };
function viaRosenheim(a: LatLng, b: LatLng): boolean {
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
    const abroad = !inAustria(a, 0) || !inAustria(b, 0);
    const via = !abroad && viaRosenheim(a, b);
    const beyondGermany = [a, b].some((p) => !inAustria(p) && !inGermany(p));
    const line = (p: LatLng, q: LatLng) => {
      const n = Math.max(2, Math.ceil(haversineKm(p, q)));
      return Array.from({ length: n + 1 }, (_, i) => interpolate(p, q, i / n));
    };
    const points = via ? [...line(a, ROSENHEIM), ...line(ROSENHEIM, b).slice(1)] : line(a, b);
    const straight = cumulativeKm(points)[points.length - 1];
    const distanceKm = straight * ROAD_FACTOR;
    const durationSec = (distanceKm / AVG_KMH) * 3600;
    return {
      origin: { placeId: a.placeId, label: a.primary, lat: a.lat, lng: a.lng },
      destination: { placeId: b.placeId, label: b.primary, lat: b.lat, lng: b.lng },
      points,
      distanceKm,
      durationSec,
      secondsAtKm: (km) => (Math.min(Math.max(km, 0), distanceKm) / AVG_KMH) * 3600,
      // Straight lines cut across borders that real roads do not, so countries count only where
      // the real route goes there.
      countries: abroad || via ? { ...routeCountries(points, distanceKm), elsewhere: beyondGermany } : { abroad: [], germany: [], elsewhere: false },
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async detours(route: Route, stations: DetourQuery[], _departure: Date): Promise<Map<string, Detour>> {
    const cum = cumulativeKm(route.points);
    const out = new Map<string, Detour>();
    for (const s of stations) {
      const { offKm } = projectOntoPolyline(s.position, route.points, cum);
      // The mock route is a straight line, so real roadside stations sit up to ~1 km off it:
      // count those as on the route. Further out: off the line and back on slower roads.
      const km = 2 * Math.max(0, offKm - ON_ROUTE_KM) * ROAD_FACTOR;
      const min = (km / DETOUR_KMH) * 60 + 0.5;
      out.set(s.id, { min: Math.round(min * 10) / 10, km: Math.round(km * 10) / 10 });
    }
    return out;
  }
}

export class MockPlaces implements PlacesProvider {
  readonly kind = "mock" as const;

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async suggest(input: string, _sessionToken = "", europe = false): Promise<Suggestion[]> {
    const q = input.trim().toLowerCase();
    if (q.length < 2) return [];
    return MOCK_PLACES.filter((p) => europe || inAustria(p) || inGermany(p))
      .filter((p) => `${p.primary} ${p.secondary}`.toLowerCase().includes(q))
      .slice(0, 5)
      .map(({ placeId, primary, secondary }) => ({ placeId, primary, secondary }));
  }
}
