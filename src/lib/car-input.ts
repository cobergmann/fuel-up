import { findVehicle, typicalConsumption, type FuelType } from "./vehicles";

/** Limits for what drivers type in. The database checks the same ones (migrations 0001 and 0008). */
const CONSUMPTION = { min: 2, max: 30 };
/** Litres. No common car has less than 20, so the minimum also catches US gallons. */
const TANK = { min: 20, max: 150 };
export const NAME_MAX = 60;

/** The columns of public.cars a driver can set: a listed model, or their own car (custom_*). */
export type CarInput = {
  model_id: string | null;
  fuel: FuelType;
  own_consumption: number | null;
  custom_name: string | null;
  custom_tank_l: number | null;
};

/** A number with one decimal inside the limits; accepts a decimal comma. */
function parseNumber(raw: string, { min, max }: { min: number; max: number }): number | null {
  if (raw === "") return null;
  const n = Number(raw.replace(",", "."));
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 10) / 10 : null;
}

export function parseCar(form: FormData): { car: CarInput } | { error: string } {
  const text = (key: string) => String(form.get(key) ?? "").trim();
  const custom = text("custom") === "1";
  const fuel = text("fuel");
  const isFuel = fuel === "petrol" || fuel === "diesel";
  const rawConsumption = text("consumption");
  const consumption = parseNumber(rawConsumption, CONSUMPTION);
  const consumptionRange = `a number between ${CONSUMPTION.min} and ${CONSUMPTION.max} L/100 km`;

  if (custom) {
    const name = text("name").replace(/\s+/g, " ");
    if (name.length < 2 || name.length > NAME_MAX) return { error: `Enter your car’s make and model, up to ${NAME_MAX} characters.` };
    if (!isFuel) return { error: "Pick petrol or diesel." };
    const tank = parseNumber(text("tank"), TANK);
    if (tank === null) return { error: `Enter your tank size as a number between ${TANK.min} and ${TANK.max} litres (not gallons).` };
    if (consumption === null) return { error: `Enter your consumption as ${consumptionRange} (not mpg).` };
    return { car: { model_id: null, fuel, own_consumption: consumption, custom_name: name, custom_tank_l: tank } };
  }

  const model = findVehicle(text("model"));
  if (!model) return { error: "Pick a model from the list, or add your car yourself." };
  if (!isFuel) return { error: "Pick petrol or diesel." };
  if (typicalConsumption(model, fuel) === null) return { error: `The ${model.name} is not sold with ${fuel}.` };
  if (rawConsumption !== "" && consumption === null) return { error: `Enter your consumption as ${consumptionRange}, or leave it empty.` };
  return { car: { model_id: model.id, fuel, own_consumption: consumption, custom_name: null, custom_tank_l: null } };
}
