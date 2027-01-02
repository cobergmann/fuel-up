"use client";

import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { ArrowRight, ErrorText, Logo, Toggle } from "@/components/ui";
import type { Suggestion } from "@/lib/google/types";
import type { QuickResult } from "@/lib/planner/quick";
import type { FuelType } from "@/lib/vehicles";
import { AddressSearch } from "../plan/AddressSearch";
import { clock, perLitre } from "../plan/format";
import { MapsButton, Outcome, Warn } from "../plan/Results";

type View = { kind: "form" } | { kind: "search"; field: "from" | "to" } | { kind: "finding" } | { kind: "result"; result: QuickResult };

function locate(): Promise<{ lat: number; lng: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error());
    navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }), reject, {
      enableHighAccuracy: true,
      timeout: 15_000,
      maximumAge: 60_000,
    });
  });
}

/** For visitors without an account: where to fill up on the way, from the range left alone. */
export function QuickApp({ live }: { live: boolean }) {
  const [view, setView] = useState<View>({ kind: "form" });
  /** Null = the phone's location. */
  const [from, setFrom] = useState<Suggestion | null>(null);
  const [to, setTo] = useState<Suggestion | null>(null);
  const [range, setRange] = useState("");
  const [fuel, setFuel] = useState<FuelType | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  const ready = to && Number(range) > 0 && fuel;

  async function find() {
    if (!ready) return;
    const ctrl = new AbortController();
    abort.current = ctrl;
    const fail = (message: string) => {
      if (ctrl.signal.aborted) return;
      setError(message);
      setView({ kind: "form" });
    };
    setError(null);
    setView({ kind: "finding" });

    let start;
    try {
      start = from ? { placeId: from.placeId, label: from.primary } : await locate();
    } catch {
      return fail("We couldn’t get your location. Allow it in your browser, or tap “My location” and pick a start address.");
    }
    if (ctrl.signal.aborted) return;
    try {
      const res = await fetch("/api/quick", {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({ from: start, to: { placeId: to!.placeId, label: to!.primary }, rangeKm: Number(range), fuel }),
      });
      const data = await res.json();
      if (!res.ok) return fail(data.error ?? "The search failed. Try again.");
      if (!ctrl.signal.aborted) setView({ kind: "result", result: data });
    } catch {
      fail("The connection dropped before we had an answer. Try again.");
    }
  }

  function back() {
    abort.current?.abort();
    setView({ kind: "form" });
  }

  if (view.kind === "search") {
    return (
      <AddressSearch field={view.field} live={live} onClose={back} hint="Pick one from the list." europe
        onPick={(s) => {
          if (view.field === "from") setFrom(s);
          else setTo(s);
          setView({ kind: "form" });
        }} />
    );
  }

  if (view.kind === "finding") {
    return (
      <main className="flex flex-1 flex-col">
        <Header />
        <div role="status" className="mx-5 mt-6 flex flex-col gap-2">
          <h1 className="text-[28px] leading-[1.15] font-semibold">Finding your station</h1>
          <p className="text-sm leading-[1.4] text-muted">Checking today’s prices along your route. This can take up to a minute.</p>
          <div className="mt-4 h-2 animate-pulse rounded bg-green motion-reduce:animate-none" />
        </div>
        <div className="mt-auto px-5 pt-4 pb-5">
          <button type="button" onClick={back} className="btn-outline h-14 w-full text-[17px]">Cancel</button>
        </div>
      </main>
    );
  }

  if (view.kind === "result") {
    return (
      <main className="flex flex-1 flex-col">
        <Header />
        <QuickResultView result={view.result} live={live} />
        <div className="mt-auto flex flex-col gap-3 px-5 pt-6 pb-5">
          <button type="button" onClick={back} className="btn-outline h-14 w-full text-[17px]">New search</button>
          <AccountHint />
        </div>
      </main>
    );
  }

  const row = "flex min-h-[52px] w-full flex-col items-start justify-center border-b-[1.5px] border-ink pt-1 pb-1.5 text-left";
  return (
    <main className="flex flex-1 flex-col">
      <Header />
      <h1 className="mx-5 mt-6 text-[28px] leading-[1.15] font-semibold">Find the cheapest station on your way</h1>

      <div className="mx-5 mt-5 flex flex-col gap-1.5">
        <span className="field-label">From</span>
        <button type="button" onClick={() => setView({ kind: "search", field: "from" })} aria-label={`From: ${from?.primary ?? "my location"}. Change`} className={row}>
          <span className="text-lg font-medium">{from?.primary ?? "My location"}</span>
          <span className="hint">{from?.secondary ?? "Tap to pick an address instead"}</span>
        </button>
        {from && (
          <button type="button" onClick={() => setFrom(null)} className="flex min-h-11 items-center self-start text-[15px] font-semibold underline">Use my location</button>
        )}
      </div>

      <div className="mx-5 mt-5 flex flex-col gap-1.5">
        <span className="field-label">To</span>
        <button type="button" onClick={() => setView({ kind: "search", field: "to" })} aria-label={to ? `To: ${to.primary}. Change` : "Pick destination"} className={row}>
          <span className={`text-lg ${to ? "font-medium" : "text-muted"}`}>{to?.primary ?? "Where you’re going"}</span>
          {to && <span className="hint">{to.secondary}</span>}
        </button>
      </div>

      <div className="mx-5 mt-5 flex flex-col gap-1.5">
        <label htmlFor="range" className="field-label">Range left right now</label>
        <div className="flex min-h-[52px] items-center gap-1.5 border-b-[1.5px] border-ink">
          <input id="range" inputMode="numeric" autoComplete="off" value={range} onChange={(e) => setRange(e.target.value.replace(/\D/g, "").slice(0, 4))}
            placeholder="350" className="w-[4.5ch] border-0 bg-transparent p-0 font-mono text-lg font-medium outline-none" />
          <span className="text-lg text-muted">km</span>
        </div>
        <span className="hint">The km figure on your dashboard.</span>
      </div>

      <div className="mx-5 mt-5 flex flex-col gap-1.5">
        <span className="field-label">Fuel</span>
        <Toggle label="Fuel" value={fuel} onChange={setFuel} options={[["petrol", "Petrol"], ["diesel", "Diesel"]]} />
      </div>

      <div className="mx-5 mt-4"><ErrorText>{error}</ErrorText></div>

      <div className="mt-auto flex flex-col gap-2.5 px-5 pt-4 pb-5">
        <button type="button" onClick={find} disabled={!ready} className="btn-primary">Find my station <ArrowRight /></button>
        <p className="hint text-center">Stations are in Austria. Trips can start or end abroad. We don’t store your location or trip.</p>
        <AccountHint />
      </div>
    </main>
  );
}

function Header() {
  return (
    <header className="flex items-center justify-between px-5 pt-4">
      <Logo />
      <Link href="/signin" className="btn-outline">Sign in</Link>
    </header>
  );
}

function AccountHint() {
  return (
    <p className="hint text-center">
      Want your savings in euros, or several stops? <Link href="/signup" className="font-semibold text-ink underline">Create an account</Link>
    </p>
  );
}

const minutes = (min: number) => (min < 1 ? "<1" : `${Math.round(min)}`);

function QuickResultView({ result, live }: { result: QuickResult; live: boolean }) {
  switch (result.kind) {
    case "station": {
      const { station: s, cheaper } = result;
      return (
        <>
          <h1 className="mx-5 mt-6 text-[28px] leading-[1.15] font-semibold">Fill up here</h1>
          {result.arriveRangeKm !== null && (
            <p className="mx-5 mt-2 text-sm leading-[1.4]">Your tank lasts without a stop: you’d arrive with about {result.arriveRangeKm} km of range left.</p>
          )}
          <article className="mx-5 mt-5 overflow-hidden rounded-md border border-green bg-white ring-1 ring-green">
            <div className="flex flex-col gap-0.5 border-b border-line px-4 py-3">
              <span className="text-[19px] leading-[1.25] font-semibold">{s.name}</span>
              <span className="hint">{s.address}</span>
            </div>
            <dl className="grid grid-cols-3 divide-x divide-line border-b border-line">
              <Fact label="Per litre">{perLitre(s.price)}</Fact>
              <Fact label="Detour">{minutes(s.detourMin)} min</Fact>
              <Fact label="In">{s.atKm} km</Fact>
            </dl>
            <p className="hint mx-4 mt-3">You get there at about {clock(s.eta)}.</p>
            {cheaper && (
              <p className="hint mx-4 mt-1">{cheaper.name} is cheaper at {perLitre(cheaper.price)}, but adds {minutes(cheaper.detourMin)} min of driving. We don’t think that’s worth it.</p>
            )}
            {s.belowReserveKm !== null && <Warn>You get here with only about {s.belowReserveKm} km of range left. We found no better station before that.</Warn>}
            {s.longDetour && <Warn>This detour is longer than the {result.maxDetourMin} minutes we normally accept. We found no closer station.</Warn>}
            {s.mightBeClosed && s.closesAt && <Warn>Closes {clock(s.closesAt)}. Might be shut when you arrive.</Warn>}
            {s.mayRise && <Warn>Price may rise before you get there</Warn>}
            <MapsButton href={s.mapsUrl} primary />
          </article>
          {result.abroadKm > 0 && <p className="hint mx-5 mt-3">About {result.abroadKm} km of this trip are outside Austria. We only have Austrian prices, so we can’t tell if fuel is cheaper there.</p>}
          <p className="mx-5 mt-3 text-xs leading-[1.45] text-muted">
            Prices: E-Control, checked {clock(result.pricesCheckedAt)}. Driving times: {live ? <span translate="no">Google Maps</span> : "estimated (dev mode, not Google)"}.
          </p>
        </>
      );
    }
    case "no-station":
      return (
        <Outcome title={{ none: "No station with a price within your range", closed: "Stations within your range will be closed", detour: "No station close enough to your route" }[result.reason]}>
          {result.arriveRangeKm !== null
            ? `Your tank lasts without a stop: you’d arrive with about ${result.arriveRangeKm} km of range left.`
            : "If you can, refuel before you set off."}
          {result.abroadKm > 0 && " Part of this trip is outside Austria, and we only have Austrian prices."}
        </Outcome>
      );
    case "austria-out-of-reach": {
      const lasts = result.arriveRangeKm !== null && ` Your tank lasts without a stop: you’d arrive with about ${result.arriveRangeKm} km of range left.`;
      return result.atKm === null ? (
        <Outcome title="This trip doesn’t go through Austria">We only have Austrian fuel prices, so we can’t suggest a station on this route.{lasts}</Outcome>
      ) : (
        <Outcome title="Your range doesn’t reach Austria">You’d get to Austria after about {result.atKm} km. We only have Austrian fuel prices, so refuel before then and search again with your new range.</Outcome>
      );
    }
    case "no-route":
      return <Outcome title="No route found">We found no way to drive from your start to your destination.</Outcome>;
    case "source-down":
      return <Outcome title={result.source === "prices" ? "Fuel prices aren’t coming through" : "Route planning is unavailable"}>Try again in a few minutes.</Outcome>;
    case "no-prices":
      return <Outcome title="No fuel prices for this trip right now">E-Control, our price source, isn’t giving us a usable price for any station along your route.</Outcome>;
    case "timeout":
      return <Outcome title="This took longer than usual">We had no answer within a minute. Try again.</Outcome>;
    case "failed":
      return <Outcome title="We couldn’t search this trip">Something went wrong on our side. The error is in our logs under reference <span className="font-mono font-semibold text-ink">{result.reference}</span>.</Outcome>;
  }
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 px-4 py-3">
      <dt className="field-label">{label}</dt>
      <dd className="font-mono text-lg leading-[1.3] font-semibold">{children}</dd>
    </div>
  );
}
