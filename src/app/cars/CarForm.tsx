"use client";

import { useActionState, useState } from "react";
import { ArrowRight, ErrorText } from "@/components/ui";
import { VEHICLES, type FuelType } from "@/lib/vehicles";
import { saveCar } from "./actions";

type Props = {
  car?: { id: string; model_id: string; fuel: FuelType; own_consumption: number | null };
};

const SORTED = [...VEHICLES].sort((a, b) => a.name.localeCompare(b.name));

export function CarForm({ car }: Props) {
  const [state, action, pending] = useActionState(saveCar, {});
  const [modelId, setModelId] = useState(car?.model_id ?? "");
  const model = VEHICLES.find((v) => v.id === modelId);
  const [fuelChoice, setFuel] = useState<FuelType>(car?.fuel ?? "petrol");

  // Fall back to the fuel the model is sold with.
  const offers = (f: FuelType) => !model || (f === "petrol" ? model.petrol : model.diesel) !== null;
  const fuel: FuelType = offers(fuelChoice) ? fuelChoice : fuelChoice === "petrol" ? "diesel" : "petrol";
  const typical = model ? (fuel === "petrol" ? model.petrol : model.diesel) : null;

  return (
    <form action={action} className="flex flex-1 flex-col">
      <div className="mx-5 mt-6 flex flex-col gap-5 rounded-md border border-line-strong bg-white p-4">
        <h2 className="text-[17px] leading-[1.25] font-semibold">{car ? "Edit car" : "Add a car"}</h2>
        {car && <input type="hidden" name="id" value={car.id} />}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="model" className="field-label">Model</label>
          <select id="model" name="model" required value={modelId} onChange={(e) => setModelId(e.target.value)}
            className="field-input appearance-none">
            <option value="" disabled>Choose your model</option>
            {SORTED.map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>
        </div>

        <fieldset className="flex flex-col gap-1.5">
          <legend className="field-label mb-1.5">Fuel</legend>
          <div className="flex gap-2">
            {(["petrol", "diesel"] as const).map((f) => (
              <label key={f}
                className={`flex h-11 flex-1 cursor-pointer items-center justify-center rounded border-[1.5px] border-ink text-[15px] font-semibold capitalize has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-green ${
                  fuel === f ? "bg-ink text-paper" : "bg-transparent text-ink"
                } ${offers(f) ? "" : "cursor-not-allowed opacity-40"}`}>
                <input type="radio" name="fuel" value={f} checked={fuel === f} disabled={!offers(f)}
                  onChange={() => setFuel(f)} className="sr-only" />
                {f}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="consumption" className="field-label">Your consumption · optional</label>
          <div className="flex min-h-[52px] items-center gap-1.5 border-b-[1.5px] border-ink">
            <input id="consumption" name="consumption" inputMode="decimal" defaultValue={car?.own_consumption ?? ""}
              placeholder={typical?.toFixed(1) ?? "—"} className="w-[4ch] border-0 bg-transparent p-0 font-mono text-lg font-medium outline-none" />
            <span className="text-lg text-muted">L/100 km</span>
          </div>
          <span className="hint">
            {typical !== null
              ? `Leave empty and we use ${typical.toFixed(1)}, typical for this model.`
              : "Leave empty and we use the typical figure for your model."}
          </span>
        </div>
        <ErrorText>{state.error}</ErrorText>
      </div>

      <div className="mt-auto px-5 pt-4 pb-5">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? "Saving…" : "Save car"} <ArrowRight />
        </button>
      </div>
    </form>
  );
}
