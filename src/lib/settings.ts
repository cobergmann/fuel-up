/**
 * Backend settings from the PRD ("Settings and constraints").
 * Every value can be overridden with an environment variable of the same name
 * in SCREAMING_SNAKE_CASE, prefixed with FUEL_ (e.g. FUEL_SAFETY_RESERVE_KM).
 */
function num(name: string, fallback: number): number {
  const raw = process.env[`FUEL_${name}`];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export type Settings = {
  safetyReserveKm: number;
  lowFuelWarningKm: number;
  onRouteDetourMin: number;
  detourLimitsMin: number[];
  searchSpacingKm: number;
  maxStops: number;
  /** A stop buys at least this much, unless the trip can't be planned otherwise. */
  minStopEur: number;
  /** What each extra stop has to save over a plan with fewer stops. */
  extraStopEur: number;
  minPlanGapEur: number;
  motorwaySurcharge: number;
  closingWarningMin: number;
  departureNoticeMin: number;
  latestDepartureHours: number;
  calcTimeLimitSec: number;
  parallelEControlRequests: number;
};

export function loadSettings(): Settings {
  return {
    safetyReserveKm: num("SAFETY_RESERVE_KM", 50),
    lowFuelWarningKm: num("LOW_FUEL_WARNING_KM", 70),
    onRouteDetourMin: num("ON_ROUTE_DETOUR_MIN", 1),
    detourLimitsMin: [num("ON_ROUTE_DETOUR_MIN", 1), num("DETOUR_LIMIT_2_MIN", 2), num("DETOUR_LIMIT_3_MIN", 5)],
    searchSpacingKm: num("SEARCH_SPACING_KM", 3),
    maxStops: num("MAX_STOPS", 3),
    minStopEur: num("MIN_STOP_EUR", 20),
    extraStopEur: num("EXTRA_STOP_EUR", 3),
    minPlanGapEur: num("MIN_PLAN_GAP_EUR", 1),
    motorwaySurcharge: num("MOTORWAY_SURCHARGE", 0.15),
    closingWarningMin: num("CLOSING_WARNING_MIN", 30),
    departureNoticeMin: num("DEPARTURE_NOTICE_MIN", 30),
    latestDepartureHours: num("LATEST_DEPARTURE_HOURS", 24),
    calcTimeLimitSec: num("CALC_TIME_LIMIT_SEC", 60),
    parallelEControlRequests: num("PARALLEL_ECONTROL_REQUESTS", 4),
  };
}

export const DEFAULT_SETTINGS: Settings = loadSettings();
