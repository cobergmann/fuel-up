import { routingProvider } from "@/lib/google";
import { toCar, type CarRow } from "@/lib/cars";
import { runPlan, type PlanEvent } from "@/lib/planner/run";
import { loadSettings } from "@/lib/settings";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

export const maxDuration = 60;

type Body = {
  fromPlaceId?: string;
  toPlaceId?: string;
  fromLabel?: string;
  toLabel?: string;
  carId?: string;
  rangeKm?: number;
  departure?: string | null;
  arriveFull?: boolean;
};

function bad(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}

/**
 * Plans fuel stops for one trip. Streams newline-delimited JSON: progress events,
 * then one { type: "result" } event.
 */
const label = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 120) : undefined);

export async function POST(request: Request) {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return bad("Sign in first.", 401);

  const body = (await request.json().catch(() => ({}))) as Body;
  const settings = await loadSettings(supabase);
  if (!body.fromPlaceId || !body.toPlaceId) return bad("Pick a start and a destination from the suggestions.");
  if (body.fromPlaceId === body.toPlaceId) return bad("Start and destination are the same place.");
  const rangeKm = Number(body.rangeKm);
  if (!Number.isFinite(rangeKm) || rangeKm < 0 || rangeKm > 2000) return bad("Enter the range from your dashboard in km.");

  const now = Date.now();
  const departure = body.departure ? new Date(body.departure) : new Date(now);
  if (Number.isNaN(departure.getTime())) return bad("Pick a valid departure time.");
  if (departure.getTime() < now - 5 * 60_000 || departure.getTime() > now + settings.latestDepartureHours * 3_600_000) {
    return bad(`Pick a departure between now and ${settings.latestDepartureHours} hours from now.`);
  }

  const { data: row } = await supabase
    .from("cars")
    .select("*")
    .eq("id", body.carId ?? "")
    .maybeSingle();
  const car = row ? toCar(row as CarRow) : null;
  if (!car) return bad("Pick one of your cars.");
  await supabase.from("cars").update({ last_used_at: new Date().toISOString() }).eq("id", car.id);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let lastStep = "start";
      const send = (e: PlanEvent) => {
        controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
        lastStep = e.type;
      };
      try {
        const result = await runPlan(
          {
            fromPlaceId: body.fromPlaceId!,
            toPlaceId: body.toPlaceId!,
            fromLabel: label(body.fromLabel),
            toLabel: label(body.toLabel),
            departure,
            rangeKm,
            arriveFull: body.arriveFull === true,
            car: { name: car.modelName, fuel: car.fuel, tankL: car.tankL, consumption: car.consumption },
          },
          routingProvider(),
          settings,
          send,
          { reader: supabase, writer: supabaseAdmin() },
        );
        send({ type: "result", result });
      } catch (e) {
        // Everything needed to repeat the trip. The user sees the reference, not the cause.
        const reference = crypto.randomUUID().slice(0, 8);
        console.error(
          "plan failed",
          JSON.stringify({
            reference,
            lastStep,
            fromPlaceId: body.fromPlaceId,
            toPlaceId: body.toPlaceId,
            departure: departure.toISOString(),
            rangeKm,
            arriveFull: body.arriveFull === true,
            // Own cars are named by the driver: keep that text out of the logs.
            car: { model: car.model_id ?? "custom", fuel: car.fuel, tankL: car.tankL, consumption: car.consumption },
          }),
          e,
        );
        send({ type: "result", result: { kind: "failed", reference } });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" },
  });
}
