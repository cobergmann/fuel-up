import type { FuelType } from "../vehicles";
import type { HoursEntry } from "./opening";

/**
 * E-Control fuel price API (Spritpreisrechner). No key needed.
 * Per location it returns the 10 nearest stations, with prices only for the cheapest 5.
 */
const BASE = "https://api.e-control.at/sprit/1.0/search/gas-stations/by-address";

export type EControlStation = {
  id: number;
  name: string;
  address: string;
  postalCode: string;
  city: string;
  lat: number;
  lng: number;
  hours: HoursEntry[];
  price: number | null;
};

export class EControlError extends Error {}

const FUEL_CODE: Record<FuelType, string> = { petrol: "SUP", diesel: "DIE" };

type Raw = {
  id: number;
  /** Missing for some stations, e.g. 30252 in Obernondorf. */
  name?: string | null;
  location: { address: string; postalCode: string; city: string; latitude: number; longitude: number };
  openingHours?: HoursEntry[];
  prices?: { fuelType: string; amount: number }[];
};

export async function stationsNear(lat: number, lng: number, fuel: FuelType, signal?: AbortSignal): Promise<EControlStation[]> {
  const url = `${BASE}?latitude=${lat.toFixed(5)}&longitude=${lng.toFixed(5)}&fuelType=${FUEL_CODE[fuel]}&includeClosed=true`;
  let res: Response;
  try {
    res = await fetch(url, { signal, headers: { accept: "application/json" }, cache: "no-store" });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new EControlError(`E-Control unreachable: ${(e as Error).message}`);
  }
  if (!res.ok) throw new EControlError(`E-Control answered ${res.status}`);
  const raw = (await res.json()) as Raw[];
  return raw.map((s) => ({
    id: s.id,
    name: s.name?.trim() || "Fuel station",
    address: s.location.address,
    postalCode: s.location.postalCode,
    city: s.location.city,
    lat: s.location.latitude,
    lng: s.location.longitude,
    hours: s.openingHours ?? [],
    price: s.prices?.find((p) => p.fuelType === FUEL_CODE[fuel])?.amount ?? null,
  }));
}

/** Runs `fn` over `items` with at most `limit` in flight. Stops early when `signal` aborts. */
export async function mapLimited<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
  onDone?: (done: number) => void,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
      onDone?.(++done);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
