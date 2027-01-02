import { encode } from "@googlemaps/polyline-codec";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { GooglePlaces, GoogleRouting } = await import("./live");

// Salzburg → Wien along a straight line, 10 points, 2 steps of 150 km.
const line = Array.from({ length: 11 }, (_, i) => [47.81 + (48.2 - 47.81) * (i / 10), 13.05 + (16.37 - 13.05) * (i / 10)] as [number, number]);
const routeResponse = {
  routes: [
    {
      distanceMeters: 300_000,
      duration: "12000s",
      staticDuration: "10000s",
      polyline: { encodedPolyline: encode(line, 5) },
      legs: [
        {
          startLocation: { latLng: { latitude: 47.81, longitude: 13.05 } },
          endLocation: { latLng: { latitude: 48.2, longitude: 16.37 } },
          steps: [
            { distanceMeters: 150_000, staticDuration: "5000s" },
            { distanceMeters: 150_000, staticDuration: "5000s" },
          ],
        },
      ],
    },
  ],
};

let calls: { url: string; body: Record<string, unknown> }[] = [];
function stubFetch(answer: (url: string, body: Record<string, unknown>) => unknown) {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push({ url, body });
    return new Response(JSON.stringify(answer(url, body)), { status: 200 });
  });
}

beforeEach(() => {
  calls = [];
  vi.stubEnv("GOOGLE_MAPS_API_KEY", "test-key");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("GoogleRouting", () => {
  it("reads distance, timing, endpoints and the countries from the route", async () => {
    stubFetch(() => routeResponse);
    const r = await new GoogleRouting().computeRoute({ placeId: "a", label: "Salzburg" }, { placeId: "b" }, new Date());
    expect(r.distanceKm).toBe(300);
    expect(r.origin).toMatchObject({ label: "Salzburg", lat: 47.81 });
    expect(r.destination.label).toBe("Destination");
    expect(r.secondsAtKm(150)).toBeCloseTo(6000); // traffic spread evenly
    expect(r.countries).toEqual({ abroad: [], germany: [], elsewhere: false });
    expect(calls[0].body).not.toHaveProperty("departureTime"); // "now" is sent as no time
  });

  it("sends future departures", async () => {
    stubFetch(() => routeResponse);
    await new GoogleRouting().computeRoute({ placeId: "a" }, { placeId: "b" }, new Date(Date.now() + 3600_000));
    expect(calls[0].body).toHaveProperty("departureTime");
  });

  it("measures a detour as the two legs minus the route between the same points", async () => {
    const routing = new GoogleRouting();
    stubFetch(() => routeResponse);
    const r = await routing.computeRoute({ placeId: "a" }, { placeId: "b" }, new Date());
    // Window of ±2 km on the route = 4 km = 133.3 s static. Legs: 100 s + 100 s → detour 66.7 s.
    calls = [];
    stubFetch(() => [{ originIndex: 0, destinationIndex: 0, duration: "100s", distanceMeters: 3000, condition: "ROUTE_EXISTS" }]);
    const d = await routing.detours(r, [{ id: "s1", position: { lat: 48, lng: 14.7 }, routeKm: 150 }], new Date());
    // 3 km + 3 km, minus the 4 km of route.
    expect(d.get("s1")).toEqual({ min: 1.1, km: 2 });
    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.body.routingPreference === "TRAFFIC_UNAWARE")).toBe(true);
  });

  it("leaves out a station Google cannot route to", async () => {
    const routing = new GoogleRouting();
    stubFetch(() => routeResponse);
    const r = await routing.computeRoute({ placeId: "a" }, { placeId: "b" }, new Date());
    stubFetch((_, body) =>
      [{ originIndex: 0, destinationIndex: 0, condition: (body.origins as { waypoint: { location: { latLng: { latitude: number } } } }[])[0].waypoint.location.latLng.latitude === 47.5 ? "ROUTE_NOT_FOUND" : "ROUTE_EXISTS", duration: "100s" }],
    );
    const d = await routing.detours(
      r,
      [
        { id: "ok", position: { lat: 48, lng: 14.7 }, routeKm: 150 },
        { id: "island", position: { lat: 47.5, lng: 14.7 }, routeKm: 150 },
      ],
      new Date(),
    );
    expect([...d.keys()]).toEqual(["ok"]);
  });
});

describe("GooglePlaces", () => {
  it("maps place predictions and limits to Austria and Germany", async () => {
    stubFetch(() => ({
      suggestions: [
        { placePrediction: { placeId: "p1", structuredFormat: { mainText: { text: "Salzburg Hbf" }, secondaryText: { text: "Salzburg, Austria" } } } },
        { queryPrediction: { text: { text: "salzburg" } } },
      ],
    }));
    const s = await new GooglePlaces().suggest("salz", "0b5c1e1e-1111-4a4a-9b9b-123456789abc");
    expect(s).toEqual([{ placeId: "p1", primary: "Salzburg Hbf", secondary: "Salzburg, Austria" }]);
    expect(calls[0].body).toMatchObject({ includedRegionCodes: ["at", "de"], sessionToken: "0b5c1e1e-1111-4a4a-9b9b-123456789abc" });
  });

  it("looks in the countries around them too when asked, within Google's limit of 15", async () => {
    stubFetch(() => ({}));
    await new GooglePlaces().suggest("zürich", "", true);
    const regions = calls[0].body.includedRegionCodes as string[];
    expect(regions).toEqual(expect.arrayContaining(["at", "de", "ch", "it"]));
    expect(regions.length).toBeLessThanOrEqual(15);
  });
});
