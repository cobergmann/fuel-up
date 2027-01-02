"use client";

import { useEffect, useRef, useState } from "react";
import type { Suggestion } from "@/lib/google/types";

type Props = {
  field: "from" | "to";
  live: boolean;
  onPick: (s: Suggestion) => void;
  onClose: () => void;
  hint?: string;
  /** Also offers places in the countries around Austria and Germany. */
  europe?: boolean;
};

/** Full-screen address search. Only a picked suggestion can be used, so every address is valid. */
export function AddressSearch({ field, live, onPick, onClose, hint = "Pick one from the list. Planning unlocks once start and destination are both set.", europe = false }: Props) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Suggestion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const session = useRef(crypto.randomUUID());
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  useEffect(() => {
    if (q.trim().length < 3) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/places?q=${encodeURIComponent(q)}&session=${session.current}`, { signal: ctrl.signal });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        setItems(data.suggestions);
        setActive(0);
        setError(null);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError((e as Error).message || "Address search is unavailable.");
      }
    }, 300);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  const shown = q.trim().length < 3 ? [] : items;

  return (
    <div className="fixed inset-0 z-10 mx-auto flex w-full max-w-[480px] flex-col bg-paper">
      <div className="flex items-end gap-3 px-5 pt-4">
        <button type="button" onClick={onClose} aria-label="Back to trip" className="btn-outline w-11 flex-none px-0">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <path d="M19 12H5M11 6l-6 6 6 6" />
          </svg>
        </button>
        <div className="flex flex-1 flex-col gap-1.5">
          <label htmlFor="q" className="field-label">{field === "from" ? "From" : "To"}</label>
          <input
            ref={input}
            id="q"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, shown.length - 1));
              if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
              if (e.key === "Enter" && shown[active]) onPick(shown[active]);
              if (e.key === "Escape") onClose();
            }}
            role="combobox"
            aria-expanded={shown.length > 0}
            aria-controls="suggestions"
            aria-activedescendant={shown[active] ? `opt-${active}` : undefined}
            autoComplete="off"
            placeholder={europe ? "Address or place" : "Address in Austria or Germany"}
            className="field-input"
          />
        </div>
      </div>
      <p className="field-label mx-5 mt-5">{europe ? "Places in and around Austria" : "Places in Austria and Germany"}</p>
      <ul id="suggestions" role="listbox" aria-label="Address suggestions" className="mx-5 mt-2 border-t border-line">
        {shown.map((s, i) => (
          <li key={s.placeId} id={`opt-${i}`} role="option" aria-selected={i === active} className="border-b border-line">
            <button type="button" onClick={() => onPick(s)}
              className={`flex w-full flex-col items-start py-3 text-left ${i === active ? "text-green" : ""}`}>
              <span className="text-[17px] font-semibold">{s.primary}</span>
              <span className="hint">{s.secondary}</span>
            </button>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mx-5 mt-3 text-sm font-medium text-[#8a2a1b]">{error}</p>}
      <p className="hint mx-5 mt-3">{hint}</p>
      {live ? (
        <p className="hint mx-5 mt-auto mb-5 text-right" translate="no">powered by Google</p>
      ) : (
        <p className="hint mx-5 mt-auto mb-5 text-right">Dev mode: sample places only</p>
      )}
    </div>
  );
}
