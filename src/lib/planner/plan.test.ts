import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../settings";
import { baseline, buildPlans, bestPlan, noStopNeeded, runsDryInGermany } from "./plan";
import { noonBetween, viennaTime } from "./time";
import type { Candidate, PlanInput } from "./types";

vi.mock("server-only", () => ({}));

const alwaysOpen = () => ({ open: true, closesAt: null });

function station(id: string, routeKm: number, price: number | null, detourMin = 0, extra: Partial<Candidate> = {}): Candidate {
  return { id, name: id, address: "", lat: 0, lng: 0, routeKm, detourMin, detourKm: 0, price, motorway: false, opening: alwaysOpen, ...extra };
}

function input(over: Partial<PlanInput> = {}): PlanInput {
  return {
    routeKm: 300,
    secondsAtKm: (km) => (km / 100) * 3600, // 100 km/h
    departure: new Date("2026-12-21T08:00:00Z"),
    priceLookup: new Date("2026-12-21T08:00:00Z"),
    car: { tankL: 48, consumption: 7.2 },
    rangeNowKm: 100,
    arriveFull: false,
    candidates: [station("A", 30, 1.8), station("B", 45, 1.6, 0.5), station("C", 200, 1.55, 3), station("D", 250, 1.7)],
    settings: DEFAULT_SETTINGS,
    ...over,
  };
}

describe("best plan for a detour limit", () => {
  const stopsOf = (p: ReturnType<typeof bestPlan>) => {
    if ("kind" in p) throw new Error("expected a plan");
    return p.stops.map((s) => [s.station.id, s.litres]);
  };

  it("fills the tank once at the cheapest reachable station", () => {
    const p = bestPlan(input(), 1);
    expect(stopsOf(p)).toEqual([["B", 44]]);
    expect("stops" in p && p.cost).toBeCloseTo(70.4);
  });

  it("fills the tank at every stop, even before a much cheaper station", () => {
    const i = input({ candidates: [station("A", 5, 1.8), station("B", 60, 1.4), station("C", 200, 1.2)], rangeNowKm: 60 });
    // 48 L tank: from 55 km of range left at A, then what the drive to C used.
    expect(stopsOf(bestPlan(i, 5))).toEqual([["A", 44], ["C", 14]]);
  });

  it("does not add a stop that saves under €3", () => {
    expect(stopsOf(bestPlan(input({ candidates: [station("B", 45, 1.6), station("C", 200, 1.55)] }), 5))).toHaveLength(1);
  });

  it("never plans the tiny top-ups of a cheapest-next-station search", () => {
    // Vienna to western Germany: 34 L, then 6.5 L and 1.2 L where three stops were allowed.
    const candidates = [station("JET", 20, 1.566), station("Oed", 120, 1.565), station("Valentin", 139, 1.593), station("Border", 270, 1.62)];
    const p = bestPlan(input({ routeKm: 720, rangeNowKm: 210, candidates }), 5, 1.757);
    if ("kind" in p) throw new Error("expected a plan");
    expect(p.stops.length).toBeLessThan(3);
  });

  it("makes a small stop when the trip needs it", () => {
    // 43.2 L in a 48 L tank at the only station, and the trip needs a little more.
    const i = input({ routeKm: 600, rangeNowKm: 610, candidates: [station("Only", 10, 1.5)] });
    expect(buildPlans(i, null).plans[0].stops[0].litres).toBe(4.8);
  });

  it("does not skip a station for being cheap", () => {
    // A full tank at €0.01 costs under €1.
    const p = bestPlan(input({ candidates: [station("Usual", 30, 1.6), station("Cent", 45, 0.01)] }), 5);
    expect(stopsOf(p)).toEqual([["Cent", 44]]);
  });

  it("matches a brute-force search of every sequence", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 200; n++) {
      const candidates = Array.from({ length: 6 }, (_, k) => station(`S${k}`, Math.round(rnd() * 790) + 5, 1.4 + Math.round(rnd() * 400) / 1000));
      const i = input({ routeKm: 800, rangeNowKm: 100 + rnd() * 400, candidates });
      const c = 0.072;
      const reserve = 3.6;
      const usual = 1.7;
      const sorted = [...candidates].sort((a, b) => a.routeKm - b.routeKm);
      // Best score per number of stops, then the €3 rule on equal litres, step by step.
      type Found = { score: number; litres: number; cost: number };
      const byCount: Found[][] = [[], [], []];
      const walk = (k: number, at: number, chosen: number, left: number, sum: Found) => {
        const s = sorted[k];
        const price = s.price!;
        const room = Math.floor((48 - at) * 10 + 1e-6) / 10;
        if (at < reserve - 1e-6 || room < 0.1) return;
        const add = (l: number): Found => ({ score: sum.score + l * (usual - price), litres: sum.litres + l, cost: sum.cost + l * price });
        if (at + room - (800 - s.routeKm) * c >= reserve - 1e-6) byCount[chosen].push(add(room));
        if (!left) return;
        for (let j = k + 1; j < sorted.length; j++) {
          const leg = (sorted[j].routeKm - s.routeKm) * c;
          walk(j, at + room - leg, chosen + 1, left - 1, add(room));
        }
      };
      sorted.forEach((s, k) => walk(k, i.rangeNowKm * c - s.routeKm * c, 0, 2, { score: 0, litres: 0, cost: 0 }));
      let top: Found | null = null;
      let topCount = 0;
      byCount.forEach((list, count) => {
        const than = top;
        const net = (f: Found) =>
          than ? f.score - Math.max(0, f.litres - than.litres) * Math.max(0, usual - f.cost / f.litres) - 3 * (count - topCount) : f.score;
        const first = [...list].sort((x, y) => net(y) - net(x))[0];
        if (first && (!than || net(first) > than.score + 1e-6)) {
          top = first;
          topCount = count;
        }
      });
      const p = bestPlan(i, 5, usual);
      if ("kind" in p) expect(top).toBeNull();
      else expect(p.score).toBeCloseTo(top!.score, 5);
    }
  });

  it("stays fast with hundreds of stations", () => {
    const candidates = Array.from({ length: 400 }, (_, k) => station(`S${k}`, 1 + k * 1.7, 1.5 + ((k * 37) % 100) / 500, (k % 10) / 2));
    const t = performance.now();
    buildPlans(input({ routeKm: 700, rangeNowKm: 200, candidates }), null);
    buildPlans(input({ routeKm: 700, rangeNowKm: 60, arriveFull: true, candidates }), null);
    expect(performance.now() - t).toBeLessThan(3000);
  });

  it("keeps a short on-route stop under one minute", () => {
    const p = bestPlan(input(), 1);
    expect("stops" in p && p.minutesAdded).toBe(0.5);
  });

  it("reports no station when nothing priced is in range", () => {
    const p = bestPlan(input({ candidates: [station("far", 200, 1.5)] }), 5);
    expect(p).toEqual({ kind: "no-station", atKm: 0 });
  });

  it("never uses a station closed at arrival", () => {
    const closed = () => ({ open: false, closesAt: null });
    const p = bestPlan(input({ candidates: [station("A", 30, 1.8), station("B", 45, 1.6, 0, { opening: closed })] }), 5);
    if ("kind" in p) throw new Error("expected a plan");
    expect(p.stops[0].station.id).toBe("A");
  });

  it("warns when the station closes within 30 minutes of arrival", () => {
    const eta = new Date("2026-12-21T08:27:00Z"); // 45 km at 100 km/h
    const opening = () => ({ open: true, closesAt: new Date(eta.getTime() + 20 * 60_000) });
    const p = bestPlan(input({ candidates: [station("B", 45, 1.6, 0, { opening })] }), 5);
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
    const i = input({ candidates: [station("A", 30, 1.8), station("B", 45, 1.6, 0.5), station("C", 50, 1.59, 3)] });
    const b = baseline(i, [{ id: "A", name: "A", routeKm: 30, price: 1.8, estimated: false }]);
    const { plans } = buildPlans(i, b);
    expect(plans.map((p) => p.stops.map((s) => s.station.id))).toEqual([["B"]]);
    expect(plans[0].saved).toBeCloseTo(8.8); // 44 L at €0.20 less
  });

  it("does not count fuel left over at the end as what an extra stop saves", () => {
    // B then C saves €13.18 on 55 L, B alone €8.80 on 44 L: only €1.70 more on the same litres.
    const i = input();
    const b = baseline(i, [{ id: "A", name: "A", routeKm: 30, price: 1.8, estimated: false }]);
    expect(buildPlans(i, b).plans.every((p) => p.stops.length === 1)).toBe(true);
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

describe("top-up stops", () => {
  const show = (r: ReturnType<typeof buildPlans>) => r.plans.map((p) => p.stops.map((s) => [s.station.id, s.litres, s.topUp]));
  const base = (i: PlanInput, price: number) => baseline(i, [{ id: "Usual", name: "Usual", routeKm: 5, price, estimated: false }]);
  const dearThenCheap = [station("Dear", 5, 1.8), station("Cheap", 60, 1.4)];

  it("adds a plan that buys just enough to reach a much cheaper station, after the default", () => {
    const i = input({ rangeNowKm: 60, candidates: dearThenCheap });
    // 55 km to Cheap plus the 50 km reserve, less the 55 km left at Dear: 50 km, 3.6 L, rounded up to 5 L.
    expect(show(buildPlans(i, base(i, 1.8)))).toEqual([[["Dear", 44, false]], [["Dear", 5, true], ["Cheap", 43, false]]]);
  });

  it("rounds a tiny top-up up to 5 L instead of dropping it", () => {
    const i = input({ rangeNowKm: 109, candidates: dearThenCheap });
    const p = buildPlans(i, base(i, 1.8)).plans.at(-1)!;
    expect(p.stops.map((s) => s.litres)).toEqual([5, 39.4]);
  });

  it("buys more than 5 L when reaching the cheaper station takes more", () => {
    const i = input({ rangeNowKm: 60, candidates: [dearThenCheap[0], station("Cheap", 160, 1.4)] });
    // 160 km plus the 50 km reserve, less the 60 km at the start: 150 km, 10.8 L.
    expect(show(buildPlans(i, base(i, 1.8))).at(-1)![0]).toEqual(["Dear", 10.8, true]);
  });

  it("is not beaten by having no baseline to compare with", () => {
    const r = buildPlans(input({ rangeNowKm: 60, candidates: [dearThenCheap[0], station("Cheap", 60, 1.4, 4)] }), null);
    expect(show(r).at(-1)).toEqual([["Dear", 5, true], ["Cheap", 43, false]]);
    expect(r.plans[0].stops.some((s) => s.topUp)).toBe(false);
  });

  it("adds none when the cheaper station is in reach anyway, dearer, or saves too little", () => {
    const topUps = (over: Partial<PlanInput>) => {
      const i = input(over);
      return buildPlans(i, base(i, 1.8)).plans.filter((p) => p.stops.some((s) => s.topUp));
    };
    expect(topUps({ rangeNowKm: 200, candidates: dearThenCheap })).toEqual([]);
    expect(topUps({ rangeNowKm: 60, candidates: [station("A", 5, 1.7), station("B", 60, 1.75)] })).toEqual([]);
    expect(topUps({ rangeNowKm: 60, candidates: [station("A", 5, 1.7), station("B", 60, 1.65)] })).toEqual([]);
  });

  it("works with a full tank on arrival, up to three stops", () => {
    const i = input({ rangeNowKm: 60, arriveFull: true, candidates: [...dearThenCheap, station("End", 295, 1.7)] });
    expect(show(buildPlans(i, base(i, 1.8))).at(-1)).toEqual([["Dear", 5, true], ["Cheap", 43, false], ["End", 16.9, false]]);
  });

  it("finds the best top-up in an exhaustive search, so nothing hidden blocks one", () => {
    let seed = 5;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const usual = 1.6;
    let seen = 0;
    for (let n = 0; n < 300; n++) {
      const list = Array.from({ length: 8 }, (_, k) => station(`S${k}`, 3 + rnd() * 290, 1.3 + rnd() * 0.6)).sort((a, b) => a.routeKm - b.routeKm);
      const start = 55 + rnd() * 150;
      const i = input({ rangeNowKm: start, candidates: list, settings: { ...DEFAULT_SETTINGS, maxStops: 2 } });
      let top = -Infinity;
      for (const a of list)
        for (const b of list) {
          const needed = Math.ceil((b.routeKm + 50 - start) * 0.72 - 1e-6) / 10;
          if (b.routeKm <= a.routeKm || b.price! >= a.price! || a.routeKm > start - 50 || needed < 0.1) continue;
          const atA = (start - a.routeKm) * 0.072;
          const buy = Math.max(5, needed);
          if (buy >= Math.floor((48 - atA) * 10 + 1e-6) / 10) continue;
          const atB = (start - b.routeKm) * 0.072 + buy;
          top = Math.max(top, buy * (usual - a.price!) + (Math.floor((48 - atB) * 10 + 1e-6) / 10) * (usual - b.price!));
        }
      const p = bestPlan(i, 5, usual, Infinity, true);
      if ("kind" in p) expect(top).toBe(-Infinity);
      else if (p.stops.length) {
        expect(p.score).toBeCloseTo(top, 5);
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(100);
  });

  it("keeps the reserve, fills up after every top-up, and never comes without a default", () => {
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let seen = 0;
    for (let n = 0; n < 300; n++) {
      const candidates = Array.from({ length: 8 }, (_, k) => station(`S${k}`, 3 + rnd() * 590, 1.3 + rnd() * 0.6, rnd() * 5));
      const i = input({ routeKm: 600, rangeNowKm: 55 + rnd() * 250, arriveFull: n % 2 === 0, candidates });
      const { plans } = buildPlans(i, n % 3 ? base(i, 1.7) : null);
      const withTopUp = plans.filter((p) => p.stops.some((s) => s.topUp));
      expect(withTopUp.length).toBeLessThanOrEqual(1);
      if (!withTopUp.length) continue;
      seen++;
      expect(plans.length).toBeGreaterThan(1);
      let fuel = i.rangeNowKm * 0.072;
      let km = 0;
      withTopUp[0].stops.forEach((s, k, all) => {
        fuel -= (s.station.routeKm - km) * 0.072;
        km = s.station.routeKm;
        expect(fuel).toBeGreaterThanOrEqual(3.6 - 1e-6);
        fuel += s.litres;
        if (!s.topUp) return expect(fuel).toBeGreaterThan(47.89);
        expect(s.litres).toBeGreaterThanOrEqual(5);
        expect(all[k + 1].topUp).toBe(false);
        expect(all[k + 1].price).toBeLessThan(s.price);
        if (s.litres > 5) expect(fuel - (all[k + 1].station.routeKm - km) * 0.072).toBeLessThan(3.7 + 1e-6);
      });
      expect(fuel - (600 - km) * 0.072).toBeGreaterThanOrEqual(3.6 - 1e-6);
    }
    expect(seen).toBeGreaterThan(20);
  });
});

describe("arriving with a full tank", () => {
  const ids = (r: ReturnType<typeof buildPlans>) => r.plans.map((p) => p.stops.map((s) => s.station.id));

  it("ends at the cheapest station within 10 km of the destination", () => {
    const candidates = [station("Far", 285, 1.55), station("Edge", 290, 1.6), station("Near", 298, 1.65)];
    const i = input({ rangeNowKm: 400, arriveFull: true, candidates });
    expect(ids(buildPlans(i, null))).toEqual([["Edge"]]);
    expect(buildPlans({ ...i, arriveFull: false }, null).plans).toEqual([]); // the tank lasts
  });

  it("adds the final stop to the ones the trip needs", () => {
    const candidates = [station("Mid", 45, 1.5), station("End", 295, 1.7)];
    expect(ids(buildPlans(input({ arriveFull: true, candidates }), null))).toEqual([["Mid", "End"]]);
  });

  it("fills up at a much cheaper station first when that beats one big fill at the end", () => {
    const candidates = [station("Far", 285, 1.3), station("Edge", 290, 1.6)];
    expect(ids(buildPlans(input({ rangeNowKm: 400, arriveFull: true, candidates }), null))).toEqual([["Far", "Edge"]]);
  });

  it("picks the cheapest final station, not a dearer one that leaves the tank emptier", () => {
    const candidates = [station("Mid", 45, 1.3), station("Dear", 291, 1.8), station("Cheap", 299, 1.7)];
    expect(ids(buildPlans(input({ arriveFull: true, candidates }), null))).toEqual([["Mid", "Cheap"]]);
  });

  it("adds nothing when the only stop needed is already close to the destination", () => {
    const candidates = [station("Mid", 45, 1.69), station("End", 295, 1.7)];
    expect(ids(buildPlans(input({ rangeNowKm: 348, arriveFull: true, candidates }), null))).toEqual([["End"]]);
  });

  it("needs no stop when the tank is still full on arrival", () => {
    expect(noStopNeeded(input({ routeKm: 8, rangeNowKm: 666, arriveFull: true }))).toBe(true);
    expect(noStopNeeded(input({ routeKm: 30, rangeNowKm: 666, arriveFull: true }))).toBe(false);
  });

  it("goes further out when nothing close is open", () => {
    const closed = () => ({ open: false, closesAt: null });
    const candidates = [station("Early", 100, 1.55), station("Out", 285, 1.6), station("Shut", 296, 1.5, 0, { opening: closed })];
    expect(ids(buildPlans(input({ rangeNowKm: 400, arriveFull: true, candidates }), null))).toEqual([["Out"]]);
  });

  it("keeps the final stop even when it saves nothing", () => {
    const i = input({ rangeNowKm: 400, arriveFull: true, candidates: [station("End", 295, 1.7)] });
    const b = baseline(i, [{ id: "End", name: "End", routeKm: 295, price: 1.7, estimated: false }]);
    const r = buildPlans(i, b);
    expect(ids(r)).toEqual([["End"]]);
    expect(r.plans[0].saved).toBeCloseTo(0);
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
    const p = bestPlan(input({ routeKm: 900, rangeNowKm: 150, candidates: austria }), 1);
    expect("stops" in p && p.stops[p.stops.length - 1].station.id).toBe("S290");
  });

  it("fills up in Austria when the destination is too far from the last station for a full tank", () => {
    const i = input({ routeKm: 800, rangeNowKm: 150, arriveFull: true, candidates: austria });
    expect(bestPlan(i, 1)).toMatchObject({ kind: "no-station" });
    expect(buildPlans(i, null).plans).toHaveLength(1);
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

describe("when no plan keeps to every limit", () => {
  // The logged trip that got no stop: 300 km of range, 253.4 km to drive, JET 1.9 km past the reserve.
  const logged = [
    station("Schindele", 225.1, null, 0.5),
    station("TK", 226, 1.769, 16.5),
    station("DISK", 235.9, 1.713, 11.2),
    station("BayWa", 236.7, 1.698, 11),
    station("Diskont", 248.4, 1.683, 9),
    station("JET", 251.9, 1.688, 2.2),
  ];
  const relaxed = (over: Partial<PlanInput>) => buildPlans(input(over), null, true);

  it("uses some of the reserve to reach a station", () => {
    const trip = { routeKm: 253.4, rangeNowKm: 300, candidates: logged };
    expect(buildPlans(input(trip), null)).toMatchObject({ plans: [], failure: { kind: "no-station" } });
    expect(relaxed(trip).plans).toMatchObject([{ stops: [{ station: { id: "JET" }, arriveKm: 48.1 }] }]);
  });

  it("finds a stop when the car starts below the reserve", () => {
    expect(relaxed({ rangeNowKm: 30, candidates: [station("Near", 2, 1.7)] }).plans).toMatchObject([{ stops: [{ station: { id: "Near" }, arriveKm: 28 }] }]);
  });

  it("keeps as much of the reserve as it can, and never plans past an empty tank", () => {
    const candidates = [station("Early", 60, 1.8), station("Late", 95, 1.4)];
    // The second plan tops up at Early to reach Late.
    expect(relaxed({ candidates }).plans.map((p) => p.stops[0].station.id)).toEqual(["Early", "Early"]);
    expect(relaxed({ candidates: [station("Out", 101, 1.4)] })).toMatchObject({ plans: [], failure: { kind: "no-station" } });
  });

  it("takes a long detour before the last of the reserve, but not on it", () => {
    const far = station("Far", 40, 1.7, 12);
    expect(relaxed({ candidates: [far, station("Late", 95, 1.4)] }).plans[0].stops[0].station.id).toBe("Far");
    expect(relaxed({ candidates: [station("Far", 95, 1.7, 12)] }).plans).toEqual([]);
  });

  it("counts the distance of the detour, not just the route", () => {
    // 100 km of range. The station branches off at km 95: 4 km extra fits, 6 km does not.
    const at = (detourKm: number) => [station("Off", 95, 1.7, 4, { detourKm })];
    expect(relaxed({ candidates: at(4) }).plans).toMatchObject([{ stops: [{ arriveKm: 1 }] }]);
    expect(relaxed({ candidates: at(6) }).plans).toEqual([]);
    // Without giving anything up: the reserve has to survive the detour too, before and after the stop.
    expect(bestPlan(input({ candidates: [station("Off", 48, 1.7, 4, { detourKm: 3 })] }), 5)).toMatchObject({ kind: "no-station" });
    const onward = (detourKm: number) => input({ routeKm: 640, candidates: [station("Off", 30, 1.7, 4, { detourKm })] });
    expect(bestPlan(onward(5), 5)).toHaveProperty("stops");
    expect(bestPlan(onward(8), 5)).toMatchObject({ kind: "no-station" });
  });

  it("tops up enough for the detours on the way to the cheaper station", () => {
    const candidates = [station("Dear", 5, 1.9, 1, { detourKm: 2 }), station("Cheap", 160, 1.3, 1, { detourKm: 4 })];
    const topUp = buildPlans(input({ rangeNowKm: 60, candidates }), null).plans.find((p) => p.stops[0].topUp)!;
    expect(topUp.stops[1].arriveKm).toBeGreaterThanOrEqual(50);
    expect(topUp.stops[1].arriveKm).toBeLessThan(52);
  });

  it("changes nothing when a plan keeps to the limits", () => {
    expect(relaxed({})).toEqual(buildPlans(input(), null));
  });

  it("still arrives at the destination with the reserve", () => {
    // 48 L last 667 km: a stop at km 10 leaves 27 km at the end.
    expect(relaxed({ routeKm: 650, candidates: [station("A", 10, 1.7)] }).plans).toEqual([]);
  });
});
