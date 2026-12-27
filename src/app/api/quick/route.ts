import { inAustria, inGermany } from "@/lib/countries";
import { routingProvider, type PlaceRef } from "@/lib/google";
import { findStation, type QuickResult } from "@/lib/planner/quick";
import { refuseVisitor } from "@/lib/quota";
import { DEFAULT_SETTINGS, loadSettings } from "@/lib/settings";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const maxDuration = 60;

type Body = { from?: { lat?: unknown; lng?: unknown; placeId?: unknown; label?: unknown }; to?: { placeId?: unknown; label?: unknown }; rangeKm?: unknown; fuel?: unknown };

const bad = (message: string, status = 400) => Response.json({ error: message }, { status });
const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : undefined);

/** The cheapest station on the way, for visitors without an account. Nothing about the trip is stored. */
export async function POST(request: Request) {
  const body = ((await request.json().catch(() => null)) ?? {}) as Body;

  const toId = text(body.to?.placeId, 500);
  if (!toId) return bad("Pick a destination from the suggestions.");
  const to: PlaceRef = { placeId: toId, label: text(body.to?.label, 120) };

  let from: PlaceRef;
  const { lat, lng } = body.from ?? {};
  if (typeof lat === "number" && typeof lng === "number") {
    const position = { lat, lng };
    if (!inAustria(position) && !inGermany(position)) return bad("You seem to be outside Austria and Germany. Pick a start address there instead.");
    from = { placeId: "", label: "Your location", position };
  } else {
    const fromId = text(body.from?.placeId, 500);
    if (!fromId) return bad("Pick a start from the suggestions, or use your location.");
    if (fromId === toId) return bad("Start and destination are the same place.");
    from = { placeId: fromId, label: text(body.from?.label, 120) };
  }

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
    result = await findStation({ from, to, rangeKm, fuel }, routingProvider(), settings, db);
  } catch (e) {
    const reference = crypto.randomUUID().slice(0, 8);
    console.error("quick failed", JSON.stringify({ reference, rangeKm, fuel }), e);
    result = { kind: "failed", reference };
  }
  return Response.json(result, { headers: { "cache-control": "no-store" } });
}
