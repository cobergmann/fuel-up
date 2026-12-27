import "server-only";
import { redirect } from "next/navigation";
import { supabaseServer } from "./supabase/server";

export type CurrentUser = { id: string; email: string };

/** The signed-in user, or null for a visitor without an account. */
export async function currentUser(): Promise<CurrentUser | null> {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user && { id: user.id, email: user.email ?? "" };
}

/** The signed-in user, or a redirect to sign-up. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await currentUser();
  if (!user) redirect("/signup");
  return user;
}
