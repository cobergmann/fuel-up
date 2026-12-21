import "server-only";
import { findVehicle, typicalConsumption, type FuelType } from "./vehicles";
import { supabaseServer } from "./supabase/server";

export type CarRow = {
  id: string;
  model_id: string;
  fuel: FuelType;
  own_consumption: number | null;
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
  const model = findVehicle(row.model_id);
  if (!model) return null;
  const typical = typicalConsumption(model, row.fuel);
  const own = row.own_consumption === null ? null : Number(row.own_consumption);
  const consumption = own ?? typical;
  if (consumption === null) return null;
  return {
    ...row,
    own_consumption: own,
    modelName: model.name,
    tankL: model.tankL,
    consumption,
    consumptionSource: own === null ? "typical" : "own",
  };
}

/** The user's cars, last used first, then newest. */
export async function listCars(): Promise<Car[]> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase
    .from("cars")
    .select("id, model_id, fuel, own_consumption, last_used_at, created_at")
    .order("last_used_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Could not load cars: ${error.message}`);
  return (data as CarRow[]).map(toCar).filter((c): c is Car => c !== null);
}
