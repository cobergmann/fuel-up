import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Logo } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { listCars } from "@/lib/cars";

export default function PlanPage() {
  return (
    <main className="flex flex-1 flex-col">
      <header className="flex h-11 items-center justify-between px-5 pt-4">
        <Logo />
        <Link href="/cars" className="text-sm font-semibold">Account</Link>
      </header>
      <h1 className="mx-5 mt-6 text-[28px] leading-[1.15] font-semibold">Where to?</h1>
      <Suspense fallback={<p className="hint mx-5 mt-4">Loading…</p>}>
        <PlanForm />
      </Suspense>
    </main>
  );
}

async function PlanForm() {
  await requireUser();
  const cars = await listCars();
  if (cars.length === 0) redirect("/cars");
  const car = cars[0];
  return (
    <div className="mx-5 mt-4 flex flex-col gap-2">
      <span className="field-label">Car</span>
      <p className="text-lg font-medium">
        {car.modelName} <span className="text-muted capitalize">· {car.fuel}</span>
      </p>
      <p className="hint mt-4">Trip planning is the next step of the build.</p>
    </div>
  );
}
