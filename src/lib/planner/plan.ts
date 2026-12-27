import type { Span } from "../countries";
import { addMinutes, noonBetween } from "./time";
import type { Baseline, BaselineStation, Candidate, Plan, PlanFailure, PlanInput, Stop } from "./types";

const EPS = 1e-6;

/** Smaller top-ups are rounded up to this, litres: some stations tell customers 5 L is their minimum. Never blocks one. */
export const MIN_TOP_UP_L = 5;

export function litresPerKm(input: Pick<PlanInput, "car">): number {
  return input.car.consumption / 100;
}

export function litresNow(input: Pick<PlanInput, "car" | "rangeNowKm">): number {
  return (input.rangeNowKm * input.car.consumption) / 100;
}

/** True when the trip plus the safety reserve fit in the tank now, and the tank still counts as full on arrival if that is wanted. */
export function noStopNeeded(input: PlanInput): boolean {
  const { car, settings } = input;
  const c = litresPerKm(input);
  const arrive = litresNow(input) - input.routeKm * c;
  // As full as after filling up at the edge of the area for the last stop.
  const full = input.arriveFull ? car.tankL - settings.fullTankWithinKm * c : 0;
  return arrive >= Math.max(settings.safetyReserveKm * c, full) - EPS;
}

/** True when the car can't reach the destination with the reserve intact, whatever the arrival wish. */
export function needsFuel(input: PlanInput): boolean {
  return input.rangeNowKm - input.routeKm < input.settings.safetyReserveKm - EPS;
}

function etaFor(input: PlanInput, km: number, detourShiftMin: number): Date {
  return addMinutes(new Date(input.departure.getTime() + input.secondsAtKm(km) * 1000), detourShiftMin);
}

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
 * Searches every sequence of up to maxStops stations for the highest saving against the usual
 * price. Every stop fills the tank. Each extra stop has to earn extraStopEur more than the best
 * plan with fewer stops, on the same litres. The last stop is at most `lastStopWithinKm` before
 * the destination.
 *
 * With `topUp`, the best plan with a top-up stop instead: one that buys just enough to reach a
 * cheaper station with the reserve intact (at least MIN_TOP_UP_L), and fills up there.
 *
 * `stationReserveKm` is the range to have left when reaching a station. It can be lower than the
 * safety reserve, which always holds at the destination: there may be no fuel there.
 *
 * Detours count when checking that the tank lasts: the whole detour, on the way to a station and
 * again on the way on, as we don't know how it splits. Savings leave out the fuel detours use.
 */
export function bestPlan(
  input: PlanInput,
  detourLimitMin: number,
  usual = usualPrice(input, null),
  lastStopWithinKm = input.arriveFull ? input.settings.fullTankWithinKm : Infinity,
  topUp = false,
  stationReserveKm = input.settings.safetyReserveKm,
): Plan | PlanFailure {
  const { car, routeKm: D, settings } = input;
  const c = litresPerKm(input);
  const reserveL = settings.safetyReserveKm * c;
  const stationL = stationReserveKm * c;
  const start = litresNow(input);

  const pool = input.candidates
    .filter((s) => s.price !== null && s.detourMin <= detourLimitMin + EPS && s.routeKm < D)
    .sort((a, b) => a.routeKm - b.routeKm);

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

  type Picked = { i: number; litres: number; topUp: boolean }[];
  type Best = { picked: Picked; score: number; litres: number; cost: number; net: number; minutes: number };
  /** The best plan with fewer stops than the ones being searched. */
  let fewer: Best | null = null;
  let best: Best | null = null;
  /**
   * At station `i` with `at` litres left, not counting the `owedKm` of detours driven since the last
   * full tank, and `more` stops allowed after it. `sum` is the score of the stops so far.
   */
  const visit = (i: number, at: number, shift: number, more: number, sum: number, picked: Picked, owedKm: number) => {
    const { price: p, routeKm: km, detourMin, detourKm } = pool[i];
    const price = p!;
    if (!more && (D - km > lastStopWithinKm + EPS || (topUp && !picked.some((s) => s.topUp)))) return;
    const stopCost = fewer ? settings.extraStopEur * (picked.length + more + 1 - fewer.picked.length) : 0;
    // The most this could still reach: every litre there is room for, at the cheapest price ahead.
    const roomToEnd = car.tankL - at + (D - km) * c;
    if (best && sum - stopCost + roomToEnd * Math.max(0, usual - cheapestFrom[i]) < best.net - EPS) return;
    // Out of reach of the destination, even filling up at every stop left.
    if (km + ((more + 1) * (car.tankL - stationL)) / c < D - EPS) return;

    const buy = downTo01(car.tankL - at);
    if (buy < 0.1 || !isOpen(i, shift)) return;
    const total = sum + buy * (usual - price);
    const all = [...picked, { i, litres: buy, topUp: false }];

    if (!more) {
      if (at + buy - (D - km + detourKm) * c < reserveL - EPS) return;
      // To arrive full, count the fuel used after the last stop at its price too. Otherwise a dearer
      // station a little earlier could win just because it leaves the tank emptier.
      const after = input.arriveFull ? (D - km) * c : 0;
      const done = {
        score: total + after * (usual - price),
        litres: all.reduce((a, s) => a + s.litres, after),
        cost: all.reduce((a, s) => a + s.litres * pool[s.i].price!, after * price),
      };
      const net = (fewer ? scoreOn(fewer.litres, done, usual) : done.score) - stopCost;
      const minutes = shift + detourMin;
      if (!best || net > best.net + EPS || (net > best.net - EPS && minutes < best.minutes - EPS)) best = { ...done, picked: all, net, minutes };
      return;
    }
    for (let j = i + 1; j < pool.length; j++) {
      const left = at + buy - (pool[j].routeKm - km) * c;
      if (left < stationL - EPS) break;
      if (left - (detourKm + pool[j].detourKm) * c < stationL - EPS) continue;
      visit(j, left, shift + detourMin, more - 1, total, all, detourKm);
      // The stop after a top-up always fills the tank.
      const missing = upTo01((pool[j].routeKm - km + owedKm + detourKm + pool[j].detourKm) * c + reserveL - at);
      const enough = Math.max(missing, MIN_TOP_UP_L);
      if (!topUp || picked.at(-1)?.topUp || missing < 0.1 || enough >= buy - EPS || pool[j].price! >= price - EPS) continue;
      const arrive = at + enough - (pool[j].routeKm - km) * c;
      visit(j, arrive, shift + detourMin, more - 1, sum + enough * (usual - price), [...picked, { i, litres: enough, topUp: true }], owedKm + detourKm);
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
  if (noStopNeeded(input)) return plan([], 0);

  // Few stops first: a longer plan has to beat the best shorter one.
  for (let more = 0; more < settings.maxStops; more++) {
    fewer = best as Best | null;
    if (fewer) best = { ...fewer, net: fewer.score };
    for (let i = 0; i < pool.length; i++) {
      const at = start - pool[i].routeKm * c;
      if (at < stationL - EPS) break;
      if (at - pool[i].detourKm * c >= stationL - EPS) visit(i, at, 0, more, 0, [], 0);
    }
  }
  const found = best as Best | null;
  if (!found) return { kind: "no-station", atKm: stuckAtKm(input, pool, stationReserveKm) };

  let shift = 0;
  let bought = 0;
  let owedKm = 0;
  const stops = found.picked.map(({ i, litres, topUp }): Stop => {
    const station = pool[i];
    const eta = etaFor(input, station.routeKm, shift);
    const closesAt = station.opening(eta).closesAt;
    const cost = round(litres * station.price!, 2);
    const arriveKm = round(input.rangeNowKm + bought / c - station.routeKm - owedKm - station.detourKm, 1);
    shift += station.detourMin;
    bought += litres;
    owedKm = station.detourKm + (topUp ? owedKm : 0);
    return {
      station,
      price: station.price!,
      litres,
      cost,
      eta,
      mayRise: noonBetween(input.priceLookup, eta),
      topUp,
      arriveKm,
      mightBeClosed: closesAt !== null && closesAt.getTime() - eta.getTime() <= settings.closingWarningMin * 60_000,
    };
  });
  return plan(stops, found.score);
}

/** The last open station the car gets to when it fills up at every one, or 0. */
function stuckAtKm(input: PlanInput, pool: Candidate[], reserveKm: number): number {
  let reach = input.rangeNowKm - reserveKm;
  let at = 0;
  for (const s of pool) {
    if (s.routeKm > reach + EPS) break;
    if (s.routeKm + s.detourKm > reach + EPS || !s.opening(etaFor(input, s.routeKm, 0)).open) continue;
    at = s.routeKm;
    reach = Math.max(reach, s.routeKm - s.detourKm + input.car.tankL / litresPerKm(input) - reserveKm);
  }
  return at;
}

/**
 * Baseline (PRD, "Baseline"): drive until the low-fuel warning, then stop at the next
 * station on the route and fill the tank. Repeats if the warning comes again. To arrive with a
 * full tank, also fill up at the last station before the destination.
 * `stations` are the stations on the route (detour under 1 minute), priced or estimated.
 */
export function baseline(input: PlanInput, stations: BaselineStation[]): Baseline | null {
  const { car, routeKm: D, settings } = input;
  const c = litresPerKm(input);
  const sorted = [...stations].filter((s) => s.routeKm < D).sort((a, b) => a.routeKm - b.routeKm);
  const lastKm = sorted.length ? sorted[sorted.length - 1].routeKm : D;
  const targetL = Math.max(settings.safetyReserveKm * c, input.arriveFull ? car.tankL - (D - lastKm) * c : 0);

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

/** The limits one round of planning works with. */
type Rung = { limits: number[]; stationReserveKm: number };

/**
 * What to give up, in order, when no plan keeps to every limit. Getting to a station is what the
 * reserve is for, so it goes first, a fifth at a time to keep as much as possible. Then the detour
 * limit, but not on the last of the reserve: on side roads there is more room for error.
 */
export function rungs({ detourLimitsMin: limits, safetyReserveKm }: PlanInput["settings"]): Rung[] {
  const withLimits = [1, 0.8, 0.6, 0.4, 0.2, 0].map((share) => ({ limits, stationReserveKm: share * safetyReserveKm }));
  const anyDetour = withLimits.slice(0, 4).map((r) => ({ ...r, limits: [Infinity] }));
  return [...withLimits.slice(0, 4), ...anyDetour, ...withLimits.slice(4)];
}

/**
 * One plan per detour limit, and one with a top-up stop per detour limit. To arrive with a full
 * tank, the last stop has to be close to the destination. Where no plan manages that, the area
 * doubles until one does: a stop further out beats none.
 */
function plansPerLimit(input: PlanInput, usual: number, { limits, stationReserveKm }: Rung): { fillUps: (Plan | PlanFailure)[]; topUps: (Plan | PlanFailure)[] } {
  const all = (withinKm: number, topUp = false) => limits.map((limit) => bestPlan(input, limit, usual, withinKm, topUp, stationReserveKm));
  let withinKm = input.arriveFull ? input.settings.fullTankWithinKm : Infinity;
  let fillUps = all(withinKm);
  while (withinKm < input.routeKm && !fillUps.some((r) => "stops" in r)) fillUps = all((withinKm *= 2));
  return { fillUps, topUps: all(withinKm, true) };
}

/** What a plan saves, for ranking. Without a baseline to compare with: against the usual price. */
export const planValue = (p: Plan) => p.saved ?? p.score;

/**
 * Builds the plans to show: one per detour limit, deduplicated, and drops any plan that needs
 * more stops than another without earning extraStopEur for each, and any plan that
 * saves less than the minimum gap more than a plan with fewer added minutes. The baseline
 * counts as a plan with no added minutes, so a plan must save at least the gap against it.
 * `noSaving` is true when plans existed but none saved enough against the baseline.
 * A driver who wants to arrive with a full tank gets the stop even if it saves nothing.
 * A baseline that stops in Germany never drops a plan: "just refuel as usual" would send the
 * driver to a German station, which is what the plan is there to avoid.
 *
 * The best plan with a top-up stop is added last if it passes the same rules. It never replaces a
 * plan that fills up at every stop: there is always at least one of those next to it.
 *
 * With `relax`, a trip that needs fuel and has no plan within the limits gets one that breaks as
 * few of them as possible (see rungs). If stopping as usual would use the reserve too, it is shown
 * even if it saves nothing, so the driver learns how little range is left on arrival.
 */
export function buildPlans(input: PlanInput, base: Baseline | null, relax = false): { plans: Plan[]; failure?: PlanFailure; noSaving?: boolean } {
  const { minPlanGapEur, extraStopEur } = input.settings;
  const usual = usualPrice(input, base);
  const usable = (results: (Plan | PlanFailure)[]) => results.filter((r): r is Plan => "stops" in r && r.stops.length > 0);
  const [strict, ...relaxed] = rungs(input.settings);
  let found = plansPerLimit(input, usual, strict);
  if (relax && needsFuel(input))
    for (const rung of relaxed) {
      if (usable(found.fillUps).length) break;
      found = plansPerLimit(input, usual, rung);
    }
  const allFillUps = usable(found.fillUps);
  const germanBase = base?.stops.some((s) => s.station.german) ?? false;

  const baseInReserve = relax && !!base && base.stops[0].station.routeKm > input.rangeNowKm - input.settings.safetyReserveKm + EPS;

  const worthItsStops = (p: Plan) =>
    !allFillUps.some(
      (k) => k.stops.length < p.stops.length && scoreOn(k.litres, p, usual) < k.score + extraStopEur * (p.stops.length - k.stops.length) - EPS,
    );
  const candidates = (plans: Plan[]) => {
    const byStops = new Map<string, Plan>();
    for (const p of plans) {
      const key = p.stops.map((s) => `${s.station.id}:${s.litres}`).join("|");
      if (!byStops.has(key) && worthItsStops(p)) byStops.set(key, { ...p, saved: base ? round(p.litres * base.price - p.cost, 2) : null });
    }
    return [...byStops.values()];
  };
  const beatsBaseline = (p: Plan) => p.saved === null || germanBase || baseInReserve || input.arriveFull || p.saved >= minPlanGapEur;
  const beatenBy = (p: Plan, others: Plan[]) =>
    others.some((k) => k.minutesAdded <= p.minutesAdded && planValue(p) < planValue(k) + minPlanGapEur);
  const byValue = (a: Plan, b: Plan) => planValue(b) - planValue(a);

  const fillUps = candidates(allFillUps).sort((a, b) => a.minutesAdded - b.minutesAdded || byValue(a, b));
  const kept: Plan[] = [];
  for (const p of fillUps) if (beatsBaseline(p) && !beatenBy(p, kept)) kept.push(p);

  const topUp = candidates(usable(found.topUps)).filter((p) => beatsBaseline(p) && !beatenBy(p, fillUps)).sort(byValue)[0];
  if (topUp) {
    // Filling up may save nothing against the baseline here, but the top-up is never the only choice.
    if (!kept.length) kept.push([...fillUps].sort(byValue)[0]);
    kept.push(topUp);
  }
  if (kept.length) return { plans: kept };
  return fillUps.length ? { plans: [], noSaving: true } : { plans: [], failure: found.fillUps.findLast((r): r is PlanFailure => "kind" in r) };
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
    if (s.routeKm + s.detourKm > reach + EPS) continue;
    from = s.routeKm;
    reach = Math.max(reach, s.routeKm - s.detourKm + input.car.tankL / c - reserveKm);
  }
  if (reach >= to - EPS) return null;
  return germany.some((g) => g.fromKm < to && g.toKm > from) ? Math.max(0, reach) : null;
}

export function round(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
