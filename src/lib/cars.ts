import "server-only";
import type { CarInput } from "./car-input";
import { findVehicle, typicalConsumption } from "./vehicles";
import { supabaseServer } from "./supabase/server";

export type CarRow = CarInput & {
  id: string;
  last_used_at: string | null;
  created_at: string;
};

export type Car = CarRow & {
  modelName: string;
  tankL: number;
  /** l/100 km used for planning: own figure if given, else the model's typical value. */
  consumption: number;
  consumptionSource: "own" | "typical";
};

export function toCar(row: CarRow): Car | null {
  const model = row.model_id ? findVehicle(row.model_id) : undefined;
  // A driver's own car has no typical consumption: the database makes sure they entered one.
  const modelName = model?.name ?? row.custom_name;
  const tankL = model?.tankL ?? Number(row.custom_tank_l);
  if (!modelName || !tankL) return null;
  const typical = model ? typicalConsumption(model, row.fuel) : null;
  const own = row.own_consumption === null ? null : Number(row.own_consumption);
  const consumption = own ?? typical;
  if (consumption === null) return null;
  return {
    ...row,
    own_consumption: own,
    modelName,
    tankL,
    consumption,
    consumptionSource: own === null ? "typical" : "own",
  };
}

/** The user's cars, last used first, then newest. */
export async function listCars(): Promise<Car[]> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase
    .from("cars")
    .select("*")
    .order("last_used_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Could not load cars: ${error.message}`);
  return (data as CarRow[]).map(toCar).filter((c): c is Car => c !== null);
}
