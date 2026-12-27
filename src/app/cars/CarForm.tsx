"use client";

import { startTransition, useActionState, useState, type ReactNode } from "react";
import { ArrowRight, ErrorText } from "@/components/ui";
import { NAME_MAX, type CarInput } from "@/lib/car-input";
import { VEHICLES, type FuelType } from "@/lib/vehicles";
import { saveCar } from "./actions";

type Props = {
  car?: CarInput & { id: string };
};

const SORTED = [...VEHICLES].sort((a, b) => a.name.localeCompare(b.name));

/** Opens a ready-made Google search once the car has a name; shows the words to search for before that. */
function GoogleHint({ car, words }: { car: string; words: string }) {
  if (!car) return <>google your car’s name + “{words}”</>;
  const query = `${car} ${words}`;
  return (
    <a href={`https://www.google.com/search?q=${encodeURIComponent(query)}`} target="_blank" rel="noopener noreferrer"
      className="font-semibold text-ink underline">
      google “{query}”
    </a>
  );
}

function NumberField({ id, label, unit, hint, ...input }: {
  id: string; label: string; unit: string; hint: ReactNode; value: string; onChange: (v: string) => void; placeholder: string; required?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="field-label">{label}</label>
      <div className="flex min-h-[52px] items-center gap-1.5 border-b-[1.5px] border-ink">
        <input id={id} name={id} inputMode="decimal" autoComplete="off" aria-describedby={`${id}-hint`} {...input}
          onChange={(e) => input.onChange(e.target.value)}
          className="w-[5ch] border-0 bg-transparent p-0 font-mono text-lg font-medium outline-none" />
        <span className="text-lg text-muted">{unit}</span>
      </div>
      <span id={`${id}-hint`} className="hint">{hint}</span>
    </div>
  );
}

export function CarForm({ car }: Props) {
  const [state, action, pending] = useActionState(saveCar, {});
  const [modelId, setModelId] = useState(car?.model_id ?? "");
  const [custom, setCustom] = useState(Boolean(car && !car.model_id));
  const [name, setName] = useState(car?.custom_name ?? "");
  const [tank, setTank] = useState(car?.custom_tank_l?.toString() ?? "");
  const [consumption, setConsumption] = useState(car?.own_consumption?.toString() ?? "");
  const model = custom ? undefined : VEHICLES.find((v) => v.id === modelId);
  const [fuelChoice, setFuel] = useState<FuelType>(car?.fuel ?? "petrol");

  // Fall back to the fuel the model is sold with.
  const offers = (f: FuelType) => !model || (f === "petrol" ? model.petrol : model.diesel) !== null;
  const fuel: FuelType = offers(fuelChoice) ? fuelChoice : fuelChoice === "petrol" ? "diesel" : "petrol";
  const typical = model ? (fuel === "petrol" ? model.petrol : model.diesel) : null;

  // What to put in front of the Google search words.
  const searchName = name.trim() && `${name.trim()} ${fuel}`;

  // Submitting through onSubmit keeps the fields filled in when there is an error; a plain form action resets them.
  return (
    <form action={action} className="flex flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}>
      <div className="mx-5 mt-6 flex flex-col gap-5 rounded-md border border-line-strong bg-white p-4">
        <h2 className="text-[17px] leading-[1.25] font-semibold">{car ? "Edit car" : "Add a car"}</h2>
        {car && <input type="hidden" name="id" value={car.id} />}

        {custom ? (
          <div className="flex flex-col gap-1.5">
            <input type="hidden" name="custom" value="1" />
            <label htmlFor="name" className="field-label">Make, model and year</label>
            <input id="name" name="name" required maxLength={NAME_MAX} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)}
              placeholder="Renault Clio 2019" aria-describedby="name-hint" className="field-input" />
            <span id="name-hint" className="hint">On your registration document: make (D.1), model (D.3), first registered (B).</span>
            <button type="button" onClick={() => setCustom(false)} className="flex min-h-11 items-center self-start text-left text-[15px] font-semibold underline">
              Pick from the list instead
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="model" className="field-label">Model</label>
            <select id="model" name="model" required value={modelId} onChange={(e) => setModelId(e.target.value)}
              className="field-input appearance-none">
              <option value="" disabled>Choose your model</option>
              {SORTED.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
            <button type="button" onClick={() => setCustom(true)} className="flex min-h-11 items-center self-start text-left text-[15px] font-semibold underline">
              Car not on the list? Add it yourself
            </button>
          </div>
        )}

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
          {custom && <span className="hint">Look inside the fuel flap: E5 or E10 is petrol, B7 is diesel.</span>}
        </fieldset>

        {custom && (
          <NumberField id="tank" label="Tank size" unit="litres" required value={tank} onChange={setTank} placeholder="45"
            hint={<>In the owner’s manual under “Capacities”, or <GoogleHint car={searchName} words="fuel tank capacity litres" />.</>} />
        )}

        <NumberField id="consumption" label={custom ? "Your consumption" : "Your consumption · optional"} unit="L/100 km" required={custom}
          value={consumption} onChange={setConsumption} placeholder={custom ? "6.5" : (typical?.toFixed(1) ?? "—")}
          hint={
            custom ? (
              <>The long-term average (Ø) on your dashboard, or <GoogleHint car={searchName} words="real consumption l/100 km spritmonitor" />.</>
            ) : typical !== null ? (
              `Leave empty and we use ${typical.toFixed(1)}, typical for this model.`
            ) : (
              "Leave empty and we use the typical figure for your model."
            )
          } />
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
