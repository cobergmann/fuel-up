import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouteCountries } from "../countries";
import { NoRouteError, type DetourQuery, type Route, type RoutingProvider } from "../google/types";
import { DEFAULT_SETTINGS } from "../settings";
import { findStation, type QuickRequest } from "./quick";

vi.mock("server-only", () => ({}));

// A live-style route east along latitude 48, 74 km. South is the driving side.
const points = Array.from({ length: 101 }, (_, i) => ({ lat: 48, lng: 14 + i / 100 }));
const DISTANCE = 74.4;
type S = { id: number; km: number; off?: number; price: number | null; hours?: [string, string] };
const record = ({ id, km, off = 1, price, hours = ["00:00", "24:00"] }: S) => ({
  id,
  name: `S${id}`,
  location: { address: "Straße 1", postalCode: "4000", city: "Ort", latitude: 48 - off * 0.009, longitude: 14 + km / DISTANCE },
  openingHours: ["MO", "DI", "MI", "DO", "FR", "SA", "SO", "FE"].map((day) => ({ day, from: hours[0], to: hours[1] })),
  prices: price === null ? [] : [{ fuelType: "SUP", amount: price }],
});

class FakeLive implements RoutingProvider {
  readonly kind = "google" as const;
  readonly onRouteSlackKm = 0.3;
  measured: string[] = [];
  constructor(private minutes: Record<string, number> = {}, private countries: RouteCountries = { abroad: [], germany: [], elsewhere: false }) {}
  async computeRoute(): Promise<Route> {
    return {
      origin: { placeId: "", label: "A", ...points[0] },
      destination: { placeId: "b", label: "B", ...points[100] },
      points, distanceKm: DISTANCE, durationSec: DISTANCE * 60, secondsAtKm: (km) => km * 60, countries: this.countries,
    };
  }
  async detours(_r: Route, stations: DetourQuery[]) {
    this.measured.push(...stations.map((s) => s.id));
    return new Map(stations.map((s) => [s.id, { min: this.minutes[s.id] ?? 3, km: 1 }]));
  }
}

const find = (stations: S[], routing = new FakeLive(), over: Partial<QuickRequest> = {}) => {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(stations.map(record)), { status: 200 }));
  return findStation({ from: { placeId: "", position: points[0] }, to: { placeId: "b" }, rangeKm: 200, fuel: "petrol", ...over }, routing, DEFAULT_SETTINGS, null);
};

beforeEach(() => vi.spyOn(console, "log").mockImplementation(() => {}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the quick finder", () => {
  it("picks the cheapest station when the detour is worth it", async () => {
    const r = await find([{ id: 1, km: 20, off: 0.05, price: 1.6 }, { id: 2, km: 40, price: 1.5 }]);
    expect(r).toMatchObject({ kind: "station", station: { name: "S2", price: 1.5, detourMin: 3, atKm: 40 }, cheaper: null, arriveRangeKm: 126 });
  });

  it("passes over a price that is not worth the drive, and says so", async () => {
    // 1 cent less for 4 extra minutes; it would take 1.75 cents.
    const r = await find([{ id: 1, km: 20, off: 0.05, price: 1.51 }, { id: 2, km: 40, price: 1.5 }], new FakeLive({ 2: 4 }));
    expect(r).toMatchObject({ kind: "station", station: { name: "S1" }, cheaper: { name: "S2", price: 1.5, detourMin: 4 } });
  });

  it("stays within the range with the reserve intact, and uses the reserve only if it must", async () => {
    const both = [{ id: 1, km: 20, price: 1.7 }, { id: 2, km: 60, price: 1.4 }];
    expect(await find(both, undefined, { rangeKm: 80 })).toMatchObject({ station: { name: "S1", belowReserveKm: null }, arriveRangeKm: null });
    expect(await find([both[1]], undefined, { rangeKm: 80 })).toMatchObject({ station: { name: "S2", belowReserveKm: 19 } });
    expect(await find([both[1]], undefined, { rangeKm: 50 })).toMatchObject({ kind: "no-station", reason: "none" });
  });

  it("accepts a long detour only when nothing else works", async () => {
    const list = [{ id: 1, km: 20, price: 1.7 }, { id: 2, km: 40, price: 1.2 }];
    expect(await find(list, new FakeLive({ 2: 9 }))).toMatchObject({ station: { name: "S1" }, cheaper: null });
    expect(await find([list[1]], new FakeLive({ 2: 9 }))).toMatchObject({ station: { name: "S2", longDetour: true } });
  });

  it("measures no more than two rounds of six stations, and none that can't win", async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, km: 10 + i, price: 1.5 + i / 100 }));
    const far = new FakeLive(Object.fromEntries(many.map((s) => [s.id, 20])));
    await find(many, far);
    expect(far.measured).toHaveLength(12);
    const roadside = new FakeLive();
    await find([{ id: 99, km: 5, off: 0.05, price: 1.49 }, ...many], roadside);
    expect(roadside.measured).toEqual([]);
  });

  it("skips closed stations", async () => {
    expect(await find([{ id: 1, km: 20, price: 1.5, hours: ["00:00", "00:00"] }])).toMatchObject({ kind: "no-station", reason: "closed" });
  });

  const through = (...abroad: RouteCountries["abroad"]) => new FakeLive({}, { abroad, germany: [], elsewhere: true });

  it("finds a station in Austria when the trip starts or ends in another country", async () => {
    const s = [{ id: 1, km: 50, price: 1.5 }];
    expect(await find(s, through({ fromKm: 0, toKm: 40 }))).toMatchObject({ kind: "station", station: { name: "S1" }, abroadKm: 40 });
    expect(await find(s, through({ fromKm: 55, toKm: DISTANCE }))).toMatchObject({ kind: "station", station: { name: "S1" }, abroadKm: 19 });
  });

  it("gives up when the range doesn't last until Austria, or the route never gets there", async () => {
    const s = [{ id: 1, km: 50, price: 1.5 }];
    const routing = through({ fromKm: 0, toKm: 40 });
    expect(await find(s, routing, { rangeKm: 30 })).toEqual({ kind: "austria-out-of-reach", atKm: 40, arriveRangeKm: null });
    expect(routing.measured).toEqual([]);
    expect(await find(s, through({ fromKm: 0, toKm: DISTANCE }))).toEqual({ kind: "austria-out-of-reach", atKm: null, arriveRangeKm: 126 });
    expect(await find([], through({ fromKm: 0, toKm: 40 }))).toMatchObject({ kind: "no-station", reason: "none", abroadKm: 40 });
  });

  it("tells a missing road from a route service that is down", async () => {
    const routing = new FakeLive();
    routing.computeRoute = async () => { throw new NoRouteError(); };
    expect(await find([], routing)).toEqual({ kind: "no-route" });
  });

  it("reports missing prices", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await find([{ id: 1, km: 20, price: null }])).toEqual({ kind: "no-prices" });
  });

  it("lets Google Maps start from the phone, or from the address that was picked", async () => {
    const url = async (from: QuickRequest["from"]) => {
      const r = await find([{ id: 1, km: 20, price: 1.5 }], undefined, { from });
      return r.kind === "station" ? new URL(r.station.mapsUrl).searchParams : null;
    };
    expect((await url({ placeId: "", position: points[0] }))?.has("origin")).toBe(false);
    expect((await url({ placeId: "a" }))?.has("origin")).toBe(true);
  });
});
