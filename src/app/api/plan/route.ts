import { routingProvider } from "@/lib/google";
import { toCar, type CarRow } from "@/lib/cars";
import { runPlan, type PlanEvent } from "@/lib/planner/run";
import type { ArrivalLevel } from "@/lib/planner/types";
import { loadSettings, MIN_STOP_RANGE, saveMinStop } from "@/lib/settings";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

export const maxDuration = 60;

const MAX_AMOUNT_EUR = 500;

type Body = {
  fromPlaceId?: string;
  toPlaceId?: string;
  fromLabel?: string;
  toLabel?: string;
  carId?: string;
  rangeKm?: number;
  departure?: string | null;
  arrival?: ArrivalLevel;
  amountEur?: number | null;
  minStopEur?: number;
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
  const { settings, defaultMinStopEur } = await loadSettings(supabase);
  if (!body.fromPlaceId || !body.toPlaceId) return bad("Pick a start and a destination from the suggestions.");
  if (body.fromPlaceId === body.toPlaceId) return bad("Start and destination are the same place.");
  const rangeKm = Number(body.rangeKm);
  if (!Number.isFinite(rangeKm) || rangeKm < 0 || rangeKm > 2000) return bad("Enter the range from your dashboard in km.");
  const arrival: ArrivalLevel = body.arrival === "half" || body.arrival === "full" ? body.arrival : "none";
  const minStopEur = body.minStopEur === undefined ? settings.minStopEur : Number(body.minStopEur);
  if (!(minStopEur >= MIN_STOP_RANGE.min && minStopEur <= MIN_STOP_RANGE.max)) {
    return bad(`Enter a smallest stop between €${MIN_STOP_RANGE.min} and €${MIN_STOP_RANGE.max}.`);
  }
  const amountEur = body.amountEur == null ? null : Number(body.amountEur);
  if (amountEur !== null && !(amountEur >= minStopEur && amountEur <= MAX_AMOUNT_EUR)) {
    return bad(`Enter an amount per stop between €${minStopEur} and €${MAX_AMOUNT_EUR}.`);
  }

  const now = Date.now();
  const departure = body.departure ? new Date(body.departure) : new Date(now);
  if (Number.isNaN(departure.getTime())) return bad("Pick a valid departure time.");
  if (departure.getTime() < now - 5 * 60_000 || departure.getTime() > now + settings.latestDepartureHours * 3_600_000) {
    return bad(`Pick a departure between now and ${settings.latestDepartureHours} hours from now.`);
  }

  const { data: row } = await supabase
    .from("cars")
    .select("id, model_id, fuel, own_consumption, last_used_at, created_at")
    .eq("id", body.carId ?? "")
    .maybeSingle();
  const car = row ? toCar(row as CarRow) : null;
  if (!car) return bad("Pick one of your cars.");
  await supabase.from("cars").update({ last_used_at: new Date().toISOString() }).eq("id", car.id);

  if (minStopEur !== settings.minStopEur) {
    // The plan still uses the new value if it can't be saved.
    await saveMinStop(supabase, user.id, minStopEur, defaultMinStopEur).catch((e) => console.error(e));
    settings.minStopEur = minStopEur;
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: PlanEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
      try {
        const result = await runPlan(
          {
            fromPlaceId: body.fromPlaceId!,
            toPlaceId: body.toPlaceId!,
            fromLabel: label(body.fromLabel),
            toLabel: label(body.toLabel),
            departure,
            rangeKm,
            arrival,
            amountEur,
            car: { name: car.modelName, fuel: car.fuel, tankL: car.tankL, consumption: car.consumption },
          },
          routingProvider(),
          settings,
          send,
          { reader: supabase, writer: supabaseAdmin() },
        );
        send({ type: "result", result });
      } catch (e) {
        console.error("plan failed", e);
        send({ type: "result", result: { kind: "source-down", source: "route" } });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" },
  });
}
