import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The values a plan is calculated with. The planning values live in the database
 * (planner_settings, plus each user's own in user_settings). Only the technical limits
 * at the end are set here, with FUEL_* environment variables to override them.
 */
export type Settings = {
  safetyReserveKm: number;
  lowFuelWarningKm: number;
  onRouteDetourMin: number;
  detourLimitsMin: number[];
  maxStops: number;
  /** A stop buys at least this many litres, unless the trip can't be planned otherwise or the driver chose a fixed amount. */
  minStopL: number;
  /** What each extra stop has to save over a plan with fewer stops. */
  extraStopEur: number;
  minPlanGapEur: number;
  motorwaySurcharge: number;
  closingWarningMin: number;
  departureNoticeMin: number;
  latestDepartureHours: number;
  searchSpacingKm: number;
  calcTimeLimitSec: number;
  parallelEControlRequests: number;
};

/** What a user may set as their smallest stop, litres. The same range is checked in the database. */
export const MIN_STOP_RANGE = { min: 5, max: 30 };

/** What a driver may set as a fixed amount per stop, €. */
export const AMOUNT_RANGE = { min: 10, max: 500 };

/** The row of planner_settings. PostgREST may send numeric columns as strings. */
export type PlannerSettingsRow = Record<
  | "safety_reserve_km" | "low_fuel_warning_km" | "on_route_detour_min" | "detour_limit_2_min" | "detour_limit_3_min" | "max_stops"
  | "min_stop_l" | "extra_stop_eur" | "min_plan_gap_eur" | "motorway_surcharge" | "closing_warning_min" | "departure_notice_min"
  | "latest_departure_hours",
  number | string
>;

/** The values migrations 0005 and 0006 start with. Used by the tests, and until those have been run. */
export const INITIAL_ROW: PlannerSettingsRow = {
  safety_reserve_km: 50,
  low_fuel_warning_km: 70,
  on_route_detour_min: 1,
  detour_limit_2_min: 2,
  detour_limit_3_min: 5,
  max_stops: 3,
  min_stop_l: 12,
  extra_stop_eur: 3,
  min_plan_gap_eur: 1,
  motorway_surcharge: 0.15,
  closing_warning_min: 30,
  departure_notice_min: 30,
  latest_departure_hours: 24,
};

function env(name: string, fallback: number): number {
  const raw = process.env[`FUEL_${name}`];
  const n = Number(raw);
  return raw && Number.isFinite(n) ? n : fallback;
}

export function toSettings(row: PlannerSettingsRow, ownMinStopL: number | string | null): Settings {
  return {
    safetyReserveKm: Number(row.safety_reserve_km),
    lowFuelWarningKm: Number(row.low_fuel_warning_km),
    onRouteDetourMin: Number(row.on_route_detour_min),
    detourLimitsMin: [row.on_route_detour_min, row.detour_limit_2_min, row.detour_limit_3_min].map(Number),
    maxStops: Number(row.max_stops),
    minStopL: Number(ownMinStopL ?? row.min_stop_l),
    extraStopEur: Number(row.extra_stop_eur),
    minPlanGapEur: Number(row.min_plan_gap_eur),
    motorwaySurcharge: Number(row.motorway_surcharge),
    closingWarningMin: Number(row.closing_warning_min),
    departureNoticeMin: Number(row.departure_notice_min),
    latestDepartureHours: Number(row.latest_departure_hours),
    searchSpacingKm: env("SEARCH_SPACING_KM", 3),
    calcTimeLimitSec: env("CALC_TIME_LIMIT_SEC", 60),
    parallelEControlRequests: env("PARALLEL_ECONTROL_REQUESTS", 4),
  };
}

export const DEFAULT_SETTINGS: Settings = toSettings(INITIAL_ROW, null);

/** PostgREST and Postgres codes for a table or column that does not exist: a migration has not been run. */
const NOT_MIGRATED = ["PGRST205", "42P01", "42703"];

/** The settings for the signed-in user, and the minimum per stop they get without their own. */
export async function loadSettings(supabase: SupabaseClient): Promise<{ settings: Settings; defaultMinStopL: number }> {
  const [shared, own] = await Promise.all([
    supabase.from("planner_settings").select("*").single(),
    supabase.from("user_settings").select("min_stop_l").maybeSingle(),
  ]);
  for (const { error } of [shared, own]) {
    if (!error) continue;
    if (!NOT_MIGRATED.includes(error.code)) throw new Error(`Could not load settings: ${error.message}`);
    console.error("Settings tables are not up to date: run the migrations in supabase/migrations. Using initial values for what is missing.");
  }
  const row: PlannerSettingsRow = { ...INITIAL_ROW, ...shared.data };
  return { settings: toSettings(row, own.data?.min_stop_l ?? null), defaultMinStopL: Number(row.min_stop_l) };
}

/** Saves the user's own minimum per stop. The shared value is saved as null, so it keeps following it. */
export async function saveMinStop(supabase: SupabaseClient, userId: string, litres: number, defaultL: number): Promise<void> {
  const { error } = await supabase.from("user_settings").upsert({ user_id: userId, min_stop_l: litres === defaultL ? null : litres });
  if (error) throw new Error(`Could not save settings: ${error.message}`);
}
