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

/**
 * Step 6 of "How a plan is calculated": the greedy stop picker, for one detour limit.
 */
export function greedyPlan(input: PlanInput, detourLimitMin: number): Plan | PlanFailure {
  const { car, routeKm: D, settings } = input;
  const c = litresPerKm(input);
  const reserveL = settings.safetyReserveKm * c;

  const pool = input.candidates
    .filter((s) => s.price !== null && s.detourMin <= detourLimitMin + EPS && s.routeKm < D)
    .sort((a, b) => a.routeKm - b.routeKm);

  const lastStationKm = pool.length ? pool[pool.length - 1].routeKm : undefined;
  const targetL = arrivalTargetL(input, lastStationKm);

  let pos = 0;
  let fuel = litresNow(input);
  let shift = 0;
  const stops: Stop[] = [];

  const isOpenAt = (s: Candidate, at: Date) => s.opening(at).open;

  for (let guard = 0; guard < 1000; guard++) {
    const needToDest = (D - pos) * c;
    if (fuel - needToDest >= targetL - EPS) break;
    if (stops.length >= settings.maxStops) {
      if (fuel - needToDest >= reserveL - EPS) break;
      return { kind: "no-station", atKm: pos };
    }

    const reachable = pool.filter(
      (s) =>
        (stops.length === 0 && pos === 0 ? s.routeKm >= pos : s.routeKm > pos + EPS) &&
        fuel - (s.routeKm - pos) * c >= reserveL - EPS &&
        isOpenAt(s, etaFor(input, s.routeKm, shift)),
    );
    if (reachable.length === 0) {
      // Already refuelled and only a top-up short of the arrival wish: that is good enough.
      if (stops.length && fuel - needToDest >= reserveL - EPS) break;
      return { kind: "no-station", atKm: pos };
    }

    // The last allowed stop must be one the destination can be reached from, e.g. the last
    // stations before a long stretch through Germany, where we have none.
    const lastStop = stops.length === settings.maxStops - 1;
    const finishers = lastStop ? reachable.filter((s) => s.routeKm + (car.tankL - reserveL) / c >= D - EPS) : [];
    const here = (finishers.length ? finishers : reachable).reduce((best, s) =>
      s.price! < best.price! - EPS || (Math.abs(s.price! - best.price!) <= EPS && s.routeKm < best.routeKm) ? s : best,
    );
    const fuelAtStop = fuel - (here.routeKm - pos) * c;
    const isLast = lastStop;
    const needFinal = (D - here.routeKm) * c + targetL;

    let buy: number;
    const fullReachKm = here.routeKm + (car.tankL - reserveL) / c;
    const cheaperAhead = isLast
      ? undefined
      : pool.find(
          (s) =>
            s.routeKm > here.routeKm + EPS &&
            s.routeKm <= fullReachKm + EPS &&
            s.price! < here.price! - EPS &&
            isOpenAt(s, etaFor(input, s.routeKm, shift + here.detourMin)),
        );
    const buyAll = Math.min(car.tankL - fuelAtStop, needFinal - fuelAtStop);
    const justEnough = cheaperAhead ? (cheaperAhead.routeKm - here.routeKm) * c + reserveL - fuelAtStop : Infinity;
    // Deferring fuel to the cheaper station costs an extra stop, so only do it when it saves
    // at least the minimum gap between plans; otherwise buy everything here.
    const deferSaving = cheaperAhead ? (here.price! - cheaperAhead.price!) * Math.max(0, buyAll - justEnough) : 0;
    if (cheaperAhead && justEnough < buyAll && deferSaving >= settings.minPlanGapEur) {
      buy = justEnough;
    } else {
      buy = buyAll;
    }
    buy = Math.max(0, buy);

    // A small top-up (e.g. right after filling up) wastes one of the few stops: drive past,
    // but only if the car still reaches a station or the destination without it.
    const canDrivePast =
      fuelAtStop - (D - here.routeKm) * c >= reserveL - EPS ||
      pool.some((s) => s.routeKm > here.routeKm + EPS && fuelAtStop - (s.routeKm - here.routeKm) * c >= reserveL - EPS);
    const arrivesAnyway = stops.length > 0 && fuelAtStop - (D - here.routeKm) * c >= reserveL - EPS;
    if (buy < EPS || (buy < settings.minPurchaseL && (!isLast || arrivesAnyway) && canDrivePast)) {
      pos = here.routeKm;
      fuel = fuelAtStop;
      continue;
    }

    const eta = etaFor(input, here.routeKm, shift);
    const closesAt = here.opening(eta).closesAt;
    const litres = round(buy, 1);
    stops.push({
      station: here,
      price: here.price!,
      litres,
      cost: round(litres * here.price!, 2),
      eta,
      mayRise: noonBetween(input.priceLookup, eta),
      mightBeClosed: closesAt !== null && closesAt.getTime() - eta.getTime() <= settings.closingWarningMin * 60_000,
    });
    shift += here.detourMin;
    pos = here.routeKm;
    fuel = fuelAtStop + buy;
  }

  const litres = round(stops.reduce((a, s) => a + s.litres, 0), 1);
  const cost = round(stops.reduce((a, s) => a + s.cost, 0), 2);
  return {
    detourLimitMin,
    stops,
    minutesAdded: round(stops.reduce((a, s) => a + s.station.detourMin, 0), 1),
    litres,
    cost,
    saved: null,
  };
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
 * Builds the 2–3 plans: one per detour limit, deduplicated, and drops any plan that
 * saves less than the minimum gap more than a plan with fewer added minutes. The baseline
 * counts as a plan with no added minutes, so a plan must save at least the gap against it.
 * `noSaving` is true when plans existed but none saved enough against the baseline.
 * A baseline that stops in Germany never drops a plan: "just refuel as usual" would send the
 * driver to a German station, which is what the plan is there to avoid.
 */
export function buildPlans(input: PlanInput, base: Baseline | null): { plans: Plan[]; failure?: PlanFailure; noSaving?: boolean } {
  const results = input.settings.detourLimitsMin.map((limit) => greedyPlan(input, limit));
  const plans: Plan[] = [];
  let failure: PlanFailure | undefined;
  let droppedByBaseline = false;
  const germanBase = base?.stops.some((s) => s.station.german) ?? false;

  for (const r of results) {
    if ("kind" in r) {
      failure ??= r;
      continue;
    }
    if (r.stops.length === 0) continue;
    const key = r.stops.map((s) => `${s.station.id}:${s.litres}`).join("|");
    if (plans.some((p) => p.stops.map((s) => `${s.station.id}:${s.litres}`).join("|") === key)) continue;
    r.saved = base ? round(r.litres * base.price - r.cost, 2) : null;
    if (r.saved !== null && !germanBase && r.saved < input.settings.minPlanGapEur) {
      droppedByBaseline = true;
      continue;
    }
    plans.push(r);
  }

  plans.sort((a, b) => a.minutesAdded - b.minutesAdded || (b.saved ?? 0) - (a.saved ?? 0));
  const kept: Plan[] = [];
  for (const p of plans) {
    const beaten = kept.some(
      (k) => k.minutesAdded <= p.minutesAdded && (p.saved ?? 0) < (k.saved ?? 0) + input.settings.minPlanGapEur,
    );
    if (!beaten) kept.push(p);
  }
  if (kept.length) return { plans: kept };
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
