import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Logo } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { listCars } from "@/lib/cars";
import { googleMode } from "@/lib/google";
import { AMOUNT_RANGE, loadSettings, MIN_STOP_RANGE } from "@/lib/settings";
import { supabaseServer } from "@/lib/supabase/server";
import { PlanApp } from "./plan/PlanApp";

export default function PlanPage() {
  return (
    <Suspense
      fallback={
        <main className="flex flex-1 flex-col">
          <header className="flex h-11 items-center px-5 pt-4"><Logo /></header>
          <p className="hint mx-5 mt-6">Loading…</p>
        </main>
      }>
      <Planner />
    </Suspense>
  );
}

async function Planner() {
  await requireUser();
  const cars = await listCars();
  if (cars.length === 0) redirect("/cars");
  const { settings } = await loadSettings(await supabaseServer());
  return <PlanApp cars={cars.map((c) => ({ id: c.id, name: c.modelName, fuel: c.fuel }))} live={googleMode() === "live"} savedMinStopL={settings.minStopL} minStopRange={MIN_STOP_RANGE} amountRange={AMOUNT_RANGE} />;
}
