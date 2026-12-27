"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { parseCar } from "@/lib/car-input";
import { supabaseServer } from "@/lib/supabase/server";

export type CarFormState = { error?: string };

export async function saveCar(_prev: CarFormState, form: FormData): Promise<CarFormState> {
  await requireUser();
  const id = String(form.get("id") ?? "") || null;
  const parsed = parseCar(form);
  if ("error" in parsed) return parsed;

  const supabase = await supabaseServer();
  const { error } = id
    ? await supabase.from("cars").update(parsed.car).eq("id", id)
    : await supabase.from("cars").insert(parsed.car);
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
