"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowRight, ErrorText, Logo } from "@/components/ui";
import type { Suggestion } from "@/lib/google/types";
import type { PlanEvent, PlanResult } from "@/lib/planner/run";
import type { ArrivalLevel } from "@/lib/planner/types";
import { AddressSearch } from "./AddressSearch";
import { Calculating, type Progress } from "./Calculating";
import { Results } from "./Results";

export type CarOption = { id: string; name: string; fuel: string };

type Range = { min: number; max: number };

type Props = { cars: CarOption[]; live: boolean; savedMinStopL: number; minStopRange: Range; amountRange: Range };

type View = { kind: "form" } | { kind: "search"; field: "from" | "to" } | { kind: "calculating" } | { kind: "result"; result: PlanResult };

function Toggle<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex gap-2">
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
          className={`h-11 flex-1 rounded border-[1.5px] border-ink text-[15px] font-semibold ${value === v ? "bg-ink text-paper" : "bg-transparent text-ink"}`}>
          {text}
        </button>
      ))}
    </div>
  );
}

function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function PlanApp({ cars, live, savedMinStopL, minStopRange, amountRange }: Props) {
  const [view, setView] = useState<View>({ kind: "form" });
  const [from, setFrom] = useState<Suggestion | null>(null);
  const [to, setTo] = useState<Suggestion | null>(null);
  const [carId, setCarId] = useState(cars[0].id);
  const [range, setRange] = useState("");
  const [leaving, setLeaving] = useState<"now" | "later">("now");
  const [when, setWhen] = useState("");
  const [arrival, setArrival] = useState<ArrivalLevel>("none");
  const [fill, setFill] = useState<"full" | "amount">("full");
  const [amount, setAmount] = useState("");
  const [minStop, setMinStop] = useState(String(savedMinStopL));
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress>({});
  const abort = useRef<AbortController | null>(null);

  const car = cars.find((c) => c.id === carId)!;
  const rangeKm = Number(range);
  const minStopL = Number(minStop);
  const minStopOk = minStop !== "" && minStopL >= minStopRange.min && minStopL <= minStopRange.max;
  const ready = from && to && range !== "" && Number.isFinite(rangeKm) && (leaving === "now" || when !== "") && minStopOk && (fill === "full" || (Number(amount) >= amountRange.min && Number(amount) <= amountRange.max));

  async function plan() {
    if (!ready) return;
    setError(null);
    setProgress({});
    setView({ kind: "calculating" });
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const res = await fetch("/api/plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({
          fromPlaceId: from!.placeId,
          toPlaceId: to!.placeId,
          fromLabel: from!.primary,
          toLabel: to!.primary,
          carId,
          rangeKm,
          arrival,
          amountEur: fill === "full" ? null : Number(amount),
          minStopL,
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
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const e = JSON.parse(buf.slice(0, nl)) as PlanEvent;
          buf = buf.slice(nl + 1);
          if (e.type === "result") setView({ kind: "result", result: e.result });
          else setProgress((p) => ({ ...p, [e.type]: e }));
        }
      }
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setView({ kind: "result", result: { kind: "source-down", source: "route" } });
    }
  }

  function cancel() {
    abort.current?.abort();
    setView({ kind: "form" });
  }

  const header = { from: from?.primary ?? "", to: to?.primary ?? "", car: car.name, rangeKm, leaving: leaving === "now" ? null : when };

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
      <span className="field-label">{field === "from" ? "From" : "To"}</span>
      <button type="button" onClick={() => setView({ kind: "search", field })}
        aria-label={value ? `${field === "from" ? "From" : "To"}: ${value.primary}. Change` : `Pick ${field === "from" ? "start" : "destination"}`}
        className="flex min-h-[52px] flex-col items-start justify-center border-b-[1.5px] border-ink pt-1 pb-1.5 text-left">
        {value ? (
          <>
            <span className="text-lg font-medium">{value.primary}</span>
            <span className="hint">{value.secondary}</span>
          </>
        ) : (
          <span className="text-lg text-muted">{field === "from" ? "Where you start" : "Where you’re going"}</span>
        )}
      </button>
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

      <div className="mx-5 mt-5 flex flex-col gap-1.5">
        <span className="field-label">Arrive with</span>
        <Toggle label="Arrive with" value={arrival} onChange={setArrival} options={[["none", "Any amount"], ["half", "Half tank"], ["full", "Full tank"]]} />
      </div>

      <div className="mx-5 mt-5 flex flex-col gap-1.5">
        <span className="field-label">At the pump</span>
        <Toggle label="At the pump" value={fill} onChange={setFill} options={[["full", "Fill up"], ["amount", "Fixed amount"]]} />
        {fill === "amount" && (
          <>
            <div className="mt-2 flex min-h-[52px] items-center gap-1.5 border-b-[1.5px] border-ink">
              <span className="text-lg text-muted">€</span>
              <input inputMode="numeric" aria-label="Euros per stop" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").slice(0, 3))}
                placeholder="40" className="w-[4.5ch] border-0 bg-transparent p-0 font-mono text-lg font-medium outline-none" />
              <span className="text-lg text-muted">per stop</span>
            </div>
            <span className="hint">€{amountRange.min} to €{amountRange.max}.</span>
          </>
        )}
      </div>

      <div className="mx-5 mt-5 flex flex-col gap-1.5">
        <label htmlFor="min-stop" className="field-label">Smallest stop worth making</label>
        <div className="flex min-h-[52px] items-center gap-1.5 border-b-[1.5px] border-ink">
          <input id="min-stop" inputMode="numeric" value={minStop} onChange={(e) => setMinStop(e.target.value.replace(/\D/g, "").slice(0, 2))}
            className="w-[4.5ch] border-0 bg-transparent p-0 font-mono text-lg font-medium outline-none" />
          <span className="text-lg text-muted">litres</span>
        </div>
        <span className="hint">{minStopRange.min} to {minStopRange.max} L. We skip smaller stops where we can, and save your choice to your account.</span>
      </div>

      <div className="mx-5 mt-4"><ErrorText>{error}</ErrorText></div>

      <div className="mt-auto flex flex-col gap-2.5 px-5 pt-4 pb-5">
        <button type="button" onClick={plan} disabled={!ready} className="btn-primary">
          Plan my stops <ArrowRight />
        </button>
        <p className="hint text-center">Stops are in Austria. Trips can start, end or pass through Germany.</p>
      </div>
    </main>
  );
}
