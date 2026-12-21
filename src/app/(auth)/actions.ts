"use server";

import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";

export type AuthState = { error?: string; email?: string };

const MIN_PASSWORD = 6; // Matches the Supabase project setting.

function readForm(form: FormData) {
  return {
    email: String(form.get("email") ?? "").trim(),
    password: String(form.get("password") ?? ""),
  };
}

export async function signUp(_prev: AuthState, form: FormData): Promise<AuthState> {
  const { email, password } = readForm(form);
  if (!/^\S+@\S+\.\S+$/.test(email)) return { error: "Enter a valid email address.", email };
  if (password.length < MIN_PASSWORD) return { error: `Use ${MIN_PASSWORD} characters or more for the password.`, email };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) {
    if (/already registered|already exists/i.test(error.message)) {
      return { error: "An account with this email already exists. Sign in instead.", email };
    }
    return { error: error.message, email };
  }
  if (!data.session) {
    // Happens only if "Confirm email" is switched on in Supabase, which the MVP does not use.
    return { error: "Account created, but sign-in needs email confirmation, which this app does not support yet.", email };
  }
  redirect("/cars");
}

export async function signIn(_prev: AuthState, form: FormData): Promise<AuthState> {
  const { email, password } = readForm(form);
  const supabase = await supabaseServer();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { error: "Email or password is wrong.", email };
  redirect("/");
}

export async function signOut(): Promise<void> {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  redirect("/signin");
}
