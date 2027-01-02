"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowRight, ErrorText, Logo, Toggle } from "@/components/ui";
import type { Suggestion } from "@/lib/google/types";
import type { PlanEvent, PlanResult } from "@/lib/planner/run";
import { AddressSearch } from "./AddressSearch";
import { NO_LOCATION, startOf } from "./location";
import { Calculating, type Progress } from "./Calculating";
import { Results } from "./Results";

export type CarOption = { id: string; name: string; fuel: string };

type Props = { cars: CarOption[]; live: boolean };

type View = { kind: "form" } | { kind: "search"; field: "from" | "to" } | { kind: "calculating" } | { kind: "result"; result: PlanResult };

function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function PlanApp({ cars, live }: Props) {
  const [view, setView] = useState<View>({ kind: "form" });
  /** Null = the phone's location. */
  const [from, setFrom] = useState<Suggestion | null>(null);
  const [to, setTo] = useState<Suggestion | null>(null);
  const [carId, setCarId] = useState(cars[0].id);
  const [range, setRange] = useState("");
  const [leaving, setLeaving] = useState<"now" | "later">("now");
  const [when, setWhen] = useState("");
  const [arriveFull, setArriveFull] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress>({});
  const abort = useRef<AbortController | null>(null);

  const car = cars.find((c) => c.id === carId)!;
  const rangeKm = Number(range);
  const ready = to && range !== "" && Number.isFinite(rangeKm) && (leaving === "now" || when !== "");

  async function plan() {
    if (!ready) return;
    setError(null);
    setProgress({});
    setView({ kind: "calculating" });
    const ctrl = new AbortController();
    abort.current = ctrl;
    let start;
    try {
      start = await startOf(from);
    } catch {
      if (ctrl.signal.aborted) return;
      setError(NO_LOCATION);
      setView({ kind: "form" });
      return;
    }
    if (ctrl.signal.aborted) return;
    try {
      const res = await fetch("/api/plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({
          from: start,
          to: { placeId: to!.placeId, label: to!.primary },
          carId,
          rangeKm,
          arriveFull,
          departure: leaving === "now" ? null : new Date(when).toISOString(),
        }),
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? "Planning failed. Try again.");
        setView({ kind: "form" });
        return;
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      let finished = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const e = JSON.parse(buf.slice(0, nl)) as PlanEvent;
          buf = buf.slice(nl + 1);
          if (e.type === "result") {
            finished = true;
            setView({ kind: "result", result: e.result });
          } else setProgress((p) => ({ ...p, [e.type]: e }));
        }
      }
      if (!finished && !ctrl.signal.aborted) setView({ kind: "result", result: { kind: "connection-lost" } });
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setView({ kind: "result", result: { kind: "connection-lost" } });
    }
  }

  function cancel() {
    abort.current?.abort();
    setView({ kind: "form" });
  }

  const header = { from: from?.primary ?? "My location", to: to?.primary ?? "", car: car.name, rangeKm, leaving: leaving === "now" ? null : when };

  if (view.kind === "search") {
    return (
      <AddressSearch field={view.field} live={live} onClose={() => setView({ kind: "form" })}
        onPick={(s) => {
          if (view.field === "from") setFrom(s);
          else setTo(s);
          setView({ kind: "form" });
        }} />
    );
  }
  if (view.kind === "calculating") return <Calculating header={header} progress={progress} onCancel={cancel} />;
  if (view.kind === "result") {
    return <Results header={header} result={view.result} live={live} onBack={() => setView({ kind: "form" })} onRetry={plan} />;
  }

  const place = (field: "from" | "to", value: Suggestion | null) => (
    <div className="mx-5 mt-5 flex flex-col gap-1.5">
      <span className="field-label flex items-center gap-1.5">
        {field === "from" ? (
          <svg width="10" height="12" viewBox="0 0 10 12" fill="none" aria-hidden="true"><circle cx="5" cy="6" r="3.9" stroke="var(--color-ink)" strokeWidth="2.2" /></svg>
        ) : (
          <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true"><path d="M1.5 1h8L7.7 4l1.8 3h-8z" fill="var(--color-green)" /><path d="M1.2 0.5v11.5" stroke="var(--color-ink)" strokeWidth="1.4" /></svg>
        )}
        {field === "from" ? "From" : "To"}
      </span>
      <button type="button" onClick={() => setView({ kind: "search", field })}
        aria-label={value ? `${field === "from" ? "From" : "To"}: ${value.primary}. Change` : field === "from" ? "From: my location. Change" : "Pick destination"}
        className="flex min-h-[52px] flex-col items-start justify-center border-b-[1.5px] border-ink pt-1 pb-1.5 text-left">
        {value ? (
          <>
            <span className="text-lg font-medium">{value.primary}</span>
            <span className="hint">{value.secondary}</span>
          </>
        ) : field === "from" ? (
          <>
            <span className="text-lg font-medium">My location</span>
            <span className="hint">Tap to pick an address instead</span>
          </>
        ) : (
          <span className="text-lg text-muted">Where you’re going</span>
        )}
      </button>
      {field === "from" && value && (
        <button type="button" onClick={() => setFrom(null)} className="flex min-h-11 items-center self-start text-[15px] font-semibold underline">Use my location</button>
      )}
    </div>
  );

  const now = new Date();
  const latest = new Date(now.getTime() + 24 * 3_600_000);

  return (
    <main className="flex flex-1 flex-col">
      <header className="flex items-center justify-between px-5 pt-4">
        <Logo />
        <Link href="/cars" aria-label="Your cars and account" className="btn-outline w-11 px-0">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
          </svg>
        </Link>
      </header>
      <h1 className="mx-5 mt-6 text-[28px] leading-[1.15] font-semibold">Where to?</h1>

      {place("from", from)}
      {place("to", to)}

      <div className="mx-5 mt-5 flex flex-col gap-1.5">
        {cars.length > 1 ? (
          <>
            <label htmlFor="car" className="field-label">Car</label>
            <select id="car" value={carId} onChange={(e) => setCarId(e.target.value)} className="field-input appearance-none">
              {cars.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.fuel}</option>)}
            </select>
          </>
        ) : (
          <>
            <span className="field-label">Car</span>
            <Link href="/cars" className="flex min-h-[52px] items-center justify-between border-b-[1.5px] border-ink text-ink">
              <span className="text-lg font-medium">{car.name} <span className="text-[15px] font-normal text-muted capitalize">· {car.fuel}</span></span>
              <span className="text-[15px] font-semibold underline">Change</span>
            </Link>
          </>
        )}
      </div>

      <div className="mx-5 mt-5 flex flex-col gap-1.5">
        <label htmlFor="range" className="field-label">Range left right now</label>
        <div className="flex min-h-[52px] items-center gap-1.5 border-b-[1.5px] border-ink">
          <input id="range" inputMode="numeric" value={range} onChange={(e) => setRange(e.target.value.replace(/\D/g, "").slice(0, 4))}
            placeholder="350" className="w-[4.5ch] border-0 bg-transparent p-0 font-mono text-lg font-medium outline-none" />
          <span className="text-lg text-muted">km</span>
        </div>
        <span className="hint">From your dashboard, for each trip. Petrol range only.</span>
      </div>

      <div className="mx-5 mt-5 flex flex-col gap-1.5">
        <span className="field-label">Leaving</span>
        <Toggle label="Leaving" value={leaving} onChange={setLeaving} options={[["now", "Now"], ["later", "Pick a time"]]} />
        {leaving === "later" && (
          <input type="datetime-local" aria-label="Departure time" value={when} onChange={(e) => setWhen(e.target.value)}
            min={toLocalInput(now)} max={toLocalInput(latest)} className="field-input mt-2" />
        )}
      </div>

      <div className="mx-5 mt-6 flex flex-col gap-1.5">
        <label className="flex min-h-11 cursor-pointer items-center gap-3">
          <input type="checkbox" checked={arriveFull} onChange={(e) => setArriveFull(e.target.checked)} aria-describedby="arrive-full-hint"
            className="size-[21px] flex-none accent-green" />
          <span className="text-lg font-medium">Arrive with a full tank</span>
        </label>
        <span id="arrive-full-hint" className="hint">We fill up at every stop. Tick this and we add a final stop before you arrive if the tank isn’t full by then.</span>
      </div>

      <div className="mx-5 mt-4"><ErrorText>{error}</ErrorText></div>

      <div className="mt-auto flex flex-col gap-2.5 px-5 pt-4 pb-5">
        <button type="button" onClick={plan} disabled={!ready} className="btn-primary">
          Plan my stops <ArrowRight />
        </button>
        <p className="hint text-center">Stops are in Austria. Trips can start or end abroad.</p>
      </div>
    </main>
  );
}
