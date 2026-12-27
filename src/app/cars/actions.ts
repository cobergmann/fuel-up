"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { findVehicle, typicalConsumption, type FuelType } from "@/lib/vehicles";

export type CarFormState = { error?: string };

export async function saveCar(_prev: CarFormState, form: FormData): Promise<CarFormState> {
  await requireUser();
  const id = String(form.get("id") ?? "") || null;
  const modelId = String(form.get("model") ?? "");
  const fuel = String(form.get("fuel") ?? "") as FuelType;
  const rawCons = String(form.get("consumption") ?? "").trim().replace(",", ".");

  const model = findVehicle(modelId);
  if (!model) return { error: "Pick a model from the list." };
  if (fuel !== "petrol" && fuel !== "diesel") return { error: "Pick petrol or diesel." };
  if (typicalConsumption(model, fuel) === null) return { error: `The ${model.name} is not sold with ${fuel}.` };

  let own: number | null = null;
  if (rawCons !== "") {
    own = Number(rawCons);
    if (!Number.isFinite(own) || own < 2 || own > 30) return { error: "Enter your consumption as a number between 2 and 30 L/100 km, or leave it empty." };
    own = Math.round(own * 10) / 10;
  }

  const supabase = await supabaseServer();
  const row = { model_id: model.id, fuel, own_consumption: own };
  const { error } = id
    ? await supabase.from("cars").update(row).eq("id", id)
    : await supabase.from("cars").insert(row);
  if (error) return { error: "Could not save the car. Try again." };

  revalidatePath("/cars");
  redirect(id ? "/cars" : "/");
}

export async function deleteCar(form: FormData): Promise<void> {
  await requireUser();
  const id = String(form.get("id") ?? "");
  const supabase = await supabaseServer();
  await supabase.from("cars").delete().eq("id", id);
  revalidatePath("/cars");
  redirect("/cars");
}
