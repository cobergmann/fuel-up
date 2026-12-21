"use client";

import { shortPlace } from "./format";

export type HeaderInfo = { from: string; to: string; car: string; rangeKm: number; leaving: string | null };

export function TripHeader({ info, onBack }: { info: HeaderInfo; onBack?: () => void }) {
  const leaving = info.leaving
    ? `leaving ${new Date(info.leaving).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
    : "leaving now";
  return (
    <header className="flex items-center gap-3 px-5 pt-4">
      {onBack && (
        <button type="button" onClick={onBack} aria-label="Back to trip" className="btn-outline w-11 flex-none px-0">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <path d="M19 12H5M11 6l-6 6 6 6" />
          </svg>
        </button>
      )}
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-base font-semibold">{shortPlace(info.from)} → {shortPlace(info.to)}</span>
        <span className="hint">{info.car} · {info.rangeKm} km · {leaving}</span>
      </div>
    </header>
  );
}
