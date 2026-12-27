import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The values a plan is calculated with. The planning values live in the database
 * (planner_settings). Only the technical limits at the end are set here, with FUEL_* environment variables to override them.
 */
export type Settings = {
  safetyReserveKm: number;
  lowFuelWarningKm: number;
  onRouteDetourMin: number;
  detourLimitsMin: number[];
  maxStops: number;
  /** To arrive with a full tank, the last stop is at most this far before the destination. */
  fullTankWithinKm: number;
  /** What each extra stop has to save over a plan with fewer stops. */
  extraStopEur: number;
  minPlanGapEur: number;
  motorwaySurcharge: number;
  closingWarningMin: number;
  departureNoticeMin: number;
  latestDepartureHours: number;
  /** Quick finder: how much cheaper a station has to be per minute of detour, cents per litre. */
  quickDetourCtPerMin: number;
  searchSpacingKm: number;
  calcTimeLimitSec: number;
  parallelEControlRequests: number;
};

/** The row of planner_settings. PostgREST may send numeric columns as strings. */
export type PlannerSettingsRow = Record<
  | "safety_reserve_km" | "low_fuel_warning_km" | "on_route_detour_min" | "detour_limit_2_min" | "detour_limit_3_min" | "max_stops"
  | "full_tank_within_km" | "extra_stop_eur" | "min_plan_gap_eur" | "motorway_surcharge" | "closing_warning_min" | "departure_notice_min"
  | "latest_departure_hours" | "quick_detour_ct_per_min",
  number | string
>;

/** The values the migrations start with. Used by the tests, and until those have been run. */
export const INITIAL_ROW: PlannerSettingsRow = {
  safety_reserve_km: 50,
  low_fuel_warning_km: 70,
  on_route_detour_min: 1,
  detour_limit_2_min: 2,
  detour_limit_3_min: 5,
  max_stops: 3,
  full_tank_within_km: 10,
  extra_stop_eur: 3,
  min_plan_gap_eur: 1,
  motorway_surcharge: 0.15,
  closing_warning_min: 30,
  departure_notice_min: 30,
  latest_departure_hours: 24,
  quick_detour_ct_per_min: 0.5,
};

function env(name: string, fallback: number): number {
  const raw = process.env[`FUEL_${name}`];
  const n = Number(raw);
  return raw && Number.isFinite(n) ? n : fallback;
}

export function toSettings(row: PlannerSettingsRow): Settings {
  return {
    safetyReserveKm: Number(row.safety_reserve_km),
    lowFuelWarningKm: Number(row.low_fuel_warning_km),
    onRouteDetourMin: Number(row.on_route_detour_min),
    detourLimitsMin: [row.on_route_detour_min, row.detour_limit_2_min, row.detour_limit_3_min].map(Number),
    maxStops: Number(row.max_stops),
    fullTankWithinKm: Number(row.full_tank_within_km),
    extraStopEur: Number(row.extra_stop_eur),
    minPlanGapEur: Number(row.min_plan_gap_eur),
    motorwaySurcharge: Number(row.motorway_surcharge),
    closingWarningMin: Number(row.closing_warning_min),
    departureNoticeMin: Number(row.departure_notice_min),
    latestDepartureHours: Number(row.latest_departure_hours),
    quickDetourCtPerMin: Number(row.quick_detour_ct_per_min),
    searchSpacingKm: env("SEARCH_SPACING_KM", 3),
    calcTimeLimitSec: env("CALC_TIME_LIMIT_SEC", 60),
    parallelEControlRequests: env("PARALLEL_ECONTROL_REQUESTS", 4),
  };
}

export const DEFAULT_SETTINGS: Settings = toSettings(INITIAL_ROW);

/** PostgREST and Postgres codes for a table that does not exist: the migrations have not been run. */
const NOT_MIGRATED = ["PGRST205", "42P01"];

/** The shared planning values. A column that is still missing gets its initial value. */
export async function loadSettings(supabase: SupabaseClient): Promise<Settings> {
  const { data, error } = await supabase.from("planner_settings").select("*").single();
  if (error) {
    if (!NOT_MIGRATED.includes(error.code)) throw new Error(`Could not load settings: ${error.message}`);
    console.error("planner_settings is missing: run the migrations in supabase/migrations. Using initial values.");
  }
  return toSettings({ ...INITIAL_ROW, ...data });
}
