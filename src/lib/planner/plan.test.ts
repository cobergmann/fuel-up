import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../settings";
import { baseline, buildPlans, greedyPlan, noStopNeeded, runsDryInGermany } from "./plan";
import { noonBetween, viennaTime } from "./time";
import type { Candidate, PlanInput } from "./types";

const alwaysOpen = () => ({ open: true, closesAt: null });

function station(id: string, routeKm: number, price: number | null, detourMin = 0, extra: Partial<Candidate> = {}): Candidate {
  return { id, name: id, address: "", lat: 0, lng: 0, routeKm, detourMin, price, motorway: false, opening: alwaysOpen, ...extra };
}

function input(over: Partial<PlanInput> = {}): PlanInput {
  return {
    routeKm: 300,
    secondsAtKm: (km) => (km / 100) * 3600, // 100 km/h
    departure: new Date("2026-12-21T08:00:00Z"),
    priceLookup: new Date("2026-12-21T08:00:00Z"),
    car: { tankL: 48, consumption: 7.2 },
    rangeNowKm: 100,
    arrival: "none",
    candidates: [station("A", 30, 1.8), station("B", 45, 1.6, 0.5), station("C", 200, 1.55, 3), station("D", 250, 1.7)],
    settings: DEFAULT_SETTINGS,
    ...over,
  };
}

describe("greedyPlan", () => {
  it("on-route plan fills once at the cheapest reachable station", () => {
    const p = greedyPlan(input(), 1);
    if ("kind" in p) throw new Error("expected a plan");
    expect(p.stops.map((s) => [s.station.id, s.litres])).toEqual([["B", 18]]);
    expect(p.cost).toBeCloseTo(28.8);
  });

  it("buys just enough to reach a cheaper station ahead when that saves at least €1", () => {
    const i = input();
    i.candidates = i.candidates.map((s) => (s.id === "C" ? { ...s, price: 1.3 } : s));
    const p = greedyPlan(i, 5);
    if ("kind" in p) throw new Error("expected a plan");
    expect(p.stops.map((s) => [s.station.id, s.litres])).toEqual([
      ["B", 10.8],
      ["C", 7.2],
    ]);
  });

  it("buys everything at once when waiting for a cheaper station saves under €1", () => {
    const p = greedyPlan(input(), 5);
    if ("kind" in p) throw new Error("expected a plan");
    expect(p.stops.map((s) => [s.station.id, s.litres])).toEqual([["B", 18]]);
  });

  it("drives past a small top-up right after filling up", () => {
    const p = greedyPlan(
      input({ routeKm: 900, rangeNowKm: 60, candidates: [station("A", 10, 1.5), station("B", 40, 1.6), station("C", 600, 1.7)] }),
      5,
    );
    if ("kind" in p) throw new Error("expected a plan");
    expect(p.stops.map((s) => s.station.id)).toEqual(["A", "C"]);
  });

  it("still buys a small amount when it is the only way to reach the next station", () => {
    const p = greedyPlan(input({ rangeNowKm: 60, candidates: [station("A", 5, 1.6), station("B", 60, 1.5)] }), 5);
    if ("kind" in p) throw new Error("expected a plan");
    expect(p.stops[0].station.id).toBe("A");
    expect(p.stops[0].litres).toBeLessThan(5);
  });

  it("keeps a short on-route stop under one minute", () => {
    const p = greedyPlan(input(), 1);
    expect("stops" in p && p.minutesAdded).toBe(0.5);
  });

  it("reports no station when nothing priced is in range", () => {
    const p = greedyPlan(input({ candidates: [station("far", 200, 1.5)] }), 5);
    expect(p).toEqual({ kind: "no-station", atKm: 0 });
  });

  it("never uses a station closed at arrival", () => {
    const closed = () => ({ open: false, closesAt: null });
    const p = greedyPlan(input({ candidates: [station("A", 30, 1.8), station("B", 45, 1.6, 0, { opening: closed })] }), 5);
    if ("kind" in p) throw new Error("expected a plan");
    expect(p.stops[0].station.id).toBe("A");
  });

  it("warns when the station closes within 30 minutes of arrival", () => {
    const eta = new Date("2026-12-21T08:27:00Z"); // 45 km at 100 km/h
    const opening = () => ({ open: true, closesAt: new Date(eta.getTime() + 20 * 60_000) });
    const p = greedyPlan(input({ candidates: [station("B", 45, 1.6, 0, { opening })] }), 5);
    if ("kind" in p) throw new Error("expected a plan");
    expect(p.stops[0].mightBeClosed).toBe(true);
  });
});

describe("baseline and plan selection", () => {
  it("baseline stops at the first station after the warning and fills up", () => {
    const i = input();
    const b = baseline(i, [
      { id: "A", name: "A", routeKm: 30, price: 1.8, estimated: false },
      { id: "D", name: "D", routeKm: 250, price: 1.7, estimated: false },
    ]);
    expect(b?.stops.map((s) => [s.station.id, s.litres])).toEqual([["A", 43]]);
    expect(b?.price).toBe(1.8);
  });

  it("drops a plan that saves under €1 more than a faster plan", () => {
    const i = input();
    const b = baseline(i, [{ id: "A", name: "A", routeKm: 30, price: 1.8, estimated: false }]);
    const { plans } = buildPlans(i, b);
    expect(plans).toHaveLength(1);
    expect(plans[0].saved).toBeCloseTo(3.6);
  });

  it("drops plans that save under €1 against the baseline", () => {
    const i = input({ candidates: [station("A", 30, 1.62), station("B", 45, 1.6, 0.5), station("D", 250, 1.7)] });
    const b = baseline(i, [{ id: "A", name: "A", routeKm: 30, price: 1.62, estimated: false }]);
    const r = buildPlans(i, b);
    expect(r.plans).toHaveLength(0);
    expect(r.noSaving).toBe(true);
    expect(r.failure).toBeUndefined();
  });

  it("no stop needed when range covers trip and reserve", () => {
    expect(noStopNeeded(input({ rangeNowKm: 360 }))).toBe(true);
    expect(noStopNeeded(input({ rangeNowKm: 340 }))).toBe(false);
  });
});

describe("12:00 price rule", () => {
  it("flags arrivals after the next Vienna noon", () => {
    const lookup = viennaTime(2026, 11, 21, 11, 0);
    expect(noonBetween(lookup, viennaTime(2026, 11, 21, 12, 20))).toBe(true);
    expect(noonBetween(lookup, viennaTime(2026, 11, 21, 11, 50))).toBe(false);
    expect(noonBetween(viennaTime(2026, 11, 21, 12, 5), viennaTime(2026, 11, 21, 18, 0))).toBe(false);
  });
});

describe("long stretches in Germany", () => {
  // Tank 48 L at 7.2 L/100 km: 667 km, 617 km above the reserve. The last Austrian station is at km 290.
  const austria = [station("S50", 50, 1.5), station("S120", 120, 1.52), station("S200", 200, 1.54), station("S260", 260, 1.56), station("S290", 290, 1.7)];

  it("keeps the last stop for a station the destination can be reached from", () => {
    const p = greedyPlan(input({ routeKm: 900, rangeNowKm: 150, candidates: austria }), 1);
    expect("stops" in p && p.stops[p.stops.length - 1].station.id).toBe("S290");
  });

  it("settles for less than half a tank when the last station is too far behind", () => {
    const p = greedyPlan(input({ routeKm: 800, rangeNowKm: 150, arrival: "half", candidates: austria }), 1);
    expect("stops" in p && p.stops.length).toBeGreaterThan(0);
  });

  it("does not fail or add a tiny stop when the last station would only top up", () => {
    const candidates = [station("Cheap", 5, 1.5), station("Border", 10, 1.7)];
    const p = greedyPlan(input({ routeKm: 150, rangeNowKm: 120, arrival: "full", candidates }), 1);
    expect("stops" in p && p.stops.map((s) => s.station.id)).toEqual(["Cheap"]);
  });

  it("finds where the car runs dry, and only blames Germany for its own stretch", () => {
    const germany = [{ fromKm: 295, toKm: 1000 }];
    expect(runsDryInGermany(input({ routeKm: 1000, rangeNowKm: 150, candidates: austria }), germany)).toBeCloseTo(906.7, 0);
    expect(runsDryInGermany(input({ routeKm: 900, rangeNowKm: 150, candidates: austria }), germany)).toBeNull();
    expect(runsDryInGermany(input({ routeKm: 1000, rangeNowKm: 60, candidates: austria }), germany)).toBeNull(); // stuck before km 50, in Austria
  });

  it("must reach the first Austrian station when starting in Germany", () => {
    const germany = [{ fromKm: 0, toKm: 140 }];
    const candidates = [station("Border", 145, 1.6)];
    expect(runsDryInGermany(input({ rangeNowKm: 180, candidates }), germany)).toBeCloseTo(130);
    expect(runsDryInGermany(input({ rangeNowKm: 200, candidates }), germany)).toBeNull();
  });
});
