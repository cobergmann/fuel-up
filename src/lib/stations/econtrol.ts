import type { FuelType } from "../vehicles";
import type { HoursEntry } from "./opening";

/**
 * E-Control fuel price API (Spritpreisrechner). No key needed.
 * Per location it returns the 10 nearest stations, with prices only for the cheapest 5.
 */
const BASE = "https://api.e-control.at/sprit/1.0/search/gas-stations/by-address";

export type EControlStation = {
  id: number;
  /** Null when E-Control sends none, e.g. station 30252 in Obernondorf. */
  name: string | null;
  /** Street, postcode and town, as far as E-Control sends them. */
  address: string | null;
  lat: number;
  lng: number;
  hours: HoursEntry[];
  price: number | null;
};

/** What was wrong with one station record. A skipped station has no usable ID or position. */
export type RecordProblem = { id: string; skipped: boolean; problems: string[]; raw: string };

/** E-Control can't be reached or answers with an error. Trying again later can help. */
export class EControlError extends Error {}
/** E-Control answers, but with something other than a station list. */
export class EControlDataError extends Error {}

const FUEL_CODE: Record<FuelType, string> = { petrol: "SUP", diesel: "DIE" };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isTime = (v: unknown) => typeof v === "string" && /^\d{1,2}:\d{2}$/.test(v);
const isHours = (v: unknown): v is HoursEntry => isObject(v) && typeof v.day === "string" && isTime(v.from) && isTime(v.to);

/**
 * Reads one record without trusting any field to be there. A missing price is normal and not
 * a problem; one that isn't a positive number is.
 */
function readStation(raw: unknown, fuel: FuelType): { station: EControlStation | null; problem: RecordProblem | null } {
  const r = isObject(raw) ? raw : {};
  const loc = isObject(r.location) ? r.location : {};
  const problems: string[] = [];

  const id = typeof r.id === "number" && Number.isFinite(r.id) ? r.id : null;
  const lat = typeof loc.latitude === "number" && Number.isFinite(loc.latitude) ? loc.latitude : null;
  const lng = typeof loc.longitude === "number" && Number.isFinite(loc.longitude) ? loc.longitude : null;
  if (id === null) problems.push("no id");
  if (lat === null || lng === null) problems.push("no position");

  const name = text(r.name);
  if (!name) problems.push("no name");
  const street = text(loc.address);
  const postalCode = text(loc.postalCode);
  const city = text(loc.city);
  if (!street) problems.push("no street");
  if (!postalCode) problems.push("no postcode");
  if (!city) problems.push("no town");
  const address = [street, [postalCode, city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null;

  const hours = list(r.openingHours).filter(isHours);
  if (hours.length < list(r.openingHours).length) problems.push("unreadable opening hours");

  const amount = list(r.prices).filter(isObject).find((p) => p.fuelType === FUEL_CODE[fuel])?.amount;
  const price = typeof amount === "number" && Number.isFinite(amount) && amount > 0 ? amount : null;
  if (price === null && amount !== undefined && amount !== null) problems.push("unreadable price");

  const station = id === null || lat === null || lng === null ? null : { id, name, address, lat, lng, hours, price };
  const problem = problems.length
    ? { id: String(r.id ?? "unknown"), skipped: !station, problems, raw: (JSON.stringify(raw) ?? "").slice(0, 400) }
    : null;
  return { station, problem };
}

export async function stationsNear(
  lat: number,
  lng: number,
  fuel: FuelType,
  signal?: AbortSignal,
): Promise<{ stations: EControlStation[]; problems: RecordProblem[] }> {
  const url = `${BASE}?latitude=${lat.toFixed(5)}&longitude=${lng.toFixed(5)}&fuelType=${FUEL_CODE[fuel]}&includeClosed=true`;
  let status: number;
  let body: string;
  try {
    const res = await fetch(url, { signal, headers: { accept: "application/json" }, cache: "no-store" });
    status = res.status;
    body = await res.text();
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new EControlError(`E-Control unreachable: ${(e as Error).message} (${url})`);
  }
  if (status < 200 || status >= 300) throw new EControlError(`E-Control answered ${status}: ${body.slice(0, 200)} (${url})`);

  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    raw = null;
  }
  if (!Array.isArray(raw)) throw new EControlDataError(`E-Control answered ${status} without a station list: ${body.slice(0, 200)} (${url})`);

  const read = raw.map((r) => readStation(r, fuel));
  return {
    stations: read.flatMap((r) => r.station ?? []),
    problems: read.flatMap((r) => r.problem ?? []),
  };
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
