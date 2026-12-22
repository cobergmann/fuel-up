import type { Span } from "../countries";
import { addMinutes, noonBetween } from "./time";
import type { Baseline, BaselineStation, Candidate, Plan, PlanFailure, PlanInput, Stop } from "./types";

const EPS = 1e-6;

export function litresPerKm(input: Pick<PlanInput, "car">): number {
  return input.car.consumption / 100;
}

export function litresNow(input: Pick<PlanInput, "car" | "rangeNowKm">): number {
  return (input.rangeNowKm * input.car.consumption) / 100;
}

/**
 * Litres wanted in the tank on arrival.
 * none: the safety reserve. half: half a tank (at least the reserve),
 * or as much as the last station allows if that is far behind (a destination in Germany).
 * full: as full as filling up at the last station before the destination allows,
 * since no tank can arrive 100% full.
 */
export function arrivalTargetL(input: PlanInput, lastStationKm?: number): number {
  const c = litresPerKm(input);
  const reserve = input.settings.safetyReserveKm * c;
  const km = lastStationKm ?? input.routeKm;
  const fullAtLastStation = input.car.tankL - (input.routeKm - km) * c;
  switch (input.arrival) {
    case "none":
      return reserve;
    case "half":
      return Math.max(Math.min(input.car.tankL / 2, fullAtLastStation), reserve);
    case "full":
      return Math.max(fullAtLastStation, reserve);
  }
}

/** True when the trip plus the safety reserve (and arrival level) fit in the tank now. */
export function noStopNeeded(input: PlanInput): boolean {
  if (input.arrival !== "none") return false;
  return litresNow(input) - input.routeKm * litresPerKm(input) >= arrivalTargetL(input) - EPS;
}

function etaFor(input: PlanInput, km: number, detourShiftMin: number): Date {
  return addMinutes(new Date(input.departure.getTime() + input.secondsAtKm(km) * 1000), detourShiftMin);
}

/** How much a stop buys, and whether it may stay under the minimum. */
export type Fill = {
  /** Euros per stop, or null to fill the tank. */
  amountEur: number | null;
  /** Allow a stop under the minimum when the tank has no room for more. */
  allowSmall: boolean;
};

const FILL_UP: Fill = { amountEur: null, allowSmall: false };

/** Litres are planned in the 0.1 L steps we show. */
const upTo01 = (l: number) => Math.ceil(l * 10 - EPS) / 10;
const downTo01 = (l: number) => Math.floor(l * 10 + EPS) / 10;

/**
 * What a litre costs without a plan: the baseline price, or the average along the route when
 * there is no Austrian baseline. Plans that buy different amounts are compared at this price.
 */
function usualPrice(input: PlanInput, base: Baseline | null): number {
  if (base && !base.stops.some((s) => s.station.german)) return base.price;
  const prices = input.candidates.flatMap((s) => (s.price === null ? [] : [s.price]));
  return prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : 0;
}

/**
 * A plan's score when it buys no more than `litres`. More stops usually mean more fuel left at
 * the end; that must not count as what the extra stop saves.
 */
function scoreOn(litres: number, p: { score: number; litres: number; cost: number }, usual: number): number {
  const perLitre = usual - p.cost / p.litres;
  return p.score - Math.max(0, p.litres - litres) * Math.max(0, perLitre);
}

/**
 * Step 6 of "How a plan is calculated": the best complete plan for one detour limit.
 * Searches every sequence of up to maxStops stations for the highest score: the saving against
 * the usual price, less the value of any fuel missing from the arrival wish. Each extra stop
 * has to earn extraStopEur more than the best plan with fewer stops, on the same litres.
 *
 * The last stop fills the tank (or buys the fixed amount). An earlier one does the same, or
 * buys just enough to reach a cheaper station, but never less than minStopL. A fixed amount below that is the driver's own choice.
 */
export function bestPlan(input: PlanInput, detourLimitMin: number, usual = usualPrice(input, null), fill = FILL_UP): Plan | PlanFailure {
  const { car, routeKm: D, settings } = input;
  const c = litresPerKm(input);
  const reserveL = settings.safetyReserveKm * c;
  const start = litresNow(input);

  const pool = input.candidates
    .filter((s) => s.price !== null && s.detourMin <= detourLimitMin + EPS && s.routeKm < D)
    .sort((a, b) => a.routeKm - b.routeKm);
  const targetL = arrivalTargetL(input, pool.length ? pool[pool.length - 1].routeKm : undefined);

  // Opening hours are slow to evaluate, and the same arrival times keep coming back.
  const openAt = new Map<string, boolean>();
  const isOpen = (i: number, shift: number) => {
    const key = `${i}:${shift.toFixed(2)}`;
    let open = openAt.get(key);
    if (open === undefined) openAt.set(key, (open = pool[i].opening(etaFor(input, pool[i].routeKm, shift)).open));
    return open;
  };
  const cheapestFrom = new Array<number>(pool.length + 1).fill(Infinity);
  for (let i = pool.length - 1; i >= 0; i--) cheapestFrom[i] = Math.min(pool[i].price!, cheapestFrom[i + 1]);

  type Picked = { i: number; litres: number }[];
  type Best = { picked: Picked; score: number; litres: number; cost: number; net: number; minutes: number };
  /** The best plan with fewer stops than the ones being searched. */
  let fewer: Best | null = null;
  let best: Best | null = null;
  const minLitres = (price: number) =>
    fill.amountEur === null ? settings.minStopL : Math.min(settings.minStopL, upTo01(fill.amountEur / price));
  const score = (i: number, litres: number) =>
    litres * (usual - pool[i].price!) - usual * Math.max(0, minLitres(pool[i].price!) - litres);

  /** At station `i` with `at` litres left and `more` stops allowed after it. `sum` is the score of the stops so far. */
  const visit = (i: number, at: number, shift: number, more: number, sum: number, picked: Picked) => {
    const { price: p, routeKm: km, detourMin } = pool[i];
    const price = p!;
    const stopCost = fewer ? settings.extraStopEur * (picked.length + more + 1 - fewer.picked.length) : 0;
    // The most this could still reach: every litre there is room for, at the cheapest price ahead.
    const roomToEnd = car.tankL - at + (D - km) * c;
    if (best && sum - stopCost + roomToEnd * Math.max(0, usual - cheapestFrom[i]) < best.net - EPS) return;
    // Out of reach of the destination, even filling up at every stop left.
    if (km + ((more + 1) * (car.tankL - reserveL)) / c < D - EPS) return;

    const room = downTo01(car.tankL - at);
    const minL = minLitres(price);
    if (room < 0.1 || (room < minL && !fill.allowSmall) || !isOpen(i, shift)) return;
    const buy = fill.amountEur === null ? room : Math.min(room, upTo01(fill.amountEur / price));

    if (!more) {
      const arrive = at + buy - (D - km) * c;
      if (arrive < reserveL - EPS) return;
      const all = [...picked, { i, litres: buy }];
      const total = {
        score: sum + score(i, buy) - usual * Math.max(0, targetL - arrive),
        litres: all.reduce((a, s) => a + s.litres, 0),
        cost: all.reduce((a, s) => a + s.litres * pool[s.i].price!, 0),
      };
      const net = (fewer ? scoreOn(fewer.litres, total, usual) : total.score) - stopCost;
      const minutes = shift + detourMin;
      if (!best || net > best.net + EPS || (net > best.net - EPS && minutes < best.minutes - EPS)) best = { ...total, picked: all, net, minutes };
      return;
    }
    for (let j = i + 1; j < pool.length; j++) {
      const leg = (pool[j].routeKm - km) * c;
      const toReach = upTo01(leg + reserveL - at);
      if (toReach > room + EPS) break;
      const go = (litres: number) =>
        visit(j, at + litres - leg, shift + detourMin, more - 1, sum + score(i, litres), [...picked, { i, litres }]);
      if (toReach <= buy + EPS) go(buy);
      const bridge = Math.max(minL, toReach);
      if (fill.amountEur === null && bridge < room - EPS && pool[j].price! < price - EPS) go(bridge);
    }
  };

  const plan = (stops: Stop[], total: number): Plan => ({
    detourLimitMin,
    stops,
    minutesAdded: round(stops.reduce((a, s) => a + s.station.detourMin, 0), 1),
    litres: round(stops.reduce((a, s) => a + s.litres, 0), 1),
    cost: round(stops.reduce((a, s) => a + s.cost, 0), 2),
    saved: null,
    score: total,
  });
  if (start - D * c >= targetL - EPS) return plan([], 0);

  // Few stops first: a longer plan has to beat the best shorter one.
  for (let more = 0; more < settings.maxStops; more++) {
    fewer = best as Best | null;
    if (fewer) best = { ...fewer, net: fewer.score };
    for (let i = 0; i < pool.length; i++) {
      const at = start - pool[i].routeKm * c;
      if (at < reserveL - EPS) break;
      visit(i, at, 0, more, 0, []);
    }
  }
  const found = best as Best | null;
  if (!found) return { kind: "no-station", atKm: stuckAtKm(input, pool) };

  let shift = 0;
  const stops = found.picked.map(({ i, litres }): Stop => {
    const station = pool[i];
    const eta = etaFor(input, station.routeKm, shift);
    const closesAt = station.opening(eta).closesAt;
    const cost = round(litres * station.price!, 2);
    shift += station.detourMin;
    return {
      station,
      price: station.price!,
      litres,
      cost,
      eta,
      mayRise: noonBetween(input.priceLookup, eta),
      mightBeClosed: closesAt !== null && closesAt.getTime() - eta.getTime() <= settings.closingWarningMin * 60_000,
      small: litres < minLitres(station.price!) - EPS,
    };
  });
  return plan(stops, found.score);
}

/** The last open station the car gets to when it fills up at every one, or 0. */
function stuckAtKm(input: PlanInput, pool: Candidate[]): number {
  const reserveKm = input.settings.safetyReserveKm;
  let reach = input.rangeNowKm - reserveKm;
  let at = 0;
  for (const s of pool) {
    if (s.routeKm > reach + EPS) break;
    if (!s.opening(etaFor(input, s.routeKm, 0)).open) continue;
    at = s.routeKm;
    reach = Math.max(reach, s.routeKm + input.car.tankL / litresPerKm(input) - reserveKm);
  }
  return at;
}

/**
 * Baseline (PRD, "Baseline"): drive until the low-fuel warning, then stop at the next
 * station on the route and fill the tank. Repeats if the warning comes again.
 * `stations` are the stations on the route (detour under 1 minute), priced or estimated.
 */
export function baseline(input: PlanInput, stations: BaselineStation[]): Baseline | null {
  const { car, routeKm: D, settings } = input;
  const c = litresPerKm(input);
  const sorted = [...stations].filter((s) => s.routeKm < D).sort((a, b) => a.routeKm - b.routeKm);
  const targetL = arrivalTargetL(input, sorted.length ? sorted[sorted.length - 1].routeKm : undefined);

  let pos = 0;
  let fuel = litresNow(input);
  const stops: Baseline["stops"] = [];

  for (let guard = 0; guard < 50; guard++) {
    const rangeKm = fuel / c;
    const warnKm = pos + rangeKm - settings.lowFuelWarningKm;
    let pick: BaselineStation | undefined;

    if (warnKm >= D) {
      if (fuel - (D - pos) * c >= targetL - EPS) break;
      pick = [...sorted].reverse().find((s) => s.routeKm > pos + EPS);
    } else {
      const from = Math.max(warnKm, pos);
      pick = sorted.find((s) => s.routeKm >= from - EPS && s.routeKm > pos + EPS && s.routeKm <= pos + rangeKm);
      if (!pick) pick = [...sorted].reverse().find((s) => s.routeKm < from && s.routeKm > pos + EPS);
    }
    if (!pick) return stops.length ? summarise(stops) : null;

    const fuelAt = fuel - (pick.routeKm - pos) * c;
    stops.push({ station: pick, litres: round(car.tankL - fuelAt, 1) });
    pos = pick.routeKm;
    fuel = car.tankL;
  }
  return stops.length ? summarise(stops) : null;
}

function summarise(stops: Baseline["stops"]): Baseline {
  const price = stops.reduce((a, s) => a + s.station.price, 0) / stops.length;
  return { stops, price: round(price, 3), estimated: stops.some((s) => s.station.estimated) };
}

/**
 * One plan per detour limit. Keeps to the fixed amount and the minimum per stop if any limit
 * allows it: a stop under the minimum, then filling up instead of the fixed amount, are only
 * for trips that can't be planned otherwise.
 */
function plansPerLimit(input: PlanInput, usual: number): { results: (Plan | PlanFailure)[]; amountTooLow: boolean } {
  const amounts = input.amountEur === null ? [null] : [input.amountEur, null];
  let results: (Plan | PlanFailure)[] = [];
  for (const amountEur of amounts) {
    for (const allowSmall of [false, true]) {
      results = input.settings.detourLimitsMin.map((limit) => bestPlan(input, limit, usual, { amountEur, allowSmall }));
      if (results.some((r) => "stops" in r)) return { results, amountTooLow: amountEur !== input.amountEur };
    }
  }
  return { results, amountTooLow: false };
}

/**
 * Builds the 2–3 plans: one per detour limit, deduplicated, and drops any plan that needs
 * more stops than another without earning extraStopEur for each, and any plan that
 * saves less than the minimum gap more than a plan with fewer added minutes. The baseline
 * counts as a plan with no added minutes, so a plan must save at least the gap against it.
 * `noSaving` is true when plans existed but none saved enough against the baseline.
 * A baseline that stops in Germany never drops a plan: "just refuel as usual" would send the
 * driver to a German station, which is what the plan is there to avoid.
 */
export function buildPlans(input: PlanInput, base: Baseline | null): { plans: Plan[]; failure?: PlanFailure; noSaving?: boolean; amountTooLow?: boolean } {
  const { minPlanGapEur, extraStopEur } = input.settings;
  const usual = usualPrice(input, base);
  const { results, amountTooLow } = plansPerLimit(input, usual);
  const worthItsStops = (p: Plan) =>
    !results.some(
      (k) =>
        "stops" in k && k.stops.length > 0 && k.stops.length < p.stops.length &&
        scoreOn(k.litres, p, usual) < k.score + extraStopEur * (p.stops.length - k.stops.length) - EPS,
    );
  const plans: Plan[] = [];
  let failure: PlanFailure | undefined;
  let droppedByBaseline = false;
  const germanBase = base?.stops.some((s) => s.station.german) ?? false;

  for (const r of results) {
    if ("kind" in r) {
      failure ??= r;
      continue;
    }
    if (r.stops.length === 0 || !worthItsStops(r)) continue;
    const key = r.stops.map((s) => `${s.station.id}:${s.litres}`).join("|");
    if (plans.some((p) => p.stops.map((s) => `${s.station.id}:${s.litres}`).join("|") === key)) continue;
    r.saved = base ? round(r.litres * base.price - r.cost, 2) : null;
    if (r.saved !== null && !germanBase && r.saved < minPlanGapEur) {
      droppedByBaseline = true;
      continue;
    }
    plans.push(r);
  }

  plans.sort((a, b) => a.minutesAdded - b.minutesAdded || (b.saved ?? 0) - (a.saved ?? 0));
  const kept: Plan[] = [];
  for (const p of plans) {
    const beaten = kept.some(
      (k) => k.minutesAdded <= p.minutesAdded && (p.saved ?? 0) < (k.saved ?? 0) + minPlanGapEur,
    );
    if (!beaten) kept.push(p);
  }
  if (kept.length) return { plans: kept, amountTooLow };
  return droppedByBaseline ? { plans: [], noSaving: true } : { plans: [], failure };
}

/**
 * Km at which the car is down to its reserve on or because of a stretch through Germany, even
 * when it fills up at every usable station on the way. Null if Germany is not what stops the trip.
 */
export function runsDryInGermany(input: PlanInput, germany: Span[]): number | null {
  const c = litresPerKm(input);
  const reserveKm = input.settings.safetyReserveKm;
  const stations = input.candidates.filter((s) => s.price !== null && s.routeKm < input.routeKm).sort((a, b) => a.routeKm - b.routeKm);
  let reach = input.rangeNowKm - reserveKm;
  let from = 0;
  let to = input.routeKm;
  for (const s of stations) {
    if (!s.opening(etaFor(input, s.routeKm, 0)).open) continue;
    if (s.routeKm > reach + EPS) {
      to = s.routeKm;
      break;
    }
    from = s.routeKm;
    reach = Math.max(reach, s.routeKm + input.car.tankL / c - reserveKm);
  }
  if (reach >= to - EPS) return null;
  return germany.some((g) => g.fromKm < to && g.toKm > from) ? Math.max(0, reach) : null;
}

export function round(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
