import Link from "next/link";
import { Suspense } from "react";
import { BackLink, PageTitle } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { listCars } from "@/lib/cars";
import { signOut } from "../(auth)/actions";
import { deleteCar } from "./actions";
import { CarForm } from "./CarForm";

export default function CarsPage({ searchParams }: PageProps<"/cars">) {
  return (
    <main className="flex flex-1 flex-col">
      <BackLink href="/" label="Back to trip" title="Account" />
      <PageTitle>My cars</PageTitle>
      <Suspense fallback={<p className="hint mx-5 mt-4">Loading your cars…</p>}>
        <Cars searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Cars({ searchParams }: { searchParams: PageProps<"/cars">["searchParams"] }) {
  const user = await requireUser();
  const cars = await listCars();
  const { edit } = await searchParams;
  const editing = typeof edit === "string" ? cars.find((c) => c.id === edit) : undefined;
  const lastUsedId = cars.find((c) => c.last_used_at)?.id;

  return (
    <>
      {cars.length > 0 ? (
        <ul className="mx-5 mt-4 border-t border-line">
          {cars.map((c) => (
            <li key={c.id} className="flex items-center gap-3 border-b border-line py-3">
              <span className={`w-1 flex-none self-stretch rounded-sm ${c.id === lastUsedId ? "bg-green" : "bg-transparent"}`} />
              <div className="flex flex-1 flex-col">
                <strong className="text-[17px] leading-[1.25] font-semibold">{c.modelName}</strong>
                <span className="hint">
                  <span className="capitalize">{c.fuel}</span> · {c.consumption.toFixed(1)} L/100 km,{" "}
                  {c.consumptionSource === "own" ? "your figure" : "typical"}
                  {c.id === lastUsedId && <> · <span className="font-semibold text-green">last used</span></>}
                </span>
              </div>
              <Link href={`/cars?edit=${c.id}`} aria-label={`Edit ${c.modelName}`} className="btn-outline w-11 px-0">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M4 20h4L19 9l-4-4L4 16z" />
                </svg>
              </Link>
              <form action={deleteCar}>
                <input type="hidden" name="id" value={c.id} />
                <button type="submit" aria-label={`Delete ${c.modelName}`} className="btn-outline w-11 px-0">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13" />
                  </svg>
                </button>
              </form>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint mx-5 mt-2">Add the car you drive. We use its tank size and consumption to plan your stops.</p>
      )}

      <CarForm key={editing?.id ?? "new"} car={editing} />

      <div className="mx-5 mb-5 flex items-center justify-between">
        <span className="hint">Signed in as {user.email}</span>
        <form action={signOut}>
          <button type="submit" className="hint font-semibold text-ink underline">Sign out</button>
        </form>
      </div>
    </>
  );
}
