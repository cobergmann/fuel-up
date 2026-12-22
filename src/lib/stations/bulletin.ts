import type { FuelType } from "../vehicles";

/**
 * National average pump prices from the EU Weekly Oil Bulletin (free; CC BY 4.0 copy kept at
 * github.com/datasets/eu-fuel-prices, updated weekly). Fuel Up has no German station prices, so
 * this is only the estimate of what a stop in Germany would cost, never a recommendation.
 */
const URL = "https://raw.githubusercontent.com/datasets/eu-fuel-prices/HEAD/data/fuel-prices.csv";
/** Rows are in date order at about 3 KB a week, so the end of the file is enough. */
const TAIL_BYTES = 20_000;
const TIMEOUT_MS = 4000;
const CACHE_MS = 12 * 3_600_000;
/** Older figures say nothing about today's prices. */
const MAX_AGE_DAYS = 45;

export type Averages = { germany: number; austria: number };

/** The newest week that has both countries, or null if there is none recent enough. */
export function parseAverages(csv: string, fuel: FuelType, now: Date): Averages | null {
  const col = fuel === "diesel" ? 4 : 3;
  const weeks = new Map<string, Partial<Record<string, number>>>();
  for (const line of csv.split("\n")) {
    const f = line.split(",");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f[0]) || (f[1] !== "DE" && f[1] !== "AT")) continue;
    const price = Number(f[col]);
    if (price > 0.5 && price < 5) weeks.set(f[0], { ...weeks.get(f[0]), [f[1]]: price });
  }
  for (const [date, w] of [...weeks].sort((a, b) => b[0].localeCompare(a[0]))) {
    if (now.getTime() - Date.parse(date) > MAX_AGE_DAYS * 86_400_000) return null;
    if (w.DE && w.AT) return { germany: w.DE, austria: w.AT };
  }
  return null;
}

let cached: { at: number; csv: string } | null = null;

/** Never throws: without the figure, plans are shown without a savings comparison. */
export async function averagePrices(fuel: FuelType): Promise<Averages | null> {
  const now = new Date();
  try {
    if (!cached || now.getTime() - cached.at > CACHE_MS) {
      const res = await fetch(URL, { headers: { range: `bytes=-${TAIL_BYTES}` }, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
      if (!res.ok) throw new Error(`answered ${res.status}`);
      cached = { at: now.getTime(), csv: await res.text() };
    }
  } catch (e) {
    console.error("EU oil bulletin failed", e);
  }
  return cached ? parseAverages(cached.csv, fuel, now) : null;
}
