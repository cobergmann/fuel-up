"use client";

import type { PlanEvent } from "@/lib/planner/run";
import { TripHeader, type HeaderInfo } from "./TripHeader";

export type Progress = Partial<{ [K in PlanEvent["type"]]: Extract<PlanEvent, { type: K }> }>;

type Step = { label: string; detail?: string; state: "done" | "active" | "todo" };

function Dot({ state }: { state: Step["state"] }) {
  if (state === "done")
    return (
      <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-green">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
      </span>
    );
  if (state === "active")
    return (
      <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full border-2 border-green">
        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-green motion-reduce:animate-none" />
      </span>
    );
  return <span className="h-6 w-6 flex-none rounded-full border-2 border-line-strong" />;
}

export function Calculating({ header, progress, onCancel }: { header: HeaderInfo; progress: Progress; onCancel: () => void }) {
  const { route, need, prices, detours, comparing } = progress;
  const at = (done: boolean, started: boolean): Step["state"] => (done ? "done" : started ? "active" : "todo");

  const steps: Step[] = [
    { label: route ? "Route found" : "Finding route", detail: route ? `${route.distanceKm} km${route.abroadKm ? `, ${route.abroadKm} km of it outside Austria` : ", all within Austria"}` : undefined, state: at(!!route, true) },
    {
      label: need ? (need.stopNeeded ? "Fuel needed" : "No stop needed") : "Working out fuel",
      detail: need ? `About ${need.litresNow} L in the tank${need.stopNeeded ? `, ${need.litresNeeded} L more needed` : ""}` : undefined,
      state: at(!!need, !!route),
    },
    {
      label: "Checking prices",
      detail: prices ? `${prices.done} of ${prices.total} spots along the route` : undefined,
      state: at(!!detours, !!prices),
    },
    { label: "Measuring detours", detail: detours ? `${detours.stations} stations near the route` : undefined, state: at(!!comparing, !!detours) },
    { label: "Comparing plans", state: at(false, !!comparing) },
  ];

  const pct = prices ? Math.round(20 + 60 * (prices.done / Math.max(prices.total, 1))) + (detours ? 10 : 0) + (comparing ? 5 : 0) : route ? 10 : 3;

  return (
    <main className="flex flex-1 flex-col">
      <TripHeader info={header} />
      <h1 className="mx-5 mt-6 text-[28px] leading-[1.15] font-semibold">Finding your cheapest stops</h1>
      <p className="mx-5 mt-2 text-sm leading-[1.4] text-muted">Up to a minute. Every station you can reach gets checked, not just the nearest.</p>
      <div role="progressbar" aria-label="Progress" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="mx-5 mt-6 h-2 overflow-hidden rounded bg-line">
        <div className="h-full bg-green transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${pct}%` }} />
      </div>
      <ol className="mx-5 mt-6 flex flex-col gap-4" aria-live="polite">
        {steps.map((s) => (
          <li key={s.label} className="flex items-start gap-3">
            <Dot state={s.state} />
            <div className="flex flex-col">
              <span className={`text-[17px] font-semibold ${s.state === "todo" ? "text-muted" : ""}`}>{s.label}</span>
              {s.detail && <span className="hint">{s.detail}</span>}
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-auto px-5 pt-4 pb-5">
        <button type="button" onClick={onCancel} className="btn-outline h-14 w-full text-[17px]">Cancel</button>
      </div>
    </main>
  );
}
