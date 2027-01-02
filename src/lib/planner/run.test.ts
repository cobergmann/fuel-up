import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouteCountries } from "../countries";
import type { DetourQuery, Route, RoutingProvider } from "../google/types";
import { DEFAULT_SETTINGS } from "../settings";
import { runPlan, type PlanResult, type TripRequest } from "./run";

vi.mock("server-only", () => ({}));

// A live-style route east along latitude 48 (about 74 km). Driving east, south is the right side.
const points = Array.from({ length: 101 }, (_, i) => ({ lat: 48, lng: 14 + i / 100 }));
const KM = 0.009; // 1 km in degrees of latitude
const station = (id: number, name: string, lng: number, south: number, price: number | null) => ({
  id,
  name,
  location: { address: "Straße 1", postalCode: "4000", city: "Ort", latitude: 48 - south * KM, longitude: lng },
  openingHours: ["MO", "DI", "MI", "DO", "FR", "SA", "SO", "FE"].map((day) => ({ day, from: "00:00", to: "24:00" })),
  prices: price === null ? [] : [{ fuelType: "SUP", amount: price }],
});
const econtrol = [
  station(1, "OnRoute", 14.6, 0.05, 1.7), // right side, beside the road
  station(2, "Left", 14.6, -0.05, 1.75), // other side; an on-route station nearby is cheaper
  station(3, "CheapOff", 14.65, 1, 1.5), // 1 km off, cheaper: worth measuring
  station(4, "UnpricedOn", 14.3, 0.05, null), // on the route, no price: baseline only
  station(5, "UnpricedLeft", 14.3, -0.05, null), // other side, no price: not needed
];

class FakeLive implements RoutingProvider {
  readonly kind = "google" as const;
  readonly onRouteSlackKm = 0.3;
  measured: string[] = [];
  /** Seconds per km: 60 = a 60 km/h road, 30 = a 120 km/h motorway. */
  constructor(private secPerKm = 60, private countries: RouteCountries = { abroad: [], germany: [] }) {}
  async computeRoute(): Promise<Route> {
    const distanceKm = 74.4;
    return {
      origin: { placeId: "a", label: "A", ...points[0] },
      destination: { placeId: "b", label: "B", ...points[points.length - 1] },
      points,
      distanceKm,
      durationSec: distanceKm * this.secPerKm,
      secondsAtKm: (km) => km * this.secPerKm,
      countries: this.countries,
    };
  }
  async detours(_r: Route, stations: DetourQuery[]) {
    this.measured.push(...stations.map((s) => s.id));
    return new Map(stations.map((s) => [s.id, { min: 3, km: 0 }]));
  }
}

beforeEach(() => vi.spyOn(console, "log").mockImplementation(() => {}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const plan = (routing: RoutingProvider, over: Partial<TripRequest> = {}): Promise<PlanResult> =>
  runPlan(
    {
      from: { placeId: "a" },
      to: { placeId: "b" },
      departure: new Date(),
      rangeKm: 100,
      arriveFull: false,
      car: { name: "Test", fuel: "petrol", tankL: 50, consumption: 7 },
      ...over,
    },
    routing,
    DEFAULT_SETTINGS,
    () => {},
  );

describe("runPlan with a live route", () => {
  it("counts stations beside the road on the driving side as on the route, and measures only what can win", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(econtrol), { status: 200 }));
    const routing = new FakeLive();
    const result = await plan(routing);

    // Only the off-route station cheaper than the baseline is measured.
    expect(routing.measured).toEqual(["3"]);
    // Warning at 30 km: the baseline is the first on-route station after it, not a fallback.
    expect(result.kind).toBe("plans");
    if (result.kind === "plans") {
      expect(result.baseline?.name).toBe("OnRoute");
      expect(result.plans[0].stops[0].name).toBe("CheapOff");
    }
  });

  it("on a motorway, a station beside the road outside a service area is not on the route", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(econtrol), { status: 200 }));
    const routing = new FakeLive(30);
    await plan(routing);
    // No on-route station, so no baseline cap: the two cheapest priced stations in the window.
    expect(routing.measured.sort()).toEqual(["1", "3"]);
  });
});

describe("runPlan with incomplete E-Control data", () => {
  const stub = (body: unknown) => vi.stubGlobal("fetch", async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200 }));

  it("plans around a broken record, names what is missing, and logs both", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const cheap = station(3, "", 14.65, 1, 1.5);
    stub([econtrol[0], { ...cheap, location: { latitude: cheap.location.latitude, longitude: 14.65 } }, { id: 99, name: "Nowhere" }]);
    const r = await plan(new FakeLive());
    expect(r).toMatchObject({ kind: "plans", plans: [{ stops: [{ name: "Unnamed station", address: "Address not available" }] }] });
    expect(JSON.stringify(r)).not.toMatch(/undefined|null null/);
    const logged = JSON.parse(warn.mock.calls[0][1]);
    expect(logged).toMatchObject([
      { id: "3", skipped: false, problems: ["no name", "no street", "no postcode", "no town"] },
      { id: "99", skipped: true },
    ]);
  });

  it("says there are no prices, not that there is no station", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    stub([econtrol[3], econtrol[4]]);
    expect(await plan(new FakeLive())).toMatchObject({ kind: "no-prices", tankLasts: false });
    expect(await plan(new FakeLive(), { rangeKm: 200, arriveFull: true })).toMatchObject({ kind: "no-prices", tankLasts: true });
    expect(error.mock.calls[0][0]).toBe("econtrol-no-prices");
    // No usable record at all, and no list at all.
    stub([{ id: 99 }]);
    expect(await plan(new FakeLive())).toMatchObject({ kind: "no-prices" });
    stub("<html>");
    expect(await plan(new FakeLive())).toMatchObject({ kind: "no-prices" });
  });

  it("logs an outage", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async () => new Response("busy", { status: 503 }));
    expect(await plan(new FakeLive())).toMatchObject({ kind: "source-down", source: "prices" });
    expect(String(error.mock.calls[0][1])).toContain("503: busy");
  });
});

describe("runPlan with a top-up", () => {
  it("measures a dear station in reach, lists the top-up second and calls it the cheapest", async () => {
    // Range 60 km, so 10 km usable. The dear station at km 6 is off the route and dearer than the usual price.
    const list = [
      station(1, "OnRoute", 14.6, 0.05, 1.7),
      station(8, "Dear", 14.08, 0.5, 1.9),
      station(9, "Cheap", 14.5, 1, 1.3),
    ];
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(list), { status: 200 }));
    const routing = new FakeLive();
    const r = await plan(routing, { rangeKm: 60 });
    expect(routing.measured.sort()).toEqual(["8", "9"]);
    if (r.kind !== "plans") throw new Error(r.kind);
    expect(r.plans[0].stops.every((s) => !s.topUp)).toBe(true);
    expect(r.plans[0].tag).not.toBe("CHEAPEST");
    expect(r.plans[1]).toMatchObject({ tag: "CHEAPEST", stops: [{ name: "Dear", topUp: true }, { name: "Cheap", topUp: false }] });
  });
});

describe("runPlan with a full tank on arrival", () => {
  it("measures stations near the destination even above the usual price, and past the destination", async () => {
    // km 69 at a high price, and 1 km past the end of the route, slightly cheaper.
    const end = [station(6, "NearEnd", 14.93, 0.5, 1.95), station(7, "PastEnd", 15.013, 0.5, 1.9)];
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify([...econtrol, ...end]), { status: 200 }));
    const routing = new FakeLive();
    const r = await plan(routing, { rangeKm: 200, arriveFull: true });
    expect(routing.measured.sort()).toEqual(["3", "6", "7"]);
    expect(r).toMatchObject({ kind: "plans", plans: [{ lastStopKm: 0, stops: [{ name: "CheapOff" }, { name: "PastEnd" }] }] });
    expect(await plan(new FakeLive(), { rangeKm: 200 })).toMatchObject({ kind: "no-stop" });
  });

  it("says how far out the last stop is when none is close enough", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(econtrol), { status: 200 }));
    const r = await plan(new FakeLive(), { rangeKm: 200, arriveFull: true });
    expect(r.kind === "plans" && r.plans[0].lastStopKm).toBeGreaterThan(10);
  });

  it("falls back to no stop when no station works but the tank lasts", async () => {
    vi.stubGlobal("fetch", async () => new Response("[]", { status: 200 }));
    expect(await plan(new FakeLive(), { rangeKm: 200, arriveFull: true })).toMatchObject({ kind: "no-stop", noFinalStation: true });
  });
});

describe("runPlan through Germany", () => {
  // The bulletin's columns: date, code, country, petrol, diesel.
  const today = new Date().toISOString().slice(0, 10);
  const stub = (stations: unknown[], de: number | null, urls: string[] = []) =>
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      if (!url.includes("eu-fuel-prices")) return new Response(JSON.stringify(stations), { status: 200 });
      return de === null ? new Response("", { status: 500 }) : new Response(`${today},AT,Austria,1.6,1.8\n${today},DE,Germany,${de},2.0\n`, { status: 200 });
    });
  const before = station(10, "BeforeBorder", 14.05, 0.05, 1.65); // km 3.7
  const german = { abroad: [{ fromKm: 10, toKm: 74.4 }], germany: [{ fromKm: 10, toKm: 74.4 }] };
  const run = async (routing: RoutingProvider, over: Partial<TripRequest>) => {
    vi.resetModules(); // the bulletin is cached per process
    const fresh = await import("./run");
    return fresh.runPlan(
      { from: { placeId: "a" }, to: { placeId: "b" }, departure: new Date(), rangeKm: 90, arriveFull: false, car: { name: "Test", fuel: "petrol", tankL: 50, consumption: 7 }, ...over },
      routing, DEFAULT_SETTINGS, () => {},
    );
  };

  it("fills up before the border, even for a saving under €1, and compares with the German average", async () => {
    const urls: string[] = [];
    stub([before], 1.66, urls);
    const r = await run(new FakeLive(60, german), {});
    expect(r.kind).toBe("plans");
    if (r.kind !== "plans") return;
    expect(r.plans[0].stops.map((s) => s.name)).toEqual(["BeforeBorder"]);
    expect(r.baseline).toMatchObject({ german: true, estimated: true, price: 1.66 });
    expect(r.plans[0].saved).toBeLessThan(1);
    expect(r.germanyCheaper).toBe(false);
    // Prices are asked for up to the border and at the end of the stretch only (0, 3, 6, 9, 10 km).
    expect(urls.filter((u) => u.includes("e-control"))).toHaveLength(5);
  });

  it("still plans without the German average, but claims no saving", async () => {
    stub([before], null);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await run(new FakeLive(60, german), {});
    expect(r).toMatchObject({ kind: "plans", baseline: null, plans: [{ saved: null }] });
  });

  it("says so when Germany is cheaper on average", async () => {
    stub([before], 1.5);
    expect(await run(new FakeLive(60, german), {})).toMatchObject({ kind: "plans", germanyCheaper: true });
  });

  it("refuses a trip that would run dry abroad", async () => {
    // A tank so small that even filling up at the border does not last to the end.
    const r = await run((stub([before], 1.9), new FakeLive(60, german)), { rangeKm: 90, car: { name: "Test", fuel: "petrol", tankL: 7.5, consumption: 7 } });
    expect(r).toMatchObject({ kind: "dry-abroad", reserveKm: 50 });
  });

  it("allows a trip within Germany the tank already covers, whatever the arrival wish", async () => {
    const all = { abroad: [{ fromKm: 0, toKm: 74.4 }], germany: [{ fromKm: 0, toKm: 74.4 }] };
    stub([], 1.9);
    expect(await run(new FakeLive(60, all), { rangeKm: 200 })).toMatchObject({ kind: "no-stop" });
    expect(await run(new FakeLive(60, all), { rangeKm: 200, arriveFull: true })).toMatchObject({ kind: "no-stop", noFinalStation: true });
  });

});

describe("runPlan through other countries", () => {
  const stub = (stations: unknown[]) => vi.stubGlobal("fetch", async () => new Response(JSON.stringify(stations), { status: 200 }));
  const through = (...abroad: RouteCountries["abroad"]) => new FakeLive(60, { abroad, germany: [] });
  const s = [station(1, "S1", 14.65, 0.05, 1.6)]; // km 48.4

  it("plans a trip that starts abroad", async () => {
    stub(econtrol);
    const r = await plan(through({ fromKm: 0, toKm: 30 }));
    expect(r).toMatchObject({ kind: "plans", usualStopUnpriced: false, trip: { abroadKm: 30, germanyKm: 0 }, plans: [{ stops: [{ name: "CheapOff" }] }] });
  });

  it("claims no saving where stopping as usual has no known price", async () => {
    stub(s);
    const r = await plan(through({ fromKm: 50, toKm: 74.4 }), { rangeKm: 122 }); // the warning comes at km 52
    expect(r).toMatchObject({ kind: "plans", baseline: null, usualStopUnpriced: true, plans: [{ saved: null, stops: [{ name: "S1" }] }] });
  });

  it("gives up when the range doesn't last until Austria, or the route never gets there", async () => {
    stub(s);
    expect(await plan(through({ fromKm: 0, toKm: 40 }), { rangeKm: 30 })).toMatchObject({ kind: "austria-out-of-reach", atKm: 40, arriveRangeKm: null });
    expect(await plan(through({ fromKm: 0, toKm: 74.4 }), { rangeKm: 90 })).toMatchObject({ kind: "austria-out-of-reach", atKm: null, arriveRangeKm: 16 });
    expect(await plan(through({ fromKm: 0, toKm: 74.4 }), { rangeKm: 200 })).toMatchObject({ kind: "no-stop" });
  });

  it("lets Google Maps start from the phone when its location is the start", async () => {
    stub(econtrol);
    const r = await plan(through(), { from: { placeId: "", position: points[0] } });
    expect(r.kind === "plans" && new URL(r.plans[0].mapsUrl).searchParams.has("origin")).toBe(false);
    expect(r.kind).toBe("plans");
  });
});

describe("runPlan when no plan keeps to the limits", () => {
  const stub = (stations: unknown[]) => vi.stubGlobal("fetch", async () => new Response(JSON.stringify(stations), { status: 200 }));
  const closed = (s: ReturnType<typeof station>) => ({ ...s, openingHours: s.openingHours.map((h) => ({ ...h, to: "00:00" })) });

  it("uses the reserve to reach a station, and says so", async () => {
    stub([station(1, "InReserve", 14.6, 0.05, 1.7)]); // km 44.6; 60 km of range
    const r = await plan(new FakeLive(), { rangeKm: 60 });
    expect(r).toMatchObject({ kind: "plans", plans: [{ stops: [{ name: "InReserve", belowReserveKm: 15, longDetour: false }] }] });
  });

  it("measures the stations it had skipped before giving up a limit", async () => {
    // The two cheapest are too far off by road; the dearest is not.
    stub([station(1, "Cheap1", 14.3, 1, 1.5), station(2, "Cheap2", 14.31, 1, 1.51), station(3, "Dear", 14.32, 0.5, 1.8)]);
    const routing = new FakeLive();
    routing.detours = async (_r, list) => {
      routing.measured.push(...list.map((s) => s.id));
      return new Map(list.map((s) => [s.id, { min: s.id === "3" ? 3 : 15, km: 0 }]));
    };
    const r = await plan(routing);
    expect(routing.measured).toEqual(["1", "2", "3"]);
    expect(r).toMatchObject({ kind: "plans", plans: [{ stops: [{ name: "Dear", belowReserveKm: null, longDetour: false }] }] });
  });

  it("names the real reason when nothing works", async () => {
    stub([closed(station(1, "Shut", 14.3, 0.05, 1.7))]);
    expect(await plan(new FakeLive())).toMatchObject({ kind: "no-station", reason: "closed", arriveRangeKm: 26, nearest: null });
    stub([station(1, "TooFar", 14.9, 0.05, 1.7)]);
    expect(await plan(new FakeLive(), { rangeKm: 30 })).toMatchObject({ kind: "no-station", reason: "none", arriveRangeKm: null, nearest: null });
    stub([station(1, "Start", 14.05, 0.05, 1.7)]);
    expect(await plan(new FakeLive(), { car: { name: "Test", fuel: "petrol", tankL: 7, consumption: 7 } })).toMatchObject({ kind: "no-station", reason: "too-far" });
  });
});
