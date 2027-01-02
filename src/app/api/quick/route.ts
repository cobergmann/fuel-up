import { routingProvider } from "@/lib/google";
import { findStation, type QuickResult } from "@/lib/planner/quick";
import { refuseVisitor } from "@/lib/quota";
import { DEFAULT_SETTINGS, loadSettings } from "@/lib/settings";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { readEnds, type EndsBody } from "@/lib/trip-input";

export const maxDuration = 60;

type Body = EndsBody & { rangeKm?: unknown; fuel?: unknown };

const bad = (message: string, status = 400) => Response.json({ error: message }, { status });

/** The cheapest station on the way, for visitors without an account. Nothing about the trip is stored. */
export async function POST(request: Request) {
  const body = ((await request.json().catch(() => null)) ?? {}) as Body;

  const ends = readEnds(body);
  if (typeof ends === "string") return bad(ends);

  const { rangeKm, fuel } = body;
  if (typeof rangeKm !== "number" || !(rangeKm > 0 && rangeKm <= 2000)) return bad("Enter the range from your dashboard in km.");
  if (fuel !== "petrol" && fuel !== "diesel") return bad("Pick petrol or diesel.");

  const refused = await refuseVisitor(request, "search");
  if (refused) return bad(refused, 429);

  let result: QuickResult;
  try {
    // Visitors can't read the database, so the server does it for them. In mock mode it may have no key.
    const db = supabaseAdmin();
    const settings = db ? await loadSettings(db) : DEFAULT_SETTINGS;
    result = await findStation({ ...ends, rangeKm, fuel }, routingProvider(), settings, db);
  } catch (e) {
    const reference = crypto.randomUUID().slice(0, 8);
    console.error("quick failed", JSON.stringify({ reference, rangeKm, fuel }), e);
    result = { kind: "failed", reference };
  }
  return Response.json(result, { headers: { "cache-control": "no-store" } });
}
