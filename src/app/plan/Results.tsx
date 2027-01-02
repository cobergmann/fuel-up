"use client";

import type { ReactNode } from "react";
import type { NoStationReason, PlanResult, PlanView, RulesView } from "@/lib/planner/run";
import { MIN_TOP_UP_L } from "@/lib/planner/plan";
import { clock, euro, litres, perLitre } from "./format";
import { TripHeader, type HeaderInfo } from "./TripHeader";

type Props = { header: HeaderInfo; result: PlanResult; live: boolean; onBack: () => void; onRetry: () => void };

const NO_STATION: Record<NoStationReason, { title: string; why: (r: RulesView) => string }> = {
  none: { title: "No station with a price within your range", why: () => "E-Control shows no price for any station you can reach on this route." },
  closed: { title: "Stations within your range will be closed", why: () => "Every station with a price that you can reach is closed when you’d get there." },
  detour: { title: "No station close enough to your route", why: (r) => `There are open stations within your range, but we found none we can fit in: they add more than ${r.maxDetourMin} minutes of driving, or leave too little fuel to go on.` },
  "too-far": { title: "We can’t fit in enough fuel stops", why: (r) => `Even with ${r.maxStops} stops, you’d arrive with less than ${r.safetyReserveKm} km of range left.` },
};

const WORDS = ["No", "One", "Two", "Three", "Four"];

export function Warn({ children }: { children: ReactNode }) {
  return (
    <div className="mx-4 mt-3 flex items-center gap-2 rounded bg-warn px-2.5 py-2 text-[13px] font-semibold">
      <svg className="flex-none" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M12 3l10 18H2zM12 10v5M12 18v.5" /></svg>
      {children}
    </div>
  );
}

export function MapsButton({ href, primary }: { href: string; primary: boolean }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer"
      className={`mx-4 mt-3 mb-4 flex h-11 items-center justify-between rounded border-[1.5px] px-3.5 text-[15px] font-semibold ${
        primary ? "border-green bg-green text-white hover:text-white" : "border-ink bg-transparent text-ink"
      }`}>
      Open in Google Maps
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6" /></svg>
    </a>
  );
}

function PlanCard({ plan, best, live, rules, fullWithinKm }: { rules: RulesView; plan: PlanView; best: boolean; live: boolean; /** Set when the driver wants a full tank on arrival. */ fullWithinKm: number | null }) {
  return (
    <article className={`overflow-hidden rounded-md border bg-white ${best ? "border-green ring-1 ring-green" : "border-line-strong"}`}>
      <div className="flex items-stretch border-b border-line">
        <div className="flex flex-1 flex-col gap-0.5 px-4 py-3">
          <span className="field-label">{plan.tag}</span>
          {plan.saved === null ? (
            <span className="flex items-baseline gap-1.5">
              <span className="font-mono text-[28px] leading-[1.1] font-semibold">{euro(plan.cost)}</span>
              <span className="text-[15px] font-medium">for {litres(plan.litres)}</span>
            </span>
          ) : <span className={`flex items-baseline gap-1.5 ${best && plan.saved >= 0 ? "text-green" : ""}`}>
            <span className="font-mono text-[28px] leading-[1.1] font-semibold">{euro(Math.abs(plan.saved))}</span>
            <span className="text-[15px] font-medium">{plan.saved < 0 ? "more than usual" : "saved"}</span>
          </span>}
        </div>
        <div className="flex w-24 flex-col items-center justify-center gap-0.5 border-l border-line py-3">
          <span className="field-label">Detour</span>
          <span className="font-mono text-lg leading-[1.3] font-semibold">{plan.minutesAdded < 1 ? "<1" : `+${Math.round(plan.minutesAdded)}`} min</span>
          <span className="text-[10px] text-muted" translate="no">{live ? "Google Maps" : "estimate"}</span>
        </div>
      </div>
      {plan.stops.map((s, i) => (
        <div key={i} className={i ? "border-t border-line" : ""}>
          <div className="flex flex-col px-4 pt-3">
            <span className="text-[17px] leading-[1.25] font-semibold">{s.name}</span>
            <span className="hint">{s.address}</span>
            <div className="mt-2.5 grid grid-cols-[1.3fr_0.8fr_1fr_1fr] font-mono text-[13px]">
              <span><strong className="font-semibold">{perLitre(s.price)}</strong>/L</span>
              <span>{litres(s.litres)}</span>
              <span>{euro(s.cost)}</span>
              <span className="text-right">at {clock(s.eta)}</span>
            </div>
          </div>
          {s.topUp && plan.stops[i + 1] && (
            <p className="mx-4 mt-2 text-[13px] leading-[1.4] font-semibold">Top up only: enough to reach {plan.stops[i + 1].name}, where you fill up for less.</p>
          )}
          {s.belowReserveKm !== null && (
            <Warn>You get here with about {s.belowReserveKm} km of range left, less than the {rules.safetyReserveKm} km we normally keep in reserve. We found no better stop before that.</Warn>
          )}
          {s.longDetour && <Warn>This detour is longer than the {rules.maxDetourMin} minutes we normally accept. We found no closer stop that works.</Warn>}
          {s.mightBeClosed && s.closesAt && <Warn>Closes {clock(s.closesAt)}. Might be shut when you arrive.</Warn>}
          {s.mayRise && <Warn>Price may rise before you get there</Warn>}
        </div>
      ))}
      {fullWithinKm !== null && plan.lastStopKm > fullWithinKm && (
        <Warn>We found no usable station within {fullWithinKm} km of your destination. You drive about {plan.lastStopKm} km after the last stop.</Warn>
      )}
      {plan.stops.length > 1 && plan.saved !== null && <p className="hint mx-4 mt-2">Total {euro(plan.cost)} for {litres(plan.litres)}</p>}
      <MapsButton href={plan.mapsUrl} primary={best} />
    </article>
  );
}

function HowWeChose({ rules: r }: { rules: RulesView }) {
  return (
    <details className="mx-5 mt-4 text-[13px] leading-[1.45] text-muted">
      <summary className="cursor-pointer py-2 font-semibold text-ink">How we choose stops</summary>
      <ul className="flex list-disc flex-col gap-1 pl-4">
        <li>We fill the tank at every stop. If a cheaper station comes after a dearer one, we may add one more plan: buy just enough to reach the cheaper one with your reserve intact (at least {MIN_TOP_UP_L} L), then fill up there.</li>
        <li>If you want to arrive with a full tank, we look for the last stop within {r.fullTankWithinKm} km of your destination, and suggest it even if it saves nothing.</li>
        <li>An extra stop has to save you €{r.extraStopEur} more, on the same litres. We plan {r.maxStops} at most.</li>
        <li>We keep {r.safetyReserveKm} km of range in reserve. We only use some of it to reach a station when no other plan works, and tell you when we do.</li>
        <li>A single stop adds up to {r.maxDetourMin} minutes of driving, or more if you’d have no stop otherwise. Any other plan has to save at least €{r.minPlanGapEur}.</li>
      </ul>
      <p className="mt-2">These limits are our own judgement, not statistics.</p>
    </details>
  );
}

export function Outcome({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <section className="mx-5 mt-6 flex flex-col gap-3 rounded-md border border-line-strong bg-white p-4">
      <div className="flex flex-col gap-1">
        <strong className="text-[17px] font-semibold">{title}</strong>
        {children && <span className="text-sm leading-[1.4] text-muted">{children}</span>}
      </div>
      {action}
    </section>
  );
}

export function AustriaOutOfReach({ atKm, arriveRangeKm, action }: { atKm: number | null; arriveRangeKm: number | null; action?: ReactNode }) {
  return atKm === null ? (
    <Outcome title="This trip doesn’t go through Austria" action={action}>
      We only have Austrian fuel prices, so we can’t suggest a station on this route.
      {arriveRangeKm !== null && ` Without a stop, you’d arrive with about ${arriveRangeKm} km of range left.`}
    </Outcome>
  ) : (
    <Outcome title="Your range doesn’t reach Austria" action={action}>
      You’d get to Austria after about {atKm} km. We only have Austrian fuel prices, so refuel before then and search again with your new range.
    </Outcome>
  );
}

export function NoRoute({ action }: { action?: ReactNode }) {
  return <Outcome title="No route found" action={action}>We found no way to drive from your start to your destination.</Outcome>;
}

export function Results({ header, result, live, onBack, onRetry }: Props) {
  const retry = <button type="button" onClick={onRetry} className="btn-outline h-11">Try again</button>;
  const change = <button type="button" onClick={onBack} className="btn-outline h-11">Change trip</button>;

  let body: ReactNode;
  switch (result.kind) {
    case "austria-out-of-reach":
      body = <AustriaOutOfReach atKm={result.atKm} arriveRangeKm={result.arriveRangeKm} action={change} />;
      break;
    case "no-route":
      body = <NoRoute action={change} />;
      break;
    case "no-stop":
      body = (
        <Outcome title="No stop needed">
          You arrive with about <span className="font-mono font-semibold text-ink">{result.arriveRangeKm}</span> km of range left.
          {result.noFinalStation && (result.trip.abroadKm > 0
            ? " We found no Austrian station to fill up at on your way, and we don’t have prices outside Austria, so we can’t suggest a final stop."
            : " We found no open station with a price to fill up at before you arrive, so we can’t suggest a final stop.")}
        </Outcome>
      );
      break;
    case "dry-abroad":
      body = (
        <Outcome title="You’d need to refuel outside Austria" action={change}>
          About <span className="font-mono font-semibold text-ink">{result.atKm}</span> km into the trip you’d be down to your last{" "}
          <span className="font-mono font-semibold text-ink">{result.reserveKm}</span> km of range, before the next Austrian station or your destination. We only have Austrian prices, so we can’t plan this one.
        </Outcome>
      );
      break;
    case "no-saving":
      body = (
        <>
        <Outcome title="No stop worth a detour">
          No station on your way saves you €{result.rules.minPlanGapEur} or more. Stop as usual once the fuel warning comes on. Here that’s{" "}
          <strong className="font-semibold text-ink">{result.baseline.name}</strong> at about{" "}
          <span className="font-mono font-semibold text-ink">{perLitre(result.baseline.price)}/L</span>
          {result.baseline.estimated && " (estimated: it doesn’t publish its price)"}.
        </Outcome>
        <HowWeChose rules={result.rules} />
        </>
      );
      break;
    case "no-station":
      body = (
        <Outcome title={NO_STATION[result.reason].title}
          action={result.nearest && <a href={result.nearest.mapsUrl} target="_blank" rel="noopener noreferrer" className="btn-outline h-11">Open in Google Maps</a>}>
          {NO_STATION[result.reason].why(result.rules)}{" "}
          {result.arriveRangeKm !== null && <>Without a stop you’d arrive with about <span className="font-mono font-semibold text-ink">{result.arriveRangeKm}</span> km of range left. </>}
          {result.nearest
            ? <>The next open station on your route is {result.nearest.name}, about <span className="font-mono font-semibold text-ink">{result.nearest.km}</span> km from your start.</>
            : result.reason !== "too-far" && "If you can, refuel before you set off."}
        </Outcome>
      );
      break;
    case "source-down":
      body = (
        <Outcome title={result.source === "prices" ? "Fuel prices aren’t coming through" : "Route planning is unavailable"} action={retry}>
          Try again in a few minutes.
        </Outcome>
      );
      break;
    case "no-prices":
      body = (
        <Outcome title="No fuel prices for this trip right now" action={change}>
          E-Control, our price source, isn’t giving us a usable price for any station along your route, so we can’t compare them. That’s not caused by your trip details, and we can’t say when prices will be back.{" "}
          {result.tankLasts ? "Your tank lasts to your destination without a stop." : "You’ll need fuel on the way, so plan a stop at a station you know."}
        </Outcome>
      );
      break;
    case "failed":
      body = (
        <Outcome title="We couldn’t plan this trip" action={change}>
          Something went wrong on our side, not with what you entered. Trying the same trip again probably won’t help until we’ve fixed it. The error is in our logs under reference{" "}
          <span className="font-mono font-semibold text-ink">{result.reference}</span>.
        </Outcome>
      );
      break;
    case "connection-lost":
      body = (
        <Outcome title="The connection dropped" action={retry}>
          It was lost before your plan was ready. Check your internet connection and try again.
        </Outcome>
      );
      break;
    case "timeout":
      body = <Outcome title="This took longer than usual" action={retry}>No plan finished within a minute. Try again.</Outcome>;
      break;
    case "plans": {
      const n = result.plans.length;
      body = (
        <>
          <h2 className="mx-5 mt-6 text-[28px] leading-[1.15] font-semibold">{n === 1 ? "Your best stop" : `${WORDS[n] ?? n} ways to fuel up`}</h2>
          {result.baseline && (
            <>
              <p className="mx-5 mt-2 text-sm leading-[1.4]">
                Savings against what you’d normally do: wait for the fuel warning, then stop at the next station. Here that’s{" "}
                <strong className="font-semibold">{result.baseline.name}</strong> at about{" "}
                <span className="font-mono font-semibold">{perLitre(result.baseline.price)}/L</span>{result.baseline.estimated && "*"}.
              </p>
              {result.baseline.estimated && <p className="hint mx-5 mt-1">
                * Estimate. {result.baseline.german ? "Germany’s average price, from the EU Weekly Oil Bulletin." : "This station doesn’t publish its price."}
              </p>}
            </>
          )}
          {result.usualStopUnpriced && (
            <p className="mx-5 mt-2 text-sm leading-[1.4]">We can’t show a saving: waiting for the fuel warning would mean refuelling outside Austria, where we don’t know the price.</p>
          )}
          {result.trip.abroadKm > 0 && (
            <p className={`mx-5 mt-3 text-[13px] leading-[1.4] ${result.germanyCheaper ? "rounded bg-warn px-3 py-2 font-medium" : "text-muted"}`}>
              About {result.trip.abroadKm} km of this trip are outside Austria. We only suggest Austrian stations, and make sure the tank lasts.
              {result.trip.abroadKm > result.trip.germanyKm && " Fuel may be cheaper abroad, but we can’t check that for every country."}
              {result.germanyCheaper && " Right now fuel is cheaper on average in Germany, so filling up there may cost less."}
            </p>
          )}
          {result.departureNotice && (
            <p className="mx-5 mt-3 rounded bg-warn px-3 py-2 text-[13px] leading-[1.4] font-medium">
              Prices shown are as of now. Stations may raise prices only once a day, at 12:00, but may lower them at any time. Results are most reliable if you leave now.
            </p>
          )}
          <div className="mx-5 mt-5 flex flex-col gap-3">
            {result.plans.map((p, i) => <PlanCard key={i} plan={p} best={i === 0} live={live} rules={result.rules} fullWithinKm={result.trip.arriveFull ? result.rules.fullTankWithinKm : null} />)}
          </div>
          <HowWeChose rules={result.rules} />
          <p className="mx-5 mt-4 mb-5 text-xs leading-[1.45] text-muted">
            Prices: E-Control, checked {clock(result.pricesCheckedAt)}. Driving times:{" "}
            {live ? <span translate="no">Google Maps</span> : "estimated (dev mode, not Google)"}.
          </p>
        </>
      );
      break;
    }
  }

  return (
    <main className="flex flex-1 flex-col">
      <TripHeader info={header} onBack={onBack} />
      {body}
    </main>
  );
}
