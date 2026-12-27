import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Logo } from "@/components/ui";
import { currentUser } from "@/lib/auth";
import { listCars } from "@/lib/cars";
import { googleMode } from "@/lib/google";
import { PlanApp } from "./plan/PlanApp";
import { QuickApp } from "./quick/QuickApp";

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
  if (!(await currentUser())) return <QuickApp live={googleMode() === "live"} />;
  const cars = await listCars();
  if (cars.length === 0) redirect("/cars");
  return <PlanApp cars={cars.map((c) => ({ id: c.id, name: c.modelName, fuel: c.fuel }))} live={googleMode() === "live"} />;
}
