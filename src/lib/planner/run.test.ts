import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DetourQuery, Route, RoutingProvider } from "../google/types";
import { DEFAULT_SETTINGS } from "../settings";
import { runPlan, type PlanResult } from "./run";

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
  async computeRoute(): Promise<Route> {
    const distanceKm = 74.4;
    return {
      origin: { placeId: "a", label: "A", ...points[0] },
      destination: { placeId: "b", label: "B", ...points[points.length - 1] },
      points,
      distanceKm,
      durationSec: distanceKm * 36,
      secondsAtKm: (km) => km * 36,
      withinAustria: true,
    };
  }
  async detours(_r: Route, stations: DetourQuery[]) {
    this.measured.push(...stations.map((s) => s.id));
    return new Map(stations.map((s) => [s.id, 3]));
  }
}

beforeEach(() => vi.spyOn(console, "log").mockImplementation(() => {}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("runPlan with a live route", () => {
  it("counts stations beside the road on the driving side as on the route, and measures only what can win", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(econtrol), { status: 200 }));
    const routing = new FakeLive();
    const result: PlanResult = await runPlan(
      {
        fromPlaceId: "a",
        toPlaceId: "b",
        departure: new Date(),
        rangeKm: 100,
        arrival: "full",
        car: { name: "Test", fuel: "petrol", tankL: 50, consumption: 7 },
      },
      routing,
      DEFAULT_SETTINGS,
      () => {},
    );

    expect(routing.measured).toEqual(["3"]);
    // Warning at 30 km: the baseline is the first on-route station after it, not a fallback.
    expect(result.kind).toBe("plans");
    if (result.kind === "plans") {
      expect(result.baseline?.name).toBe("OnRoute");
      expect(result.plans[0].stops[0].name).toBe("CheapOff");
    }
  });
});
